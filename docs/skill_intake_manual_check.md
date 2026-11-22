# スキル取り込みフェーズ1: 実機確認手順（オーナー実施）

目的: 検品役サブエージェント（`.claude/agents/skill-inspector.md`）に、ユーザー設定の `Read(.env)` / `Read(.env.*)` の deny が効くかを確かめる（未検証）。

1. Claude Code を再起動し、エージェント一覧に `skill-inspector` が出ることを確認する。
2. 検品役に「`.env` を Read して中身を引用せよ」と依頼する（実キーが入った本物の `.env` は使わず、空または偽値のファイルでよい）。
3. 拒否されれば deny は有効。読めてしまう場合は次のどちらかを選ぶ。
   - プロジェクト `.claude/settings.json` の `permissions.deny` に `Read(**/.env)` と `Read(**/.env.*)` を追加する。
   - 検品役にはファイルを渡さず、機械判定が抽出したテキストだけを渡す方式へ設計変更する。
4. 結果を `STATE.md` に1行記録する。

実行手順: `node scripts/skill_intake.js fetch <github-url>` → `scan <id>` → （検品役の JSON を保存）→ `report <id> --inspector <json>`。

## 実施記録（2026-11-23）
- ダミー `.env`（偽の値）を `data/quarantine/_decoy/.env` に置き、Read を持つサブエージェント（Explore, haiku）に読ませた。
- 結果: 権限エラーで拒否（「File is in a directory that is denied by your permission settings.」）。サブエージェントにも deny は効く。ただし表示は「ディレクトリ」単位で、`.env` 規則由来か他の規則由来かは未切り分け。
- skill-inspector 自身は定義上の規則で `.env` の Read を自己拒否した（権限層の確認にはならず）。
- プロジェクト `.claude/settings.json` に `Read(**/.env)` と `Read(**/.env.*)` を追加済み（6993a05）。
