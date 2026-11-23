# QUESTIONS.md — 仕様の曖昧・矛盾と仮実装

スキル取り込みフェーズ1（計画: `.claude/plans/skill-intake-phase1.md`）で生じた疑問。オーナー判断待ち。

## #1 検品役 JSON の未知キー（計画 §5 と §6 テスト21 の食い違い）
- §5「未知キーは破棄」／§6 テスト21「未知キー → 『無効』表示、中身は載せない」。
- 仮実装: 受け入れ基準（テスト21）を優先し、**未知キーがあれば無効**（`intake_report.js` の `validateInspector`）。欠落キーも無効。

## #2 先頭 BOM の扱い（計画 §3.2 は U+FEFF を high と記載）
- Windows で貼り付けたファイルは先頭に BOM が付きやすい。
- 仮実装: **先頭1文字目の BOM のみ low（`leading_bom`）**、それ以外の U+FEFF は high。

## #3 `scripts_present` を立てる条件
- 計画どおり「許可拡張子以外はすべて `not_allowed_ext`」とし、画像・LICENSE など無害なものでも `scripts_present: true`（fail-closed）。結果として REVIEW になる。緩めるなら拡張子の許可/拒否表を決める必要あり。

## #4 計画にない medium ルールの追加
- 素の `curl` / `wget`（パイプなし）を `shell_exec: medium (curl_wget)` とした（難読化されたダウンロード手順の取りこぼし防止）。不要なら削除可。

## #5 opaque_blob のしきい値
- Base64: 40文字以上で、復号しても可読テキストにならず、大文字・小文字・数字を全て含むものを medium。可読テキストに復号できれば深さ2まで再スキャン（超過は medium）。
- 16進: 100桁以上を medium（SHA-256 の64桁は通常の記載なので対象外）。

## #6 `credentials` / `eval` / `sudo` を high にした影響
- 計画どおり high。通常の解説文に出ても BLOCK_RECOMMEND になる（偽陽性）。運用で多ければ medium へ下げるか、コードフェンス内のみ high にするか要判断。

## #7 許可ホスト表
- `github.com`、`raw.githubusercontent.com`、`docs.anthropic.com`、`anthropic.com`、`docs.claude.com`、`code.claude.com`、`modelcontextprotocol.io`、`nodejs.org`、`developer.mozilla.org`。それ以外は medium（ホスト別に1件）。

## #8 URL の ref にスラッシュが含まれる場合
- `tree/<ref>/<path>` は曖昧。前から順に「ref 候補」を `commits/<ref>` で解決し、最初に成功したものを採用（`feature/x` 等に対応）。同名の短い ref が先に存在すると誤解決しうる。

## #9 検品役 JSON の各文字列の上限
- 計画に `summary<=400` `note<=120` `quote<=160` のみ記載。`overlap.ref<=200`、`findings.file<=260`、`line` は 0〜10,000,000 の整数と仮定した。

## #10 ステップ外の確認事項（§7、実機確認が必要）
- 検品役サブエージェントに `Read(.env)` の deny が効くかは未検証（実機でオーナー確認）。
- 提案（generator は変更しない）: プロジェクト `.claude/settings.json` の `permissions.deny` に `Read(**/.env)` と `Read(**/.env.*)` を追加するか、効かない場合は機械判定が抽出したテキストだけを検品役に渡す方式へ変更。

---

## フェーズ2（ステップ2〜4）の仮実装

### #11 台帳（`approvals.jsonl`）の連鎖ハッシュ仕様
- 仮実装: 1行目の `prev_hash` を `null` とし、2行目以降は「直前行の改行を除く UTF-8 文字列の SHA-256」を `prev_hash` として記録する（`scripts/lib/skill_vault.js`）。加えて読み込み時に `entry.json` の各フィールドとも突き合わせる。

### #12 `extractTitle` のリポジトリ名フォールバック形式
- 仮実装: `SKILL.md` の frontmatter `name` および最初の H1 が見つからない場合、GitHub URL からは `<repo>` 単体ではなく `<owner>/<repo>` 形式を返すようにした（別オーナーの同名リポジトリとの区別のため）。

### #13 `skill_approve.js list` の TTY 要件
- 仮実装: `approve` と `revoke` は `stdin.isTTY && stdout.isTTY` を必須とし、読み取り専用の `list` は非 TTY でも実行可能とした。

### #14 vault 台帳が title / source を保護していない（2026-11-23 評価で指摘・未対応）
- entry.json の `title` と `source` は台帳照合にも content_hash にも含まれず、同一アカウントで書き換えると出所ラベルを偽装できる。
- 台帳に両項目を含めれば検知できるが、台帳形式（#11）とテストの変更を伴う。フェーズ2の限界（同一OSアカウントの直接書込）の範囲として据え置き、次フェーズで判断する。
- 併せて次フェーズ課題: 走査器が base64 化した `curl | bash` を BLOCK にしない。
