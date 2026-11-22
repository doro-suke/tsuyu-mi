---
name: test-planner
description: 機能仕様からテスト観点（正常系・異常系・境界値）の一覧を作る。
---

# test-planner

## 観点
- 正常系: 期待される入力で期待どおり動く
- 異常系: 不正な入力でエラーが適切に出る
- 境界値: 0、最大値、最大値+1

```js
// 例: 境界値テストの雛形
for (const n of [0, 1, 255, 256]) {
  console.log(n, validate(n));
}
```

補助資料は [checklist.md](checklist.md) にある。公式: https://nodejs.org/api/test.html
