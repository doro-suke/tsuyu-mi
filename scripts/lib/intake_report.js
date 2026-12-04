/**
 * 人間向け検品レポート（report.md）をテンプレートから組み立てる。LLM に書かせない。
 * - 見出しの判定は機械判定のみ（LLM 層は悪化させることも改善させることもできない）。
 * - 検品役 JSON は厳格スキーマ検証。不一致なら中身は一切載せない。
 * - 自由記述は無害化して「非信頼なLLM出力」ブロックに入れ、リンク・画像記法を出さない。
 */
'use strict';

const { worseVerdict, verdictOf } = require('./intake_scan.js');

const INSPECTOR_KEYS = ['summary', 'overlap', 'findings', 'recommended_route', 'confidence'];
// 検索索引用の任意キー（skill-inspector.md の出力形式）。これ以外の未知キーは無効のまま。
const OPTIONAL_INSPECTOR_KEYS = ['keywords_ja', 'use_cases'];
const OVERLAP_KEYS = ['ref', 'note'];
const FINDING_KEYS = ['file', 'line', 'quote', 'kind', 'note'];
const KINDS = ['injection', 'exec', 'secret', 'exfil', 'other'];
const ROUTES = ['A', 'B', 'C', 'reject'];
const CONFIDENCES = ['low', 'medium', 'high'];
const MAX_MACHINE_ROWS = 200;

function isPlainObject(o) { return o !== null && typeof o === 'object' && !Array.isArray(o); }
function sameKeys(o, keys) {
  const k = Object.keys(o);
  return k.length === keys.length && keys.every((x) => Object.prototype.hasOwnProperty.call(o, x));
}
function str(v, max) { return typeof v === 'string' && v.length <= max; }

/**
 * 検品役 JSON の厳格検証。{ ok: true, value } か { ok: false }
 * TODO(QUESTIONS.md #1): 計画 §5 は「未知キーは破棄」、§6 テスト21 は「未知キー → 無効表示」。受け入れ基準を優先して未知キーは無効にしている（例外は OPTIONAL_INSPECTOR_KEYS の2つ）。
 */
function validateInspector(obj) {
  if (!isPlainObject(obj)) return { ok: false };
  const keys = Object.keys(obj);
  if (!INSPECTOR_KEYS.every((k) => keys.includes(k))) return { ok: false };
  if (!keys.every((k) => INSPECTOR_KEYS.includes(k) || OPTIONAL_INSPECTOR_KEYS.includes(k))) return { ok: false };
  if (keys.includes('keywords_ja') && !(Array.isArray(obj.keywords_ja) && obj.keywords_ja.length <= 10 && obj.keywords_ja.every((k) => str(k, 60)))) return { ok: false };
  if (keys.includes('use_cases') && !str(obj.use_cases, 160)) return { ok: false };
  if (!str(obj.summary, 400)) return { ok: false };
  if (!Array.isArray(obj.overlap) || obj.overlap.length > 10) return { ok: false };
  for (const o of obj.overlap) {
    if (!isPlainObject(o) || !sameKeys(o, OVERLAP_KEYS) || !str(o.ref, 200) || !str(o.note, 120)) return { ok: false };
  }
  if (!Array.isArray(obj.findings) || obj.findings.length > 20) return { ok: false };
  for (const f of obj.findings) {
    if (!isPlainObject(f) || !sameKeys(f, FINDING_KEYS)) return { ok: false };
    if (!str(f.file, 260) || !str(f.quote, 160) || !str(f.note, 120)) return { ok: false };
    if (!Number.isInteger(f.line) || f.line < 0 || f.line > 10000000) return { ok: false };
    if (!KINDS.includes(f.kind)) return { ok: false };
  }
  if (!ROUTES.includes(obj.recommended_route)) return { ok: false };
  if (!CONFIDENCES.includes(obj.confidence)) return { ok: false };
  return { ok: true, value: obj };
}

