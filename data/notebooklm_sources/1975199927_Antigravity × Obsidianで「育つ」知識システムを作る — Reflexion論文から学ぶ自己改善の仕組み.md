---
title: "Antigravity × Obsidianで「育つ」知識システムを作る — Reflexion論文から学ぶ自己改善の仕組み"
source: "Zenn"
url: "https://zenn.dev/enushi/articles/20260115_antigravity-obsidian-reflexion"
date: "2026-12"
domain: "other"
tags: ["Reflexion", "Obsidian", "Zettelkasten", "Antigravity", "自己改善"]
score: 85
core_rule: "LLMエージェントに失敗や試行錯誤の振り返り（Reflection）を自然言語の記憶としてプロンプトに含めさせることで、ファインチューニングなしに推論能力や出力品質を向上させることができる。"
anti_pattern: "知識やプロンプトを静的なまま固定し、AIの実行結果の成否や学びをシステムにフィードバックせず同じ失敗を繰り返させること。"
---

## 1. 解決する課題（Problem）
- AIエージェントや知識管理システム（Obsidianなど）において、過去の失敗や良かったアプローチの学習履歴が反映されず、知識庫が静的で同じ失敗を繰り返してしまうボトルネックを解決する。

## 2. 実践ルール・判断基準（Actionable Rules）
- **IF** タスクを実行する場合 **THEN** 結果を評価し、失敗した理由や改善策を自然言語の反省ログ（ReflectionLog）として記憶させる。
- **IF** 知識カードを運用する場合 **THEN** YAMLフロントマターなどに経験値（exp_points）や信頼度（reliability）を持たせ、AIに自動更新させる仕組みを導入する。
- **IF** スコアリングシステムを構築する場合 **THEN** 過学習（Overfitting）を防ぐための「時間減衰（Time Decay）」や「探索（Exploration）」のアルゴリズムを考慮する。

## 3. 避けるべきアンチパターン（Anti-Patterns）
- すべての失敗ログをそのまま保持し続け、コンテキストやストレージを肥大化させること。
- スコアの低い知識を完全に排除し、局所解に陥ること。

## 4. 具体的なコード・構成テンプレート（Snippets / Examples）
---
title: "AIエージェントの自律学習"
tags: [obsidian, ai]
skill_data:
  exp_points: 42
  reliability: 0.95
  last_reflection: "専門用語の解説が不足していたので修正済み"
---
