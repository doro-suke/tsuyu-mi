#!/usr/bin/env node
/**
 * 人間専用の承認済みスキル有効化 CLI。
 *
 *   node scripts/skill_activate.js install <vault-id> --project <dir> [--skill <相対dir>]
 *   node scripts/skill_activate.js uninstall <name> --project <dir>
 *   node scripts/skill_activate.js status [--project <dir>]
 *
 * 制約:
 * - install / uninstall は stdin・stdout の両方が TTY でなければ即終了（非ゼロ）。
 * - --yes / --force / 環境変数によるバイパス、vault や台帳の場所を変えるオプションは存在しない。
 * - スキル本文は標準出力・標準エラーに出さない（description の全文だけは表示する）。
 */
'use strict';

const os = require('os');
const path = require('path');
const readline = require('readline');
const vault = require('./lib/skill_vault.js');
const lib = require('./lib/skill_activate.js');

const show = lib.sanitizeDisplay;
const USAGE = 'usage: skill_activate.js <install <vault-id> --project <dir> [--skill <dir>] | uninstall <name> --project <dir> | status [--project <dir>]>';

class CliError extends Error {}

function parseArgs(argv) {
  const out = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--project' || a === '--skill') {
      const key = a.slice(2);
      if (i + 1 >= argv.length) throw new CliError(`${a} requires a value`);
      if (out.flags[key] !== undefined) throw new CliError(`${a} specified twice`);
      out.flags[key] = argv[++i];
    } else if (a.startsWith('-')) {
      throw new CliError(`unknown option: ${show(a.slice(0, 40))}`);
    } else {
      out._.push(a);
    }
  }
  return out;
}

/** 打鍵待ち中の EOF と Ctrl+C は中止（例外）にする */
function createPrompter({ input = process.stdin, output = process.stdout, terminal = true } = {}) {
  const rl = readline.createInterface({ input, output, terminal });
  const cancelled = () => new CliError('cancelled: input closed or interrupted');
  let closed = false;
  let rejectPending = null;
  const abort = () => {
    closed = true;
    if (rejectPending) rejectPending(cancelled());
    rejectPending = null;
  };
  rl.on('close', abort);
  rl.on('SIGINT', () => {
    abort();
    rl.close();
  });
  return {
    ask(question) {
      return new Promise((resolve, reject) => {
        if (closed) {
          reject(cancelled());
          return;
        }
        rejectPending = reject;
        rl.question(question, (answer) => {
          rejectPending = null;
          resolve(answer);
        });
      });
    },
    close() {
      rl.close();
    },
  };
}

async function typed(prompter, question, expected) {
  return String(await prompter.ask(question)).trim() === expected;
}

function printInstallInfo(out, { item, insp, dest, approver }) {
  const c = item.counts_at_approval;
  out('--- Skill activation confirmation ---');
  out(`vault_id     : ${show(item.vault_id)}`);
  out(`title        : ${show(item.title)}`);
  out(`source       : ${show(item.source)}`);
  out(`resolved_sha : ${show(item.resolved_sha ?? '(none)')}`);
  out(`verdict      : ${show(item.verdict_at_approval)} (high=${c.high}, medium=${c.medium}, low=${c.low})`);
  out(`approver     : ${show(approver)}`);
  if (approver === 'tty-batch') out('注意         : このエントリは一括承認（tty-batch）です。個別には確認されていません。');
  out(`hash_prefix  : ${item.content_hash.slice(0, 12)}`);
  out(`destination  : ${show(dest.destDir)}`);
  out(`name         : ${show(insp.name)}`);
  out('description (全文。常時 Claude のコンテキストに読み込まれる):');
  for (const line of insp.description.split('\n')) out(`  ${show(line)}`);
  out(`files to copy (${insp.copy.length}):`);
  for (const f of insp.copy) out(`  ${show(f.rel)} | ${f.size} bytes | ${f.lines} lines | ${f.sha256.slice(0, 12)}`);
  out(`excluded files (${insp.excluded.length}):`);
  for (const rel of insp.excluded) out(`  ${show(rel)}`);
  for (const w of insp.warnings) out(`warning      : ${show(w)}`);
  const skillMd = path.join(item.filesDir, ...(insp.skillDir === '.' ? [] : insp.skillDir.split('/')), 'SKILL.md');
  out(`SKILL.md     : ${show(skillMd)}`);
  out('本文はここに表示しません。上のパスを開いて本文を読んでから確認してください。');
  out('導入先が git リポジトリの場合は、commit する前にライセンスと公開可否を確認してください。');
}

