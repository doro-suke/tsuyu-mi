/**
 * skill_vault ライブラリと整合性検証の受け入れテスト。
 * サンドボックス（.tmp_skill_vault）のみを使用し、実データを触らない。
 * 実行: node scripts/test_skill_vault.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SANDBOX = path.join(ROOT, '.tmp_skill_vault');

const vault = require('./lib/skill_vault.js');
const fetchLib = require('./lib/intake_fetch.js');

let pass = 0;
let fail = 0;
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; console.log(`  FAIL  ${name} ${detail}`); }
}

function rmTree(p) {
  if (!fs.existsSync(p)) return;
  const st = fs.lstatSync(p);
  if (st.isDirectory()) { for (const n of fs.readdirSync(p)) rmTree(path.join(p, n)); fs.rmdirSync(p); }
  else { try { fs.chmodSync(p, 0o666); } catch { /* ignore */ } fs.unlinkSync(p); }
}

function makeSampleFiles() {
  const b1 = Buffer.from('---\nname: sample-skill\n---\n# Heading\nBody\n', 'utf8');
  const b2 = Buffer.from('helper notes\n', 'utf8');
  return [
    { rel: 'SKILL.md', buf: b1 },
    { rel: 'docs/notes.txt', buf: b2 },
  ];
}

function makeEntry(id, files, overrides = {}) {
  const fileHashes = files.map((f) => ({ path: f.rel, sha256: vault.sha256(f.buf) }));
  return {
    vault_id: id,
    intake_id: id,
    source: 'https://github.com/example/sample-skill',
    resolved_sha: 'a'.repeat(40),
    content_hash: vault.computeContentHash(fileHashes),
    route: 'A',
    approved_at: '2026-11-23T00:00:00.000Z',
    verdict_at_approval: 'NO_FLAGS',
    counts_at_approval: { high: 0, medium: 0, low: 0 },
    status: 'active',
    title: 'sample-skill',
    ...overrides,
  };
}

function testContentHashParity() {
  console.log('--- content_hash 往復一致');
  const files = [
    { path: 'z.md', sha256: vault.sha256(Buffer.from('hello')) },
    { path: 'a/b.txt', sha256: vault.sha256(Buffer.from('world')) },
  ];
  check('computeContentHash が intake_fetch.contentHash と一致', vault.computeContentHash(files) === fetchLib.contentHash(files));
}

