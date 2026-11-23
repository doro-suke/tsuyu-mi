# 計画: スキル司書委任・KB統合（フェーズ3：#14 セキュリティ強化・ルート B ワークフロー・ルート C 候補可視化）

作成: 2026-11-23 / 状態: オーナー承認済み（一任） / スコープ: **フェーズ3のみ**
前提: `.claude/plans/skill-intake-phase1.md`、`.claude/plans/skill-intake-phase2.md`、`QUESTIONS.md` #14

## 0. 目的
1. **QUESTIONS.md #14-a 解消**: `data/skill_vault/approvals.jsonl` と `loadVault` で `title`・`source`・`resolved_sha`・`counts_at_approval`（およびルート B の `target_path`・`target_sha256`）を厳格保護し、改ざんを fail-closed で遮断する。
2. **QUESTIONS.md #14-b 解消**: `intake_scan.js` において短い Base64・パディング境界・`CMD=<b64>` 形式・URL-safe Base64・折り返し/連結 Base64 による `curl | bash` 等の回避を塞ぐ（正常系での誤検知は増やさない）。
3. **ルート B（Distill & Merge）の安全ワークフロー実装**: 自動パッチ適用は禁止し、① 隔離側での統合ドラフト生成（`skill_intake.js distill`）＋ ② 人間の手動反映後の TTY 台帳記録（`skill_approve.js approve --route B --target <path>`）を実装する。
4. **ルート C（実インストール）の先行準備**: 実配備（`--route C` による `.claude/skills/` 書き込み）は `kb_feedback.json` 実測蓄積後のフェーズ 4 へ送り、フェーズ 3 では昇格適格判定・可視化（`skill_approve.js candidates`）のみ実装する。

## 1. 変更対象
| ファイル | 操作 | 変更内容 |
|---|---|---|
| `.claude/plans/skill-intake-phase3.md` | 新規 | 本計画書 |
| `scripts/lib/intake_scan.js` | 変更 | Base64 再スキャン下限分離（12文字 / `opaque_base64` 40文字）、URL-safe、折り返し/連結、`urls` 引き継ぎ |
| `scripts/lib/skill_vault.js` | 変更 | 台帳への `title`/`source`/`resolved_sha`/`target_path`/`target_sha256` 追加、`loadVault` 厳格照合、`merged` (route B) 分離、`evaluatePromotionEligibility` 追加 |
| `scripts/lib/intake_distill.js` | 新規 | ルート B 統合ドラフト生成（再走査・BLOCK 拒否・200 行予算診断・無害化引用・`distill_meta.json`） |
| `scripts/skill_intake.js` | 変更 | `distill <intake-id> [--target <path>]` サブコマンド追加（本文非出力維持） |
| `scripts/lib/skill_approve.js` | 変更 | `route === 'B'` 対応（`targetPath` 検証・ハッシュ記録・`distill_meta.json` 照合）。`route === 'C'` 拒否維持 |
| `scripts/skill_approve.js` | 変更 | `approve --route B --target <path>` TTY 確認、`list` の `route`/`target_path` 表示、`candidates` サブコマンド追加 |
| `scripts/test_skill_intake.js` | 変更 | #14-b（Base64 各種バイパス＋誤検知防止）と `distill` テスト追加 |
| `scripts/test_skill_vault.js` | 変更 | #14-a（`title`/`source`/`resolved_sha`/`counts` 改ざん、旧形式台帳 fail-closed）、`route: 'B'`、昇格判定テスト追加 |
| `scripts/test_skill_approve.js` | 変更 | テスト 6 更新（`--target` 無し B や C 拒否）、ルート B 承認・`revoke`・`candidates` テスト追加 |
| `scripts/test_search_kb_vault.js` | 変更 | `route: 'B'` が `search_kb.js` の検索・`view`・`read` に出ないことの検証追加 |
| `QUESTIONS.md` / `docs/skill_approval_manual_check.md` / `.claude/progress/20261123-skill-intake-phase3.md` | 変更/新規 | #14 解決記録、ルート B/C 運用・技術的限界追記、作業ログ |

