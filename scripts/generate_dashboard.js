const fs = require('fs');
const path = require('path');
const { normalizeTags } = require('./tag_taxonomy');
const { exportCategories } = require('./export_categories');
const { extractMdBody } = require('./structured_md');

const CONFIG = {
  DATA_DIR: path.join(__dirname, '..', 'data'),
  BOOKMARKS_JSON: path.join(__dirname, '..', 'data', 'bookmarks.json'),
  TEMPLATE_FILE: path.join(__dirname, '..', 'templates', 'dashboard_template.html'),
  INDEX_HTML: path.join(__dirname, '..', 'index.html'),
};

// HTMLエスケープ（テキスト・属性値の両方に使用）
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// href 用: http/https 以外（javascript: 等）は無害な '#' にする
function safeHref(url) {
  const u = String(url ?? '').trim();
  return /^https?:\/\//i.test(u) ? escapeHtml(u) : '#';
}

function deriveScore(article) {
  if (article.score !== undefined) return article.score;
  const map = { high: 75, medium: 45, low: 15 };
  return map[(article.priority || 'low').toLowerCase()] ?? 15;
}

function assignTiers(articles) {
  const sorted = [...articles].sort((a, b) => deriveScore(b) - deriveScore(a));
  const n = sorted.length;
  const highCut = Math.ceil(n * 0.15);
  const medCut = Math.ceil(n * 0.50);
  sorted.forEach((article, i) => {
    article._tier = i < highCut ? 'high' : i < medCut ? 'medium' : 'low';
  });
}

