# friegen.github.io

個人で作っているスマホアプリのサイト（GitHub Pages）。https://friegen.github.io/
`main` に push すると、数分で公開される（GitHub Pages の Jekyll でビルド）。このファイルは `_config.yml` の `exclude` で公開しないようにしている。

## 作業の決まり
- ブランチは `main`。PR は作らない（ユーザーが頼んだときだけ）
- コミットメッセージは日本語
- 開発者の名前は、日本語・英語とも「**friegen**」（2026-11-24 に「すとれん / stren」から戻した。ユーザーの指示）。本名・SNS で使っているハンドルネームは書かない
- **メールアドレスはトップページ・紹介ページに載せない**（ユーザーの指示）
- ユーザーのスクリーンショットに写った個人情報（番号・住所など）を書かない
- 公開されていないアプリ・機能へのリンクは載せない（iOS 版は未公開。下の「片思いチェッカー」）。「ごはん屋さんで何食べよう？」は 2026-11-30 に Google Play、2026-12-07 に App Store で公開した（トップページのカードに両方のボタンを付け、プライバシーポリシー・iOS 版のサポートの `sitemap: false` を外した）
- 直したら、スマホの幅（390px）で横にはみ出さないこと、ライト・ダークの両方で読めることを確かめる（Playwright で表示してスクリーンショットを撮る）
  - 紹介ページの画像は `loading="lazy"`（見える所まで来たら読み込む）なので、全体のスクリーンショットはスクロールしてから撮る（撮らないと白く写る）
  - ローカルで Jekyll を動かすときは `gem install --install-dir <作業用のフォルダ> jekyll jekyll-sitemap` で入れて `jekyll build -d <出力先>`（`_site/`・`.jekyll-cache/` はコミットしない）

