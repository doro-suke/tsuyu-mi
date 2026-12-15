/**
 * 承認済みスキル有効化（lib/skill_activate.js, skill_activate.js）の受け入れテスト。
 * サンドボックス（.tmp_skill_activate）内の偽 vault・偽ホーム・偽 Vesper ルート・偽プロジェクトのみを使う。
 * 実行: node scripts/test_skill_activate.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { PassThrough } = require('stream');

const ROOT = path.join(__dirname, '..');
const SANDBOX = path.join(ROOT, '.tmp_skill_activate');

const vault = require('./lib/skill_vault.js');
const lib = require('./lib/skill_activate.js');
const cli = require('./skill_activate.js');

let pass = 0;
let fail = 0;
let skip = 0;
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; console.log(`  FAIL  ${name} ${detail}`); }
}
function skipped(name, why) {
  skip++;
  console.log(`  SKIP  ${name} (${why})`);
}

function rmTree(p) {
  let st;
  try { st = fs.lstatSync(p); } catch { return; }
  if (st.isDirectory()) {
    for (const n of fs.readdirSync(p)) rmTree(path.join(p, n));
    fs.rmdirSync(p);
  } else {
    if (!st.isSymbolicLink()) { try { fs.chmodSync(p, 0o666); } catch { /* ignore */ } }
    try { fs.unlinkSync(p); } catch { fs.rmdirSync(p); }
  }
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

/** ディレクトリの全内容（link は辿らない） */
function snapshot(p) {
  let st;
  try { st = fs.lstatSync(p); } catch { return 'absent'; }
  if (st.isSymbolicLink()) return `link:${fs.readlinkSync(p)}`;
  if (st.isDirectory()) return fs.readdirSync(p).sort().map((n) => `${n}{${snapshot(path.join(p, n))}}`).join(',') || 'dir';
  return `file:${vault.sha256(fs.readFileSync(p))}`;
}

function junction(target, link) {
  try {
    fs.mkdirSync(target, { recursive: true });
    fs.mkdirSync(path.dirname(link), { recursive: true });
    fs.symlinkSync(target, link, 'junction');
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- フィクスチャ

function skillMd(name, { description = 'A safe test skill.', extra = '', body = '# Body\nSECRET-BODY-MARKER\n' } = {}) {
  return `---\nname: ${name}\ndescription: ${description}\n${extra}---\n${body}`;
}

function makeWorld(label) {
  const root = path.join(SANDBOX, label);
  rmTree(root);
  const w = {
    root,
    vaultRoot: path.join(root, 'vault'),
    home: path.join(root, 'home'),
    vesper: path.join(root, 'vesper'),
    project: path.join(root, 'project'),
    ledger: path.join(root, 'ledger', 'activations.jsonl'),
    seq: 0,
  };
  for (const d of [w.home, w.vesper, w.project]) fs.mkdirSync(d, { recursive: true });
  return w;
}

function addEntry(w, filesMap, over = {}) {
  w.seq++;
  const files = Object.entries(filesMap).map(([rel, c]) => ({ rel, buf: Buffer.from(c) }));
  const contentHash = vault.computeContentHash(files.map((f) => ({ path: f.rel, sha256: vault.sha256(f.buf) })));
  const id = `20261201-0000${String(w.seq).padStart(2, '0')}-ex-skill`;
  const entry = {
    vault_id: id,
    intake_id: id,
    source: 'https://github.com/example/skill',
    resolved_sha: 'a'.repeat(40),
    content_hash: contentHash,
    route: 'A',
    approved_at: `2026-12-01T00:00:${String(w.seq).padStart(2, '0')}.000Z`,
    verdict_at_approval: 'NO_FLAGS',
    counts_at_approval: { high: 0, medium: 0, low: 0 },
    status: 'active',
    title: 'test skill',
    ...over,
  };
  const approver = over.approver || 'tty';
  delete entry.approver;
  vault.writeVaultEntry({ vaultRoot: w.vaultRoot, entry, files, approver });
  return entry;
}

function vaultFile(w, entry, rel) {
  return path.join(w.vaultRoot, 'entries', entry.vault_id, 'files', ...rel.split('/'));
}

function goodAnswers(entry, name) {
  const a = [entry.vault_id, entry.content_hash.slice(0, 12), name];
  if (entry.verdict_at_approval === 'REVIEW') a.push('REVIEW');
  return a;
}

/** 終わらない Promise は失敗として扱う */
function within(promise, ms = 1500) {
  let timer;
  return Promise.race([
    promise,
    new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error('timeout: never settled')), ms); }),
  ]).finally(() => clearTimeout(timer));
}

/** 注入した例外。fired で実際に発火したことを確認する */
function injected(message, when = () => true) {
  const hook = (...args) => {
    if (!when(...args)) return;
    hook.fired++;
    throw new Error(message);
  };
  hook.fired = 0;
  hook.matches = (r) => hook.fired === 1 && r.code !== 0 && Boolean(r.error) && r.error.message === message;
  return hook;
}

async function runCli(w, argv, { answers = [], isTty = true, hooks, onAsk, vesperRoot, prompter } = {}) {
  const lines = [];
  const queue = [...answers];
  const questions = [];
  const io = {
    out: (s) => lines.push(s),
    isTty,
    vaultRoot: w.vaultRoot,
    ledgerFile: w.ledger,
    home: w.home,
    vesperRoot: vesperRoot === null ? undefined : w.vesper,
    hooks,
    prompter: prompter || {
      ask: async (q) => {
        questions.push(q);
        if (onAsk) onAsk(q, questions.length);
        return queue.length ? queue.shift() : '';
      },
    },
  };
  try {
    const code = await cli.run(argv, io);
    return { code, out: lines.join('\n'), questions, error: null };
  } catch (e) {
    return { code: 2, out: lines.join('\n'), questions, error: e };
  }
}

function installArgs(w, entry, extra = []) {
  return ['install', entry.vault_id, '--project', w.project, ...extra];
}

function install(w, entry, name, opts = {}, extra = []) {
  return runCli(w, installArgs(w, entry, extra), { answers: goodAnswers(entry, name), ...opts });
}

/** 拒否 = 非ゼロ終了または例外、かつ導入先と台帳が変化しない */
async function expectRejected(label, w, argv, opts = {}, pattern) {
  const project = opts.watch || w.project;
  const before = snapshot(project) + snapshot(w.ledger);
  const r = await runCli(w, argv, opts);
  const after = snapshot(project) + snapshot(w.ledger);
  const msg = r.error ? r.error.message : r.out;
  check(label, r.code !== 0 && before === after && (!pattern || pattern.test(msg)), `code=${r.code} changed=${before !== after} msg=${msg.slice(0, 300)}`);
  return r;
}

// ---------------------------------------------------------------- テスト群

