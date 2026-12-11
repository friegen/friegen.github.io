---
paths:
  - "dev-tools/**"
---
# Web ツール（`dev-tools/`）

ユーザーが前にブログに載せていた JSON・XML のフォーマッター・差分比較ツール。**手書き**（Jekyll の枠を使わない静的な HTML）。日本語だけ。
公開するツールはここに置く（`tools/` は公開しない作業用のフォルダ）。

- `index.html`: 一覧。`json-diff/index.html`・`xml-diff/index.html`: ツールのページ（ツールの下に「使い方」「できること」「よくある質問」）
- `assets/`: `style.css`（見た目。ライト・ダーク）、`diff-tool.js`（共通: 差分の計算＝LCS、画面の動き）、`json.js`・`xml.js`（読み取りと整形）
- 入力はブラウザの中だけで処理し、どこにも送らない（ページにもそう書いている）
- XML は、正しい XML かどうかをブラウザの `DOMParser` で確かめてから、自前で字句に分けて整形する（宣言・コメント・CDATA・DOCTYPE を残すため）
- SEO: title・description・canonical・OGP・構造化データ（WebApplication・BreadcrumbList・FAQPage。一覧は CollectionPage）。og:image は `assets/og/dev-tools*.jpg`（`.claude/rules/og-image.md`）
- ツールを足すときは、一覧のページ・トップページの「Web ツール」（`<div class="tools">`）・各ツールの「ほかのツール」・og:image にも足す
- 動きを変えたら、サンプル・エラー（JSON の書き間違い、XML のタグの対応の誤り）・キー／属性のソートでの一致・圧縮・コピーを Playwright で確かめる（skill `check-site`）
