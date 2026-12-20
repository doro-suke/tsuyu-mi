---
title: "Claude Codeのハーネス設計で避けたい9つのアンチパターンと解決例 - Qiita"
source: "Qiita"
url: "https://qiita.com/nogataka/items/5a15941bf2b99e00aee5"
date: "2026-12"
domain: "other"
tags: ["Claude Code", "ハーネス設計", "プロンプト最適化", "エージェント評価"]
score: 92
core_rule: "Claude Codeの作業効率化と品質維持のためには、過剰なルールや無駄な委譲（アンチパターン）を監査コマンドで排除し、合格率と1件あたりのコスト・所要時間を実測して採用判断を下すべきである。"
anti_pattern: "以前の失敗を防ぐために「毎回別の担当に調査させる」「確認を何度も挟む」といった冗長なルールをCLAUDE.mdに残し続け、無駄なトークン消費と作業遅延を招くこと。"
---

## 1. 解決する課題（Problem）
- Claude Codeを用いた開発やAIエージェントの運用において、過去の失敗を引きずった過剰な制約（毎回確認・無条件の委譲など）により、トークン費用や所要時間が肥大化するボトルネックを解決する。

## 2. 実践ルール・判断基準（Actionable Rules）
- **IF** エージェントの挙動に無駄な調査や不要な再確認が発生している場合 **THEN** `/doctor prompt-audit` や `/claude-api harness-audit` を用いてCLAUDE.mdやハーネスの設定を点検する。
- **IF** 調査やレビューの条件を見直す場合 **THEN** 無条件の委譲ではなく「画面側で原因を特定できない場合に限り委譲する」など条件付きのルールに書き換える。
- **IF** プロンプト変更の効果を検証する場合 **THEN** 失敗した回の費用や所要時間も含めて試行（例: 5回）し、「テストに合格した修正1件あたりの費用」を算出して比較する。

## 3. 避けるべきアンチパターン（Anti-Patterns）
- あらゆる状況でClaudeに「毎回、細心の注意を払う」「毎回別のAIにレビューさせる」といった曖昧で過剰な制約を課すこと。
- 効率化の検証時に、テストに失敗して脱落した回のコストや時間を集計から除外すること。

## 4. 具体的なコード・構成テンプレート（Snippets / Examples）
```bash
# Claude Codeの監査コマンド実行例
claude update
claude
/doctor prompt-audit

# 自作エージェントのハーネス点検
/claude-api harness-audit
```