async function run(argv, io = {}) {
  const out = io.out || ((s) => process.stdout.write(`${s}\n`));
  const isTty = typeof io.isTty === 'boolean' ? io.isTty : Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const vesperRoot = io.vesperRoot || lib.DEFAULT_VESPER_ROOT;
  const vaultRoot = io.vaultRoot || vault.DEFAULT_VAULT_ROOT;
  const ledgerFile = io.ledgerFile || path.join(vesperRoot, lib.LEDGER_RELATIVE);
  const home = io.home || os.homedir();

  const args = parseArgs(argv);
  const [cmd, target, ...extra] = args._;
  const { project, skill } = args.flags;
  if (extra.length > 0) throw new CliError(USAGE);
  if (cmd !== 'install' && skill !== undefined) throw new CliError('--skill is only supported for install');

  if (cmd === 'status') {
    if (target !== undefined) throw new CliError(USAGE);
    const results = lib.status({ vaultRoot, ledgerFile, project });
    if (results.length === 0) out('(no active installations)');
    for (const r of results) {
      out(`${r.states.join(',')} | ${show(r.record.name)} | project=${show(r.record.project)} | vault_id=${show(r.record.vault_id)}`);
      for (const d of r.details) out(`    ${show(d)}`);
    }
    return results.every((r) => r.states[0] === 'ok') ? 0 : 1;
  }

  if (cmd !== 'install' && cmd !== 'uninstall') throw new CliError(USAGE);
  if (!isTty) throw new CliError('TTY required: stdin and stdout must both be interactive terminals (no pipes or redirects)');
  if (target === undefined || project === undefined) throw new CliError(USAGE);

  const prompter = io.prompter || createPrompter();
  try {
    if (cmd === 'install') {
      try {
        const res = await lib.install({
          vaultRoot, vaultId: target, skill, project, ledgerFile, home, vesperRoot, hooks: io.hooks,
          confirm: async (info) => {
            printInstallInfo(out, info);
            const prefix = info.item.content_hash.slice(0, 12);
            if (!(await typed(prompter, 'Type vault_id to confirm: ', info.item.vault_id))) return false;
            if (!(await typed(prompter, 'Type first 12 chars of content_hash: ', prefix))) return false;
            if (!(await typed(prompter, 'Type the skill name: ', info.insp.name))) return false;
            if (info.item.verdict_at_approval === 'REVIEW'
              && !(await typed(prompter, 'Verdict is REVIEW. Type REVIEW to confirm: ', 'REVIEW'))) return false;
            return true;
          },
        });
        out(`installed: ${show(res.name)} -> ${show(res.destDir)}`);
        return 0;
      } catch (e) {
        const insp = e.inspection;
        if (insp && insp.skillDir === null && insp.candidates.length > 1) {
          out('skill candidates (--skill で指定):');
          for (const c of insp.candidates) out(`  ${show(c)}`);
        }
        throw e;
      }
    }

    const printDiffs = (info) => {
      if (info.state !== 'modified') return;
      out('導入後の変更があります。何も削除しません。');
      for (const d of info.diffs) out(`  ${show(d)}`);
    };
    const res = await lib.uninstall({
      project, name: target, ledgerFile, home, vesperRoot, hooks: io.hooks,
      confirm: async (info) => {
        out(`destination : ${show(info.destDir)}`);
        out(`vault_id    : ${show(info.record.vault_id)}`);
        out(`state       : ${info.state}`);
        printDiffs(info);
        return typed(prompter, 'Type the skill name to confirm uninstall: ', target);
      },
      confirmMove: async (info) => {
        printDiffs(info);
        return typed(prompter, 'Type MOVE to move the whole directory to skills-disabled: ', 'MOVE');
      },
    });
    if (res.result === 'disabled') out(`disabled: moved to ${show(res.movedTo)}`);
    else if (res.result === 'recorded') out('recorded: directory was already gone');
    else out(`uninstalled: ${show(target)}`);
    return 0;
  } finally {
    if (typeof prompter.close === 'function') prompter.close();
  }
}

if (require.main === module) {
  // run が決着しないまま終わっても成功扱いにしない
  process.exitCode = 2;
  run(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((e) => {
      if (e instanceof CliError || e instanceof lib.ActivateError || e instanceof vault.VaultError) {
        console.error(`error: ${show(e.message)}`);
      } else {
        console.error(`error: unexpected failure (${show(e && e.code ? e.code : 'unknown')})`);
      }
      process.exit(2);
    });
}

module.exports = { run, parseArgs, createPrompter, CliError };