async function t1Eligibility() {
  console.log('--- [T1 eligibility]');
  const w = makeWorld('t1');
  const a = addEntry(w, { 'SKILL.md': skillMd('alpha') });
  check('active route A は検査を通る', lib.inspectEntry(lib.findActiveItem(w.vaultRoot, a.vault_id)).ok);

  const b = addEntry(w, { 'SKILL.md': skillMd('beta') }, { route: 'B', target_path: 'docs/x.md', target_sha256: 'b'.repeat(64) });
  await expectRejected('route B は拒否', w, installArgs(w, b), { answers: goodAnswers(b, 'beta') }, /route B/);

  const r = addEntry(w, { 'SKILL.md': skillMd('gamma') });
  vault.revokeVaultEntry({ vaultRoot: w.vaultRoot, vaultId: r.vault_id });
  await expectRejected('revoked は拒否', w, installArgs(w, r), { answers: goodAnswers(r, 'gamma') }, /revoked/);

  const t = addEntry(w, { 'SKILL.md': skillMd('delta') });
  fs.chmodSync(vaultFile(w, t, 'SKILL.md'), 0o666);
  fs.appendFileSync(vaultFile(w, t, 'SKILL.md'), 'tampered');
  await expectRejected('vault 改ざんは拒否', w, installArgs(w, t), { answers: goodAnswers(t, 'delta') }, /content_hash/);

  await expectRejected('不明 ID は拒否', w, ['install', 'no-such-id', '--project', w.project], {}, /no verified active entry/);

  fs.appendFileSync(path.join(w.vaultRoot, 'approvals.jsonl'), 'garbage\n');
  await expectRejected('vault 台帳破損は拒否', w, installArgs(w, a), { answers: goodAnswers(a, 'alpha') }, /ledger/);
}

function fm(text) {
  return lib.parseFrontmatter(Buffer.isBuffer(text) ? text : Buffer.from(text));
}

async function t2Frontmatter() {
  console.log('--- [T2 frontmatter]');
  const metadata = 'license: MIT\nmetadata:\n  author: Example\n  version: "1.0.0"\n';

  const folded = fm('---\nname: motion-sample\ndescription: >\n  Sample first sentence.\n  Second, with commas, and more.\n  Third line.\n' + `${metadata}---\n# x\n`);
  check('block `>` + license + metadata（実在の motion-design と同じ形）', folded.ok
    && folded.description === 'Sample first sentence. Second, with commas, and more. Third line.', folded.reason);
  const godot = fm('---\nname: signals-sample\ndescription: >\n  Sample signals and groups: typed values, call() helpers. Use when things\n  talk, or the log says "already done".\n  Not for other syntax (`other-skill`) # note.\n---\nbody\n');
  check('block 内の `: `、引用符、` #`、バッククォートは通る（godot 形）', godot.ok, godot.reason);
  const feel = fm('---\nname: feel-sample\ndescription: >\n  Adds polish to a sample: shake.\n  Not for jumps (`sample-a`) or layout (`sample-b`).\n---\n');
  check('game-feel 形', feel.ok, feel.reason);
  const el = fm('---\nname: core-sample\ndescription: Base for any Sample 5.2+ task - live (MCP) or CLI. Use first; routes to the sample-* skills.\nlicense: MIT\ncompatibility: Sample 5.2 or newer. Optional server for live sessions.\nmetadata:\n  author: sample-author\n  version: "1.2.0"\n---\n');
  check('1行 description + compatibility + metadata（EL4CTEO 形）', el.ok, el.reason);
  check('1行 description（game-ui-basics 形）', fm('---\nname: ui-sample\ndescription: Design, implement, or review sample menus. Not for other pages.\n---\n').ok);
  const literal = fm('---\nname: a\ndescription: |-\n  line one\n  line two\n---\n');
  check('block `|-` は改行を保つ', literal.ok && literal.description === 'line one\nline two');
  check('`|` と `>-` も許可', fm('---\nname: a\ndescription: |\n  x\n---\n').ok && fm('---\nname: a\ndescription: >-\n  x\n---\n').ok);
  check('CRLF と引用値は通る', fm('---\r\nname: "a"\r\ndescription: \'quoted: value\'\r\n---\r\n').ok);

  const base = 'name: a\ndescription: d\n';
  const indicator = (k) => new RegExp(`${k}: value starts with a YAML indicator`);
  const bad = {
    'allowed-tools': [`${base}allowed-tools: Bash\n`, /key not allowed: allowed-tools/],
    hooks: [`${base}hooks: x\n`, /key not allowed: hooks/],
    model: [`${base}model: opus\n`, /key not allowed: model/],
    context: [`${base}context: fork\n`, /key not allowed: context/],
    '引用キー': ['name: a\n"description": d\n', /unsupported line 3/],
    '重複キー': [`${base}name: b\n`, /duplicate key name/],
    '大文字違いの重複': [`${base}Name: b\n`, /duplicate key Name/],
    'metadata 内の重複': [`${base}metadata:\n  a: x\n  A: y\n`, /duplicate metadata key A/],
    '複数行 plain': ['name: a\ndescription: d\n  continued\n', /unsupported line 4/],
    'name の block': ['name: >\n  a\ndescription: d\n', indicator('name')],
    'license の block': [`${base}license: |\n  MIT\n`, indicator('license')],
    'block の `>+`': ['name: a\ndescription: >+\n  d\n', indicator('description')],
    'block のインデント不一定': ['name: a\ndescription: >\n  d\n    e\n', /indentation/],
    'block のインデント1': ['name: a\ndescription: >\n d\n', /indentation/],
    'block 内の空行': ['name: a\ndescription: >\n  d\n\n  e\n', /unsupported line 5/],
    '空の block': ['name: a\ndescription: >\n', /empty block scalar/],
    'block 後の未許可キー': ['name: a\ndescription: >\n  d\nhooks: x\n', /key not allowed: hooks/],
    'アンカー': ['name: &n a\ndescription: d\n', indicator('name')],
    'エイリアス': ['name: a\ndescription: *n\n', indicator('description')],
    'タグ': ['name: a\ndescription: !!str d\n', indicator('description')],
    'flow map': [`${base}metadata: {a: b}\n`, /metadata must be/],
    'flow seq': ['name: a\ndescription: [a, b]\n', indicator('description')],
    'マージキー': [`${base}<<: x\n`, /unsupported line 4/],
    'タブ': ['name: a\ndescription:\td\n', /tab, control or invisible/],
    'コメント行': [`${base}# comment\n`, /unsupported line 4/],
    '不可視文字': ['name: a\ndescription: d\u200Be\n', /tab, control or invisible/],
    'block 内の不可視文字': ['name: a\ndescription: >\n  d\u202Ee\n', /tab, control or invisible/],
    '制御文字': ['name: a\ndescription: d\u0007\n', /tab, control or invisible/],
    'name 欠落': ['description: d\n', /name is required/],
    'description 欠落': ['name: a\n', /description is required/],
    '長すぎる description': [`name: a\ndescription: ${'x'.repeat(1025)}\n`, /longer than 1024/],
    '長すぎる block description': [`name: a\ndescription: >\n  ${'x'.repeat(600)}\n  ${'y'.repeat(600)}\n`, /longer than 1024/],
    'plain の ": "': ['name: a\ndescription: a: b\n', /ambiguous plain value/],
    'plain の " #"': ['name: a\ndescription: a #b\n', /ambiguous plain value/],
    'plain の末尾 ":"': ['name: a\ndescription: a:\n', /ambiguous plain value/],
    '引用内のエスケープ': ['name: a\ndescription: "a\\nb"\n', /escape or same quote/],
    '引用内の同じ引用符': ["name: a\ndescription: 'it''s'\n", /escape or same quote/],
    '引用の後ろに文字': ['name: a\ndescription: "a" b\n', /unterminated or trailing/],
    'null の description': ['name: a\ndescription: null\n', /description: value is not a string/],
    'metadata の2段': [`${base}metadata:\n  a:\n    b: c\n`, /unsupported metadata line 5/],
    'metadata の数値': [`${base}metadata:\n  version: 1.0\n`, /metadata\.version: value is not a string/],
  };
  const rejectedWith = (text, pattern) => {
    const r = fm(text);
    return [!r.ok && pattern.test(r.reason), r.ok ? 'accepted' : r.reason];
  };
  for (const [label, [body, pattern]] of Object.entries(bad)) check(`拒否: ${label}`, ...rejectedWith(`---\n${body}---\nbody\n`, pattern));
  const good = `---\n${base}---\n`;
  check('拒否: BOM', ...rejectedWith(`\uFEFF${good}`, /BOM/));
  check('拒否: 閉じ忘れ', ...rejectedWith(`---\n${base}body\n`, /closing --- not found/));
  check('拒否: 1行目が --- でない', ...rejectedWith(`\n${good}`, /first line must be/));
  check('拒否: CR のみの改行', ...rejectedWith(good.replace(/\n/g, '\r'), /newline must be/));
  check('拒否: 不正な UTF-8', ...rejectedWith(Buffer.concat([Buffer.from(good), Buffer.from([0xff, 0xfe])]), /invalid UTF-8/));
  check('拒否: NUL', ...rejectedWith(`${good}\0`, /NUL/));

  // 値に --- を含むもの
  const dashes = {
    'description の ---': 'name: a\ndescription: a --- b\n',
    '引用値の ---': 'name: a\ndescription: "---"\n',
    'block 行の ---': 'name: a\ndescription: >\n  x --- y\n',
    'license の ---': `${base}license: a---b\n`,
    'metadata 値の ---': `${base}metadata:\n  a: "x---"\n`,
  };
  for (const [label, body] of Object.entries(dashes)) check(`拒否: ${label}`, ...rejectedWith(`---\n${body}---\n`, /"---"/));

  // YAML で非文字列になり得る素の値
  const nonStrings = ['~', 'null', 'True', 'off', 'y', 'N', '123', '+1', '1_000', '017', '1.5', '.5', '5.', '1e10', '6.02E+23', '.5e-3',
    '0x1F', '0X1f', '0o17', '0b101', '.inf', '+.Inf', '.NaN', '2026-12-15', '2026-1-5', '2026-12-15T10:00:00Z', '2026-12-15 10:00:00', '1:30', '190:20:30.15'];
  const places = {
    name: (v) => `name: ${v}\ndescription: d\n`,
    description: (v) => `name: a\ndescription: ${v}\n`,
    license: (v) => `${base}license: ${v}\n`,
    compatibility: (v) => `${base}compatibility: ${v}\n`,
    metadata: (v) => `${base}metadata:\n  k: ${v}\n`,
  };
  for (const [key, make] of Object.entries(places)) {
    const accepted = nonStrings.filter((v) => !rejectedWith(`---\n${make(v)}---\n`, /(value is not a string|ambiguous plain value)/)[0]);
    check(`拒否: ${key} の非文字列の素の値`, accepted.length === 0, accepted.join(' '));
    const refused = nonStrings.filter((v) => !fm(`---\n${make(`"${v}"`)}---\n`).ok);
    check(`引用符付きは通る: ${key}`, refused.length === 0, refused.join(' '));
  }
  const strings = ['1.0.0', 'v1.2', '1.2.3-beta', 'Apache-2.0', 'MIT', '2026-12-15 release notes', '1:30pm sync', 'yes please', '3D models', '0xyz', 'inf'];
  const overRejected = strings.filter((v) => !fm(`---\n${places.license(v)}---\n`).ok);
  check('文字列になる素の値は通る', overRejected.length === 0, overRejected.join(' | '));

  const w = makeWorld('t2');
  const e = addEntry(w, { 'SKILL.md': skillMd('alpha', { extra: 'allowed-tools: Bash\n' }) });
  await expectRejected('CLI でも allowed-tools は拒否', w, installArgs(w, e), { answers: goodAnswers(e, 'alpha') }, /key not allowed/);
}

