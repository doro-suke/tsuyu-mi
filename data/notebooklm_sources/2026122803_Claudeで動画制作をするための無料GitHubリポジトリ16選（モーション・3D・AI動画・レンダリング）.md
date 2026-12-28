---
title: "Claudeで動画制作をするための無料GitHubリポジトリ16選（モーション・3D・AI動画・レンダリング）"
source: "Local Stock"
url: "local://pasted/2026-12-28-video-repos-16"
date: "2026-12"
domain: "other"
tags: ["Remotion", "HyperFrames", "GSAP", "Three.js", "ComfyUI"]
score: 80
core_rule: "動画をAIに作らせるときは、モーション・3D・動画生成・レンダリングの役割ごとに道具を分け、用途とライセンスと必要な計算機を確かめて必要なものだけ使う。"
anti_pattern: "「すべて無料」「つなげばMP4まで作れる」という紹介文のまま、ライセンス条件やGPUの要否を確かめずに全部入れること。"
---

## 1. 解決する課題（Problem）
- 動画制作の道具が多く、役割と使う条件が分かりにくい。

## 2. 実践ルール・判断基準（Actionable Rules）
- モーション: greensock/GSAP（独自の無償ライセンス）、motiondivision/motion、juliangarnier/anime、theatre-js/theatre（最終更新は2024-08）
- 3D: mrdoob/three.js、pmndrs/react-three-fiber、ahujasid/mcp-for-blender（紹介文の Blender MCP。GPL-3.0）、BabylonJS/Babylon.js
- AI動画: Comfy-Org/ComfyUI（GPL-3.0）、Wan-Video/Wan2.1、Tencent-Hunyuan/HunyuanVideo（独自ライセンス。EU・英国・韓国は対象外）、Lightricks/LTX-Video。ローカル実行は一般に単体GPUが必要（このPCは内蔵グラフィックスで、実行は未検証）
- レンダリング: remotion-dev/remotion（個人と小規模企業は無料、それ以外は有償の場合あり）、heygen-com/hyperframes、motion-canvas/motion-canvas、FFmpeg/FFmpeg（LGPL、一部GPL）
- 公式スキル集: greensock/gsap-skills、remotion-dev/skills、hyperframes 内の skills
- 2026-12-28 に GitHub で16件の実在を確認。スター合計は約87万で紹介文の「81万以上」を満たす。品質の指標にはしない。

## 3. 避けるべきアンチパターン（Anti-Patterns）
- ライブラリ本体をスキルと取り違えて、指示文として取り込むこと。
