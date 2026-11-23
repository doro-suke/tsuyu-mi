#!/usr/bin/env node
/**
 * 外部スキル取り込み フェーズ1 CLI（取得・隔離・機械判定・検品レポート）。
 * 外部文書は「資料」として隔離するだけで、インストールも承認もしない。
 *
 *   node scripts/skill_intake.js fetch <github-url>          GitHub から許可拡張子のテキストだけを隔離取得
 *   node scripts/skill_intake.js fetch --file <path>         貼り付け済みテキストを pasted.md として隔離
 *   node scripts/skill_intake.js scan <intake-id>            機械判定（scan.json）
 *   node scripts/skill_intake.js report <intake-id> [--inspector <json>]   report.md を生成
 *   node scripts/skill_intake.js distill <intake-id> [--target <path>]     ルートB統合ドラフト生成
 *   共通: --quarantine-root <dir>  隔離ルートの上書き（テスト用。既定 data/quarantine）
 *
 * 標準出力に出すのは ID・件数・判定・出力パスだけ。ファイル内容や出所由来のパス文字列は出さない。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const fetchLib = require('./lib/intake_fetch.js');
const scanLib = require('./lib/intake_scan.js');
const reportLib = require('./lib/intake_report.js');
const distillLib = require('./lib/intake_distill.js');

const MAX_INSPECTOR_BYTES = 64 * 1024;

function parseArgs(argv) {
  const out = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--file' || a === '--inspector' || a === '--quarantine-root' || a === '--target' || a === '--vault-root') {
      if (i + 1 >= argv.length) throw new fetchLib.IntakeError(`${a} requires a value`);
      out.flags[a.slice(2)] = argv[++i];
    } else if (a.startsWith('--')) throw new fetchLib.IntakeError(`unknown option: ${a.slice(0, 40).replace(/[^\x20-\x7E]/g, '?')}`);
    else out._.push(a);
  }
  return out;
}

function resolveIntakeDir(root, id) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9._-]{1,200}$/.test(id) || id === '.' || id === '..') throw new fetchLib.IntakeError('invalid intake id');
  const dir = path.join(root, id);
  if (!fetchLib.isInside(root, dir) || !fs.existsSync(path.join(dir, 'manifest.json'))) throw new fetchLib.IntakeError('intake not found');
  return dir;
}

function readJson(p) { return JSON.parse(fs.readFileSync(p, 'utf8')); }

function run(argv, io = { out: (s) => process.stdout.write(`${s}\n`) }) {
  const args = parseArgs(argv);
  const cmd = args._[0];
  const root = path.resolve(args.flags['quarantine-root'] || fetchLib.DEFAULT_QUARANTINE_ROOT);

  if (cmd === 'fetch') {
    let r;
    if (args.flags.file) r = fetchLib.fetchFile(args.flags.file, { quarantineRoot: root });
    else if (args._[1]) r = fetchLib.fetchGithub(args._[1], { quarantineRoot: root });
    else throw new fetchLib.IntakeError('usage: fetch <github-url> | fetch --file <path>');
    io.out(`intake_id: ${r.intake_id}`);
    io.out(`fetched: ${r.fetched} / skipped: ${r.skipped} / scripts_present: ${r.scripts_present}`);
    for (const [k, v] of Object.entries(r.skipped_reasons)) io.out(`  skipped ${k}: ${v}`);
    io.out(`next: node scripts/skill_intake.js scan ${r.intake_id}`);
    return 0;
  }
  if (cmd === 'scan') {
    const dir = resolveIntakeDir(root, args._[1]);
    const result = scanLib.scanQuarantine(dir);
    fs.writeFileSync(path.join(dir, 'scan.json'), JSON.stringify(result, null, 2), 'utf8');
    io.out(`verdict: ${result.verdict}`);
    io.out(`high ${result.counts.high} / medium ${result.counts.medium} / low ${result.counts.low}`);
    io.out(`next: node scripts/skill_intake.js report ${result.intake_id}`);
    return 0;
  }
  if (cmd === 'report') {
    const dir = resolveIntakeDir(root, args._[1]);
    const manifest = readJson(path.join(dir, 'manifest.json'));
    const scanPath = path.join(dir, 'scan.json');
    if (!fs.existsSync(scanPath)) throw new fetchLib.IntakeError('scan.json not found (run scan first)');
    const scan = readJson(scanPath);
    if (scan.content_hash !== manifest.content_hash) throw new fetchLib.IntakeError('scan.json is stale (content_hash mismatch); run scan again');
    let inspector;
    if (args.flags.inspector) {
      try {
        const p = args.flags.inspector;
        if (fs.statSync(p).size > MAX_INSPECTOR_BYTES) inspector = { __unparsable: true };
        else inspector = JSON.parse(fs.readFileSync(p, 'utf8'));
      } catch { inspector = { __unparsable: true }; }
    }
    const rep = reportLib.buildReport({ manifest, scan, inspector });
    const out = path.join(dir, 'report.md');
    fs.writeFileSync(out, rep.text, 'utf8');
    io.out(`report: ${out}`);
    io.out(`verdict: ${rep.verdict}`);
    return 0;
  }
  if (cmd === 'distill') {
    const dir = resolveIntakeDir(root, args._[1]);
    const res = distillLib.distillQuarantine({
      qdir: dir,
      targetPath: args.flags.target || null,
      quarantineRoot: root,
      vaultRoot: args.flags['vault-root'] || undefined,
    });
    io.out(`distill_draft: ${res.draftPath}`);
    io.out(`verdict: ${res.verdict}`);
    if (res.targetInfo) {
      io.out(`target_lines: ${res.targetInfo.lines}/${distillLib.LINE_BUDGET}`);
    }
    return 0;
  }
  throw new fetchLib.IntakeError('usage: skill_intake.js <fetch|scan|report|distill> ... (see header of this file)');
}

if (require.main === module) {
  try {
    process.exit(run(process.argv.slice(2)));
  } catch (e) {
    if (e instanceof fetchLib.IntakeError) console.error(`error: ${e.message}`);
    else console.error('error: unexpected failure');
    process.exit(2);
  }
}

module.exports = { run, parseArgs };
