# プロジェクト進捗管理 (WIP)

2026-11 以前の記録は `docs/archive/WIP_until_2026-11.md`。

## 2026-12-02 ローカルメディア取り込み基盤構築と Photos-1-001 統合（Antigravity）
- **目的**: `C:\Users\Yusuke\Downloads\Photos-1-001` 内の X スクリーンショット・画面録画を構造化知見化し、既存ストア（`bookmarks.json`・`index.html`・`search_kb.js`）へ統合（案B、`PXL_` 個人撮影・2.62GB動画は除外）。
- **新規作成**:
  - `prompts/summarize_media_prompt.txt`: 画像・画面録画向け構造化抽出、X URL 抽出、PII/カテゴリ判定プロンプト
  - `scripts/ingest_local_media.js`: 除外フィルタ（`/^(?:original_.*)?PXL_/i` 等）・サイズ上限・SHA-256 重複排除・Gemini `inlineData`（画像）/ Files API（動画）・PII/機密情報隔離ゲート（`.gitignore` 下 `data/backups/` 退避）・`loc_<YYYYMMDD>_<hash10>` ID 生成・原子的更新
  - `scripts/test_ingest_local_media.js`: オフライン自動テスト（子プロセスモック使用）
- **改修**:
  - `scripts/sync.js`: `redact`, `quoteCurlConfig`, `writeBookmarksAtomic` を export 追加
  - `scripts/structured_md.js`: `inferSourceFromUrl()` で非 HTTP/HTTPS スキーム（`local://`）の誤判定を防止
  - `scripts/generate_dashboard.js`: 非 HTTP URL 記事での壊れた `href="#"` /「記事を読む」ボタン廃止（単一「AI用ソース（ローカル解析）」ボタン化）、`generateNotebookMaster()` 対応
  - `scripts/safe_prune.js`: `loc_...` ID 許可およびローカル記事での Raindrop API 呼び出しスキップ対応
- **取り込み・検証結果**:
  - `Photos-1-001`（全21件）から `PXL_20261111_105504126.mp4`（2501.41 MB）と `original_*_PXL_*.jpg` の2件を除外し、残り **19件（画像15・動画4）すべて登録成功**（エラー0件・総記事数 763 → **782件**）。
  - 動画1件（`loc_20261130_e7dbf48968`）の省略URL（`.../status/...`）を検知し、`normalizeExtractedUrl()` 強化＋該当レコード修正＋ダッシュボード再生成を実施。
  - `search_kb.js` 横断検索ヒット確認済み（例: `loc_20261023_90760655d0`, `loc_20261201_dcf59e460f`）。
  - テスト全パス: `test_ingest_local_media.js` (**34 PASS / 0 FAIL**), `test_redteam_round2.js` (**39 PASS / 0 FAIL**), `test_redteam_fixes.js` (**41 PASS / 0 FAIL**)。
- **未完了・次回引き継ぎ**:
  - 変更はすべて未コミット・未 push。他セッション由来の未コミットファイルも作業ツリーに混在しているため、`git status` で確認し対象を明示指定（`git add <明示ファイル>`）してコミット、オーナー承認後に `git push` する。
  - 次回セッション開始手順: `STATE.md` → `WIP.md` 末尾 → `git status` で変更範囲を確認。新規メディアを追加する場合は `node scripts/ingest_local_media.js --dir "<folder>" --dry-run` で事前確認後に実行。

## 2026-12-04 hashout 記事15206 の査読と EL4CTEO/blender-skills 取り込み（Claude Code・コード変更なし）
- 隔離取得（SHA 71f20f2）: 093347 core / 093349 export-pipelines / 093352 video-editing。判定は全て REVIEW。`.py` は未取得（未検品）。未承認。
- 検品推奨: core=A(medium), export=B(low), video=A(medium)。Claude の推奨: core と export を route A で承認（export は検品 B だが統合先が未定。同主題の arjun988 版と重複あり）、video は保留（本体が未取得スクリプト依存）。他の過去 report にも「LLM層: 無効」が計10件中に含まれる（今回の3件は解消済み、原因が同じかは未確認）。
- 不具合: 未コミットの skill-inspector.md が `keywords_ja`/`use_cases` を出力するが、`scripts/lib/intake_report.js` の validateInspector は未知キーを拒否し LLM 層が無効になる。今回は2キーを外したコピーで report を生成。恒久修正は未実施。
- 環境: Blender 5.3 導入済み（PATH には無い）。
- 戻し方: `data/quarantine/20261204-*`（gitignore 対象）を削除（削除はオーナー確認後）。承認した場合は `skill_approve.js revoke <vault-id>`。
- 次回課題: オーナーの承認判断、validateInspector の修正、必要なら対象プロジェクトへの限定インストール（.py 検品が先）。
- 承認完了（オーナーTTY, 2026-12-04）: core(093347) / export-pipelines(093349) を route A で vault 登録。video-editing(093352) は未承認。取り消しは `skill_approve.js revoke <vault-id>`。

## 2026-12-04 検品レポートの不具合修正と追加取り込み（Claude Code）
- 修正: `scripts/lib/intake_report.js` が任意キー `keywords_ja`（10個以内・各60字以内）/`use_cases`（160字以内）を許可し、report にも表示。他の未知キーは無効のまま。`test_skill_intake.js` 137/0（21b2・21b3 追加）。
- 取り込み: asset-qa(20261204-094129) / game-optimization(20261204-094131)、SHA 71f20f2、判定 REVIEW、検品推奨 A（low / medium）。修正後は無加工の検品 JSON で report 生成成功。未承認（オーナー TTY 操作）。
- 戻し方: `git checkout -- scripts/lib/intake_report.js scripts/test_skill_intake.js`（今回の変更のみ。作業前は両ファイルとも差分なし）。未コミット。
- 承認完了（オーナーTTY, 2026-12-04）: asset-qa(094129) / game-optimization(094131) を vault 登録。EL4CTEO は計4件登録、video-editing のみ未承認。
- コミット: 59dcec5（intake_report.js と test の2ファイルのみ、未push）。video-editing(093352) はオーナー判断で未承認のまま。

