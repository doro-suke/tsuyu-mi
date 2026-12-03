---
title: "NotebookLM を Claude Code で使う：公式 MCP でメモを入れ、原本は Git に残す"
source: "Zenn"
url: "https://zenn.dev/motowo/articles/notebooklm-mcp-claude-code"
date: "2026-12"
domain: "other"
tags: ["NotebookLM", "Claude Code", "MCP", "Git", "ナレッジ管理"]
score: 90
core_rule: "ナレッジ管理においてNotebookLMは検索・探索用の「写し」として活用し、原文の書式・コード・表を担保するために原本は必ずGitに保持すべきである。"
anti_pattern: "NotebookLMや生成AIストレージを原本の置き場として信頼し、後からMarkdownの書式やコードブロックが復元できなくなること。"
---

## 1. 解決する課題（Problem）
- スクラップやメモが大量化（300件超）した際に従来のgrep検索では言い換えや文脈に対応できず探せなくなるボトルネックを、NotebookLMの公式MCP/APIをClaude Codeから統合することで解決する。

## 2. 実践ルール・判断基準（Actionable Rules）
- **IF** Claude CodeからNotebookLM公式MCPを接続する場合 **THEN** `headersHelper` スクリプトを用いて1時間で失効するアクセストークンを接続のたびに動的生成させる。
- **IF** NotebookLMにソースを同期する場合 **THEN** SHA-256ハッシュの対応表管理スクリプトを用いて差分検知を行い、変更分のみ古いソースを削除・再追加する。
- **IF** 検索結果から事実確認を行う場合 **THEN** AIの要約や回答をそのまま根拠とせず、出典のファイル名から必ずGit上の原文を読んで確認する。

## 3. 避けるべきアンチパターン（Anti-Patterns）
- 公式MCPの静的トークンを直接設定ファイルにハードコーディングして1時間後の有効期限切れエラーを放置すること。
- NotebookLMからのエクスポートデータ（生ソース）を取り出した際に、Markdownの見出しや表の区切り文字 `|` が失われる前提を見落として記事作成に流用すること。

## 4. 具体的なコード・構成テンプレート（Snippets / Examples）
```bash
# ~/.config/gcloud-notebook/mcp-headers.sh の例
#!/bin/sh
export CLOUDSDK_CONFIG="$HOME/.config/gcloud-notebook"
PROJECT_ID="<プロジェクト ID>"
TOKEN="$(/opt/homebrew/bin/gcloud auth application-default print-access-token 2>/dev/null)" || exit 1
printf '{"Authorization":"Bearer %s","x-goog-user-project":"%s"}\n' "$TOKEN" "$PROJECT_ID"
```
