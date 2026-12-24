# friegen.github.io

個人で作っているスマホアプリのサイト（GitHub Pages）。https://friegen.github.io/
`main` に push すると、数分で公開される（Jekyll でビルド）。このファイルは `_config.yml` の `exclude` で公開しないようにしている（外さない）。

## 作業の決まり
- ブランチは `main`。PR は作らない（ユーザーが頼んだときだけ）。コミットメッセージは日本語
- 開発者の名前は日本語・英語とも「**friegen**」。本名・SNS のハンドルネームは書かない
- **メールアドレスはトップページ・紹介ページに載せない**。ユーザーのスクリーンショットに写った個人情報も書かない
- **公開されていないアプリ・機能にリンクしない**。片思いチェッカーの iOS 版は未公開（審査中）: iOS 版のページは `sitemap: false` で、どこからもリンクしない。公開されたら skill `publish-app`（いろどりメモの iOS 版は 2026-12-24 に App Store で公開した）
- 直したら、スマホの幅（390px）・ライト／ダークで確かめる（skill `check-site`）
- 公開されるフォルダに .md のメモを置かない（ページとして公開される）。決まりは `.claude/` に置く

## 消さない・変えない
- `app-ads.txt`・`ads.txt`: AdMob・AdSense の確認用（同じ1行）。消すと確認が外れる
  - AdSense: 2026-12-10 に審査を出し、「有用性の低いコンテンツ」で不承認（アプリの紹介が中心で文章が少ないため。Web ツールが10個になったのは出した翌日）。再審査するなら、文章中心のページを増やしてから
- `robots.txt`: ないと AdMob が app-ads.txt を読めなかった。`Disallow: /gohan/menu/`（メニュー JSON を検索に出さない）も消さない
- `google-site-verification` の行（`index.html`・`_layouts/default.html` の2か所）: Search Console の確認が外れる
- `kataomoi-bluesky/child-safety.md` の URL: Google Play の子どもの安全基準の申告先。ないと審査で却下される
- `kataomoi-bluesky/`・`gohan/` の URL: アプリの共有の文章に付く
- ドメインを変えるときは、Play Console の「ウェブサイト」と app-ads.txt の置き場所も変える

## 手で直さない（ほかのリポジトリのスクリプトが作る）
- `irodori-notes/` の紹介ページ（`index.html`・言語のフォルダ・`assets/`）: memo_android の `tools/lp/build.py`
- `gohan/index.html`・`gohan/assets/`: gohan_android の `tools/lp/build.py`
- `gohan/menu/`: gohan_android の `tools/menu/publish.py`。`index.html` を置かない・どのページからもリンクしない
- 作られる `assets/` には手で何も置かない（build.py が消して作り直す）

## どこに何があるか
| 場所 | 中身 | 決まり |
|---|---|---|
| `index.html` | トップページ（1ファイルで完結。日本語・英語） | `.claude/rules/design.md` |
| `_layouts/default.html` | Markdown のページ（ポリシーなど）の自前の枠 | `.claude/rules/design.md` |
| `gohan/` | ごはん屋さんで何食べよう？ | `.claude/rules/gohan.md` |
| `irodori-notes/` | いろどりメモ | `.claude/rules/irodori-notes.md` |
| `kataomoi-bluesky/` | 片思いチェッカー for Bluesky | `.claude/rules/kataomoi-bluesky.md` |
| `dev-tools/` | Web ツール10個（整形・差分比較、JSON・YAML・CSV の変換、Base64・URL・JWT・Unix 時間、strings.xml ⇄ xcstrings） | `.claude/rules/dev-tools.md` |
| `assets/og.jpg`・`assets/og/`・`tools/` | og:image とその元（`tools/` は公開しない） | `.claude/rules/og-image.md` |
| `assets/apps/` | トップページのアプリのアイコン（192×192） | skill `publish-app` |

- アプリを足す・iOS 版を公開する: skill `publish-app`。確かめ方・ローカルの Jekyll: skill `check-site`
- Google Play のアカウント・新しいアプリの出し方は `friegen/app-idea` の `docs/play-account.md`・`docs/release-flow.md`