## ファイルの構成
| パス | 内容 |
|---|---|
| `index.html` | トップページ。Jekyll の枠を使わず、このファイルだけで完結（CSS・JavaScript も中に書いてある）。アプリを足すときは `<div class="apps">` の中に `<article class="app">` を1つ足す |
| `_layouts/default.html` | Markdown のページ（プライバシーポリシーなど）の枠。CSS も中に書いた自前の枠（ライト・ダーク対応、上にトップページへのリンク）。標準の枠（Primer）は GitHub のプロフィールの名前を出し、ダークにも対応していないので使わない。`_config.yml` の `defaults` で全部の Markdown のページに使う |
| `_config.yml` | サイトの題名・URL・jekyll-sitemap・公開しないファイル |
| `robots.txt` | すべて許可（`/gohan/menu/` だけ禁止）＋サイトマップの場所。**消さない**（ないと AdMob が app-ads.txt を読めず「robots.txt が原因でクロールできない」になった） |
| `app-ads.txt` | AdMob の確認用（`google.com, pub-6010304246508855, DIRECT, f08c47fec0942fa0`）。**変えない・消さない** |
| `ads.txt` | AdSense の確認用（2026-12-09。サイトの所有権の確認に ads.txt の方法を選んだ）。中身は `app-ads.txt` と同じ1行（同じ AdSense / AdMob のアカウント `pub-6010304246508855`）。**変えない・消さない**（消すと確認が外れ、広告を出すようになったときに配信が止まる）。AdSense は審査を出したところ（github.io は通りにくいことがある） |
| `assets/og.jpg` | トップページの og:image（SNS で共有したときに出る画像、1200×630）。元は `tools/og-image/og.html`。作り直すときは `node tools/og-image/render.js top`（Playwright で撮る）。アプリを足したら画像の中のアプリも足す |
| `assets/og/` | プライバシーポリシーのページの og:image。元は `tools/og-image/policy.html`（`?app=` でアプリを選ぶ）、作り直しは `node tools/og-image/render.js`（`render.js` の `JOBS` に一覧がある）。ページの先頭の設定の `image:` で指定し、`_layouts/default.html` が og のタグを出す。iOS 版のページは未公開なので付けていない |
| `tools/` | 公開しない作業用のもの（`_config.yml` の `exclude`） |
| `assets/apps/` | トップページに出すアプリのアイコン（192×192）。ごはん屋さんは gohan_android の `app/src/main/ic_launcher-playstore.png` を縮めたもの |
| `irodori-notes/` | いろどりメモの紹介ページ（9言語）とプライバシーポリシー、iOS 版のサポート |
| `gohan/menu/` | 「ごはん屋さんで何食べよう？」（Android: `friegen/gohan_android`。2026-11-30 公開）がアプリから読むメニュー JSON。`manifest.json`（店ごとの最新版・URL・sha256・隠す印 `disabled`）と `<店>/menu-<版>.json`。**手で直さない**: gohan_android の `tools/menu/publish.py` で置く（手順は `friegen/app-idea` の `apps/gohan-gacha/menu-update.md`）。ここに `index.html` を置かない・どのページからもリンクしない。`robots.txt` の `Disallow: /gohan/menu/` を消さない。前の版は1つだけ残す |
| `gohan/index.html`・`gohan/assets/` | 「ごはん屋さんで何食べよう？」の紹介ページ（日本語のみ）。**手で直さない**: gohan_android の `tools/lp/build.py` が作る（`python3 tools/lp/build.py ../friegen.github.io`）。アプリの共有の文章にこの URL が付く。2026-11-30 の公開で、`build.py` の `PUBLISHED` を True にして「近日公開」の札を Google Play へのボタンにした。2026-12-07 の iOS 版の公開で、`APP_STORE_URL` を入れて App Store へのボタンも足した |
| `gohan/privacy-policy.md` | 「ごはん屋さんで何食べよう？」のプライバシーポリシー（日本語のみ。アプリが日本語だけのため）。元は gohan_android の `store/privacy-policy.md`（直すときは両方を直す）。トップページのカードと紹介ページからリンクしている（2026-11-25 ユーザー指示）。2026-11-30 の公開で `sitemap: false` を外した |
| `gohan/privacy-policy-ios.md` | 「ごはん屋さんで何食べよう？」**iOS 版**のプライバシーポリシー（日本語のみ。2026-12-01）。Android 版との違いは、共有（iOS の共有シート）・iCloud バックアップと機種変更・ATT（トラッキングの許可）。原稿はこのファイル（iOS のアプリ `friegen/gohan_iOS` の設定画面から開く）。iOS 版は 2026-12-07 に App Store で公開した（https://apps.apple.com/jp/app/id6841816218 ）ので、`sitemap: false` を外し、トップページのカードと紹介ページからリンクしている。共通の内容（保存する情報・メニューの取得・広告）を直すときは Android 版のページもそろえる |
| `gohan/support-ios.md` | 「ごはん屋さんで何食べよう？」**iOS 版**のサポート（App Store の「サポート URL」。日本語のみ。2026-12-01）。よくある質問と問い合わせ先のメールアドレス（`friegen.apps@gmail.com`。ほかのアプリの `support-ios.md` と同じ）、お店の運営会社からの削除・変更の依頼の受け口。2026-12-07 の iOS 版の公開で `sitemap: false` を外し、トップページのカードと紹介ページからリンクしている（アプリの中からはリンクしない。アプリにはメールアドレスを入れない決まり）。画面の文言・設定の項目・広告の出し方を変えたら、このページも直す |
| `dev-tools/` | Web ツール（JSON・XML のフォーマッター・差分比較。2026-12-01 にユーザーのブログから移した）。下の「Web ツール」 |
| `kataomoi-bluesky/` | 片思いチェッカー for Bluesky の紹介ページ（`index.html`・`assets/`）、プライバシーポリシー（Android・iOS）、子どもの安全基準（`child-safety.md`）、iOS 版のサポート |

### 言語
- トップページ: 日本語と英語の両方を `lang="ja"` / `lang="en"` の要素で書き、表示する方だけ出す。ブラウザの言語が日本語なら日本語、それ以外は英語。右上で切り替えると `localStorage`（`friegen-lang`）に覚える
- いろどりメモの紹介ページ: 言語ごとに別の URL（英語が `/irodori-notes/`、ほかは `ja/`・`es/`・`pt/`・`fr/`・`de/`・`ko/`・`zh-hant/`・`id/`）。英語のページだけ、ブラウザの言語に合うページへ自動で移る（言語を選んだら `irodori-lang` に覚えて移らない）。簡体字中国語は英語のまま