async function t3ExecSyntax() {
  console.log('--- [T3 exec-syntax]');
  const w = makeWorld('t3');
  const bad = {
    'インライン': 'Run !`ls` now\n',
    '`!` フェンス': '```!\nls\n```\n',
    '空白あり': '```  !\nls\n```\n',
    'チルダ': '~~~!\nls\n~~~\n',
    'フェンス内': '````\n```!\nls\n```\n````\n',
    '引用内': '> ```! \n> ls\n',
    '行の途中': 'text ```! ls\n',
  };
  for (const [label, body] of Object.entries(bad)) {
    const e = addEntry(w, { 'SKILL.md': skillMd('alpha', { body }) });
    await expectRejected(`拒否: ${label}`, w, installArgs(w, e), { answers: goodAnswers(e, 'alpha') }, /execution syntax/);
  }
  const sub = addEntry(w, { 'SKILL.md': skillMd('alpha'), 'ref/deep.md': 'x !`cmd`\n' });
  await expectRejected('拒否: 下位の .md', w, installArgs(w, sub), { answers: goodAnswers(sub, 'alpha') }, /ref\/deep\.md/);
  const fmExec = addEntry(w, { 'SKILL.md': skillMd('alpha', { description: '"x !`cmd`"' }) });
  await expectRejected('拒否: frontmatter 内', w, installArgs(w, fmExec), { answers: goodAnswers(fmExec, 'alpha') }, /execution syntax/);

  const ok = addEntry(w, { 'SKILL.md': skillMd('alpha', { body: 'a != b\n![x](y.png)\n```js\n!flag;\n```\n~~~\nplain\n~~~\n' }) });
  check('`!=`、画像記法、通常のフェンスは通る', lib.inspectEntry(lib.findActiveItem(w.vaultRoot, ok.vault_id)).ok);
}

async function t4Name() {
  console.log('--- [T4 name]');
  const w = makeWorld('t4');
  for (const n of ['Alpha', 'a b', '..', 'a..b', 'a/b', 'a\\b', 'a_b', '1abc', '-a', 'con', 'nul', 'com1', 'lpt9', `a${'b'.repeat(64)}`]) {
    const e = addEntry(w, { 'SKILL.md': skillMd(`"${n.replace(/\\/g, '/')}"`, { body: `# ${n}\n` }) });
    const reason = ['con', 'nul', 'com1', 'lpt9'].includes(n) ? /name is a Windows reserved name/ : /name must match/;
    await expectRejected(`拒否: name=${n.slice(0, 20)} (${n.length})`, w, installArgs(w, e), { answers: goodAnswers(e, n) }, reason);
  }
  check('バックスラッシュを含む name は検査関数で拒否', lib.nameError('a\\b') !== null);
  check('64文字は通る', lib.nameError(`a${'b'.repeat(63)}`) === null);
}

async function t5Select() {
  console.log('--- [T5 select]');
  const w = makeWorld('t5');
  const e = addEntry(w, {
    'README.md': 'root readme\n',
    '.claude/skills/one/SKILL.md': skillMd('one'),
    '.claude/skills/one/ref/a.MD': 'a\n',
    '.claude/skills/one/data.json': '{}\n',
    '.claude/skills/one/child/SKILL.md': skillMd('child'),
    '.claude/skills/one/child/c.md': 'c\n',
    '.claude/skills/two/SKILL.md': skillMd('two'),
    'lower/skill.md': skillMd('lower'),
  });
  const r = await expectRejected('複数で指定なしは拒否', w, installArgs(w, e), {}, /multiple skills/);
  check('候補が一覧に出る（skill.md は候補外）', r.out.includes('.claude/skills/one') && r.out.includes('.claude/skills/two') && !r.out.includes('lower'));
  await expectRejected('候補外の指定は拒否', w, installArgs(w, e, ['--skill', '.claude/skills']), {}, /does not match/);
  await expectRejected('末尾スラッシュ付きは完全一致でないので拒否', w, installArgs(w, e, ['--skill', '.claude/skills/one/']), {}, /does not match/);

  const ok = await install(w, e, 'one', {}, ['--skill', '.claude/skills/one']);
  const dest = path.join(w.project, '.claude', 'skills', 'one');
  check('指定すれば配下の .md だけが入る（選択元の .claude は判定対象外）', ok.code === 0
    && fs.readdirSync(dest).sort().join() === 'SKILL.md,ref' && fs.readdirSync(path.join(dest, 'ref')).join() === 'a.MD', ok.error && ok.error.message);
  check('下位スキルと非 .md は除外一覧に出る', ['data.json', 'child/SKILL.md', 'child/c.md'].every((x) => ok.out.includes(x)));

  const none = addEntry(w, { 'a.md': 'x\n', 'skill.md': skillMd('z') });
  await expectRejected('SKILL.md 0件は拒否', w, installArgs(w, none), {}, /no SKILL\.md/);

  const dot = addEntry(w, { 'SKILL.md': skillMd('rooted'), '.claude/x.md': 'x\n' });
  await expectRejected('コピー対象の . 始まり要素は拒否', w, installArgs(w, dot), { answers: goodAnswers(dot, 'rooted') }, /unsafe file path/);
}

