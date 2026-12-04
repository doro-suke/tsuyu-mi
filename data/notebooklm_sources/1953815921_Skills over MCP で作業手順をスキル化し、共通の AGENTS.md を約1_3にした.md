---
title: "Skills over MCP で作業手順をスキル化し、共通の AGENTS.md を約1/3にした"
source: "Zenn"
url: "https://zenn.dev/marvelousu/articles/skills-over-mcp-practice"
date: "2026-12"
domain: "other"
tags: ["MCP", "FastMCP", "SKILL.md", "Claude Code", "Python"]
score: 85
core_rule: "長大なAGENTS.mdをスリム化するため、作業手順をSKILL.mdとして切り出しMCPサーバー経由でオンデマンドに取得させるべきである。"
anti_pattern: "あらゆる作業手順やクラウド環境の同期ルールをすべて共通のAGENTS.mdに直接書き込んで肥大化させること。"
---

## 1. 解決する課題（Problem）
- AIエージェント用の共通設定ファイル（AGENTS.md等）が長文化し、コンテキストの圧迫や指示の見落としが発生するボトルネックを解決する。

## 2. 実践ルール・判断基準（Actionable Rules）
- **IF** AIエージェントに特定の作業手順を実行させたい場合 **THEN** 手順を記述した `SKILL.md` を作成し、MCPサーバーのリソースとして登録する。
- **IF** MCPサーバーでスキルを公開する場合 **THEN** 先頭のYAMLメタデータに `name` と `description` を持たせ、クライアント側からの `resources/list` および `resources/read` で動的に取得させる。
- **IF** 環境に応じたチェックや処理が必要な場合 **THEN** 手順の判断ロジックは `SKILL.md` に記載し、ファイル存在確認やコマンド実行などの実処理はMCPの `tools/call` に委任する。

## 3. 避けるべきアンチパターン（Anti-Patterns）
- 複数のエージェントやマシンごとに同じ手順書ファイルを個別にコピー＆ペーストして管理すること。
- 毎回変化する環境固有の変数値やビルド成果物の値などを静的な手順書に直接書き写すこと。

## 4. 具体的なコード・構成テンプレート（Snippets / Examples）
from pathlib import Path
from mcp.server.fastmcp import FastMCP

root = Path(__file__).resolve().parent
mcp = FastMCP("config-guide")

@mcp.resource(
    "example://skills/check-config/SKILL.md",
    name="check-config",
    description="アプリを起動する前に設定ファイルを確認する",
    mime_type="text/markdown",
)
def read_skill() -> str:
    return (root / "check-config" / "SKILL.md").read_text(encoding="utf-8")

@mcp.tool()
def config_exists() -> bool:
    """Check whether app.toml exists next to serve.py."""
    return (root / "app.toml").is_file()

if __name__ == "__main__":
    mcp.run(transport="stdio")
