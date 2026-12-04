/**
 * ローカルメディア（画像・画面録画）取り込み・構造化知見化パイプライン
 *
 * 外部依存ゼロ（Node.js 標準 + 既存 dotenv / sync.js / structured_md.js / tag_taxonomy.js）。
 * 画像（inlineData）および画面録画（Gemini Files API）を解析し、
 * PII・非技術コンテンツを自動隔離した上で bookmarks.json / notebooklm_sources へ統合する。
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync, execSync } = require('child_process');

require('dotenv').config({ path: path.resolve(__dirname, '..', '.env'), quiet: true });

const { normalizeTags } = require('./tag_taxonomy');
const {
  assembleStructuredMarkdown,
  buildSummaryFromStructured,
  normalizeDomain,
  inferSourceFromUrl,
} = require('./structured_md');
const {
  sleep,
  redact,
  quoteCurlConfig,
  writeBookmarksAtomic,
  sanitizeFileName,
} = require('./sync');

const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const NOTEBOOK_DIR = path.join(DATA_DIR, 'notebooklm_sources');
const BOOKMARKS_JSON = path.join(DATA_DIR, 'bookmarks.json');
const MEDIA_PROMPT_FILE = path.join(ROOT_DIR, 'prompts', 'summarize_media_prompt.txt');
const GENERATE_DASHBOARD_SCRIPT = path.join(__dirname, 'generate_dashboard.js');

const DEFAULT_API_BASE = 'https://generativelanguage.googleapis.com';
const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm']);
const DEFAULT_EXCLUDE_PATTERNS = [
  /^(?:original_.*)?PXL_/i,
  /^(?:MVIMG_|DSC_?\d+|DCIM)/i,
];

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 200;
const INLINE_IMAGE_MAX_BYTES = 15 * 1024 * 1024;
const MAX_RETRIES = 3;
const FILES_POLL_INTERVAL_MS = 4000;
const FILES_POLL_MAX_ATTEMPTS = 45;

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    content_category: {
      type: 'STRING',
      enum: ['tech_knowledge', 'personal_photo', 'private_chat', 'spam_or_ad', 'unreadable'],
    },
    contains_pii: { type: 'BOOLEAN' },
    pii_notes: { type: 'STRING' },
    title: { type: 'STRING' },
    extracted_url: { type: 'STRING' },
    score: { type: 'INTEGER' },
    tags_suggested: { type: 'ARRAY', items: { type: 'STRING' } },
    source: { type: 'STRING' },
    date: { type: 'STRING' },
    domain: {
      type: 'STRING',
      enum: ['youtube-script', 'video-pipeline', 'game-design', 'godot-impl', 'marketing', 'other'],
    },
    tags: { type: 'ARRAY', items: { type: 'STRING' } },
    core_rule: { type: 'STRING' },
    anti_pattern: { type: 'STRING' },
    problem: { type: 'STRING' },
    actionable_rules: { type: 'STRING' },
    anti_patterns: { type: 'STRING' },
    snippets: { type: 'STRING' },
  },
  required: [
    'content_category', 'contains_pii', 'pii_notes', 'title', 'extracted_url',
    'score', 'tags_suggested', 'source', 'date', 'domain', 'tags',
    'core_rule', 'anti_pattern', 'problem', 'actionable_rules', 'anti_patterns', 'snippets',
  ],
};

function parseCliArgs(argv) {
  const flags = {};
  const positionals = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const eqIdx = arg.indexOf('=');
      if (eqIdx !== -1) {
        flags[arg.slice(2, eqIdx)] = arg.slice(eqIdx + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('--')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positionals.push(arg);
    }
  }
  return { flags, positionals };
}

function parsePositiveInt(val, fallback, min, max, label) {
  if (val === undefined || val === true) return fallback;
  const s = String(val).trim();
  if (!/^\d+$/.test(s)) {
    throw new Error(`${label} は ${min}〜${max} の整数で指定してください (指定値: ${val})`);
  }
  const n = parseInt(s, 10);
  if (n < min || n > max) {
    throw new Error(`${label} は ${min}〜${max} の整数で指定してください (指定値: ${val})`);
  }
  return n;
}

function validateApiBase(rawBase) {
  const base = String(rawBase || DEFAULT_API_BASE).trim().replace(/\/+$/, '');
  let parsed;
  try {
    parsed = new URL(base);
  } catch {
    throw new Error(`不正な --api-base URL です: ${rawBase}`);
  }
  const isOfficial = parsed.protocol === 'https:' && parsed.hostname === 'generativelanguage.googleapis.com';
  const isLocalTest = (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
    (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');
  if (!isOfficial && !isLocalTest) {
    throw new Error(`--api-base は公式 Gemini API または localhost のみ許可されます: ${base}`);
  }
  return base;
}

/**
 * ファイル先頭バイトから MIME タイプを安全に判定する
 */
