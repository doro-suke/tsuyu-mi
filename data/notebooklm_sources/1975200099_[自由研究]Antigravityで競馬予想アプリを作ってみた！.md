---
title: "[自由研究]Antigravityで競馬予想アプリを作ってみた！"
source: "Zenn"
url: "https://zenn.dev/densan_techblog/articles/a0363eff3dfe45"
date: "2026-12"
domain: "other"
tags: ["LightGBM", "BigQuery", "Cloud Run", "AIエージェント", "ハーネスエンジニアリング"]
score: 85
core_rule: "AI駆動開発におけるデグレードを防ぐため、不変条件をRulesに定義し、事前6段階の自動検証（dry_run等）を通過した場合のみ本番同期するハーネス構造を構築すべきである。"
anti_pattern: "すべての制約事項や手順をチャット上の指示だけに依存させ、機能追加のたびに過去の前提条件を崩壊させること。"
---

## 1. 解決する課題（Problem）
- AI駆動開発で機能やファイル数が増加するにつれて、過去の前提条件や制約が抜け落ち、デグレード（予期せぬバグや仕様反転）が頻発するボトルネックを解決する。

## 2. 実践ルール・判断基準（Actionable Rules）
- **IF** AIエージェントにコード変更や実装を指示する場合 **THEN** ドメインの不変条件（未来リーク禁止、オッズ分離等）を `GEMINI.md` などのRulesに短く明記して常時読み込ませる。
- **IF** ローカルでの修正を本番環境へ反映する場合 **THEN** 構文チェック・静的リーク検査・BigQuery dry_run事前検証などの6段階チェックを必ず実行し、1つでも失敗した場合は同期を停止させる。
- **IF** 予測データや重要スコアを管理する場合 **THEN** 確定後の再集計で値が変動しないよう、発走前スナップショット（locked_pre_race_predictions）としてデータベースに凍結保存する。

## 3. 避けるべきアンチパターン（Anti-Patterns）
- レース終了後の再集計バッチで予測スコアや印（◎/○）を再計算し、発走前の予測結果を上書きすること。
- コードの変更部分だけを部分置換（REPLACE）してCTEカラム不整合やパース破綻を引き起こすこと。
- テストや事前の静的解析を行わずに、そのまま本番環境でクエリやスクリプトを実行すること。

## 4. 具体的なコード・構成テンプレート（Snippets / Examples）
```python
# 事前検証と一括同期のガードレール構成例（概念）
def verify_and_deploy():
    run_syntax_and_static_checks()     # 1. 構文＆静的不変条件チェック
    run_sql_leak_checks()              # 2. SQL静的リーク・ロック検査
    run_bq_dry_runs()                  # 3. BigQuery dry_run 事前妥当性検証
    run_data_quality_asserts()         # 4. データ品質＆主要ビュー疎通確認
    run_discord_payload_validation()   # 5. Discord通知分割のドライラン検証
    run_infra_api_checks()             # 6. インフラ設定のAPI確認
    
    # すべて通過した場合のみ一貫同期＋ハッシュ一致検証
    sync_bundle_and_verify_hash()
```
