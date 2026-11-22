---
name: commit-helper
description: Conventional Commits 形式のコミットメッセージを提案するスキル。変更差分を読み、種別とスコープを推定する。
---

# commit-helper

## 使い方
1. `git diff --staged` の結果を確認する。
2. 変更の種類（feat / fix / docs / refactor）を判断する。
3. 1行目は 72 文字以内にまとめる。

```bash
git diff --staged --stat
git log --oneline -5
```

## 参考
- Conventional Commits: https://www.conventionalcommits.org/ja/v1.0.0/
- 詳しい規則は [rules.md](rules.md) を参照。
- Claude Code のドキュメント: https://docs.anthropic.com/en/docs/claude-code