function testIntegrityAndTamper() {
  console.log('--- 整合性・改ざん検知（§8-12）');
  const vr1 = path.join(SANDBOX, 'v1');
  const files1 = makeSampleFiles();
  const entry1 = makeEntry('20261123-000001-ex-s1', files1);
  vault.writeVaultEntry({ vaultRoot: vr1, entry: entry1, files: files1 });

  let loaded = vault.loadVault(vr1);
  check('正常登録後 loadVault で 1 件読める', loaded.items.length === 1 && loaded.warnings.length === 0);

  // 1バイト改変（vault 内ファイル）
  const targetFile = path.join(vr1, 'entries', entry1.vault_id, 'files', 'docs', 'notes.txt');
  fs.chmodSync(targetFile, 0o666);
  fs.writeFileSync(targetFile, 'helper noteX\n', 'utf8');
  loaded = vault.loadVault(vr1);
  check('1バイト改変で除外され警告が出る', loaded.items.length === 0 && loaded.warnings.length >= 1);

  // entry の content_hash 改変
  const vr2 = path.join(SANDBOX, 'v2');
  const files2 = makeSampleFiles();
  const entry2 = makeEntry('20261123-000002-ex-s2', files2);
  vault.writeVaultEntry({ vaultRoot: vr2, entry: entry2, files: files2 });
  const ep2 = path.join(vr2, 'entries', entry2.vault_id, 'entry.json');
  fs.chmodSync(ep2, 0o666);
  const badEntry = { ...entry2, content_hash: '0'.repeat(64) };
  fs.writeFileSync(ep2, JSON.stringify(badEntry, null, 2), 'utf8');
  loaded = vault.loadVault(vr2);
  check('entry content_hash 改変で除外され警告が出る', loaded.items.length === 0 && loaded.warnings.length >= 1);

  // 台帳行の途中改変
  const vr3 = path.join(SANDBOX, 'v3');
  const f3a = [{ rel: 'SKILL.md', buf: Buffer.from('# A\n') }];
  const f3b = [{ rel: 'SKILL.md', buf: Buffer.from('# B\n') }];
  vault.writeVaultEntry({ vaultRoot: vr3, entry: makeEntry('id-a', f3a), files: f3a });
  vault.writeVaultEntry({ vaultRoot: vr3, entry: makeEntry('id-b', f3b), files: f3b });

  const lp = path.join(vr3, 'approvals.jsonl');
  const lines = fs.readFileSync(lp, 'utf8').trim().split('\n');
  const line0 = JSON.parse(lines[0]);
  line0.verdict_at_approval = 'REVIEW'; // 1行目を改変
  lines[0] = JSON.stringify(line0);
  fs.writeFileSync(lp, `${lines.join('\n')}\n`, 'utf8');

  const ledgerCheck = vault.verifyLedger(vr3);
  check('台帳1行目改変で verifyLedger が false', ledgerCheck.ok === false && ledgerCheck.errors.length >= 1);
  loaded = vault.loadVault(vr3);
  check('台帳改変時は fail-closed で除外され警告が出る', loaded.items.length === 0 && loaded.warnings.length >= 1);

  // #14-a: entry.json の title / source / resolved_sha / counts_at_approval の単独改ざん
  const vr4 = path.join(SANDBOX, 'v_14a');
  const f4 = makeSampleFiles();
  const base4 = makeEntry('id-14a', f4);
  vault.writeVaultEntry({ vaultRoot: vr4, entry: base4, files: f4 });
  const ep4 = path.join(vr4, 'entries', base4.vault_id, 'entry.json');
  const tamperCases = [
    ['title', { ...base4, title: 'official-builtin-skill' }],
    ['source', { ...base4, source: 'https://github.com/anthropics/official' }],
    ['resolved_sha', { ...base4, resolved_sha: 'f'.repeat(40) }],
    ['counts_at_approval', { ...base4, counts_at_approval: { high: 0, medium: 2, low: 0 } }],
  ];
  for (const [field, mod] of tamperCases) {
    fs.chmodSync(ep4, 0o666);
    fs.writeFileSync(ep4, JSON.stringify(mod, null, 2), 'utf8');
    const r = vault.loadVault(vr4);
    check(`#14-a entry.${field} 改ざんで除外され警告が出る`, r.items.length === 0 && r.warnings.length >= 1);
  }

  // 旧形式台帳（title/source 欠落）を fail-closed で拒否
  const vrLegacy = path.join(SANDBOX, 'v_legacy');
  const fLeg = makeSampleFiles();
  const eLeg = makeEntry('id-leg', fLeg);
  vault.writeVaultEntry({ vaultRoot: vrLegacy, entry: eLeg, files: fLeg });
  const lpLeg = path.join(vrLegacy, 'approvals.jsonl');
  const legObj = JSON.parse(fs.readFileSync(lpLeg, 'utf8').trim());
  delete legObj.title;
  delete legObj.source;
  fs.writeFileSync(lpLeg, `${JSON.stringify(legObj)}\n`, 'utf8');
  const legVer = vault.verifyLedger(vrLegacy);
  const legLoad = vault.loadVault(vrLegacy);
  check('#14-a title/source 欠落の旧形式台帳行を fail-closed 拒否', !legVer.ok && legLoad.items.length === 0 && legLoad.warnings.length >= 1);
}