function generateDashboard(data) {
  if (!fs.existsSync(CONFIG.TEMPLATE_FILE)) {
    console.error(`テンプレートファイルが見つかりません: ${CONFIG.TEMPLATE_FILE}`);
    return;
  }
  const template = fs.readFileSync(CONFIG.TEMPLATE_FILE, 'utf8');
  
  const getPriorityClasses = (p) => {
    switch (p.toLowerCase()) {
      case 'high': return { border: 'border-red-900/80', badge: 'bg-red-950/40 text-red-300 border border-red-900/50', label: 'High' };
      case 'medium': return { border: 'border-amber-900/80', badge: 'bg-amber-950/40 text-amber-300 border border-amber-900/50', label: 'Medium' };
      case 'low': return { border: 'border-[#2a2a30]', badge: 'bg-[#1a1a1f] text-[#8e8e93] border border-[#2c2c34]', label: 'Low' };
      default: return { border: 'border-[#2c2c34]', badge: 'bg-slate-900/60 text-slate-400 border border-slate-800', label: p };
    }
  };

  const generateCard = (article) => {
    const classes = getPriorityClasses(article._tier);
    const tags = normalizeTags(article.tags);
    const tagsHtml = tags.map(tag => {
      const safeTag = escapeHtml(tag);
      return `<button type="button" data-tag="${safeTag}" onclick="filterTag(this.dataset.tag)" class="card-tag-btn inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-[#1a1a1f] text-[#c8968c] border border-[#2c2c34]/50 hover:bg-[#2c2c34] hover:text-[#e8c3b9] transition-colors cursor-pointer mr-1 mb-1">#${safeTag}</button>`;
    }).join('');
    const rawUrl = String(article.url ?? '').trim();
    const hasWebUrl = /^https?:\/\//i.test(rawUrl);
    const hasMdPath = Boolean(article.markdown_path && String(article.markdown_path).trim());
    const mdRelPath = hasMdPath ? `./${String(article.markdown_path).replace(/^\.\//, '')}` : '';
    const isRead = article.status === 'read';
    const score = deriveScore(article);
    const summaryText = article.summary || article.excerpt || '';
    const sourceBadge = article.source ? `<span class="text-[10px] text-[#8e8e93] border border-[#2c2c34] px-1.5 py-0.5 rounded">${escapeHtml(article.source)}</span>` : '';

    // 要約部分のHTML（存在する場合のみレンダリング）
    let summaryHtml = '';
    if (article.summary && article.summary.trim() !== '') {
      summaryHtml = `
        <div class="text-[#a1a1aa] text-sm mb-3 space-y-1">
            ${article.summary.split('\n').map(line => `<p class="leading-relaxed">・ ${escapeHtml(line)}</p>`).join('')}
        </div>`;
    } else if (article.excerpt && article.excerpt.trim() !== '') {
      summaryHtml = `
        <p class="text-[#a1a1aa] text-xs mb-3 line-clamp-2 leading-relaxed">
            ${escapeHtml(article.excerpt)}
        </p>`;
    }

    // 「今読む理由」部分のHTML（存在する場合のみレンダリング）
    let reasonHtml = '';
    if (article.read_now_reason && article.read_now_reason.trim() !== '') {
      reasonHtml = `
        <div class="bg-[#131316] p-3 rounded-md mb-3 border border-[#222228]/80">
            <p class="text-[9px] font-bold text-[#c8968c] uppercase tracking-wider mb-1">今読む理由</p>
            <p class="text-xs text-[#e4e4e7] italic leading-relaxed">${escapeHtml(article.read_now_reason)}</p>
        </div>`;
    }

    const titleHtml = hasWebUrl
      ? `<a href="${safeHref(rawUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(article.title)}</a>`
      : hasMdPath
        ? `<a href="${escapeHtml(mdRelPath)}" target="_blank">${escapeHtml(article.title)}</a>`
        : `<span>${escapeHtml(article.title)}</span>`;

    const mdBtnHtml = hasMdPath
      ? `<a href="${escapeHtml(mdRelPath)}" target="_blank" class="inline-flex justify-center items-center px-4 py-2 border border-[#2c2c34] text-sm font-semibold rounded-md text-[#e8c3b9] bg-[#1a1a1f] hover:bg-[#222228] transition-colors">${hasWebUrl ? 'AI用ソース' : 'AI用ソース（ローカル解析）'}</a>`
      : `<span class="inline-flex justify-center items-center px-4 py-2 border border-[#2c2c34] text-sm font-semibold rounded-md text-[#71717a] bg-[#1a1a1f]">ソースなし</span>`;

    const footerHtml = hasWebUrl
      ? `<div class="px-6 py-4 bg-[#141417] border-t border-[#222228] grid grid-cols-2 gap-2">
              <a href="${safeHref(rawUrl)}" target="_blank" rel="noopener noreferrer" class="inline-flex justify-center items-center px-4 py-2 text-sm font-semibold rounded-md text-[#121214] bg-gradient-to-r from-[#c8968c] to-[#e8c3b9] hover:opacity-90 transition-opacity">記事を読む</a>
              ${mdBtnHtml}
          </div>`
      : `<div class="px-6 py-4 bg-[#141417] border-t border-[#222228] grid grid-cols-1 gap-2">
              ${mdBtnHtml}
          </div>`;

    return `
      <div class="article-card flex flex-col bg-[#18181b] rounded-lg shadow-xl overflow-hidden border-t-2 ${classes.border} border-x border-b border-[#222228] transition transform hover:-translate-y-1 hover:shadow-2xl hover:border-[#c8968c]/70 ${isRead ? 'status-read' : ''}"
           data-article-id="${escapeHtml(article.id)}"
           data-title="${escapeHtml(article.title || '')}"
           data-summary="${escapeHtml(summaryText)}"
           data-priority="${article._tier}"
           data-score="${score}"
           data-tags="${escapeHtml(tags.join(','))}">
          <div class="px-6 py-5 flex-grow flex flex-col">
              <div class="flex justify-between items-start mb-3">
                  <div class="flex items-center gap-1.5 flex-wrap">
                    <span class="px-2.5 py-0.5 rounded text-[10px] font-bold tracking-wider uppercase ${classes.badge}">${classes.label} <span class="opacity-70">· ${score}</span></span>
                    ${sourceBadge}
                  </div>
                  <div class="flex items-center gap-2">
                    <button onclick="toggleStatus(this.closest('.article-card').dataset.articleId)" class="toggle-status-btn text-xs font-medium text-[#c8968c] hover:text-[#e8c3b9] underline transition-colors">
                        ${isRead ? '未読に戻す' : '既読にする'}
                    </button>
                    <button onclick="deleteArticle(this.closest('.article-card').dataset.articleId)" class="text-xs font-medium text-red-400 hover:text-red-300 underline ml-1 transition-colors">
                        削除
                    </button>
                    <span class="text-xs text-gray-500">${new Date(article.analyzed_at).toLocaleDateString('ja-JP')}</span>
                  </div>
              </div>
              <h2 class="text-lg font-bold mb-3 line-clamp-2 text-[#f4f4f5] hover:text-[#e8c3b9] transition-colors leading-snug">
                  ${titleHtml}
              </h2>
              ${summaryHtml}
              ${reasonHtml}
              <div class="mt-auto pt-2">${tagsHtml}</div>
          </div>
          ${footerHtml}
      </div>`;
  };
  assignTiers(data.articles);
  const sortedArticles = [...data.articles].sort((a, b) => new Date(b.analyzed_at) - new Date(a.analyzed_at));
  const articlesHtml = sortedArticles.map(generateCard).join('\n');
  const finalHtml = template
    .replace('{{last_updated}}', () => new Date(data.updated_at).toLocaleString('ja-JP'))
    .replace('<!-- ARTICLES_PLACEHOLDER -->', () => articlesHtml);
  fs.writeFileSync(CONFIG.INDEX_HTML, finalHtml, 'utf8');
  console.log(`[Dashboard] ダッシュボードを更新しました: ${CONFIG.INDEX_HTML}`);
}

