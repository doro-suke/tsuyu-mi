---
title: "Claude Code・Codex との壁打ちで業務フローを図にし、改善の打ち手を作る「業務改善くん」を作った"
source: "Zenn"
url: "https://zenn.dev/emuni/articles/workflow-improvement-kun-agent-cli"
date: "2026-12"
domain: "other"
tags: ["Claude Code", "Codex", "CLI連携", "サンドボックス", "プロセス管理"]
score: 92
core_rule: "AIエージェントのCLIを安全に統御するため、デフォルトでユーザー設定・MCP・プラグインを完全に切り離し、子プロセスのグループ制御やサンドボックス外でのコミット代行によってセキュリティと信頼性を担保すべきである。"
anti_pattern: "ユーザーの全設定や権限バイパスフラグ付きでAI CLIを起動し、予期せぬフックの暴走や外部アクセス、サンドボックス内でのGit書き込みエラーを招くこと。"
---

## 1. 解決する課題（Problem）
- AIエージェントのCLI（Claude Code、Codex）を外部からサブプロセスとして起動・制御する際、利用者の既存設定やMCPツール、サンドボックス制約（.git書き込み不可、孫プロセスの残りなど）によりプロセスがハングしたりセキュリティリスクが生じる課題を解決する。

## 2. 実践ルール・判断基準（Actionable Rules）
- **IF** Claude Code や Codex などの AI CLI を子プロセスとして起動する場合 **THEN** `--setting-sources` や `--ignore-user-config` などの引数を用いて利用者の独自フック・MCP・プラグインを完全に無効化して孤立状態で起動する。
- **IF** エージェントにコード修正・初期プロトタイプ作成を依頼する場合 **THEN** `--dangerously-skip-permissions` は使わず、許可するツールやコマンド（`Read`、`Edit`、個別の安全な `git` 下位コマンド等）を厳格にホワイトリスト形式で指定する。
- **IF** サンドボックス環境（例: Codex の `-s workspace-write`）で `.git` への書き込みが制限される場合 **THEN** エージェントに直接コミットさせず、エージェント終了後にアプリケーション側がサンドボックス外で安全に `git commit -q --no-verify` を実行して残りの変更を回収する。
- **IF** エージェントが起動した子プロセス・孫プロセス（開発サーバーやパッケージマネージャ）がパイプを持ったままハングする場合 **THEN** プロセスグループ単位で `SIGTERM` を送信し、タイムアウト時（例: 3秒）に `SIGKILL` を送ってパイプを強制破棄する。

## 3. 避けるべきアンチパターン（Anti-Patterns）
- AI CLI に `--dangerously-skip-permissions` などの全権限スキップフラグを渡して実行すること。
- エージェントのセッションに依存し、会話履歴や業務フローの保持をCLI側に委ねること。
- エージェントに `.git/hooks` や `core.hooksPath` を自由に書き換え可能な状態でコミット権限を与えること。

## 4. 具体的なコード・構成テンプレート（Snippets / Examples）
export const CLAUDE_ISOLATION_ARGS = ["--setting-sources", "project,local", "--strict-mcp-config", "--disable-slash-commands"];

export const CLAUDE_AUTONOMOUS_DISALLOWED_TOOLS = [
  "Bash(git push *)",
  "Bash(git remote *)",
  "Bash(git config *)",
  "Bash(curl *)",
  "Bash(wget *)",
  "Bash(rm -rf /*)",
  "Bash(sudo *)"
];

const LEFTOVER_COMMIT_ARGS = ["-c", "core.hooksPath=/dev/null", "commit", "-q", "--no-verify", "-m", AGENT_LEFTOVER_COMMIT_MESSAGE];