**触らない（厳守）**: `scripts/search_kb.js`、`scripts/lib/intake_fetch.js`、`scripts/lib/intake_report.js`、`scripts/install_skills.js`、`data/bookmarks.json`、`data/kb_feedback.json`、`STATE.md`、`WIP.md`、`docs/REPORT_to_rikka_2026-11-16.md`、`templates/`、`test_redteam_fixes.js`、`test_redteam_round2.js`、`test_search_kb_baseline.js`。`git push` 禁止。`.env` 読込禁止。

## 2. 設計詳細

### 2.1 #14-a 台帳保護と `route: 'B'` 分離（`scripts/lib/skill_vault.js`）
- **`entry.json` 検証 (`validateEntry`)**:
  - `resolved_sha`: `null` または `/^[0-9a-f]{40}$/`（または非空文字列、40桁hex優先。ただしテスト簡略入力互換のため非空文字列も考慮しつつ空文字 `""` は拒否）。
  - `route`: `'A'` または `'B'` のみ許可（`ALLOWED_ROUTES = new Set(['A', 'B'])`）。
  - `route === 'B'` の場合、`target_path`（非空文字列・制御文字不可・最大300字）と `target_sha256`（64桁hex）を必須。`target_sha256_before` が存在する場合は `null` または 64桁hex。
- **台帳 (`approvals.jsonl`)**:
  - `approve` および `revoke` 両レコードに `title`, `source`, `resolved_sha` を必須記録。`route === 'B'` なら `target_path`, `target_sha256` も記録。
  - **後方互換なし（fail-closed）**: 実 vault は空のため、`verifyLedger` / `loadVault` は `title`・`source` 等が欠落した台帳レコードを不正として拒否する。
  - `loadVault` で `entry.json` と台帳の `content_hash`, `intake_id`, `route`, `verdict_at_approval`, `timestamp`, `title`, `source`, `resolved_sha`, `counts_at_approval.{high,medium,low}`（さらに `route === 'B'` なら `target_path`, `target_sha256`）をすべて照合。
- **`loadVault` 戻り値**:
  - `{ items, merged, revoked, warnings }` を返す。`items` は active `route === 'A'` のみ、`merged` は active `route === 'B'` のみ。これにより `search_kb.js` を変更せずルート B 項目を検索・`view`・`read` から隔離できる。
- **`revokeVaultEntry`**:
  - `route === 'B'` の revoke 時は警告メタ情報（手動ロールバック案内用）を返すが、対象ファイル自体は書き換えない。

### 2.2 #14-b Base64 走査修正（`scripts/lib/intake_scan.js`）
- **抽出と下限分離**:
  - 標準候補 `/[A-Za-z0-9+/]{12,}={0,2}/g` と URL-safe 候補 `/[A-Za-z0-9_-]{12,}={0,2}/g` を重複排除して抽出（`CMD=` の先頭 `=` 飲み込みを回避）。
  - `tryDecodeBase64(run)` は末尾 `=` 除去後 `s.length < 10 || s.length % 4 === 1 || s.includes('=')` なら `null`。URL-safe 文字を `+`/`/` 化して UTF-8 厳格デコード（`[\x20-\x7E\u00A0-\uFFFF\t\n\r]`）。
  - **短い候補（`run.length < 40`）および `agg` 由来の候補**:
    - デコード不能でも `opaque_base64`（medium）にはしない（`opaque_base64` は元行の 40 文字以上＋大小文字＋数字保持のみ）。
    - 一時 collector / 一時 `localUrls` で再スキャンし、`high` または `medium` の finding（あるいは許可外ホスト `!allowed` の URL）が 1 件以上出たときだけ親 collector と `urls` へ採用する。
  - **40 文字以上候補・`tagdecoded:`**: `urls` を親にそのまま引き継ぐ。
  - **複数行折り返し**: 空白トリム後 `/^[A-Za-z0-9+/]{16,}$/` が連続し最終行が `/^[A-Za-z0-9+/]{1,}={0,2}$/` となる 2 行以上のブロックを連結してデコード再スキャン（`high`/`medium` または許可外 URL ヒット時のみ採用）。

