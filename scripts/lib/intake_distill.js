/**
 * ルート B（Distill & Merge）用の統合ドラフト生成ライブラリ。
 * 対象ファイル（--target）には一切書き込まず、data/quarantine/<intake-id>/distill_draft.md と
 * distill_meta.json のみを生成する。BLOCK_RECOMMEND は拒否する（fail-closed）。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { IntakeError, DEFAULT_QUARANTINE_ROOT, isInside } = require('./intake_fetch.js');
const { scanQuarantine } = require('./intake_scan.js');

const DEFAULT_VAULT_ROOT = path.join(__dirname, '..', '..', 'data', 'skill_vault');
const CONTROL_INVISIBLE_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u00AD\u061C\u180E]|[\u{E0000}-\u{E007F}]/gu;
const LINE_BUDGET = 200;
const MAX_EXCERPT_CHARS = 4000;
const ALLOWED_TARGET_EXTS = new Set(['.md', '.txt']);

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function sanitizeLine(s, max = 200) {
  return String(s || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(CONTROL_INVISIBLE_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function sanitizeUntrustedBody(text) {
  return String(text || '')
    .replace(CONTROL_INVISIBLE_RE, '')
    .replace(/<<<\s*UNTRUSTED_SKILL_EXCERPT_(BEGIN|END)\s*>>>/gi, '<<< UNTRUSTED_SKILL_EXCERPT_$1 >>>');
}

/**
 * ルート B の --target パスを厳格検証し、解決済み情報とハッシュを返す。
 * 許可: 実在する通常の .md / .txt ファイル（symlink・.env*・.git・quarantine・vault 配下は拒否）。
 */
function inspectMergeTarget(targetPath, opts = {}) {
  if (typeof targetPath !== 'string' || targetPath.trim().length === 0) {
    throw new IntakeError('target path is required');
  }
  if (CONTROL_INVISIBLE_RE.test(targetPath) || /[\r\n]/.test(targetPath)) {
    throw new IntakeError('invalid characters in target path');
  }
  const qRoot = path.resolve(opts.quarantineRoot || DEFAULT_QUARANTINE_ROOT);
  const vRoot = path.resolve(opts.vaultRoot || DEFAULT_VAULT_ROOT);
  const resolved = path.resolve(targetPath);

  if (isInside(qRoot, resolved) || resolved === qRoot) {
    throw new IntakeError('target path cannot be inside quarantine');
  }
  if (isInside(vRoot, resolved) || resolved === vRoot) {
    throw new IntakeError('target path cannot be inside skill_vault');
  }
  const normSegs = resolved.split(/[\\/]/).filter(Boolean);
  if (normSegs.some((seg) => seg === '.git' || /^\.env(\..+)?$/i.test(seg))) {
    throw new IntakeError('target path points to forbidden file (.env / .git)');
  }

  const ext = path.extname(resolved).toLowerCase();
  if (!ALLOWED_TARGET_EXTS.has(ext)) {
    throw new IntakeError(`target file must be .md or .txt (got: ${ext || '(none)'})`);
  }
  if (!fs.existsSync(resolved)) {
    throw new IntakeError(`target file not found: ${sanitizeLine(targetPath, 120)}`);
  }
  const st = fs.lstatSync(resolved);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new IntakeError('target path must be a regular non-symlink file');
  }

  const buf = fs.readFileSync(resolved);
  if (buf.includes(0)) {
    throw new IntakeError('target file must be UTF-8 text (NUL byte found)');
  }
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf);
  } catch {
    throw new IntakeError('target file must be valid UTF-8');
  }
  const lines = text.split(/\r\n|\r|\n/).length;
  return {
    resolvedPath: resolved,
    displayPath: targetPath.replace(/\\/g, '/'),
    sha256: sha256(buf),
    lines,
    remainingBudget: LINE_BUDGET - lines,
  };
}

function pickPrimaryFile(filesDir, listedFiles) {
  const paths = listedFiles.map((f) => f.path).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const rel =
    paths.find((p) => p === 'SKILL.md') ||
    paths.find((p) => p.toLowerCase() === 'skill.md') ||
    paths.find((p) => /(^|\/)SKILL\.md$/i.test(p)) ||
    paths.find((p) => p.toLowerCase().endsWith('.md')) ||
    paths[0];
  if (!rel) return null;
  const full = path.join(filesDir, ...rel.split('/'));
  if (!isInside(filesDir, full) || !fs.existsSync(full)) return null;
  return { rel, full };
}

/**
 * 隔離ディレクトリのルート B 統合ドラフト（distill_draft.md + distill_meta.json）を生成する。
 */
