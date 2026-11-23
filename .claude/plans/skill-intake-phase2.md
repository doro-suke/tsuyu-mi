# 計画: スキル司書委任・KB統合（フェーズ2：人間承認・skill_vault・search_kb 統合）

作成: 2026-11-23 / 状態: オーナー確認待ち（第7節の論点）/ スコープ: **フェーズ2のみ**
前提: `.claude/plans/skill-intake-phase1.md`（特に §0 原則・§5 レポート・§10 先出し決定）。フェーズ1は完了済み（`scripts/skill_intake.js` と `scripts/lib/intake_{fetch,scan,report}.js`、`data/quarantine/<id>/{manifest.json, files/, scan.json, report.md}`）。

## 0. 目的
1. 隔離済みの外部スキル文書を、**人間だけが**承認して別ストア `data/skill_vault/` に登録できるようにする。
2. 承認済み文書を `search_kb.js` から「出所ラベル付き・自作より下位」で参照可能にする。
3. 「AI は承認済みを記録できない」を、**実現可能な範囲で強制し、限界は正直に文書化する**（第3節）。

## 1. 変更対象
| ファイル | 操作 | 変更内容 |
|---|---|---|
| `scripts/skill_approve.js` | 新規 | 人間専用の承認 CLI（`approve` / `list` / `revoke`、TTY 必須） |
| `scripts/lib/skill_approve.js` | 新規 | 承認コア（再ハッシュ・再走査・BLOCK 拒否・原子的登録）。**隔離領域を読む唯一のライブラリ** |
| `scripts/lib/skill_vault.js` | 新規 | vault の読み込み・整合性検証・台帳・title 抽出。**隔離領域・`intake_*` を参照しない**（search_kb が遅延 require する） |
| `scripts/search_kb.js` | 変更 | vault 統合（出所ラベル・下位セクション・`vault:` の view/read。ステップ6で feedback） |
| `.gitignore` | 追記 | `data/skill_vault/` と新サンドボックス名（`.tmp_*`） |
| `scripts/test_search_kb_baseline.js` | 新規 | 改修前 search_kb の出力基準（特性化）テスト |
| `scripts/test_skill_vault.js` | 新規 | vault 整合性テスト |
| `scripts/test_skill_approve.js` | 新規 | 承認コア＋CLI 回避不能性テスト |
| `scripts/test_search_kb_vault.js` | 新規 | search_kb 統合テスト |
| `docs/skill_approval_manual_check.md` | 新規 | TTY 実機確認手順・限界・settings.json deny 提案 |
| `.claude/progress/20261123-skill-intake-phase2.md` | 新規 | 作業ログ |
| `QUESTIONS.md` | 追記 | 計画から逸脱・曖昧点の記録 |

**フェーズ2に含めない（先回り禁止）**: ルートB（Distill & Merge）とルートC（実インストール）の実装、`install_skills.js`・`templates/` の変更、`bookmarks.json` への書き込み、Raindrop 同期・prune への連携、検品エージェント定義の変更、`.claude/settings.json` の変更（提案のみ。第3節）、`scripts/skill_intake.js` への承認機能の追加。
**触らない（厳守）**: `data/bookmarks.json`、`data/kb_feedback.json`（未コミット変更あり）、`STATE.md`、`WIP.md`（未コミット変更あり）、`docs/REPORT_to_rikka_2026-11-16.md`（未追跡）、`.claude/plans/` の既存ファイル、`.github/`、`sync.js` 系、`safe_prune.js`、`~/.claude/`。`package.json` に依存追加しない（Node 標準のみ）。既存テストファイルは**1行も変更しない**。