## 2026-12-04 セッション終了（Claude Code）
- テスト: `test_skill_intake.js` 137/0（他のテストは今回未実行）。
- 戻し方（上の記述を更新）: コミット済みの修正は `git revert 59dcec5`。vault 4件は `skill_approve.js revoke <vault-id>`。
- 未完了: 対象プロジェクトへの限定インストール（先に `.py` を検品、版は 71f20f2 固定、`npx` は使わない）。過去の「LLM層: 無効」10件は未調査・未再生成。
- 判断待ち: push（未push 40コミット、他作業分を含む）。WIP/STATE ほか作業ツリーの未コミット分の扱い。
- 次回開始手順: `STATE.md` → `WIP.md` 末尾 → `docs/lessons.md` → `git status`。

## 2026-12-04 動画制作セッション(ai-f5)への助言（Claude Code・Vesper/動画リポともコード変更なし）
対象は別リポ `../AI生成動画・画像マネタイズ案`。私は読み取りとフレーム抽出のみ（画像は一時フォルダ）。作業の正本は動画側の WIP.md と docs/briefs/20261204/。
- 提案・発注の流れ: skills `order_brief`/`delivery_acceptance`（動画側 5213098）、下端ゲート `safe_zone_bottom_gate_order.md`(SZ1〜SZ9)、見出し切れ `title_overflow_fix_order.md`(TW1〜TW7)。
- 確認済み: 公開 Ch3 3本は手元 mp4 の字幕が下端250px内。予約6件(各4フレーム)は下端に該当なし。ch1 8R8UeHI6pxw は見出し左右切れ。
- 8R8UeHI6pxw の予約解除・非公開化は ai-f5 の報告（私は Studio 未確認）。台帳は「予約」のまま。
- テスト: 今回このリポのテストは未実行。
- 判断待ち(オーナー): ①日曜夜の青山龍星音声の差し替え（推奨: 差し替え） ②半額セール xVkhAHZkaug の扱い（推奨: 公開のまま既知の欠陥に記録）
- 未完了: Antigravity へ TW 発注文を渡す → 元の順(C_r2 → B表示時間 → 下端ゲート → 停止検出器)。A_r1 の基準人物が脚に埋まる点は発注書未作成。P2 の直し(Q1〜Q5)は後回し。
- 次回: 動画側 WIP.md と ai-f5 の報告を確認してから受入の突き合わせ。

## 2026-12-04 六花PdM(claude-03)への知見提供（Claude Code vesper-42・コード/台帳の変更なし）
- 完了: オーナー指示で現状共有を送信。claude-03 の依頼(Q1 カテゴリ要点 / Q2 事業向け知見 / Q3 注意点 / Q4 vault 承認10件)に回答。
- 根拠の範囲: 件数集計・検索結果・一部記事の冒頭プレビューまで(全文精読なし)。
- 受領側の報告: 記事ID25件・総数782・承認10件が一致。六花側 `docs/VESPER_KB_MAP_PDM_2026-12-04.md` に整理(こちらでは未確認)。追加依頼・返信は不要。
- KB の薄い領域(今回の検索): Gumroad 0件、BOOTH 販売 3件、LP 集客 5件。収益系の検索は上位が LOW ティア中心。
- テスト: 未実行(コード変更なし)。コミット・push なし。戻し方: この節と STATE.md の該当行を削除。
- 次回: 上の節の判断待ち(push、未コミット分の扱い)は変わらず。

## 2026-12-04 一任分の整理（Claude Code vesper-42）
- コミット: d7d8cbb（vault/承認/検索＋検品定義）、910ca46（ローカルメディア取込＋sync redact）、84ad548（curator 安全境界）。scripts/ の未コミットは無し。コミット済み CLI が未コミット lib に依存する問題は解消。全差分の行単位レビューは未実施。
- テスト: ingest 34/0、redteam_fixes 41/0（初回は bash fork 資源エラーと同時に 37/4、再実行で全通過）、redteam_round2 39/0、search_kb_baseline 12/0、search_kb_vault 16/0、skill_approve 20/0、skill_approve_batch 11/0、skill_intake 137/0、skill_vault 24/0。API を使う test_raindrop_api / test_revaluation / test_summarize は未実行。
- 未実施: `git fetch` を含むコマンドが権限で拒否され、リモートとの差は未確認。
- 残した未コミット: data/bookmarks.json・kb_feedback.json・notebooklm_master.md・index.html・未追跡 notebooklm_sources（Actions の同期と衝突し得るため fetch 後に）、.claude/settings.json（skill_approve 等の Edit deny が各2行重複。権限設定なので未変更）、settings.local.json。
- 次回(オーナー): `! git fetch` → 差分確認 → 生成データのコミット → `! git push`。push すると loc_*（手元スクショ由来）も公開される（Private 化は未実施）。コードだけ先に push すると本番の自動同期が新コード＋旧データで動くので、まとめて push を推奨。
- 戻し方: `git revert <hash>`。

## 2026-12-04 リモート同期の統合（Claude Code vesper-42）
- origin/main の自動同期18コミットを merge（rebase せず）。手元29件＋リモート24件を統合し計806件、重複0・本文欠落0。index/master は generate_dashboard.js で再生成してコミット。
- 控え: `git stash list` の `vesper-42 generated data before merge`（不要なら後でオーナー判断で削除）。
- 残り: push はオーナー操作（loc_* も公開される）。settings.json / settings.local.json は未コミットのまま。

- 追記: オーナーが push 実施（13689bb..f59c745）。これより上の「未push」「push 判断待ち」は解消。本番ページの表示は未確認。

## 2026-12-05 ゲーム開発ツール20選の KB 登録（Claude Code）
- 変更: 記事 2026120501 を追加（bookmarks.json・notebooklm_sources・ダッシュボード再生成、計807件）。score 85 は手動設定。隔離 20261205-194821-local-pasted（NO_FLAGS）。vault 承認・MCP 導入はしていない。
- 確認: search_kb で主要名がヒット、test_search_kb_baseline 12/0。紹介内容は未検証。
- 戻し方: コミット前なら該当 md と bookmarks.json の該当要素を削除し generate_dashboard.js を再実行。
- 追記: オーナー指示でコミット。戻し方は `git revert <hash>`。
- 次回: push はオーナー指示後。push 前に fetch して自動同期分を merge（12-04 と同じ手順）。作業用の data/backups/register_20261205.js と paste_gamedev_20261205.md は gitignore 配下に残置。

