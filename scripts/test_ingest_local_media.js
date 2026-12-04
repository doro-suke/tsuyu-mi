/**
 * scripts/ingest_local_media.js および関連下流改修のオフライン自動テスト
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ingest = require('./ingest_local_media');
const dash = require('./generate_dashboard');
const structured = require('./structured_md');
const safePrune = require('./safe_prune');

let passed = 0;
let failed = 0;

function check(name, cond, detail = '') {
  if (cond) {
    console.log(`  PASS  ${name}`);
    passed++;
  } else {
    console.error(`  FAIL  ${name}${detail ? ` (${detail})` : ''}`);
    failed++;
  }
}

function makeSampleAnalysis(overrides = {}) {
  return {
    content_category: 'tech_knowledge',
    contains_pii: false,
    pii_notes: '',
    title: 'Xポスト伸びる冒頭フック構成パターン',
    extracted_url: 'https://twitter.com/example_dev/status/1234567890?s=20&t=abc',
    score: 84,
    tags_suggested: ['マーケティング・SNS', 'AI駆動開発'],
    source: 'X',
    date: '2026-12',
    domain: 'marketing',
    tags: ['X運用', 'フック設計', 'コピーライティング'],
    core_rule: '最初の1行で具体的な失敗値や逆説を提示してスクロールを止める。',
    anti_pattern: '抽象的な挨拶や前置きから書き始めること。',
    problem: '- X投稿のインプレッション初速が伸びない課題を解決する。',
    actionable_rules: '- **IF** 技術ノウハウを投稿する場合 **THEN** 1行目に数値結果と結論を配置する。',
    anti_patterns: '- 冒頭に背景説明を長々と書くこと。',
    snippets: '```text\n【失敗例】→【改善後】\n```',
    ...overrides,
  };
}

async function startMockGeminiServer(samplePayload) {
  const serverScript = `
    const http = require('http');
    const sample = ${JSON.stringify(samplePayload)};
    const requestLog = [];
    let pollCount = 0;
    let firstImageCall = true;
    let deletedFile = false;

    const server = http.createServer((req, res) => {
      if (req.method === 'GET' && req.url === '/_debug_state') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ requestLog, deletedFile }));
        return;
      }
      const chunks = [];
      req.on('data', c => chunks.push(c));
      req.on('end', () => {
        const rawBody = Buffer.concat(chunks);
        requestLog.push({
          method: req.method,
          url: req.url,
          gkey: req.headers['x-goog-api-key'] || '',
          uploadCmd: req.headers['x-goog-upload-command'] || '',
          bodyLen: rawBody.length,
        });

        if (req.method === 'POST' && req.url === '/upload/v1beta/files') {
          if (!req.headers['content-length'] || rawBody.length === 0) {
            res.writeHead(411, { 'Content-Type': 'text/html' });
            res.end('Error 411 (Length Required)');
            return;
          }
          const port = server.address().port;
          res.writeHead(200, {
            'Content-Type': 'application/json',
            'x-goog-upload-url': 'http://127.0.0.1:' + port + '/upload/session/1',
          });
          res.end('{}');
          return;
        }
        if (req.method === 'POST' && req.url === '/upload/session/1') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            file: {
              name: 'files/mockvid123',
              uri: 'https://generativelanguage.googleapis.com/v1beta/files/mockvid123',
              state: 'PROCESSING',
            },
          }));
          return;
        }
        if (req.method === 'GET' && req.url === '/v1beta/files/mockvid123') {
          pollCount++;
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            name: 'files/mockvid123',
            uri: 'https://generativelanguage.googleapis.com/v1beta/files/mockvid123',
            state: pollCount >= 1 ? 'ACTIVE' : 'PROCESSING',
          }));
          return;
        }
        if (req.method === 'DELETE' && req.url === '/v1beta/files/mockvid123') {
          deletedFile = true;
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end('{}');
          return;
        }
        if (req.method === 'POST' && req.url.includes(':generateContent')) {
          const jsonBody = JSON.parse(rawBody.toString('utf8'));
          const mediaPart = jsonBody.contents[0].parts[1];
          if (mediaPart.inlineData && firstImageCall) {
            firstImageCall = false;
            res.writeHead(503, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: { code: 503, message: 'Temporary overload' } }));
            return;
          }
          const payload = mediaPart.fileData
            ? { ...sample, title: '録画から抽出したX運用知見', extracted_url: '' }
            : sample;
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }],
          }));
          return;
        }
        res.writeHead(404);
        res.end('not found');
      });
    });

    server.listen(0, '127.0.0.1', () => {
      console.log('MOCK_PORT:' + server.address().port);
    });
  `;

  const child = spawn(process.execPath, ['-e', serverScript], { stdio: ['ignore', 'pipe', 'pipe'] });
  const port = await new Promise((resolve, reject) => {
    let buf = '';
    child.stdout.on('data', d => {
      buf += d.toString();
      const m = buf.match(/MOCK_PORT:(\d+)/);
      if (m) resolve(Number(m[1]));
    });
    child.stderr.on('data', d => { buf += d.toString(); });
    child.on('exit', code => reject(new Error('Mock server exited prematurely: ' + code + ' ' + buf)));
  });

  return { child, port };
}

async function runTests() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vesper_ingest_test_'));
  let mockChild = null;

  try {
    console.log('\n[1] ユニットテスト: 除外・MIME・URL正規化・PII検出・ID生成');
    const mediaDir = path.join(tmpRoot, 'media');
    fs.mkdirSync(mediaDir, { recursive: true });

    const jpgPath = path.join(mediaDir, 'HSJV8vZbMAAIW8o.jpg');
    fs.writeFileSync(jpgPath, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]));

    const disguisedPngPath = path.join(mediaDir, 'Screenshot_test.jpg');
    fs.writeFileSync(disguisedPngPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]));

    const mp4Path = path.join(mediaDir, 'screen-20261201-115319.mp4');
    fs.writeFileSync(mp4Path, Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(64, 1)]));

    const pxlPhoto = path.join(mediaDir, 'original_abc_PXL_20261128.jpg');
    fs.writeFileSync(pxlPhoto, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]));

    const pxlVideo = path.join(mediaDir, 'PXL_20261111_105504126.mp4');
    fs.writeFileSync(pxlVideo, Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x18]), Buffer.from('ftypisom')]));

    const hugeImg = path.join(mediaDir, 'huge_diagram.png');
    fs.writeFileSync(hugeImg, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(2 * 1024 * 1024)]));

    const textFile = path.join(mediaDir, 'notes.txt');
    fs.writeFileSync(textFile, 'ignore me');

    check('JPG マジックバイト判定', ingest.detectMediaType(jpgPath)?.mimeType === 'image/jpeg');
    check('拡張子偽装(.jpg中身PNG)を PNG として判定', ingest.detectMediaType(disguisedPngPath)?.mimeType === 'image/png');
    check('MP4 マジックバイト判定', ingest.detectMediaType(mp4Path)?.mimeType === 'video/mp4');
    check('非対象拡張子は null', ingest.detectMediaType(textFile) === null);

    const existingSha = ingest.computeFileSha256(disguisedPngPath);
    const { targets, skipped } = ingest.scanMediaCandidates(
      mediaDir,
      { articles: [{ id: 'loc_20261201_deadbeef01', media_sha256: existingSha }] },
      { maxImageMb: 1, maxVideoMb: 10 }
    );

    const targetNames = targets.map(t => t.name);
    const skipMap = new Map(skipped.map(s => [s.name, s.reason]));

    check('通常JPG・MP4が対象に含まれる', targetNames.includes('HSJV8vZbMAAIW8o.jpg') && targetNames.includes('screen-20261201-115319.mp4'));
    check('original_*_PXL_*.jpg が除外される', skipMap.get('original_abc_PXL_20261128.jpg') === 'excluded_default_pattern');
    check('PXL_*.mp4 が除外される', skipMap.get('PXL_20261111_105504126.mp4') === 'excluded_default_pattern');
    check('サイズ超過画像が除外される', skipMap.get('huge_diagram.png') === 'exceeds_image_size_limit');
    check('重複 SHA-256 が除外される', skipMap.get('Screenshot_test.jpg') === 'duplicate_sha256');
    check('非対応拡張子が除外される', skipMap.get('notes.txt') === 'unsupported_extension');

    const normUrl = ingest.normalizeExtractedUrl('https://twitter.com/user1/status/999/?s=20&utm_source=x');
    check('X URL 正規化 (twitter.com->x.com, tracking除去)', normUrl === 'https://x.com/user1/status/999');
    check('省略記号入り URL は空文字', ingest.normalizeExtractedUrl('https://x.com/user1/status/...') === '');
    check('不正スキーム URL は空文字', ingest.normalizeExtractedUrl('javascript:alert(1)') === '');

    const idSet = new Set();
    const id1 = ingest.allocateUniqueLocalId('abcdef0123456789', Date.UTC(2026, 11, 2), idSet);
    const id2 = ingest.allocateUniqueLocalId('abcdef0123456789', Date.UTC(2026, 11, 2), idSet);
    check('loc_ ID フォーマット確認', /^loc_\d{8}_abcdef0123$/.test(id1));
    check('同一ハッシュ衝突時にサフィックス付与', id2 === `${id1}_2`);

    check('PII/秘密検出: Google API キー様文字列', ingest.detectSensitiveLeaks(makeSampleAnalysis({ snippets: 'key=AIzaSyDummyKey12345678901234567890' })).includes('google_api_key_like'));
    check('PII/秘密検出: Windows ローカルパス', ingest.detectSensitiveLeaks(makeSampleAnalysis({ problem: 'C:\\Users\\Yusuke\\Desktop\\secret.txt' })).includes('local_user_path'));
    check('PII/秘密検出: クリーンデータは無検出', ingest.detectSensitiveLeaks(makeSampleAnalysis()).length === 0);

    console.log('\n[2] 下流互換テスト: structured_md / generate_dashboard / safe_prune');
    check('structured_md: local:// は "ローカルメディア" になる', structured.inferSourceFromUrl('local://media/loc_1') === 'ローカルメディア');
    check('structured_md: https://x.com/... は "X" になる', structured.inferSourceFromUrl('https://x.com/a/status/1') === 'X');

    let generatedHtml = '';
    const origWriteFileSync = fs.writeFileSync;
    fs.writeFileSync = (p, content, ...rest) => {
      if (String(p).endsWith('index.html')) {
        generatedHtml = String(content);
        return;
      }
      return origWriteFileSync(p, content, ...rest);
    };
    try {
      dash.generateDashboard({
        updated_at: new Date().toISOString(),
        articles: [
          {
            id: 'loc_20261202_1122334455',
            url: 'local://media/loc_20261202_1122334455',
            title: 'ローカル解析のみの知見',
            summary: '要点です',
            score: 80,
            source: 'ローカルメディア',
            tags: ['X運用'],
            status: 'unread',
            analyzed_at: new Date().toISOString(),
            markdown_path: 'data/notebooklm_sources/loc_20261202_1122334455_test.md',
          },
          {
            id: '1900000001',
            url: 'https://x.com/test/status/1',
            title: 'Web URL付き知見',
            summary: 'Webリンクあり',
            score: 85,
            source: 'X',
            tags: ['AI駆動開発'],
            status: 'unread',
            analyzed_at: new Date().toISOString(),
            markdown_path: 'data/notebooklm_sources/1900000001_web.md',
          },
        ],
      });
    } finally {
      fs.writeFileSync = origWriteFileSync;
    }
    check('ダッシュボード: ローカル記事に href="#" が生成されない', !generatedHtml.includes('href="#"'));
    check('ダッシュボード: ローカル記事には単一ボタン表記が出る', generatedHtml.includes('AI用ソース（ローカル解析）'));
    check('ダッシュボード: Web URL付き記事には「記事を読む」が出る', generatedHtml.includes('記事を読む'));

    check('safe_prune: loc_ ID は許可される', safePrune.isValidPruneId('loc_20261202_1122334455'));
    check('safe_prune: 数字 ID も引き続き許可される', safePrune.isValidPruneId('1900000001'));
    check('safe_prune: 不正 ID は拒否される', !safePrune.isValidPruneId('../evil'));
    check('safe_prune: loc_ および local:// は Raindrop スキップ対象', safePrune.isLocalOnlyItem('loc_20261202_1122334455', {}) && safePrune.isLocalOnlyItem('2026112301', { url: 'local://quarantine/x' }));

    console.log('\n[3] モックサーバを用いた Gemini inlineData / Files API E2E テスト');
    const mock = await startMockGeminiServer(makeSampleAnalysis());
    mockChild = mock.child;
    const port = mock.port;
    const apiBase = `http://127.0.0.1:${port}`;
    const fakeKey = 'FAKE_GEMINI_TEST_KEY_987654';
    process.env.VESPER_FILES_POLL_MS = '20';

    const imgTarget = targets.find(t => t.name === 'HSJV8vZbMAAIW8o.jpg');
    const imgResult = await ingest.analyzeMediaWithGemini({
      apiBase,
      apiKey: fakeKey,
      target: imgTarget,
      promptText: 'test prompt',
      models: ['gemini-flash-latest', 'gemini-flash-lite-latest'],
    });
    check('画像 inlineData 解析が 503 フォールバックリトライ後に成功', imgResult.title === 'Xポスト伸びる冒頭フック構成パターン');

    const vidTarget = targets.find(t => t.name === 'screen-20261201-115319.mp4');
    const vidResult = await ingest.analyzeMediaWithGemini({
      apiBase,
      apiKey: fakeKey,
      target: vidTarget,
      promptText: 'test prompt',
      models: ['gemini-flash-latest', 'gemini-flash-lite-latest'],
    });
    const stateRes = await fetch(`${apiBase}/_debug_state`);
    const { requestLog, deletedFile } = await stateRes.json();

    check('動画 Files API 4ステップ解析が成功', vidResult.title === '録画から抽出したX運用知見');
    check('動画アップロード先へバイナリ本体が届いた', requestLog.some(r => r.url === '/upload/session/1' && r.bodyLen === vidTarget.sizeBytes));
    check('API キーがヘッダで伝達されている', requestLog.some(r => r.url.includes(':generateContent') && r.gkey === fakeKey));
    check('動画解析後に Gemini 側ファイルが DELETE 解放される', deletedFile === true);

    console.log('\n[4] CLI --dry-run 実起動テスト');
    const dryRes = spawnSync(process.execPath, [
      path.join(__dirname, 'ingest_local_media.js'),
      '--dir', mediaDir,
      '--dry-run',
    ], { encoding: 'utf8', env: { ...process.env, GEMINI_API_KEY: '' } });
    check('CLI --dry-run が APIキー無しでも exit 0 で終了', dryRes.status === 0, dryRes.stderr);
    check('CLI --dry-run 出力に PXL_ 除外表示がある', String(dryRes.stdout).includes('excluded_default_pattern'));
  } finally {
    if (mockChild) mockChild.kill();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  console.log(`\n結果: ${passed} PASS / ${failed} FAIL`);
  if (failed > 0) process.exit(1);
}

runTests().catch(err => {
  console.error(err);
  process.exit(1);
});