## 2. 現状調査の要点（Generator が前提にしてよい事実）
- `manifest.json` に `intake_id, source, resolved_sha, files[{path,size,sha256}], skipped, scripts_present, content_hash` がある。`content_hash` は「パス昇順で `path\0sha256\n` を連結した sha256」。`scan.json`（`verdict` = NO_FLAGS/REVIEW/BLOCK_RECOMMEND、`counts`、`content_hash`）は `scanQuarantine(qdir)` で**承認時に再計算できる**（scan.json を信用せず必ず再走査する）。
- `search_kb.js` の既存テスト: **`scripts/test_redteam_round2.js`（39 PASS）が唯一**の search_kb 回帰テスト。スクリプトを `.tmp_redteam_round2/` に**コピーするのは `search_kb.js` `tag_taxonomy.js` `structured_md.js` の3本だけ**。`test_redteam_fixes.js` は search_kb を使わない。フェーズ1テスト 26 は「`search_kb.js` 内に文字列 `quarantine` が存在しない」ことを要求する（維持すること）。
- 非信頼データ表示の既存機構: `oneLine()`、`printUntrusted()`、`<<<UNTRUSTED_ARTICLE_DATA_BEGIN/END>>>` マーカー（本文中のマーカー偽装を無害化）、`coerceArticle()`。
- `buildTierMap()` は `data.articles` 全体のパーセンタイルでティアを決める。**vault 項目を `data.articles` に混ぜると既存記事のティアが変わる**ので、混ぜてはならない。
- `kb_feedback.json` を読み書きするのは `scripts/search_kb.js` のみ（`scripts/` と `.yml` `.html` を Grep で確認済み。ダッシュボード生成・同期は参照しない）。よって `vault:<id>` のような非数値キーを追加しても他の消費者は壊れない。

## 3. 承認の設計（「AI が承認済みを記録できない」）
### 3.1 強制する層（実現可能）
1. **別スクリプト `skill_approve.js` に集約**。`skill_intake.js`（エージェントが呼べる）には承認機能を一切置かない。
2. **TTY ゲート**: `stdin` と `stdout` の両方が TTY でなければ即終了（非ゼロ）。エージェントの Bash ツール・パイプ・リダイレクト・`echo y |` はすべて拒否される。
3. **回避口を作らない**: `--yes` `--force` `--non-interactive` 等のフラグ、環境変数（`CI` 等含む）による分岐は**実装しない**。未知フラグはエラー。
4. **入力による確認**: 画面に出す `content_hash` 先頭12桁と対象 intake-id を**人間が打鍵して照合**する（Enter/y だけでは通らない）。判定が REVIEW の場合は追加で `REVIEW` と打鍵。
5. **承認時の再検証（TOCTOU 対策）**: 承認時に (a) manifest の `content_hash` を `files/` の実バイトから再計算して一致確認、(b) `scanQuarantine` を再実行し判定を取得、(c) **BLOCK_RECOMMEND は承認不可**（上書き手段なし。終了コード非ゼロ、vault 無変更）。(d) コピー後に vault 側でも再ハッシュして一致確認。不一致なら作成途中の領域を削除して失敗。
6. **台帳**: `data/skill_vault/approvals.jsonl` に追記専用で記録（日時・intake_id・content_hash・route・承認時判定と件数・`approver: "tty"`・直前行のハッシュによる連鎖）。**改ざん「検知」であって防止ではない**。
7. **search_kb 側の再検証**: 読み込みのたびに vault 項目の実ファイルから `content_hash` を再計算し、台帳・entry と不一致なら**その項目を除外し警告1行**を出す（fail-closed）。
8. **権限層の提案（実装でなくレポート）**: オーナーが `.claude/settings.json` に deny を足すかを決める。候補: `Bash(node scripts/skill_approve.js:*)`、`Edit/Write(data/skill_vault/**)`。Bash の deny はパターン回避が可能で「減速帯」に過ぎない。Generator は settings.json を**編集しない**。

### 3.2 限界（計画書・マニュアルに明記すること）
- エージェントがオーナーと同一OSアカウントで Bash を持つ限り、`data/skill_vault/` に直接ファイルを書く、`require` で内部関数を呼ぶ、**疑似端末を確保する手段（POSIX の `script`、winpty 等）で TTY ゲート自体を通す**、といった**偽造は技術的に防げない**。上記は「通常動作・プロンプト注入・誤操作では承認されない」ことと、「偽造が検知・可視化されやすい」ことを担保するもので、悪意ある攻撃者並みのエージェントへの完全防御ではない。
- 台帳の連鎖ハッシュは、ファイルを丸ごと再構築されれば無力。検知は search_kb の再ハッシュと、人間が `list` で台帳と vault を見比べることに依存する。
- **未検証事項（実機確認が必要。オーナーのみ可能）**: 環境は Windows。(a) Claude Code の `!` 実行が `stdin.isTTY` を満たすか（満たさない可能性が高い）、(b) PowerShell / Windows Terminal で `isTTY` が true か、(c) **Git Bash（mintty）は winpty を介さないと `isTTY` が false になりうる**。この3点を `docs/skill_approval_manual_check.md` の確認対象にする。(a) が不可なら「オーナーが自分の別ターミナル（PowerShell 等）で実行」を正式運用とする（AI セッションと分離できるのでむしろ安全側）。**確認結果でオーナーへの案内文が変わるだけで、コードの強度は変えない。**

