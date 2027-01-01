# ワンピースカード見張り

公式サイト（商品一覧・商品ページ・最新情報）とインサイドのRSSを日中2時間おきに読み、変化をLINEへ知らせます。1回の見張りは1通にまとめ、変化がなければ送りません。
応募や購入の自動化はしません。

## 届く通知
- 新商品の掲載、発売日の決定・変更
- 抽選・受注の予定、受付開始、締切前日、最終日（公式の商品ページに載るプレミアムバンダイ分）
- 公式のお知らせ、インサイドのワンピースカードの記事
- 情報元を3回続けて読めない時と、直った時

## 動いている場所
GitHub Actions（`.github/workflows/watch.yml`）で日本時間 8〜22時の1時間おきに起動し、前回から2時間ほどたっている時だけ見に行く（GitHubの遅れや抜けを補うため）。Macが眠っていても動く。

LINEの無料枠は月200通。月150通を超えたら、急ぎの通知（抽選・締切・発売日・不具合）がある時だけ送り、200通で止める。送らなかった分は消さずに、次に送る時か翌月に送る（メガネでは先に見られる）。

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

## Even G2（メガネ）で見る
`g2/` がメガネのアプリ。抽選・受注、発売予定、届いた通知（最近30件）、公式のお知らせを見られる。
このリポジトリの `state/state.json` を直接読むので、Macが眠っていても見られる（GitHubの都合で、表示は最大5分ほど遅れる）。

- 準備：`cd g2 && npm ci --include=dev`
- テスト：`npm test`
- 模擬メガネ：`npm run dev` を動かして、`npx evenhub-simulator http://127.0.0.1:5174`
- メガネに入れるファイル：`npm run pack` → `onepiece-card-g2.ehpk` をEven Hubに上げる。直した時は `app.json` と `package.json` の version を上げる

## 限界
- GitHubの混雑で実行が遅れたり、まれに抜けたりする。RSSは約1日分しか載らないので、長く止まると記事を逃す。
- 他店の抽選は対象外です。

## カードの相場を調べる（スマホ）

カードの名前・番号・色で、買取と売値を探す画面です：`docs/`（GitHub Pages）

| 店 | 読むもの | 動く場所 | 置き場所 |
|---|---|---|---|
| おたちゅう。秋葉原5号店 | 買取（1ページ） | GitHub `prices.yml`・`shops.py` | `prices-cloud` ブランチ |
| フルアヘッド | 売値・在庫 | 同上 | 同上 |
| 遊々亭 | 買取・売値 | Mac `setup_prices.sh`・`prices.py` | `prices` ブランチ |

- おたちゅう。は朝と夕方の1日2回、ほかの店は1日1回、1ページ5秒以上あけて読みます。画面は、開いた時と、10分以上たって戻った時に最新を取り込みます。色は公式のカードリストから取り、知らないカードが出た時だけ読みます。
- 遊々亭はGitHubから断られる（403、2027-01-01）ため、Macが起きている日だけ加わります（8〜22時の毎時41分に機会、前回から20時間たっている時だけ）。
- 無断転載にならないよう、価格は**暗号化したものだけ**を置きます。鍵はGitHubのSecrets（`PRICE_KEY`）とこのMacだけにあります。カード画像は使いません。
- 断られたら回避せず、その店は1日読みません。カードラッシュなど、自動取得を禁止している店は読みません。
- 番号と種類が同じで、どの店にも1枚ずつしかない時だけ1枚にまとめます。確かでないものは店ごとに別々に出します。
- 価格が変わった時だけ、変わった日とそれまでの価格を同じ暗号化ファイルに残します（半年分）。画面に前回との差と、1か月・3か月・半年の値動きを出します。
- クラウドの分を止める時は、リポジトリの変数 `PRICES_ENABLED` を `false` にします。

```bash
bash scripts/setup_prices.sh
```

```bash
bash scripts/show_qr.sh
```

1つ目でMacの係（遊々亭）を入れ、2つ目でスマホ用のQRコードを出します（鍵が入っているので人に見せないでください）。止める時は `bash scripts/setup_prices.sh --stop`。

テスト：`python3 -m unittest discover -s tests` と `node --test tests/prices.test.mjs`
