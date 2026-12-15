/**
 * 承認済み外部スキルのプロジェクト単位有効化（追加検査・導入先検証・導入台帳・導入/解除/状態確認）。
 * すべて fail-closed。対話（TTY・打鍵）は CLI 側（scripts/skill_activate.js）が担当する。
 * 仕様: .claude/plans/skill-activation-phase5.md
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const vault = require('./skill_vault.js');

const DEFAULT_VESPER_ROOT = path.join(__dirname, '..', '..');
const LEDGER_RELATIVE = path.join('data', 'skill_activations', 'activations.jsonl');
const NAME_RE = /^[a-z][a-z0-9-]{0,63}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const WINDOWS_RESERVED_RE = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(\..*)?$/i;
const UNSAFE_CHARS = '[\\p{Cc}\\p{Cf}\\p{Co}\\p{Cs}\\p{Zl}\\p{Zp}\\p{Default_Ignorable_Code_Point}]';
const UNSAFE_TEST_RE = new RegExp(UNSAFE_CHARS, 'u');
const UNSAFE_ALL_RE = new RegExp(UNSAFE_CHARS, 'gu');
const ALLOWED_KEYS = new Set(['name', 'description', 'license', 'metadata', 'compatibility']);
const BLOCK_INDICATORS = new Set(['>', '>-', '|', '|-']);
const MAX_DESCRIPTION = 1024;
const EXEMPT_BASENAME_RE = /^(license|notice)(\.(md|txt))?$/i;

class ActivateError extends Error {}

/** 表示用の無害化（制御・双方向・ゼロ幅・タグ文字などを置換） */
function sanitizeDisplay(s) {
  return String(s ?? '').replace(UNSAFE_ALL_RE, '?');
}

// ---------------------------------------------------------------- frontmatter

function parseScalar(raw) {
  const value = raw.replace(/ +$/, '');
  if (value === '') return { error: 'empty value' };
  const q = value[0];
  if (q === '"' || q === "'") {
    if (value.length < 2 || value[value.length - 1] !== q) return { error: 'unterminated or trailing content after quoted value' };
    const inner = value.slice(1, -1);
    if (inner.includes(q) || inner.includes('\\')) return { error: 'escape or same quote inside quoted value' };
    return { value: inner, quoted: true };
  }
  if (/^[-?:,[\]{}#&*!|>%@`]/.test(value)) return { error: 'value starts with a YAML indicator' };
  if (value.includes(': ') || value.includes(' #') || value.endsWith(':')) return { error: 'ambiguous plain value (": ", " #" or trailing ":")' };
  return { value, quoted: false };
}

/** YAML の処理系によって文字列以外に解釈され得る素の値 */
const NON_STRING_PLAIN = [
  /^(~|null|true|false|yes|no|on|off|y|n)$/i,
  /^[-+]?(\d[\d_]*(\.[\d_]*)?|\.\d[\d_]*)(e[-+]?\d+)?$/i, // 整数（先頭0の8進を含む）、小数、指数
  /^[-+]?0(x[0-9a-f_]+|o[0-7_]+|b[01_]+)$/i,
  /^[-+]?\.(inf|nan)$/i,
  /^\d{4}-\d\d?-\d\d?((t| +)\d\d?:\d\d.*)?$/i, // 日付、日時
  /^[-+]?\d[\d_]*(:[0-5]?\d)+(\.[\d_]*)?$/, // 60進
];

function isNonStringPlain(scalar) {
  return !scalar.quoted && NON_STRING_PLAIN.some((re) => re.test(scalar.value));
}

/** SKILL.md の frontmatter を厳格に解釈する。解釈できない形はすべて拒否 */
function parseFrontmatter(buf) {
  const fail = (reason) => ({ ok: false, reason: `frontmatter: ${reason}` });
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return fail('BOM is not allowed');
  if (buf.includes(0)) return fail('NUL byte');
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf);
  } catch {
    return fail('invalid UTF-8');
  }
  if (/\r(?!\n)/.test(text)) return fail('newline must be LF or CRLF');
  const lines = text.split(/\r?\n/);
  if (lines[0] !== '---') return fail('first line must be ---');
  const end = lines.indexOf('---', 1);
  if (end === -1) return fail('closing --- not found');
  const body = lines.slice(1, end);
  if (body.some((l) => UNSAFE_TEST_RE.test(l))) return fail('tab, control or invisible character');
  if (body.some((l) => l.includes('---'))) return fail('"---" is not allowed inside frontmatter');

  const seen = new Set();
  const values = {};
  let i = 0;
  while (i < body.length) {
    const m = /^([A-Za-z][A-Za-z0-9_-]*):(?: +(.*))?$/.exec(body[i]);
    if (!m) return fail(`unsupported line ${i + 2}`);
    const key = m[1];
    const raw = (m[2] || '').replace(/ +$/, '');
    if (seen.has(key.toLowerCase())) return fail(`duplicate key ${key}`);
    seen.add(key.toLowerCase());
    if (!ALLOWED_KEYS.has(key)) return fail(`key not allowed: ${key}`);
    i++;

    if (key === 'description' && BLOCK_INDICATORS.has(raw)) {
      const block = [];
      let indent = 0;
      while (i < body.length && body[i].startsWith(' ')) {
        const n = body[i].length - body[i].replace(/^ +/, '').length;
        if (indent === 0) indent = n;
        if (indent < 2 || n !== indent || n === body[i].length) return fail('block scalar indentation must be a constant 2 or more spaces');
        block.push(body[i].slice(indent).replace(/ +$/, ''));
        i++;
      }
      if (block.length === 0) return fail('empty block scalar');
      values.description = block.join(raw[0] === '>' ? ' ' : '\n');
    } else if (key === 'metadata') {
      if (raw !== '') return fail('metadata must be an indented string map');
      const sub = new Set();
      let indent = 0;
      while (i < body.length && body[i].startsWith(' ')) {
        const mm = /^( +)([A-Za-z][A-Za-z0-9_-]*): +(.*)$/.exec(body[i]);
        if (!mm) return fail(`unsupported metadata line ${i + 2}`);
        if (indent === 0) indent = mm[1].length;
        if (mm[1].length !== indent) return fail('metadata allows only one indent level');
        if (sub.has(mm[2].toLowerCase())) return fail(`duplicate metadata key ${mm[2]}`);
        sub.add(mm[2].toLowerCase());
        const s = parseScalar(mm[3]);
        if (s.error) return fail(`metadata.${mm[2]}: ${s.error}`);
        if (isNonStringPlain(s)) return fail(`metadata.${mm[2]}: value is not a string`);
        i++;
      }
      if (sub.size === 0) return fail('metadata map is empty');
    } else {
      const s = parseScalar(raw);
      if (s.error) return fail(`${key}: ${s.error}`);
      if (isNonStringPlain(s)) return fail(`${key}: value is not a string`);
      values[key] = s.value;
    }
  }

  if (!values.name) return fail('name is required');
  if (!values.description || values.description.trim() === '') return fail('description is required');
  if ([...values.description].length > MAX_DESCRIPTION) return fail(`description is longer than ${MAX_DESCRIPTION} characters`);
  return { ok: true, name: values.name, description: values.description };
}