## 4. vault の構造（概略。詳細は Generator に委ねる）
- `data/skill_vault/entries/<vault-id>/{entry.json, files/…}` と `data/skill_vault/approvals.jsonl`。`<vault-id>` は intake-id を流用してよい。
- `entry.json`: `vault_id, intake_id, source, resolved_sha, content_hash, route("A"), approved_at, verdict_at_approval, counts_at_approval, status("active"|"revoked"), title`。表示用 `title` は SKILL.md の frontmatter `name` → 最初の H1 → リポジトリ名の順で**承認時にスクリプトが決定論的に抽出**（LLM 不使用）。
- 保存は一時ディレクトリ作成 → 再ハッシュ → rename の順（途中失敗で半端な項目を残さない）。ファイルは読み取り専用属性（Windows では助言的）。
- 同じ `content_hash` の再承認は拒否（冪等）。`revoke` は台帳に追記し entry の status を revoked にする（物理削除はしない。削除は破壊的操作なので人間が手で行う）。revoked は search_kb が除外する。

## 5. search_kb.js 統合の設計方針
- **出所ラベルは「どのストアから読んだか」でコードが決める**。記事・文書のフィールド（`origin` 等）は一切参照しない（外部文書が自分でラベルを名乗れないため）。
- vault 項目は `data.articles` と**別配列**で扱い、`buildTierMap`・パーセンタイル・既存スコア計算に**混ぜない**。
- **下位ランク**: 検索結果は「KB記事セクション（従来どおり）」→「外部スキルセクション（承認済み・未検証）」の順に分離表示。外部は件数上限を別枠（推奨 3）とし、KB記事の `--limit` を削らない。スコアは外部同士でのみ比較し、自作のスコアと比べない。
- **ラベル**: 外部項目ごとに必須で `出所: 外部スキル / 承認済み・内容未検証 / 承認日 / 検品判定(REVIEW 等) / 出所URL(oneLine)` を表示。承認済みでも「安全」とは書かない。
- **vault が無い／空のとき、出力は現行とバイト一致**（セクション見出しも出さない）。vault 読み込みは `data/skill_vault/entries` が存在するときだけ `require('./lib/skill_vault.js')`（遅延読み込み）。これにより `test_redteam_round2.js` のサンドボックス（3本コピー）を**変更せずに**通せる。
- ID は `vault:<vault-id>` 形式で Raindrop の数値 ID と衝突させない。`view` / `read` が `vault:` を受理（`--file <相対パス>` で補助ファイル。`files/` 配下に限定し、トラバーサル防止は `resolveSafeMdPath` と同等以上）。表示は既存の `printUntrusted` と同じマーカーを使い、注意文に「外部スキル文書（承認済みでも非信頼データ）」を追加。複数行本文は不可視文字・bidi・制御文字（改行・タブ以外）を除去してから出す。
- `checklist` は外部を**含めない**（外部文書がルール還元に自動流入するのを防ぐ）。
- **隔離領域の分離**: `search_kb.js` に文字列 `quarantine` を入れない（フェーズ1テスト26）。さらに推移的にも、`lib/skill_vault.js` は `intake_*` を require せず文字列 `quarantine` を含まない（テスト26は本体のみ検査するため、§8-20 で明示的に検査する）。隔離領域を読むのは `lib/skill_approve.js` と `skill_approve.js` だけ。

## 6. 実装手順（各ステップ＝テスト＋1コミット。Conventional Commits、末尾に `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`）
`git add` は自分が作成・変更したファイルを**明示パス**で指定（`-A` / `.` 禁止）。`git push` 禁止。`.env` は読まない。

1. **search_kb 特性化テスト（変更前の基準を固める）** — `scripts/test_search_kb_baseline.js`（新規）、`.gitignore`
   - `test_redteam_round2.js` と同流儀のサンドボックスに偽 bookmarks を置き、`search` / `view` / `read` / `checklist` / `stats` / `overview` の出力を**現行 search_kb.js で**取得して期待値として固定。`search_kb.js` は未変更の状態でコミット。
   - テスト: 新テスト PASS、`test_redteam_round2.js` 39 PASS、`test_redteam_fixes.js` 41 PASS。
   - コミット: `test(kb): search_kb の出力基準テストを追加`
