---
title: "Blenderの物理シミュレーションアドオンが続々登場！液体・煙・布・砂を扱える4アドオンを比較 | CGinterest"
source: "CGinterest"
url: "https://cginterest.com/2026/12/02/blender-simulation-addons-compare/"
date: "2026-12"
domain: "game-design"
tags: ["Blender", "物理シミュレーション", "アドオン", "GPU", "3Dグラフィックス"]
score: 65
core_rule: "Blenderの統合型物理シミュレーションアドオンを選定する際は、扱いたい素材の組み合わせ、PCのGPU環境（NVIDIA/AMD/Intel/Appleシリコン）、およびVRAM要件を基準に決定すべきである。"
anti_pattern: "手元のPCのGPU仕様や対応OS（Mac対応の有無など）を確認せず、機能の多さや価格のみでシミュレーションアドオンを購入すること。"
---

## 1. 解決する課題（Problem）
- Blenderの標準シミュレーション機能では異なる素材（液体と布など）を同一空間で互いに影響し合って計算できず、CPU計算のため処理が重くなるボトルネックを解決する。

## 2. 実践ルール・判断基準（Actionable Rules）
- **IF** Mac（Appleシリコン）環境で動作させたい場合 **THEN** `BLUX Physics Suite`、`Hurricane`、`NeXus` のいずれかを選択する（Flo-DynamicsはNVIDIA専用のため除外）。
- **IF** GPUがない環境または低スペックPCで運用したい場合 **THEN** CPUとGPUで同じ設定が使える `Hurricane` を選択する。
- **IF** 煙・炎と破壊表現を同時に扱いたい場合 **THEN** `BLUX Physics Suite` または `Flo-Dynamics` を優先して導入する。

## 3. 避けるべきアンチパターン（Anti-Patterns）
- 動作要件を確認せずにFlo-DynamicsをMac環境やAMD/Intel製GPU環境へ導入すること。
- 煙や炎のシミュレーションが必要なシーンで、非対応の Hurricane を単体で選定すること。
