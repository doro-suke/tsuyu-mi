# 計画: スキル一括承認（フェーズ4・縮小版）

作成: 2026-11-24 / 状態: オーナー選択済み（選択肢1: 一括承認のみ。自動承認は実装しない）
前提: `.claude/plans/skill-intake-phase2.md` `phase3.md`。旧案 `skill-intake-phase4-auto.md` は**実装しない**（参考のみ）。

## 0. 目的と原則
複数の隔離済みスキルを、**人間が TTY で1回の確認だけ**で承認できるようにする。人間の打鍵は残す。
- 自動承認・ポリシー・`--yes` 系フラグ・環境変数分岐は一切作らない。TTY（stdin/stdout 両方）必須。
- BLOCK_RECOMMEND は承認不可（除外して理由表示）。route は A のみ。
- 各件は既存の承認時再検証（content_hash 再計算・`scanQuarantine` 再実行・重複拒否・原子的登録）を必ず通す。承認コアは既存 `approve()` を呼ぶ。

## 1. 変更対象
| ファイル | 操作 | 内容 |
|---|---|---|
| `scripts/skill_approve_batch.js` | 新規 | 別CLI。`<intake-id>...` を受け、TTY 必須で一括承認。`skill_approve.js` は変更しない |
| `scripts/lib/skill_approve.js` | 最小変更 | `approve()` に `approver`（既定 "tty"）引数を追加し台帳へ渡すだけ |
| `scripts/lib/skill_vault.js` | 最小変更 | 台帳追記の `approver: 'tty'`（388行付近）をパラメータ化。`validateEntry`/`loadVault` が `approver:"tty-batch"` を除外しないこと |
| `scripts/test_skill_approve_batch.js` | 新規 | 受け入れテスト |
| `docs/skill_batch_approval.md` | 新規 | 使い方・限界 |

触らない: `scripts/skill_approve.js`、`scripts/search_kb.js`、`scripts/lib/intake_scan.js`、`data/bookmarks.json`、`data/kb_feedback.json`、`STATE.md`、`WIP.md`、`.github/`、`~/.claude/`、既存テストの既存行。依存追加なし（Node 標準のみ）。
**注意**: `scripts/lib/skill_approve.js` と `scripts/lib/skill_vault.js` には他セッションの未コミット変更（keywords_ja/use_cases）がある。`git checkout/restore/stash/reset/commit` は禁止。既存差分を壊さず最小の追記だけを行う。

## 2. 動作
1. 各 intake-id を事前検証（隔離ディレクトリ存在・再ハッシュ・再走査）。BLOCK_RECOMMEND と重複 hash は除外し理由を表示。除外のみで残りが0件なら終了。
2. 残った件を1画面の表で表示: id・title・source・verdict・counts(high/medium/low)・scripts_present・hash先頭12桁。REVIEW 件は明示。主な所見の規則IDを件ごとに最大5種表示。
3. 確認: **全件の content_hash を昇順連結した sha256 の先頭12桁** と、件数入りの確認語 `APPROVE <N>` を打鍵（Enter/y では通らない）。REVIEW 件を含む場合は追加で `REVIEW` も打鍵。
4. 台帳へ1件ずつ `approver:"tty-batch"` で既存の `approve()` 経由で登録。途中失敗時は登録済み／未登録を明示して非ゼロ終了。
5. 未知フラグ・`--force` `--yes` はエラー。

## 3. 限界（docs に正直に書く）
- 一括承認でも、各件の中身を人間が読むわけではない。表の所見（規則ID・counts・scripts_present）と、検品役の `report.md` を見て判断する運用。
- 同一OSアカウントでエージェントが Bash を持つ限り、台帳・vault の直接書き換えは防げない（既存と同じ限界）。

## 4. 受け入れテスト（`scripts/test_skill_approve_batch.js`、既存テストの流儀に合わせる）
- TTY でない場合に拒否（stdin のみ／stdout のみ TTY の両方）。
- 確認語・ハッシュの誤入力、`APPROVE <N>` の N 違いで拒否し vault 無変更。
- BLOCK_RECOMMEND・重複 hash は除外される。全件除外なら何も登録されない。
- 承認時の隔離ファイル改変（1バイト）→ その件は拒否。
- 複数件が登録され、台帳 `approver` が "tty-batch"、`loadVault` / search_kb の `vault:` で見える。
- 未知フラグ・`--yes`・`--force` はエラー。
- 既存スイート（`scripts/test_*.js` 全て）が従来結果のまま FAIL 0。

## 5. 報告（Generator）
結論と要点のみ。変更ファイル一覧、各スイートの PASS/FAIL 件数、計画からの逸脱点（あれば `QUESTIONS.md` に追記のみ）。全文ログは持ち込まない。
