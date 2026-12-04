---
title: "ゲームエフェクトをAIに作らせ別AIに採点させる無料スキル「effekseer-vfx-skill」"
source: "Local Stock"
url: "local://quarantine/20261123-104140-local-pasted"
date: "2026-11"
domain: "game-design"
tags: ["effekseer-vfx-skill","Effekseer","VFX","自己採点"]
score: 89
core_rule: "ゲームのVFXエフェクト生成ではeffekseer-vfx-skillのようにPythonレシピ生成と別AIによる視覚採点・自己修正ループを組み合わせて品質を担保するべきである。"
anti_pattern: "エフェクトのパラメータ生成だけをAIに1回実行させ、視覚的な評価・改善ループを持たないこと。"
---

## 1. 実践ルール・判断基準（Actionable Rules）
- ゲームのVFXエフェクト生成ではeffekseer-vfx-skillのようにPythonレシピ生成と別AIによる視覚採点・自己修正ループを組み合わせて品質を担保するべきである。

## 2. 避けるべきアンチパターン（Anti-Patterns）
- エフェクトのパラメータ生成だけをAIに1回実行させ、視覚的な評価・改善ループを持たないこと。

## 3. 原文・収録リソース（Source Content）
Claude Codeでゲーム作ってる人、今すぐ全員これ保存して🫵
海外で、ゲームのエフェクトをClaude Codeに作らせて、
“別のAIに採点させる”無料スキル『effekseer-vfx-skill』が公開されてた😳

これ何をするかというと👇

・炎・氷・毒・闇などのエフェクトを、AIがPythonの“レシピ”として書く
・無料のエフェクトツールEffekseerで組み立て、Godotで実際に再生して撮る
・撮ったコマをAIが自分で見て、1か所だけ直してまた撮る
・採点は別のAIの担当で、レシピを見ずに映像だけで点を付ける
・完成済みのエフェクト16種と、組み合わせ用の部品が約30個
・動画生成AIで作った動きを、コマ割りの画像にして使うこともできる

こういう
「エフェクト職人がやる、見ては直すの繰り返し」
を、作る係と採点する係に分けて、
Claude Codeが回してくれる。

しかも作ったエフェクトはUnity 6にも持ち込める。
動かすのに要るのは、Apple siliconのMacかWindowsと、無料のGodot 4。

つまり

“自分の作品を自分で採点するAI”
の甘い判定をなくせる。

MITライセンスで無料。Claude Codeなら /plugin marketplace add kanaworksai-hue/effekseer-vfx-skill のあと、/plugin install effekseer-vfx@effekseer-vfx で入る。

ゲームを1人で作ってる人ほど、
こういう“見て直す”仕組みがあると助かる。エフェクトの出来がそろうから。

知らないままだと普通に損。
