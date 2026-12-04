# AI Lessons & Design Decisions

このファイルは、AIが過去のセッションで学んだエラーの解決策や設計判断を記録し、同じミスを繰り返さないための「外部記憶」です。
AIはタスク開始前に必ずこの内容を確認してください。

## 記録テンプレート
新しい知見を追加する際は、以下のフォーマットを使用すること：

```markdown
### [YYYY-MM-DD] 事象の短いタイトル
- **発生した事象**: （何が起きたか、どのようなエラーが出たか）
- **根本原因**: （なぜそれが起きたか、技術的・論理的な理由）
- **解決策・パターン**: （どのように解決したか、再利用可能なパターン）
- **今後のルール**: （今後、同様のケースで守るべき具体的なアクションや制約）
```

### [2026-12-02] Windows日本語パス環境での curl ファイル送信・Files API 411・同期 execFileSync テストデッドロックと省略URL混入の解消
- **発生した事象**:
  1. ローカルメディア取込テストで同一 Node.js プロセス内モックサーバに対し `execFileSync('curl', ...)` が90秒タイムアウトした。
  2. Gemini Files API の resumable start（空ボディ POST）で実機が `HTTP 411 (Length Required)` を返した。
  3. 画面録画 OCR で抽出した X URL に省略記号入り（`https://x.com/.../status/...`）が混入し、`new URL()` を通過して404リンクになった。
- **根本原因**: `execFileSync` がイベントループを塞ぎ同プロセス内 HTTP サーバの応答を止めること、Files API start にも JSON ボディ（`Content-Length`）が必須なこと、`new URL()` だけでは画面上の省略表記を弾けないこと。
- **解決策・パターン**: `os.tmpdir()` 配下の ASCII 作業ディレクトリで `curl -K -` ＋ `@file` 送信を行い（日本語パス回避）、Files API start は `{ file: { display_name } }` JSON を添付、`execFileSync` 系テストのモックサーバは `spawn` で別プロセス起動とした。また `normalizeExtractedUrl()` で `...` / `…` や ID 欠落 `/status/` を空文字へフォールバックさせた。
- **今後のルール**: 同期 `execFileSync` をテストする際のモックサーバは必ず別プロセス（`spawn`）で立てること。OCR/LLM 抽出 URL は `new URL()` だけでなく省略記号・ID 形式の妥当性まで検証すること。

### [2026-11-14] 高密度構造化Markdownパイプライン統合時のJSON破壊・APIハング・domain誤分類の解消
- **発生した事象**: 
  1. `scripts/sync.js` の `curl` 呼び出しにタイムアウトがなく、Gemini API（`gemini-flash-latest` / `gemini-3.8-flash` 等）が503高負荷・応答停止した際にバッチ処理が8分以上無期限ハングした。また `gemini-2.5-flash` は 404（新規利用終了）を返した。
  2. 長大記事（約29,000字・コードブロック多数）を `response_mime_type: "application/json"` のみで構造化抽出した際、JSON文字列エスケープ崩れ（`Expected ',' or '}' after property value in JSON`）が発生した。
  3. プロンプトに `domain` の境界基準がなかったため、Claude Code 解説記事が誤って `"youtube-script"` に分類され、見出し抽出でコードフェンス内の `#` 行も誤検出された。