// ---------------------------------------------------------------- 追加検査

function nameError(name) {
  if (!NAME_RE.test(name)) return 'name must match ^[a-z][a-z0-9-]{0,63}$';
  if (WINDOWS_RESERVED_RE.test(name)) return 'name is a Windows reserved name';
  return null;
}

function unsafeSegment(seg) {
  return seg === '' || seg.startsWith('.') || /[. ]$/.test(seg) || /[:\\<>"|?*]/.test(seg)
    || WINDOWS_RESERVED_RE.test(seg) || UNSAFE_TEST_RE.test(seg);
}

function hasExecSyntax(text) {
  return /!`/.test(text) || /(`{3,}|~{3,})[^\S\r\n]*!/.test(text);
}

function listSkillDirs(files) {
  return files
    .filter((f) => path.posix.basename(f.path) === 'SKILL.md')
    .map((f) => path.posix.dirname(f.path))
    .sort();
}

/** 除外ファイルを指し得る文字列（相対パス、拡張子付きファイル名、ディレクトリ名/） */
function excludedPatterns(excluded) {
  const out = new Set();
  for (const rel of excluded) {
    const segs = rel.split('/');
    const base = segs[segs.length - 1];
    // 免除はファイル自体の参照だけ。親ディレクトリ名の参照は免除ファイルでも検査する
    if (!EXEMPT_BASENAME_RE.test(base)) {
      out.add(rel.toLowerCase());
      if (path.posix.extname(base)) out.add(base.toLowerCase());
    }
    for (const dir of segs.slice(0, -1)) out.add(`${dir.toLowerCase()}/`);
  }
  return [...out].sort();
}

/**
 * loadVault() の item 1件に追加検査を当てる（読み取り専用）。
 * 返り値: { ok, reasons, candidates, skillDir, name, description, copy, excluded, warnings }
 */
