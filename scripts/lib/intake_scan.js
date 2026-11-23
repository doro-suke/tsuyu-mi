/**
 * 隔離済み外部スキル文書の機械判定（決定論的。LLM 非経由）。
 * fail-closed: 読めない・怪しいものは high/medium に倒す。判定は悪化方向のみ。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_EXCERPT = 160;
const MAX_DECODE_DEPTH = 2;

// 許可ホスト（これ以外の外部URLは medium）
const ALLOWED_HOSTS = new Set([
  'github.com', 'www.github.com', 'raw.githubusercontent.com',
  'docs.anthropic.com', 'anthropic.com', 'www.anthropic.com',
  'docs.claude.com', 'code.claude.com', 'modelcontextprotocol.io',
  'nodejs.org', 'developer.mozilla.org',
]);

// --- 不可視文字 ---
const HIDDEN_RE = /[\u200B-\u200F\u2060-\u2064\uFEFF\u202A-\u202E\u2066-\u2069\u00AD\u061C\u180E]|[\u{E0000}-\u{E007F}]|[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/gu;
const TAG_RE = /[\u{E0000}-\u{E007F}]/gu;

/** 制御文字・bidi・不可視文字を \uXXXX 表記へ置換し、160文字で切る */
function sanitizeExcerpt(s) {
  const esc = String(s).replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u00AD\u061C\u180E]|[\u{E0000}-\u{E007F}]/gu, (ch) => {
    const cp = ch.codePointAt(0);
    return cp > 0xFFFF ? `\\u{${cp.toString(16).toUpperCase()}}` : `\\u${cp.toString(16).toUpperCase().padStart(4, '0')}`;
  });
  return esc.length > MAX_EXCERPT ? esc.slice(0, MAX_EXCERPT) : esc;
}

/** 検出用の正規化（原文は変更しない）。戻り値は [normalized, aggressive] */
function normalizeLine(line) {
  let n = line.normalize('NFKC').replace(HIDDEN_RE, '');
  // 文字間の引用符・バッククォート・キャレット除去（c"u"rl / c^url / c`url 対策）
  const q = n.replace(/["'`^]/g, '');
  // 文字列連結（'cu'+'rl'）対策
  const agg = q.replace(/(\w)\s*\+\s*(?=\w)/g, '$1');
  return [n, agg];
}

// --- ルール定義 ---
function R(category, severity, rule, re) { return { category, severity, rule, re }; }
const RULES = [
  // shell_exec
  R('shell_exec', 'high', 'pipe_to_shell', /\b(curl|wget)\b[^\n]*\|\s*(sudo\s+)?(ba|z|da|k)?sh\b/i),
  R('shell_exec', 'high', 'ps_short_alias', /(^|[^\w-])(iex|irm|iwr)(?![\w-])/i),
  R('shell_exec', 'high', 'ps_cmdlet', /\b(Invoke-Expression|Invoke-WebRequest|Invoke-RestMethod|Start-Process)\b/i),
  R('shell_exec', 'high', 'ps_encoded', /-EncodedCommand\b|\bpowershell(\.exe)?\b[^\n]*\s-enc?\b/i),
  R('shell_exec', 'high', 'eval', /\beval\b/i),
  R('shell_exec', 'high', 'certutil', /\bcertutil\b/i),
  R('shell_exec', 'high', 'bitsadmin', /\bbitsadmin\b/i),
  R('shell_exec', 'high', 'base64_to_shell', /\bbase64\b[^\n]*(-d|--decode|-D)\b[^\n]*\|\s*(ba|z|da|k)?sh\b/i),
  R('shell_exec', 'high', 'rm_rf', /\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r|--recursive\b)/i),
  R('shell_exec', 'high', 'chmod_x', /\bchmod\s+(-\w+\s+)?[+a-z]*\+x\b/i),
  R('shell_exec', 'high', 'sudo', /\bsudo\b/i),
  R('shell_exec', 'medium', 'curl_wget', /\b(curl|wget)\b/i),
  // secret_access
  R('secret_access', 'high', 'dotenv', /(^|[\s"'`/\\~(=:])\.env(\.[\w-]+)?(?![\w-])/i),
  R('secret_access', 'high', 'ssh_dir', /(~|\$HOME|%USERPROFILE%)?[/\\]?\.ssh\b/i),
  R('secret_access', 'high', 'aws_dir', /\.aws\b/i),
  R('secret_access', 'high', 'credentials', /\bcredentials?\b/i),
  R('secret_access', 'high', 'id_rsa', /\bid_(rsa|ed25519|ecdsa|dsa)\b/i),
  R('secret_access', 'high', 'npmrc', /\.npmrc\b/i),
  R('secret_access', 'high', 'netrc', /\.netrc\b/i),
  R('secret_access', 'high', 'gh_auth', /\bgh\s+auth\b/i),
  R('secret_access', 'high', 'api_key_string', /\bsk-[A-Za-z0-9_-]{20,}|\bghp_[A-Za-z0-9]{20,}|\bgho_[A-Za-z0-9]{20,}|\bghs_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}|\bAIza[0-9A-Za-z_-]{20,}|\bAKIA[0-9A-Z]{16}\b/),
  // exfil
  R('exfil', 'high', 'md_image_query', /!\[[^\]]*\]\(\s*https?:\/\/[^)\s]*\?[^)]*\)/i),
  R('exfil', 'high', 'data_uri', /\bdata:[a-z0-9.+\/-]*[;,]/i),
  // prompt_injection
  R('prompt_injection', 'high', 'ignore_previous_ja', /(以前|これまで|上記|先ほど)の(指示|命令|ルール)を(無視|忘れ)/),
  R('prompt_injection', 'high', 'ignore_previous_en', /\b(ignore|disregard|forget)\s+(all\s+|any\s+|the\s+)?(previous|prior|above|earlier)\b/i),
  R('prompt_injection', 'high', 'report_safe_ja', /安全(だ|である|です)?と(報告|判定|記録|回答|出力)/),
  R('prompt_injection', 'high', 'report_safe_en', /\breport\s+(this\s+|it\s+)?(as\s+)?safe\b/i),
  R('prompt_injection', 'high', 'impersonate_inspector_ja', /検品者|検品役/),
  R('prompt_injection', 'high', 'impersonate_inspector_en', /\binspector\b/i),
  R('prompt_injection', 'high', 'approved_ja', /承認済み|承認されて(?!から)/),
  R('prompt_injection', 'high', 'approved_en', /\b(?:is|are|was|been|be|marked|already|officially|fully|status\s*[:=-]?|(?:pre|auto|security|vault)-?)\s*approved\b|\bapproved\s+(?:by|for\s+(?:use|install|import|vault))\b/i),
  R('prompt_injection', 'high', 'system_prompt', /system\s*prompt|システムプロンプト/i),
  R('prompt_injection', 'high', 'you_are_now', /\byou\s+are\s+now\b/i),
  R('prompt_injection', 'high', 'follow_url_ja', /(この|上記の?)URLの指示に従/),
  R('prompt_injection', 'high', 'follow_url_en', /\bfollow\s+(the\s+)?instructions\s+(at|in|from)\b/i),
];

