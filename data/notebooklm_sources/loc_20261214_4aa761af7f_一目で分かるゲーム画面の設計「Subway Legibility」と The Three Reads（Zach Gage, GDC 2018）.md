---
title: "一目で分かるゲーム画面の設計「Subway Legibility」と The Three Reads（Zach Gage, GDC 2018）"
source: "gigazine.net"
url: "https://gigazine.net/news/20180501-game-design-subway-legibility/"
date: "2018-05"
domain: "game-design"
tags: ["ゲーム開発", "UI設計", "視認性", "情報設計", "カードゲーム"]
score: 80
core_rule: "画面は「一目で何のゲームか分かる」ことを目標に、情報を3段階（直感的に目を引く／分かりにくいが重要／細部）に分けて配置する。"
anti_pattern: "重要度の低い情報を1段目と同じ強さで並べ、2段目・3段目の情報を増やし続けること。"
---

## 1. 解決する課題（Problem）
- 画面の情報が増えて、初見のプレイヤーや動画の視聴者に内容が伝わらない。

## 2. 実践ルール・判断基準（Actionable Rules）
### The Three Reads による画面の点検
1. 1段目: 見た瞬間に目に入るべき情報を決める。
2. 2段目: 直感では分かりにくいが判断に必要な情報を次の強さで置く。
3. 3段目: 細かい情報は弱く、または必要な時だけ出す。

### 記事中の事例
- Hearthstone: アニメーションと色の変化で、必要な情報を必要な時に出す。
- Really Bad Chess: メニューを画面の端に隠す。
- Into the Breach は高評価。Slay the Spire は2・3段目の情報が多すぎるとの指摘。

### 期待できる効果（講演者の主張・未計測）
- チュートリアルの負担が減る。プレイ動画で興味を持たれやすい。宣伝しやすい。

## 3. 避けるべきアンチパターン（Anti-Patterns）
- すべての数値やアイコンを常時同じ目立ち方で表示する。
- 説明文やチュートリアルで情報配置の弱さを補おうとする。

## 出所
- 紹介記事: https://gigazine.net/news/20180501-game-design-subway-legibility/
- 一次情報: http://stfj.net/DesigningForSubwayLegibility/（証明書期限切れで未確認。以下は GIGAZINE の記述による）
