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

### #14 vault 台帳が title / source を保護していない（2026-11-23 評価で指摘 → **フェーズ3で解決済み**）
- **対応内容**: `approvals.jsonl` の `approve` / `revoke` 両レコードに `title`・`source`・`resolved_sha`（および `route === 'B'` の `target_path`・`target_sha256`）を記録し、`loadVault` で `counts_at_approval` を含めて完全一致検証（旧形式台帳は後方互換なし・fail-closed で拒否）。
- **Base64 化 `curl | bash` 対策**: `intake_scan.js` において再スキャン対象下限（12文字）と `opaque_base64` 警告下限（40文字）を分離し、`CMD=<b64>` 境界・URL-safe Base64・複数行折り返し・文字列連結からのデコード再スキャンと `urls` 引き継ぎを実装。短い/連結/折り返し候補は `high`/`medium`（または許可外 URL）ヒット時のみ採用し偽陽性を抑止。

---

## フェーズ3（ルート B / C 準備）の仮実装・判断

### #15 ルート B（Distill & Merge）の非自動反映と手動ロールバック
- **仮実装**: 自動パッチ適用はプロンプトインジェクション常駐化のリスクがあるため実装せず、`skill_intake.js distill <id> [--target <path>]` による隔離領域への非信頼引用ドラフト出力 ＋ 人間編集後の `skill_approve.js approve <id> --route B --target <path>`（TTY必須）による証跡台帳記録を採用した。
- **検索隔離**: `loadVault` は `items`（active route A）と `merged`（active route B）を分離して返すため、`search_kb.js` は変更せずルート B 項目を検索対象から除外している。
- **revoke 時**: 対象ファイルを自動改変・削除せず、台帳・entry を `revoked` にした上で手動ロールバック警告を出力する。

### #16 ルート C（実インストール）の昇格条件叩き台と未配備判断
- **判断**: `data/skill_vault/` および `kb_feedback.json` の `vault:*` 実績が 0 件のため、`.claude/skills/` への実配備（`--route C`）はフェーズ 4 送りとし、フェーズ 3 では適格判定コマンド `skill_approve.js candidates` のみを実装した。
- **仮の適格基準**: `status === 'active'`, `route === 'A'`, `verdict_at_approval === 'NO_FLAGS'`, 直近 30 日以内の文脈付き `useful >= 3` かつ異なる `query` 文脈 `>= 2`、かつ `miss <= useful`（`search_kb.js` の `--query` あり/なしの記録仕様に合わせて合算）。


#### #16 追記（2026-12-15）
- オーナー方針「安全確認を通ったサードパーティは有効にして試用し、継続を判断する」により、ルート C を手動導入 CLI `scripts/skill_activate.js` として実装。上の自動昇格基準（useful 実績）は使わない。
- 仮の既定値（オーナーが変更可）: Vesper リポジトリは導入先にしない／除外ファイルを参照するスキルは拒否／一括承認（tty-batch）は注意表示つきで導入可。詳細は `.claude/plans/skill-activation-phase5.md` §7。
