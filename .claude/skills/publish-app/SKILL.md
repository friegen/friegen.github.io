---
name: publish-app
description: friegen.github.io にアプリを載せる・公開の状態を変えるときの手順。トップページのカード・アイコン・og:image・プライバシーポリシーとサポートのページ・sitemap: false・App Store / Google Play のボタンを決まった形で直す。「アプリを足して」「サイトに載せて」「iOS 版が公開された」「App Store に出た」「審査に通った」「Google Play で公開した」「プライバシーポリシーのページを作って」と言われたら必ず使う。
---

# アプリを載せる・公開されたときの作業（friegen.github.io）

**公開されていないアプリ・機能にリンクしない。** ストアで公開されたことをユーザーに確かめてから、リンク・ボタンを足す。
直したら skill `check-site` で確かめてから、コミット・push する（push で公開される）。

## A. 新しいアプリを足すとき
1. プライバシーポリシー（`<アプリ>/privacy-policy.md`。iOS 版が別なら `privacy-policy-ios.md`）と、iOS 版ならサポート（`support-ios.md`。App Store の「サポート URL」）を置く
   - 先頭の設定に `title`・`description`。公開前のページは `sitemap: false` と、その理由のコメント（`# iOS 版は未公開なので、公開するまで検索に出さない（トップページからもリンクしていない）`）
   - メールアドレスを書いてよいのは iOS 版のサポートのページだけ（`friegen.apps@gmail.com`）
2. ストアで公開されたら、トップページ `index.html` の `<div class="apps">` に `<article class="app">` を1つ足す（ほかのカードをまねる。日本語・英語の両方を `lang` で書く）
   - アイコン: `assets/apps/<アプリ>.png`（192×192。Android のアプリの `app/src/main/ic_launcher-playstore.png` を縮める）
   - タグ（`chips`）・ストアのボタン（`btn primary`）・紹介ページ（`btn ghost`）・ポリシーなどのリンク（`links`）
3. og:image（`.claude/rules/og-image.md`）: トップの `tools/og-image/og.html` にアプリを足して `node tools/og-image/render.js top`。ポリシーのページの画像は `render.js` の `JOBS` と `policy.html` に足して作り、ページの `image:` で指定する
4. アプリのフォルダの決まりは `.claude/rules/<アプリ>.md`（paths 付き）に書き、`CLAUDE.md` の案内表に1行足す（フォルダの中に .md のメモを置かない。公開される）

## B. iOS 版が App Store で公開されたとき
いま未公開（審査中）なのは、片思いチェッカー for Bluesky の iOS 版（いろどりメモは 2026-12-24 に公開済み。紹介ページの App Store のボタンだけ未対応）。App Store の URL（`https://apps.apple.com/jp/app/id…`）をユーザーにもらう。

1. iOS 版のページの先頭の設定から `sitemap: false` と、その理由のコメントを消す
   - いろどりメモ: `irodori-notes/support-ios.md`（プライバシーポリシーは Android 版と共通の `privacy-policy.md` で、もう公開されている）
   - 片思いチェッカー: `kataomoi-bluesky/privacy-policy-ios.md`・`kataomoi-bluesky/support-ios.md`
2. トップページのカードに、`iOS` のタグ・App Store のボタン・iOS 版のサポート（とプライバシーポリシー）へのリンクを足す（ごはん屋さんのカードが見本）
3. 紹介ページにも App Store のボタンを足す
   - いろどりメモ: 手で直さない。memo_android の `tools/lp/build.py` を直して作り直す（`.claude/rules/irodori-notes.md`）
   - 片思いチェッカー: `kataomoi-bluesky/index.html` を手で直す
   - ごはん屋さん（済み）: gohan_android の `build.py` の `APP_STORE_URL` で出している
4. `CLAUDE.md`（作業の決まり）と `.claude/rules/<アプリ>.md` の「未公開」の記述を直し、この節の「いま未公開」も直す
5. そのアプリのリポジトリの記録（例: memo_ios の `docs/store/app-store-connect.md`）は、そちらのリポジトリで直すようユーザーに伝える