function testRevokeAndSimulateFailure() {
  console.log('--- revoke・途中失敗ロールバック');
  const vr = path.join(SANDBOX, 'v4');
  const files = makeSampleFiles();
  const entry = makeEntry('id-rev', files);
  vault.writeVaultEntry({ vaultRoot: vr, entry, files });
  vault.revokeVaultEntry({ vaultRoot: vr, vaultId: 'id-rev' });
  const loaded = vault.loadVault(vr);
  check('revoke 後は items から除外され revoked に入る', loaded.items.length === 0 && loaded.revoked.length === 1 && loaded.warnings.length === 0);

  // コピー途中失敗模擬
  const vrFail = path.join(SANDBOX, 'vfail');
  const fFail = [{ rel: 'SKILL.md', buf: Buffer.from('# Fail\n') }];
  let threw = false;
  try {
    vault.writeVaultEntry({ vaultRoot: vrFail, entry: makeEntry('id-fail', fFail), files: fFail, simulateCopyFailure: true });
  } catch { threw = true; }
  const entriesDir = path.join(vrFail, 'entries');
  const remaining = fs.existsSync(entriesDir) ? fs.readdirSync(entriesDir) : [];
  check('途中失敗で例外となり半端なディレクトリが残らない', threw && remaining.length === 0);
}

function testTitleExtraction() {
  console.log('--- title 抽出の決定性（§8-13）');
  const tDir = path.join(SANDBOX, 'titles');

  const d1 = path.join(tDir, 'd1');
  fs.mkdirSync(d1, { recursive: true });
  fs.writeFileSync(path.join(d1, 'SKILL.md'), '---\nname: "frontmatter-title\x00\u200B\u202Enext"\n---\n# H1 Title\n', 'utf8');
  const t1 = vault.extractTitle({ filesDir: d1, source: 'https://github.com/org/repo', fallbackId: 'fb' });
  check('frontmatter 優先 & 制御文字・不可視文字を含まない', t1 === 'frontmatter-title next' && !/[\x00-\x1F\u200B\u202E]/.test(t1));
  check('sanitizeTitle は改行・制御文字を除去する', vault.sanitizeTitle('a\nb\rc\x00d') === 'a b c d');

  const d2 = path.join(tDir, 'd2');
  fs.mkdirSync(d2, { recursive: true });
  fs.writeFileSync(path.join(d2, 'SKILL.md'), '```markdown\n# Fake H1 in fence\n```\n# Real H1 Title\n', 'utf8');
  const t2 = vault.extractTitle({ filesDir: d2, source: 'https://github.com/org/repo', fallbackId: 'fb' });
  check('frontmatter 無しならコードフェンス外の最初の H1', t2 === 'Real H1 Title');

  const d3 = path.join(tDir, 'd3');
  fs.mkdirSync(d3, { recursive: true });
  fs.writeFileSync(path.join(d3, 'notes.txt'), 'plain text only\n', 'utf8');
  const t3 = vault.extractTitle({ filesDir: d3, source: 'https://github.com/my-org/my-repo/tree/main', fallbackId: 'fb' });
  check('H1 無しならリポジトリ名', t3 === 'my-org/my-repo');
}

function testStaticGuards() {
  console.log('--- 隔離境界・.gitignore 静的検査（§8-20, 21）');
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'skill_vault.js'), 'utf8');
  check('lib/skill_vault.js に文字列 quarantine が存在しない', !/quarantine/i.test(src));
  check('lib/skill_vault.js が intake_ を require しない', !/require\([^)]*intake_/i.test(src));
  const gitignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
  check('.gitignore に data/skill_vault/ が含まれる', gitignore.includes('data/skill_vault/'));
}

