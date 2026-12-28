---
title: "【2026年実測】unityroom 併用・次の展開先におすすめの Web ゲーム無料公開サイト 5 選（itch.io / CrazyGames / Poki / YouTube Playables / Lumio Games） - Qiita"
source: "Qiita"
url: "https://qiita.com/Go1c/items/8aeef10e3729f9be0b0e"
date: "2026-12"
domain: "game-design"
tags: ["itch.io", "CrazyGames", "Poki", "Lumio Games", "Webゲーム"]
score: 65
core_rule: "unityroom以外のWebゲーム公開先を選ぶ際は、審査スピード、プラットフォーム規約（生成AI申告や独占条項）、および技術要件の実測データを考慮して最適なプラットフォームを選択すべきである。"
anti_pattern: "itch.ioでAI生成素材を使用しているにもかかわらず申告を怠ったり、Pokiの独占条項を確認せずに同時運用を行おうとすること。"
---

## 1. 解決する課題（Problem）
- unityroom以外のブラウザゲーム公開先や、海外展開・サーバーレスでのランキング導入先選定に迷う個人開発者の課題を解決する。

## 2. 実践ルール・判断基準（Actionable Rules）
- **IF** 審査なしですぐに公開したい場合 **THEN** itch.io を選び、生成AI素材を使用した場合は必ず Edit 画面で Generative AI にチェックを入れること。
- **IF** サーバーレスでランキングとクラウドセーブを導入したい場合 **THEN** Lumio Games Studio などを検討し、SDK要件に合わせた構成にすること。
- **IF** 海外の大型ポータル（CrazyGames等）に挑戦する場合 **THEN** 欧米カジュアル基準に合わせた最初の10秒のフックを実装すること。

## 3. 避けるべきアンチパターン（Anti-Patterns）
- CrazyGamesの公式QAを通過しただけで自動的にゲームが採用・公開されると誤認すること。
- Pokiの「5年間オープンWeb独占」条項を見落としたまま他ポータルと同時展開を試みること。