- **根本原因**: `curl` に `--max-time` が未設定だったこと、`generationConfig` に `response_schema`（型・必須キー・enum制約）が指定されていなかったこと、および構造化出力をLLMに生のMarkdown文字列として直接書かせるのではなく「JSONスキーマ出力＋Node.js側アセンブル」とすべき設計要件の見落とし。
- **解決策・パターン**:
  1. **JSONスキーマ駆動＋安全なYAML組み立て（`scripts/structured_md.js`）**: Gemini API には `response_schema`（`domain` の `enum` 制約含む）で構造化JSONを強制出力させ、Node.js側で `JSON.stringify` を用いてYAMLフロントマター＋4セクションを安全に組み立てる（セクション4 `snippets` が空または「特になし」なら自動省略）。
  2. **原本自動バックアップと段階変換（`scripts/convert_structured.js`）**: 既存 `.md` を `data/backups/notebooklm_sources_raw/` へ自動退避し、ローカル抽出本文を15,000字まで利用して1記事1回のAPI呼び出しで変換。
  3. **通信保護とモデルフォールバック**: `curl` に `--connect-timeout 15 --max-time 45` を設定し、高速・安定な `gemini-flash-lite-latest` をプライマリ、エラー時（429/503/500/404/JSONパース失敗）に `gemini-flash-latest` へフォールバックリトライする構成にした。
  4. **下流互換とコードブロック除外**: `extractMdBody` でYAMLフロントマターと旧 `## 本文` 形式を統一抽出し、`search_kb.js` の `extractHeadings` では ```` ``` ```` 内をスキップするようにした。
- **今後のルール**: 外部APIを叩く `curl` には必ず `--connect-timeout` と `--max-time` を付与すること。構造化Markdown（YAMLフロントマター含む）をLLMで生成する際は、直接Markdown出力させず必ず `response_schema` 付きJSONとして受け取り、アプリ側でエスケープして組み立てること。

### [2026-11-14] 雑な指示からの自動コンテキスト補完と自律フィードバックの組み込み
- **発生した事象**: 「目的（KPI）・制約条件・技術スタック・現象」を毎回手動でフォーマット化して投げたり、採用・不採用の結果を人間が毎回司書へ報告する運用は、継続利用の認知負荷が高く破綻しやすい。
- **解決策・パターン**:
  1. **呼び出し側での自動前提補完（Auto-Prompt Expansion）**: `vesper-kb` スキル側に「ユーザーから雑な一言を受けたら、聞き返さず現在のプロジェクトファイルや対象成果物から『目的・KPI / 環境・制約 / 現象』を自動構造化して `vesper-librarian` へ渡す」ルールを実装。
  2. **司書側プリセット＋自動フィードバック**: `vesper-librarian` と `GEMINI.md` にショート動画台本（冒頭3秒離脱防止・音声合成前提）・Godot/ゲームUI（ゲームフィール・演出）・開発ハーネス用の自動推論プリセットを追加し、さらに処方箋の採用項目IDをメインエージェント側が自動で `feedback <ID> --useful` に記録するクローズドループとした。
- **今後のルール**: プロンプト設計や人間との運用フローを追加する際は「人間がテンプレートを覚えて手入力する必要がある項目」はすべて AI 側の自動抽出・自動記録へ吸収させること。

### [2026-11-14] 専属司書エージェント（`vesper-librarian`）によるコンテキスト分離（Agent-as-a-Tool）
- **発生した事象**: 他プロジェクトの作業セッション内で `vesper-kb` の検索・複数回リトライ・4,000字記事の精読を直接行うと、メインセッションのコンテキストウィンドウが検索ノイズで汚染され、推論精度やトークン効率が低下する懸念があった。また曖昧な悩みに対して単発のキーワード検索では取りこぼしが発生しやすかった。
- **根本原因**: 「知識検索・比較検討の試行錯誤」と「実制作・実装のコンテキスト」が同一セッション内に同居しており、レファレンス結果も構造化・圧縮されずに生の抜粋として流れ込んでいたため。
- **解決策・パターン**:
  1. **専属司書サブエージェントの分離**: Antigravity（`model: flash`, `subagent: true`）および Claude Code（`model: sonnet`, `tools: Bash, Read, Grep, Glob`）向けのグローバルサブエージェント `vesper-librarian` を定義し、`scripts/install_skills.js` で両環境へ一括配布できるようにした。
  2. **出力契約の厳格化（3点処方箋）**: 司書側は複数タグ・類義語への翻訳検索と精読を独立コンテキストで完結させ、返却値は **300〜500字の「①適用すべきルール（3行以内＋根拠記事ID） ②避けるべきNG行動 ③最小スニペット」** のみに制限し、生本文の持ち帰りを禁止した。
  3. **3つの呼び出し経路の統一**: サブエージェント委任、Headless CLI ワンショット（`claude -p`）、2画面並行の手動プロトタイピング（`GEMINI.md` の Librarian Mode）のいずれでも同じ出力契約・`feedback --useful` 学習ループ・`bookmarks.json` 未読保護が機能するよう統一した。
- **今後のルール**: 別プロジェクトから Vesper 知見を引く際は、メインエージェント自身で長文記事を読み漁らず、まず `vesper-librarian`（Antigravity では `Model: "flash"`）へ相談または敵対的レビューを委任し、処方箋だけを受け取ること。

### [2026-11-14] `vesper-kb` チェックリスト抽出（3世代スキーマ対応）と他プロジェクト知見還元・品質ゲート設計
- **経緯 / 課題**: 蓄積済みの高品質記事を他プロジェクトへ還元するワークフロー（Distill & Merge の4原則）および Generator-Verifier 分離による敵対的品質レビューを `vesper-kb` へ組み込む必要が生じた。また、`data/bookmarks.json` には「旧 `summary` 保持記事」「本文のみの軽量スキーマ記事」「新構造化スキーマ（`core_rule` / `anti_pattern`）記事」の3世代が混在していた。さらに、エージェント処理で記事の `status` を既読化すると人間オーナーの未読管理と衝突するリスクがあった。
- **解決策 / 原因**:
  1. `scripts/search_kb.js` に `checklist` コマンドを追加し、`core_rule`/`anti_pattern` → 構造化MDセクション → `article.summary` → `bodyText` 文候補抽出のフォールバック連鎖で全3世代から最小トークンで `Takeaway` と `Caution/NG` を抽出できるようにした。
  2. 本文スキャンで英語の `-ing`（`Building`, `settings`, `Engineering` 等）に `NG` が大文字小文字無視で誤爆する不具合をテスト時に検出し、`NG` を大文字限定＋英字境界チェック（`(?<![A-Za-z])NG(?![A-Za-z])`）へ修正して精度を確保した。
  3. `templates/vesper_kb_skill.md` に Generator-Verifier 品質ゲートと Distill & Merge 4原則（3段階分離・200行上限予算・作業フェーズ別フック注入・人間承認ゲート・フィードバック記録）を定義し、`bookmarks.json` の `status: unread` は一切変更せず `data/kb_feedback.json` に学習を分離記録する設計とした。
- **今後のルール**:
  - 日本語テキスト混在のキーワード抽出正規表現では、`NG` や英語短縮語に安易に `/i` フラグを当てず、ケース区別と前後英字境界（`(?<![A-Za-z])...(?![A-Za-z])`）を必須とし、実データに対してテスト実行して誤爆を潰すこと。
  - AI エージェントのナレッジ消費・採用状況は常に `data/kb_feedback.json` で管理し、`data/bookmarks.json` の `status`（人間の閲覧状態）は AI 側から書き換えないこと。

### [2026-11-14] ダッシュボードのタグフィルターの大文字小文字不一致と記事カード内タグの非インタラクティブ不具合
- **発生した事象**: ダッシュボード上部のタグボタンをクリックしても記事が正しく絞り込まれず（英字を含むタグで 0 件になる）、また各記事カード内のタグをクリックしても反応しなかった。
- **根本原因**:
  1. `templates/dashboard_template.html` の `updateDisplay()` で記事側タグ（`card.dataset.tags`）のみ `toLowerCase()` で小文字化しており、選択状態 `currentTag` を小文字化せずに `tags.includes(currentTag)` で比較していたため、大文字を含むタグ（例: `ClaudeCode`）が常に不一致になっていた。
  2. `scripts/generate_dashboard.js` の `generateCard()` で各記事内のタグが `<span>` 要素として出力されており、`onclick` ハンドラやボタン属性を持っていなかった。
- **解決策・パターン**:
  1. **比較値の双方向正規化**: `updateDisplay()`, `renderTags()`, `filterTag()` のすべてで `.toLowerCase().trim()` を統一し、大文字小文字を区別せず一致判定を行うよう修正。
  2. **カード内タグのボタン化とトグル UX**: 記事カードのタグを `<button type="button" data-tag="..." onclick="filterTag(...)" class="card-tag-btn ...">` に変更し、選択中タグのハイライト・再クリックでの解除・折りたたみ範囲外タグの自動表示を実装。
- **今後のルール**: フロントエンドのフィルター比較では比較対象双方の正規化（`.toLowerCase().trim()`）を徹底し、UI 変更時は `templates/dashboard_template.html` と `scripts/generate_dashboard.js` の両面からクリック導線・動作確認を行うこと。

### [2026-11-14] 他プロジェクト横断のナレッジ参照基盤（Vesper KB CLI ＋ グローバルスキル）の構築
- **発生した事象**: `data/notebooklm_sources/` 配下に蓄積された大量の Markdown（実態監査時点で `bookmarks.json` 526件＋未追跡重複/孤立ファイル386件の計912ファイル）を、他プロジェクトで作業中の Antigravity や Claude Code から低コンテキストコストで横断参照する必要が生じた。
- **根本原因**:
  1. `8/16` の軽量化以降の新記事（175件）は `summary`・`read_now_reason` が空であり、`priority` ではなく `score` のみを保持する新旧スキーマ混在状態だったため、`bookmarks.json` だけの検索では新記事の本文がヒットしない。
  2. `data/notebooklm_sources/` には ID プレフィックス無しの重複・孤立ファイルが386件残存し、約72%の `.md` は `## 本文` 以降に見出し構造を持たず、最大76,587文字の長大記事も含まれていた。
  3. 外部MCPサーバー化は「No Extra Dependencies」方針に反し、毎ターンのシステムプロンプト常駐によるトークン圧迫も招く。