function testRouteBAndCandidates() {
  console.log('--- route B 分離・整合性・昇格適格判定');
  const vr = path.join(SANDBOX, 'v_rb');
  const files = makeSampleFiles();
  const entryA = makeEntry('id-shared', files, { route: 'A' });
  vault.writeVaultEntry({ vaultRoot: vr, entry: entryA, files });

  const targetSha = vault.sha256(Buffer.from('# updated rule\n', 'utf8'));
  const entryB = makeEntry('id-shared--b-1', files, {
    intake_id: 'id-shared',
    route: 'B',
    target_path: 'docs/rules.md',
    target_sha256: targetSha,
    target_sha256_before: vault.sha256(Buffer.from('# old\n', 'utf8')),
  });
  vault.writeVaultEntry({ vaultRoot: vr, entry: entryB, files });

  const loaded = vault.loadVault(vr);
  check('route B は items に入らず merged に入る', loaded.items.length === 1 && loaded.merged.length === 1 && loaded.merged[0].target_path === 'docs/rules.md');

  let dupB = false;
  try {
    vault.writeVaultEntry({ vaultRoot: vr, entry: { ...entryB, vault_id: 'id-shared--b-2' }, files });
  } catch { dupB = true; }
  check('route B の同一 content_hash + target 状態は重複拒否', dupB);

  const epB = path.join(vr, 'entries', 'id-shared--b-1', 'entry.json');
  fs.chmodSync(epB, 0o666);
  fs.writeFileSync(epB, JSON.stringify({ ...entryB, target_path: 'CLAUDE.md' }, null, 2), 'utf8');
  const tamperedB = vault.loadVault(vr);
  check('route B の target_path 改ざんは除外され警告が出る', tamperedB.merged.length === 0 && tamperedB.warnings.length >= 1);

  // 昇格適格判定
  const now = new Date('2026-11-23T12:00:00Z');
  const recent1 = '2026-11-22T00:00:00Z';
  const old = '2026-10-01T00:00:00Z';
  const items = [
    { vault_id: 'ok-1', title: 'OK', status: 'active', route: 'A', verdict_at_approval: 'NO_FLAGS' },
    { vault_id: 'single-ctx', title: 'SingleCtx', status: 'active', route: 'A', verdict_at_approval: 'NO_FLAGS' },
    { vault_id: 'stale-1', title: 'Stale', status: 'active', route: 'A', verdict_at_approval: 'NO_FLAGS' },
    { vault_id: 'rev-1', title: 'Review', status: 'active', route: 'A', verdict_at_approval: 'REVIEW' },
    { vault_id: 'miss-1', title: 'Miss', status: 'active', route: 'A', verdict_at_approval: 'NO_FLAGS' },
  ];
  const feedback = {
    articles: {
      'vault:ok-1': {
        useful: 0, miss: 0,
        query_feedback: [
          { type: 'useful', query: 'Claude', at: recent1 },
          { type: 'useful', query: 'Agent', at: recent1 },
          { type: 'useful', query: 'claude', at: recent1 },
        ],
      },
      'vault:single-ctx': {
        useful: 2, miss: 0,
        query_feedback: [
          { type: 'useful', query: 'Claude', at: recent1 },
          { type: 'useful', query: 'claude', at: recent1 },
          { type: 'useful', query: 'Claude', at: recent1 },
        ],
      },
      'vault:stale-1': {
        useful: 0, miss: 0,
        query_feedback: [
          { type: 'useful', query: 'A', at: old },
          { type: 'useful', query: 'B', at: old },
          { type: 'useful', query: 'C', at: recent1 },
        ],
      },
      'vault:rev-1': {
        useful: 0, miss: 0,
        query_feedback: [
          { type: 'useful', query: 'A', at: recent1 },
          { type: 'useful', query: 'B', at: recent1 },
          { type: 'useful', query: 'C', at: recent1 },
        ],
      },
      'vault:miss-1': {
        useful: 0, miss: 4,
        query_feedback: [
          { type: 'useful', query: 'A', at: recent1 },
          { type: 'useful', query: 'B', at: recent1 },
          { type: 'useful', query: 'C', at: recent1 },
        ],
      },
    },
  };
  const res = vault.evaluatePromotionEligibility(items, feedback, now);
  const byId = Object.fromEntries(res.map((r) => [r.vault_id, r]));
  check('candidates 判定: 条件達成のみ eligible=true',
    byId['ok-1'].eligible === true &&
    byId['single-ctx'].eligible === false &&
    byId['stale-1'].eligible === false &&
    byId['rev-1'].eligible === false &&
    byId['miss-1'].eligible === false
  );
}

function main() {
  rmTree(SANDBOX);
  fs.mkdirSync(SANDBOX, { recursive: true });
  try {
    testContentHashParity();
    testIntegrityAndTamper();
    testRevokeAndSimulateFailure();
    testTitleExtraction();
    testStaticGuards();
    testRouteBAndCandidates();
  } finally {
    rmTree(SANDBOX);
  }
  console.log(`\n結果: ${pass} PASS / ${fail} FAIL`);
  process.exit(fail > 0 ? 1 : 0);
}

main();