## 2026-12-05 セッション終了時の引き継ぎ（Claude Code）
- 状態: コミット fa82e74（main）。push 未実施。この引き継ぎ追記（WIP.md・STATE.md）は未コミット。
- テスト: test_search_kb_baseline 12/0（記事登録後）。他のテストは未実行。
- 検索: 「Godot AI」では 2026120501 が7番目（--limit 5 では出ない）。「Godot MCP」は2番目。
- 未完了: 未取り込みスキル（20選の 1,3,4,5,6,17 と 2 の残り）は使う時に検品。MCP 等の導入は未判断。
- 再開手順: STATE.md → この節 → `git status --short` → push するなら `git fetch` → 差分確認 → merge → オーナー承認後に push。
- 未コミットの .claude/settings.json・settings.local.json は本セッションの作業前からの変更（未対応）。

## 2026-12-07 chimera_meld UI/UX 提案書（Claude Code vesper-bc）
- 依頼: Godot 側セッション(godot-mvp-boilerplate-8a)からの引き継ぎ。読み取りと提案のみ。Godot_MVP_Boilerplate は未変更・未起動。
- 成果物: docs/REPORT_chimera_meld_ui_2026-12-07.md（未コミット）。KB feedback 3件を記録（data/kb_feedback.json）。
- 戻し方: 提案書ファイルの削除と、この節・STATE.md の該当行の取り消し。
- 次回: ユーザーの回答待ち（完成の定義／core/ui 日本語化の再開／項目1・2・3・5の実装可否）。

## 2026-12-07 22:24 セッション終了時の引き継ぎ（Claude Code vesper-bc）
- Godot 側の状況（読み取りで確認）: 提案の項目1・2・3・5・8と6の一部（ダメージ数字の一本化）は実装済み・未コミット。テスト結果は Godot 側の pdm_report.md §19 の記載で、こちらでは再実行していない。上の節の「ユーザーの回答待ち」は解消。
- 提案書の訂正2件: 素材は約8.4MB→約3.6MB。角丸6への統一は撤回。
- 見た目の評価（画面の目視）: ドット絵はほぼキメラの絵だけ。候補順は ①枠・ボタン・牌のドット風 ②見出し・数字のドット書体（書体の収録範囲と利用条件は TODO_VERIFY） ③絵の種類追加（現在32px・3種） ④タイトル・結果・UPGRADES（core/ の承認が必要）。①②を準備画面で試すのを推奨し、ユーザーの判断待ち。
- Godot 側の確認事項: 計画では触らないとした project.godot・export_presets.cfg に未コミット差分がある（理由は未確認）。
- テスト: このセッションはコード変更なし・テスト未実行。
- 未コミット: docs/REPORT_chimera_meld_ui_2026-12-07.md、WIP.md、STATE.md、data/kb_feedback.json。.claude/settings*.json は本セッション前からの変更（未対応）。
- 再開手順: STATE.md → この節 → 提案書。実装は Godot 側セッションの担当（Vesper は読み取りと提案のみ）。

## 2026-12-09 Shorts 台本スキル草案 v0.2（Claude Code）
- 方針（オーナー決定）: claude-youtube リポは破棄（構造アイデアのみ採用）。草案は `docs/drafts/shorts-jp/` のまま留め、skill-inspector 回送・vault 登録・新規10本の制作はしない。vault 登録は Ch3 バックテストの校正後。
- 変更（すべて docs/drafts/shorts-jp/、未コミット・未追跡）: SKILL.md（入口を「チャンネル（既定ch3）＋お題」に簡略化。顔出し・実績・尺は profile から自動適用）、references/profile_ch3.md・backtest_ch3.md を新規、sub-skills/hook・structure・review と references/evidence.md に Ch3 実測を追記。
- 実測（Ch3 d3≥1,200 の12本。台本JSON÷YouTube尺）: 6.1〜8.9字/秒（中央7.0）。KB の3〜4字/秒の約2倍。画像間隔 2.3〜3.2秒（6枚固定）。冒頭は疑問・もし型 9／数値断定型 3。
- バックテスト（伸びた5本 vs 伸びなかった5本、d3 1,200以上 vs 600未満）: 合格率 94% vs 75%。弁別したのは項目1（冒頭）・2（1メッセージ）のみで、どちらも主観採点・非盲検・n=5対5。項目3・5・7は弁別せず。
- 未確認: TTS 速度（ハチドリ動画の生成スクリプトで 1.5 を確認。`viewer_experience.md` は 1.10〜1.12 と記載し食い違う）、台本ドラフトと最終音声の一致。Ch3 の CTR・インプレッションは記録なし。
- 読み取りのみ: 兄弟プロジェクト（AI生成動画・画像マネタイズ案）は書き換えていない。作業用スクリプトはスクラッチパッド（ワークスペース外の一時領域）。
- 戻し方: `docs/drafts/shorts-jp/` を削除（未追跡）。STATE.md・この節は取り消し。
- 次回課題: ①未公開の予約9本を公開前に採点して記録し、d3 が出たら答え合わせ（標本外検証）。②項目1の機械版（冒頭1文に「？」か「もし」）の検証。③TTS速度の確認。④Ch1・Ch2 のプロファイル作成。⑤上記後に skill-inspector 回送→vault 登録をオーナーへ相談。

## 2026-12-09 予約9本の事前採点（Claude Code）
- 追加: docs/drafts/shorts-jp/references/prediction_ch3_20261209.md（未追跡）。9本を7項目＋機械版①で採点し、予測P1〜P3を再生数を見る前に固定。計4〜7点。
- 注意: 12-05〜12-09公開予定の4本は採点時点で公開済みの可能性あり（台帳12-04止まり）。再生数は未確認・未参照。
- 次回: 12-13+3日以降に kpi_windows.csv の d3 で答え合わせし、同ファイル末尾に追記。戻し方はファイル削除。