async function t6ExcludedRef() {
  console.log('--- [T6 excluded-ref]');
  const w = makeWorld('t6');
  const inspect = (files) => {
    const e = addEntry(w, files);
    return lib.inspectEntry(lib.findActiveItem(w.vaultRoot, e.vault_id));
  };
  const cases = {
    'ディレクトリ名/': 'see scripts/ folder\n',
    '相対パス（大文字小文字違い）': 'run SCRIPTS/Run.py\n',
    '拡張子付きファイル名': 'run run.py\n',
  };
  for (const [label, body] of Object.entries(cases)) {
    const r = inspect({ 'SKILL.md': skillMd('alpha', { body }), 'scripts/run.py': `print(${label.length})\n` });
    check(`拒否: ${label}`, !r.ok && r.reasons.some((x) => /excluded file/.test(x)), r.reasons.join(';'));
  }
  const lic = inspect({ 'SKILL.md': skillMd('alpha', { body: 'See LICENSE.txt and NOTICE.\n' }), 'LICENSE.txt': 'MIT\n', NOTICE: 'n\n' });
  check('LICENSE / NOTICE の参照は通り、除外一覧には出る', lic.ok && lic.excluded.length === 2, lic.reasons.join(';'));
  const refused = (files) => {
    const r = inspect(files);
    return [!r.ok && r.reasons.some((x) => /excluded file/.test(x)), r.reasons.join(';') || 'accepted'];
  };
  const body = (b) => ({ 'SKILL.md': skillMd('alpha', { body: b }) });
  check('notice.py だけが除外でも scripts/ の参照は拒否', ...refused({ ...body('See scripts/ folder\n'), 'scripts/notice.py': 'n\n' }));
  check('license-check.sh の参照は拒否', ...refused({ ...body('run license-check.sh\n'), 'license-check.sh': 'x\n' }));
  check('LICENSE.py の参照は拒否', ...refused({ ...body('run LICENSE.py\n'), 'LICENSE.py': 'x\n' }));
  check('免除ファイルでも親ディレクトリの参照は拒否', ...refused({ ...body('See scripts/ folder\n'), 'scripts/LICENSE': 'MIT\n' }));
  const exempt = inspect({ ...body('See license, Notice.md and LICENSE.TXT.\n'), LICENSE: 'a\n', 'notice.md.bak': 'b\n', 'LICENSE.TXT': 'c\n' });
  check('完全一致の LICENSE は大小無視で免除', exempt.ok, exempt.reasons.join(';'));
  check('バックスラッシュの相対パス参照は拒否', ...refused({ ...body('run scripts\\run\n'), 'scripts/run': 'x\n' }));
  check('バックスラッシュのディレクトリ参照は拒否', ...refused({ ...body('see SCRIPTS\\ folder\n'), 'scripts/run.py': 'x\n' }));
  check('二重バックスラッシュの参照は拒否', ...refused({ ...body('"tools\\\\bin\\\\x"\n'), 'tools/bin/run.py': 'x\n' }));
  const upBack = inspect(body('see ..\\other\\x.md\n'));
  check('`..\\` も警告', upBack.ok && upBack.warnings.length === 1, JSON.stringify(upBack.warnings));
  const unref = inspect({ 'SKILL.md': skillMd('alpha'), 'img/logo.png': 'png\n' });
  check('参照のない非 .md は通る', unref.ok && unref.excluded.join() === 'img/logo.png');
  const up = inspect({ 'SKILL.md': skillMd('alpha', { body: 'see ../other/x.md\n' }) });
  check('`../` は警告（拒否しない）', up.ok && up.warnings.length === 1);
  const outside = inspect({ 'README.md': 'r\n', 'x.json': '{}\n', 's/SKILL.md': skillMd('alpha', { body: 'x.json README.md\n' }) });
  check('選択ディレクトリ外は除外扱いにしない', outside.ok && outside.excluded.length === 0, outside.reasons.join(';'));
}

