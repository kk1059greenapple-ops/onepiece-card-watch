# ワンピースカード見張り

公式サイト（商品一覧・商品ページ・最新情報）とインサイドのRSSを1日6回読み、変化をLINEへ知らせます。1回の見張りは1通にまとめるので、月に最大186通です（LINEの無料枠は月200通）。
応募や購入の自動化はしません。

## 届く通知
- 新商品の掲載、発売日の決定・変更
- 抽選・受注の予定、受付開始、締切前日、最終日（公式の商品ページに載るプレミアムバンダイ分）
- 公式のお知らせ、インサイドのワンピースカードの記事
- 情報元を3回続けて読めない時と、直った時

## 動いている場所
GitHub Actions（`.github/workflows/watch.yml`）で日本時間 8・11・13・16・19・22時の7分ごろに動く。Macが眠っていても動く。

- 一時停止：リポジトリの変数 `WATCH_ENABLED` を `false` にする
- LINEのトークンを変えた時：`scripts/setup_page.py` で設定し、`scripts/set_cloud_secrets.sh` で登録する。その後 `scripts/setup_mac.sh --stop` でMac側を止める
- **Macとクラウドを同時に動かさない**（通知が二重になる）

## Macで使う時
- LINEを設定して始める：`python3 scripts/setup_page.py` を動かして http://127.0.0.1:8597/ を開く
- プログラムを更新する：`scripts/setup_mac.sh`（テスト通知で1通使う）
- 止める：`scripts/setup_mac.sh --stop`
- 送らずに中身だけ見る：`python3 watch.py --dry-run`
- テスト：`python3 -m unittest discover -s tests`

LINEのトークンと記録は `~/Library/Application Support/onepiece-card-watch/` に置き、このフォルダには入れません。

## 限界
- GitHubの混雑で実行が遅れたり、まれに抜けたりする。RSSは約1日分しか載らないので、長く止まると記事を逃す。
- 他店の抽選は対象外です。