function detectMediaType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const isImageExt = IMAGE_EXTS.has(ext);
  const isVideoExt = VIDEO_EXTS.has(ext);
  if (!isImageExt && !isVideoExt) {
    return null;
  }

  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.alloc(16);
  let bytesRead = 0;
  try {
    bytesRead = fs.readSync(fd, buf, 0, 16, 0);
  } finally {
    fs.closeSync(fd);
  }

  if (bytesRead >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { kind: 'image', mimeType: 'image/jpeg' };
  }
  if (bytesRead >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
      buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) {
    return { kind: 'image', mimeType: 'image/png' };
  }
  if (bytesRead >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    return { kind: 'image', mimeType: 'image/webp' };
  }
  if (bytesRead >= 8 && buf.toString('ascii', 4, 8) === 'ftyp') {
    const fallbackMime = ext === '.mov' ? 'video/quicktime' : 'video/mp4';
    return { kind: 'video', mimeType: fallbackMime };
  }
  if (bytesRead >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return { kind: 'video', mimeType: 'video/webm' };
  }

  const extMimeMap = {
    '.jpg': { kind: 'image', mimeType: 'image/jpeg' },
    '.jpeg': { kind: 'image', mimeType: 'image/jpeg' },
    '.png': { kind: 'image', mimeType: 'image/png' },
    '.webp': { kind: 'image', mimeType: 'image/webp' },
    '.mp4': { kind: 'video', mimeType: 'video/mp4' },
    '.mov': { kind: 'video', mimeType: 'video/quicktime' },
    '.webm': { kind: 'video', mimeType: 'video/webm' },
  };
  return extMimeMap[ext] || null;
}

/**
 * 大容量動画も低メモリで扱うため 64KB チャンクで SHA-256 を計算する
 */
