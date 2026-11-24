#!/usr/bin/env node
/**
 * 人間専用の外部スキル一括承認 CLI（TTY 必須）。
 *
 *   node scripts/skill_approve_batch.js <intake-id>... [--quarantine-root <dir>] [--vault-root <dir>]
 *
 * 制約:
 * - stdin・stdout の両方が TTY でなければ即終了。--yes / --force / 環境変数によるバイパスは存在しない。
 * - BLOCK_RECOMMEND と重複 content_hash は除外。route は A のみ。
 * - 各件は既存 approve()（再ハッシュ・再走査・重複拒否・原子的登録）を通し、台帳 approver は "tty-batch"。
 * - ファイル本文は出力しない。
 */
'use strict';

const path = require('path');
const crypto = require('crypto');
const readline = require('readline');
const { DEFAULT_QUARANTINE_ROOT, isInside } = require('./lib/intake_fetch.js');
const { scanQuarantine } = require('./lib/intake_scan.js');
const vault = require('./lib/skill_vault.js');
const approveLib = require('./lib/skill_approve.js');

const INTAKE_ID_RE = /^[A-Za-z0-9._-]{1,200}$/;

class CliError extends Error {}

function parseArgs(argv) {
  const out = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--quarantine-root' || a === '--vault-root') {
      if (i + 1 >= argv.length) throw new CliError(`${a} requires a value`);
      out.flags[a.slice(2)] = argv[++i];
    } else if (a.startsWith('-')) {
      throw new CliError(`unknown option: ${String(a).slice(0, 40).replace(/[^\x20-\x7E]/g, '?')}`);
    } else {
      out._.push(a);
    }
  }
  return out;
}