- **解決策・パターン**:
  1. **ゼロ依存の段階的開示 CLI (`scripts/search_kb.js`)**: `bookmarks.json` を SSoT とし、パストラバーサル防止の上で `.md` 本文もハイブリッド走査する検索エンジンを Node.js 標準モジュールのみで実装。`overview` / `search`（KWICスニペット・AND/ORフォールバック）→ `view`（要約空時の本文冒頭自動抽出）→ `read`（4,000文字上限＋`--offset` ページネーション＋見出し不在時のキーワード周辺抜粋フォールバック）の3段階でコンテキスト爆発を防止。
  2. **SSoT スキル配布と軽量ルーティング**: `templates/vesper_kb_skill.md` を原本とし、`scripts/install_skills.js` で Antigravity（`~/.gemini/config/skills/vesper-kb/SKILL.md`）と Claude Code（`~/.claude/skills/vesper-kb/SKILL.md`）へ配布。両環境のグローバル指示ファイル（`AGENTS.md` / `CLAUDE.md`）末尾に3行のルーティング案内を配置し、クロスシェル互換のフォワードスラッシュ絶対パスで実行する設計とした。
- **今後のルール**: ナレッジベースへの横断アクセスはディレクトリ直接Globを禁止し、必ず `bookmarks.json` を起点とした段階的開示 CLI 経由で行うこと。スキーマ進化（`score`/`priority`、空 `summary`）や本文構造の欠落を前提としたフォールバックを常に維持する。

