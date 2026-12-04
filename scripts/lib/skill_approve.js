/**
 * 隔離済み外部スキル文書の承認コア（TTY 非依存）。
 * 隔離領域（quarantine）を読む唯一のライブラリ。
 * - 再ハッシュ・再走査（scan.json を信用しない）
 * - BLOCK_RECOMMEND 拒否（上書き手段なし）
 * - route A のみ許可（B/C は未実装拒否）
 * - 重複拒否・原子的登録・台帳追記（lib/skill_vault.js 経由）
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { DEFAULT_QUARANTINE_ROOT, isInside } = require('./intake_fetch.js');
const { scanQuarantine } = require('./intake_scan.js');
const { inspectMergeTarget } = require('./intake_distill.js');
const vault = require('./skill_vault.js');

const INTAKE_ID_RE = /^[A-Za-z0-9._-]{1,200}$/;

class ApproveError extends Error {}

function resolveQuarantineDir(quarantineRoot, intakeId) {
  if (typeof intakeId !== 'string' || !INTAKE_ID_RE.test(intakeId) || intakeId === '.' || intakeId === '..') {
    throw new ApproveError('invalid intake_id');
  }
  const qdir = path.join(quarantineRoot, intakeId);
  if (!isInside(quarantineRoot, qdir) || !fs.existsSync(path.join(qdir, 'manifest.json'))) {
    throw new ApproveError(`intake not found: ${intakeId}`);
  }
  return qdir;
}

/**
 * 隔離ディレクトリの manifest と files/ の整合性を実バイトから再検証する。
 * 問題があれば ApproveError を投げる。問題なければ { manifest, fileBuffers } を返す。
 */
function verifyQuarantineIntegrity(qdir) {
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(qdir, 'manifest.json'), 'utf8'));
  } catch {
    throw new ApproveError('invalid manifest.json');
  }
  if (!manifest || typeof manifest !== 'object' || !Array.isArray(manifest.files) || typeof manifest.content_hash !== 'string') {
    throw new ApproveError('malformed manifest.json');
  }

  const filesDir = path.join(qdir, 'files');
  if (!fs.existsSync(filesDir)) {
    throw new ApproveError('quarantine files directory missing');
  }

  const hashed = vault.hashVaultFilesDir(filesDir);
  if (hashed.hasSymlink) {
    throw new ApproveError('symlink detected in quarantine files');
  }

  // manifest.files と実ディスクの集合一致確認
  if (hashed.files.length !== manifest.files.length) {
    throw new ApproveError('quarantine file count mismatch against manifest');
  }
  const manifestMap = new Map(manifest.files.map((f) => [f.path, f]));
  for (const actual of hashed.files) {
    const expected = manifestMap.get(actual.path);
    if (!expected || expected.sha256 !== actual.sha256) {
      throw new ApproveError(`quarantine file integrity mismatch: ${actual.path}`);
    }
  }

  if (hashed.contentHash !== manifest.content_hash) {
    throw new ApproveError('quarantine content_hash mismatch');
  }

  const fileBuffers = hashed.files.map((f) => {
    const full = path.join(filesDir, ...f.path.split('/'));
    return { rel: f.path, buf: fs.readFileSync(full) };
  });

  return { manifest, filesDir, fileBuffers };
}

/**
 * 隔離済み文書を検証し、confirm コールバックが厳密に true を返した場合のみ vault へ登録する。
 */
