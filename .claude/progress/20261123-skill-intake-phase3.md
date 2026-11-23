# スキル司書フェーズ3 進捗（2026-11-23）

## 完了コミット（未push）
- 5291b1d docs(intake): スキル司書フェーズ3計画書を追加
- 4f8c96d fix(intake): 短い/URL-safe/分割 Base64 の curl|bash 未検出を解消
- 0470dea feat(vault): 台帳のtitle/source/resolved_sha保護とroute B分離・昇格判定を追加
- 7ac8f0d feat(intake): ルートB統合ドラフト生成（distill）を追加
- efcc6b1 feat(vault): ルートB承認(--target)・route C候補可視化(candidates)を追加
- （本ファイル・QUESTIONS・マニュアル追記コミット）

## 実装内容
1. **QUESTIONS.md #14-a 解消**: `approvals.jsonl` に `title`・`source`・`resolved_sha`（および `route B` の `target_path`・`target_sha256`）を必須記録し、`loadVault` で全項目＋`counts_at_approval` を厳格照合（後方互換なし・fail-closed）。
2. **QUESTIONS.md #14-b 解消**: `intake_scan.js` の再スキャン下限（12文字）と `opaque_base64` 警告下限（40文字）を分離し、`CMD=<b64>` 境界・URL-safe Base64・複数行折り返し・文字列連結からのデコード再スキャンと `urls` 引き継ぎを実装。
3. **ルート B（Distill & Merge）**: 自動パッチ適用は行わず、`skill_intake.js distill` による非信頼ドラフト生成 ＋ 人間編集後の `skill_approve.js approve --route B --target <path>`（TTY必須）を実装。`loadVault` で `items`（route A）と `merged`（route B）を分離したため `search_kb.js` は無変更。
4. **ルート C 準備（`candidates`）**: 実配備（`--route C`）は `kb_feedback` 実績蓄積後のフェーズ 4 へ送り、適格判定コマンド `skill_approve.js candidates` のみを先行実装。

## 残課題（オーナー判断・次フェーズ）
- `git push` 承認（フェーズ 1〜3 累計コミット）。
- 実 vault でのルート A 運用・`kb_feedback` 蓄積後にルート C（テキストスキル限定・ローカルプロジェクト `.claude/skills/` 配備＆`revoke` 連動）の実装可否を判断。
