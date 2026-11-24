# 計画: スキル承認の負担軽減（フェーズ4：ポリシー自動承認・一括承認）

作成: 2026-11-24 / 状態: オーナー承認済み（方針）/ スコープ: フェーズ4のみ
前提: `.claude/plans/skill-intake-phase1.md` `skill-intake-phase2.md`。承認コア `scripts/lib/skill_approve.js`、CLI `scripts/skill_approve.js`、vault `scripts/lib/skill_vault.js`。

## 0. 目的と原則
オーナーはスキル1件ごとの精査をしない。承認するのは「ルール」を1回だけ。安全を保ったまま承認手間を減らす。
1. **自動承認の判定は決定的な機械判定のみ**。LLM（検品役）の出力は自動承認の根拠にしない（スキル本文が検品役を誘導できるため）。検品結果は「拒否（veto）」にだけ使ってよい。
2. **ポリシーの作成・変更は TTY 承認のみ**（既存の承認と同等の打鍵確認）。エージェントが呼べる経路でポリシーを書き換えられてはならない。
3. vault の内容は引き続き非信頼の参考資料。実行ファイルを含むものは自動承認しない。
4. **BLOCK_RECOMMEND は一切承認不可**（自動・一括とも）。既存の拒否を弱めない。スキャナ規則は変更しない。

## 1. 変更対象（新ロジックは新規ファイルに隔離する）
| ファイル | 操作 | 内容 |
|---|---|---|
| `scripts/lib/skill_policy.js` | 新規 | ポリシー読込・検証・条件判定（純関数中心）、台帳との整合確認 |
| `scripts/skill_auto.js` | 新規 | 別CLI。`policy show/set`（set は TTY 必須）、`auto <intake-id>`（TTY不要・決定的）、`approve-batch <id>...`（TTY必須）。既存 `skill_approve.js` には何も足さない（「承認系の書き込みは全て TTY 必須」という既存テストの不変条件を保つため） |
| `scripts/skill_ingest.js` | 新規 | URL を受けて fetch → scan → auto判定 を実行し結果を3行で出力（登録した／一括承認待ち／BLOCKで見送り）。承認ロジックは自前に持たず lib を呼ぶだけ |
| `scripts/lib/skill_approve.js` | 最小変更 | `approve()` に `approver`（既定 "tty"）引数を追加し台帳へ渡すだけ。既存の挙動・既存テストを変えない |
| `scripts/lib/skill_vault.js` | 最小変更 | 台帳追記の `approver: "tty"`（388行付近）をパラメータ化するだけ。`validateEntry`/`loadVault` が `approver` 値 "auto-policy" "tty-batch" を fail-closed で除外しないこと（する場合は許可値に追加）をテストで確認 |
| `scripts/test_skill_auto.js` | 新規 | 受け入れテスト |
| `docs/skill_auto_approval.md` | 新規 | 運用手順・限界・`policy set` の手順・取り消し方 |

**`scripts/search_kb.js` は変更しない**（承認者表示は不要）。
触らない: `data/bookmarks.json` `data/kb_feedback.json` `STATE.md` `WIP.md` `.github/` `safe_prune.js` `~/.claude/` `scripts/lib/intake_scan.js`（規則変更禁止）、`scripts/skill_approve.js`、既存テストファイルの既存行。`package.json` に依存を足さない（Node 標準のみ）。`skill_intake.js` に承認機能を足さない。
**注意**: `scripts/lib/skill_approve.js` `scripts/lib/skill_vault.js` には**他セッション（フェーズ3: keywords_ja/use_cases 追加）の未コミット変更が混在**している。`git checkout/restore/stash/reset` は禁止。既存の差分を壊さず、その上に最小の追記だけを行う。**コミットはしない**。

## 2. ポリシー（`data/skill_vault/auto_policy.json`）
**実データの前提（監督役が読取専用で確認済み）**: 承認済み4件はすべて REVIEW かつ scripts_present:true。REVIEW の中身は `unlisted_host`(33/46件) `scripts_present`(4) `opaque_base64`(1) `curl_wget`(1) `unscanned_too_many_files`(1)。vault に保存されるのは文書（.md/.json）のみで、スクリプトは隔離時に skipped される。NO_FLAGS だけを許すと、実リポジトリは1件も通らない（通るのは X 投稿の貼り付けテキスト程度）。そこで中程度の所見を**規則ID単位で許可リスト化**する（スキャナ自体は変えない）。
```
{ "version":1, "enabled":true, "route":"A",
  "allowed_verdicts":["NO_FLAGS","REVIEW"],
  "allowed_medium_rules":["unlisted_host","scripts_present"],
  "require_zero_high":true, "allowed_extensions":[".md",".mdx",".txt",".json"],
  "require_whole_repo_or_declared":true, "require_pinned_sha":true,
  "max_files":250, "max_total_bytes":3000000,
  "created_at":"...", "policy_hash":"<自身を除いた内容のsha256>" }
```
- `policy set` は TTY 必須。条件を全表示し、`policy_hash` 先頭12桁と確認語 `POLICY` を打鍵。成功時に台帳へ `type:"policy"` 行（`policy_hash` 入り）を追記。緩める変更は差分を明示表示。
- `auto` 実行時、ポリシーの `policy_hash` を再計算し、**台帳の最新 policy 行と一致しなければ拒否**（直編集の検知）。ポリシー無し・`enabled:false` も拒否。
- **route は永久に A のみ**。ポリシーで route B/C の自動承認を許す設定値は作らない。