2. **vault ライブラリ** — `scripts/lib/skill_vault.js`（新規）、`scripts/test_skill_vault.js`（新規）、`.gitignore`（`data/skill_vault/`）
   - 内容: entry スキーマ検証、`content_hash` 再計算（フェーズ1の `manifest.content_hash` と**同一アルゴリズム**。`intake_*` を require せず再実装し、同一結果になることをテストで確認）、台帳の追記と連鎖検証、vault 読み込み（不整合項目の除外と警告）、title 抽出。
   - テスト: 往復一致、1バイト改ざんで除外、台帳連鎖の途中改変を検知、revoked 除外、title 抽出の決定性。
   - コミット: `feat(vault): skill_vault ライブラリと整合性検証を追加`
3. **承認コア（TTY 非依存）** — `scripts/lib/skill_approve.js`（新規。**置き場所はここに固定**）、`scripts/test_skill_approve.js`（新規）
   - 内容: `approve({ quarantineRoot, vaultRoot, intakeId, route, confirm })`。`confirm` は注入（テストではモック）。再ハッシュ・再走査・BLOCK 拒否・route が A 以外なら拒否・重複拒否・原子的登録・台帳追記。vault への書き込みは `lib/skill_vault.js` の関数を使う。
   - テスト: 第8節の承認系項目。
   - コミット: `feat(vault): 承認コア（再検証・BLOCK拒否・原子的登録）を追加`
4. **承認 CLI（TTY ゲート）** — `scripts/skill_approve.js`（新規）、`scripts/test_skill_approve.js`（追記）、`docs/skill_approval_manual_check.md`（新規）
   - 内容: `approve <intake-id> --route A` / `list` / `revoke <vault-id>`。TTY 必須、打鍵照合、フラグ・環境変数の回避口なし、標準出力にファイル内容を出さない（フェーズ1と同方針）。
   - テスト: パイプ入力・環境変数・フラグでの回避試行がすべて失敗し vault が無変更。TTY の実機確認は自動化できないため手順書にする。
   - コミット: `feat(vault): 人間専用の承認CLI（TTY必須）と実機確認手順を追加`
5. **search_kb 統合** — `scripts/search_kb.js`（変更）、`scripts/test_search_kb_vault.js`（新規）
   - 内容: 第5節。vault 無しで出力不変、有りで別セクション・必須ラベル・下位・view/read 対応。
   - テスト: 第8節の統合系項目。**ステップ1の基準テストと round2 が無変更で PASS**。
   - コミット: `feat(kb): 承認済み外部スキルを出所ラベル付きで search_kb に統合`
6. **（第7節③の回答が「含める」の場合のみ）feedback の vault 対応** — `scripts/search_kb.js`、`scripts/test_search_kb_vault.js`
   - 内容: `feedback vault:<id> --useful|--miss` を受理し `kb_feedback.json` に `vault:<id>` キーで記録（既存スキーマ踏襲）。**ランキングには使わない**。テストは必ずサンドボックスで実行し、実 `kb_feedback.json` に触れない。
   - コミット: `feat(kb): 外部スキルの参照フィードバック記録を追加`
7. **記録・QUESTIONS** — `.claude/progress/20261123-skill-intake-phase2.md`、`QUESTIONS.md`（追記）
   - `STATE.md` / `WIP.md` は**触らない**（他者の未コミット変更あり）。引き継ぎ更新は監督役が整理後に行う旨を進捗ログに書く。
   - コミット: `docs(intake): フェーズ2の作業ログとQUESTIONSを追加`
8. **evaluator による独立評価**（読み取り専用）。第8節の合否を確認。

## 7. 決定が必要な論点（推奨案つき）
**① 既存KB 750件超の出所ラベル**
- 案1: 全記事へ `origin` を一括付与 / 案2: 移行日で区分 / **案3（推奨）: 保存しない。出所は「どのストアから読んだか」で表示時に決める**。
- 理由: `bookmarks.json` は Raindrop 同期・prune の管理対象でスキーマ変更が衝突リスク。ストアが分離されているのでデータにラベルを持たせる必要がなく、ラベル偽装（記事が自分で名乗る）も防げる。既存記事はラベルなし（現状維持）、外部のみ必須ラベル。

**② ルートB / C の扱い**
- **推奨: フェーズ2は A のみ。B と C はフェーズ3へ送る。** `approve --route B|C` は「未実装」で拒否するが、`route` フィールドは台帳に持たせて前方互換にする。
- 理由: B（diff 承認で既存資料へ統合）は diff 生成・承認 UI が別設計、C（実インストール）は実行権限を与える最も危険な経路で `kb_feedback` 実測が前提。A を実運用して台帳・ラベル設計の妥当性を確かめてから進めるべき。