## 2026-12-09 六花への報告書・コミット状況（Claude Code）
- 上の2節の変更は `ee11af4` でコミット済み（未 push。push はオーナー承認後）。「未コミット・未追跡」の記述は古い。
- 追加: `docs/REPORT_to_rikka_2026-12-09.md`（Shorts 草案の結論・Ch3実測・バックテスト・予約9本の事前採点・未解決5点）。未コミット。六花フォルダ（ワークスペース外）には置いていない。提出は WORKLOG.md への転記か、六花側のパス指定が必要。
- 戻し方: 報告書ファイルを削除。草案本体は `git revert ee11af4`。

## 2026-12-14 ゲーム演出レシピ集の草案（Claude Code）
- 依頼: 画面録画2本（ゲーム演出・パーツ分け）の演出を、どのゲームにも転用できる形に整理。
- 成果物: docs/drafts/game-juice/README.md（コミット済み・未push）。KB feedback 2件を data/kb_feedback.json に記録。第三者のフレーム画像はリポジトリに入れていない。
- 未確認: 投稿URL、音、ヒットストップの有無、他ジャンルでの効果（実プレイ未検証）。
- 戻し方: docs/drafts/game-juice/ の削除と、この節・STATE.md の該当行の取り消し。
- 次回: ノウハウ集への転記 / KB・vault 登録の要否をユーザーに確認。ゲームが決まれば「0. 埋める欄」から適用。
- 追記: ユーザー承認を得て、Sorted_03_Web制作・デザイン/ノウハウ・テクニックまとめ.md の末尾に「## 7. ゲーム演出」を追加。戻し方はその節の削除。

## 2026-12-14 22:47 セッション終了時の引き継ぎ（Claude Code）
- 完了: 演出レシピ集を作成し `ce71c62` でコミット（4ファイル）。ノウハウ集への §7 転記も完了（上の節の「次回: 転記の確認」は解消）。
- テスト: ドキュメントのみの変更で未実行。確認したのはレシピ集へのリンク先の存在とコミット対象の4ファイル。
- 未完了: KB・vault 登録の要否（未確認・未実施）。ゲームは未定で、実プレイでの検証もしていない。
- 未 push: main は origin より4コミット先行（push はオーナー承認後）。
- 未コミット: この節、.claude/settings*.json（以前からの変更）、docs/REPORT_chimera_meld_ui_2026-12-07.md、docs/REPORT_to_rikka_2026-12-09.md。
- 再開手順: STATE.md → この節 → docs/drafts/game-juice/README.md。ゲームが決まったら「0. ゲームごとに埋める欄」から始め、最初は R1〜R4。

## 2026-12-14 GIGAZINE 2記事の KB 登録（Claude Code）
- 経緯: オーナー提示の5記事を評価し、一任を受けて2本を登録（Amber Eye＝loc_20261214_8b0a401c31、Subway Legibility＝loc_20261214_4aa761af7f）。残り3本（インディー1年目・Civ開発史・Game*Spark紹介）は見送り。
- 事前作業: origin/main の自動同期11コミットを merge（46dc70a）。bookmarks.json はID統合、index/master は再生成。
- 確認: 計815件、search_kb で2件がヒット、test_search_kb_baseline 12/0。
- 未確認: stfj.net の講演ページは証明書期限切れで開けず、GIGAZINE の記述のみ。score 82/80 は手動設定。
- 戻し方: 登録コミットを `git revert <hash>`。作業用 data/backups/register_20261214.js は gitignore 配下。
- 次回: push はオーナー指示後。
- 追記: オーナーが `git push origin main` を実行（c699200..0c85c90、未push分6コミット）。上記の「未push」は解消。

## 2026-12-14 Shorts 草案を Git 管理から除外（Claude Code）
- 理由: 公開リポジトリに Ch3 の実測値・動画ID・仮説が載るため。オーナー一任で実施。
- 変更: `git rm -r --cached docs/drafts/shorts-jp` と .gitignore 追記。手元のファイルは保持（今後の変更は版管理されない）。過去の履歴には残る。WIP.md・STATE.md の要約記述は残置。
- 戻し方: 該当コミットを `git revert`。
- 追記: オーナーが push（0c85c90..e881970）。origin/main の最新版から草案が消えたことを確認。

## 2026-12-14 23:30 セッション終了時の引き継ぎ（Claude Code）
- 状態: main は origin と一致（e881970）。2記事の登録と Shorts 草案の除外は push 済み。本番ダッシュボードの表示は未確認。
- テスト: test_search_kb_baseline 12/0（2記事の登録後）。他のテストは未実行。
- 未コミット: WIP.md・STATE.md（この引き継ぎ）、data/kb_feedback.json、.claude/settings*.json（本セッション前からの変更）、docs/REPORT_*.md 2件（未追跡）。WIP.md をコミットして push すると公開される。
- 判断待ち: 過去の Git 履歴に残る Shorts 草案を消すか（書き換えと強制 push。承認が必要）。20選記事の原文掲載をそのままにするか。
- 次回: ① 2026-12-16 以降に Shorts 予約9本の d3 答え合わせ（docs/drafts/shorts-jp/references/prediction_ch3_20261209.md、ローカル専用）。② 本番ページで2記事の表示確認。
- 再開手順: STATE.md → この節 → `git status --short` → `git fetch`。

## 2026-12-14 23:52 ゲーム相談と他作品の仕組み分析（Claude Code）
- 依頼: ゲーム案への意見と、ブラウザゲーム『魔王軍採用録』の面白さの言語化。
- 完了: `docs/ANALYSIS_maougun_saiyouroku_2026-12-14.md`（1日の流れと待ちの重なり／費用・収入の表／仕掛けと試作の確認項目）。材料は録画1本を5秒おきに確認。数値は読取・導出・推定を区別し、排出率と遠征の成功計算式は TODO_VERIFY。
- テスト: 文書のみの追加で未実行。ゲーム内容は実プレイしていない。
- 新作案: 流用元を使った2案を提示し、オーナーが却下。新しい案は未着手（どんな役で何をするゲームがよいかの手がかり待ち）。
- 公開に関する注意: このリポジトリは公開。分析書は未追跡のままで、コミットして push すると公開される（他者の作品の分析を含む）。
- 戻し方: 分析書のファイルを削除し、この節と STATE.md の該当行を取り消す。
- 再開手順: STATE.md → この節 → 分析書の「3.」。

