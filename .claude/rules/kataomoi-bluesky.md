---
paths:
  - "kataomoi-bluesky/**"
---
# 片思いチェッカー for Bluesky（Follower Checker for Bluesky）（`kataomoi-bluesky/`）

Android 版は公開済み: https://play.google.com/store/apps/details?id=xyz.frigen.bsky.kataomoi （アプリ ID は `frigen`。つづりはこれで正しい）。**iOS 版は未公開（審査中）**。

## 紹介ページ `index.html`（手書き）
- このファイルだけで完結（CSS・JavaScript も中）。日本語と英語を1つのページに書き、トップページと同じ仕組み（`lang` 属性・`friegen-lang`）で片方だけを出す
- **アプリの共有の文章にこの URL が付く**（b_kataomoi の `R.string.share_url`）ので、URL を変えない・消さない
- スクリーンショットは `assets/*_ja.webp`・`*_en.webp`（540×1170。架空のアカウントのデータで撮ったもの。ストアの画像と同じ元画像）。og:image は `assets/og.jpg`（1200×630）
- トップページの片思いチェッカーのカードから「紹介ページ / Website」でリンクしている

## 子どもの安全基準 `child-safety.md`
- Google Play の「子どもの安全基準」ポリシー（ソーシャル系のアプリに必須）の申告に使う URL。**消さない・URL を変えない**（このページが無くて審査で却下されたことがある）
- 要件: 児童の性的虐待と搾取（CSAE）を明示的に禁止すること・アプリ名（または開発者名）が書いてあること・誰でも開けること（PDF は不可）
- トップページのカードからリンクしている（英語のときは `#follower-checker-for-bluesky-child-safety-standards` へ）

## iOS 版のページ（未公開）
- `privacy-policy-ios.md`・`support-ios.md` は App Store の審査で使うので置いてあるが、`sitemap: false` で、トップページ・紹介ページからリンクしない。公開されたら skill `publish-app`
- 原稿の変更は b_kataomoi_ios から頼まれることがある（例: b_kataomoi_ios の `docs/website-changes-*.md`）
- `support-ios.md` にはメールアドレス（`friegen.apps@gmail.com`）が書いてある（App Store のサポート先）。外すなら問い合わせフォームなどに置き換える