function computeFileSha256(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.allocUnsafe(64 * 1024);
  try {
    let bytesRead;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function formatYyyymmddLocal(ms) {
  const d = new Date(ms || Date.now());
  const jst = new Date(d.getTime() + 9 * 60 * 60 * 1000);
  const y = jst.getUTCFullYear();
  const m = String(jst.getUTCMonth() + 1).padStart(2, '0');
  const day = String(jst.getUTCDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

function allocateUniqueLocalId(sha256Hex, mtimeMs, existingIdsSet) {
  const yyyymmdd = formatYyyymmddLocal(mtimeMs);
  const base = `loc_${yyyymmdd}_${sha256Hex.slice(0, 10)}`;
  if (!existingIdsSet.has(base)) {
    existingIdsSet.add(base);
    return base;
  }
  let suffix = 2;
  while (existingIdsSet.has(`${base}_${suffix}`)) {
    suffix++;
  }
  const uniqueId = `${base}_${suffix}`;
  existingIdsSet.add(uniqueId);
  return uniqueId;
}

/**
 * 抽出 URL を正規化（x.com 統一・追跡クエリ削除）。不正/非HTTP URL は "" を返す。
 */
function normalizeExtractedUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || /\.\.\.|…/.test(trimmed)) return '';
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return '';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return '';
  }
  parsed.protocol = 'https:';
  const host = parsed.hostname.toLowerCase();
  if (host === 'twitter.com' || host === 'www.twitter.com' || host === 'mobile.twitter.com' || host === 'www.x.com') {
    parsed.hostname = 'x.com';
  }
  if (parsed.hostname === 'x.com' && /\/status\//i.test(parsed.pathname) && !/\/status\/\d+/i.test(parsed.pathname)) {
    return '';
  }
  const trackingKeys = ['s', 't', 'ref_src', 'ref_url'];
  for (const k of [...parsed.searchParams.keys()]) {
    if (trackingKeys.includes(k) || k.startsWith('utm_')) {
      parsed.searchParams.delete(k);
    }
  }
  let out = parsed.toString();
  if (parsed.pathname !== '/' && out.endsWith('/')) {
    out = out.slice(0, -1);
  }
  return out;
}

/**
 * 公開ストア書込前の決定的セキュリティ・PII 検出（ローカルパス・APIキー・私的アドレス）
 */
function detectSensitiveLeaks(analysis) {
  const fieldsToScan = [
    analysis.title,
    analysis.extracted_url,
    analysis.core_rule,
    analysis.anti_pattern,
    analysis.problem,
    analysis.actionable_rules,
    analysis.anti_patterns,
    analysis.snippets,
  ].map(v => String(v || '')).join('\n');

  const findings = [];
  if (/AIza[0-9A-Za-z_-]{20,}/.test(fieldsToScan)) findings.push('google_api_key_like');
  if (/\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{16,}\b/.test(fieldsToScan)) findings.push('openai_like_secret');
  if (/\b(?:ghp|gho|ghu|ghs)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/.test(fieldsToScan)) findings.push('github_token_like');
  if (/[A-Za-z]:\\Users\\[^\\\s]+|\/Users\/[^/\s]+|\/home\/[^/\s]+/i.test(fieldsToScan)) findings.push('local_user_path');
  if (/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/.test(fieldsToScan)) {
    const matches = fieldsToScan.match(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g) || [];
    const nonPlaceholder = matches.filter(m => !/example\.com$|noreply\.github\.com$/i.test(m));
    if (nonPlaceholder.length > 0) findings.push('email_address');
  }
  return findings;
}

/**
 * フォルダ内のメディアを走査し、除外・サイズ・SHA-256 重複判定を行う
 */
function scanMediaCandidates(dirPath, existingBookmarks, options = {}) {
  if (!fs.existsSync(dirPath)) {
    throw new Error(`対象フォルダが見つかりません: ${dirPath}`);
  }
  const stat = fs.statSync(dirPath);
  if (!stat.isDirectory()) {
    throw new Error(`指定パスはディレクトリではありません: ${dirPath}`);
  }

  const maxImageBytes = (options.maxImageMb || 20) * 1024 * 1024;
  const maxVideoBytes = (options.maxVideoMb || 200) * 1024 * 1024;
  const useDefaultExclude = options.useDefaultExclude !== false;
  const customExcludeRe = options.excludeRegex ? new RegExp(options.excludeRegex, 'i') : null;
  const customIncludeRe = options.includeRegex ? new RegExp(options.includeRegex, 'i') : null;

  const existingShaSet = new Set(
    (existingBookmarks.articles || [])
      .map(a => a.media_sha256)
      .filter(Boolean)
  );

  const entries = fs.readdirSync(dirPath, { withFileTypes: true })
    .filter(d => d.isFile())
    .sort((a, b) => a.name.localeCompare(b.name));

  const targets = [];
  const skipped = [];

  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    const fstat = fs.statSync(fullPath);

    if (customIncludeRe && !customIncludeRe.test(entry.name)) {
      skipped.push({ name: entry.name, reason: 'not_matched_include_regex', sizeBytes: fstat.size });
      continue;
    }
    if (useDefaultExclude && DEFAULT_EXCLUDE_PATTERNS.some(re => re.test(entry.name))) {
      skipped.push({ name: entry.name, reason: 'excluded_default_pattern', sizeBytes: fstat.size });
      continue;
    }
    if (customExcludeRe && customExcludeRe.test(entry.name)) {
      skipped.push({ name: entry.name, reason: 'excluded_custom_regex', sizeBytes: fstat.size });
      continue;
    }

    const mediaInfo = detectMediaType(fullPath);
    if (!mediaInfo) {
      skipped.push({ name: entry.name, reason: 'unsupported_extension', sizeBytes: fstat.size });
      continue;
    }

    const limitBytes = mediaInfo.kind === 'image' ? maxImageBytes : maxVideoBytes;
    if (fstat.size === 0) {
      skipped.push({ name: entry.name, reason: 'empty_file', sizeBytes: fstat.size });
      continue;
    }
    if (fstat.size > limitBytes) {
      skipped.push({
        name: entry.name,
        reason: `exceeds_${mediaInfo.kind}_size_limit`,
        sizeBytes: fstat.size,
      });
      continue;
    }

    const sha256 = computeFileSha256(fullPath);
    if (existingShaSet.has(sha256)) {
      skipped.push({ name: entry.name, reason: 'duplicate_sha256', sizeBytes: fstat.size, sha256 });
      continue;
    }

    targets.push({
      name: entry.name,
      fullPath,
      kind: mediaInfo.kind,
      mimeType: mediaInfo.mimeType,
      sizeBytes: fstat.size,
      mtimeMs: fstat.mtimeMs,
      sha256,
    });
  }

  return { targets, skipped };
}

/**
 * 日本語パス回避のため ASCII 一時ディレクトリ（os.tmpdir()）上で curl -K - を実行する
 */