function inspectEntry(item, { skill } = {}) {
  const res = {
    ok: false, reasons: [], candidates: listSkillDirs(item.files),
    skillDir: null, name: null, description: null, copy: [], excluded: [], warnings: [],
  };
  const { candidates } = res;
  if (candidates.length === 0) {
    res.reasons.push('no SKILL.md found');
    return res;
  }
  if (skill !== undefined) {
    if (!candidates.includes(skill)) {
      res.reasons.push(`--skill does not match any candidate: ${skill}`);
      return res;
    }
    res.skillDir = skill;
  } else if (candidates.length === 1) {
    [res.skillDir] = candidates;
  } else {
    res.reasons.push(`multiple skills (${candidates.length}): specify --skill`);
    return res;
  }

  const prefix = res.skillDir === '.' ? '' : `${res.skillDir}/`;
  const nested = candidates
    .filter((c) => c !== res.skillDir && c !== '.' && c.startsWith(prefix))
    .map((c) => `${c.slice(prefix.length)}/`);
  const selected = [];
  for (const f of item.files) {
    if (!f.path.startsWith(prefix)) continue;
    const rel = f.path.slice(prefix.length);
    if (nested.some((n) => rel.startsWith(n)) || !/\.md$/i.test(rel)) res.excluded.push(rel);
    else selected.push({ rel, source: f });
  }

  const seenPaths = new Map();
  for (const { rel } of selected) {
    const segs = rel.split('/');
    if (segs.some(unsafeSegment)) res.reasons.push(`unsafe file path: ${rel}`);
    for (let i = 1; i <= segs.length; i++) {
      const p = segs.slice(0, i).join('/');
      const key = p.toLowerCase();
      if (seenPaths.has(key) && seenPaths.get(key) !== p) res.reasons.push(`paths differ only in case: ${p}`);
      seenPaths.set(key, p);
    }
  }

  const patterns = excludedPatterns(res.excluded);
  for (const { rel, source } of selected) {
    const buf = fs.readFileSync(path.join(item.filesDir, ...source.path.split('/')));
    if (vault.sha256(buf) !== source.sha256) {
      res.reasons.push(`file changed after vault verification: ${rel}`);
      continue;
    }
    let text = null;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch { /* 下で拒否 */ }
    if (text === null || buf.includes(0)) {
      res.reasons.push(`not valid UTF-8 text: ${rel}`);
      continue;
    }
    if (hasExecSyntax(text)) res.reasons.push(`command execution syntax: ${rel}`);
    // バックスラッシュ区切りも / と同じに扱う
    const slashed = text.replace(/\\+/g, '/');
    const lower = slashed.toLowerCase();
    const hits = patterns.filter((p) => lower.includes(p));
    if (hits.length > 0) res.reasons.push(`reference to excluded file in ${rel}: ${hits.join(', ')}`);
    if (slashed.includes('../')) res.warnings.push(`"../" found in ${rel} (possible reference outside the skill)`);

    const lineCount = text === '' ? 0 : text.replace(/\r?\n$/, '').split('\n').length;
    res.copy.push({ rel, size: buf.length, lines: lineCount, sha256: source.sha256, buf });

    if (rel === 'SKILL.md') {
      const fm = parseFrontmatter(buf);
      if (!fm.ok) {
        res.reasons.push(fm.reason);
      } else {
        const err = nameError(fm.name);
        if (err) res.reasons.push(err);
        res.name = fm.name;
        res.description = fm.description;
      }
    }
  }

  res.ok = res.reasons.length === 0;
  return res;
}

function findActiveItem(vaultRoot, vaultId) {
  const loaded = vault.loadVault(vaultRoot);
  const item = loaded.items.find((x) => x.vault_id === vaultId);
  if (item) return item;
  if (loaded.merged.some((x) => x.vault_id === vaultId)) throw new ActivateError('route B entry (merged record) cannot be installed');
  if (loaded.revoked.some((x) => x.vault_id === vaultId)) throw new ActivateError('entry is revoked');
  const related = loaded.warnings.filter((w) => w.includes(vaultId) || w.includes('ledger'));
  throw new ActivateError(`no verified active entry: ${vaultId}${related.length ? ` (${related.join('; ')})` : ''}`);
}

// ---------------------------------------------------------------- 導入先