async function t7Destination() {
  console.log('--- [T7 destination]');
  const w = makeWorld('t7');
  const e = addEntry(w, { 'SKILL.md': skillMd('alpha') });
  const ans = { answers: goodAnswers(e, 'alpha') };
  const at = (project) => ['install', e.vault_id, '--project', project];
  const sibling = (n) => {
    const p = path.join(w.root, n);
    fs.mkdirSync(p, { recursive: true });
    return p;
  };
  const reject = async (label, project, pattern, extra = {}) => expectRejected(label, w, at(project), { ...ans, watch: project, ...extra }, pattern);

  const p1 = sibling('p1');
  write(path.join(p1, '.claude', 'skills', 'alpha', 'SKILL.md'), 'x');
  await reject('同名ディレクトリは拒否', p1, /already exists/);

  const p2 = sibling('p2');
  write(path.join(p2, '.claude', 'skills', 'other', 'SKILL.md'), '---\nname: "ALPHA"\n---\n');
  await reject('プロジェクトのスキルの frontmatter name 重複', p2, /conflicts/);
  const p3 = sibling('p3');
  write(path.join(p3, '.claude', 'commands', 'ns', 'Alpha.md'), 'x');
  await reject('プロジェクトの commands と重複', p3, /conflicts/);

  const p4 = sibling('p4');
  write(path.join(w.home, '.claude', 'skills', 'Alpha', 'readme.md'), 'x');
  await reject('全体スキルのディレクトリ名と重複（大文字小文字無視）', p4, /conflicts/);
  rmTree(path.join(w.home, '.claude'));
  write(path.join(w.home, '.claude', 'skills', 'zzz', 'SKILL.md'), '---\nname: alpha\n---\n');
  await reject('全体スキルの name と重複', p4, /conflicts/);
  rmTree(path.join(w.home, '.claude'));
  write(path.join(w.home, '.claude', 'commands', 'alpha.md'), 'x');
  await reject('全体 commands と重複', p4, /conflicts/);
  rmTree(path.join(w.home, '.claude'));

  const vague = {
    'name: >- + 次行': 'name: >-\n  alpha',
    'name: + 次行': 'name:\n  alpha',
    'name: | ': 'name: |\n  alpha',
    'name の継続行': 'name: al\n  pha',
    'name のアンカー': 'name: &n alpha',
    'name のエスケープ引用': 'name: "\\x61lpha"',
    'name の閉じない引用': 'name: "al\n  pha"',
    'name がコメントのみ': 'name: # c\n\n  alpha',
  };
  let v = 0;
  for (const [label, text] of Object.entries(vague)) {
    write(path.join(w.home, '.claude', 'skills', 'zzz', 'SKILL.md'), `---\n${text}\n---\n`);
    await reject(`確定できない既存 name は拒否: ${label}`, sibling(`vague-${v++}`), /cannot determine name/);
    rmTree(path.join(w.home, '.claude'));
  }
  const p5 = sibling('p5');
  write(path.join(p5, '.claude', 'skills', 'zzz', 'SKILL.md'), '---\nname: >-\n  alpha\n---\n');
  await reject('プロジェクト側の確定できない name も拒否', p5, /cannot determine name/);
  write(path.join(w.home, '.claude', 'skills', 'zzz', 'SKILL.md'), '---\nname: "other" # c\ndescription: >\n  name: x\nmetadata:\n  name: alpha\n---\n');
  const okOther = await runCli(w, at(sibling('p6')), ans);
  check('name が確定できる別名スキルがあっても導入できる', okOther.code === 0, okOther.error && okOther.error.message);
  rmTree(path.join(w.home, '.claude'));
  rmTree(path.dirname(w.ledger));

  await reject('ホームディレクトリは拒否', w.home, /home directory/);
  const inGlobal = path.join(w.home, '.claude', 'sub');
  fs.mkdirSync(inGlobal, { recursive: true });
  await reject('~/.claude 配下は拒否', inGlobal, /\.claude is not allowed/);
  await reject('Vesper ルートは拒否', w.vesper, /Vesper/);
  const inVesper = path.join(w.vesper, 'data', 'quarantine');
  fs.mkdirSync(inVesper, { recursive: true });
  await reject('Vesper 配下は拒否', inVesper, /Vesper/);
  await reject('存在しないプロジェクトは拒否', path.join(w.root, 'nope'), /does not exist/);
  await reject('UNC は拒否', '\\\\server\\share\\p', /UNC/);
  const asFile = path.join(w.root, 'a-file');
  write(asFile, 'x');
  await reject('ファイルは拒否', asFile, /not a directory/);

  const real = sibling('real-target');
  const linkProject = path.join(w.root, 'link-project');
  if (junction(real, linkProject)) await reject('プロジェクトが junction', linkProject, /junction/);
  else skipped('プロジェクトが junction', 'junction を作れない');
  for (const [label, rel] of [['.claude', ['.claude']], ['skills', ['.claude', 'skills']], ['最終ディレクトリ', ['.claude', 'skills', 'alpha']]]) {
    const p = sibling(`j-${rel.length}`);
    const outside = sibling(`j-${rel.length}-outside`);
    if (junction(outside, path.join(p, ...rel))) {
      await reject(`${label} が junction`, p, /junction|already exists/);
      check(`${label} junction の先に何も書かれない`, fs.readdirSync(outside).length === 0);
    } else {
      skipped(`${label} が junction`, 'junction を作れない');
    }
  }

  // Vesper ルートを注入しない（既定値）: 実リポジトリ配下のプロジェクトは書き込み前に拒否
  await expectRejected('既定の Vesper ルートで実リポジトリ配下は拒否', w, at(w.project), { ...ans, vesperRoot: null }, /Vesper/);
  check('拒否後に台帳ディレクトリも .claude も無い', !fs.existsSync(path.dirname(w.ledger)) && !fs.existsSync(path.join(w.project, '.claude')));
}

async function t8TtyConfirm() {
  console.log('--- [T8 tty-confirm]');
  const w = makeWorld('t8');
  const e = addEntry(w, { 'SKILL.md': skillMd('alpha') }, { verdict_at_approval: 'REVIEW', counts_at_approval: { high: 0, medium: 1, low: 0 } });
  const good = goodAnswers(e, 'alpha');
  await expectRejected('非 TTY の install は拒否', w, installArgs(w, e), { isTty: false, answers: good }, /TTY/);
  await expectRejected('非 TTY の uninstall は拒否', w, ['uninstall', 'alpha', '--project', w.project], { isTty: false }, /TTY/);
  for (const opt of ['--yes', '--force', '--vault-root', '-y', '--ledger', `--project=${w.project}`]) {
    await expectRejected(`未知のオプション ${opt.slice(0, 12)}`, w, [...installArgs(w, e), opt, 'x'], { answers: good }, /unknown option/);
  }
  await expectRejected('余分な引数は拒否', w, [...installArgs(w, e), 'extra'], { answers: good }, /usage/);
  for (let i = 0; i < good.length; i++) {
    const answers = [...good];
    answers[i] = 'wrong';
    const r = await expectRejected(`打鍵 ${i + 1} 段目の不一致で中止`, w, installArgs(w, e), { answers }, /cancelled/);
    check(`打鍵 ${i + 1} 段目で停止`, r.questions.length === i + 1);
  }
  await expectRejected('REVIEW の追加入力なしは中止', w, installArgs(w, e), { answers: good.slice(0, 3) }, /cancelled/);
  check('拒否後に .claude が無い', !fs.existsSync(path.join(w.project, '.claude')));
  // 打鍵待ち中の EOF / Ctrl+C
  const exported = typeof cli.createPrompter === 'function';
  check('createPrompter を検査できる', exported);
  if (exported) {
    for (const [label, abort] of [['EOF', (s) => s.end()], ['Ctrl+C', (s) => s.write('\x03')]]) {
      const input = new PassThrough();
      const output = new PassThrough();
      output.resume();
      const prompter = cli.createPrompter({ input, output, terminal: true });
      const before = snapshot(w.project) + snapshot(w.ledger);
      setTimeout(() => abort(input), 100);
      const r = await within(runCli(w, installArgs(w, e), { prompter })).catch((err) => ({ code: 0, error: err }));
      check(`打鍵待ち中の ${label} は中止扱い`, r.code === 2 && r.error instanceof cli.CliError && /cancelled/.test(r.error.message)
        && snapshot(w.project) + snapshot(w.ledger) === before, r.error && r.error.message);
      const late = await within(prompter.ask('again? ')).then(() => 'resolved', (err) => err.message);
      check(`${label} の後の ask は即拒否`, /cancelled/.test(late), late);
    }
  }
  // 実プロセス（TTY を装い、vault とホームはサンドボックスへ差し替える）で終了コードを確認
  const preload = path.join(w.root, 'fake-tty.js');
  const lib_ = (n) => JSON.stringify(path.join(__dirname, 'lib', n));
  write(preload, [
    'process.stdin.isTTY = true; process.stdout.isTTY = true;',
    `require('os').homedir = () => ${JSON.stringify(w.home)};`,
    `require(${lib_('skill_vault.js')}).DEFAULT_VAULT_ROOT = ${JSON.stringify(w.vaultRoot)};`,
    `require(${lib_('skill_activate.js')}).DEFAULT_VESPER_ROOT = ${JSON.stringify(w.vesper)};`,
  ].join('\n'));
  for (const [label, input] of [['EOF', ''], ['Ctrl+C', '\x03'], ['1段目の後の EOF', `${e.vault_id}\n`]]) {
    const r = spawnSync(process.execPath, ['-r', preload, path.join(__dirname, 'skill_activate.js'), ...installArgs(w, e)], { encoding: 'utf8', input, timeout: 15000 });
    check(`実プロセス: ${label} は終了コード 2 で何も書かない`, r.status === 2 && /cancelled/.test(r.stderr) && r.stdout.includes('confirmation')
      && !fs.existsSync(path.join(w.project, '.claude')) && !fs.existsSync(path.join(w.vesper, 'data')), `status=${r.status} stderr=${r.stderr.slice(0, 200)}`);
  }
  const ok = await install(w, e, 'alpha');
  check('REVIEW は4段の打鍵で導入', ok.code === 0 && ok.questions.length === 4, ok.error && ok.error.message);
}