### 追記: note記事の素材（2026-12-14）
- 作成: `docs/NOTE_material_maougun_saiyouroku_2026-12-14.md`。分析書には77日目の★5二体の行を追記。
- 未確認: 制作者名、スクショ掲載条件、URLがオーナーの遊んだものと同じか、公開ページでゲームが動くか。
- テストなし（文書のみ）。戻し方: 素材ファイルを削除し、STATE.md の該当記述を戻す。
- 次: オーナーが上の未確認を確かめてから原稿化。
- 訂正: 「73日目」としていた場面は76日目の読み違い（ドット字の6と3）。素材と分析書の両方を直した。
- 原稿化の前に決めること: 妻の話を載せるか／想定読者は遊ぶ人か作る人か（上の未確認事項と合わせてオーナー回答待ち）。
- 再開手順: 素材ファイルの「0. 公開前に確認すること」→ 回答を反映 → 原稿を書く。

## 2026-12-15 スキル現状の確認と vesper-kb description の統一（Claude Code）
- 変更: `templates/vesper_kb_skill.md` の description を `~/.claude/skills/vesper-kb/SKILL.md` の短文に合わせた（差分一致を確認）。テストは未実行（説明文のみ）。
- 未実施: `scripts/install_skills.js`（ワークスペース外への書き込み）とコミット。Gemini 配布先は長文のまま。
- 戻し方: `git checkout -- templates/vesper_kb_skill.md`。

### 追記: 公式プラグイン導入（2026-12-15）
- 方針: 公式は積極採用、サードパーティは安全確認後（メモリ skill-adoption-policy）。
- オーナーが user スコープで導入: frontend-design / session-report / playground（@claude-plugins-official）。読み込み後の動作は未確認。
- 戻し方: `claude plugin uninstall <name>@claude-plugins-official`。
- 未決: Organ Poker 側の frontend-design 重複（project スコープ）を外すか。安全確認済みサードパーティを参照資料に留めるか、有効なスキルにするか。
- 回答（2026-12-15）: 安全確認を通ったサードパーティは有効なスキルにしたい（route C、QUESTIONS #16）。未実装。
- 調査: intake_scan.js は有効化向けの検査（allowed-tools・hooks・本文の !`cmd`）がない。vault 10件は REVIEW のため現行の昇格条件では0件。reanimate は scripts 本体が未取得。arjun988 は SKILL.md 73個。
- 次: 導入先と合格基準の回答後、planner → generator → evaluator。
- Organ Poker の重複版 frontend-design はオーナーがアンインストール（解決）。同リポジトリの .claude/settings.json の変更は未コミット。

### 追記: 承認済みスキルの有効化 CLI（2026-12-15・QUESTIONS #16）
- 追加: `scripts/skill_activate.js`、`scripts/lib/skill_activate.js`、`scripts/test_skill_activate.js`、`docs/skill_activation_manual_check.md`、`docs/skill_trials.md`、`.claude/plans/skill-activation-phase5.md`、`.gitignore`（台帳を除外）。すべて未コミット。
- 検証: 独立評価 NEEDS_REVISION → 修正 → 再評価 PASS。新テスト 265 PASS / 0 FAIL、回帰5本 exit 0。実端末の手動確認は未実施（初回導入で兼ねる）。
- ワークスペース外: 共通 `~/.claude/CLAUDE.md` に §7（スキルの自動利用と提案）を追記（オーナー承認）。戻し方は §7 の削除。
- 残り（LOW）: 既存スキルの name がフロー記法・全体字下げ等の作為的な形だと重複を検出しない。追記成功後のロック削除失敗でロックが残る。
- 戻し方: 上記の追加ファイルは未追跡。`.gitignore` は差分の該当行を戻す。導入済みスキルは `uninstall`。
- 次: オーナーが game-feel / game-ui-basics / godot-signals-groups を猫の手も借りてNTR と Godot_MVP_Boilerplate に導入 → `docs/skill_trials.md` に開始日と見直し日（2週間後）を記入。
- 2026-12-15: オーナーが実端末で6件（3スキル×2プロジェクト）を導入。`status` は全件 ok。手動確認の項目1は合格、2〜6は未実施。見直し日 2026-12-29。
- 2026-12-15: 夜間ループ（nightly-run）に試用スキルは入らない見込み。作業コピーは HEAD から作り、skills は複製しない。HEAD に nightly-run があるため本体側へのフォールバックも起きない（スクリプトと公式ドキュメントで確認、実行はしていない）。3件をコミットしないことが条件。
- 2026-12-15: オーナーの `/skills` 表示で3件が project スキルとして読み込まれていることを確認（片方のプロジェクト。表示内容から猫の手側と推定）。手動確認の項目3は合格。

### 追記: wrap-up（2026-12-15）
- コミット: 有効化 CLI 一式は `9b2a935`（未push）。上の「すべて未コミット」は旧状態。`docs/skill_trials.md` はプロジェクト名を含むため未追跡のまま（公開リポジトリ）。
- 猫の手も借りてNTR: CLAUDE.md の4コマンド（verify-data-schema / run-autopilot / gdscript-lint / godot-playbook）は `.agents/skills/` に実在（Git 管理下）。Claude Code は読み込まないため `/` で呼べない。CLAUDE.md から消さない。
- 提案: `.agents/skills` は移動せず、`.claude/skills/<名前>/SKILL.md` に参照1行の入口を4件作る。依頼文はオーナーに渡した。wrap-up 時点で未作成。手順書の中身と現行コードの一致は未確認。
- 次回の開始手順: ①同プロジェクトで `/skills` に4件が出るか確認 ②2026-12-29 以降、試用3件×2の継続可否を聞いて `docs/skill_trials.md` の判定欄へ記入。
- 未コミット: STATE.md / WIP.md / QUESTIONS.md / templates/vesper_kb_skill.md（戻し方は各 `git checkout -- <file>`。STATE/WIP/QUESTIONS は本日分以外が無いか差分を確認してから）。

