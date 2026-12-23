---
title: "Antigravityを使いまくっていたら、キャッシュが大量に溜まっていた話"
source: "Zenn"
url: "https://zenn.dev/neptune/articles/884bb96f510b93"
date: "2026-12"
domain: "other"
tags: ["Antigravity", "macOS", "キャッシュ削除", "ディスク容量"]
score: 65
core_rule: "Antigravity Browser Extensionを長時間使用するとブラウザ操作のスクリーンショットが大量に蓄積しPCの容量を圧迫するため、適宜キャッシュを削除すべきである。"
anti_pattern: "長期間Antigravityを運用したまま、ログやブラウザ録画のキャッシュ肥大化を放置すること。"
---

## 1. 解決する課題（Problem）
- AIのブラウザ自動操作機能によって生成された膨大な画像ファイル（スクリーンショット）がローカルストレージを圧迫するボトルネックを解決する。

## 2. 実践ルール・判断基準（Actionable Rules）
- **IF** PCの空き容量が急激に減った場合 **THEN** `~/.gemini/antigravity/browser_recordings` ディレクトリを確認する。
- **IF** 不要な古い会話やセッションがある場合 **THEN** 該当するフォルダ内の画像ファイルを削除してディスク容量を解放する。
- **IF** さらに容量を確保したい場合 **THEN** `~/.gemini/antigravity/brain` ディレクトリも確認対象とする（※過去の会話参照に影響するため自己責任で行うこと）。

## 3. 避けるべきアンチパターン（Anti-Patterns）
- ディスク容量の圧迫原因を調査せずにシステム全体でファイルを手当たり次第に削除すること。
- 過去の会話履歴への影響を考慮せずに必要な脳内データや録画を全消しすること。
