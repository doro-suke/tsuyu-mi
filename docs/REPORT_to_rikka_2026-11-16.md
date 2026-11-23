# 六花への状況報告：Vesper Private化に伴うアクセス不可・Actions失敗の調査結果と解決策

作成日: 2026-11-16  
対象リポジトリ: `doro-suke/tsuyu-mi`（`PRIVATE`）

---

## 1. 事象のサマリー

1. **Vesper ウェブページにアクセスできなくなった原因**
   - 製品化に伴いリポジトリを `Private` に変更したため、GitHub Free プランの仕様により **GitHub Pages が自動無効化（404）** された。
2. **直近の GitHub Actions（`Vesper Sync`）失敗の原因と復旧状況**
   - `2026-11-16 03:38 UTC` の定時実行（Run ID: `43799437177`）が `actions/checkout@v4` の段階で `remote: Repository not found.`（exit code 128）により失敗していた。
   - 手動トリガー（`workflow_dispatch` / Run ID: `43807778860`）で再実行したところ、**5m14s で全ステップ正常完了**し、新規記事8件の取り込みおよび `index.html` 更新の自動プッシュ（コミット `c0b8d1d`）まで成功した。

---

## 2. 詳細調査結果

### A. GitHub Actions の動作確認（Run `43807778860`）
- **結果**: `✓ Complete job`（`checkout` → `npm install` → `node scripts/sync.js 10` → `git commit & push` すべて成功）。
- **ログ所見**:
  - Public → Private 切り替え直後の不整合は解消しており、`Private` 状態でも `GITHUB_TOKEN` によるチェックアウト・プッシュは機能した。
  - Linux 環境（GitHub Actions）での `execFileSync` + `curl -K -` 化後の初通し実行でもあり、途中で発生した一時的な 503 / `curl failed`（1件）もフォールバック＆リトライにより正常リカバリされた。
- **残確認事項**:
  - 念のため **次回（明日 09:00 JST）の `schedule` トリガー実行** でも `Repository not found.` が再発しないか経過観察すること（もし `schedule` 時のみ再発する場合は、PAT を Secrets に登録して `actions/checkout` へ渡す対応で回避可能）。

### B. GitHub Pages 無効化について
- GitHub Free プランでは `Private` リポジトリの GitHub Pages ホスティングが不可。
- なお、仮に **GitHub Pro（有料）** へアップグレードして GitHub Pages を復活させた場合でも、GitHub Enterprise でない限り **公開されるウェブページ自体はインターネット上に誰でも閲覧可能** となる仕様。

---

## 3. 製品化・Private運用を踏まえた解決策

毎日の同期は GitHub Actions が自動実行するため、ウェブページも **Private リポジトリへの `push` に連動して自動更新される構成** に切り替えるのが最適。

### 推奨案：Cloudflare Pages（無料枠）へのホスティング移行
- **構成**:
  1. 毎日 09:00 JST に GitHub Actions（`.github/workflows/sync.yml`）が自動で `index.html` 等を更新し、`main` へ `push` する（現行のまま）。
  2. **Cloudflare Pages** に Private リポジトリ `doro-suke/tsuyu-mi` を連携しておく（ビルドコマンドなし、出力ディレクトリ `/`）。
  3. `push` を検知して数秒で自動再デプロイされるため、**手動更新は一切不要**。
- **製品化におけるメリット**:
  - プライバシー保護（Cloudflare Access / Zero Trust を併用すれば無料枠でメール認証等の閲覧制限も付与可能）。
  - 購入者も「自分のブックマーク一覧は Private で運用したい」ケースが大半と想定されるため、**「GitHub Free + Private の場合は Cloudflare Pages（または Vercel / Netlify）連携を標準手順にする」** という製品ドキュメント上のリファレンス構成をそのまま実地検証できる。

---

## 4. 製品化に向けた運用上の注意点（要確認）

- **個人データと製品配布リポジトリの分離**
  - 本リポジトリ（`doro-suke/tsuyu-mi`）にはオーナー個人のブックマークデータ（751件＋今回追加8件の `data/` 配下）や開発履歴（`WIP.md` / `STATE.md` / `docs/`）が含まれている。
  - 購入者を GitHub リポジトリへ直接招待・共有する配布形態をとる場合は、**「製品配布用リポジトリ（スクリプト・空テンプレートのみ）」** と **「オーナー個人運用リポジトリ（本リポジトリ）」** が明確に分離されている状態を維持すること。

---

## 5. ネクストアクション案

1. **ホスティング移行**: Cloudflare Pages（または Vercel / Netlify）に `doro-suke/tsuyu-mi` を接続し、ウェブページ閲覧を復旧する。
2. **定時実行の確認**: 明日の `schedule` 実行（09:00 JST）が正常に完了するか確認する。
3. **製品版ドキュメント反映**: 製品版のセットアップ手順において、Private リポジトリ運用時の推奨ホスティング先（Cloudflare Pages 等）を明記するか検討する。