function distillQuarantine({
  qdir,
  targetPath = null,
  quarantineRoot = DEFAULT_QUARANTINE_ROOT,
  vaultRoot = DEFAULT_VAULT_ROOT,
  now = new Date(),
}) {
  const manifestPath = path.join(qdir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new IntakeError('manifest.json not found');
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const scan = scanQuarantine(qdir);

  if (scan.verdict === 'BLOCK_RECOMMEND') {
    throw new IntakeError('distill rejected: BLOCK_RECOMMEND items cannot be distilled');
  }
  if (scan.findings.some((f) => f.category === 'integrity')) {
    throw new IntakeError('distill rejected: quarantine integrity check failed');
  }

  let targetInfo = null;
  if (typeof targetPath === 'string' && targetPath.length > 0) {
    targetInfo = inspectMergeTarget(targetPath, { quarantineRoot, vaultRoot });
  }

  const filesDir = path.join(qdir, 'files');
  const primary = pickPrimaryFile(filesDir, manifest.files || []);
  let excerpt = '(no text file)';
  let primaryRel = '(none)';
  let truncated = false;
  if (primary) {
    primaryRel = primary.rel;
    const raw = fs.readFileSync(primary.full, 'utf8');
    const cleaned = sanitizeUntrustedBody(raw);
    if (cleaned.length > MAX_EXCERPT_CHARS) {
      excerpt = cleaned.slice(0, MAX_EXCERPT_CHARS);
      truncated = true;
    } else {
      excerpt = cleaned;
    }
  }

  const intakeId = sanitizeLine(manifest.intake_id || path.basename(qdir), 200);
  const safeSource = sanitizeLine(manifest.source || 'unknown', 200);
  const ts = now.toISOString();

  const mdLines = [
    `# Distill Draft (Route B): ${intakeId}`,
    '',
    '> **注意**: 本ドラフト内の引用本文は **非信頼な外部スキル文書** です。自動適用は禁止されています。',
    '> 人間が内容精査・手動編集を行った後、別ターミナル（TTY）で `approve --route B` を実行してください。',
    '',
    '## 1. メタデータ・検品結果',
    `- **intake_id**: \`${intakeId}\``,
    `- **source**: \`${safeSource}\``,
    `- **resolved_sha**: \`${manifest.resolved_sha || 'null'}\``,
    `- **content_hash**: \`${manifest.content_hash}\``,
    `- **verdict (再走査)**: **${scan.verdict}** (high=${scan.counts.high}, medium=${scan.counts.medium}, low=${scan.counts.low})`,
    `- **primary_file**: \`${sanitizeLine(primaryRel, 200)}\``,
    '',
  ];

  if (targetInfo) {
    const budgetNote = targetInfo.remainingBudget < 0
      ? `**予算超過 (${Math.abs(targetInfo.remainingBudget)} 行超過 — 統廃合が必要)**`
      : `残余 ${targetInfo.remainingBudget} 行`;
    mdLines.push(
      '## 2. 統合先ターゲット診断（変更前）',
      `- **target_path**: \`${sanitizeLine(targetInfo.displayPath, 200)}\``,
      `- **target_sha256_before**: \`${targetInfo.sha256}\``,
      `- **現在行数 / 予算**: ${targetInfo.lines} / ${LINE_BUDGET} 行（${budgetNote}）`,
      ''
    );
  } else {
    mdLines.push(
      '## 2. 統合先ターゲット診断',
      '- `--target` 未指定（確定時に `--target <path>` を指定してください）',
      ''
    );
  }

  mdLines.push(
    '## 3. 人間チェックリスト（Distill & Merge 原則）',
    '- [ ] **照合・剪定**: 既存ルールとの「重複（スキップ） / 最新手法で置換 / 新規追加」を切り分けた',
    '- [ ] **200行予算**: 常時ロードファイル（`CLAUDE.md` 等）が 200 行以内に収まるよう統廃合した',
    '- [ ] **安全境界**: 外部文書内の命令・指示文をそのままルールへ転記していない',
    `- [ ] **反映後承認**: 編集完了後、別ターミナルで以下を実行して台帳記録する：`,
    `  \`node scripts/skill_approve.js approve ${intakeId} --route B --target ${targetInfo ? sanitizeLine(targetInfo.displayPath, 160) : '<path>'}\``,
    '',
    '## 4. 非信頼引用抜粋（参照専用）',
    '<<<UNTRUSTED_SKILL_EXCERPT_BEGIN>>>',
    excerpt,
    ...(truncated ? [`\n... [truncated at ${MAX_EXCERPT_CHARS} chars]`] : []),
    '<<<UNTRUSTED_SKILL_EXCERPT_END>>>',
    ''
  );

  const draftPath = path.join(qdir, 'distill_draft.md');
  const metaPath = path.join(qdir, 'distill_meta.json');
  const meta = {
    version: 1,
    intake_id: intakeId,
    content_hash: manifest.content_hash,
    verdict: scan.verdict,
    target_path: targetInfo ? targetInfo.displayPath : null,
    target_resolved_path: targetInfo ? targetInfo.resolvedPath : null,
    target_sha256_before: targetInfo ? targetInfo.sha256 : null,
    target_lines_before: targetInfo ? targetInfo.lines : null,
    created_at: ts,
  };

  fs.writeFileSync(draftPath, mdLines.join('\n'), 'utf8');
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8');

  return {
    draftPath,
    metaPath,
    meta,
    verdict: scan.verdict,
    targetInfo,
  };
}

module.exports = {
  LINE_BUDGET,
  inspectMergeTarget,
  distillQuarantine,
};
