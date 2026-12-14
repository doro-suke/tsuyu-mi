---
title: "Claude Code × Remotion で動画字幕を自動化する【環境構築から書き出しまで】"
source: "Zenn"
url: "https://zenn.dev/sarap422/articles/f7859f65f2939d"
date: "2026-12"
domain: "video-pipeline"
tags: ["Remotion", "Claude Code", "ProRes 4444", "動画字幕自動化", "Premiere Pro"]
score: 95
core_rule: "RemotionとClaude Codeを連携し、content.tsでテキストとタイムスタンプを一元管理してProRes 4444で透過字幕動画を書き出すことで、動画字幕制作フローを完全に自動化できる。"
anti_pattern: "動画ファイルのパス指定時にstaticFile()を使わず、http://localhost:3000/... のようなハードコードを使用すること。"
---

## 1. 解決する課題（Problem）
- 動画への字幕付けやテロップの配置・位置合わせなどの繰り返し作業に膨大な時間がかかるボトルネックを解決する。

## 2. 実践ルール・判断基準（Actionable Rules）
- **IF** 透過情報（アルファチャンネル）を維持したオーバーレイ動画を出力する場合 **THEN** `--image-format=png --pixel-format=yuva444p10le --codec=prores --prores-profile=4444 --muted` の4オプションをすべて指定してレンダリングする。
- **IF** 字幕の修正・追加を行う場合 **THEN** コンポーネント側ではなく `content.ts` 内の `CAPTIONS` 配列を書き換えてから再レンダリングする。
- **IF** ローカルの動画アセットをRemotion上でプレビューする場合 **THEN** `public/video/` に配置し、必ず `staticFile()` 関数を経由して参照する。

## 3. 避けるべきアンチパターン（Anti-Patterns）
- テロップの修正ごとに動画編集ソフト側で手動のタイムライン調整や個別テキストの作成を行うこと。
- Remotionでの書き出し時にアルファチャンネル関連のオプション（`--pixel-format=yuva444p10le`等）を省略して透明背景が崩れること。

## 4. 具体的なコード・構成テンプレート（Snippets / Examples）
```bash
npm run render:caption
```
```typescript
export const CAPTIONS: Caption[] = [
  {
    id: 1,
    start: "00:05",
    end: "00:15",
    caption: "管理画面から設定を開きます",
  },
];
```
