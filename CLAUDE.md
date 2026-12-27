# CLAUDE.md — Vesper（未読消化・PWA情報ハブ）

## 読むもの
- 開始時: `STATE.md`（現在地）と `git log --oneline -10`。
- コードやデータを変える前: `docs/lessons.md` を読む。
- `STATE.md` で経緯が足りないとき: `WIP.md` の末尾40行を読む。
- Gemini と共通の方針や司書の応答形式が要るとき: `GEMINI.md` を読む。

## 終了時
- `node scripts/check_context_size.js` を実行し、超過が出たら表示に従って移す。
- 変えた内容・戻し方・次回課題を `WIP.md` に追記し、`STATE.md` を上書きする（30行以内）。
- 六花デジタルスタジオ側から編集した場合も、六花の `docs/WORKLOG.md` だけでなくこのフォルダの `STATE.md` に書く。

## 注意
- `.env`（API キー）は読まない・出力しない・コミットしない。
- `git push` は GitHub Actions の毎日09:00(JST)同期と本番ページに影響する。push はオーナー承認後に限る。
- 未追跡の `data/notebooklm_sources/` の記事ファイルは自動生成物か手動追加か未確認。自分で消さない。