### [2026-10-09] Linux環境（GitHub Actions）におけるファイル名バイト長制限（255バイト）とマルチバイト文字の安全な切り詰め
- **発生した事象**: 10/8, 10/9 の GitHub Actions 自動同期および Pages ビルドが `actions/checkout` 時に `File name too long` で失敗し、同期パイプラインが実行されなかった。
- **根本原因**: 10/7 に Markdown ファイル名を `{id}_{title}.md` 形式へ移行した際、文字数単位（`substring(0, 100)`）で切り詰めていたため、UTF-8 で 3 バイト消費する日本語タイトルにおいてファイル名全体が最大 258 バイトに達し、Linux (ext4) のファイル名上限である 255 バイトを超過した（Windows NTFS では 255 文字まで許容されていたためローカル検証をすり抜けた）。
- **解決策・パターン**: 
  1. **バイト長ベースの切り詰め**: `truncateByBytes` 関数により、文字数ではなく UTF-8 バイト長（タイトル部分最大 180 バイト、全体最大約 194 バイト）で安全に切り詰めるように `sync.js`, `summarize_all.js`, `migrate_md_filenames.js` を修正。
  2. **全既存ファイルの一括リネーム**: 200 バイト超のファイルを含む 41 件の既存 Markdown ファイルを新ルールでリネームし、`bookmarks.json` の `markdown_path` もアトミックに更新（最大バイト長 194 バイトに収束）。
  3. **未処理判定の堅牢化**: `sync.js` で既存レコードの `markdown_path` の実在を優先確認するように改善し、将来のファイル名命名変更時にも重複再処理が走らない構造にした。
  4. **Gemini API 503エラー対応**: 一時的な高負荷（503）や応答候補空に対しても指数バックオフによる自動リトライを実装。