## 2026-12-15 猫の手じっくりver. への引き継ぎ
- note記事の原稿化は保留（オーナー指示）。
- 作成: `猫の手も借りてNTR/docs/jikkuri_handoff.md`（未コミット。コードは変更なし）。戻し方: このファイルを削除するだけ。
- 次回: 猫の手フォルダのセッションで引き継ぎ書を読み、計画から始める。2版の持ち方は「相手方のセッションで決定済み」（内容は未確認）。
- 2026-12-15 追記: 2セッションの批判的すり合わせ完了。合意案とオーナー判断待ち4件は `猫の手も借りてNTR/docs/jikkuri_handoff.md`（猫の手側が管理）。参考文は `docs/REFERENCE_maougun_saiyouroku_owner_2026-12-15.md`（未追跡）。実装はオーナー指示待ち。
- 2026-12-15: オーナーが「2エージェントの合意内容は一任」と回答。判断待ち4件は推奨どおりとして猫の手側へ伝達。実装は猫の手セッション側。

## 2026-12-15 猫の手じっくりver. 段階1の了承と画面改善案のレビュー
- 段階1（5日の試作）: 猫の手側が検査合格と報告。合意文から変えた2点（足止めは会話で増える警戒だけ抑える／朝の条件違反の警戒 5→10）を了承。根拠は `猫の手も借りてNTR/docs/jikkuri_handoff.md` のボット結果で、こちらでは再実行していない。
- 残課題として依頼: 寝坊の抽選で勝率が偏る（寝坊なし94%／あり44%、考えて遊ぶ方針）。段階2の前に直す。
- 画面改善案のレビューを返信（コード `scripts/jikkuri/jikkuri_screen.gd` / `jikkuri_state.gd` と `data/jikkuri/*.json` を読んだ。画面は未確認）。主な指摘: 「欲情+10未満は空振りで警戒+10・猫1匹休み」が画面のどこにも無い／余裕を「あと15」で出す／配置中に条件違反を予告／本番は選ぶ前に○×／列の効果は hover だけにしない／帯は ui-three-reads.md の既存ゲージ2本と同扱い（解釈は推測）。
- 猫の手側が採用して実装に入ると返答。既読フラグは settings.cfg に置く。
- このリポジトリの変更: `docs/REFERENCE_maougun_saiyouroku_owner_2026-12-15.md` 追記（未追跡）。ゲームコード・テスト・コミット・push は無し。
- 次回: 猫の手側の実装後、オーナーの試遊で「帯の要否」「初見で進め方が分かるか」を確認。戻し方は docs の追記分を消すだけ。

## 2026-12-23 Shorts 草案の答え合わせ（Claude Code）
- 予約9本の事前採点と d3 再生数を照合。順位相関 0.12（n=9、1本除くと -0.28〜0.36）。P1 は支持できず、P2 は形式差と切り分けられない、P3 は当たり（d3≥1,200 は1本）。vault 登録には進まない。
- 変更: `docs/drafts/shorts-jp/` の prediction・backtest に結果を追記、SKILL.md に注意書き1行（いずれも Git 管理外）、STATE.md を更新。kpi_windows.csv は読み取りのみ。
- 戻し方: 追記した節と注意書きの行を削除する（Git では戻せない）。
- 次: 草案は参考のまま保持。伸びの要因を探すなら、台本の体裁以外（題材・題名）を事前予測してから検証する（未着手）。

## 2026-12-23 残タスクの整理と外れ記録の追加（Claude Code・オーナー一任）
- `templates/vesper_librarian_agent_{claude,agy}.md` に、明らかな検索ノイズを `feedback --miss` で記録する手順を追加。`install_skills.js` は未実行なので、配布先の司書にはまだ反映されていない。
- `.claude/settings.json` の重複した Edit deny 3件を削除（ルールの内容は同じ）。`settings.local.json` の差分は未コミットのまま。
- 記録類をコミットし、origin/main を merge。push はしていない。未追跡の docs 6件は公開判断待ちで含めない。
- 戻し方: 該当コミットを `git revert`。

## 2026-12-23 一任された判断（Claude Code）
- 未追跡の docs 6件は公開しない（手元に残し、コミットしない）。
- `.claude/settings.local.json` は許可を絞った現状を採用してコミット。
- 試用スキルの継続判断は 12-29 以降のセッションで行う（基準は `docs/skill_trials.md`、ローカルのみ）。
- 有効化 CLI の手動確認: 項目2は合格（非TTYは終了コード2、作成ファイルなし）。項目4〜6は省略＝実端末では未確認。
- 本番ページ: 834件読み込み・コンソールエラーなしを確認。
- 戻し方: 該当コミットを `git revert`。push はしていない。

## 2026-12-23 wrap-up（Claude Code）
- 完了: 現状確認、Shorts 答え合わせ、origin merge と push（f5c4ab9）、司書の `--miss` 手順追加と配布、deny 重複の削除、本番ページ確認、手動確認の項目2。
- 検証: merge 後に JSON 2件の読み込みと知見検索が成功。テストスイートは実行していない（コードの変更なし）。
- 別セッション `ntr-92`・`ai-ff` に、司書の役割と未完了タスク着手の伝言を送付。返信は受けていない。
- 訂正: 猫の手の `.claude/skills` 入口4件は作成済み（14406d7）。「834件すべて未読」は誤りで、既読はブラウザ側に保存。
- 未完了: 試用スキルの判定（12-29 以降）。ローカルコミット1件と本節・STATE.md が未 push。
- 再開手順: STATE.md → 本節 → `git fetch` で origin との差を確認 → 12-29 以降なら `docs/skill_trials.md`。

