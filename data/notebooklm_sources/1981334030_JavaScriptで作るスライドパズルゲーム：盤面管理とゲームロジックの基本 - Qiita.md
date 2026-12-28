---
title: "JavaScriptで作るスライドパズルゲーム：盤面管理とゲームロジックの基本 - Qiita"
source: "Qiita"
url: "https://qiita.com/wow88my_official/items/8f0aa1796050ea432a10"
date: "2026-12"
domain: "other"
tags: ["JavaScript", "パズルゲーム", "ゲームロジック", "状態管理", "配列"]
score: 65
core_rule: "スライドパズルなどの盤面管理は一次元配列で行い、空白マスとのマンハッタン距離を用いて移動可能性を判定し、完成状態からの合法手シャッフルで解ける盤面を保証すべきである。"
anti_pattern: "ランダムに数字を並べ替えてシャッフルし、物理的に解けない盤面を生成してしまうこと。"
---

## 1. 解決する課題（Problem）
- ブラウザゲーム開発において、スライドパズルの盤面管理、移動判定、解けるシャッフル処理の実装方法が不明確であるという課題を解決する。

## 2. 実践ルール・判断基準（Actionable Rules）
- **IF** パズルの盤面を管理する場合 **THEN** 4x4のグリッドを1次元配列で表現し、空白マスを `0` として定義する。
- **IF** タイルの移動可否を判定する場合 **THEN** 行と列のインデックスを算出してマンハッタン距離の差が `1` であることを確認する。
- **IF** ゲーム開始時のシャッフルを行う場合 **THEN** ランダム配置ではなく、完成状態から合法的な移動を 200 回など繰り返す方式を採用して解ける状態を保証する。

## 3. 避けるべきアンチパターン（Anti-Patterns）
- 元の配列を直接破壊的に書き換えて状態管理の追跡を困難にすること。
- 単純なランダムソートでシャッフルを実装してしまい、クリア不可能なパズルを生み出すこと。

## 4. 具体的なコード・構成テンプレート（Snippets / Examples）
```javascript
function canMove(index, emptyIndex) {
  const row = Math.floor(index / 4);
  const col = index % 4;
  const emptyRow = Math.floor(emptyIndex / 4);
  const emptyCol = emptyIndex % 4;
  return Math.abs(row - emptyRow) + Math.abs(col - emptyCol) === 1;
}
```