### 2.3 ルート B（`intake_distill.js` / `skill_approve.js`）
- **`skill_intake.js distill <intake-id> [--target <path>]`**:
  - `scanQuarantine(qdir)` を再実行し、`BLOCK_RECOMMEND` は `IntakeError` で拒否。
  - `--target` 指定時：通常ファイル（非 symlink、`.md`/`.txt` 限定、`.env*`・`quarantine`・`vault` 配下拒否）を検証し、行数（200 行予算との比較）と `target_sha256_before` を算出（対象ファイルは読み取り専用で一切変更しない）。
  - `data/quarantine/<intake-id>/distill_draft.md` と `distill_meta.json` を出力。標準出力にはパス・verdict・予算診断のみ出力（本文非出力）。
- **`skill_approve.js approve <intake-id> --route B --target <path>`**:
  - `lib/skill_approve.js`: `route === 'B'` は `targetPath`（実在・通常ファイル・非 symlink・`.md`/`.txt`・`.env*`/`quarantine`/`vault` 除外）を必須検証し、現在 SHA-256 を取得。`distill_meta.json` があり同一対象かつ変更前ハッシュと完全一致（未編集）なら警告フラグ `targetUnchanged` を確認コールバックへ渡す。
  - CLI TTY 照合：`intake_id`、`content_hash` 先頭 12 桁、（`REVIEW` なら `REVIEW`）、さらに **`target_sha256` 先頭 8 桁** または **`MERGE`**（設計：`MERGE` ＋ `target_sha256` 先頭 8 桁の打鍵照合、または `MERGE` 確認）を入力させて確定。

### 2.4 ルート C 候補可視化（`skill_approve.js candidates`）
- `evaluatePromotionEligibility(items, feedbackData, now)`:
  - `search_kb.js` L1120-1132 の仕様（`--query` 指定時は `query_feedback[]` に追記し `useful` カウンタは増えない、`--query` 無し時は `useful` カウンタ増加）に合わせて以下を計算：
    - `useful_total = (fb.useful || 0) + count(query_feedback where type === 'useful')`
    - `miss_total = (fb.miss || 0) + count(query_feedback where type === 'miss')`
    - `recent_useful_30d`: `query_feedback` の `type === 'useful'` かつ `at` が 30 日以内の件数
    - `distinct_contexts_30d`: 上記の非空 `query.trim().toLowerCase()` ユニーク数
    - `recent_miss_30d`: `query_feedback` の `type === 'miss'` かつ 30 日以内の件数
  - **適格条件 (`ELIGIBLE`)**: `status === 'active' && route === 'A' && verdict_at_approval === 'NO_FLAGS' && recent_useful_30d >= 3 && distinct_contexts_30d >= 2 && miss_total <= useful_total && recent_miss_30d <= recent_useful_30d`。

## 3. 実装手順（1 ステップ＝テスト＋明示パス `git add` ＋コミット）
1. 本計画書をコミット: `docs(intake): スキル司書フェーズ3計画書を追加`
2. `#14-b`: `scripts/lib/intake_scan.js` + `scripts/test_skill_intake.js` → テスト・コミット
3. `#14-a` & vault基盤: `scripts/lib/skill_vault.js` + `scripts/test_skill_vault.js` → テスト・コミット
4. ルート B ドラフト: `scripts/lib/intake_distill.js` + `scripts/skill_intake.js` + `scripts/test_skill_intake.js` → テスト・コミット
5. ルート B 承認・C 候補: `scripts/lib/skill_approve.js` + `scripts/skill_approve.js` + `scripts/test_skill_approve.js` + `scripts/test_search_kb_vault.js` → テスト・コミット
6. 文書・ログ更新・全スイート検証: `QUESTIONS.md`, `docs/skill_approval_manual_check.md`, `.claude/progress/20261123-skill-intake-phase3.md` → コミット
