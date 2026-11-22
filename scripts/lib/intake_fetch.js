/**
 * 外部スキルの安全な取得と隔離。
 * - 入力は GitHub URL か --file のみ。アーカイブ取得・git clone は使わない。
 * - gh api を execFileSync（シェル非経由）で呼ぶ。ghRunner(args) -> string を注入可能（テストはモック）。
 * - 許可拡張子のテキストだけを取得し、ファイル内容は標準出力に出さない。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const DEFAULT_QUARANTINE_ROOT = path.join(__dirname, '..', '..', 'data', 'quarantine');
const ALLOWED_EXT = new Set(['.md', '.txt', '.json', '.yaml', '.yml', '.toml']);
const LIMITS = { maxFileBytes: 200 * 1024, maxTotalBytes: 2 * 1024 * 1024, maxFiles: 200 };
const NAME_RE = /^[A-Za-z0-9._-]{1,100}$/;
const REF_RE = /^[A-Za-z0-9._\/-]{1,200}$/;
const SHA_RE = /^[0-9a-f]{40}$/;
const RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

class IntakeError extends Error {}

function sanitizeForLog(s) {
  return String(s).replace(/[^\x20-\x7E]/g, '?').slice(0, 120);
}

function defaultGhRunner(args) {
  try {
    return execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 60000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    // トークンや本文を含みうる e.message / stderr は出さず、短い定型文にする
    throw new IntakeError(`gh api failed (status ${e && e.status !== undefined ? e.status : 'unknown'})`);
  }
}

/** git blob SHA-1: sha1("blob <len>\0" + data) */
function gitBlobSha1(buf) {
  const h = crypto.createHash('sha1');
  h.update(`blob ${buf.length}\0`);
  h.update(buf);
  return h.digest('hex');
}