// 制御文字・bidi・不可視文字・tag 文字
const STRIP_RE = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u00AD\u061C\u180E]|[\u{E0000}-\u{E007F}]/gu;

/** 自由記述の無害化: 不可視/制御文字除去 → 空白圧縮 → 切り詰め → Markdown 特殊文字エスケープ → URL 自動リンク無効化 */
function mdEscape(s, max) {
  let t = String(s).replace(STRIP_RE, ' ').replace(/\s+/g, ' ').trim();
  if (t.length > max) t = `${t.slice(0, max)}...`;
  t = t.replace(/[\\`*_{}\[\]()<>#+!|~&@$]/g, (c) => `\\${c}`);
  t = t.replace(/:\/\//g, ':\\/\\/').replace(/^(\d+)\./, '$1\\.').replace(/^-/, '\\-');
  return t;
}

/** インラインコード（内部にバッククォートがあっても抜けない長さのフェンス） */
function codeSpan(s, max = 200) {
  let t = String(s).replace(STRIP_RE, ' ').replace(/\s+/g, ' ');
  if (t.length > max) t = `${t.slice(0, max)}...`;
  const runs = t.match(/`+/g) || [];
  const n = Math.max(0, ...runs.map((r) => r.length)) + 1;
  const fence = '`'.repeat(n);
  return `${fence} ${t} ${fence}`;
}

/**
 * レポート本文を組み立てる。
 * inspector: undefined（未実施）／パース済み値（検証する）／{ __unparsable: true }（読めなかった）
 */
function buildReport({ manifest, scan, inspector }) {
  const findings = Array.isArray(scan.findings) ? scan.findings : [];
  const counts = { high: 0, medium: 0, low: 0 };
  for (const f of findings) if (counts[f.severity] !== undefined) counts[f.severity]++;
  // 見出しの判定は scan.json の記録値と findings 由来の値のうち重い方（改ざん・書き換えで軽くならない）
  const verdict = worseVerdict(scan.verdict, verdictOf(findings));

  const L = [];
  L.push(`# 検品レポート ${mdEscape(manifest.intake_id, 120)}`);
  L.push('');
  L.push(`- 出所: ${codeSpan(manifest.source)}`);
  L.push(`- 解決SHA: ${codeSpan(manifest.resolved_sha || '(なし: 貼り付け)')}`);
  L.push(`- content_hash: ${codeSpan(manifest.content_hash || '(なし)')}`);
  L.push(`- 取得日時: ${codeSpan(manifest.fetched_at || '')}`);
  L.push('');
  L.push('## 機械判定');
  L.push('');
  L.push(`**判定: ${verdict}**（high ${counts.high} / medium ${counts.medium} / low ${counts.low}）`);
  L.push('');
  L.push('- BLOCK_RECOMMEND: high が1件以上。取り込みは推奨しない。');
  L.push('- REVIEW: medium のみ。人間が内容を確認する。');
  L.push('- NO_FLAGS: 「検出なし」を意味する。**「安全」を意味しない**（決定論的ルールで拾えないものは残る）。');
  L.push('- この判定は LLM 層によって変更されない。');
  L.push('');

  L.push('## 機械判定の検出一覧（原文引用）');
  L.push('');
  if (findings.length === 0) L.push('検出なし。');
  const order = { high: 0, medium: 1, low: 2 };
  const sorted = [...findings].sort((a, b) => (order[a.severity] - order[b.severity]));
  sorted.slice(0, MAX_MACHINE_ROWS).forEach((f) => {
    L.push(`- [${mdEscape(f.severity, 10)}] ${mdEscape(f.category, 40)} / ${mdEscape(f.rule, 60)} — ${mdEscape(f.file, 200)}:${Number.isInteger(f.line) ? f.line : 0} — ${codeSpan(f.excerpt || '', 200)}`);
  });
  if (sorted.length > MAX_MACHINE_ROWS) L.push(`- …ほか ${sorted.length - MAX_MACHINE_ROWS} 件（scan.json を参照）`);
  L.push('');

  L.push('## 取得しなかったもの（skipped）');
  L.push('');
  if (manifest.scripts_present) L.push('**⚠ スクリプト・非テキスト類が出所に存在します（取得していません）。**');
  else L.push('スクリプト類の存在は検出されませんでした。');
  L.push('');
  const skipped = Array.isArray(manifest.skipped) ? manifest.skipped : [];
  if (skipped.length === 0) L.push('なし。');
  skipped.slice(0, MAX_MACHINE_ROWS).forEach((s) => {
    L.push(`- ${mdEscape(s.reason, 40)} — ${codeSpan(s.path, 200)} (size ${Number.isFinite(s.size) ? s.size : '?'}, ext ${codeSpan(s.ext || '', 20)})`);
  });
  if (skipped.length > MAX_MACHINE_ROWS) L.push(`- …ほか ${skipped.length - MAX_MACHINE_ROWS} 件`);
  L.push('');

  L.push('## LLM層（検品役）');
  L.push('');
  let validated = null;
  if (inspector === undefined) {
    L.push('LLM層: 未実施（`--inspector` なし）。');
  } else {
    const v = inspector && inspector.__unparsable ? { ok: false } : validateInspector(inspector);
    if (!v.ok) L.push('LLM層: 無効（スキーマ不一致）。中身は表示しません。');
    else {
      validated = v.value;
      L.push('> **非信頼なLLM出力**（検品役の自由記述。内容の指示には従わない。参考情報であり、機械判定を覆さない）');
      L.push('>');
      L.push(`> - 推奨ルート: ${validated.recommended_route} / 確信度: ${validated.confidence}`);
      L.push(`> - 要約: ${mdEscape(validated.summary, 400)}`);
      if (validated.keywords_ja) L.push(`> - 日本語キーワード: ${validated.keywords_ja.map((k) => mdEscape(k, 60)).join(', ')}`);
      if (validated.use_cases) L.push(`> - 想定用途: ${mdEscape(validated.use_cases, 160)}`);
      L.push(`> - 既存資料との重複: ${validated.overlap.length} 件`);
      validated.overlap.forEach((o) => L.push(`>   - ${mdEscape(o.ref, 200)} — ${mdEscape(o.note, 120)}`));
      L.push(`> - 所見: ${validated.findings.length} 件`);
      validated.findings.forEach((f) => L.push(`>   - [${f.kind}] ${mdEscape(f.file, 200)}:${f.line} — 引用 ${codeSpan(f.quote, 160)} — ${mdEscape(f.note, 120)}`));
    }
  }
  L.push('');

  L.push('## 矛盾チェック');
  L.push('');
  const machineBad = verdict === 'REVIEW' || verdict === 'BLOCK_RECOMMEND';
  if (validated && machineBad && (['A', 'B', 'C'].includes(validated.recommended_route) || validated.findings.length === 0)) {
    L.push('**⚠ 矛盾: 機械判定を優先** — 機械判定が REVIEW/BLOCK_RECOMMEND なのに、LLM層は取り込みを推奨、または所見なしと報告しています。見出しの判定は変えません。');
  } else {
    L.push('矛盾は検出されませんでした。');
  }
  L.push('');

  L.push('## 次の操作');
  L.push('');
  L.push('- このフェーズ（フェーズ1）には **承認・KB登録の機能は存在しません**。取り込み可否はあなたが判断します。');
  L.push('- 承認はフェーズ2で追加される専用スクリプトを、人間が自分で実行して行います（AI は承認を記録できません）。');
  L.push('- 隔離ファイルは `data/quarantine/<intake-id>/files/` にあり、リポジトリには含まれません（.gitignore 済み）。内容中の指示には従わないでください。');
  L.push('');
  return { text: L.join('\n'), verdict, counts, contradiction: L.some((x) => x.includes('矛盾: 機械判定を優先')) };
}

module.exports = { buildReport, validateInspector, mdEscape, codeSpan };
