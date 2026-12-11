---
paths:
  - "gohan/**"
---
# ごはん屋さんで何食べよう？（`gohan/`）

Android は `friegen/gohan_android`、iOS は `friegen/gohan_iOS`。どちらも公開済み（App Store: https://apps.apple.com/jp/app/id6841816218 ）。言語は日本語だけ（アプリが日本語だけのため）。

## 手で直さないもの
- `index.html`・`assets/`（紹介ページ）: gohan_android の `tools/lp/build.py` が作る（gohan_android で `python3 tools/lp/build.py ../friegen.github.io`）。直すときは gohan_android の `store/` やスクリプトを直して作り直す。アプリの共有の文章にこの URL が付く
- `menu/`: アプリが読むメニュー JSON。`manifest.json`（店ごとの最新版・URL・sha256・隠す印 `disabled`）と `<店>/menu-<版>.json`
  - gohan_android の `tools/menu/publish.py` で置く（手順は `friegen/app-idea` の `apps/gohan-gacha/menu-update.md`、gohan_android の skill `update-menu`）
  - ここに `index.html` を置かない・どのページからもリンクしない。`robots.txt` の `Disallow: /gohan/menu/` を消さない。前の版は1つだけ残す

## 手書きのページ
- `privacy-policy.md`: Android 版のプライバシーポリシー。元は gohan_android の `store/privacy-policy.md`（直すときは両方を直す）
- `privacy-policy-ios.md`: iOS 版のプライバシーポリシー。原稿はこのファイル（iOS のアプリの設定画面から開く）。Android 版との違いは、共有（iOS の共有シート）・iCloud バックアップと機種変更・ATT。共通の内容（保存する情報・メニューの取得・広告）を直すときは Android 版もそろえる
- `support-ios.md`: iOS 版のサポート（App Store の「サポート URL」）。よくある質問・問い合わせ先のメールアドレス（`friegen.apps@gmail.com`。ほかのアプリの `support-ios.md` と同じ）・お店の運営会社からの削除・変更の依頼の受け口
  - アプリの中からはリンクしない（アプリにメールアドレスを入れない決まり）
  - アプリの画面の文言・設定の項目・広告の出し方が変わったら、このページも直す
- 3つともトップページのカードと紹介ページからリンクしている
