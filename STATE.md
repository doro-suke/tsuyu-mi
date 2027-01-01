# STATE — Vesper の現在地（30行以内・上書き式）
最終更新: 2027-01-01 / 更新者: Claude Code
## 概要
- Raindrop.io ブックマーク＋ローカルメディア（計 **868件**）を AI で構造化要約・スコア付けし、PWA ダッシュボード（`index.html`）と NotebookLM / カテゴリ別 Markdown に反映。毎日 09:00(JST) に GitHub Actions（`sync.yml`）で自動同期。01-01 時点で origin の自動同期3コミットは未取り込み（868件は取り込み前の値）。
- 他プロジェクト横断ナレッジ基盤 **`vesper-kb`**（`scripts/search_kb.js`）と専属司書 **`vesper-librarian`** が稼働中。Vesper のセッションは司書役で、PdM ではない。
- 既読・削除の状態はブラウザの localStorage に保存される（`bookmarks.json` の status からは分からない）。

## 直近の主な変更
- 2026-12-31: 試用スキルを判定（NTR の game-feel・game-ui-basics は継続、残り4件は延長）。
- 2026-12-28: 便利なサイト・ツール一覧 `sites.html` を追加（17d6d13）。
- 2026-12-28: デザインスキル紹介2本と動画制作16選を記事登録して push 済み（6f07788）。GSAP の公式スキル3件はオーナーが承認、Remotion 3件は未承認（WIP 末尾）。検品結果は WIP 末尾。MengTo の no-ai-design-slop はオーナーが vault に承認（プロジェクトへの導入は未）。ゲーム制作16選（2026122804）は登録して push 済み（c6f55a7）、Phaser スキル2件を承認（phaser4-core は未承認）。
- 2026-12-28: コンテキストファイルを整理（`lessons.md` はルールのみ、古い WIP は `docs/archive/`）。上限確認は `node scripts/check_context_size.js`。
- 2026-12-23: origin を merge して f5c4ab9 まで push 済み。司書に検索ノイズの `--miss` 記録を追加して配布済み。Edit deny の重複と広い許可ルールを整理。本番ページの表示を確認（834件、コンソールエラーなし）。

## 次回課題・既知の課題
- `skill_intake.js scan` は SKILL.md の frontmatter のフックを判定に数えない（taste-skill で確認、改修は未着手）。
- 参考集: `node scripts/export_references.js` で非公開の一覧を書き出す（設計は `private_knowhow/`）。Raindrop のコレクションは作成済み。項目ありの確認と Google ドライブへの控え（各セッションの書き込みあり。次の課題）は未。
- Raindrop の古い未登録799件（主に2026-01〜03）は取り込まないと決定（12-28。必要になれば走査範囲を広げて取り込める）。
- 12-28 に取り込んだ27件（計863件）は push 済み（fb16a9a）。
- **2027-01-12 以降**: 延長した試用スキル4件を再判定（`docs/skill_trials.md`＝ローカルのみ）。
- 未追跡の docs 6件は公開しないと決定（コミットしない）。
- 販売・集客の記事が薄い（12-04 の知見地図）。不足テーマの一覧化は提案のみで未着手。
- **製品化時（オーナー操作）**: Cloudflare Pages 接続・表示確認 → Private 化（`docs/REPORT_to_rikka_2026-11-16.md`）。
- **未検証**: Mac/Linux・古い curl での実環境動作。`--miss` が実際の相談で記録されるか。スキル司書の次フェーズ候補は `QUESTIONS.md`。

## 外部との接点
- `private_knowhow/`（Git管理外・非公開）: 各セッションの制作ノウハウ置き場。書き方は同フォルダの README（2026-12-28）。
- `node scripts/install_skills.js` で `~/.gemini/config/` と `~/.claude/` の `vesper-kb` / `vesper-librarian` を更新。
- 他セッションから `feedback <id> --useful|--miss [--query "..."]` で `data/kb_feedback.json` に記録。
- `git push` はオーナーが実行する（`! git -C <このフォルダ> push origin main`）。