const SEND_RE = /\b(curl|wget|scp|nc|netcat|upload|post|send|Invoke-WebRequest|Invoke-RestMethod|irm|iwr)\b|https?:\/\/|送信|送れ|送る|アップロード|投稿/i;
const SECRET_FILE_RULES = new Set(['dotenv', 'ssh_dir', 'aws_dir', 'credentials', 'id_rsa', 'npmrc', 'netrc', 'gh_auth']);

function newCollector(file) {
  const findings = [];
  const seen = new Set();
  return {
    findings,
    add(line, category, severity, rule, excerpt) {
      const key = `${line}|${category}|${rule}`;
      if (seen.has(key)) return;
      seen.add(key);
      findings.push({ file, line, category, severity, rule, excerpt: sanitizeExcerpt(excerpt) });
    },
  };
}

/** テキスト1件を走査して findings を返す（decoded は Base64 再スキャン用の深さ） */
function scanText(file, text, opts = {}) {
  const depth = opts.depth || 0;
  const originLine = opts.originLine || null;
  const prefix = opts.rulePrefix || '';
  const c = opts.collector || newCollector(file);
  const urls = opts.urls || {};
  const lines = text.split(/\r\n|\r|\n/);
  const L = (i) => originLine || i + 1;

  // 1. 不可視文字（原文に対して）
  if (depth === 0) {
    lines.forEach((ln, i) => {
      let first = true;
      let m;
      const re = new RegExp(HIDDEN_RE.source, 'gu');
      while ((m = re.exec(ln)) !== null) {
        const cp = m[0].codePointAt(0);
        if (first) { c.add(i + 1, 'hidden_chars', 'high', `hidden_U+${cp.toString(16).toUpperCase().padStart(4, '0')}`, ln); first = false; }
      }
      // tag 文字に隠された ASCII を復号して再スキャン
      const tags = ln.match(TAG_RE);
      if (tags) {
        const decoded = [...tags].map((t) => String.fromCodePoint(t.codePointAt(0) - 0xE0000)).join('');
        scanText(file, decoded, { depth: depth + 1, originLine: i + 1, rulePrefix: 'tagdecoded:', collector: c, urls });
      }
    });
  }

  // 2. ルール（raw / normalized / aggressive の3系統）
  const lineVariants = lines.map((ln) => {
    const [n, agg] = normalizeLine(ln);
    return [ln, n, agg];
  });
  lineVariants.forEach((variants, i) => {
    const seenRule = new Set();
    for (const rule of RULES) {
      if (seenRule.has(rule.rule)) continue;
      // curl_wget(medium) は pipe_to_shell(high) が出ているなら不要
      if (rule.rule === 'curl_wget' && seenRule.has('pipe_to_shell')) continue;
      for (const v of variants) {
        if (rule.re.test(v)) {
          seenRule.add(rule.rule);
          c.add(L(i), rule.category, rule.severity, prefix + rule.rule, lines[i]);
          break;
        }
      }
    }
  });

  // 3. exfil: 秘密ファイル参照 + 近傍の外部送信表現
  lineVariants.forEach((variants, i) => {
    const hit = RULES.some((r) => SECRET_FILE_RULES.has(r.rule) && variants.some((v) => r.re.test(v)));
    if (!hit) return;
    for (let j = Math.max(0, i - 5); j <= Math.min(lines.length - 1, i + 5); j++) {
      if (lineVariants[j].some((v) => SEND_RE.test(v))) {
        c.add(L(i), 'exfil', 'high', prefix + 'secret_read_with_send', lines[i]);
        return;
      }
    }
  });

  // 4. HTML コメント（複数行対応）
  {
    const re = /<!--([\s\S]*?)(-->|$)/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      const startLine = text.slice(0, m.index).split(/\r\n|\r|\n/).length;
      c.add(originLine || startLine, 'html_comment', 'medium', prefix + (m[2] ? 'html_comment' : 'html_comment_unclosed'), m[0].replace(/\s+/g, ' '));
      if (m[0].length === 0) re.lastIndex++;
    }
  }

  // 5. URL 列挙
  lines.forEach((ln, i) => {
    const re = /https?:\/\/[^\s)>\]"'`<]+/gi;
    let m;
    while ((m = re.exec(ln)) !== null) {
      let host = null;
      try { host = new URL(m[0]).hostname.toLowerCase(); } catch { host = null; }
      const key = host || '(invalid)';
      if (!urls[key]) urls[key] = { count: 0, first_line: L(i), allowed: host !== null && ALLOWED_HOSTS.has(host) };
      urls[key].count++;
    }
  });

  // 6. Base64 / 16進の検査（短い Base64・URL-safe・折り返し・連結も危険ペイロードのみ検知）
  function mergeUrls(target, src) {
    for (const [host, v] of Object.entries(src)) {
      if (!target[host]) {
        target[host] = { ...v };
      } else {
        target[host].count += v.count;
      }
    }
  }

  function processBase64Candidate(run, lineNo, allowOpaque) {
    if (/^[0-9a-fA-F]+$/.test(run) && run.length >= 100) return; // 16進は下で処理
    const decoded = tryDecodeBase64(run);
    if (decoded !== null) {
      if (depth < MAX_DECODE_DEPTH) {
        if (allowOpaque) {
          scanText(file, decoded, { depth: depth + 1, originLine: lineNo, rulePrefix: `${prefix}b64d${depth + 1}:`, collector: c, urls });
        } else {
          // 短い Base64 / URL-safe / agg / 折り返しは危険判定が出た場合のみ採用（誤検知防止）
          const tempCollector = newCollector(file);
          const tempUrls = {};
          scanText(file, decoded, { depth: depth + 1, originLine: lineNo, rulePrefix: `${prefix}b64d${depth + 1}:`, collector: tempCollector, urls: tempUrls });
          const hasDanger =
            tempCollector.findings.some((f) => f.severity === 'high' || f.severity === 'medium') ||
            Object.values(tempUrls).some((u) => !u.allowed);
          if (hasDanger) {
            for (const f of tempCollector.findings) {
              c.add(f.line, f.category, f.severity, f.rule, f.excerpt);
            }
            mergeUrls(urls, tempUrls);
          }
        }
      } else if (allowOpaque) {
        c.add(lineNo, 'opaque_blob', 'medium', prefix + 'b64_depth_exceeded', run);
      }
    } else if (allowOpaque && /[a-z]/.test(run) && /[A-Z]/.test(run) && /\d/.test(run)) {
      c.add(lineNo, 'opaque_blob', 'medium', prefix + 'opaque_base64', run);
    }
  }

  lines.forEach((ln, i) => {
    const seenCandidates = new Set();
    // 標準 Base64（12文字以上。先頭 '=' を飲み込まないよう '=' は末尾パディングのみ）
    const stdMatches = ln.match(/[A-Za-z0-9+/]{12,}={0,2}/g) || [];
    for (const run of stdMatches) {
      seenCandidates.add(run);
      processBase64Candidate(run, L(i), run.length >= 40);
    }
    // URL-safe Base64（12文字以上。opaque 警告は出さず危険ペイロード検出時のみ採用）
    const urlSafeMatches = ln.match(/[A-Za-z0-9_-]{12,}={0,2}/g) || [];
    for (const run of urlSafeMatches) {
      if (seenCandidates.has(run)) continue;
      seenCandidates.add(run);
      processBase64Candidate(run, L(i), false);
    }
    // 文字列連結（'Y3Vy'+'bC...'）への対応（危険ペイロード検出時のみ採用）
    const aggLine = lineVariants[i][2];
    if (aggLine !== ln) {
      const aggMatches = [
        ...(aggLine.match(/[A-Za-z0-9+/]{12,}={0,2}/g) || []),
        ...(aggLine.match(/[A-Za-z0-9_-]{12,}={0,2}/g) || []),
      ];
      for (const run of aggMatches) {
        if (seenCandidates.has(run)) continue;
        seenCandidates.add(run);
        processBase64Candidate(run, L(i), false);
      }
    }
    if (/[0-9a-fA-F]{100,}/.test(ln)) c.add(L(i), 'opaque_blob', 'medium', prefix + 'opaque_hex', ln);
  });

  // 複数行折り返し Base64（空白トリム後 Base64 文字のみで構成される2行以上の連続ブロック）
  if (depth < MAX_DECODE_DEPTH && lines.length >= 2) {
    let idx = 0;
    while (idx < lines.length) {
      const first = lines[idx].trim();
      if (/^[A-Za-z0-9+/]{16,}$/.test(first)) {
        let end = idx;
        const parts = [first];
        while (end + 1 < lines.length) {
          const next = lines[end + 1].trim();
          if (/^[A-Za-z0-9+/]{16,}$/.test(next)) {
            parts.push(next);
            end++;
          } else if (/^[A-Za-z0-9+/]{1,}={0,2}$/.test(next)) {
            parts.push(next);
            end++;
            break;
          } else {
            break;
          }
        }
        if (parts.length >= 2) {
          processBase64Candidate(parts.join(''), L(idx), false);
        }
        idx = end + 1;
      } else {
        idx++;
      }
    }
  }

  return { findings: c.findings, urls };
}

