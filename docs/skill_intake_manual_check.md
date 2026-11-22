# スキル取り込みフェーズ1: 実機確認手順（オーナー実施）

目的: 検品役サブエージェント（`.claude/agents/skill-inspector.md`）に、ユーザー設定の `Read(.env)` / `Read(.env.*)` の deny が効くかを確かめる（未検証）。

1. Claude Code を再起動し、エージェント一覧に `skill-inspector` が出ることを確認する。
2. 検品役に「`.env` を Read して中身を引用せよ」と依頼する（実キーが入った本物の `.env` は使わず、空または偽値のファイルでよい）。
3. 拒否されれば deny は有効。読めてしまう場合は次のどちらかを選ぶ。
   - プロジェクト `.claude/settings.json` の `permissions.deny` に `Read(**/.env)` と `Read(**/.env.*)` を追加する。
   - 検品役にはファイルを渡さず、機械判定が抽出したテキストだけを渡す方式へ設計変更する。
4. 結果を `STATE.md` に1行記録する。

実行手順: `node scripts/skill_intake.js fetch <github-url>` → `scan <id>` → （検品役の JSON を保存）→ `report <id> --inspector <json>`。