## 3. `auto <intake-id>` の判定（すべて満たす場合のみ登録）
1. ポリシーが有効で台帳と整合。
2. manifest の `content_hash` を `files/` から再計算して一致。
3. `scanQuarantine` を**再実行**（scan.json は信用しない）。high が0件。verdict が NO_FLAGS、または REVIEW かつ**全 medium 所見の rule が `allowed_medium_rules` に含まれる**（`curl_wget` `opaque_base64` `unscanned_too_many_files` など未許可ルールが1件でもあれば拒否）。
4. 保存ファイルの拡張子が `allowed_extensions` のみ、ファイル数・総バイト数が上限以内、`resolved_sha` が40桁16進。
5. **部分取得の排除**: manifest の `source` が `/tree/<ref>/<path>`（サブパス指定）の場合は auto 不可（一括承認へ回す）。理由: サブパスを切り出すと、本文が範囲外のスクリプトを参照する部分スキルを自動承認できてしまう。
6. **文書内の実行誘導の排除**: 保存された文書本文（コードフェンス内を含む）に、インストール・実行系コマンド（`npm|pnpm|yarn|bun` の `i/install/add/x/run`、`pip(3) install`、`curl`、`wget`、`sudo`、`chmod`、`.sh/.ps1/.bat` への言及、`iex`、`Invoke-Expression`）があれば auto 不可（一括承認へ）。判定は policy 層の純関数で行い、スキャナは変更しない。
7. 同一 `content_hash` が未承認（既存の重複拒否を維持）。
8. 検品結果が隔離領域に保存されている場合に限り、high 所見あり／`recommended_route` が A 以外 なら拒否（veto のみ）。保存形式が不明なら実装せず `QUESTIONS.md` に記録。
- 登録は既存の原子的登録を再利用、route "A"、`approver:"auto-policy"`。失敗時は理由1行・終了コード非ゼロ・vault 無変更。**`--force` `--yes` 等のフラグ・環境変数分岐を作らない**。未知フラグはエラー。
- **見込み（正直に）**: 実リポジトリは 6. で多くが一括承認へ回る見込み。auto は「実行誘導のない純粋な文書スキル・X投稿の貼り付けテキスト」向け、一括承認が主な負担軽減策。

## 4. `approve-batch <id>...`
- TTY 必須。各件を既存の承認時再検証（再ハッシュ・再走査）にかけ、BLOCK は除外して理由を表示。
- 残った件を1画面の表（id・title・source・verdict・counts・scripts_present・hash先頭12桁）で表示し、**全件の content_hash を連結した sha256 の先頭12桁**と、件数入りの確認語（例 `APPROVE 3`）の打鍵で1回確認。REVIEW 件が含まれる場合は表中で明示。
- 台帳へは1件ずつ `approver:"tty-batch"` で追記。途中失敗時は登録済みと未登録を明示。

## 5. 限界（docs に正直に書く）
- 同一OSアカウントでエージェントが Bash を持つ限り、ポリシーファイル・台帳の直接書き換えは技術的に防げない。台帳の policy 行との照合は**検知**であって防止ではない。
- 自動承認で登録されるのは「文書のみ・スキャンがクリーン・SHA固定」のものに限る。スキャナが見逃す巧妙な誘導文は残余リスク。vault は非信頼データ扱いで、実行は各セッションの通常の権限確認を通る。
- `auto` は TTY 不要のため、プロンプト注入されたエージェントでも呼べる。ただしポリシーの範囲を超える登録はできない。

## 6. 受け入れテスト（`scripts/test_skill_auto.js`、Node 標準のみ、既存テストの流儀に合わせる）
- ポリシー無し／disabled／台帳不整合 → `auto` 拒否。
- `approver` が "auto-policy" "tty-batch" の項目が `loadVault` で除外されず search_kb 経由で見えること。
- サブパス取得（/tree/…/path）、本文に `npm install` / `curl` / `.sh` / `pip install` を含む文書 → auto 拒否（一括承認対象）。
- 許可外の medium 規則（curl_wget・opaque_base64）→ 拒否。許可規則のみ（unlisted_host）→ 登録。
- 実データ読取テスト: 既存4承認の隔離フォルダに対し `auto` の判定を dry-run 関数で評価し、結果（どれが auto 可／一括行き）を出力する（登録はしない）。
- 文書のみ・NO_FLAGS・SHA固定 → 登録され、approver が `auto-policy`、search_kb から `vault:` で検索可能。
- `.sh` 同梱、`.js` 同梱、REVIEW、BLOCK_RECOMMEND、SHA 未固定、ファイル数超過、重複 hash → すべて拒否。
- 隔離ファイルを承認前に1バイト改変 → 拒否（TOCTOU）。
- `policy set` / `approve-batch` は TTY でない場合に拒否される。BLOCK は batch で除外される。既存 `test_skill_approve.js` の「承認系は全て TTY 必須」系テストが無変更で通る。
- ポリシー JSON を手で緩めて `auto` → 台帳不一致で拒否。
- 未知フラグ（`--force` 等）→ エラー。
- 既存スイート（`test_search_kb_baseline` `test_skill_vault` `test_skill_approve` `test_search_kb_vault` `test_skill_intake` `test_redteam_round2` 等、`scripts/test_*.js`）が全て従来結果のまま。

## 7. 報告（Generator）
結論と要点のみ。変更ファイル一覧、テスト結果（件数）、計画から逸脱した点、`QUESTIONS.md` に追記した点。全文ログは持ち込まない。
