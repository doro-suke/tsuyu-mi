---
title: "AntigravityでRemotionのSkillをつかって動画を作成してみた"
source: "Zenn"
url: "https://zenn.dev/nari007/articles/df1d4954e903e9"
date: "2026-12"
domain: "video-pipeline"
tags: ["Remotion", "Antigravity", "AIエージェント", "スキル拡張", "React動画生成"]
score: 75
core_rule: "AIエージェント環境でRemotionを利用する際は、対話型CLIの代わりにスキル導入や手動の最小構成構築（npm init video含む）を組み合わせることで動画生成を自動化すべきである。"
anti_pattern: "非対話型ターミナル環境で対話形式の標準CLI初期化コマンドをそのまま実行し、処理が停止すること。"
---

## 1. 解決する課題（Problem）
- AIチャット環境（非対話型ターミナル）において、標準の対話形式CLI（npx create-video@latestなど）を用いたプロジェクト初期化が困難であるボトルネックを解決する。

## 2. 実践ルール・判断基準（Actionable Rules）
- **IF** AIエージェント環境（Antigravity等）でRemotionを導入する場合 **THEN** `npx skills add remotion-dev/skills` を実行して専門知識を付与する。
- **IF** 標準の対話型CLIでエラーが発生する場合 **THEN** `npm init video` を使用するか、AIに設定ファイル（package.json等）を直接自律構築させる。
- **IF** 外部データから自動で動画を生成する場合 **THEN** `--props=./input-props.json` を指定してレンダリングコマンドを実行する。

## 3. 避けるべきアンチパターン（Anti-Patterns）
- 非対話型のAIターミナルで対話選択が必要なコマンドを実行し放置すること。
- レンダリング時のCLI仕様変更によるエラーログを無視して手動修正を行わないこと。

## 4. 具体的なコード・構成テンプレート（Snippets / Examples）
npx skills add remotion-dev/skills
npm init video
npx remotion render src/index.ts NewsVideo out.mp4 --props=./input-props.json
