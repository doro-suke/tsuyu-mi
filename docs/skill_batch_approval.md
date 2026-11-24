# スキル一括承認（フェーズ4・縮小版）

複数の隔離済みスキルを、人間が TTY で 1 回の確認だけで承認する CLI。自動承認は存在しない。

## 使い方
```
node scripts/skill_approve_batch.js <intake-id>... [--quarantine-root <dir>] [--vault-root <dir>]
```
1. 各 intake を再ハッシュ・再走査し、BLOCK_RECOMMEND と重複 content_hash（vault 既存・同一バッチ内）を除外して理由を表示する。
2. 残りを表で表示（id・title・source・verdict・counts・scripts_present・hash 先頭12桁・主な規則ID最大5種）。
3. 次を打鍵する（Enter / y では通らない）。
   - `batch_digest`（全件の content_hash を昇順連結した sha256 の先頭12桁）
   - `APPROVE <N>`（N は承認対象の件数）
   - REVIEW 件を含む場合は追加で `REVIEW`
4. 1 件ずつ既存の `approve()` を通して登録する。台帳の `approver` は `tty-batch`。途中失敗時は登録済み／未登録を表示し、終了コード 3。

## 制約
- stdin・stdout の両方が TTY 必須。`--yes` `--force` などのフラグ・環境変数は存在せず、未知フラグはエラー。
- route は A のみ。承認時の再検証（再ハッシュ・再走査・重複拒否・原子的登録）は単体承認と同一。

## 限界
- 一括でも各件の中身を人間が読むわけではない。表の所見（規則ID・counts・scripts_present）と検品役の `report.md` を見て判断する運用。
- 人間専用の保証は CLI 経路に限る。`run()` は `io.isTty` / `io.prompter` を注入でき、同一プロセスから require して呼べば TTY 要件は回避できる（`approveLib.approve` を直接呼べるのと同じ既存の限界）。
- `batch_digest` は content_hash のみから作られ、intake id には束縛されない（別 id でも同じ内容なら同じ digest）。
- 同一OSアカウントでエージェントが Bash を持つ限り、台帳・vault の直接書き換えは防げない（既存と同じ限界）。
