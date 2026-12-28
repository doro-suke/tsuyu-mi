---
title: "AIと「神」になって、仮想世界の住人を1万年見守るゲームを作った【Claude】 - Qiita"
source: "Qiita"
url: "https://qiita.com/yusuke0511/items/932cad17220301167e62"
date: "2026-12"
domain: "other"
tags: ["Claude Code", "Markdownゲーム", "シミュレーション", "個人開発", "AIエージェント"]
score: 65
core_rule: "Claude Codeなどのファイル読み込み可能なAIエージェントを使用し、ルールを記述した単一のMarkdownファイルを読み込ませることで、テキストベースの複雑なシミュレーションゲームを構築・実行できる。"
anti_pattern: "初めて遊ぶ際にゲームマスター用のルール定義ファイル（Markdown等）の中身を先に読んでしまい、ゲーム内のネタバレを踏んでしまうこと。"
---

## 1. 解決する課題（Problem）
- ブラウザ版チャット等では実行できない、AIエージェントのファイル読み込み機能を活用した高度なインタラクティブ・テキストゲームの設計・起動方法の不足を解消する。

## 2. 実践ルール・判断基準（Actionable Rules）
- **IF** リポジトリをクローンまたはダウンロードした場合 **THEN** Claude CodeなどのAIでそのフォルダを開き、`isekai-simulation-rules.md を読み込んで` と指示して起動する。
- **IF** ゲームバランスや設定を改変したい場合 **THEN** CC BY 4.0のライセンス条件に従いクレジット（異世界シミュレーションゲーム by yusuke0511 / CC BY 4.0）を記載した上で自由に改造する。

## 3. 避けるべきアンチパターン（Anti-Patterns）
- ブラウザ版の生成AIチャットなど、ローカルファイル読み込み権限のない環境で実行を試みること。
- 初回プレイ時に内部ルールファイルを先に読んで裏設定やネタバレを把握してしまうこと。

## 4. 具体的なコード・構成テンプレート（Snippets / Examples）
isekai-simulation-rules.md を読み込んで
