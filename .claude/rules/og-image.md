---
paths:
  - "tools/**"
  - "assets/og.jpg"
  - "assets/og/**"
---
# og:image（SNS で共有したときに出る画像、1200×630）

`tools/` は公開しない作業用のフォルダ（`_config.yml` の `exclude`）。作り直しは Playwright で撮る `node tools/og-image/render.js <name>`（名前を並べられる。なしなら全部）。一覧は `render.js` の `JOBS`。

- `assets/og.jpg`: トップページの画像。元は `tools/og-image/og.html`（`render.js top`）。アプリを足したら画像の中のアプリも足す
- `assets/og/<アプリ>-privacy.jpg`: プライバシーポリシーのページの画像。元は `tools/og-image/policy.html`（`?app=` でアプリを選ぶ）。ページの先頭の設定の `image:` で指定し、`_layouts/default.html` が og のタグを出す。未公開の iOS 版のページには付けない
- `assets/og/dev-tools*.jpg`: Web ツールの画像（一覧と10ツール）。元は `tools/og-image/devtool.html?tool=`（`render.js dev-tools dev-tools-json dev-tools-xml dev-tools-text-diff dev-tools-json-yaml-csv dev-tools-csv-json dev-tools-base64 dev-tools-url-encode dev-tools-jwt-decode dev-tools-unix-time dev-tools-strings-xcstrings`）。ツールを足したら `JOBS` と `devtool.html` の `TOOLS` に足す
- 紹介ページ（`irodori-notes/`・`gohan/`）の og:image はそれぞれのアプリのリポジトリで作る。`kataomoi-bluesky/assets/og.jpg` は手で置いたもの