function runCurlInTempDir({ url, method = 'GET', headers = {}, bodyFilePath = null, captureHeaders = false, timeoutSec = 90, speedLimit = false, apiKeyForRedact = '' }) {
  let target;
  try {
    target = new URL(String(url));
  } catch {
    return { ok: false, httpOk: false, status: 0, body: '', headersRaw: '', error: 'Invalid URL' };
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    return { ok: false, httpOk: false, status: 0, body: '', headersRaw: '', error: `Unsupported scheme: ${target.protocol}` };
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vesper_media_'));
  const MARK = '__VESPER_HTTP__';

  try {
    const args = [
      '-s', '-L',
      '--proto', '=http,https', '--proto-redir', '=http,https',
      '--connect-timeout', '15',
      '--max-time', String(timeoutSec),
      '-w', `${MARK}%{http_code}`,
    ];
    if (speedLimit) {
      args.push('--speed-limit', '10240', '--speed-time', '30');
    }
    if (captureHeaders) {
      args.push('-D', 'resp_headers.txt');
    }
    args.push('-K', '-');

    const configLines = [`url = ${quoteCurlConfig(target.href)}`];
    if (method && method !== 'GET') {
      configLines.push(`request = ${quoteCurlConfig(method)}`);
    }
    for (const [k, v] of Object.entries(headers)) {
      configLines.push(`header = ${quoteCurlConfig(`${k}: ${v}`)}`);
    }
    if (bodyFilePath) {
      const ext = path.extname(bodyFilePath) || '.bin';
      const localRelName = `upload_input${ext}`;
      fs.copyFileSync(bodyFilePath, path.join(tmpDir, localRelName));
      configLines.push(`data-binary = ${quoteCurlConfig('@' + localRelName)}`);
    }

    const raw = execFileSync('curl', args, {
      cwd: tmpDir,
      input: configLines.join('\n') + '\n',
      encoding: 'utf8',
      maxBuffer: 20 * 1024 * 1024,
    });

    const idx = raw.lastIndexOf(MARK);
    const body = idx >= 0 ? raw.slice(0, idx) : raw;
    const status = idx >= 0 ? parseInt(raw.slice(idx + MARK.length), 10) : 0;
    const headersRaw = (captureHeaders && fs.existsSync(path.join(tmpDir, 'resp_headers.txt')))
      ? fs.readFileSync(path.join(tmpDir, 'resp_headers.txt'), 'utf8')
      : '';

    return {
      ok: true,
      status,
      httpOk: status >= 200 && status < 300,
      body,
      headersRaw,
    };
  } catch (err) {
    let msg = redact(`${err.message || ''} ${err.stderr || ''}`.trim());
    if (apiKeyForRedact) msg = msg.split(apiKeyForRedact).join('***REDACTED***');
    return { ok: false, httpOk: false, status: 0, body: '', headersRaw: '', error: msg };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function extractHeaderValue(headersRaw, headerName) {
  const targetLower = headerName.toLowerCase();
  const lines = String(headersRaw || '').split(/\r?\n/);
  let found = '';
  for (const line of lines) {
    const idx = line.indexOf(':');
    if (idx > 0 && line.slice(0, idx).trim().toLowerCase() === targetLower) {
      found = line.slice(idx + 1).trim();
    }
  }
  return found;
}

function buildMediaPrompt(template, { mediaType, date }) {
  return String(template || '')
    .replace('{{media_type}}', () => String(mediaType || '画像'))
    .replace('{{date}}', () => String(date || new Date().toISOString().slice(0, 7)));
}

function parseJsonResponseText(text) {
  try {
    return JSON.parse(text);
  } catch (err) {
    const match = String(text || '').match(/\{[\s\S]*\}/);
    if (match) {
      return JSON.parse(match[0]);
    }
    throw err;
  }
}

async function callGenerateContentWithPayload({ apiBase, apiKey, model, payloadObj, timeoutSec = 120 }) {
  const tmpJsonDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vesper_json_'));
  const payloadFile = path.join(tmpJsonDir, 'payload.json');
  try {
    fs.writeFileSync(payloadFile, JSON.stringify(payloadObj), 'utf8');
    const url = `${apiBase}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    return runCurlInTempDir({
      url,
      method: 'POST',
      headers: {
        'x-goog-api-key': apiKey,
        'Content-Type': 'application/json',
      },
      bodyFilePath: payloadFile,
      timeoutSec,
      apiKeyForRedact: apiKey,
    });
  } finally {
    fs.rmSync(tmpJsonDir, { recursive: true, force: true });
  }
}

async function uploadMediaViaFilesApi({ apiBase, apiKey, filePath, mimeType, sizeBytes }) {
  const apiBaseOrigin = new URL(apiBase).origin;
  const startMetaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vesper_fstart_'));
  const startMetaFile = path.join(startMetaDir, 'start.json');
  let startRes;
  try {
    fs.writeFileSync(startMetaFile, JSON.stringify({ file: { display_name: 'vesper_media' } }), 'utf8');
    startRes = runCurlInTempDir({
      url: `${apiBase}/upload/v1beta/files`,
      method: 'POST',
      headers: {
        'x-goog-api-key': apiKey,
        'X-Goog-Upload-Protocol': 'resumable',
        'X-Goog-Upload-Command': 'start',
        'X-Goog-Upload-Header-Content-Length': String(sizeBytes),
        'X-Goog-Upload-Header-Content-Type': mimeType,
        'Content-Type': 'application/json',
      },
      bodyFilePath: startMetaFile,
      captureHeaders: true,
      timeoutSec: 30,
      apiKeyForRedact: apiKey,
    });
  } finally {
    fs.rmSync(startMetaDir, { recursive: true, force: true });
  }

  if (!startRes.ok || !startRes.httpOk) {
    throw new Error(`Files API start 失敗 (HTTP ${startRes.status}): ${startRes.error || startRes.body.slice(0, 200)}`);
  }

  const uploadUrl = extractHeaderValue(startRes.headersRaw, 'x-goog-upload-url');
  if (!uploadUrl) {
    throw new Error('Files API レスポンスに x-goog-upload-url が含まれていません');
  }
  const parsedUpload = new URL(uploadUrl);
  if (parsedUpload.origin !== apiBaseOrigin) {
    throw new Error(`アップロード先オリジンが想定外です: ${parsedUpload.origin}`);
  }

  const uploadRes = runCurlInTempDir({
    url: uploadUrl,
    method: 'POST',
    headers: {
      'Content-Length': String(sizeBytes),
      'X-Goog-Upload-Offset': '0',
      'X-Goog-Upload-Command': 'upload, finalize',
    },
    bodyFilePath: filePath,
    timeoutSec: 300,
    speedLimit: true,
    apiKeyForRedact: apiKey,
  });

  if (!uploadRes.ok || !uploadRes.httpOk) {
    throw new Error(`Files API upload 失敗 (HTTP ${uploadRes.status}): ${uploadRes.error || uploadRes.body.slice(0, 200)}`);
  }

  const metaJson = parseJsonResponseText(uploadRes.body);
  const fileObj = metaJson.file || metaJson;
  const fileName = String(fileObj.name || '');
  const fileUri = String(fileObj.uri || '');

  if (!/^files\/[A-Za-z0-9_-]+$/.test(fileName) || !fileUri) {
    throw new Error(`Files API の応答 file メタデータが不正です: ${fileName}`);
  }

  const pollIntervalMs = Number(process.env.VESPER_FILES_POLL_MS || FILES_POLL_INTERVAL_MS);
  let state = String(fileObj.state || 'PROCESSING').toUpperCase();

  for (let attempt = 0; attempt < FILES_POLL_MAX_ATTEMPTS && state !== 'ACTIVE'; attempt++) {
    if (state === 'FAILED') {
      throw new Error(`Gemini 側のメディア処理が FAILED になりました (${fileName})`);
    }
    await sleep(pollIntervalMs);
    const pollRes = runCurlInTempDir({
      url: `${apiBase}/v1beta/${fileName}`,
      method: 'GET',
      headers: { 'x-goog-api-key': apiKey },
      timeoutSec: 30,
      apiKeyForRedact: apiKey,
    });
    if (pollRes.ok && pollRes.httpOk) {
      const polled = parseJsonResponseText(pollRes.body);
      const polledFile = polled.file || polled;
      state = String(polledFile.state || state).toUpperCase();
    }
  }

  if (state !== 'ACTIVE') {
    throw new Error(`Files API の処理待機がタイムアウトしました (${fileName}, state=${state})`);
  }

  return { fileName, fileUri };
}

function deleteRemoteFileQuietly({ apiBase, apiKey, fileName }) {
  if (!fileName || !/^files\/[A-Za-z0-9_-]+$/.test(fileName)) return;
  try {
    runCurlInTempDir({
      url: `${apiBase}/v1beta/${fileName}`,
      method: 'DELETE',
      headers: { 'x-goog-api-key': apiKey },
      timeoutSec: 30,
      apiKeyForRedact: apiKey,
    });
  } catch {
    // 削除失敗は本体処理を止めない
  }
}

async function analyzeMediaWithGemini({ apiBase, apiKey, target, promptText, models }) {
  let uploaded = null;
  const useFilesApi = target.kind === 'video' || target.sizeBytes > INLINE_IMAGE_MAX_BYTES;

  try {
    let mediaPart;
    if (useFilesApi) {
      uploaded = await uploadMediaViaFilesApi({
        apiBase,
        apiKey,
        filePath: target.fullPath,
        mimeType: target.mimeType,
        sizeBytes: target.sizeBytes,
      });
      mediaPart = {
        fileData: {
          mimeType: target.mimeType,
          fileUri: uploaded.fileUri,
        },
      };
    } else {
      const base64Data = fs.readFileSync(target.fullPath).toString('base64');
      mediaPart = {
        inlineData: {
          mimeType: target.mimeType,
          data: base64Data,
        },
      };
    }

    const payloadObj = {
      contents: [{
        parts: [
          { text: promptText },
          mediaPart,
        ],
      }],
      generationConfig: {
        response_mime_type: 'application/json',
        response_schema: RESPONSE_SCHEMA,
      },
    };

    const timeoutSec = target.kind === 'video' ? 180 : 90;

    for (let retryCount = 0; retryCount <= MAX_RETRIES; retryCount++) {
      const model = models[retryCount % models.length];
      const res = await callGenerateContentWithPayload({ apiBase, apiKey, model, payloadObj, timeoutSec });

      if (!res.ok) {
        if (retryCount < MAX_RETRIES) {
          console.log(`  [Network Error] curl失敗 (${model}): ${res.error || 'unknown'}。リトライします (${retryCount + 1}/${MAX_RETRIES})...`);
          await sleep(5000);
          continue;
        }
        throw new Error(`Gemini API 接続エラー (${res.error || 'curl failed'})`);
      }

      let responseJson;
      try {
        responseJson = JSON.parse(res.body);
      } catch (e) {
        if (retryCount < MAX_RETRIES) {
          console.log(`  [Response JSON Error] ${model} の応答解析に失敗。リトライします (${retryCount + 1}/${MAX_RETRIES})...`);
          await sleep(3000);
          continue;
        }
        throw e;
      }

      if (responseJson.error) {
        const errorCode = responseJson.error.code;
        const errorMessage = responseJson.error.message || 'Unknown error';
        if ((errorCode === 429 || errorCode === 503 || errorCode === 500 || errorCode === 404) && retryCount < MAX_RETRIES) {
          const waitTime = (errorCode === 503 || errorCode === 404) ? 5000 : (retryCount + 1) * 15000;
          console.log(`  [${errorCode} Error] ${model} で一時エラー (${errorMessage})。${waitTime / 1000}秒後にリトライ...`);
          await sleep(waitTime);
          continue;
        }
        throw new Error(`Gemini API エラー (${model}): ${errorMessage} (Code: ${errorCode})`);
      }

      const candidateText = responseJson.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!candidateText) {
        if (retryCount < MAX_RETRIES) {
          console.log(`  [Candidate Empty] 応答候補が空でした。リトライします (${retryCount + 1}/${MAX_RETRIES})...`);
          await sleep(5000);
          continue;
        }
        throw new Error('Gemini API からの応答が不正です（候補がありません）。');
      }

      try {
        return parseJsonResponseText(candidateText);
      } catch (parseErr) {
        if (retryCount < MAX_RETRIES) {
          console.log(`  [JSON Parse Error] ${model} の JSON 解析に失敗。リトライします (${retryCount + 1}/${MAX_RETRIES})...`);
          await sleep(3000);
          continue;
        }
        throw parseErr;
      }
    }
  } finally {
    if (uploaded?.fileName) {
      deleteRemoteFileQuietly({ apiBase, apiKey, fileName: uploaded.fileName });
    }
  }
}

function saveQuarantinedSkippedRecord(records) {
  if (!records || records.length === 0) return null;
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const outPath = path.join(BACKUP_DIR, `local_media_skipped_${ts}.json`);
  fs.writeFileSync(outPath, JSON.stringify({ created_at: new Date().toISOString(), items: records }, null, 2), 'utf8');
  return outPath;
}

function printUsage() {
  console.log(`Vesper ローカルメディア取り込み CLI
Usage:
  node scripts/ingest_local_media.js --dir <フォルダパス> [オプション]

Options:
  --dir <path>                 取り込み対象フォルダ（必須）
  --dry-run                    API 呼び出しや書き込みを行わず対象/除外一覧を表示
  --limit <N>                  今回の処理上限 (1〜${MAX_LIMIT}, 既定: ${DEFAULT_LIMIT})
  --max-image-mb <N>           画像ファイル上限 MB (既定: 20)
  --max-video-mb <N>           動画ファイル上限 MB (既定: 200)
  --exclude-regex <pattern>    追加のファイル名除外正規表現
  --include-regex <pattern>    対象を絞るファイル名正規表現
  --no-default-exclude         PXL_ 等の既定除外フィルタを無効化
  --on-url-conflict <mode>     既存URL一致時の挙動: skip(既定) | update
  --model <name>               優先Geminiモデル (既定: gemini-flash-latest)
  --no-dashboard               取り込み後のダッシュボード再生成をスキップ`);
}

async function main() {
  const { flags } = parseCliArgs(process.argv.slice(2));
  if (flags.help || !flags.dir) {
    printUsage();
    process.exit(flags.help ? 0 : 1);
  }

  const targetDir = path.resolve(String(flags.dir));
  const isDryRun = Boolean(flags['dry-run']);
  const limit = parsePositiveInt(flags.limit, DEFAULT_LIMIT, 1, MAX_LIMIT, '--limit');
  const maxImageMb = parsePositiveInt(flags['max-image-mb'], 20, 1, 500, '--max-image-mb');
  const maxVideoMb = parsePositiveInt(flags['max-video-mb'], 200, 1, 2000, '--max-video-mb');
  const onUrlConflict = String(flags['on-url-conflict'] || 'skip').toLowerCase();
  if (onUrlConflict !== 'skip' && onUrlConflict !== 'update') {
    throw new Error(`--on-url-conflict は skip または update を指定してください: ${onUrlConflict}`);
  }
  const primaryModel = String(flags.model || 'gemini-flash-latest').trim();
  const fallbackModel = primaryModel === 'gemini-flash-lite-latest' ? 'gemini-flash-latest' : 'gemini-flash-lite-latest';
  const models = [primaryModel, fallbackModel];
  const apiBase = validateApiBase(flags['api-base']);
  const runDashboard = !flags['no-dashboard'];

  const apiKey = process.env.GEMINI_API_KEY;
  if (!isDryRun && !apiKey) {
    throw new Error('GEMINI_API_KEY が環境変数または .env に設定されていません。');
  }

  let bookmarks = { updated_at: new Date().toISOString(), articles: [] };
  if (fs.existsSync(BOOKMARKS_JSON)) {
    bookmarks = JSON.parse(fs.readFileSync(BOOKMARKS_JSON, 'utf8'));
    if (!Array.isArray(bookmarks.articles)) bookmarks.articles = [];
  }

  const { targets, skipped } = scanMediaCandidates(targetDir, bookmarks, {
    maxImageMb,
    maxVideoMb,
    useDefaultExclude: !flags['no-default-exclude'],
    excludeRegex: flags['exclude-regex'],
    includeRegex: flags['include-regex'],
  });

  console.log('=== Vesper ローカルメディア取り込み ===');
  console.log(`対象フォルダ: ${targetDir}`);
  console.log(`取り込み候補: ${targets.length} 件 / 除外・スキップ: ${skipped.length} 件`);

  if (skipped.length > 0) {
    console.log('\n[除外・スキップ一覧]');
    for (const s of skipped) {
      const mb = (s.sizeBytes / (1024 * 1024)).toFixed(2);
      console.log(`  - ${s.name} (${mb} MB): ${s.reason}`);
    }
  }

  const batchTargets = targets.slice(0, limit);
  if (batchTargets.length > 0) {
    console.log(`\n[処理対象 (上限 ${limit} 件中 ${batchTargets.length} 件)]`);
    batchTargets.forEach((t, i) => {
      const mb = (t.sizeBytes / (1024 * 1024)).toFixed(2);
      console.log(`  ${i + 1}. [${t.kind}] ${t.name} (${t.mimeType}, ${mb} MB)`);
    });
  }

  if (isDryRun) {
    console.log('\n[DRY-RUN] 解析・書き込みは行わずに終了しました。');
    return;
  }

  if (batchTargets.length === 0) {
    console.log('\n[Info] 新規に取り込むメディアはありません。');
    return;
  }

  if (!fs.existsSync(MEDIA_PROMPT_FILE)) {
    throw new Error(`メディアプロンプトが見つかりません: ${MEDIA_PROMPT_FILE}`);
  }
  const promptTemplate = fs.readFileSync(MEDIA_PROMPT_FILE, 'utf8');
  const existingIdsSet = new Set(bookmarks.articles.map(a => String(a.id)));
  const existingByUrl = new Map(
    bookmarks.articles
      .map(a => [normalizeExtractedUrl(a.url), a])
      .filter(([u]) => Boolean(u))
  );

  let addedCount = 0;
  let updatedCount = 0;
  let errorCount = 0;
  const quarantinedRecords = [];

  for (let idx = 0; idx < batchTargets.length; idx++) {
    const target = batchTargets[idx];
    console.log(`\n[Analyzing ${idx + 1}/${batchTargets.length}] ${target.name} (${target.kind})`);

    try {
      const fallbackDate = new Date(target.mtimeMs || Date.now()).toISOString().slice(0, 7);
      const promptText = buildMediaPrompt(promptTemplate, {
        mediaType: target.kind === 'video' ? '画面録画動画 (.mp4)' : 'スクリーンショット/図解画像',
        date: fallbackDate,
      });

      const analysis = await analyzeMediaWithGemini({
        apiBase,
        apiKey,
        target,
        promptText,
        models,
      });

      const leakFindings = detectSensitiveLeaks(analysis);
      if (analysis.content_category !== 'tech_knowledge' || analysis.contains_pii === true || leakFindings.length > 0) {
        const reason = [
          analysis.content_category !== 'tech_knowledge' ? `category=${analysis.content_category}` : null,
          analysis.contains_pii ? `contains_pii(${analysis.pii_notes || 'flagged'})` : null,
          leakFindings.length > 0 ? `static_leak_check=${leakFindings.join(',')}` : null,
        ].filter(Boolean).join('; ');

        console.log(`  [隔離スキップ] 公開安全チェックにより登録をスキップしました: ${reason}`);
        quarantinedRecords.push({
          file_name: target.name,
          media_sha256: target.sha256,
          reason,
          title: String(analysis.title || ''),
        });
        continue;
      }

      const normalizedUrl = normalizeExtractedUrl(analysis.extracted_url);
      const existingUrlArticle = normalizedUrl ? existingByUrl.get(normalizedUrl) : null;

      if (existingUrlArticle && onUrlConflict === 'skip') {
        console.log(`  [重複スキップ] 抽出URLが既存記事と一致しました (${existingUrlArticle.id}): ${normalizedUrl}`);
        quarantinedRecords.push({
          file_name: target.name,
          media_sha256: target.sha256,
          reason: `duplicate_url_of_${existingUrlArticle.id}`,
          title: String(analysis.title || ''),
        });
        continue;
      }

      const title = String(analysis.title || '').trim() || `ローカルメディア知見 (${formatYyyymmddLocal(target.mtimeMs)})`;
      const rawScore = Number(analysis.score);
      const score = Number.isFinite(rawScore) ? Math.max(0, Math.min(100, Math.round(rawScore))) : 50;
      const tagsSuggested = Array.isArray(analysis.tags_suggested) ? analysis.tags_suggested : [];
      const specificTags = Array.isArray(analysis.tags) ? analysis.tags : [];

      const id = existingUrlArticle
        ? String(existingUrlArticle.id)
        : allocateUniqueLocalId(target.sha256, target.mtimeMs, existingIdsSet);
      const finalUrl = normalizedUrl || `local://media/${id}`;
      const sanitizedTitle = sanitizeFileName(title, 175);
      const relativeMdPath = existingUrlArticle?.markdown_path
        ? String(existingUrlArticle.markdown_path).replace(/\\/g, '/')
        : `data/notebooklm_sources/${id}_${sanitizedTitle}.md`;
      const mdAbsPath = path.resolve(ROOT_DIR, relativeMdPath);

      const mdContent = assembleStructuredMarkdown(
        { title, url: finalUrl, fallbackDate },
        { ...analysis, score }
      );

      fs.mkdirSync(path.dirname(mdAbsPath), { recursive: true });
      fs.writeFileSync(mdAbsPath, mdContent, 'utf8');

      const structuredSummary = buildSummaryFromStructured(analysis);
      const resolvedSource = normalizedUrl
        ? inferSourceFromUrl(normalizedUrl, analysis.source)
        : (String(analysis.source || '').trim() || 'ローカルメディア');

      const newArticle = {
        id,
        url: finalUrl,
        title,
        excerpt: existingUrlArticle?.excerpt || '',
        summary: structuredSummary || existingUrlArticle?.summary || '',
        score,
        domain: normalizeDomain(analysis.domain),
        source: resolvedSource,
        core_rule: String(analysis.core_rule || '').trim(),
        anti_pattern: String(analysis.anti_pattern || '').trim(),
        specific_tags: specificTags,
        read_now_reason: existingUrlArticle?.read_now_reason || '',
        defer_reason: existingUrlArticle?.defer_reason || '',
        tags: normalizeTags([...tagsSuggested, ...specificTags], 4),
        status: existingUrlArticle ? existingUrlArticle.status : 'unread',
        is_structured: true,
        analyzed_at: new Date().toISOString(),
        markdown_path: relativeMdPath,
        media_kind: target.kind,
        media_sha256: target.sha256,
      };

      if (existingUrlArticle) {
        Object.assign(existingUrlArticle, newArticle);
        updatedCount++;
        console.log(`  [更新成功] ${id} | Score ${score} | Source: ${resolvedSource} | Tags: [${newArticle.tags.join(', ')}]`);
      } else {
        bookmarks.articles.push(newArticle);
        if (normalizedUrl) existingByUrl.set(normalizedUrl, newArticle);
        addedCount++;
        console.log(`  [登録成功] ${id} | Score ${score} | Source: ${resolvedSource} | Tags: [${newArticle.tags.join(', ')}]`);
      }

      bookmarks.updated_at = new Date().toISOString();
      writeBookmarksAtomic(bookmarks);
    } catch (err) {
      errorCount++;
      console.error(`  [失敗] ${target.name}: ${redact(err.message)}`);
    }
  }

  const skipLogPath = saveQuarantinedSkippedRecord(quarantinedRecords);
  if (skipLogPath) {
    console.log(`\n[隔離ログ] スキップ・隔離記録を保存しました: ${skipLogPath}`);
  }

  console.log(`\n=== 取り込み統計 ===`);
  console.log(`新規登録: ${addedCount} 件 / 既存更新: ${updatedCount} 件 / 隔離スキップ: ${quarantinedRecords.length} 件 / エラー: ${errorCount} 件`);

  if ((addedCount > 0 || updatedCount > 0) && runDashboard) {
    console.log('\n[Dashboard] ダッシュボードとカテゴリ別ソースを再生成中...');
    execSync(`node "${GENERATE_DASHBOARD_SCRIPT}"`, { stdio: 'inherit' });
  }
}

if (require.main === module) {
  main().catch(err => {
    console.error(`[エラー] ${redact(err.message)}`);
    process.exit(1);
  });
}

module.exports = {
  DEFAULT_EXCLUDE_PATTERNS,
  RESPONSE_SCHEMA,
  detectMediaType,
  computeFileSha256,
  allocateUniqueLocalId,
  normalizeExtractedUrl,
  detectSensitiveLeaks,
  scanMediaCandidates,
  uploadMediaViaFilesApi,
  analyzeMediaWithGemini,
};
