---
title: "非エンジニアが自然言語で使うAntigravity｜毎日のリリースノート確認→スライド化→チャット通知を自動化するプロトタイプを作ってみた"
source: "Zenn"
url: "https://zenn.dev/densan_techblog/articles/51e5a9e450a22c"
date: "2026-12"
domain: "other"
tags: ["Antigravity", "自動化", "Googleスライド", "Google Chat", "リリースノート"]
score: 65
core_rule: "非エンジニアでも自然言語でやりたいこととお手本を明確に指示すれば、自動化スクリプトやスライド生成のプロトタイプをAIエージェントに構築させることができる。"
anti_pattern: "デザインやレイアウトを言葉だけで細かく指示し、AIに誤解や手戻りを発生させること。"
---

## 1. 解決する課題（Problem）
- 日々のリリースノートの確認と要約作業が繁雑で、内容が頭に入りにくいボトルネックを解決する。

## 2. 実践ルール・判断基準（Actionable Rules）
- **IF** 外部連携や資料作成をAIに自動化させる場合 **THEN** 「見に行くページ」「アウトプット先」「お手本スライド」「通知先」の4項目を明文化して渡す。
- **IF** スライドのデザインを指定する場合 **THEN** 言葉で説明せず、既存のGoogleスライドをお手本としてURLをそのまま提示する。
- **IF** プロトタイプを初回作成する場合 **THEN** 細かい仕様を詰めず、雑な指示でも一度全自動で動かしてから改善を行う。

## 3. 避けるべきアンチパターン（Anti-Patterns）
- 仕様を完璧に言語化しようとして着手を見送ること。
- 外部APIやWebhook URLをハードコードして外部公開リポジトリに誤ってコミットすること。

## 4. 具体的なコード・構成テンプレート（Snippets / Examples）
gemini-release-tracker/
├── check_release_notes.py
├── build_slides_batch.py
├── notify_chat.py
├── run_demo.sh
├── state.json
└── .env