async function t9Display() {
  console.log('--- [T9 display]');
  const w = makeWorld('t9');
  const long = `start-${'d'.repeat(900)}-end`;
  const e = addEntry(w, {
    'SKILL.md': skillMd('alpha', { description: long, body: '# B\nSECRET-BODY-MARKER\n' }),
    'ref/more.md': 'SECRET-REF-MARKER\n',
    'bin/tool.sh': 'SECRET-SH-MARKER\n',
  }, { approver: 'tty-batch' });
  const r = await install(w, e, 'alpha');
  check('description の全文', r.code === 0 && r.out.includes(long), r.error && r.error.message);
  check('ファイル一覧と除外一覧', ['SKILL.md |', 'ref/more.md |', 'bin/tool.sh', 'bytes', 'lines'].every((x) => r.out.includes(x)));
  check('承認方式と一括承認の注意', r.out.includes('tty-batch') && r.out.includes('一括承認'));
  check('vault-id、source、resolved_sha、hash、SKILL.md パス', [e.vault_id, e.source, e.resolved_sha, e.content_hash.slice(0, 12), path.join(e.vault_id, 'files', 'SKILL.md'), '本文'].every((x) => r.out.includes(x)));
  check('本文の目印は出ない', !/SECRET-/.test(r.out));
  check('無害化関数', lib.sanitizeDisplay('a\u001b[31m\u202e\u200b\u{E0041}\nb') === 'a?[31m????b');

  // vault 検証は source の不可視文字を拒否するため、通り得る文字（ソフトハイフン以外の書式文字）で確認する
  const w2 = makeWorld('t9b');
  const s = addEntry(w2, { 'SKILL.md': skillMd('alpha') }, { source: 'https://example.com/\u206Ax\u{E0100}', title: 't\u206Bitle' });
  const r2 = await install(w2, s, 'alpha');
  check('source / title の不可視文字は無害化', r2.code === 0 && !/[\u206A\u206B\u{E0100}]/u.test(r2.out) && r2.out.includes('https://example.com/?x?'), r2.error && r2.error.message);
}

async function t10Install() {
  console.log('--- [T10 install]');
  const w = makeWorld('t10');
  const files = { 'SKILL.md': skillMd('alpha'), 'ref/a.md': 'a\n', 'ref/deep/b.md': 'b\n', 'x.bin': 'bin\n' };
  const e = addEntry(w, files);
  const r = await install(w, e, 'alpha');
  const dest = path.join(w.project, '.claude', 'skills', 'alpha');
  const rels = ['SKILL.md', 'ref/a.md', 'ref/deep/b.md'];
  const installed = vault.hashVaultFilesDir(dest).files;
  check('導入物の集合と sha256 がコピー対象と一致', r.code === 0 && installed.map((f) => f.path).sort().join() === rels.join()
    && installed.every((f) => f.sha256 === vault.sha256(Buffer.from(files[f.path]))), r.error && r.error.message);
  check('書き込み可能', rels.every((x) => (fs.statSync(path.join(dest, x)).mode & 0o200) !== 0));
  const state = lib.verifyActivationLedger(w.ledger);
  const rec = state.records[0];
  check('台帳に記録', state.ok && state.records.length === 1 && rec.action === 'install' && rec.name === 'alpha'
    && rec.vault_id === e.vault_id && rec.content_hash === e.content_hash && rec.skill_dir === '.'
    && rec.project === fs.realpathSync.native(w.project) && rec.files.length === 3);
  check('一時ディレクトリが残らず、追加ファイルもない', fs.readdirSync(path.join(w.project, '.claude')).join() === 'skills');
  await expectRejected('二重導入は拒否', w, installArgs(w, e), { answers: goodAnswers(e, 'alpha') }, /already exists/);
}

async function t11ToctouAtomic() {
  console.log('--- [T11 toctou-atomic]');
  const w = makeWorld('t11');
  const first = addEntry(w, { 'SKILL.md': skillMd('first') });
  check('準備: 1件導入', (await install(w, first, 'first')).code === 0);
  const dest = path.join(w.project, '.claude', 'skills', 'alpha');
  const ledgerBefore = fs.readFileSync(w.ledger, 'utf8');
  const clean = () => fs.readdirSync(path.join(w.project, '.claude')).join() === 'skills'
    && !fs.existsSync(dest) && fs.readFileSync(w.ledger, 'utf8') === ledgerBefore;
  const attempt = async (label, mutate, pattern) => {
    const e = addEntry(w, { 'SKILL.md': skillMd('alpha', { body: `${label}\n` }) });
    const r = await install(w, e, 'alpha', { onAsk: (q, n) => { if (n === 1) mutate(e); } });
    const ok = r.code !== 0 && pattern.test(r.error.message) && fs.readFileSync(w.ledger, 'utf8') === ledgerBefore;
    check(label, ok, r.error && r.error.message);
  };
  await attempt('確認中の vault 改変で中止', (e) => {
    fs.chmodSync(vaultFile(w, e, 'SKILL.md'), 0o666);
    fs.appendFileSync(vaultFile(w, e, 'SKILL.md'), 'x');
  }, /content_hash/);
  check('改変後: 導入物なし', clean());
  await attempt('確認中の revoke で中止', (e) => vault.revokeVaultEntry({ vaultRoot: w.vaultRoot, vaultId: e.vault_id }), /revoked/);
  check('revoke 後: 導入物なし', clean());
  await attempt('確認中の導入先の出現で中止', () => write(path.join(dest, 'mine.md'), 'mine'), /already exists/);
  check('出現した導入先は触らない', fs.readFileSync(path.join(dest, 'mine.md'), 'utf8') === 'mine');
  rmTree(dest);

  const e = addEntry(w, { 'SKILL.md': skillMd('alpha'), 'z/b.md': 'b\n' });
  let hook = injected('copy failed', (rel) => rel === 'z/b.md');
  let r = await install(w, e, 'alpha', { hooks: { beforeCopyFile: hook } });
  check('コピー失敗の注入で何も残らない', hook.matches(r) && clean(), r.error && r.error.message);
  hook = injected('append failed');
  r = await install(w, e, 'alpha', { hooks: { beforeLedgerAppend: hook } });
  check('台帳追記失敗の注入で何も残らない', hook.matches(r) && clean(), r.error && r.error.message);

  const fresh = path.join(w.root, 'fresh');
  fs.mkdirSync(fresh);
  hook = injected('append failed (fresh)');
  r = await runCli(w, ['install', e.vault_id, '--project', fresh], { answers: goodAnswers(e, 'alpha'), hooks: { beforeLedgerAppend: hook } });
  check('.claude が無いプロジェクトは失敗後も無いまま', hook.matches(r) && fs.readdirSync(fresh).length === 0, r.error && r.error.message);
}

