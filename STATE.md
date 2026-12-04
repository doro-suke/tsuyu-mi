# STATE — Vesper の現在地（30行以内・上書き式）

最終更新: 2026-12-04 / 更新者: Claude Code

## 概要
- Raindrop.io ブックマーク＋ローカルメディア（計 **782件**）を AI で構造化要約・スコア付けし、PWA ダッシュボード（`index.html`）と NotebookLM / カテゴリ別 Markdown に反映。毎日 09:00(JST) に GitHub Actions（`sync.yml`）で自動同期。
- 他プロジェクト横断ナレッジ基盤 **`vesper-kb`**（`scripts/search_kb.js`）と専属司書 **`vesper-librarian`** が稼働中。
- 構造化Markdown移行: Web記事 47件 + ローカルメディア 19件（計 **66 / 782件**、原本は `data/backups/notebooklm_sources_raw/`）。

## 直近の主な変更（未push含む）
- 2026-12-02: ローカルメディア取り込みパイプライン（`ingest_local_media.js`）追加＋`Photos-1-001` 19件取り込み（コードは 910ca46、生成データは未コミット）
- 2026-11-29: ゲーム開発系スキル取り込み。game-feel と godot-signals-groups を vault 承認（コードは d7d8cbb）
- 2026-11-24: 一括承認CLI `skill_approve_batch.js` 追加、reanimate を vault 承認（未push）
- ac295f6..96a3a5b, 9023194: スキル司書フェーズ2（vault・承認CLI）＋ blender-skills 承認済み（未push）

## 前回（2026-12-02）の動き
- `C:\Users\Yusuke\Downloads\Photos-1-001` の X スクショ15件・画面録画4件を解析・構造化MD化し、`bookmarks.json`・`index.html`・`search_kb.js` へ統合（`PXL_` 2件は除外）。
- `generate_dashboard.js`（非HTTP URLの壊れた `#` リンク廃止）・`safe_prune.js`（`loc_` ID対応）・`structured_md.js`・`sync.js` を互換改修。
- テスト全パス: `test_ingest_local_media.js` (34/0), `test_redteam_round2.js` (39/0), `test_redteam_fixes.js` (41/0)。

## 次回課題・既知の課題
- 2026-12-04: 六花PdMへ KB の知見地図を回答（コード・台帳の変更なし。販売・集客の記事は薄い）。EL4CTEO/blender-skills 4件(core・export・asset-qa・game-opt)を vault 承認、video は未承認のまま。intake_report.js 修正は 59dcec5（未push）。 動画制作セッション(ai-f5)への助言（このリポのコード変更なし）。判断待ち2件と次手順は WIP.md 末尾。
- **オーナー確認**: `git fetch` → 生成データ（bookmarks・index・master・`loc_*.md` 等）をコミット → push（未push 43+ コミット、loc_* も公開される）。settings.json の Edit deny 重複も確認。
- **スキル司書フェーズ2 未了（オーナー操作）**: `git push` 承認。次フェーズ候補は `QUESTIONS.md`（#14 台帳の title/source 保護等）。
- **製品化時（オーナー操作）**: 「Cloudflare Pages 接続・表示確認 → その後 Private 化」の順で実施（`docs/REPORT_to_rikka_2026-11-16.md`）。
- **未検証**: Mac/Linux・古い curl での実環境動作。戻し方・未構造化記事変換（`convert_structured.js`）は WIP.md 参照。
## 外部との接点
- `node scripts/install_skills.js` で `~/.gemini/config/` と `~/.claude/` の `vesper-kb` / `vesper-librarian` を更新。
- 他セッションから `feedback <id> --useful|--miss [--query "..."]` で `data/kb_feedback.json` に記録。
- `git push` はオーナー承認後のみ。
