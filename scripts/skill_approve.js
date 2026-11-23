#!/usr/bin/env node
/**
 * 人間専用の外部スキル承認 CLI（TTY 必須）。
 *
 *   node scripts/skill_approve.js approve <intake-id> [--route A] [--quarantine-root <dir>] [--vault-root <dir>]
 *   node scripts/skill_approve.js list [--vault-root <dir>]
 *   node scripts/skill_approve.js revoke <vault-id> [--vault-root <dir>]
 *
 * 制約:
 * - approve / revoke は stdin・stdout の両方が TTY でなければ即終了（非ゼロ）。
 * - --yes / --force / 環境変数によるバイパスは一切存在しない。
 * - ファイル本文は標準出力・標準エラーに出さない。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { DEFAULT_QUARANTINE_ROOT } = require('./lib/intake_fetch.js');
const vault = require('./lib/skill_vault.js');
const approveLib = require('./lib/skill_approve.js');

class CliError extends Error {}

function parseArgs(argv) {
  const out = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--route' || a === '--quarantine-root' || a === '--vault-root') {
      if (i + 1 >= argv.length) throw new CliError(`${a} requires a value`);
      out.flags[a.slice(2)] = argv[++i];
    } else if (a.startsWith('--') || a.startsWith('-')) {
      throw new CliError(`unknown option: ${String(a).slice(0, 40).replace(/[^\x20-\x7E]/g, '?')}`);
    } else {
      out._.push(a);
    }
  }
  return out;
}

function sanitizeShort(s, max = 160) {
  return String(s || '')
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function defaultIsTty() {
  return Boolean(process.stdin && process.stdin.isTTY && process.stdout && process.stdout.isTTY);
}

function createTerminalPrompter(rlInterface) {
  if (rlInterface) return rlInterface;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  return {
    ask(question) {
      return new Promise((resolve) => rl.question(question, (ans) => resolve(ans)));
    },
    close() {
      rl.close();
    },
  };
}

async function run(argv, io = {}) {
  const out = io.out || ((s) => process.stdout.write(`${s}\n`));
  const errOut = io.err || ((s) => process.stderr.write(`${s}\n`));
  const isTty = typeof io.isTty === 'boolean' ? io.isTty : defaultIsTty();

  const args = parseArgs(argv);
  const cmd = args._[0];
  const vRoot = path.resolve(args.flags['vault-root'] || vault.DEFAULT_VAULT_ROOT);
  const qRoot = path.resolve(args.flags['quarantine-root'] || DEFAULT_QUARANTINE_ROOT);

  if (cmd === 'list') {
    const loaded = vault.loadVault(vRoot);
    for (const w of loaded.warnings) {
      errOut(`warning: ${sanitizeShort(w, 200)}`);
    }
    const all = [
      ...loaded.items.map((x) => ({ ...x, status: 'active' })),
      ...loaded.revoked,
    ].sort((a, b) => (a.vault_id < b.vault_id ? -1 : a.vault_id > b.vault_id ? 1 : 0));

    if (all.length === 0) {
      out('(vault is empty)');
      return 0;
    }
    for (const item of all) {
      out(`${item.vault_id} | status=${item.status} | verdict=${item.verdict_at_approval} | approved_at=${item.approved_at} | title=${sanitizeShort(item.title, 120)}`);
    }
    return 0;
  }

  if (cmd === 'approve') {
    if (!isTty) {
      throw new CliError('TTY required: stdin and stdout must both be interactive terminals (no pipes, redirects, or --yes)');
    }
    const intakeId = args._[1];
    if (!intakeId) throw new CliError('usage: skill_approve.js approve <intake-id> [--route A]');
    const route = args.flags.route || 'A';

    const prompter = createTerminalPrompter(io.prompter);
    try {
      const res = await approveLib.approve({
        quarantineRoot: qRoot,
        vaultRoot: vRoot,
        intakeId,
        route,
        confirm: async (info) => {
          const prefix12 = info.contentHash.slice(0, 12);
          out('--- Approval Confirmation ---');
          out(`intake_id   : ${sanitizeShort(info.intakeId)}`);
          out(`title       : ${sanitizeShort(info.title, 120)}`);
          out(`source      : ${sanitizeShort(info.source, 160)}`);
          out(`verdict     : ${info.verdict} (high=${info.counts.high}, medium=${info.counts.medium}, low=${info.counts.low})`);
          out(`route       : ${info.route}`);
          out(`hash_prefix : ${prefix12}`);

          const ansId = (await prompter.ask('Type intake_id to confirm: ')).trim();
          if (ansId !== info.intakeId) return false;

          const ansHash = (await prompter.ask('Type first 12 chars of content_hash: ')).trim();
          if (ansHash !== prefix12) return false;

          if (info.verdict === 'REVIEW') {
            const ansRev = (await prompter.ask('Verdict is REVIEW. Type REVIEW to confirm: ')).trim();
            if (ansRev !== 'REVIEW') return false;
          }
          return true;
        },
      });
      out(`approved: ${res.vault_id} (route=${res.route}, verdict=${res.verdict_at_approval})`);
      return 0;
    } finally {
      if (prompter && typeof prompter.close === 'function') prompter.close();
    }
  }

  if (cmd === 'revoke') {
    if (!isTty) {
      throw new CliError('TTY required: stdin and stdout must both be interactive terminals');
    }
    const vaultId = args._[1];
    if (!vaultId) throw new CliError('usage: skill_approve.js revoke <vault-id>');
    const prompter = createTerminalPrompter(io.prompter);
    try {
      out(`Revoking vault entry: ${sanitizeShort(vaultId)}`);
      const ans = (await prompter.ask('Type vault_id to confirm revoke: ')).trim();
      if (ans !== vaultId) throw new CliError('revoke cancelled');
      const updated = vault.revokeVaultEntry({ vaultRoot: vRoot, vaultId });
      out(`revoked: ${updated.vault_id}`);
      return 0;
    } finally {
      if (prompter && typeof prompter.close === 'function') prompter.close();
    }
  }

  throw new CliError('usage: skill_approve.js <approve|list|revoke> ...');
}

if (require.main === module) {
  run(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((e) => {
      if (e instanceof CliError || e instanceof approveLib.ApproveError || e instanceof vault.VaultError) {
        console.error(`error: ${sanitizeShort(e.message, 200)}`);
      } else {
        console.error('error: unexpected failure');
      }
      process.exit(2);
    });
}

module.exports = { run, parseArgs, CliError };