function sanitizeShort(s, max = 160) {
  return String(s || '')
    .replace(/[\u0000-\u001F\u007F-\u009F​-‏‪-‮⁠-⁩﻿]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function defaultIsTty() {
  return Boolean(process.stdin && process.stdin.isTTY && process.stdout && process.stdout.isTTY);
}

function createTerminalPrompter() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  return {
    ask(q) { return new Promise((resolve) => rl.question(q, (a) => resolve(a))); },
    close() { rl.close(); },
  };
}

function batchDigest(hashes) {
  return crypto.createHash('sha256').update([...hashes].sort().join('')).digest('hex').slice(0, 12);
}

/** 事前検証。eligible: 承認候補、excluded: 除外（理由付き） */
function preflight(ids, qRoot, vRoot) {
  const loaded = vault.loadVault(vRoot);
  const known = new Set(
    [...loaded.items, ...loaded.merged, ...loaded.revoked]
      .filter((x) => x.route === 'A')
      .map((x) => x.content_hash)
  );
  const seenHash = new Set();
  const eligible = [];
  const excluded = [];
  for (const id of ids) {
    try {
      if (!INTAKE_ID_RE.test(id) || id === '.' || id === '..') throw new Error('invalid intake_id');
      const qdir = path.join(qRoot, id);
      if (!isInside(qRoot, qdir)) throw new Error('invalid intake_id');
      if (!require('fs').existsSync(path.join(qdir, 'manifest.json'))) throw new Error('intake not found');
      const { manifest, filesDir } = approveLib.verifyQuarantineIntegrity(qdir);
      const scan = scanQuarantine(qdir);
      if (scan.verdict === 'BLOCK_RECOMMEND') throw new Error('BLOCK_RECOMMEND');
      if (scan.verdict !== 'NO_FLAGS' && scan.verdict !== 'REVIEW') throw new Error(`unexpected verdict ${String(scan.verdict)}`);
      if (known.has(manifest.content_hash)) throw new Error('duplicate content_hash (already in vault)');
      if (seenHash.has(manifest.content_hash)) throw new Error('duplicate content_hash (in this batch)');
      seenHash.add(manifest.content_hash);
      const rules = [...new Set((scan.findings || []).map((f) => f.rule))].slice(0, 5);
      eligible.push({
        id,
        hash: manifest.content_hash,
        verdict: scan.verdict,
        counts: scan.counts,
        source: manifest.source || '',
        scriptsPresent: Boolean(manifest.scripts_present),
        title: vault.extractTitle({ filesDir, source: manifest.source || '', fallbackId: id }),
        rules,
      });
    } catch (e) {
      excluded.push({ id, reason: sanitizeShort(e.message, 120) });
    }
  }
  return { eligible, excluded };
}

async function run(argv, io = {}) {
  const out = io.out || ((s) => process.stdout.write(`${s}\n`));
  const isTty = typeof io.isTty === 'boolean' ? io.isTty : defaultIsTty();
  const args = parseArgs(argv);
  if (!isTty) {
    throw new CliError('TTY required: stdin and stdout must both be interactive terminals (no pipes, redirects, or --yes)');
  }
  if (args._.length === 0) throw new CliError('usage: skill_approve_batch.js <intake-id>... [--quarantine-root <dir>] [--vault-root <dir>]');
  const vRoot = path.resolve(args.flags['vault-root'] || vault.DEFAULT_VAULT_ROOT);
  const qRoot = path.resolve(args.flags['quarantine-root'] || DEFAULT_QUARANTINE_ROOT);

  const { eligible, excluded } = preflight(args._, qRoot, vRoot);
  for (const x of excluded) out(`excluded: ${sanitizeShort(x.id)} (${x.reason})`);
  if (eligible.length === 0) {
    out('nothing to approve');
    return 1;
  }

  out('--- Batch Approval ---');
  for (const e of eligible) {
    out(`${sanitizeShort(e.id)} | ${sanitizeShort(e.title, 80)} | ${sanitizeShort(e.source, 100)} | ${e.verdict}${e.verdict === 'REVIEW' ? ' (REVIEW)' : ''} | high=${e.counts.high || 0} medium=${e.counts.medium || 0} low=${e.counts.low || 0} | scripts_present=${e.scriptsPresent} | ${e.hash.slice(0, 12)} | rules=${e.rules.map((r) => sanitizeShort(r, 40)).join(',') || '-'}`);
  }
  const digest = batchDigest(eligible.map((e) => e.hash));
  const phrase = `APPROVE ${eligible.length}`;
  const hasReview = eligible.some((e) => e.verdict === 'REVIEW');
  out(`batch_digest: ${digest}`);

  const prompter = io.prompter || createTerminalPrompter();
  try {
    const ansDigest = (await prompter.ask('Type batch_digest (12 chars): ')).trim();
    if (ansDigest !== digest) throw new CliError('batch approval cancelled (digest mismatch)');
    const ansPhrase = (await prompter.ask(`Type "${phrase}" to confirm: `)).trim();
    if (ansPhrase !== phrase) throw new CliError('batch approval cancelled (phrase mismatch)');
    if (hasReview) {
      const ansRev = (await prompter.ask('Batch includes REVIEW items. Type REVIEW to confirm: ')).trim();
      if (ansRev !== 'REVIEW') throw new CliError('batch approval cancelled (REVIEW not confirmed)');
    }
  } finally {
    if (typeof prompter.close === 'function') prompter.close();
  }

  const done = [];
  for (const e of eligible) {
    try {
      const res = await approveLib.approve({
        quarantineRoot: qRoot,
        vaultRoot: vRoot,
        intakeId: e.id,
        route: 'A',
        approver: 'tty-batch',
        confirm: (info) => info.contentHash === e.hash && info.verdict === e.verdict,
      });
      done.push(res.vault_id);
      out(`approved: ${res.vault_id} (verdict=${res.verdict_at_approval})`);
    } catch (err) {
      const pending = eligible.map((x) => x.id).filter((id) => id !== e.id && !done.includes(id));
      out(`failed: ${sanitizeShort(e.id)} (${sanitizeShort(err.message, 160)})`);
      out(`registered: ${done.join(',') || '(none)'}`);
      out(`not registered: ${[e.id, ...pending].map((s) => sanitizeShort(s)).join(',')}`);
      return 3;
    }
  }
  out(`registered: ${done.length}`);
  return 0;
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

module.exports = { run, parseArgs, CliError, batchDigest };