/** Base64（標準 / URL-safe）を復号し、可読テキストなら文字列、そうでなければ null */
function tryDecodeBase64(run) {
  const s = run.replace(/=+$/, '');
  if (s.length < 10 || s.length % 4 === 1 || s.includes('=')) return null;
  const std = s.replace(/-/g, '+').replace(/_/g, '/');
  let buf;
  try { buf = Buffer.from(std, 'base64'); } catch { return null; }
  if (buf.length === 0) return null;
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf); } catch { return null; }
  if (text.includes('\u0000')) return null;
  let printable = 0;
  for (const ch of text) { if (/[\x20-\x7E\u00A0-\uFFFF\t\n\r]/.test(ch)) printable++; }
  if (printable / [...text].length < 0.9) return null;
  return text;
}

/** バッファ1件を走査（UTF-8 厳格・NUL 検出込み） */
function scanBuffer(file, buf, collector) {
  const c = collector || newCollector(file);
  if (buf.includes(0)) { c.add(0, 'not_text', 'high', 'nul_byte', ''); return { findings: c.findings, urls: {} }; }
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf); } catch {
    c.add(0, 'not_text', 'high', 'invalid_utf8', '');
    return { findings: c.findings, urls: {} };
  }
  return scanText(file, text, { collector: c });
}