## いろどりメモ（Irodori Notes）の紹介ページ
- **手で直さない**。リポジトリ `friegen/memo_android` の `tools/lp/build.py` が、ストアの説明文（`store/listing/`）とスクリーンショット（`store/screens/`・`store/<lang>/`）から作る。見た目は `tools/lp/style.css`・`main.js`、ボタンなどの決まった文言は `build.py` の `UI`（9言語）
- 作り直し方（memo_android の一番上のフォルダで）: `python3 tools/lp/build.py ../friegen.github.io` → このリポジトリでコミット・push。memo_android の方の変更も memo_android でコミットする
- SNS で共有したときの画像（`irodori-notes/assets/<lang>/og.jpg`、1200×630）の元は、memo_android の `store/<lang>/og_image.png`。`tools/store/compose.py` の `og_image()` が作る（`python3 tools/store/compose.py og` でこの画像だけ作り直せる。フォントは Noto Sans CJK で、場所は環境変数 `NOTO_CJK_DIR` でも指定できる）
- `irodori-notes/privacy-policy.md` は手書き（日本語と英語。英語は `#irodori-notes-privacy-policy`）
  - Android 版と iOS 版の共通のページ（アプリはどちらも `privacy-policy.html` を開く）。元の原稿は memo_ios の `docs/privacy-policy.md`（2026-11-24 に iOS の分を書き足した）。直すときは memo_android・memo_ios の `docs/privacy-policy.md` もそろえる
- `irodori-notes/support-ios.md` は iOS 版のサポート（App Store の「サポート URL」。日本語と英語。2026-11-24）。**iOS 版は未公開**なので `sitemap: false` で、トップページからリンクしない。公開したら `sitemap: false` を外し、トップページにも App Store のボタンとサポートへのリンクを足す。メールアドレス（`friegen.apps@gmail.com`）が書いてある（片思いチェッカーの `support-ios.md` と同じアドレス。2026-11-25 に変えた。ユーザーの指示）。画面の文言・設定の項目を変えたら、このページも直す
- Google Play: https://play.google.com/store/apps/details?id=xyz.friegen.memo
- Google Play のボタンは文字だけ（公式のバッジ画像は使っていない。使うならユーザーに画像をもらって置く）

## 片思いチェッカー for Bluesky（Follower Checker for Bluesky）
- Android 版は公開済み: https://play.google.com/store/apps/details?id=xyz.frigen.bsky.kataomoi （アプリ ID は `frigen`。つづりはこれで正しい）
- 紹介ページ `kataomoi-bluesky/index.html`（2026-11-27）: **手書き**（このファイルだけで完結。CSS・JavaScript も中）。日本語と英語を1つのページに書き、トップページと同じ仕組み（`lang` 属性・`friegen-lang`）で片方だけを出す。**アプリの共有の文章にこの URL が付く**（b_kataomoi の `R.string.share_url`）ので URL を変えない・消さない
  - スクリーンショットは `assets/*_ja.webp`・`*_en.webp`（540×1170。架空のアカウントのデータで撮ったもの。ストアの画像と同じ元画像）。og:image は `assets/og.jpg`（1200×630）
  - iOS 版が公開されたら、ここにも App Store のボタンを足す
  - トップページの片思いチェッカーのカードから「紹介ページ / Website」でリンクしている
- `child-safety.md`（子どもの安全基準）は、Google Play の「子どもの安全基準」ポリシー（ソーシャル系のアプリに必須）の申告に使う URL。児童の性的虐待と搾取（CSAE）を明示的に禁止すること・アプリ名（または開発者名）が書いてあること・誰でも開けること（PDF は不可）が要件。消したり URL を変えたりすると Play の審査で却下される（2026-11-22 に、このページが無くて却下された）。トップページの片思いチェッカーのカードからもリンクしている（英語のときは英語の部分 `#follower-checker-for-bluesky-child-safety-standards` へ）
- **iOS 版は未公開**。`privacy-policy-ios.md`・`support-ios.md` は App Store の審査で使うので置いてあるが、トップページからリンクせず、`sitemap: false` で検索に出していない
  - iOS 版が公開されたら: トップページのカードに「iOS」のタグ・App Store のボタン・iOS 版のサポートとプライバシーポリシーへのリンクを足し、2つのページの `sitemap: false` を外す
  - `support-ios.md` にはメールアドレス（`friegen.apps@gmail.com`。2026-11-25 に変えた）が書いてある（App Store のサポート先として別の作業で入れたもの）。外すなら問い合わせフォームなどに置き換える