async function t12Status() {
  console.log('--- [T12 status]');
  const w = makeWorld('t12');
  const status = (extra = []) => runCli(w, ['status', ...extra], { isTty: false });
  let r = await status();
  check('導入なしは 0、何も作らない', r.code === 0 && !fs.existsSync(path.dirname(w.ledger)));

  const entries = {};
  for (const n of ['okay', 'revo', 'modi', 'miss', 'unve', 'unsa', 'gone', 'moved']) {
    entries[n] = addEntry(w, { 'SKILL.md': skillMd(n) });
    const res = await install(w, entries[n], n);
    if (res.code !== 0) check(`準備 ${n}`, false, res.error && res.error.message);
  }
  const dir = (n) => path.join(w.project, '.claude', 'skills', n);
  r = await status();
  check('全件 ok は 0', r.code === 0 && (r.out.match(/^ok \|/gm) || []).length === 8);

  await runCli(w, ['uninstall', 'gone', '--project', w.project], { answers: ['gone'] });
  fs.appendFileSync(path.join(dir('moved'), 'SKILL.md'), 'x');
  await runCli(w, ['uninstall', 'moved', '--project', w.project], { answers: ['moved', 'MOVE'] });
  r = await status();
  check('解除済み・退避済みは出ない（missing にならない）', r.code === 0 && !/gone|moved/.test(r.out) && !/missing/.test(r.out), r.out);

  vault.revokeVaultEntry({ vaultRoot: w.vaultRoot, vaultId: entries.revo.vault_id });
  fs.appendFileSync(path.join(dir('modi'), 'SKILL.md'), 'x');
  rmTree(dir('miss'));
  fs.chmodSync(vaultFile(w, entries.unve, 'SKILL.md'), 0o666);
  fs.appendFileSync(vaultFile(w, entries.unve, 'SKILL.md'), 'x');
  rmTree(dir('unsa'));
  const linked = junction(path.join(w.root, 'elsewhere'), dir('unsa'));
  if (!linked) skipped('unsafe_path', 'junction を作れない');

  const before = snapshot(w.root);
  r = await status();
  check('status の前後でファイルが変化しない', snapshot(w.root) === before);
  const line = (n) => (r.out.split('\n').find((l) => l.includes(`| ${n} |`)) || '').split(' |')[0];
  check('問題ありは 1', r.code === 1);
  check('ok', line('okay') === 'ok');
  check('revoked', line('revo') === 'revoked');
  check('modified', line('modi') === 'modified');
  check('missing', line('miss') === 'missing');
  check('vault_unverifiable', line('unve') === 'vault_unverifiable');
  if (linked) check('unsafe_path', line('unsa') === 'unsafe_path', line('unsa'));

  fs.appendFileSync(path.join(dir('revo'), 'SKILL.md'), 'x');
  r = await status(['--project', w.project]);
  check('複数該当はすべて表示', /modified,revoked \| revo/.test(r.out), r.out);
  r = await status(['--project', w.vesper]);
  check('--project で絞り込み', r.code === 0 && r.out.includes('no active'));
  fs.appendFileSync(w.ledger, 'broken\n');
  r = await status();
  check('台帳破損は実行エラー（2）', r.code === 2 && /ledger/.test(r.error.message));
  const spawned = spawnSync(process.execPath, [path.join(__dirname, 'skill_activate.js'), 'status', '--bogus'], { encoding: 'utf8' });
  check('実プロセスの実行エラーは終了コード 2', spawned.status === 2 && /unknown option/.test(spawned.stderr));
  const piped = spawnSync(process.execPath, [path.join(__dirname, 'skill_activate.js'), 'install', 'x', '--project', w.project], { encoding: 'utf8', input: '' });
  check('実プロセスのパイプ実行は拒否', piped.status === 2 && /TTY/.test(piped.stderr));
}

async function t13Uninstall() {
  console.log('--- [T13 uninstall]');
  const w = makeWorld('t13');
  const files = (n) => ({ 'SKILL.md': skillMd(n), 'ref/a.md': 'a\n' });
  const dir = (n) => path.join(w.project, '.claude', 'skills', n);
  const setup = async (n) => {
    const e = addEntry(w, files(n));
    const res = await install(w, e, n);
    if (res.code !== 0) check(`準備 ${n}`, false, res.error && res.error.message);
    return e;
  };
  const un = (n, opts) => runCli(w, ['uninstall', n, '--project', w.project], opts);
  const last = () => lib.verifyActivationLedger(w.ledger).records.at(-1);

  await setup('clean');
  await expectRejected('打鍵不一致は中止', w, ['uninstall', 'clean', '--project', w.project], { answers: ['nope'] }, /cancelled/);
  let r = await un('clean', { answers: ['clean'] });
  check('未改変は削除される', r.code === 0 && !fs.existsSync(dir('clean')) && last().action === 'uninstall', r.error && r.error.message);

  const rv = await setup('revoked-one');
  vault.revokeVaultEntry({ vaultRoot: w.vaultRoot, vaultId: rv.vault_id });
  r = await un('revoked-one', { answers: ['revoked-one'] });
  check('revoked でも解除できる', r.code === 0 && !fs.existsSync(dir('revoked-one')));
  const lost = await setup('lost-vault');
  rmTree(path.join(w.vaultRoot, 'entries', lost.vault_id));
  r = await un('lost-vault', { answers: ['lost-vault'] });
  check('vault エントリ欠落でも解除できる', r.code === 0 && !fs.existsSync(dir('lost-vault')));

  await setup('edited');
  fs.appendFileSync(path.join(dir('edited'), 'SKILL.md'), 'mine');
  write(path.join(dir('edited'), 'extra', 'note.txt'), 'note');
  fs.unlinkSync(path.join(dir('edited'), 'ref', 'a.md'));
  const content = snapshot(dir('edited'));
  r = await expectRejected('改変ありで MOVE しなければ何も消さない', w, ['uninstall', 'edited', '--project', w.project], { answers: ['edited', 'no'] }, /cancelled/);
  check('差分を表示', ['modified: SKILL.md', 'added: extra/note.txt', 'missing: ref/a.md'].every((x) => r.out.includes(x)), r.out);
  let hook = injected('move append failed');
  r = await un('edited', { answers: ['edited', 'MOVE'], hooks: { beforeLedgerAppend: hook } });
  check('退避の追記失敗は元の場所へ戻す', hook.matches(r) && snapshot(dir('edited')) === content && !fs.existsSync(path.join(w.project, '.claude', 'skills-disabled')));
  r = await un('edited', { answers: ['edited', 'MOVE'] });
  const rec = last();
  check('MOVE で内容が同一のまま退避', r.code === 0 && !fs.existsSync(dir('edited')) && snapshot(rec.moved_to) === content, r.error && r.error.message);
  check('退避先が台帳に記録', rec.action === 'disable' && path.dirname(rec.moved_to) === path.join(fs.realpathSync.native(w.project), '.claude', 'skills-disabled')
    && /^edited-\d{8}T\d+Z$/.test(path.basename(rec.moved_to)));

  write(path.join(dir('manual'), 'SKILL.md'), 'hand made');
  await expectRejected('台帳にないスキルは拒否', w, ['uninstall', 'manual', '--project', w.project], { answers: ['manual'] }, /no recorded/);

  await setup('retry');
  hook = injected('delete append failed');
  r = await un('retry', { answers: ['retry'], hooks: { beforeLedgerAppend: hook } });
  check('削除後の追記失敗', hook.matches(r) && !fs.existsSync(dir('retry')) && last().action === 'install', r.error && r.error.message);
  r = await un('retry', { answers: ['retry'] });
  check('再実行は解除の記録だけ', r.code === 0 && last().action === 'uninstall' && last().name === 'retry');

  // 削除直前の再ハッシュ: 最後の状態確認の後（台帳読み込み時）に書き換える
  await setup('late-edit');
  const late = path.join(dir('late-edit'), 'ref', 'a.md');
  const realRead = fs.readFileSync;
  let armed = false;
  let fired = 0;
  fs.readFileSync = function patched(p, ...rest) {
    if (armed && p === w.ledger) {
      armed = false;
      fired++;
      fs.appendFileSync(late, 'late');
    }
    return realRead.call(this, p, ...rest);
  };
  try {
    r = await un('late-edit', { answers: ['late-edit'], onAsk: () => { armed = true; } });
  } finally {
    fs.readFileSync = realRead;
  }
  check('確認後の改変は削除せず中止', fired === 1 && r.code !== 0 && /changed/.test(r.error.message)
    && fs.existsSync(late) && fs.existsSync(path.join(dir('late-edit'), 'SKILL.md')) && last().action === 'install', r.error ? r.error.message : r.out);

  // 削除の途中で次のファイルが書き換わった場合も、そのファイルは消さない
  await setup('mid-edit');
  const second = path.join(dir('mid-edit'), 'ref', 'a.md');
  const realUnlink = fs.unlinkSync;
  let unlinks = 0;
  fs.unlinkSync = function patched(p) {
    realUnlink.call(this, p);
    if (String(p).startsWith(fs.realpathSync.native(dir('mid-edit'))) && ++unlinks === 1) fs.appendFileSync(second, 'mid');
  };
  try {
    r = await un('mid-edit', { answers: ['mid-edit'] });
  } finally {
    fs.unlinkSync = realUnlink;
  }
  check('削除直前の再ハッシュで不一致なら残す', unlinks === 1 && r.code !== 0 && /changed/.test(r.error.message)
    && fs.existsSync(second) && last().action === 'install', r.error ? r.error.message : r.out);

  // 台帳の project が禁止場所なら解除しない
  const forbidden = { 'Vesper 配下': path.join(w.vesper, 'inside'), 'ホーム': w.home, '~/.claude 配下': path.join(w.home, '.claude', 'p') };
  let k = 0;
  for (const [label, place] of Object.entries(forbidden)) {
    const skillName = `forbidden${k++}`;
    fs.mkdirSync(place, { recursive: true });
    const real = fs.realpathSync.native(place);
    write(path.join(real, '.claude', 'skills', skillName, 'SKILL.md'), 'keep');
    lib.appendActivation(w.ledger, {
      action: 'install', timestamp: new Date().toISOString(), project: real, name: skillName, vault_id: 'x',
      content_hash: 'a'.repeat(64), skill_dir: '.', files: [{ path: 'SKILL.md', sha256: vault.sha256(Buffer.from('keep')) }],
    });
    await expectRejected(`台帳の project が ${label} なら解除を拒否`, w, ['uninstall', skillName, '--project', real],
      { answers: [skillName], watch: real }, /not allowed/);
  }

  await setup('swapped');
  rmTree(dir('swapped'));
  const outside = path.join(w.root, 'outside');
  write(path.join(outside, 'keep.md'), 'keep');
  if (junction(outside, dir('swapped'))) {
    await expectRejected('導入先が link なら辿らず拒否', w, ['uninstall', 'swapped', '--project', w.project], { answers: ['swapped', 'MOVE'] }, /junction/);
    check('link 先は無傷', fs.readFileSync(path.join(outside, 'keep.md'), 'utf8') === 'keep');
  } else {
    skipped('導入先が link', 'junction を作れない');
  }

  await setup('inner-link');
  if (junction(outside, path.join(dir('inner-link'), 'sub'))) {
    await expectRejected('中の link は改変扱い（中止なら不変）', w, ['uninstall', 'inner-link', '--project', w.project], { answers: ['inner-link'] }, /cancelled/);
  } else {
    skipped('中の link', 'junction を作れない');
  }

  await setup('disabled-link');
  fs.appendFileSync(path.join(dir('disabled-link'), 'SKILL.md'), 'x');
  const disabled = path.join(w.project, '.claude', 'skills-disabled');
  fs.renameSync(disabled, path.join(w.root, 'disabled-backup'));
  if (junction(path.join(w.root, 'disabled-outside'), disabled)) {
    await expectRejected('退避先の親が link なら拒否', w, ['uninstall', 'disabled-link', '--project', w.project], { answers: ['disabled-link', 'MOVE'] }, /junction/);
  } else {
    skipped('退避先の親が link', 'junction を作れない');
  }
}