async function approve({
  quarantineRoot = DEFAULT_QUARANTINE_ROOT,
  vaultRoot = vault.DEFAULT_VAULT_ROOT,
  intakeId,
  route = 'A',
  targetPath = null,
  keywordsJa = undefined,
  useCases = undefined,
  confirm,
  now = new Date(),
  simulateCopyFailure = false,
  approver = 'tty',
}) {
  if (route === 'C') {
    throw new ApproveError('route C is not implemented in phase 3 (use candidates to check eligibility)');
  }
  if (route !== 'A' && route !== 'B') {
    throw new ApproveError(`invalid route: ${String(route)}`);
  }
  if (route === 'A' && targetPath) {
    throw new ApproveError('targetPath is only valid for route B');
  }
  if (route === 'B' && !targetPath) {
    throw new ApproveError('route B requires targetPath (--target)');
  }
  if (typeof confirm !== 'function') {
    throw new ApproveError('confirm callback is required');
  }

  const qRoot = path.resolve(quarantineRoot);
  const vRoot = path.resolve(vaultRoot);
  const qdir = resolveQuarantineDir(qRoot, intakeId);

  let targetInfo = null;
  let targetSha256Before = null;
  let targetUnchanged = false;
  if (route === 'B') {
    try {
      targetInfo = inspectMergeTarget(targetPath, { quarantineRoot: qRoot, vaultRoot: vRoot });
    } catch (e) {
      throw new ApproveError(e.message);
    }
    const metaPath = path.join(qdir, 'distill_meta.json');
    if (fs.existsSync(metaPath)) {
      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        if (meta && meta.target_resolved_path === targetInfo.resolvedPath && typeof meta.target_sha256_before === 'string') {
          targetSha256Before = meta.target_sha256_before;
          targetUnchanged = targetSha256Before === targetInfo.sha256;
        }
      } catch {
        // distill_meta.json が破損していても現在状態の確認自体は継続
      }
    }
  }

  // 1. manifest と実ファイルの再ハッシュ検証
  const { manifest, filesDir } = verifyQuarantineIntegrity(qdir);

  // 2. 必ず再走査する（scan.json は信用しない）
  const scan = scanQuarantine(qdir);
  if (scan.verdict === 'BLOCK_RECOMMEND') {
    throw new ApproveError('rejected: BLOCK_RECOMMEND items cannot be approved');
  }
  if (scan.verdict !== 'NO_FLAGS' && scan.verdict !== 'REVIEW') {
    throw new ApproveError(`rejected: unexpected scan verdict (${String(scan.verdict)})`);
  }

  // 3. title の決定論的抽出
  const title = vault.extractTitle({
    filesDir,
    source: manifest.source || '',
    fallbackId: intakeId,
  });

  // 4. 確認コールバック（人間による打鍵照合等）
  const confirmed = await confirm({
    intakeId,
    contentHash: manifest.content_hash,
    verdict: scan.verdict,
    counts: scan.counts,
    source: manifest.source || '',
    title,
    route,
    targetPath: targetInfo ? targetInfo.displayPath : null,
    targetSha256: targetInfo ? targetInfo.sha256 : null,
    targetLines: targetInfo ? targetInfo.lines : null,
    targetSha256Before,
    targetUnchanged,
  });
  if (confirmed !== true) {
    throw new ApproveError('approval cancelled');
  }

  // 5. 確認後にもう一度整合性チェック（TOCTOU 緩和）
  const recheck = verifyQuarantineIntegrity(qdir);
  if (recheck.manifest.content_hash !== manifest.content_hash) {
    throw new ApproveError('quarantine changed during confirmation');
  }
  if (route === 'B') {
    let recheckTarget;
    try {
      recheckTarget = inspectMergeTarget(targetPath, { quarantineRoot: qRoot, vaultRoot: vRoot });
    } catch (e) {
      throw new ApproveError(e.message);
    }
    if (recheckTarget.sha256 !== targetInfo.sha256) {
      throw new ApproveError('target file changed during confirmation');
    }
  }

  // 6. vault へ原子的に登録
  const vaultId = route === 'B' ? `${intakeId}--b-${targetInfo.sha256.slice(0, 8)}` : intakeId;
  const normKeywords = route === 'A' && keywordsJa !== undefined ? vault.normalizeKeywordsJa(keywordsJa) : [];
  const normUseCases = route === 'A' && useCases !== undefined ? vault.normalizeUseCases(useCases) : '';
  const entry = {
    vault_id: vaultId,
    intake_id: intakeId,
    source: String(manifest.source || 'unknown'),
    resolved_sha: manifest.resolved_sha || null,
    content_hash: manifest.content_hash,
    route,
    approved_at: now.toISOString(),
    verdict_at_approval: scan.verdict,
    counts_at_approval: {
      high: scan.counts.high || 0,
      medium: scan.counts.medium || 0,
      low: scan.counts.low || 0,
    },
    status: 'active',
    title,
    ...(normKeywords.length > 0 ? { keywords_ja: normKeywords } : {}),
    ...(normUseCases ? { use_cases: normUseCases } : {}),
    ...(route === 'B'
      ? {
          target_path: targetInfo.displayPath,
          target_sha256: targetInfo.sha256,
          target_sha256_before: targetSha256Before,
        }
      : {}),
  };

  vault.writeVaultEntry({
    vaultRoot: vRoot,
    entry,
    files: recheck.fileBuffers,
    simulateCopyFailure,
    approver,
  });

  return {
    vault_id: entry.vault_id,
    intake_id: entry.intake_id,
    content_hash: entry.content_hash,
    verdict_at_approval: entry.verdict_at_approval,
    title: entry.title,
    route: entry.route,
    ...(route === 'B'
      ? {
          target_path: entry.target_path,
          target_sha256: entry.target_sha256,
        }
      : {}),
  };
}

module.exports = {
  ApproveError,
  approve,
  verifyQuarantineIntegrity,
};
