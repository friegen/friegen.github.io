---
name: check-site
description: friegen.github.io を直したあとの確かめ方。ローカルで Jekyll を動かし、Playwright でスマホの幅（390px）とライト・ダークのスクリーンショットを撮り、横にはみ出さないこと・読めることを確かめる。「表示を確かめて」「スクショ撮って」「スマホで崩れてない？」「ダークで見て」「ローカルでビルドして」と言われたとき、またページ・CSS・JavaScript を直して push する前に使う。
---

# 直したあとの確かめ方（friegen.github.io）

push するとすぐ公開されるので、ページ・CSS・JavaScript を直したら push の前にここまで確かめる。

## 1. ローカルで Jekyll を動かす（Markdown のページ・`_layouts/`・`_config.yml` を直したとき）
- `gem install --install-dir <作業用のフォルダ> jekyll jekyll-sitemap` で入れて、`jekyll build -d <出力先>`（`GEM_HOME`・`PATH` を作業用のフォルダに向ける）
- 出力先はリポジトリの外にする。`_site/`・`.jekyll-cache/` はコミットしない（`.gitignore` 済み）
- `_config.yml` を変えたら、出力に `CLAUDE.md`・`.claude/`・`tools/` が出ていないこと、`sitemap.xml` に `/gohan/menu/` がないことも確かめる
- HTML だけのページ（`index.html`・`kataomoi-bluesky/index.html`・`dev-tools/`）は、Jekyll なしで静的なサーバー（`python3 -m http.server` など）で見てもよい

## 2. Playwright で見る
- スマホの幅（390px）で横にはみ出さないこと（`document.documentElement.scrollWidth` が幅を超えない）
- ライト・ダークの両方で読めること（`colorScheme: 'dark'` で撮る）
- 紹介ページの画像は `loading="lazy"` なので、全体のスクリーンショットはいちばん下までスクロールしてから撮る（撮らないと白く写る）
- トップページ・片思いチェッカーの紹介ページは、日本語・英語の両方（`localStorage` の `friegen-lang`、またはブラウザの言語）
- `dev-tools/` の動きを変えたら、サンプル・エラー（JSON の書き間違い、XML のタグの対応の誤り）・キー／属性のソートでの一致・圧縮・コピーも確かめる

## 3. デザインの決まり
`.claude/rules/design.md`（色・ライト／ダーク・`prefers-reduced-motion`・JavaScript なしでも見える・画像の `width`/`height`）に合っているかを見る。
