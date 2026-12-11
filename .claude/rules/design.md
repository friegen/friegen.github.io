---
paths:
  - "index.html"
  - "_layouts/**"
  - "kataomoi-bluesky/index.html"
  - "dev-tools/**"
  - "tools/og-image/**"
---
# 見た目・トップページの決まり

## デザイン
- 色: いろどりメモのアイコンに合わせた青（`#0A6CD6`）と虹色のグラデーション（`#4F8DF5 → #C86FD0 → #F39A6B → #F6D365 → #7BD88F`）
- ライト・ダークは端末の設定に合わせて自動（`prefers-color-scheme`）
- 動きは `prefers-reduced-motion` で止める。JavaScript が動かなくても中身が見えるようにする（`.js` クラスがあるときだけ表示のアニメーション）
- 画像は `width`・`height` を書き、CSS で `height: auto`（書かないと縦に伸びた）

## トップページ `index.html`
- Jekyll の枠を使わず、このファイルだけで完結（CSS・JavaScript も中）。アプリは `<div class="apps">` の中の `<article class="app">`、Web ツールは `<div class="tools">`（足し方は skill `publish-app`）
- 日本語と英語の両方を `lang="ja"` / `lang="en"` の要素で書き、表示する方だけ出す。ブラウザの言語が日本語なら日本語、それ以外は英語。右上で切り替えると `localStorage`（`friegen-lang`）に覚える

## Markdown のページの枠 `_layouts/default.html`
- CSS も中に書いた自前の枠（ライト・ダーク対応、上にトップページへのリンク）。標準の枠（Primer）は GitHub のプロフィールの名前を出し、ダークにも対応していないので使わない。`_config.yml` の `defaults` で全部の Markdown のページに使う

## 検索（SEO）
- Search Console に `https://friegen.github.io/`（URL プレフィックス）を登録済み。確認は HTML タグで、`index.html` と `_layouts/default.html` の `google-site-verification` の行を消さない
- `sitemap.xml` は jekyll-sitemap が自動で作る（Search Console に送信済み。送り直しは不要）。検索に出したくないページは先頭の設定に `sitemap: false`
- 紹介ページには hreflang・canonical・meta description・OGP・構造化データ（SoftwareApplication）を入れる
