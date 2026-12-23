---
title: "YouTube 動画の「画面」を AI に読ませる：Gemini API と Antigravity CLI の使い分け"
source: "Zenn"
url: "https://zenn.dev/tmylabo/articles/yt-visual-gemini-api-vs-agy"
date: "2026-12"
domain: "video-pipeline"
tags: ["Gemini API", "Antigravity CLI", "yt-dlp", "ffmpeg", "動画解析"]
score: 82
core_rule: "動画の全体把握や速度重視ならURLを直接渡せるGemini APIを使い、画面の細部やテロップの文字起こしが必要な場合はffmpeg等で軽量化した上でAntigravity CLIを使用すべきである。"
anti_pattern: "ファイルサイズが大きすぎる（20MB超過など）動画をそのままAntigravity CLIに添付し、空の返事を受け取ること。"
---

## 1. 解決する課題（Problem）
- YouTube等の動画要約において従来の字幕データだけでは画面内のグラフ・出典・肩書き・テロップ等の重要な視覚情報が欠落するボトルネックを解決する。

## 2. 実践ルール・判断基準（Actionable Rules）
- **IF** 動画の全体像や章の流れを数秒で迅速につかみたい場合 **THEN** 公開URLを直接 `file_data` としてGemini APIに渡す。
- **IF** 画面の字やテロップを時刻付きで正確に抽出・テキスト化したい場合 **THEN** `yt-dlp` で480pの映像と音を落とし、`ffmpeg` で1秒1コマ・モノラルに縮めた上でAntigravity CLI (`agy`) を用いてファイル渡しする。
- **IF** Antigravity CLIを実行する場合 **THEN** ファイルサイズが20MB前後を超えないよう動画を10分前後に等分し、`--model` の明示と環境変数 `GEMINI_API_KEY` の除外を行う。

## 3. 避けるべきアンチパターン（Anti-Patterns）
- Antigravity CLI実行時にYouTubeのURL文字列をそのまま渡して動画解析を行わせること。
- ヘッドレス環境でAntigravity CLIを使う際に「ツール使用の許可確認」で自動停止し空の返事を受け取ること（添付直接確認の指示文を付与すべき）。

## 4. 具体的なコード・構成テンプレート（Snippets / Examples）
from google import genai
from google.genai import types

client = genai.Client()
res = client.models.generate_content(
    model=model,
    contents=types.Content(parts=[
        types.Part(file_data=types.FileData(file_uri=url)),
        types.Part(text="この動画の画面構成・画面の字・シーンの切り替わりを日本語で"),
    ]),
)
print(res.text)
