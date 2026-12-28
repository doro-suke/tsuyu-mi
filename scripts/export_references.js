// Raindrop の「参考」コレクションを非公開の一覧 private_knowhow/references.md に書き出す。
// 使い方: node scripts/export_references.js
const fs = require('fs');
const path = require('path');
const { curl, redact } = require('./sync');

const API = 'https://api.raindrop.io/rest/v1';
const COLLECTION_NAME = '参考';
const OUTPUT = path.join(__dirname, '..', 'private_knowhow', 'references.md');

async function get(route) {
  const res = curl(`${API}${route}`, {
    headers: { Authorization: `Bearer ${process.env.RAINDROP_API_KEY}` }
  });
  if (!res.httpOk) throw new Error(`Raindrop API エラー (HTTP ${res.status})`);
  return res.json();
}

function render(items) {
  const entries = items.map((item) => [
    `## ${String(item.title || item.link).replace(/\s+/g, ' ')}`,
    '',
    `- URL: ${item.link}`,
    `- 保存日: ${String(item.created || '').slice(0, 10)}`,
    '',
    String(item.note || '').trim() || '（メモなし）',
  ].join('\n'));
  return `# 参考一覧（自動生成。直接編集しない。メモは Raindrop のノート欄で直す）\n\n${entries.join('\n\n')}\n`;
}

async function main() {
  // 最上位と子コレクションの両方を探す
  const [root, child] = [await get('/collections'), await get('/collections/childrens')];
  const collection = [...(root.items || []), ...(child.items || [])].find((c) => c.title === COLLECTION_NAME);
  if (!collection) {
    console.log(`Raindrop に「${COLLECTION_NAME}」コレクションがまだありません。`);
    return;
  }
  const items = [];
  for (let page = 0; ; page++) {
    const batch = (await get(`/raindrops/${collection._id}?perpage=50&page=${page}&sort=-created`)).items || [];
    items.push(...batch);
    if (batch.length < 50) break;
  }
  fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });
  fs.writeFileSync(OUTPUT, render(items), 'utf8');
  console.log(`${items.length} 件を ${OUTPUT} に書き出しました。`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(redact(error.message));
    process.exit(1);
  });
}

module.exports = { render };