## 2026-12-28 コンテキストファイルの整理（Claude Code）
- `docs/lessons.md` は今後のルールのみにし、本文は `docs/lessons_detail.md` へ退避。開始時の必読から外し「コードやデータを変える前に読む」に変更。
- `CLAUDE.md` の読む順を整理、`GEMINI.md` の完了済み Current Mission を削除、`memorize-lesson` を新形式に合わせた。
- 2026-11 以前の WIP を `docs/archive/WIP_until_2026-11.md` へ移動。サイズ確認は `node scripts/check_context_size.js`（hook は未登録）。
- 根拠にした KB 記事: 1843184954 / 1702129687 / 1702129688。
- 戻し方: 該当コミットを revert。WIP は `.claude/backups/20261228/` に変更前の控え。
- 次回: 上限超過が見逃されるようなら hook 化を検討する。

## 2026-12-28 wrap-up（Claude Code）
- 完了: コンテキストファイルの整理（a0c9c61 / 65a965b）、WIP と archive のコミット（3642502）。
- 完了: 六花デジタルスタジオ側へ同じ整理を依頼し、結果を読み取り専用で確認（重大な問題なし）。ROADMAP を開く条件の追加は反映済みと報告あり（こちらでは未確認）。AGENTS の外部書き込み禁止と許可リストの食い違いは、六花側でオーナー確認中。
- 検証: 整理後のサイズ確認は超過なし。テストスイートは実行していない（`package.json` に test なし）。指示の効きへの効果は未計測で、新しい読み順は新規セッションで未試行。
- 未コミット: `WIP.md`（本節）、`STATE.md`、`data/kb_feedback.json`。上の3コミットは未 push。
- 未完了: 試用スキルの判定（12-29 以降、`docs/skill_trials.md`）。`.claude/backups/` は不要になれば削除。
- 再開手順: `STATE.md` → `git log --oneline -10` → 12-29 以降なら `docs/skill_trials.md`。

## 2026-12-28 Raindrop 未登録分の取り込み（Claude Code）
- origin/main を merge 後、`node scripts/sync.js 27` で27件を取り込み（836→863件、エラー0）。コミット済み・未push。
- 戻し方: `data/bookmarks.json`・`data/notebooklm_master.md`・`index.html` を HEAD に戻し、未追跡の 19813* の md 27件を外す。
- 799件（500件より古い範囲、主に2026-01〜03、bookmarks.json の履歴にない）は取り込まないと決定（2026-12-28、技術判断の一任による）。理由: 古いAI情報が多く検索ノイズになる、処理3時間以上とAPI消費。必要なら後から取り込める（`MAX_SCAN_PAGES` の拡張が必要）。

## 2026-12-28 非公開置き場と参考一覧（Claude Code）
- `private_knowhow/`（Git管理外）を追加。`scripts/export_references.js` で Raindrop の該当コレクションをそこへ書き出す。
- 確認: コレクション未作成の場合の表示と整形関数のみ。実データでは未実行。
- 戻し方: 該当コミットを revert。

## 2026-12-28 wrap-up 2（Claude Code）
- 完了: 取り込み分を push（fb16a9a、オーナー実行）。Raindrop の参考用コレクションを作成し、書き出しを空の状態で確認。Gemini の定時実行の出力が Gmail から読めることを確認。`private_knowhow/` に各セッションの書き込みが始まった。
- 検証: コンテキストサイズ確認のみ（テストスイートなし）。本番ページの表示は未確認。参考書き出しの項目ありの実行は未確認。
- 未完了: `private_knowhow/` を Google ドライブ（非公開）へ控える（秘密情報がないか確認してから）。12-29 以降の試用スキル判定。未 push の docs コミットは次の機会に。
- 再開手順: `STATE.md` → `git status -sb` → 上の未完了。

## 2026-12-28 デザインスキル紹介2本の取り込み（Claude Code）
- 変更: 記事 2026122801（10選）・2026122802（脱AI感5選）を追加（計865件、score 80 は手動）。origin/main の自動同期1件を merge。
- 検品（いずれも未承認・未導入。隔離は data/quarantine/20261228-*、スキルのフォルダ単位の結果）:
  - MengTo no-ai-design-slop: REVIEW／検品役 A。report.md 作成済み（20261228-143152）。承認はオーナー。
  - samber frontend-design-deslop: BLOCK_RECOMMEND（high は eval_methodology への誤検知とみられる）。承認CLIは拒否する仕様。
  - ui-ux-pro-max: REVIEW／A。中核の scripts と CSV が未取得で、取り込めるのは文書3件だけ。
  - Hallmark: BLOCK_RECOMMEND／reject（未検査の .mjs 実行、フック追加、外部API）。
  - taste-skill: BLOCK_RECOMMEND／reject（Stop フックで未検査の gate.mjs を自動実行）。機械判定はこのフックを数えていない。
- 4hands.dev/tactile-design は HTTP 402 で未確認。
- 確認: test_search_kb_baseline 12/0。
- 戻し方: 本コミットを `git revert`。
- 次回: 承認の要否。frontmatter のフックを scan が検出できるようにする改修は提案のみ。
- 追記: オーナーが 20261228-143152-MengTo-Skills を承認（route A、vault 登録）。プロジェクトへの導入はしていない。取り消しは `node scripts/skill_approve.js revoke <vault-id>`。

## 2026-12-28 wrap-up 3（Claude Code）
- 完了: デザインスキル紹介2本を記事登録（計865件、df5343c）。スキルを検品し、MengTo no-ai-design-slop をオーナーが vault に承認（c997add）。
- 検証: test_search_kb_baseline 12/0（記事登録後）。vault は「no-ai-design-slop」で検索ヒット。「AIっぽいデザイン」では上位5件の表示に出ない（承認時に日本語キーワードなし）。他のテストと本番ページ表示は未確認。
- 未完了: 手元コミットの push（オーナー）。vault の annotate（任意）。プロジェクトへの導入（希望が出たら）。scan が frontmatter のフックを検出していない（taste-skill で確認。改修は未着手）。
- 再開手順: `STATE.md` → `git status -sb` → `git fetch` → 上の未完了。12-29 以降は `docs/skill_trials.md` の試用判定。