function lstatOrNull(p) {
  try {
    return fs.lstatSync(p);
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

function realOrResolve(p) {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
}

function isWithin(base, target) {
  const rel = path.relative(base, target);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

function isUnc(p) {
  return /^[\\/]{2}/.test(p);
}

function skillPaths(projectDir, name) {
  const claudeDir = path.join(projectDir, '.claude');
  const skillsDir = path.join(claudeDir, 'skills');
  return { claudeDir, skillsDir, destDir: path.join(skillsDir, name) };
}

/** 存在するなら「link でないディレクトリ」であること。違えば理由を返す */
function unsafeDirReason(p) {
  const st = lstatOrNull(p);
  if (!st) return null;
  if (st.isSymbolicLink()) return `symlink or junction: ${p}`;
  if (!st.isDirectory()) return `not a directory: ${p}`;
  return null;
}

function readDirOrEmpty(dir) {
  try {
    return fs.readdirSync(dir);
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw new ActivateError(`cannot read directory: ${dir}`);
  }
}

/** 既存スキルの宣言名。name キーがなければ null、値を1行で確定できなければ例外 */
function looseSkillName(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null;
    throw new ActivateError(`cannot read existing skill: ${file}`);
  }
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  if (lines[0].trim() !== '---') return null;
  for (let i = 1; i < lines.length && lines[i].trim() !== '---'; i++) {
    const m = /^["']?name["']?\s*:(.*)$/.exec(lines[i]);
    if (!m) continue;
    const value = m[1].trim();
    const quoted = /^(?:"([^"\\]*)"|'([^']*)')(?:\s+#.*)?$/.exec(value);
    const plain = /^["'|>#&*!{[]/.test(value) ? '' : value.replace(/\s+#.*$/, '');
    const next = lines.slice(i + 1).find((l) => !/^\s*(#.*)?$/.test(l));
    const name = quoted ? (quoted[1] ?? quoted[2]) : plain;
    if (name === '' || (next !== undefined && /^\s/.test(next))) {
      throw new ActivateError(`cannot determine name of existing skill: ${file}`);
    }
    return name;
  }
  return null;
}

function commandNames(dir, depth = 0, out = []) {
  if (depth > 5) return out;
  for (const n of readDirOrEmpty(dir)) {
    const full = path.join(dir, n);
    let st = null;
    try { st = fs.statSync(full); } catch { /* 壊れた link は名前だけ扱う */ }
    if (st && st.isDirectory()) commandNames(full, depth + 1, out);
    else if (/\.md$/i.test(n)) out.push(n.slice(0, -3));
  }
  return out;
}

function findNameConflict(claudeDirs, name) {
  const want = name.toLowerCase();
  for (const claudeDir of claudeDirs) {
    const skillsDir = path.join(claudeDir, 'skills');
    for (const n of readDirOrEmpty(skillsDir)) {
      const declared = looseSkillName(path.join(skillsDir, n, 'SKILL.md'));
      if (n.toLowerCase() === want || (declared && declared.toLowerCase() === want)) return path.join(skillsDir, n);
    }
    const commandsDir = path.join(claudeDir, 'commands');
    if (commandNames(commandsDir).some((c) => c.toLowerCase() === want)) return `${commandsDir} (${name})`;
  }
  return null;
}

/** 導入先にできない場所（UNC、ホーム、~/.claude 配下、Vesper 配下）なら例外 */
function assertAllowedLocation(projectReal, { home = os.homedir(), vesperRoot = DEFAULT_VESPER_ROOT } = {}) {
  if (isUnc(projectReal)) throw new ActivateError('UNC paths are not allowed');
  const homeReal = realOrResolve(home);
  if (path.relative(homeReal, projectReal) === '') throw new ActivateError('home directory is not allowed (would install globally)');
  const globalClaude = path.join(homeReal, '.claude');
  if (isWithin(globalClaude, projectReal) || isWithin(realOrResolve(globalClaude), projectReal)) {
    throw new ActivateError('~/.claude is not allowed');
  }
  if (isWithin(realOrResolve(vesperRoot), projectReal)) throw new ActivateError('the Vesper repository is not allowed as a destination');
  return globalClaude;
}

/** 導入先の検証。何も書かない */
function checkDestination({ project, name, home = os.homedir(), vesperRoot = DEFAULT_VESPER_ROOT }) {
  if (typeof project !== 'string' || project === '') throw new ActivateError('--project is required');
  if (isUnc(project)) throw new ActivateError('UNC paths are not allowed');
  const given = path.resolve(project);
  const st = lstatOrNull(given);
  if (!st) throw new ActivateError('project directory does not exist');
  if (st.isSymbolicLink()) throw new ActivateError('project directory is a symlink or junction');
  if (!st.isDirectory()) throw new ActivateError('project is not a directory');
  const projectReal = fs.realpathSync.native(given);
  const globalClaude = assertAllowedLocation(projectReal, { home, vesperRoot });

  const paths = skillPaths(projectReal, name);
  for (const dir of [paths.claudeDir, paths.skillsDir]) {
    const reason = unsafeDirReason(dir);
    if (reason) throw new ActivateError(reason);
    if (lstatOrNull(dir) && !isWithin(projectReal, fs.realpathSync.native(dir))) {
      throw new ActivateError(`resolved path escapes the project: ${dir}`);
    }
  }
  if (lstatOrNull(paths.destDir)) throw new ActivateError(`destination already exists: ${paths.destDir}`);
  const conflict = findNameConflict([globalClaude, paths.claudeDir], name);
  if (conflict) throw new ActivateError(`name conflicts with an existing skill or command: ${conflict}`);
  return { projectReal, ...paths };
}

// ---------------------------------------------------------------- 導入台帳

function isSafeRel(rel) {
  return typeof rel === 'string' && rel !== '' && rel.split('/').every((s) => !unsafeSegment(s));
}

function validRecord(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return false;
  if (!['install', 'uninstall', 'disable'].includes(r.action)) return false;
  if (typeof r.timestamp !== 'string' || Number.isNaN(Date.parse(r.timestamp))) return false;
  if (typeof r.project !== 'string' || !path.isAbsolute(r.project)) return false;
  if (typeof r.name !== 'string' || nameError(r.name)) return false;
  if (typeof r.vault_id !== 'string' || r.vault_id === '') return false;
  if (typeof r.content_hash !== 'string' || !SHA256_RE.test(r.content_hash)) return false;
  if (typeof r.skill_dir !== 'string') return false;
  if (!Array.isArray(r.files) || r.files.length === 0) return false;
  if (!r.files.every((f) => f && isSafeRel(f.path) && typeof f.sha256 === 'string' && SHA256_RE.test(f.sha256))) return false;
  if (r.action === 'disable' && (typeof r.moved_to !== 'string' || !path.isAbsolute(r.moved_to))) return false;
  return true;
}

function verifyActivationLedger(ledgerFile) {
  const broken = (error) => ({ ok: false, records: [], lastHash: null, error });
  let raw;
  try {
    raw = fs.readFileSync(ledgerFile, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return { ok: true, records: [], lastHash: null };
    return broken('cannot read activation ledger');
  }
  if (raw === '') return { ok: true, records: [], lastHash: null };
  if (!raw.endsWith('\n')) return broken('activation ledger: last line is incomplete');
  const records = [];
  let prev = null;
  const lines = raw.slice(0, -1).split('\n');
  for (let i = 0; i < lines.length; i++) {
    let obj;
    try {
      obj = JSON.parse(lines[i]);
    } catch {
      return broken(`activation ledger line ${i + 1}: invalid JSON`);
    }
    if (!validRecord(obj)) return broken(`activation ledger line ${i + 1}: invalid record`);
    const { record_hash: recordHash, ...rest } = obj;
    if (recordHash !== vault.sha256(Buffer.from(JSON.stringify(rest), 'utf8'))) return broken(`activation ledger line ${i + 1}: record_hash mismatch`);
    if (obj.prev_hash !== prev) return broken(`activation ledger line ${i + 1}: prev_hash mismatch`);
    records.push(obj);
    prev = vault.sha256(Buffer.from(lines[i], 'utf8'));
  }
  return { ok: true, records, lastHash: prev };
}

function requireLedger(ledgerFile) {
  const state = verifyActivationLedger(ledgerFile);
  if (!state.ok) throw new ActivateError(state.error);
  return state;
}

/**
 * 台帳のロックを取って fn を実行する。取れなければ何もせず例外（待たない）。
 * 導入先の変更と追記をまとめて囲むことで、ロック中は何も変化しない。
 */
function withLedgerLock(ledgerFile, fn) {
  const lockFile = `${ledgerFile}.lock`;
  fs.mkdirSync(path.dirname(ledgerFile), { recursive: true });
  let fd;
  try {
    fd = fs.openSync(lockFile, 'wx');
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    throw new ActivateError(`activation ledger is locked by another process: ${lockFile}`);
  }
  try {
    return fn();
  } finally {
    fs.closeSync(fd);
    fs.unlinkSync(lockFile);
  }
}

function appendActivation(ledgerFile, record) {
  return withLedgerLock(ledgerFile, () => appendUnlocked(ledgerFile, record));
}

/** 追記のみ。既存行は編集も削除も切り詰めもしない。呼び出し側でロックを取ること */
function appendUnlocked(ledgerFile, record) {
  const state = requireLedger(ledgerFile);
  const rest = { ...record, prev_hash: state.lastHash };
  const full = { ...rest, record_hash: vault.sha256(Buffer.from(JSON.stringify(rest), 'utf8')) };
  if (!validRecord(full)) throw new ActivateError('invalid activation record');
  fs.appendFileSync(ledgerFile, `${JSON.stringify(full)}\n`, 'utf8');
  return full;
}

function installKey(projectDir, name) {
  const p = path.resolve(projectDir);
  return `${process.platform === 'win32' ? p.toLowerCase() : p}\0${name}`;
}

/** 解除も退避もされていない導入の一覧 */
function activeInstalls(records) {
  const map = new Map();
  for (const r of records) {
    const key = installKey(r.project, r.name);
    if (r.action === 'install') map.set(key, r);
    else map.delete(key);
  }
  return [...map.values()];
}

function recordBase(rec, action, now) {
  return {
    action,
    timestamp: now.toISOString(),
    project: rec.project,
    name: rec.name,
    vault_id: rec.vault_id,
    content_hash: rec.content_hash,
    skill_dir: rec.skill_dir,
    files: rec.files,
  };
}

// ---------------------------------------------------------------- 導入

/** link を辿らずに削除する（自分が作ったツリーの後片付け用） */
function removeTree(p) {
  const st = lstatOrNull(p);
  if (!st) return;
  if (st.isDirectory()) {
    for (const n of fs.readdirSync(p)) removeTree(path.join(p, n));
    fs.rmdirSync(p);
  } else {
    fs.unlinkSync(p);
  }
}

function removeIfEmpty(dir) {
  try { fs.rmdirSync(dir); } catch { /* 空でなければ残す */ }
}

function approverOf(vaultRoot, vaultId) {
  const rec = vault.verifyLedger(vaultRoot).lines.find((r) => r.action === 'approve' && r.vault_id === vaultId);
  return (rec && rec.approver) || 'unknown';
}

function prepareInstall(opts) {
  const item = findActiveItem(opts.vaultRoot, opts.vaultId);
  const insp = inspectEntry(item, { skill: opts.skill });
  if (!insp.ok) {
    const err = new ActivateError(`rejected: ${insp.reasons.join('; ')}`);
    err.inspection = insp;
    throw err;
  }
  const dest = checkDestination({ project: opts.project, name: insp.name, home: opts.home, vesperRoot: opts.vesperRoot });
  return { item, insp, dest, approver: approverOf(opts.vaultRoot, item.vault_id) };
}

function fingerprint({ item, insp, dest, approver }) {
  return JSON.stringify([
    item.content_hash, item.title, item.source, item.resolved_sha, item.verdict_at_approval, item.counts_at_approval, approver,
    insp.skillDir, insp.name, insp.description, insp.copy.map((f) => [f.rel, f.sha256]), insp.excluded, insp.warnings,
    dest.destDir,
  ]);
}

function placeAndRecord({ prepared, ledgerFile, now, hooks = {} }) {
  const { item, insp, dest } = prepared;
  const createdDirs = [];
  const ensureDir = (dir) => {
    if (!lstatOrNull(dir)) {
      fs.mkdirSync(dir);
      createdDirs.unshift(dir);
    }
  };
  const tmpDir = path.join(dest.claudeDir, `.tmp-skill-activate-${crypto.randomBytes(6).toString('hex')}`);
  const record = {
    action: 'install',
    timestamp: now.toISOString(),
    project: dest.projectReal,
    name: insp.name,
    vault_id: item.vault_id,
    content_hash: item.content_hash,
    skill_dir: insp.skillDir,
    files: insp.copy.map((f) => ({ path: f.rel, sha256: f.sha256 })),
  };
  let done = false;
  try {
    ensureDir(dest.claudeDir);
    fs.mkdirSync(tmpDir);
    for (const f of insp.copy) {
      const target = path.join(tmpDir, ...f.rel.split('/'));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      if (hooks.beforeCopyFile) hooks.beforeCopyFile(f.rel);
      fs.writeFileSync(target, f.buf, { flag: 'wx' });
      if (vault.sha256(fs.readFileSync(target)) !== f.sha256) throw new ActivateError(`post-copy verification failed: ${f.rel}`);
    }
    ensureDir(dest.skillsDir);
    if (lstatOrNull(dest.destDir)) throw new ActivateError(`destination already exists: ${dest.destDir}`);
    withLedgerLock(ledgerFile, () => {
      fs.renameSync(tmpDir, dest.destDir);
      try {
        if (hooks.beforeLedgerAppend) hooks.beforeLedgerAppend();
        appendUnlocked(ledgerFile, record);
      } catch (e) {
        removeTree(dest.destDir);
        throw e;
      }
    });
    done = true;
  } finally {
    removeTree(tmpDir);
    if (!done) createdDirs.forEach(removeIfEmpty);
  }
}

/** confirm(info) が true を返したときだけ導入する。確認後に全検査をやり直す */
async function install({ vaultRoot, vaultId, skill, project, ledgerFile, home, vesperRoot, now = new Date(), confirm, hooks }) {
  const opts = { vaultRoot, vaultId, skill, project, home, vesperRoot };
  requireLedger(ledgerFile);
  const shown = prepareInstall(opts);
  if ((await confirm(shown)) !== true) throw new ActivateError('installation cancelled');
  const again = prepareInstall(opts);
  if (fingerprint(again) !== fingerprint(shown)) throw new ActivateError('content or destination changed during confirmation; aborted');
  requireLedger(ledgerFile);
  placeAndRecord({ prepared: again, ledgerFile, now, hooks });
  return { name: again.insp.name, destDir: again.dest.destDir };
}

// ---------------------------------------------------------------- 解除・状態

/**
 * 導入先と台帳の記録を比較する（読み取り専用、link は辿らない）。
 * 返り値: { state: 'unsafe'|'missing'|'clean'|'modified', reasons, diffs }
 */
function inspectInstalled(rec) {
  const { claudeDir, skillsDir, destDir } = skillPaths(rec.project, rec.name);
  for (const dir of [rec.project, claudeDir, skillsDir, destDir]) {
    const reason = unsafeDirReason(dir);
    if (reason) return { state: 'unsafe', reasons: [reason], diffs: [] };
  }
  if (!lstatOrNull(destDir)) return { state: 'missing', reasons: [], diffs: [] };

  const expected = new Map(rec.files.map((f) => [f.path, f.sha256]));
  const expectedDirs = new Set();
  for (const rel of expected.keys()) {
    const segs = rel.split('/');
    for (let i = 1; i < segs.length; i++) expectedDirs.add(segs.slice(0, i).join('/'));
  }
  const diffs = [];
  const walk = (dir, prefix) => {
    for (const n of fs.readdirSync(dir).sort()) {
      const rel = `${prefix}${n}`;
      const full = path.join(dir, n);
      const st = fs.lstatSync(full);
      if (st.isSymbolicLink()) {
        diffs.push(`link: ${rel}`);
      } else if (st.isDirectory()) {
        if (!expectedDirs.has(rel)) diffs.push(`added directory: ${rel}`);
        walk(full, `${rel}/`);
      } else if (!st.isFile() || !expected.has(rel)) {
        diffs.push(`added: ${rel}`);
      } else {
        if (vault.sha256(fs.readFileSync(full)) !== expected.get(rel)) diffs.push(`modified: ${rel}`);
        expected.delete(rel);
      }
    }
  };
  walk(destDir, '');
  // link に置き換わったファイルは上で link として出るので、残りは欠落
  for (const rel of expected.keys()) {
    if (!diffs.includes(`link: ${rel}`)) diffs.push(`missing: ${rel}`);
  }
  return { state: diffs.length === 0 ? 'clean' : 'modified', reasons: [], diffs };
}

function resolveRecordedProject(project) {
  if (typeof project !== 'string' || project === '') throw new ActivateError('--project is required');
  if (isUnc(project)) throw new ActivateError('UNC paths are not allowed');
  const given = path.resolve(project);
  const st = lstatOrNull(given);
  if (st && st.isSymbolicLink()) throw new ActivateError('project directory is a symlink or junction');
  return st ? fs.realpathSync.native(given) : given;
}

function deleteRecorded(rec) {
  const { destDir } = skillPaths(rec.project, rec.name);
  const dirs = new Set();
  for (const f of rec.files) {
    const segs = f.path.split('/');
    const full = path.join(destDir, ...segs);
    const st = lstatOrNull(full);
    if (!st || !st.isFile() || vault.sha256(fs.readFileSync(full)) !== f.sha256) {
      throw new ActivateError(`file changed during uninstall; stopped before deleting: ${f.path}`);
    }
    try { fs.chmodSync(full, 0o666); } catch { /* ignore */ }
    fs.unlinkSync(full);
    for (let i = 1; i < segs.length; i++) dirs.add(segs.slice(0, i).join('/'));
  }
  for (const d of [...dirs].sort((a, b) => b.length - a.length)) fs.rmdirSync(path.join(destDir, ...d.split('/')));
  fs.rmdirSync(destDir);
}

function moveAside({ rec, ledgerFile, now, hooks = {} }) {
  const { claudeDir, destDir } = skillPaths(rec.project, rec.name);
  const disabledDir = path.join(claudeDir, 'skills-disabled');
  const reason = unsafeDirReason(disabledDir);
  if (reason) throw new ActivateError(reason);
  const movedTo = path.join(disabledDir, `${rec.name}-${now.toISOString().replace(/[-:.]/g, '')}`);
  if (lstatOrNull(movedTo)) throw new ActivateError(`move target already exists: ${movedTo}`);
  const created = !lstatOrNull(disabledDir);
  if (created) fs.mkdirSync(disabledDir);
  let done = false;
  try {
    withLedgerLock(ledgerFile, () => {
      fs.renameSync(destDir, movedTo);
      try {
        if (hooks.beforeLedgerAppend) hooks.beforeLedgerAppend();
        appendUnlocked(ledgerFile, { ...recordBase(rec, 'disable', now), moved_to: movedTo });
      } catch (e) {
        fs.renameSync(movedTo, destDir);
        throw e;
      }
    });
    done = true;
  } finally {
    if (!done && created) removeIfEmpty(disabledDir);
  }
  return movedTo;
}

/**
 * confirm(info) が true なら解除する。改変がある場合は何も削除せず、
 * confirmMove(info) が true のときだけ skills-disabled へ退避する。
 */
async function uninstall({ project, name, ledgerFile, home, vesperRoot, now = new Date(), confirm, confirmMove, hooks }) {
  if (typeof name !== 'string' || nameError(name)) throw new ActivateError('invalid skill name');
  const state = requireLedger(ledgerFile);
  const projectDir = resolveRecordedProject(project);
  const rec = activeInstalls(state.records).find((r) => installKey(r.project, r.name) === installKey(projectDir, name));
  if (!rec) throw new ActivateError('no recorded installation (manually placed skills are not touched)');
  // 台帳は署名されていないので、記録された project も禁止場所で再検査する
  assertAllowedLocation(realOrResolve(rec.project), { home, vesperRoot });
  const check = () => {
    const found = inspectInstalled(rec);
    if (found.state === 'unsafe') throw new ActivateError(found.reasons.join('; '));
    return found;
  };
  const { destDir } = skillPaths(rec.project, rec.name);

  if ((await confirm({ record: rec, destDir, ...check() })) !== true) throw new ActivateError('uninstall cancelled');
  let current = check();
  if (current.state === 'modified') {
    if ((await confirmMove({ record: rec, destDir, ...current })) !== true) throw new ActivateError('uninstall cancelled (nothing changed)');
    current = check();
    requireLedger(ledgerFile);
    if (current.state === 'modified' || current.state === 'clean') {
      return { result: 'disabled', movedTo: moveAside({ rec, ledgerFile, now, hooks }) };
    }
  }
  withLedgerLock(ledgerFile, () => {
    requireLedger(ledgerFile);
    // 削除直前にもう一度ハッシュを取り直す
    if (check().state !== current.state) throw new ActivateError('installed files changed during uninstall; nothing deleted');
    if (current.state === 'clean') deleteRecorded(rec);
    if (hooks && hooks.beforeLedgerAppend) hooks.beforeLedgerAppend();
    appendUnlocked(ledgerFile, recordBase(rec, 'uninstall', now));
  });
  return { result: current.state === 'missing' ? 'recorded' : 'removed' };
}

/** 読み取り専用の状態確認。何も書かない */
function status({ vaultRoot, ledgerFile, project }) {
  const state = requireLedger(ledgerFile);
  let installs = activeInstalls(state.records);
  if (project !== undefined) {
    const dir = realOrResolve(project);
    installs = installs.filter((r) => installKey(r.project, r.name) === installKey(dir, r.name));
  }
  const loaded = vault.loadVault(vaultRoot);
  return installs.map((rec) => {
    const states = [];
    const found = inspectInstalled(rec);
    if (found.state === 'unsafe') states.push('unsafe_path');
    if (found.state === 'missing') states.push('missing');
    if (found.state === 'modified') states.push('modified');
    if (loaded.revoked.some((e) => e.vault_id === rec.vault_id)) {
      states.push('revoked');
    } else if (!loaded.items.some((e) => e.vault_id === rec.vault_id && e.content_hash === rec.content_hash)) {
      states.push('vault_unverifiable');
    }
    if (states.length === 0) states.push('ok');
    return { record: rec, states, details: [...found.reasons, ...found.diffs] };
  });
}

module.exports = {
  DEFAULT_VESPER_ROOT,
  LEDGER_RELATIVE,
  ActivateError,
  sanitizeDisplay,
  parseFrontmatter,
  nameError,
  hasExecSyntax,
  inspectEntry,
  findActiveItem,
  checkDestination,
  verifyActivationLedger,
  appendActivation,
  activeInstalls,
  install,
  uninstall,
  status,
};