/** リポジトリ相対パスの検証。問題なければ null、あれば理由文字列 */
function validateRelPath(rel) {
  if (typeof rel !== 'string' || rel.length === 0) return 'empty';
  if (rel.length > 500) return 'too_long';
  if (/[\u0000-\u001F\u007F-\u009F]/.test(rel)) return 'control_char';
  if (/[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]|[\u{E0000}-\u{E007F}]/u.test(rel)) return 'invisible_char';
  if (rel.includes('\\')) return 'backslash';
  if (rel.startsWith('/')) return 'absolute';
  if (/^[A-Za-z]:/.test(rel)) return 'drive_letter';
  if (rel.includes(':')) return 'colon';
  if (/[<>"|?*]/.test(rel)) return 'reserved_char';
  for (const seg of rel.split('/')) {
    if (seg === '') return 'empty_segment';
    if (seg === '.' || seg === '..') return 'dot_segment';
    if (/[. ]$/.test(seg)) return 'trailing_dot_or_space';
    if (RESERVED_RE.test(seg.split('.')[0].trim())) return 'reserved_name';
  }
  return null;
}

/** 解決後パスが base 配下か（path.relative で判定） */
function isInside(base, target) {
  const rel = path.relative(path.resolve(base), path.resolve(target));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * GitHub URL を解析。許可: https://github.com/<owner>/<repo>[/tree|blob/<ref>[/<path>]]
 * 戻り値: { owner, repo, kind: 'root'|'tree'|'blob', rest: string[] }（rest は ref+path の候補セグメント）
 */
function parseGithubUrl(input) {
  let u;
  try { u = new URL(String(input).trim()); } catch { throw new IntakeError('rejected: not a valid URL (use a GitHub URL or --file with pasted text)'); }
  if (u.protocol !== 'https:' || u.hostname !== 'github.com' || u.username || u.password || u.port) {
    throw new IntakeError('rejected: only https://github.com URLs are accepted (paste the content into a file and use --file)');
  }
  if (u.search || u.hash) throw new IntakeError('rejected: URL must not contain a query or fragment');
  const segs = u.pathname.split('/').filter((s) => s !== '');
  if (segs.length < 2) throw new IntakeError('rejected: URL must be https://github.com/<owner>/<repo>[/tree/<ref>[/<path>]]');
  const owner = segs[0];
  const repo = segs[1].replace(/\.git$/, '');
  if (!NAME_RE.test(owner) || owner === '.' || owner === '..') throw new IntakeError('rejected: invalid owner');
  if (!NAME_RE.test(repo) || repo === '.' || repo === '..') throw new IntakeError('rejected: invalid repo');
  if (segs.length === 2) return { owner, repo, kind: 'root', rest: [] };
  const kind = segs[2];
  if ((kind !== 'tree' && kind !== 'blob') || segs.length < 4) throw new IntakeError('rejected: unsupported GitHub URL form');
  const rest = segs.slice(3).map((s) => { try { return decodeURIComponent(s); } catch { return s; } });
  for (const s of rest) { if (s === '..' || s === '.' || /[\u0000-\u001F\/\\]/.test(s)) throw new IntakeError('rejected: bad path in URL'); }
  return { owner, repo, kind, rest };
}

function parseJson(text, what) {
  try { return JSON.parse(text); } catch { throw new IntakeError(`bad response (${what})`); }
}

/** ref 候補（ref にスラッシュを含みうる）を前から順に解決して { sha, ref, subpath } を返す */
function resolveCommit(runner, p) {
  const base = `repos/${p.owner}/${p.repo}`;
  const candidates = [];
  if (p.kind === 'root') candidates.push({ ref: 'HEAD', sub: [] });
  else {
    for (let i = 1; i <= p.rest.length; i++) candidates.push({ ref: p.rest.slice(0, i).join('/'), sub: p.rest.slice(i) });
  }
  for (const c of candidates) {
    if (!REF_RE.test(c.ref) || c.ref.includes('..')) continue;
    if (p.kind === 'blob' && c.sub.length === 0) continue; // blob は ref の後にファイルパスが必要
    let res;
    try { res = parseJson(runner(['api', `${base}/commits/${c.ref}`]), 'commit'); } catch { continue; }
    if (res && typeof res.sha === 'string' && SHA_RE.test(res.sha)) return { sha: res.sha, ref: c.ref, sub: c.sub };
  }
  throw new IntakeError('rejected: could not resolve ref to a commit SHA');
}

function timestampId(now, owner, repo) {
  const d = now;
  const p2 = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
  return `${stamp}-${owner}-${repo}`.replace(/[^A-Za-z0-9._-]/g, '_');
}

/** 隔離ディレクトリを新規作成して { id, qdir, filesDir } を返す（既存IDは連番で回避） */
function createQuarantineDir(root, baseId) {
  fs.mkdirSync(root, { recursive: true });
  for (let n = 0; n < 100; n++) {
    const id = n === 0 ? baseId : `${baseId}-${n + 1}`;
    const qdir = path.join(root, id);
    try { fs.mkdirSync(qdir); } catch (e) { if (e.code === 'EEXIST') continue; throw e; }
    const filesDir = path.join(qdir, 'files');
    fs.mkdirSync(filesDir);
    return { id, qdir, filesDir };
  }
  throw new IntakeError('could not allocate an intake id');
}

function writeQuarantined(filesDir, rel, buf) {
  const dest = path.join(filesDir, ...rel.split('/'));
  if (!isInside(filesDir, dest)) throw new IntakeError('path escapes quarantine');
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buf, { flag: 'wx', mode: 0o444 });
  fs.chmodSync(dest, 0o444);
}

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

function contentHash(files) {
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return sha256(Buffer.from(sorted.map((f) => `${f.path}\0${f.sha256}\n`).join(''), 'utf8'));
}

function finalizeManifest(qdir, m) {
  m.files.sort((a, b) => (a.path < b.path ? -1 : 1));
  m.content_hash = contentHash(m.files);
  fs.writeFileSync(path.join(qdir, 'manifest.json'), JSON.stringify(m, null, 2), 'utf8');
}

function summarize(m) {
  const reasons = {};
  for (const s of m.skipped) reasons[s.reason] = (reasons[s.reason] || 0) + 1;
  return { intake_id: m.intake_id, fetched: m.files.length, skipped: m.skipped.length, skipped_reasons: reasons, scripts_present: m.scripts_present, resolved_sha: m.resolved_sha };
}

/**
 * GitHub から取得して隔離する。
 * opts: { ghRunner, quarantineRoot, now }
 */
function fetchGithub(url, opts = {}) {
  const runner = opts.ghRunner || defaultGhRunner;
  const root = opts.quarantineRoot || DEFAULT_QUARANTINE_ROOT;
  const now = opts.now || new Date();
  const p = parseGithubUrl(url);
  const base = `repos/${p.owner}/${p.repo}`;
  const resolved = resolveCommit(runner, p);

  const treeRes = parseJson(runner(['api', `${base}/git/trees/${resolved.sha}?recursive=1`]), 'tree');
  if (!treeRes || treeRes.truncated === true) throw new IntakeError('rejected: tree is truncated (too large to fetch safely)');
  if (!Array.isArray(treeRes.tree)) throw new IntakeError('bad response (tree)');

  const subPath = resolved.sub.join('/');
  let entries = treeRes.tree.filter((e) => e && typeof e === 'object');
  if (p.kind === 'blob') entries = entries.filter((e) => e.path === subPath);
  else if (subPath) entries = entries.filter((e) => typeof e.path === 'string' && (e.path === subPath || e.path.startsWith(`${subPath}/`)));
  entries = entries.filter((e) => e.type !== 'tree' && !(e.mode === '040000'));
  entries.sort((a, b) => (String(a.path) < String(b.path) ? -1 : 1));

  const { id, qdir, filesDir } = createQuarantineDir(root, timestampId(now, p.owner, p.repo));
  const manifest = {
    intake_id: id,
    source: `https://github.com/${p.owner}/${p.repo}${p.kind === 'root' ? '' : `/${p.kind}/${resolved.ref}${subPath ? `/${subPath}` : ''}`}`,
    source_type: 'github',
    resolved_sha: resolved.sha,
    fetched_at: now.toISOString(),
    files: [],
    skipped: [],
    scripts_present: false,
    content_hash: null,
  };
  const skip = (e, reason) => {
    const rel = typeof e.path === 'string' ? e.path : '';
    const ext = path.posix.extname(rel).toLowerCase();
    manifest.skipped.push({ path: sanitizeForLog(rel), size: Number.isFinite(e.size) ? e.size : null, ext: sanitizeForLog(ext), reason });
  };

  let total = 0;
  const seenLower = new Set();
  for (const e of entries) {
    const rel = e.path;
    const bad = validateRelPath(rel);
    if (bad) { skip(e, 'bad_path'); continue; }
    if (e.mode === '120000') { skip(e, 'symlink'); continue; }
    if (e.mode === '160000' || e.type === 'commit') { skip(e, 'submodule'); continue; }
    if (e.type !== 'blob' || typeof e.sha !== 'string' || !SHA_RE.test(e.sha)) { skip(e, 'bad_entry'); continue; }
    const ext = path.posix.extname(rel).toLowerCase();
    if (!ALLOWED_EXT.has(ext)) { skip(e, 'not_allowed_ext'); manifest.scripts_present = true; continue; }
    if (!Number.isFinite(e.size) || e.size < 0) { skip(e, 'bad_entry'); continue; }
    if (e.size > LIMITS.maxFileBytes) { skip(e, 'too_large'); continue; }
    if (manifest.files.length >= LIMITS.maxFiles) { skip(e, 'too_many_files'); continue; }
    if (total + e.size > LIMITS.maxTotalBytes) { skip(e, 'total_too_large'); continue; }
    const lower = rel.toLowerCase();
    if (seenLower.has(lower)) { skip(e, 'duplicate_path'); continue; }

    let blob;
    try { blob = parseJson(runner(['api', `${base}/git/blobs/${e.sha}`]), 'blob'); } catch { skip(e, 'fetch_error'); continue; }
    if (!blob || blob.encoding !== 'base64' || typeof blob.content !== 'string') { skip(e, 'bad_blob'); continue; }
    const buf = Buffer.from(blob.content.replace(/\s+/g, ''), 'base64');
    if (buf.length > LIMITS.maxFileBytes) { skip(e, 'too_large'); continue; }
    if (total + buf.length > LIMITS.maxTotalBytes) { skip(e, 'total_too_large'); continue; }
    if (gitBlobSha1(buf) !== e.sha) { skip(e, 'sha_mismatch'); continue; }

    try { writeQuarantined(filesDir, rel, buf); } catch { skip(e, 'write_error'); continue; }
    seenLower.add(lower);
    total += buf.length;
    manifest.files.push({ path: rel, size: buf.length, sha256: sha256(buf) });
  }
  finalizeManifest(qdir, manifest);
  return { ...summarize(manifest), qdir };
}

/** 人間が貼り付けて保存したテキストを pasted.md として隔離 */
function fetchFile(filePath, opts = {}) {
  const root = opts.quarantineRoot || DEFAULT_QUARANTINE_ROOT;
  const now = opts.now || new Date();
  let st;
  try { st = fs.statSync(filePath); } catch { throw new IntakeError('rejected: file not found'); }
  if (!st.isFile()) throw new IntakeError('rejected: not a regular file');
  if (st.size > LIMITS.maxFileBytes) throw new IntakeError('rejected: file exceeds the 200KB limit');
  const buf = fs.readFileSync(filePath);
  const { id, qdir, filesDir } = createQuarantineDir(root, timestampId(now, 'local', 'pasted'));
  writeQuarantined(filesDir, 'pasted.md', buf);
  const manifest = {
    intake_id: id,
    source: 'pasted (--file)',
    source_type: 'file',
    resolved_sha: null,
    fetched_at: now.toISOString(),
    files: [{ path: 'pasted.md', size: buf.length, sha256: sha256(buf) }],
    skipped: [],
    scripts_present: false,
    content_hash: null,
  };
  finalizeManifest(qdir, manifest);
  return { ...summarize(manifest), qdir };
}

module.exports = {
  fetchGithub, fetchFile, parseGithubUrl, validateRelPath, gitBlobSha1, isInside, contentHash,
  IntakeError, DEFAULT_QUARANTINE_ROOT, LIMITS, ALLOWED_EXT,
};
