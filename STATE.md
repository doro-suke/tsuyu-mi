# STATE — Vesper の現在地（30行以内・上書き式）

最終更新: 2026-11-24 / 更新者: Claude Code

## 概要
- Raindrop.io ブックマーク（**751件+**）を AI で構造化要約・スコア付けし、PWA ダッシュボード（`index.html`）と NotebookLM / カテゴリ別 Markdown に反映。毎日 09:00(JST) に GitHub Actions（`sync.yml`）で自動同期。
- 他プロジェクト横断ナレッジ基盤 **`vesper-kb`**（`scripts/search_kb.js`）と専属司書 **`vesper-librarian`** が稼働中。
- 構造化Markdown移行は **47 / 751件**（残り704件、原本は `data/backups/notebooklm_sources_raw/`）。

## 直近のコミット
- 2026-11-24: 一括承認CLI `skill_approve_batch.js` 追加（lib の approver 追記は他セッション変更と同居のため未コミット、WIP.md 参照）
- 2026-11-24: reanimate を vault 承認（route A）。remotion/cinetic は BLOCK で見送り（WIP.md 参照）。未push
- 9023194: approved_en 誤検知修正。blender-skills を vault 承認済み（route A、未push）
- ac295f6..96a3a5b: スキル司書フェーズ2（vault・承認CLI、未push）
- b9239cb: intake の approved_ja 誤検知（「承認されてから」）を除外。game-ui-basics を vault に承認（未push）
- 8d81256 fix(security): search_kb.js の非信頼データ境界・型補正・feedback 制限（push 済み）

## 今回（2026-11-23）の動き
- スキル司書フェーズ2完了（`test_search_kb_baseline` 12/0、`test_skill_vault` 15/0、`test_skill_approve` 14/0、`test_search_kb_vault` 15/0、既存3スイート FAIL 0）。

## 次回課題・既知の課題
- **スキル司書フェーズ2 未了（オーナー操作）**: `git push` 承認（PowerShell/cmd での TTY 実機確認 `{ stdin: true, stdout: true }` と `list` 動作は確認済み）。次フェーズ候補は `QUESTIONS.md`（#14 台帳の title/source 保護等）。
- **製品化時（オーナー操作）**: 「Cloudflare Pages 接続・表示確認 → その後 Private 化」の順で実施（`docs/REPORT_to_rikka_2026-11-16.md`）。
- **未検証**: Mac/Linux・古い curl での実環境動作。
- 戻し方: 第1弾 `git revert eba2b61 797f28a` / 第2弾 `git revert 8d81256` / フェーズ2 `git revert ac295f6..96a3a5b`。
- 動画・X の知見が薄い → ウェブ検索等で補うか判断。未構造化記事 704件の段階変換（`scripts/convert_structured.js`）。

## 外部との接点
- `node scripts/install_skills.js` で `~/.gemini/config/` と `~/.claude/` の `vesper-kb` / `vesper-librarian` を更新。
- 他セッションから `feedback <id> --useful|--miss [--query "..."]` で `data/kb_feedback.json` に記録。
- `git push` はオーナー承認後のみ。