**③ `kb_feedback.json` の参照回数基準（C への昇格条件）**
- 推奨: 昇格基準の**値はフェーズ3で決める**（C を作らない今は決められない）。ただし**データは今から貯める**ため、ステップ6（`feedback vault:<id>` の受理）を含めるのを推奨。`kb_feedback.json` の消費者は `search_kb.js` のみ（調査済み）で、非数値キーの追加は他を壊さない。
- フェーズ3向けの叩き台: `useful` が **3 回以上、かつ異なる `query_feedback` 文脈で 2 種類以上、直近30日**、`miss` が useful を上回らない。1回の高評価・同一クエリの連打では昇格させない。
- 注意: 既存スコア式は `useful*3 - miss*4` を加点するが、外部は別セクション固定なのでランクには影響させない。
- 選択肢: ステップ6を「含める（推奨）」/「フェーズ3へ送る」。

**④ 外部セクションの既定表示**
- 推奨: `search` では既定で末尾に最大3件表示、`--no-external` で非表示。代案: 既定は非表示で `--include-external` のときだけ表示（より保守的。司書テンプレートを変えない限り外部が出ないので安全だが、取り込んだ意味が薄れる）。

**⑤ 承認は別ターミナル運用でよいか**
- `!` が TTY を満たさない可能性、Git Bash で `isTTY` が false になる可能性がある（第3.2節）。満たさなければ「オーナーが PowerShell 等の自分の端末で実行」を正式運用とする。実機確認はオーナーのみ可能。

## 8. 受け入れ基準（スプリント契約：テストで判定できるもの）
全テストは `PASS n / FAIL n` を出力し FAIL があれば終了コード1。ネットワーク・実キー・実 `data/bookmarks.json` / `kb_feedback.json` / 実 `data/quarantine/` / 実 `data/skill_vault/` に触れない（サンドボックスとルート注入を使う）。

**承認（`test_skill_approve.js`）**
1. [ ] NO_FLAGS の隔離物を（モック confirm で）承認すると、vault に entry と files が作られ、台帳に1行（日時・intake_id・content_hash・route A・判定）が追記される。
2. [ ] vault 側ファイルの sha256 から計算した `content_hash` が、隔離側 manifest の `content_hash` と一致する。
3. [ ] **BLOCK_RECOMMEND は承認できない**（confirm を常に真にしても拒否、vault・台帳が無変更）。
4. [ ] 承認時に隔離ファイルが1バイトでも manifest と異なる／ファイルが追加・欠落している場合は拒否（vault・台帳が無変更）。承認の間に `scan.json` を書き換えても影響されない（再走査する）。
5. [ ] REVIEW は、追加確認文字列が正しいときだけ承認される。
6. [ ] `--route B` / `C` および不正な route は拒否される。
7. [ ] 同じ `content_hash` の再承認は拒否される。コピー途中失敗の模擬で半端な vault 項目が残らない。
8. [ ] `revoke` 後、その項目は list で revoked 表示、search_kb から除外される。
9. [ ] **CLI の回避不能性**: `skill_approve.js approve` を (a) stdin をパイプ（`y` や正しい確認文字列を流す）、(b) `CI=1` `SKILL_APPROVE_YES=1` 等の環境変数付き、(c) `--yes` `--force` 付き、で実行すると、すべて非ゼロ終了で vault が無変更。
10. [ ] `skill_intake.js` に承認系コマンドが存在しない（`approve` を渡すと usage エラー）。
11. [ ] 標準出力・標準エラーに、取得ファイルの本文を出さない（悪性フィクスチャの断片が出力に現れない）。

**vault 整合性（`test_skill_vault.js`）**
12. [ ] vault 内ファイル1バイト改変、entry の `content_hash` 改変、台帳行の途中改変のいずれも検知され、該当項目が読み込まれない（警告あり）。
13. [ ] title 抽出は決定的（frontmatter → H1 → repo 名）で、制御文字・改行を含まない。

