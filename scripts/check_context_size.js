// コンテキストファイルが上限を超えたら知らせる（Claude Code の PostToolUse フック）。
// 手動確認: node scripts/check_context_size.js
const fs = require('fs');
const path = require('path');

const LIMITS = {
  'CLAUDE.md': 1500,
  'GEMINI.md': 2500,
  'STATE.md': 2500,
  'docs/lessons.md': 4500,
};

const root = path.resolve(__dirname, '..');
const over = [];
for (const [file, limit] of Object.entries(LIMITS)) {
  const full = path.join(root, file);
  if (!fs.existsSync(full)) continue;
  // 改行コードの違いで数が変わらないように CR を除く
  const length = [...fs.readFileSync(full, 'utf8').replace(/\r/g, '')].length;
  if (length > limit) over.push(`${file}: ${length}字（上限 ${limit}字）`);
}

if (over.length) {
  console.error(
    `コンテキストファイルが上限を超えています。\n${over.join('\n')}\n` +
      '削除せず置き場所を変えてください。経緯は docs/lessons_detail.md、古い記録は docs/archive/ へ移し、' +
      '残す行は「いつ開くか」を書きます。'
  );
  process.exit(2);
}
