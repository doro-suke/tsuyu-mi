/**
 * 承認済み外部スキル保管庫（skill_vault）の読み込み・整合性検証・台帳・title 抽出。
 * 隔離領域や intake_* を一切参照しない（search_kb.js からの遅延 require 用）。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_VAULT_ROOT = path.join(__dirname, '..', '..', 'data', 'skill_vault');
const SHA256_RE = /^[0-9a-f]{64}$/;
const SHA1_HEX_RE = /^[0-9a-f]{40}$/;
const VAULT_ID_RE = /^[A-Za-z0-9._-]{1,200}$/;
const ALLOWED_VERDICTS = new Set(['NO_FLAGS', 'REVIEW']);
const ALLOWED_STATUSES = new Set(['active', 'revoked']);
const ALLOWED_ROUTES = new Set(['A', 'B']);
const CONTROL_INVISIBLE_RE = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u00AD\u061C\u180E]|[\u{E0000}-\u{E007F}]/gu;

class VaultError extends Error {}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * ファイル一覧（{ path, sha256 }）から content_hash を決定論的に計算する。
 * path 昇順で `path\0sha256\n` を連結した UTF-8 の sha256。
 */
function computeContentHash(files) {
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const payload = sorted.map((f) => `${f.path}\0${f.sha256}\n`).join('');
  return sha256(Buffer.from(payload, 'utf8'));
}

function isInside(base, target) {
  const rel = path.relative(path.resolve(base), path.resolve(target));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/** filesDir 配下の安全な相対パス解決（パストラバーサル・symlink 拒否） */
function resolveSafeVaultFilePath(filesDir, relPath) {
  if (typeof relPath !== 'string' || relPath.length === 0 || relPath.includes('\\') || relPath.startsWith('/') || /^[A-Za-z]:/.test(relPath)) {
    throw new VaultError('invalid vault file path');
  }
  const segs = relPath.split('/');
  if (segs.some((s) => s === '' || s === '.' || s === '..')) {
    throw new VaultError('invalid vault file path segment');
  }
  const resolved = path.resolve(filesDir, ...segs);
  if (!isInside(filesDir, resolved)) {
    throw new VaultError('path escapes vault files directory');
  }
  if (!fs.existsSync(resolved)) {
    throw new VaultError('vault file not found');
  }
  const st = fs.lstatSync(resolved);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new VaultError('vault file is not a regular file');
  }
  return resolved;
}

/** ディレクトリ配下の全ファイルを再帰走査。symlink を検出したらフラグを立てる */
function walkFiles(dir, base = dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const ent of entries) {
    const full = path.join(dir, ent.name);
    const rel = path.relative(base, full).split(path.sep).join('/');
    if (ent.isSymbolicLink()) {
      out.push({ rel, full, symlink: true });
    } else if (ent.isDirectory()) {
      walkFiles(full, base, out);
    } else if (ent.isFile()) {
      out.push({ rel, full, symlink: false });
    }
  }
  return out;
}

/** filesDir 内の実ファイルから { files, contentHash, hasSymlink } を計算 */
function hashVaultFilesDir(filesDir) {
  const walked = walkFiles(filesDir);
  if (walked.some((w) => w.symlink)) {
    return { files: [], contentHash: null, hasSymlink: true };
  }
  const files = walked.map((w) => {
    const buf = fs.readFileSync(w.full);
    return { path: w.rel, size: buf.length, sha256: sha256(buf) };
  });
  return { files, contentHash: computeContentHash(files), hasSymlink: false };
}