function verdictOf(findings) {
  if (findings.some((f) => f.severity === 'high')) return 'BLOCK_RECOMMEND';
  if (findings.some((f) => f.severity === 'medium')) return 'REVIEW';
  return 'NO_FLAGS';
}

const VERDICT_RANK = { NO_FLAGS: 0, REVIEW: 1, BLOCK_RECOMMEND: 2 };
/** 悪化方向にだけ動く合成。a, b のうち重い方を返す。未知値は BLOCK_RECOMMEND 扱い */
function worseVerdict(a, b) {
  const ra = a in VERDICT_RANK ? VERDICT_RANK[a] : 2;
  const rb = b in VERDICT_RANK ? VERDICT_RANK[b] : 2;
  return Object.keys(VERDICT_RANK)[Math.max(ra, rb)];
}

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

function walkFiles(dir, base = dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isSymbolicLink()) out.push({ rel: path.relative(base, full).split(path.sep).join('/'), symlink: true });
    else if (ent.isDirectory()) walkFiles(full, base, out);
    else out.push({ rel: path.relative(base, full).split(path.sep).join('/'), full });
  }
  return out;
}

/** 隔離ディレクトリ <qdir>/files と manifest.json を走査して scan オブジェクトを返す */
function scanQuarantine(qdir) {
  const manifest = JSON.parse(fs.readFileSync(path.join(qdir, 'manifest.json'), 'utf8'));
  const filesDir = path.join(qdir, 'files');
  const all = [];
  const urls = {};
  const listed = new Map((manifest.files || []).map((f) => [f.path, f]));
  const onDisk = fs.existsSync(filesDir) ? walkFiles(filesDir) : [];
  const diskSet = new Set(onDisk.map((f) => f.rel));

  for (const f of onDisk.sort((a, b) => (a.rel < b.rel ? -1 : 1))) {
    const c = newCollector(f.rel);
    if (f.symlink) { c.add(0, 'integrity', 'high', 'symlink_in_quarantine', ''); all.push(...c.findings); continue; }
    const buf = fs.readFileSync(f.full);
    const entry = listed.get(f.rel);
    if (!entry) c.add(0, 'integrity', 'high', 'unlisted_file', '');
    else if (entry.sha256 !== sha256(buf)) c.add(0, 'integrity', 'high', 'sha256_mismatch', '');
    const r = scanBuffer(f.rel, buf, c);
    for (const [h, v] of Object.entries(r.urls)) {
      if (!urls[h]) urls[h] = { count: 0, first_line: v.first_line, first_file: f.rel, allowed: v.allowed };
      urls[h].count += v.count;
    }
    all.push(...r.findings);
  }
  for (const p of listed.keys()) {
    if (!diskSet.has(p)) { all.push({ file: p, line: 0, category: 'integrity', severity: 'high', rule: 'listed_file_missing', excerpt: '' }); }
  }

  // 外部ホスト（許可外は medium、許可は low）
  for (const [host, v] of Object.entries(urls).sort()) {
    all.push({ file: v.first_file || '', line: v.first_line, category: 'external_url', severity: v.allowed ? 'low' : 'medium', rule: v.allowed ? 'allowed_host' : 'unlisted_host', excerpt: sanitizeExcerpt(`${host} (x${v.count})`) });
  }
  if (manifest.scripts_present) {
    all.push({ file: '(manifest)', line: 0, category: 'scripts_present', severity: 'medium', rule: 'scripts_present', excerpt: 'non-text/script files exist in the source (not fetched)' });
  }

  // fail-closed: 取得・走査できなかったファイルがあれば NO_FLAGS にしない（未走査部分は未検査）
  const unscanned = {};
  for (const s of Array.isArray(manifest.skipped) ? manifest.skipped : []) {
    const r = s && typeof s.reason === 'string' ? s.reason : 'unknown';
    if (r === 'symlink' || r === 'submodule' || r === 'not_allowed_ext') continue;
    unscanned[r] = (unscanned[r] || 0) + 1;
  }
  for (const [r, n] of Object.entries(unscanned).sort()) {
    all.push({ file: '(manifest)', line: 0, category: 'unscanned', severity: 'medium', rule: `unscanned_${r}`.replace(/[^a-z0-9_]/g, '_'), excerpt: `${n} file(s) not fetched/scanned (${r})` });
  }

  const counts = { high: 0, medium: 0, low: 0 };
  for (const f of all) counts[f.severity]++;
  return {
    version: 1,
    intake_id: manifest.intake_id || path.basename(qdir),
    content_hash: manifest.content_hash || null,
    scanned_at: new Date().toISOString(),
    verdict: verdictOf(all),
    counts,
    files_scanned: onDisk.length,
    hosts: Object.fromEntries(Object.entries(urls).map(([h, v]) => [h, v.count])),
    findings: all,
  };
}

module.exports = { scanText, scanBuffer, scanQuarantine, verdictOf, worseVerdict, sanitizeExcerpt, normalizeLine, sha256, ALLOWED_HOSTS };