## 2026-12-28 動画制作リポジトリ16選の取り込み（Claude Code）
- 記事 2026122803 を登録（計866件）。16件の実在を gh api で確認。test_search_kb_baseline 12/0。
- 検品: まとめて取った3件（gsap-skills 全体・remotion-best-practices・hyperframes）は BLOCK_RECOMMEND。指摘は抜粋上は誤検知に見えるが承認不可のまま。
- 単体で取り直した6件は承認可: gsap-core / gsap-timeline（NO_FLAGS）/ gsap-scrolltrigger は検品ルート A。remotion-create / captions / render は検品ルート C（実行手順。パッケージ取得あり）。report.md は `data/quarantine/20261228-1440*`。
- gsap-scrolltrigger の横スクロール例に誤り（235行 `Max.max`）。
- 未完了: オーナーの承認判断。HyperFrames は未承認（単体の小分けは未実施）。
- 追記: オーナーが gsap-core / gsap-timeline / gsap-scrolltrigger の3件を承認（route A、vault 登録）。Remotion 3件は未承認（動画を作り始める時に判断）。
- 追記: オーナーが push 済み（d49c4e6..6f07788）。

## 2026-12-28 wrap-up 4（Claude Code）
- 完了: 動画制作16選を記事登録（計866件）、GSAP の3件をオーナーが承認、6f07788 まで push 済み。
- 検証: test_search_kb_baseline 12/0（記事登録後）。vault は「GSAP スクロール連動」で gsap-scrolltrigger がヒット。pages の公開処理（wrap-up 時点）: completed success 6f07788。本番ページの表示は未確認。
- 未完了: 記録コミットの push（次の push に同梱でよい）。Remotion 3件の承認判断（動画を作り始める時）。GSAP のプロジェクト導入（希望が出たら）。scan の frontmatter フック検出（未着手）。
- 再開手順: `STATE.md` → `git status -sb` → `git fetch`。12-29 以降は `docs/skill_trials.md` の試用判定。

## 2026-12-28 ゲーム制作リポジトリ16選の取り込み
- 記事 2026122804 を登録（計867件）。16件の実在とライセンスを gh api で確認。ツール本体の取得・導入はしていない。
- Phaser 公式スキル3件を隔離・検品（未承認）: 163122 phaser4-core（REVIEW、検品役は route C）、163124 game-setup-and-config（NO_FLAGS、同 C）、163125 scenes（NO_FLAGS、同 A）。ID の接頭は 20261228-、末尾は -phaserjs-phaser。残り30件は未取得。
- 検証: test_search_kb_baseline 12/0、search_kb でヒット。本番ページ表示は未確認。push していない。
- 戻し方: コミット ffbc970 を revert（push はオーナー承認）。
- 追記: オーナーが 163125 scenes を承認（route=A、NO_FLAGS、list で active、「Phaser シーン管理」で検索ヒット）。163122・163124 は未承認。
- 追記: オーナーが 163124 game-setup-and-config も承認（route=A、NO_FLAGS、list で active）。未承認は 163122 のみ。オーナーが push（6f07788..c6f55a7）。pages の公開処理: completed success c6f55a7。本番ページの表示は未確認。

## 2026-12-28 wrap-up 5
- 完了: 記事 2026122804（計867件）、Phaser スキル2件（163124・163125）の承認、push（c6f55a7、公開処理は success）。
- 検証: test_search_kb_baseline 12/0（記事登録後）。本番ページの表示は未確認。他のテストは未実行。
- 残り: phaser4-core（20261228-163122、REVIEW=外部CDNの案内、検品役は route C）と Remotion 3件は未承認で、使う時に判断。手元の記録コミットは次の push に含める。
- 次回: `STATE.md` を読む。12-29 以降は `docs/skill_trials.md` の試用スキルを使用記録で判定する。

## 2026-12-28 便利なサイト一覧をページに追加
- `docs/useful_sites.md`（31件）から `sites.html` を生成し、記事 2026122805（868件）の「記事を読む」で開く形にした。`.nojekyll` のため `.md` は素の文字表示になるので HTML にした。
- 一覧は手動更新（自動で追記されない）。生成スクリプトはセッションの一時領域のみ。
- 検証: test_search_kb_baseline 12/0、検索「便利サイト」でヒット、リンク31件。本番表示は push 後に確認。
- 戻し方: このコミットを `git revert`。

## 2026-12-31 試用スキルの継続判断（Claude Code）
- 完了: 6件を判定。NTR の game-feel・game-ui-basics は継続、NTR の godot-signals-groups と Godot_MVP_Boilerplate の3件は 2027-01-12 まで延長。
- 根拠: Claude Code の会話記録（12-15 以降）。他の AI ツールの利用は未確認。
- 戻し方: STATE.md と WIP.md は `git restore`。docs/skill_trials.md は未追跡なので手で戻す。
- 次回: 01-12 以降に再判定。記録がなければ中止（uninstall はオーナー）。

## 2026-12-31 wrap-up（Claude Code）
- 検証: `check_context_size.js` は終了コード0（超過なし）。変更は記録のみで、テストは未実行。
- 未完了: STATE.md と WIP.md の記録は未コミット。
- 再開手順: `STATE.md` → `git status -sb` → `git fetch`。01-12 以降に `docs/skill_trials.md` の延長4件を再判定。

## 2027-01-01 wrap-up（Claude Code・広報セッション経由のオーナー依頼）
- 確認: `git fetch` 後、origin/main が自動同期の3コミット分先行（2cb7b2e, 41d67b9, eb9753f）。取り込みはオーナー未回答のため未実施。
- 記録のみの変更。テストは未実行。push はしていない。
- 再開手順: `STATE.md` → `git status -sb` → `git merge origin/main`。

## 2027-01-01 自動同期の取り込み（Claude Code・オーナー依頼）
- origin/main の自動同期4コミット（〜5571bb1）を衝突なしでマージ。変更は index.html と data/notebooklm_master.md。868件は変わらず。
- テストは未実行。push はしていない（ローカルが先行）。戻し方: 新しいコミットで対応（履歴は書き換えない）。
- 次回: push はオーナー実行。上の「取り込みは未実施」は解消。