async function t14Ledger() {
  console.log('--- [T14 ledger]');
  const w = makeWorld('t14');
  const a = addEntry(w, { 'SKILL.md': skillMd('alpha') });
  const b = addEntry(w, { 'SKILL.md': skillMd('beta') });
  const c = addEntry(w, { 'SKILL.md': skillMd('gamma') });
  check('準備: 2件導入', (await install(w, a, 'alpha')).code === 0 && (await install(w, b, 'beta')).code === 0);
  const original = fs.readFileSync(w.ledger, 'utf8');
  const lines = original.trimEnd().split('\n');
  const lock = `${w.ledger}.lock`;
  write(lock, 'other process');
  const dest = (n) => path.join(w.project, '.claude', 'skills', n);
  await expectRejected('ロック中の install は拒否', w, installArgs(w, c), { answers: goodAnswers(c, 'gamma') }, /lock/);
  await expectRejected('ロック中の uninstall は拒否', w, ['uninstall', 'alpha', '--project', w.project], { answers: ['alpha'] }, /lock/);
  fs.appendFileSync(path.join(dest('beta'), 'SKILL.md'), 'x');
  await expectRejected('ロック中の退避は拒否', w, ['uninstall', 'beta', '--project', w.project], { answers: ['beta', 'MOVE'] }, /lock/);
  let appendError = null;
  try {
    lib.appendActivation(w.ledger, lib.verifyActivationLedger(w.ledger).records[0]);
  } catch (e) {
    appendError = e.message;
  }
  check('ロック中の追記は拒否し台帳は不変', /lock/.test(appendError || '') && fs.readFileSync(w.ledger, 'utf8') === original, appendError);
  check('他者のロックは消さない', fs.existsSync(lock) && fs.readFileSync(lock, 'utf8') === 'other process');
  if (fs.existsSync(lock)) fs.unlinkSync(lock);
  fs.writeFileSync(w.ledger, original);
  const unlocked = await install(w, c, 'gamma');
  check('ロック解除後は導入でき、ロックが残らない', unlocked.code === 0 && !fs.existsSync(lock), unlocked.error && unlocked.error.message);
  fs.writeFileSync(w.ledger, original);
  rmTree(dest('gamma'));

  const tampers = {
    '先頭行の改変': original.replace('"alpha"', '"alphx"'),
    '最終行の改変': `${lines[0]}\n${lines[1].replace('"beta"', '"betx"')}\n`,
    '先頭行の削除': `${lines[1]}\n`,
    '末尾改行の欠落': original.trimEnd(),
    'ゴミ行': `${original}garbage\n`,
  };
  for (const [label, text] of Object.entries(tampers)) {
    fs.writeFileSync(w.ledger, text);
    await expectRejected(`${label}で install 拒否`, w, installArgs(w, c), { answers: goodAnswers(c, 'gamma') }, /ledger/);
    await expectRejected(`${label}で uninstall 拒否`, w, ['uninstall', 'alpha', '--project', w.project], { answers: ['alpha'] }, /ledger/);
  }
  const git = spawnSync('git', ['check-ignore', 'data/skill_activations/activations.jsonl', '.tmp_skill_activate/x'], { cwd: ROOT, encoding: 'utf8' });
  check('git check-ignore で台帳と作業領域が無視される', git.status === 0 && git.stdout.trim().split('\n').length === 2, git.stderr);
}

(async () => {
  rmTree(SANDBOX);
  try {
    for (const t of [t1Eligibility, t2Frontmatter, t3ExecSyntax, t4Name, t5Select, t6ExcludedRef, t7Destination,
      t8TtyConfirm, t9Display, t10Install, t11ToctouAtomic, t12Status, t13Uninstall, t14Ledger]) {
      await t();
    }
  } finally {
    rmTree(SANDBOX);
  }
  console.log(`\nResult: ${pass} passed, ${fail} failed, ${skip} skipped`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