function sanitizeTitle(s) {
  if (typeof s !== 'string') return '';
  const cleaned = s.replace(CONTROL_INVISIBLE_RE, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.length > 120 ? cleaned.slice(0, 120).trim() : cleaned;
}

/**
 * 決定論的 title 抽出:
 *   1. SKILL.md（または先頭 .md）の YAML frontmatter `name`
 *   2. 最初の H1（コードフェンス外）
 *   3. source のリポジトリ名（GitHub URL の owner/repo）または fallbackId
 */
function extractTitle({ filesDir, source = '', fallbackId = 'external-skill' }) {
  const walked = walkFiles(filesDir).filter((w) => !w.symlink);
  const paths = walked.map((w) => w.rel).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const targetRel =
    paths.find((p) => p === 'SKILL.md') ||
    paths.find((p) => p.toLowerCase() === 'skill.md') ||
    paths.find((p) => /(^|\/)SKILL\.md$/i.test(p)) ||
    paths.find((p) => p.toLowerCase().endsWith('.md'));

  if (targetRel) {
    const full = path.join(filesDir, ...targetRel.split('/'));
    const text = fs.readFileSync(full, 'utf8');
    const lines = text.split(/\r\n|\r|\n/);

    // 1. YAML frontmatter の name
    if (lines.length >= 3 && lines[0].trim() === '---') {
      for (let i = 1; i < lines.length; i++) {
        if (lines[i].trim() === '---' || lines[i].trim() === '...') break;
        const m = /^name\s*:\s*(.+)$/.exec(lines[i]);
        if (m) {
          let val = m[1].trim();
          if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
          }
          const clean = sanitizeTitle(val);
          if (clean) return clean;
        }
      }
    }

    // 2. 最初の H1（コードフェンス外）
    let inFence = false;
    for (const ln of lines) {
      const trimmed = ln.trim();
      if (/^(`{3,}|~{3,})/.test(trimmed)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const h1 = /^#\s+(.+)$/.exec(trimmed);
      if (h1) {
        const clean = sanitizeTitle(h1[1]);
        if (clean) return clean;
      }
    }
  }

  // 3. GitHub リポジトリ名
  if (typeof source === 'string') {
    const m = /^https:\/\/github\.com\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)/.exec(source.trim());
    if (m) {
      const clean = sanitizeTitle(`${m[1]}/${m[2].replace(/\.git$/, '')}`);
      if (clean) return clean;
    }
  }

  return sanitizeTitle(fallbackId) || 'external-skill';
}

function normalizeKeywordsJa(input) {
  const rawList = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? input.split(/[,、\n]+/)
      : [];
  const seen = new Set();
  const out = [];
  for (const raw of rawList) {
    const clean = String(raw || '')
      .replace(CONTROL_INVISIBLE_RE, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 30) break;
  }
  return out;
}

function normalizeUseCases(input) {
  return String(input || '')
    .replace(CONTROL_INVISIBLE_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 400);
}

function isPlainObject(o) {
  return o !== null && typeof o === 'object' && !Array.isArray(o);
}

/** entry.json のスキーマ検証 */
function validateEntry(entry) {
  if (!isPlainObject(entry)) return false;
  if (typeof entry.vault_id !== 'string' || !VAULT_ID_RE.test(entry.vault_id) || entry.vault_id === '.' || entry.vault_id === '..') return false;
  if (typeof entry.intake_id !== 'string' || !VAULT_ID_RE.test(entry.intake_id)) return false;
  if (typeof entry.source !== 'string' || entry.source.length === 0 || new RegExp(CONTROL_INVISIBLE_RE.source, 'u').test(entry.source)) return false;
  if (entry.resolved_sha !== null && (typeof entry.resolved_sha !== 'string' || !SHA1_HEX_RE.test(entry.resolved_sha))) return false;
  if (typeof entry.content_hash !== 'string' || !SHA256_RE.test(entry.content_hash)) return false;
  if (!ALLOWED_ROUTES.has(entry.route)) return false;
  if (entry.route === 'A') {
    if (entry.target_path !== undefined || entry.target_sha256 !== undefined) return false;
  } else if (entry.route === 'B') {
    if (
      typeof entry.target_path !== 'string' ||
      entry.target_path.length === 0 ||
      entry.target_path.length > 300 ||
      new RegExp(CONTROL_INVISIBLE_RE.source, 'u').test(entry.target_path)
    ) return false;
    if (typeof entry.target_sha256 !== 'string' || !SHA256_RE.test(entry.target_sha256)) return false;
    if (
      entry.target_sha256_before !== undefined &&
      entry.target_sha256_before !== null &&
      (typeof entry.target_sha256_before !== 'string' || !SHA256_RE.test(entry.target_sha256_before))
    ) return false;
  }
  if (typeof entry.approved_at !== 'string' || Number.isNaN(Date.parse(entry.approved_at))) return false;
  if (!ALLOWED_VERDICTS.has(entry.verdict_at_approval)) return false;
  if (!isPlainObject(entry.counts_at_approval)) return false;
  for (const k of ['high', 'medium', 'low']) {
    if (!Number.isInteger(entry.counts_at_approval[k]) || entry.counts_at_approval[k] < 0) return false;
  }
  if (!ALLOWED_STATUSES.has(entry.status)) return false;
  if (typeof entry.title !== 'string' || entry.title.length === 0 || new RegExp(CONTROL_INVISIBLE_RE.source, 'u').test(entry.title)) return false;
  if (entry.keywords_ja !== undefined) {
    if (!Array.isArray(entry.keywords_ja) || entry.keywords_ja.length > 30) return false;
    for (const kw of entry.keywords_ja) {
      if (typeof kw !== 'string' || kw.length === 0 || kw.length > 80 || new RegExp(CONTROL_INVISIBLE_RE.source, 'u').test(kw)) return false;
    }
  }
  if (entry.use_cases !== undefined) {
    if (typeof entry.use_cases !== 'string' || entry.use_cases.length === 0 || entry.use_cases.length > 400 || new RegExp(CONTROL_INVISIBLE_RE.source, 'u').test(entry.use_cases)) return false;
  }
  return true;
}

function ledgerPath(vaultRoot) {
  return path.join(vaultRoot, 'approvals.jsonl');
}

/** 台帳レコードの必須フィールド検証（旧形式も fail-closed で拒否） */
function validateLedgerRecord(obj) {
  if (!isPlainObject(obj)) return false;
  if (obj.action !== 'approve' && obj.action !== 'revoke') return false;
  if (typeof obj.timestamp !== 'string' || Number.isNaN(Date.parse(obj.timestamp))) return false;
  if (typeof obj.vault_id !== 'string' || !VAULT_ID_RE.test(obj.vault_id) || obj.vault_id === '.' || obj.vault_id === '..') return false;
  if (typeof obj.intake_id !== 'string' || !VAULT_ID_RE.test(obj.intake_id)) return false;
  if (typeof obj.content_hash !== 'string' || !SHA256_RE.test(obj.content_hash)) return false;
  if (!ALLOWED_ROUTES.has(obj.route)) return false;
  if (!ALLOWED_VERDICTS.has(obj.verdict_at_approval)) return false;
  if (!isPlainObject(obj.counts_at_approval)) return false;
  for (const k of ['high', 'medium', 'low']) {
    if (!Number.isInteger(obj.counts_at_approval[k]) || obj.counts_at_approval[k] < 0) return false;
  }
  if (typeof obj.title !== 'string' || obj.title.length === 0 || new RegExp(CONTROL_INVISIBLE_RE.source, 'u').test(obj.title)) return false;
  if (typeof obj.source !== 'string' || obj.source.length === 0 || new RegExp(CONTROL_INVISIBLE_RE.source, 'u').test(obj.source)) return false;
  if (obj.resolved_sha !== null && (typeof obj.resolved_sha !== 'string' || !SHA1_HEX_RE.test(obj.resolved_sha))) return false;
  if (obj.route === 'B') {
    if (
      typeof obj.target_path !== 'string' ||
      obj.target_path.length === 0 ||
      obj.target_path.length > 300 ||
      new RegExp(CONTROL_INVISIBLE_RE.source, 'u').test(obj.target_path)
    ) return false;
    if (typeof obj.target_sha256 !== 'string' || !SHA256_RE.test(obj.target_sha256)) return false;
  }
  return true;
}

/**
 * approvals.jsonl の連鎖検証。
 * 返り値: { ok: boolean, lines: Array<object>, lastHash: string|null, brokenFromIndex: number, errors: string[] }
 */
function verifyLedger(vaultRoot) {
  const lp = ledgerPath(vaultRoot);
  if (!fs.existsSync(lp)) {
    return { ok: true, lines: [], lastHash: null, brokenFromIndex: -1, errors: [] };
  }
  const raw = fs.readFileSync(lp, 'utf8');
  const rawLines = raw.split(/\r?\n/).filter((l) => l.length > 0);
  const parsed = [];
  const errors = [];
  let expectedPrev = null;
  let brokenFromIndex = -1;

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      errors.push(`ledger line ${i + 1}: invalid JSON`);
      if (brokenFromIndex === -1) brokenFromIndex = i;
      break;
    }
    if (!isPlainObject(obj)) {
      errors.push(`ledger line ${i + 1}: not an object`);
      if (brokenFromIndex === -1) brokenFromIndex = i;
      break;
    }
    if (!validateLedgerRecord(obj)) {
      errors.push(`ledger line ${i + 1}: missing or invalid protected fields`);
      if (brokenFromIndex === -1) brokenFromIndex = i;
    }
    if (obj.prev_hash !== expectedPrev) {
      errors.push(`ledger line ${i + 1}: prev_hash mismatch`);
      if (brokenFromIndex === -1) brokenFromIndex = i;
    }
    parsed.push(obj);
    expectedPrev = sha256(Buffer.from(line, 'utf8'));
  }

  return {
    ok: errors.length === 0,
    lines: parsed,
    lastHash: expectedPrev,
    brokenFromIndex,
    errors,
  };
}

/** 台帳に1行追記する（既存台帳が破損していれば拒否） */
function appendLedger(vaultRoot, record) {
  const state = verifyLedger(vaultRoot);
  if (!state.ok) {
    throw new VaultError(`ledger integrity error: ${state.errors.join('; ')}`);
  }
  const fullRecord = {
    ...record,
    prev_hash: state.lastHash,
  };
  const line = JSON.stringify(fullRecord);
  fs.mkdirSync(vaultRoot, { recursive: true });
  fs.appendFileSync(ledgerPath(vaultRoot), `${line}\n`, 'utf8');
  return fullRecord;
}

/** 読み取り専用属性を解除してから削除/上書きする補助 */
function chmodWritable(p) {
  try { fs.chmodSync(p, 0o666); } catch { /* ignore */ }
}

function rmTree(p) {
  if (!fs.existsSync(p)) return;
  const st = fs.lstatSync(p);
  if (st.isDirectory()) {
    for (const n of fs.readdirSync(p)) rmTree(path.join(p, n));
    fs.rmdirSync(p);
  } else {
    chmodWritable(p);
    fs.unlinkSync(p);
  }
}

function setReadOnlyRecursive(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) setReadOnlyRecursive(full);
    else if (ent.isFile()) {
      try { fs.chmodSync(full, 0o444); } catch { /* ignore */ }
    }
  }
}

const ALLOWED_APPROVERS = new Set(['tty', 'tty-batch']);

function buildLedgerFields(entry, action, timestamp, approver = 'tty') {
  if (!ALLOWED_APPROVERS.has(approver)) throw new VaultError('invalid approver');
  const rec = {
    timestamp,
    action,
    vault_id: entry.vault_id,
    intake_id: entry.intake_id,
    content_hash: entry.content_hash,
    route: entry.route,
    verdict_at_approval: entry.verdict_at_approval,
    counts_at_approval: entry.counts_at_approval,
    title: entry.title,
    source: entry.source,
    resolved_sha: entry.resolved_sha,
    approver,
  };
  if (entry.route === 'B') {
    rec.target_path = entry.target_path;
    rec.target_sha256 = entry.target_sha256;
    rec.target_sha256_before = entry.target_sha256_before ?? null;
  }
  return rec;
}

/**
 * vault に新規エントリを原子的に書き込む。
 * files: Array<{ rel: string, buf: Buffer }>
 * options.simulateCopyFailure: テスト用フック（rename 前に例外を投げる）
 */
function writeVaultEntry({ vaultRoot, entry, files, simulateCopyFailure = false, approver = 'tty' }) {
  if (!ALLOWED_APPROVERS.has(approver)) throw new VaultError('invalid approver');
  if (!validateEntry(entry)) throw new VaultError('invalid entry metadata');
  const entriesDir = path.join(vaultRoot, 'entries');
  fs.mkdirSync(entriesDir, { recursive: true });

  // 重複チェック（route A は同一 content_hash を拒否。route B は同一 content_hash + target_path + target_sha256 を拒否）
  for (const ent of fs.readdirSync(entriesDir, { withFileTypes: true })) {
    if (!ent.isDirectory() || ent.name.startsWith('.tmp-')) continue;
    if (ent.name === entry.vault_id) {
      throw new VaultError(`vault_id already exists: ${entry.vault_id}`);
    }
    const existingEntryPath = path.join(entriesDir, ent.name, 'entry.json');
    if (fs.existsSync(existingEntryPath)) {
      try {
        const ex = JSON.parse(fs.readFileSync(existingEntryPath, 'utf8'));
        if (ex && ex.content_hash === entry.content_hash) {
          if (entry.route === 'A' && ex.route === 'A') {
            throw new VaultError(`content_hash already approved: ${entry.content_hash}`);
          }
          if (
            entry.route === 'B' &&
            ex.route === 'B' &&
            ex.target_path === entry.target_path &&
            ex.target_sha256 === entry.target_sha256
          ) {
            throw new VaultError(`route B merge already recorded for same target state: ${entry.target_path}`);
          }
        }
      } catch (e) {
        if (e instanceof VaultError) throw e;
      }
    }
  }

  // 台帳が既に壊れていたら書き込まない
  const ledgerCheck = verifyLedger(vaultRoot);
  if (!ledgerCheck.ok) {
    throw new VaultError(`cannot write to vault: ${ledgerCheck.errors.join('; ')}`);
  }

  const tmpDir = path.join(entriesDir, `.tmp-${entry.vault_id}-${crypto.randomBytes(4).toString('hex')}`);
  const finalDir = path.join(entriesDir, entry.vault_id);
  const tmpFilesDir = path.join(tmpDir, 'files');

  try {
    fs.mkdirSync(tmpFilesDir, { recursive: true });
    for (const f of files) {
      const segs = f.rel.split('/');
      if (segs.some((s) => !s || s === '.' || s === '..') || f.rel.includes('\\')) {
        throw new VaultError(`unsafe relative path: ${f.rel}`);
      }
      const dest = path.join(tmpFilesDir, ...segs);
      if (!isInside(tmpFilesDir, dest)) throw new VaultError('path escapes tmp files dir');
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, f.buf);
    }

    if (simulateCopyFailure) {
      throw new VaultError('simulated copy failure');
    }

    // コピー後に再ハッシュして一致確認
    const hashed = hashVaultFilesDir(tmpFilesDir);
    if (hashed.hasSymlink || hashed.contentHash !== entry.content_hash) {
      throw new VaultError('post-copy content_hash verification failed');
    }

    fs.writeFileSync(path.join(tmpDir, 'entry.json'), JSON.stringify(entry, null, 2), 'utf8');
    setReadOnlyRecursive(tmpDir);

    fs.renameSync(tmpDir, finalDir);
  } catch (e) {
    rmTree(tmpDir);
    throw e;
  }

  // 台帳追記（万一失敗したら finalDir を削除してロールバック）
  try {
    appendLedger(vaultRoot, buildLedgerFields(entry, 'approve', entry.approved_at, approver));
  } catch (e) {
    rmTree(finalDir);
    throw e;
  }

  return { vaultDir: finalDir, entry };
}

/** vault エントリを revoked にする（物理削除はしない） */
function revokeVaultEntry({ vaultRoot, vaultId, now = new Date() }) {
  if (typeof vaultId !== 'string' || !VAULT_ID_RE.test(vaultId) || vaultId === '.' || vaultId === '..') {
    throw new VaultError('invalid vault_id');
  }
  const entryDir = path.join(vaultRoot, 'entries', vaultId);
  const entryPath = path.join(entryDir, 'entry.json');
  if (!fs.existsSync(entryPath)) {
    throw new VaultError(`vault entry not found: ${vaultId}`);
  }
  const entry = JSON.parse(fs.readFileSync(entryPath, 'utf8'));
  if (!validateEntry(entry)) {
    throw new VaultError(`corrupt entry.json: ${vaultId}`);
  }
  if (entry.status === 'revoked') {
    throw new VaultError(`already revoked: ${vaultId}`);
  }

  const ts = now.toISOString();
  const updated = { ...entry, status: 'revoked', revoked_at: ts };

  appendLedger(vaultRoot, buildLedgerFields(entry, 'revoke', ts));

  chmodWritable(entryPath);
  fs.writeFileSync(entryPath, JSON.stringify(updated, null, 2), 'utf8');
  try { fs.chmodSync(entryPath, 0o444); } catch { /* ignore */ }

  return updated;
}

function sameCounts(a, b) {
  return Boolean(a && b && a.high === b.high && a.medium === b.medium && a.low === b.low);
}

/**
 * vault 全体を読み込み、整合性検証を行う（fail-closed）。
 * 不整合な項目は除外し、warnings に警告文字列を追加する。
 * 返り値: { items (active route A), merged (active route B), revoked, warnings }
 */
function loadVault(vaultRoot = DEFAULT_VAULT_ROOT) {
  const items = [];
  const merged = [];
  const revoked = [];
  const warnings = [];

  const entriesDir = path.join(vaultRoot, 'entries');
  if (!fs.existsSync(entriesDir)) {
    return { items, merged, revoked, warnings };
  }

  const ledger = verifyLedger(vaultRoot);
  if (!ledger.ok) {
    for (const err of ledger.errors) {
      warnings.push(`vault ledger integrity error (${err})`);
    }
  }

  // 台帳から有効な approve レコードを vault_id ごとに集計（破損箇所より前の行のみ信頼）
  const validLedgerEnd = ledger.ok ? ledger.lines.length : ledger.brokenFromIndex;
  const approvedInLedger = new Map();
  const revokedInLedger = new Set();
  for (let i = 0; i < validLedgerEnd; i++) {
    const rec = ledger.lines[i];
    if (rec && rec.action === 'approve' && typeof rec.vault_id === 'string') {
      approvedInLedger.set(rec.vault_id, rec);
    } else if (rec && rec.action === 'revoke' && typeof rec.vault_id === 'string') {
      revokedInLedger.add(rec.vault_id);
    }
  }

  const dirs = fs.readdirSync(entriesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('.tmp-'))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  for (const d of dirs) {
    const vaultId = d.name;
    const entryDir = path.join(entriesDir, vaultId);
    const entryPath = path.join(entryDir, 'entry.json');
    const filesDir = path.join(entryDir, 'files');

    if (!fs.existsSync(entryPath)) {
      warnings.push(`vault entry ${vaultId}: missing entry.json (excluded)`);
      continue;
    }

    let entry;
    try {
      entry = JSON.parse(fs.readFileSync(entryPath, 'utf8'));
    } catch {
      warnings.push(`vault entry ${vaultId}: invalid entry.json (excluded)`);
      continue;
    }

    if (!validateEntry(entry) || entry.vault_id !== vaultId) {
      warnings.push(`vault entry ${vaultId}: schema or id mismatch (excluded)`);
      continue;
    }

    if (entry.status === 'revoked' || revokedInLedger.has(vaultId)) {
      revoked.push(entry);
      continue;
    }

    // 台帳全体が壊れている場合、または台帳に承認レコードがない場合は fail-closed で除外
    if (!ledger.ok) {
      warnings.push(`vault entry ${vaultId}: excluded due to ledger integrity failure`);
      continue;
    }

    const ledgerRec = approvedInLedger.get(vaultId);
    if (!ledgerRec) {
      warnings.push(`vault entry ${vaultId}: missing ledger approval record (excluded)`);
      continue;
    }

    // 台帳レコードと entry.json の全重要フィールド一致確認（#14-a: title/source/resolved_sha/counts/route B 対象含む）
    const routeBMatch = entry.route !== 'B' || (
      ledgerRec.target_path === entry.target_path &&
      ledgerRec.target_sha256 === entry.target_sha256
    );
    if (
      ledgerRec.content_hash !== entry.content_hash ||
      ledgerRec.intake_id !== entry.intake_id ||
      ledgerRec.route !== entry.route ||
      ledgerRec.verdict_at_approval !== entry.verdict_at_approval ||
      ledgerRec.timestamp !== entry.approved_at ||
      ledgerRec.title !== entry.title ||
      ledgerRec.source !== entry.source ||
      ledgerRec.resolved_sha !== entry.resolved_sha ||
      !sameCounts(ledgerRec.counts_at_approval, entry.counts_at_approval) ||
      !routeBMatch
    ) {
      warnings.push(`vault entry ${vaultId}: ledger/entry mismatch (excluded)`);
      continue;
    }

    if (!fs.existsSync(filesDir)) {
      warnings.push(`vault entry ${vaultId}: missing files directory (excluded)`);
      continue;
    }

    const hashed = hashVaultFilesDir(filesDir);
    if (hashed.hasSymlink) {
      warnings.push(`vault entry ${vaultId}: symlink detected in files (excluded)`);
      continue;
    }
    if (hashed.contentHash !== entry.content_hash) {
      warnings.push(`vault entry ${vaultId}: content_hash mismatch (excluded)`);
      continue;
    }

    const loadedItem = {
      ...entry,
      vaultDir: entryDir,
      filesDir,
      files: hashed.files,
    };
    if (entry.route === 'B') {
      merged.push(loadedItem);
    } else {
      items.push(loadedItem);
    }
  }

  return { items, merged, revoked, warnings };
}

/**
 * ルート C 昇格候補の適格判定（kb_feedback.json の実測値に基づく可視化用）。
 * search_kb.js の記録仕様に合わせ、direct(useful/miss) と query_feedback を合算し、
 * 直近30日の文脈付き useful を基準とする。
 */
function evaluatePromotionEligibility(items, feedbackData, now = new Date()) {
  const articles = (feedbackData && isPlainObject(feedbackData.articles)) ? feedbackData.articles : {};
  const nowMs = now.getTime();
  const cutoffMs = nowMs - 30 * 24 * 60 * 60 * 1000;

  return (Array.isArray(items) ? items : []).map((item) => {
    const fb = isPlainObject(articles[`vault:${item.vault_id}`]) ? articles[`vault:${item.vault_id}`] : {};
    const directUseful = Number.isInteger(fb.useful) && fb.useful >= 0 ? fb.useful : 0;
    const directMiss = Number.isInteger(fb.miss) && fb.miss >= 0 ? fb.miss : 0;
    const qf = Array.isArray(fb.query_feedback) ? fb.query_feedback : [];

    const qfUseful = qf.filter((x) => x && x.type === 'useful');
    const qfMiss = qf.filter((x) => x && x.type === 'miss');
    const usefulTotal = directUseful + qfUseful.length;
    const missTotal = directMiss + qfMiss.length;

    const inWindow = (x) => {
      if (!x || typeof x.at !== 'string') return false;
      const ms = Date.parse(x.at);
      return !Number.isNaN(ms) && ms >= cutoffMs && ms <= nowMs;
    };
    const recentUsefulList = qfUseful.filter(inWindow);
    const recentMissList = qfMiss.filter(inWindow);
    const distinctContexts30d = new Set(
      recentUsefulList
        .map((x) => (typeof x.query === 'string' ? x.query.trim().toLowerCase() : ''))
        .filter((q) => q.length > 0)
    ).size;

    const reasons = [];
    if (item.status !== 'active') reasons.push('not active');
    if (item.route !== 'A') reasons.push(`route is ${item.route}`);
    if (item.verdict_at_approval !== 'NO_FLAGS') reasons.push(`verdict is ${item.verdict_at_approval}`);
    if (recentUsefulList.length < 3) reasons.push(`recent_useful_30d ${recentUsefulList.length} < 3`);
    if (distinctContexts30d < 2) reasons.push(`distinct_contexts_30d ${distinctContexts30d} < 2`);
    if (missTotal > usefulTotal) reasons.push(`miss_total ${missTotal} > useful_total ${usefulTotal}`);
    if (recentMissList.length > recentUsefulList.length) reasons.push(`recent_miss_30d ${recentMissList.length} > recent_useful_30d ${recentUsefulList.length}`);

    return {
      vault_id: item.vault_id,
      title: item.title,
      verdict_at_approval: item.verdict_at_approval,
      eligible: reasons.length === 0,
      reasons,
      metrics: {
        useful_total: usefulTotal,
        miss_total: missTotal,
        recent_useful_30d: recentUsefulList.length,
        recent_miss_30d: recentMissList.length,
        distinct_contexts_30d: distinctContexts30d,
      },
    };
  });
}

function annotateVaultEntry({ vaultRoot = DEFAULT_VAULT_ROOT, vaultId, keywordsJa, useCases }) {
  if (typeof vaultId !== 'string' || !VAULT_ID_RE.test(vaultId) || vaultId === '.' || vaultId === '..') {
    throw new VaultError('invalid vault_id');
  }
  const entryDir = path.join(vaultRoot, 'entries', vaultId);
  const entryPath = path.join(entryDir, 'entry.json');
  if (!fs.existsSync(entryPath)) {
    throw new VaultError(`vault entry not found: ${vaultId}`);
  }
  const entry = JSON.parse(fs.readFileSync(entryPath, 'utf8'));
  if (!validateEntry(entry)) {
    throw new VaultError(`corrupt vault entry: ${vaultId}`);
  }
  const updated = { ...entry };
  if (keywordsJa !== undefined) {
    const normKw = normalizeKeywordsJa(keywordsJa);
    if (normKw.length > 0) updated.keywords_ja = normKw;
    else delete updated.keywords_ja;
  }
  if (useCases !== undefined) {
    const normUc = normalizeUseCases(useCases);
    if (normUc) updated.use_cases = normUc;
    else delete updated.use_cases;
  }
  if (!validateEntry(updated)) {
    throw new VaultError('invalid annotation metadata');
  }
  chmodWritable(entryPath);
  fs.writeFileSync(entryPath, JSON.stringify(updated, null, 2), 'utf8');
  try { fs.chmodSync(entryPath, 0o444); } catch { /* ignore */ }
  return updated;
}

module.exports = {
  DEFAULT_VAULT_ROOT,
  VaultError,
  sha256,
  computeContentHash,
  isInside,
  resolveSafeVaultFilePath,
  walkFiles,
  hashVaultFilesDir,
  sanitizeTitle,
  normalizeKeywordsJa,
  normalizeUseCases,
  extractTitle,
  validateEntry,
  validateLedgerRecord,
  verifyLedger,
  appendLedger,
  writeVaultEntry,
  revokeVaultEntry,
  annotateVaultEntry,
  loadVault,
  evaluatePromotionEligibility,
};