- **今後のルール**: OS互換性（特に Windows と Linux の差異）を考慮し、ファイル名生成には「文字数」ではなく「UTF-8バイト長（Linux上限255バイト、安全マージンを考慮し180〜200バイト以下）」を厳格に適用すること。

### [2026-10-06] notebooklm_sources 全380ファイルの全容体系化と Agentic Engineering 知見の統合
- **発生した事象**: `data/notebooklm_sources` 配下に蓄積された全380ファイル（約5.52MB、263万文字）の知識ベースが多岐にわたり、各記事の技術的背景・設計思想・再利用価値が横断的に一望できていなかった。
- **根本原因**: Raindrop.io経由で自動要約・蓄積されたナレッジが個別ファイルとして分散しており、全体のドメイン別構造や通底する核心思想（Agentic Engineering / 一人会社 / 自動化ファクトリー等）の統合インデックスが存在しなかったため。
- **解決策・パターン**:
  1. **全380ファイルの全数走査・分類**: Node.jsスクリプトにより全件のメタデータ、文字数、見出し、本文スニペットを解析し、8大主要ドメインへ体系的クラスタリングを実施。
  2. **核心思想とベストプラクティスの抽出**:
     - **Claude Code / Agentic Engineering**: 単一エージェントのコンテキスト不安を打破する「3エージェント分離（Planner/Generator/Evaluator）」、失敗を層に分ける「ハーネスエンジニアリング（5層防衛）」、ルールスリム化（Progressive Disclosure）、ループ設計。
     - **一人会社・AI社員運営**: 人間＝監督/承認、AI＝実務役。フレームワーク（CrewAI/AutoGen/LangGraph）の適材適所選定と部門肥大化の抑制。
     - **完全自律型収益ファクトリー**: アフィリ自動公開（非対話ハング回避 `</dev/null`、1日規定数に収束させる冪等性設計、audit-heal自己修復）、ローカル無料ASMR動画量産（物理シミュ雨マップキャッシュ）、ComfyUI/LoRAワークフロー。
  3. **永続ナレッジレポートの配置**: `docs/notebooklm_sources_summary.md` として全体像と各論の詳細レポートを永続化。
- **今後のルール**: ナレッジ蓄積にとどまらず、エージェントパイプラインや新規プロダクト開発時は `docs/notebooklm_sources_summary.md` の設計原則（3分離、冪等性、段階的開示、自己修復ループ）を標準プロトコルとして適用する。