**search_kb 統合（`test_search_kb_vault.js` ＋既存）**
14. [ ] **回帰**: `test_search_kb_baseline.js`、`test_redteam_round2.js`（39 PASS）、`test_redteam_fixes.js`（41 PASS）、`test_skill_intake.js`（122 PASS）が、**既存テストファイルを1行も変更せず** PASS。
15. [ ] vault が無い・空・全件 revoked のとき、`search` / `view` / `read` / `checklist` / `stats` の出力が改修前と**完全一致**（セクション見出しを含め追加行なし）。
16. [ ] 承認済み外部項目が `search` に出るとき、全項目に出所ラベル（外部・承認済み・内容未検証、承認日、検品判定）が付く。ラベルは常にコード生成で、文書内の文字列（`出所: 自作` 等の偽装）で変わらない。
17. [ ] 外部項目は KB記事セクションの**後ろ**にのみ現れる。外部のタイトル・本文が完全一致で最高スコアになる検索でも、自作がヒットする限り自作が先。外部の追加で自作の `--limit` 件数・並び・ティアが変わらない。
18. [ ] 外部項目の `view` / `read` が `<<<UNTRUSTED_ARTICLE_DATA_BEGIN/END>>>` で囲まれ、本文中の偽マーカー・偽の `ID:` / `Next Step:` 行・ゼロ幅/bidi 文字が無害化される。`--file` に `../`・絶対パス・`files/` 外を指定すると拒否。
19. [ ] 整合性不一致の vault 項目は検索・view・read のいずれにも出ず、警告が出る。
20. [ ] `checklist` に外部項目が出ない。**`search_kb.js` と `lib/skill_vault.js` の両方に文字列 `quarantine` が存在せず、`lib/skill_vault.js` が `intake_*` を require しない**（テストでソースを静的検査）。フェーズ1テスト26が PASS のまま。
21. [ ] `.gitignore` に `data/skill_vault/` が含まれる。

**運用・文書**
22. [ ] `docs/skill_approval_manual_check.md` に、(a) TTY 要件の実機確認手順（`!`、PowerShell/Windows Terminal、Git Bash）、(b) 第3.2節の限界（疑似端末での回避可能性を含む）、(c) オーナー向け settings.json deny 提案が書かれている。
23. [ ] `git diff` に `bookmarks.json` `kb_feedback.json` `STATE.md` `WIP.md` `package.json` `templates/` `install_skills.js` が含まれない。`git add -A` を使っていない（コミットの変更ファイルが計画のものだけ）。

## 9. 完了条件
1. 第8節の全チェックが満たされ、既存4スイート＋新規4本（baseline / vault / approve / search_kb_vault）が FAIL 0。
2. `evaluator` の独立評価が PASS（特に 3, 9, 15, 17, 20 は敵対的に確認させる）。
3. オーナーが第7節①〜⑤に回答済み、または推奨案で進めてよい旨を明示。
4. 実機確認（第3.2節）はオーナーの作業として未完了でもよいが、未解決事項として進捗ログに明記する。

## 10. リスク
- **search_kb.js は全エージェントの参照入口**: 改修ミスは全プロジェクトの司書に波及する。ステップ1の基準テストと「vault 無しで出力バイト一致」で守る。遅延 `require` により、既存サンドボックス（3本コピー）はテスト変更なしで動く。
- **ティア汚染**: vault を `data.articles` に混ぜると 750 件のティアが変動する。別配列を厳守（受け入れ17）。
- **隔離領域の推移的混入**: 承認コアを vault ライブラリに置くと search_kb が隔離領域コードを間接的に読み込む。置き場所を `lib/skill_approve.js` に固定し、受け入れ20で検査。
- **承認の限界**: 第3.2節のとおり同一アカウントの悪意あるエージェントは偽造・疑似端末で回避可能。「完全防御」と書かない。
- **`!` / Git Bash が TTY でない可能性**: コードは安全側に倒れる（承認できないだけ）。運用が別ターミナルになる点をオーナーに確認。
- **非信頼テキストの再流出**: 承認済みでも本文は非信頼。表示時の無害化とラベルで対処。ラベルは「安全」を連想させる語を使わない。
- **Windows の読み取り専用属性は助言的**。削除は人間が手動（破壊的操作は計画外）。
- **コミット混入**: 作業ツリーに他者の未コミット変更あり。明示パス `git add` を徹底。

## 11. 作業規律（generator への制約）
- このリポジトリは **Node.js**。`generator` 定義内の Godot/GDScript/GUT 記述は無視。`CLAUDE.md` / `docs/lessons.md` に従う。
- 仕様が曖昧なら `QUESTIONS.md` に追記して仮実装。計画にない機能を先回りしない。
- 子プロセスは `execFileSync` / `spawnSync`（シェル非経由、引数配列）。外部通信はこのフェーズでは不要。
