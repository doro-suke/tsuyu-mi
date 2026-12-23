---
title: "GodotエディタをAIエージェントから操作できる「Xogot AI」が無料・オープンソースで公開。今週のゲーム開発関連ツールまとめ｜ゲームメーカーズ"
source: "ゲームメーカーズ"
url: "https://gamemakers.jp/article/2026_12_12_153785/"
date: "2026-12"
domain: "godot-impl"
tags: ["Godot 4.4", "Xogot AI", "Blender 5.3.1", "Claude Code", "オープンソース"]
score: 65
core_rule: "Godot 4.4以降のプロジェクトでは、外部AIエージェントから直接エディタ操作が可能な「Xogot AI」を活用してレベルデザインやUI構築を効率化すべきである。"
anti_pattern: "特記事項なし"
---

## 1. 解決する課題（Problem）
- GodotエディタのUIやレベルデザインの構築において、手動操作に依存している非効率な開発プロセスを解決する。

## 2. 実践ルール・判断基準（Actionable Rules）
- **IF** Godot 4.4以降の環境でAI駆動のゲーム開発を行う場合 **THEN** Windows/Linux用GodotアドオンおよびCLI「xo」として公開されている「Xogot AI」を導入し、Claude Code等のAIエージェントからエディタを直接操作させる。
- **IF** 3Dモデルデータを扱う場合 **THEN** Vulkan環境でのクラッシュが修正されたBlender 5.3.1を利用する。

## 3. 避けるべきアンチパターン（Anti-Patterns）
- 特記事項なし