## Web ツール（`dev-tools/`）
- 2026-12-01 に、ユーザーが前にブログに載せていた JSON・XML のフォーマッター・差分比較ツールを移した。**手書き**（Jekyll の枠を使わない静的な HTML）。日本語だけ
  - `dev-tools/index.html`: 一覧。`json-diff/index.html`・`xml-diff/index.html`: ツールのページ（ツールの下に「使い方」「できること」「よくある質問」）
  - `dev-tools/assets/`: `style.css`（見た目。ライト・ダーク）、`diff-tool.js`（共通: 差分の計算＝LCS、画面の動き）、`json.js`・`xml.js`（読み取りと整形）。入力はブラウザの中だけで処理し、どこにも送らない（ページにもそう書いている）
  - XML は、正しい XML かどうかをブラウザの `DOMParser` で確かめてから、自前で字句に分けて整形する（宣言・コメント・CDATA・DOCTYPE を残すため）
- `tools/` は公開しない作業用のフォルダなので、公開するツールは `dev-tools/` に置く
- SEO: title・description・canonical・OGP・構造化データ（WebApplication・BreadcrumbList・FAQPage。一覧は CollectionPage）。og:image は `assets/og/dev-tools*.jpg`（元は `tools/og-image/devtool.html?tool=`、作り直しは `node tools/og-image/render.js dev-tools dev-tools-json dev-tools-xml`）
- トップページのアプリの下の「Web ツール」（`<div class="tools">`）からリンクしている。ツールを足すときは、一覧のページ・トップページ・各ツールの「ほかのツール」・og:image にも足す
- 動きを変えたら、サンプル・エラー（JSON の書き間違い、XML のタグの対応の誤り）・キー／属性のソートでの一致・圧縮・コピーを Playwright で確かめる

## 検索（SEO）
- Google Search Console に `https://friegen.github.io/`（URL プレフィックス）を登録済み。確認は HTML タグで、**`index.html` と `_layouts/default.html` の両方の `google-site-verification` の行を消さない**（消すと確認が外れる）
- `sitemap.xml` は jekyll-sitemap がビルドのたびに自動で作る（Search Console に送信済み。送り直しは不要）。検索に出したくないページは、先頭の設定に `sitemap: false`
- 紹介ページには hreflang・canonical・meta description・OGP・構造化データ（SoftwareApplication）が入っている

## 広告・ストアとの関係
- Google Play のアプリ（いろどりメモ・片思いチェッカー・ごはん屋さん）は、2026-12-09 に新しいデベロッパー アカウント「**friegen apps**」に移した（自宅の住所を出さないため。経緯と、新しいアプリの出し方は `friegen/app-idea` の `docs/play-account.md`・`docs/release-flow.md`）。移してもアプリ ID・ストアの掲載情報・ウェブサイトの欄は変わらない
- Play Console の「ウェブサイト」はどちらのアプリも `https://friegen.github.io`。AdMob はこのドメインの `app-ads.txt` で確認している（確認済み）。ドメインを変える（独自ドメインにする）ときは、Play Console のウェブサイトと app-ads.txt の置き場所も合わせて変える必要がある
- AdSense をこのサイトに載せることは技術的にはできるが、github.io は審査に通りにくいことがある（ユーザーがブログ化を検討中。本気でやるなら独自ドメインがおすすめと伝えてある）

## デザインの決まり
- 色: いろどりメモのアイコンに合わせた青（`#0A6CD6`）と虹色のグラデーション（`#4F8DF5 → #C86FD0 → #F39A6B → #F6D365 → #7BD88F`）
- ライト・ダークは端末の設定に合わせて自動（`prefers-color-scheme`）
- 動きは `prefers-reduced-motion` で止める。JavaScript が動かなくても中身が見えるようにする（`.js` クラスがあるときだけ表示のアニメーション）
- 画像は `width`・`height` を書き、CSS で `height: auto`（書かないと縦に伸びた不具合があった）
