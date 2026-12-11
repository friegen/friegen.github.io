---
paths:
  - "dev-tools/**"
---
# Web ツール（`dev-tools/`）

開発で使う Web ツール（10個。最初の2つはユーザーが前にブログに載せていたもの）。**手書き**（Jekyll の枠を使わない静的な HTML）。日本語だけ。
公開するツールはここに置く（`tools/` は公開しない作業用のフォルダ）。

## ツールの一覧（この順番・名前・種類で、一覧・トップ・各ツールの「ほかのツール」に並べる）
| URL | 名前 | 種類 | アイコン（class・文字） | 動き・見た目 |
|---|---|---|---|---|
| `json-diff/` | JSON フォーマッター・差分比較 | 整形・比較 | `ti-json` `{ }` | `diff-tool.js`・`json.js` |
| `xml-diff/` | XML フォーマッター・差分比較 | 整形・比較 | `ti-xml` `</>` | `diff-tool.js`・`xml.js` |
| `text-diff/` | テキスト比較・差分チェック | 整形・比較 | `ti-diff` `±` | `text-diff.js`・`.css` |
| `json-yaml-csv/` | JSON ⇄ YAML 変換・YAML 整形 | 変換 | `ti-yaml` `YML` | `json-yaml-csv.js`・`.css`、`vendor/` の js-yaml |
| `csv-json/` | CSV ⇄ JSON 変換 | 変換 | `ti-csv` `CSV` | 同上（`data-page` で切り替え） |
| `base64/` | Base64 エンコード・デコード | エンコード・デコード | `ti-b64` `64` | `encode-decode.js`・`.css` |
| `url-encode/` | URL エンコード・デコード | エンコード・デコード | `ti-url` `%` | 同上 |
| `jwt-decode/` | JWT デコード | エンコード・デコード | `ti-jwt` `JWT` | 同上 |
| `unix-time/` | Unix 時間 変換 | エンコード・デコード | `ti-time` `時` | 同上 |
| `strings-xcstrings/` | strings.xml ⇄ xcstrings 変換 | スマホアプリ開発 | `ti-strings` `文` | `strings-xcstrings.js`・`.css` |

- エンコード・デコードは1ページにまとめず4ページに分けた（検索される言葉がそれぞれ違い、1ページ1つの用途の方が検索に出やすいため）。`/dev-tools/encode-decode/` は作らない
- 一行の説明は一覧（`index.html`）のカードの文と同じものを、各ツールの「ほかのツール」にも使う

## ファイルの役割
- `index.html`: 一覧。種類ごとの `<section class="cat">` にカード（`.cards`）。構造化データは CollectionPage（`hasPart` に10個）
- `<ツール>/index.html`: ツールのページ（ツールの下に「使い方」「できること」「よくある質問」「ほかのツール」）
- `assets/style.css`: 全ツール共通の見た目（ライト・ダーク、`.dt` の部品、本文の `pre`・`kbd`・class のない `table`、`[hidden]`、`button:disabled`、カード、**ツールのアイコンの色 `.ti-*`**、「ほかのツール」の `.related`・`.cards-sm`）。ツールだけの見た目は `assets/<ツール>.css`（共通の部品を書き足さない）
- `assets/diff-tool.js`（JSON・XML 共通: 差分の計算＝LCS、画面の動き）、`json.js`・`xml.js`（読み取りと整形）
- `assets/vendor/`: js-yaml 4.3.3（npm の `dist/js-yaml.min.js` と `.map` を変えずに置いている。MIT。ライセンスの全文は `js-yaml-4.3.3.LICENSE.txt` で、json-yaml-csv・csv-json のページの下からリンク）。外の CDN からは読まない
- 入力はブラウザの中だけで処理し、どこにも送らない（ページにもそう書いている）。外へのリクエストをしない
- XML は、正しい XML かどうかをブラウザの `DOMParser` で確かめてから、自前で字句に分けて整形する（宣言・コメント・CDATA・DOCTYPE を残すため）
- SEO: title・description・canonical・OGP・構造化データ（WebApplication・BreadcrumbList・FAQPage。一覧は CollectionPage）。og:image は `assets/og/dev-tools*.jpg`（`.claude/rules/og-image.md`）

## ツールを足すときにすること
1. `<slug>/index.html`（今のツールのページの形に合わせる）。種類は上の4つから選ぶ（増やすなら一覧・トップ・ほかのツールの見出しにも足す）
2. アイコンの色 `.ti-<名前>` を `assets/style.css` とトップページ `index.html` の `.tool-icon` の両方に足す（og:image の `tools/og-image/devtool.html` の色と同じにする）
3. 一覧 `dev-tools/index.html`: その種類の `.cards` にカード、CollectionPage の `hasPart`、description・lead の文
4. トップページ `index.html` の「Web ツール」（`<div class="tools">` の種類ごとの `.tool-group`）に日本語・英語の名前で1行、「すべての Web ツール（N個）」の数、meta description
5. **全部の**ツールの「ほかのツール」に、上の表と同じ順番・名前・説明・アイコンで足す
6. og:image（`render.js` の `JOBS` と `devtool.html`）、このファイルの表、`CLAUDE.md` の表
7. 確かめる（skill `check-site`）: 動きを変えたら、サンプル・エラー（JSON の書き間違い、XML のタグの対応の誤り）・キー／属性のソートでの一致・圧縮・コピーを Playwright で。全部のページのリンク切れ・構造化データの JSON も
