# STATE — Vesper の現在地（30行以内・上書き式）
最終更新: 2026-12-14 / 更新者: Claude Code
## 概要
- Raindrop.io ブックマーク＋ローカルメディア（計 **815件**）を AI で構造化要約・スコア付けし、PWA ダッシュボード（`index.html`）と NotebookLM / カテゴリ別 Markdown に反映。毎日 09:00(JST) に GitHub Actions（`sync.yml`）で自動同期。
- 他プロジェクト横断ナレッジ基盤 **`vesper-kb`**（`scripts/search_kb.js`）と専属司書 **`vesper-librarian`** が稼働中。
- 構造化Markdown移行: Web記事 47件 + ローカルメディア 19件（計 **67 / 815件**、原本は `data/backups/notebooklm_sources_raw/`）。

## 直近の主な変更
- 2026-12-14: GIGAZINE 2記事（Slay the Spire の学習AI、Subway Legibility）を KB 登録。origin/main の自動同期分を merge 済み。2026-12-14 にオーナーが push 済み（0c85c90 まで。以下の「未push」表記も解消）
- 2026-12-14: ジャンル共通のゲーム演出レシピ集 `docs/drafts/game-juice/README.md`（草案・コミット済み・未push）。ノウハウ集 §7 に要約と参照を転記済み（Sorted_03、ワークスペース外）。vault 登録は未実施
- 2026-12-09: Shorts 台本スキルの草案 `docs/drafts/shorts-jp/`（v0.2、ローカル専用・Git管理外。公開リポジトリのため 2026-12-14 に除外、過去の履歴には残る）。方針：**草案のまま留め、skill-inspector 回送・vault 登録はしない**。Ch3 の過去データ（実測 6.1〜8.9字/秒など）で数値を校正済み。**vault 登録は Ch3 バックテストの校正後**（弁別は弱く、予約9本での標本外検証が先）。詳細は WIP.md 末尾
- 2026-12-07: chimera_meld の UI/UX 提案書 `docs/REPORT_chimera_meld_ui_2026-12-07.md`（未コミット）。主要項目は Godot 側で実装済み。ドット風の見た目の追加作業はユーザー判断待ち（WIP.md 末尾）
- 2026-12-05: ゲーム開発ツール20選を KB 記事 2026120501 として登録（コミット済み・未push。詳細は WIP.md 末尾）
- 2026-12-02: ローカルメディア取り込みパイプライン（`ingest_local_media.js`）追加＋`Photos-1-001` 19件取り込み（コードは 910ca46、データも反映済み・push 済み）
- 2026-11-29: ゲーム開発系スキル取り込み。game-feel と godot-signals-groups を vault 承認（コードは d7d8cbb）
- ac295f6..96a3a5b, 9023194: スキル司書フェーズ2（vault・承認CLI）＋ blender-skills 承認済み

## 次回課題・既知の課題
- 2026-12-09: Shorts 草案の予約9本を事前採点済み（`docs/drafts/shorts-jp/references/prediction_ch3_20261209.md`）。12-13の3日後以降に kpi_windows.csv の d3 で答え合わせ→結果を同ファイル末尾へ。外れなら vault 登録に進まない。
- 2026-12-05: fa82e74 は未push（fetch・merge 後、オーナー承認で push）。ゲーム開発スキルは使う時に検品（記事 2026120501）。
- 2026-12-04: 六花PdMへ KB の知見地図を回答（コード・台帳の変更なし。販売・集客の記事は薄い）。EL4CTEO/blender-skills 4件(core・export・asset-qa・game-opt)を vault 承認、video は未承認のまま。intake_report.js 修正は 59dcec5。 動画制作セッション(ai-f5)への助言（このリポのコード変更なし）。判断待ち2件と次手順は WIP.md 末尾。
- 2026-12-04 f59c745 まで push 済み。残り: settings.json の Edit deny 重複の確認、本番ページの表示確認。
- **スキル司書**: 次フェーズ候補は `QUESTIONS.md`（#14 台帳の title/source 保護等）。
- **製品化時（オーナー操作）**: 「Cloudflare Pages 接続・表示確認 → その後 Private 化」の順で実施（`docs/REPORT_to_rikka_2026-11-16.md`）。
- **未検証**: Mac/Linux・古い curl での実環境動作。戻し方・未構造化記事変換（`convert_structured.js`）は WIP.md 参照。
## 外部との接点
- `node scripts/install_skills.js` で `~/.gemini/config/` と `~/.claude/` の `vesper-kb` / `vesper-librarian` を更新。
- 他セッションから `feedback <id> --useful|--miss [--query "..."]` で `data/kb_feedback.json` に記録。
- `git push` はオーナー承認後のみ。