### [2026-10-07] 削除のローカル未反映と、ゴミ箱内アイテムの完全削除
- **発生した事象**: 9/22 の `safe_prune.js` 実行結果がコミット・プッシュされず、リモートのダッシュボードに削除済み記事13件が残り続けた。再実行時、Raindrop のゴミ箱（collection -99）にあった28件へ再度 DELETE を送り、完全削除してしまった。また同名タイトル（`Watch`）の記事が `Watch.md` を共有しており、片方の削除で残す側の md も消えた。
- **根本原因**: ローカルが origin/main より47コミット遅れた状態で作業していた。`safe_prune.js` が GET 成功を「現存」と判定し、ゴミ箱内かを区別していなかった。md ファイル名がタイトルのみから生成され、重複を考慮していない。
- **解決策・パターン**: `safe_prune.js` で collection -99 のアイテムを削除対象から除外。作業前に `git fetch` で origin/main との差分を確認してから実施した。
- **今後のルール**: データ操作の前に必ず origin/main と同期する。削除系スクリプトは実行結果をその場でコミット・プッシュまで完了させる。Raindrop の DELETE はゴミ箱内アイテムに対しては完全削除になる。

### [2026-09-22] ブックマーク一括削除時の「ゾンビ復活」防止と多層防御（レッドチーミング実践）
- **発生した事象**: 蓄積したブックマークの整理（42件の削除）にあたり、従来の `prune_bookmarks.js` はローカルの `bookmarks.json` と Markdown ファイルのみを削除する設計だった。レッドチーム監査により、このまま実行すると翌朝の GitHub Actions 定期同期で Raindrop.io に残った記事が「未処理の新規記事」と誤認され、Gemini API を浪費しながら全件ゾンビ復活（再登録）する重大な欠陥が判明した。
- **根本原因**: 取得（Ingest）パイプライン側が「Raindrop.io にあってローカルにないものは新規未処理」と判定する仕様（Early Break 改善時のキュー化ロジック）になっており、ローカル削除と外部サービス（Raindrop.io）削除が分離されていたため。また、API 削除時のロールバック手段やパストラバーサル防御も欠落していた。
- **解決策・パターン**: 
  1. **Raindrop API 連携と完全同期トランザクション**: `scripts/safe_prune.js` を新規作成し、Raindrop API（`DELETE /rest/v1/raindrop/:id`）によるゴミ箱移動とローカルクリーンアップを一気通貫で実行。
  2. **完全バックアップとスナップショット保存**: 破壊的操作の前に `data/backups/` へ `bookmarks.json` の完全バックアップと、削除対象記事の全メタデータ（Raindrop側のタイトル・URL含む）を JSON スナップショットとして退避。
  3. **パストラバーサル防御と安全ハンドリング**: `resolvedMdPath.startsWith(resolvedNotebookDir)` で境界検証を行い、外部ファイル誤削除を遮断。404 エラー（既に削除済み）の吸収と 250ms ウェイトによるレート制限対策を実装。
- **今後のルール**: 外部データソース（Raindrop等）と双方向・差分同期を行うシステムでは、データの「削除（Prune）」操作は必ず外部とローカルの両方にアトミックに適用する。破壊的バッチ処理の前には、レッドチーム観点でのパイプライン監査と事前バックアップ・Dry-run を必須とする。

## アーカイブ済み
（本文は `docs/lessons_detail.md`、2026-11-23 退避）
- [2026-05-24] Vesperリブランディング、NotebookLM一括パッキング機能、およびPWA化
- [2026-05-03] フェーズ3統合と判定精度の向上
- [2026-05-01] プロジェクトの初期構築：Gemini-Native方針の決定
- [2026-05-07] サンドボックス環境におけるNode.js fetchの制限とcurlによる回避
- [2026-05-09] 大量バッチ処理時のGemini APIレート制限（429エラー）
- [2026-05-12] curlユーティリティのエラー検知とGemini APIリトライの実装
- [2026-05-23] 既存レコード更新時のフィールド維持
- [2026-05-24] CI環境での堅牢性とエラー検知の改善（決定版）
- [2026-05-24] 差分同期（Incremental Sync）の実装による最適化
- [2026-05-24] GitHub Pages 公開と Jekyll 回避
- [2026-08-16] 大量追加時のEarly Breakによる取りこぼし防止とGemini APIの超軽量化（要点: 早期中断は連続一致閾値と未処理キュー走査を併用する）
