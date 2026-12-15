# 承認済みスキルの有効化: 手動確認と運用

vault の承認済みスキルを、指定プロジェクトの `<project>/.claude/skills/<name>/` に導入・解除する手順。
仕様は `.claude/plans/skill-activation-phase5.md`。

## コマンド

```
node scripts/skill_activate.js install <vault-id> --project <dir> [--skill <相対dir>]
node scripts/skill_activate.js uninstall <name> --project <dir>
node scripts/skill_activate.js status [--project <dir>]
```

- vault-id は `node scripts/skill_approve.js list` で確認する。
- `install` / `uninstall` は実端末（TTY）でのみ動く。省略オプションはない。
- 終了コード: 0 = 成功または全件 ok、1 = `status` で問題あり、2 = 拒否・中止・実行エラー。打鍵待ち中の Ctrl+C と EOF も中止（2）で、何も書かない。

## 導入前に確認すること

1. 確認画面の `SKILL.md` のパスを開き、本文と同じディレクトリの `.md` を読む。機械検査は自然文の指示（コマンド実行、外部送信など）を検出できない。
2. 確認画面の description 全文を読む（常時コンテキストに読み込まれる）。
3. 導入先が git リポジトリなら、導入した外部文書が commit され得る。ライセンスと公開可否を確認する。公開しないなら導入先の `.gitignore` に `.claude/skills/<name>/` を加える。
4. 導入先の permission 設定が緩すぎないか確認する。
5. 承認方式が `tty-batch` の場合は一括承認。個別に読まれていない前提で確認する。

## 手動確認（オーナー）

確認用の空フォルダ（Vesper の外。例: `Documents/skill-check`）を作って行う。

| # | 操作 | 期待 |
|---|---|---|
| 1 | 実端末で `install <vault-id> --project <確認用フォルダ>`。表示を読み、vault-id、hash 12桁、name、（REVIEW なら）`REVIEW` を打鍵 | `installed:` が出て `<確認用フォルダ>/.claude/skills/<name>/SKILL.md` ができる |
| 2 | `echo x \| node scripts/skill_activate.js install <vault-id> --project <dir>`（非 TTY） | `TTY required` で終了コード 2、何も作られない |
| 3 | 確認用フォルダで Claude Code を起動し、`/skills` で一覧を見る | 導入した name が出る（未出現なら再起動） |
| 4 | 導入した `SKILL.md` に1行足し、`uninstall <name> --project <dir>` を実行して name と `MOVE` を打鍵 | 何も削除されず、`.claude/skills-disabled/<name>-<時刻>/` へ移る。`/skills` から消える |
| 5 | 別に導入してから `skill_approve.js revoke <vault-id>`、続けて `status` | `revoked` と表示、終了コード 1 |
| 6 | 5 の後で `uninstall <name> --project <dir>` | 解除できる |

注意: 5 の revoke は実際の vault に反映される。取り消せないので、不要になったエントリで行うか省略する。

## 運用

- **revoke しても導入先のスキルは外れない。** revoke したら必ず `status` を実行し、`revoked` と出たものを `uninstall` する。
- `status` の表示: `ok` / `revoked` / `modified` / `missing` / `vault_unverifiable` / `unsafe_path`。複数該当はすべて表示する。
- 導入台帳は `data/skill_activations/activations.jsonl`（ローカル絶対パスを含むため git 管理外）。台帳に記録のないスキル（手置き）は `uninstall` の対象外。
- `.claude/skills-disabled/` の退避物は自動では消えない。中身を確認して手で削除する。
- 導入先のプロジェクトを移動すると台帳のパスと一致しなくなる。移動前に `uninstall` し、移動後に入れ直す。

## 手動対処

### 台帳が壊れた場合（`install` / `uninstall` が `activation ledger` エラー）

1. `data/skill_activations/activations.jsonl` を別名で退避する（編集して直さない）。
2. 退避した台帳の `project` と `name` を読み、外すスキルの `<project>/.claude/skills/<name>/` を確認して手で削除、または `skills` の外へ移す。
3. 台帳は次の導入で新しく作られる。残したいスキルは、いったん外してから入れ直すと台帳に記録される。

### 台帳に記録のないディレクトリが残った場合

配置と台帳追記の間で強制終了すると起こり得る。次の `install` は同名として拒否する。

1. `status` にその name が出ないことを確認する。
2. `<project>/.claude/skills/<name>/` が手置きのものでないことを中身で確認する。
3. 手で削除してから `install` をやり直す。
4. `<project>/.claude/.tmp-skill-activate-*` が残っていれば削除する。

### ロックが残った場合（`activation ledger is locked` エラー）

追記中に強制終了すると `data/skill_activations/activations.jsonl.lock` が残り得る。他の `skill_activate.js` が動いていないことを確認してから、手で削除する。続けて上の「台帳に記録のないディレクトリが残った場合」も確認する。

### 解除が `changed during uninstall` で止まった場合

解除中にファイルが書き換わった。残ったファイルを確認し、`uninstall` をやり直す（改変扱いになり、`MOVE` で退避できる）。

## 限界

- TTY 必須は強い境界ではない。同じ PC でコードを実行できる主体は回避できる。
- 台帳は署名されていない。破損と部分的な改変は検出するが、全体の作り直しや末尾行の削除は検出できない。
- 導入済みの別スキル（全体・プロジェクト）の `name` を1行で確定できない場合は、導入を拒否する。表示されたファイルの `name` を1行で書けば通る。
- `LICENSE` / `NOTICE`（拡張子なし、`.md`、`.txt`）以外の除外ファイル参照、frontmatter 内の `---`、非文字列になり得る引用なしの値は拒否される。
- 複数行の plain な description、`allowed-tools` を持つもの、scripts を参照するもの、description が 1024 文字を超えるものは拒否される。
- block scalar の description 内の空行は拒否する。
