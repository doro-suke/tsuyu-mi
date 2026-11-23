# 外部スキル承認 CLI（`skill_approve.js`）実機確認手順とセキュリティ限界

この文書は、フェーズ2で導入した人間専用承認 CLI（`scripts/skill_approve.js`）について、Windows 環境における TTY ゲートの実機確認手順、技術的限界、およびオーナー向けの `.claude/settings.json` 設定提案をまとめたものです。

---

## 1. TTY 要件の実機確認手順（オーナー実施）

`skill_approve.js approve` および `revoke` は `process.stdin.isTTY && process.stdout.isTTY` の両方が `true` である場合のみ実行を許可します。以下の 3 環境で動作を確認してください。

### (a) Claude Code の `!` 実行
Claude Code セッション内で以下を実行して `isTTY` の挙動を確認します：
```text
!node -e "console.log({ stdin: Boolean(process.stdin.isTTY), stdout: Boolean(process.stdout.isTTY) })"
```
- どちらかが `false` の場合（期待される安全側の挙動）、`!node scripts/skill_approve.js approve ...` は TTY 拒否エラーで終了します。
- その場合は「**オーナーが自分の別ターミナル（PowerShell / Windows Terminal）を開いて実行する**」を正式運用とします（AI セッションと分離されるため、むしろ安全側です）。

### (b) PowerShell / Windows Terminal
Windows Terminal（PowerShell）でリポジトリルートを開き、以下を実行します：
```powershell
node -e "console.log({ stdin: Boolean(process.stdin.isTTY), stdout: Boolean(process.stdout.isTTY) })"
```
- `{ stdin: true, stdout: true }` が表示されることを確認します。
- 続けてテスト用の承認フロー（または `list`）を確認します：
```powershell
node scripts/skill_approve.js list
```

### (c) Git Bash（mintty）
Git Bash（mintty）で以下を実行します：
```bash
node -e "console.log({ stdin: Boolean(process.stdin.isTTY), stdout: Boolean(process.stdout.isTTY) })"
```
- Git Bash（mintty）では Windows 版 Node.js が TTY を認識できず `{ stdin: false, stdout: false }` になることがあります。
- `false` の場合は Git Bash からの直接実行は不可となるため、PowerShell / Windows Terminal を使用してください（※ `winpty` 等のラッパーは使用しない運用を推奨します）。

---

## 1.5 ルート B（Distill & Merge）およびルート C 候補確認の運用手順（フェーズ3追加）

1. **統合ドラフト生成（隔離領域内のみ・ターゲット無変更）**:
   ```powershell
   node scripts/skill_intake.js distill <intake-id> --target <path-to-rules.md>
   ```
   - `BLOCK_RECOMMEND` は拒否されます。`data/quarantine/<intake-id>/distill_draft.md` を人間が読み、必要な知見だけを `<path-to-rules.md>` へ手動反映してください（200 行予算に注意）。
2. **反映後の承認・台帳記録（別ターミナル TTY 必須）**:
   ```powershell
   node scripts/skill_approve.js approve <intake-id> --route B --target <path-to-rules.md>
   ```
   - `intake_id`、`content_hash` 先頭 12 桁、（`REVIEW` なら `REVIEW`）、`MERGE`、`target_hash` 先頭 8 桁を打鍵照合します。
   - 誤って取り込んだ場合も `revoke <vault-id>` は対象ファイルを自動改変しないため、手動で差し戻してください。
3. **ルート C 昇格候補の確認（読み取り専用・非 TTY 可）**:
   ```powershell
   node scripts/skill_approve.js candidates
   ```
   - `kb_feedback.json` の実測に基づき、直近 30 日以内の文脈付き `useful >= 3` かつ異なる `query` 文脈 `>= 2` 等の昇格条件を満たす項目を表示します（実配備 `--route C` はフェーズ 4 以降）。

---

## 2. 設計上の技術的限界（完全防御ではない）

`skill_approve.js` の TTY ゲートおよび打鍵照合は、**通常動作・プロンプト注入・誤操作によって AI エージェントが勝手に承認を記録することを防ぐ**ための機構です。以下の限界があります：

1. **同一 OS アカウント上の強制力限界**:
   - エージェントがオーナーと同一の Windows アカウント権限でシェル（Bash 等）を実行できる環境では、悪意ある／完全に制御を奪われたエージェントが以下を行うことを OS レベルで防ぐことはできません：
     - `data/skill_vault/` 配下に直接ファイル・`entry.json`・`approvals.jsonl` を書き込む（Windows の読み取り専用属性は助言的であり解除可能）。
     - Node.js で `require('./scripts/lib/skill_approve.js')` や `require('./scripts/lib/skill_vault.js')` を直接呼び出してモック `confirm` を渡す。
     - **疑似端末（POSIX の `script`、Windows の `winpty` / ConPTY 等）を起動して TTY ゲートを通過する**。
2. **台帳（`approvals.jsonl`）の改ざん検知の限界**:
   - `prev_hash` による連鎖ハッシュは、途中の1行の書き換えや削除を検知するためのものであり、ファイル全体を最初から再構築された場合は検知できません。
   - 検知は、`search_kb.js` / `list` 読み込み時の実ファイル再ハッシュ検証、およびオーナー自身が `node scripts/skill_approve.js list` で意図しない登録がないか目視確認することに依存します。
3. **ルート B / ルート C の限界（フェーズ3）**:
   - `approve --route B` は人間が編集した後の対象ファイルの存在と SHA-256 を記録するものであり、非信頼データから危険な指示を誤ってルールファイルへ転記していないかの意味的検証までは行いません。
   - フェーズ 3 時点でも `.claude/skills/` への実配備（`--route C`）経路は無効化されており、外部スキルが実行コンテキストへ自動ロードされることはありません。

---

## 3. オーナー向け `.claude/settings.json` deny 提案（任意・減速帯）

AI セッションからの誤操作・プロンプト注入による直接アクセスをさらに抑制したい場合、オーナーの判断で `.claude/settings.json` の `permissions.deny` に以下を追加することを検討してください（※ 本フェーズでは自動編集していません）。

```json
{
  "permissions": {
    "deny": [
      "Bash(node scripts/skill_approve.js:*)",
      "Edit(data/skill_vault/**)",
      "Write(data/skill_vault/**)"
    ]
  }
}
```

> **注意**: `Bash(...)` の deny ルールはコマンド表現の言い換え（例: 相対パス・ラッパースクリプト等）で回避可能な「減速帯」に過ぎません。根本的な分離は、承認作業を AI セッション外の別ターミナルで行う運用と、オーナーによる定期的な `list` 確認によって担保します。