function generateNotebookMaster(bookmarks) {
  const masterPath = path.join(CONFIG.DATA_DIR, 'notebooklm_master.md');
  console.log(`[NotebookLM] 一括パッキングファイル生成中: ${masterPath}`);

  assignTiers(bookmarks.articles);
  
  const highUnreadArticles = bookmarks.articles
    .filter(a => a.status === 'unread' && a._tier === 'high')
    .sort((a, b) => deriveScore(b) - deriveScore(a))
    .slice(0, 50);

  if (highUnreadArticles.length === 0) {
    fs.writeFileSync(masterPath, `# Vesper - NotebookLM Master Source\n\n現在、High優先度の未読記事はありません。\n`, 'utf8');
    console.log(`[NotebookLM] 対象記事が0件のため、空のマスターファイルを書き出しました。`);
    return;
  }

  let content = `# Vesper - NotebookLM Master Source\n`;
  content += `最終更新日: ${new Date().toLocaleString('ja-JP')}\n`;
  content += `対象記事数: ${highUnreadArticles.length} 件 (未読かつHigh優先度)\n\n`;
  content += `---\n\n`;

  highUnreadArticles.forEach((article, index) => {
    const hasWebUrl = /^https?:\/\//i.test(String(article.url ?? '').trim());
    content += hasWebUrl
      ? `## ${index + 1}. [${article.title}](${article.url})\n`
      : `## ${index + 1}. ${article.title}\n`;
    content += `- **優先度**: High\n`;
    content += `- **スコア**: ${deriveScore(article)}\n`;
    content += `- **解析日時**: ${new Date(article.analyzed_at).toLocaleDateString('ja-JP')}\n`;
    if (article.summary && article.summary.trim() !== '') {
      content += `- **AI要約**:\n${article.summary.split('\n').map(s => `  ${s}`).join('\n')}\n`;
    }
    if (article.read_now_reason && article.read_now_reason.trim() !== '') {
      content += `- **今読む理由**: ${article.read_now_reason}\n`;
    }
    content += `- **タグ**: ${article.tags.map(t => `#${t}`).join(', ')}\n\n`;

    const localMdPath = article.markdown_path ? path.resolve(path.join(__dirname, '..', article.markdown_path)) : null;
    if (localMdPath && fs.existsSync(localMdPath)) {
      try {
        const localContent = fs.readFileSync(localMdPath, 'utf8');
        const body = extractMdBody(localContent).trim();
        content += `### 本文\n${body || localContent}\n\n`;
      } catch (err) {
        content += `### 本文\n(ローカル本文の読み込みに失敗しました: ${err.message})\n\n`;
      }
    } else {
      content += `### 本文\n(ローカルの本文ソースがありません。)\n\n`;
    }
    content += `---\n\n`;
  });

  fs.writeFileSync(masterPath, content, 'utf8');
  console.log(`[NotebookLM] 一括パッキング完了: 合計 ${highUnreadArticles.length} 件の記事を統合しました。`);
}

function main() {
  if (!fs.existsSync(CONFIG.BOOKMARKS_JSON)) {
    console.error(`エラー: ブックマークデータが見つかりません: ${CONFIG.BOOKMARKS_JSON}`);
    process.exit(1);
  }

  const bookmarks = JSON.parse(fs.readFileSync(CONFIG.BOOKMARKS_JSON, 'utf8'));
  
  // ダッシュボード、NotebookLMマスター、カテゴリ別フォルダの生成
  generateDashboard(bookmarks);
  generateNotebookMaster(bookmarks);
  exportCategories(bookmarks);
  
  console.log(`[Dashboard] 更新処理がすべて完了しました。`);
}

if (require.main === module) {
  main();
}

module.exports = {
  generateDashboard,
  generateNotebookMaster,
  deriveScore,
  assignTiers,
  escapeHtml,
  safeHref
};
