---
paths:
  - "irodori-notes/**"
---
# いろどりメモ（Irodori Notes）（`irodori-notes/`）

Android 版は公開済み（https://play.google.com/store/apps/details?id=xyz.friegen.memo ）。iOS 版も 2026-12-24 に App Store で公開した（https://apps.apple.com/jp/app/id6839061076 ）。トップページのカードと紹介ページに App Store のボタンがある。サポート（iOS）へのリンクはトップページのカードにある。

## 紹介ページ（手で直さない）
- `index.html`・言語のフォルダ・`assets/` は、`friegen/memo_android` の `tools/lp/build.py` が、ストアの説明文（`store/listing/`）とスクリーンショット（`store/screens/`・`store/<lang>/`）から作る。見た目は `tools/lp/style.css`・`main.js`、ボタンなどの決まった文言は `build.py` の `UI`（9言語）
- 作り直し方: memo_android の一番上のフォルダで `python3 tools/lp/build.py ../friegen.github.io` → このリポジトリでコミット・push。memo_android の方の変更は memo_android でコミットする
  - **ストアに出ている版の説明文・画像から作る**（審査中の版のリリースブランチから作ると、未公開の機能が載る）。App Store のボタンを足した `build.py` は memo_android の `release/v1.1.0` にある。`main` にマージされる前に `main` の `build.py` で作り直すと、App Store のボタンが消える
- SNS で共有したときの画像（`assets/<lang>/og.jpg`、1200×630）の元は memo_android の `store/<lang>/og_image.png`。`python3 tools/store/compose.py og` で作り直す（フォントは Noto Sans CJK。場所は環境変数 `NOTO_CJK_DIR` でも指定できる）
- 言語ごとに別の URL（英語が `/irodori-notes/`、ほかは `ja/`・`es/`・`pt/`・`fr/`・`de/`・`ko/`・`zh-hant/`・`id/`）。英語のページだけ、ブラウザの言語に合うページへ自動で移る（言語を選んだら `irodori-lang` に覚えて移らない）。簡体字中国語は英語のまま
- Google Play のボタンは文字だけ（公式のバッジ画像は使わない。使うならユーザーに画像をもらう）

## 手書きのページ
- `privacy-policy.md`: 日本語と英語（英語は `#irodori-notes-privacy-policy`）。Android 版と iOS 版の共通のページ（アプリはどちらも `privacy-policy.html` を開く）。元の原稿は memo_ios の `docs/privacy-policy.md`。直すときは memo_android・memo_ios の `docs/privacy-policy.md` もそろえる
- `support-ios.md`: iOS 版のサポート（App Store の「サポート URL」。日本語と英語）
  - iOS 版の公開（2026-12-24）で `sitemap: false` を外し、トップページのカードからリンクしている
  - メールアドレス（`friegen.apps@gmail.com`。片思いチェッカーの `support-ios.md` と同じ）が書いてある
  - アプリの画面の文言・設定の項目が変わったら、このページも直す
