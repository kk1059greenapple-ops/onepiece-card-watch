#!/usr/bin/env python3
"""遊々亭の買取・売値を1日1回読み、暗号化して保存する。標準ライブラリと openssl だけで動く。

  python3 prices.py --out DIR            前回から20時間たっていれば読む（DIR/prices.bin と meta.json を更新）
  python3 prices.py --out DIR --force    時間に関係なく読む
  python3 prices.py --probe              1ページだけ読めるか試す（保存しない）

- 価格は無断転載にならないよう、鍵（環境変数 PRICE_KEY）を持つ人だけが読める形で置く。ログにも価格を出さない。
- 1ページごとに5秒あける。断られたら（401・403・429・503）すぐ止めて1日は読まない。回避はしない。
- クラウド（GitHub）からは断られるので（2027-01-01）、Macで動かす（scripts/setup_prices.sh）。
- クラウドから読める2店（おたちゅう。・フルアヘッド）は shops.py が読む。
- 自動取得を禁止している店は読まない（カードラッシュなど）。
"""
import argparse
import gzip
import hashlib
import hmac
import html
import json
import os
import re
import subprocess
import sys
import time
import unicodedata
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

JST = timezone(timedelta(hours=9))
SHOP = "https://yuyu-tei.jp/{}/opc/s/{}"
OFFICIAL = "https://www.onepiece-cardgame.com/cardlist/?series={}"
USER_AGENT = "Mozilla/5.0 (compatible; personal-card-watch/1.0)"
WAIT_SECONDS = 5
DUE_HOURS = 20
OFFICIAL_DAYS = 7          # 色の分からないカードがある時だけ、この間隔で公式のカードリストを読む
MAX_FAILS = 5              # これを超えて読めなければ、その日は保存しない
REFUSED = (401, 403, 429, 503)
PBKDF2_ROUNDS = 10000      # 鍵は無作為な32バイトなので、回数で守る必要はない


class Refused(Exception):
    pass


# ---------- 読み取り ----------

def clean(text):
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", text))).strip()


def parse_sets(page):
    """検索欄の弾の一覧 -> [(記号, 名前)]（重複を除き、出てきた順）"""
    found = {}
    for code, label in re.findall(
            r'name="vers\[\]"\s+value="([\w-]+)".*?<label[^>]*>(.*?)</label>', page, re.S):
        found.setdefault(code, clean(label))
    return list(found.items())


def parse_shop(page):
    """販売・買取ページ -> {カードの番号(店内): {no, rarity, name, price, stock}}"""
    found = {}
    for box in re.split(r'class="card-product\b', page)[1:]:
        cid = re.search(r'value="(\d+)"\s+class="cart_cid"', box)
        number = re.search(r'text-center my-2">([^<]*)<', box)
        name = re.search(r"<h4[^>]*>(.*?)</h4>", box, re.S)
        price = re.search(r"<strong[^>]*>\s*([\d,]+)\s*円", box)
        if not (cid and number and name and price):
            continue
        no, title = clean(number.group(1)), clean(name.group(1))
        alt = re.search(r'alt="([^"]*)"\s+class="card img', box)
        words = clean(alt.group(1)).split(" ") if alt else []
        rarity = words[1] if len(words) > 2 and words[0] == no and words[1] != "-" else ""
        stock = re.search(r"在庫\s*:\s*([^<]+)<", box)
        found[cid.group(1)] = {"no": "" if no == "-" else no, "rarity": rarity, "name": title,
                               "price": int(price.group(1).replace(",", "")),
                               "stock": clean(stock.group(1)).replace(" 点", "") if stock else ""}
    return found


def parse_series(page):
    """公式カードリストの弾の選択肢 -> [(番号, 題名)]"""
    box = re.search(r'<select[^>]*name="series".*?</select>', page, re.S)
    return [(code, clean(html.unescape(label))) for code, label in
            re.findall(r'<option value="(\d+)"[^>]*>(.*?)</option>', box.group(0), re.S)] if box else []


def parse_colors(page):
    """公式カードリスト -> {カード番号: 色（「赤/緑」など）}"""
    found = {}
    for box in page.split('class="modalCol"')[1:]:
        number = re.search(r'class="infoCol">\s*<span>([^<]+)</span>', box)
        color = re.search(r'class="color"><h3>色</h3>([^<]+)<', box)
        if number and color:
            found[number.group(1).strip()] = color.group(1).strip()
    return found


def parse_art(page):
    """公式カードリスト -> {カード番号: [[絵柄の記号（通常版は空、p2＝別の絵柄、r1＝再録）, SPなら1, 弾の記号か入手方法]]}"""
    found = {}
    for box in page.split('class="modalCol"')[1:]:
        name = re.match(r'\s*id="([A-Z]+\d*-\d+)(?:_([a-z]+\d+))?"', box)
        rarity = re.search(r'class="infoCol">\s*<span>[^<]*</span>[^<]*<span>([^<]*)</span>', box)
        info = re.search(r'class="getInfo">(.*?)</div>', box, re.S)
        if not (name and rarity and info):
            continue
        place = re.sub(r"^入手情報\s*|\s*カードリスト.*$", "", clean(info.group(1)))
        code = re.search(r"【([A-Z]+)-?(\d+)】", place)
        row = [name.group(2) or "", int("SP" in rarity.group(1)), (code.group(1) + code.group(2)).lower() if code else place]
        if row not in found.setdefault(name.group(1), []):
            found[name.group(1)].append(row)
    return found


def add_art(art, page):
    for no, rows in parse_art(page).items():
        marks = {row[0] for row in rows}
        art[no] = sorted([row for row in art.get(no, []) if row[0] not in marks] + rows,
                         key=lambda row: (row[1], row[0][:1], int(row[0][1:] or 0)))   # 公式の検索結果と同じ順


def merge(sell, buy):
    """販売と買取を1枚ずつ組にする -> [[店内番号, カード番号, レアリティ, 名前, 売値, 在庫, 買取]]"""
    cards = []
    for cid in list(sell) + [c for c in buy if c not in sell]:
        s, b = sell.get(cid), buy.get(cid)
        x = s or b
        cards.append([cid, x["no"], x["rarity"], x["name"], s and s["price"], s["stock"] if s else "", b and b["price"]])
    return cards


KEEP_DAYS = 186            # 値動きを残す日数（半年）


def track(past, before, after, day):
    """値段が変わった時だけ記録する。past は {目印: [[変わった日, それまでの買取, それまでの売値]]}。

    before・after は {目印: (買取, 売値)}。表から消えた時も記録し、また載った時は「なし」から変わったことにする。
    """
    found = {key: list(rows) for key, rows in past.items()}
    for key in before.keys() | after.keys():
        if key in before and before[key] != after.get(key):
            found.setdefault(key, []).append([day, *before[key]])
        elif key not in before and key in found:
            found[key].append([day, None, None])
    oldest = (datetime.fromisoformat(day) - timedelta(days=KEEP_DAYS)).date().isoformat()
    kept = {key: [row for row in rows if row[0] >= oldest] for key, rows in found.items()}
    return {key: kept[key] for key in sorted(kept) if kept[key]}


def values(sets):
    return {f"{s['id']}/{c[0]}": (c[6], c[4]) for s in sets for c in s["cards"]}


# ---------- 取得 ----------

class Fetcher:
    def __init__(self, wait=WAIT_SECONDS):
        self.wait, self.last = wait, 0.0

    def __call__(self, url):
        time.sleep(max(0, self.last + self.wait - time.monotonic()))
        try:
            request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(request, timeout=40) as response:
                body = response.read()
            charset = re.search(rb'charset=["\']?([\w-]+)', body[:3000])
            return body.decode(charset.group(1).decode() if charset else "utf-8", "replace")
        except urllib.error.HTTPError as error:
            if error.code in REFUSED:
                raise Refused(f"HTTP {error.code}") from None
            raise
        finally:
            self.last = time.monotonic()


def read_shop(fetch, old, now):
    """全部の弾を読む。読めなかった弾は前回の価格を残す（at は価格を読んだ日時）。"""
    before = {s["id"]: s for s in old.get("sets", [])}
    first = "op01"
    page = fetch(SHOP.format("sell", first))
    names = parse_sets(page)
    if not names:
        raise ValueError("弾の一覧を読み取れませんでした（ページの作りが変わった可能性）")
    sets, fails = [], []
    for code, name in names:
        try:
            sell = parse_shop(page if code == first else fetch(SHOP.format("sell", code)))
            buy = parse_shop(fetch(SHOP.format("buy", code)))
            had = before.get(code, {}).get("cards", [])
            if (not sell and any(c[4] for c in had)) or (not buy and sum(c[6] is not None for c in had) > 5):
                raise ValueError("前はあった価格が1件も読めません")
            sets.append({"id": code, "name": name, "at": now, "cards": merge(sell, buy)})
        except (OSError, ValueError) as error:
            fails.append(f"{code}:{type(error).__name__}")
            if code in before:
                sets.append(before[code])
            if len(fails) > MAX_FAILS:
                raise ValueError(f"読めない弾が多いので保存しません（{' '.join(fails)}）") from None
    return sets, fails


def read_colors(fetch, old, sets, now, art=None):
    """色の分からないカード番号がある時だけ、公式のカードリストで足りない弾を読む。

    art に辞書を渡すと、絵柄の一覧もそこへ集める（まだ1つも無い時は、全部の弾を読む）。
    """
    colors, done = dict(old.get("colors", {})), set(old.get("series_done", []))
    first = art is not None and not art
    if first:
        done = set()
    unknown = {c[1] for s in sets for c in s["cards"] if c[1] and c[1] not in colors}
    last = old.get("colors_at")
    if not first and (not unknown or (last and datetime.fromisoformat(now) - datetime.fromisoformat(last) < timedelta(days=OFFICIAL_DAYS))):
        return colors, sorted(done), last
    prefixes = {n.split("-")[0] for n in unknown}
    try:
        page = fetch(OFFICIAL.format("550101"))
        colors.update(parse_colors(page))
        if art is not None:
            add_art(art, page)
        done.add("550101")
        for code, label in parse_series(page):
            codes = {c.replace("-", "") for c in re.findall(r"[A-Z]+-?\d+", label)}
            if code == "550101" or (code in done and not codes & prefixes and not re.search("プロモ|限定", label)):
                continue
            text = fetch(OFFICIAL.format(code))
            found = parse_colors(text)
            if art is not None:
                add_art(art, text)
            colors.update(found)
            if found:
                done.add(code)
    except (OSError, Refused) as error:   # 色が無くても価格は使える。次の機会に続きを読む
        print(f"公式のカードリストを途中までにしました（{type(error).__name__}）", file=sys.stderr)
        return colors, sorted(done), last
    return colors, sorted(done), now


# ---------- 暗号化 ----------

def openssl(data, key, *mode):
    done = subprocess.run(["openssl", "enc", "-aes-256-cbc", "-md", "sha256", "-pbkdf2", "-iter", str(PBKDF2_ROUNDS),
                           "-pass", "env:PRICE_KEY", *mode], input=data, capture_output=True,
                          env={**os.environ, "PRICE_KEY": key})
    if done.returncode:
        raise ValueError("鍵が違うか、中身が壊れています")
    return done.stdout


def mark(data, key):
    return hmac.new(hashlib.sha256(b"mac:" + key.encode()).digest(), data, hashlib.sha256).digest()


def lock(value, key):
    """gzip した JSON を暗号化し、改ざんを見つけるための印（32バイト）を後ろに付ける。"""
    body = openssl(gzip.compress(json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode(), mtime=0), key)
    return body + mark(body, key)


def unlock(data, key):
    body, tag = data[:-32], data[-32:]
    if not hmac.compare_digest(mark(body, key), tag):
        raise ValueError("鍵が違うか、中身が壊れています")
    return json.loads(gzip.decompress(openssl(body, key, "-d")))


# ---------- 実行 ----------

def read_key():
    key = os.environ.get("PRICE_KEY", "").strip()
    path = Path.home() / "Library/Application Support/onepiece-card-watch/price_key.txt"
    if not key and path.exists():
        key = path.read_text().strip()
    if not re.fullmatch(r"[0-9a-f]{64}", key):
        sys.exit("価格の鍵（PRICE_KEY）がありません。scripts/setup_prices.sh で作ってください。")
    return key


def replace(path, data):
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_bytes(data)
    os.replace(temporary, path)


def normal(no):
    return unicodedata.normalize("NFKC", no).upper()


def main():
    parser = argparse.ArgumentParser(description="ワンピースカードの相場を集める")
    parser.add_argument("--out", type=Path)
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--probe", action="store_true")
    options = parser.parse_args()
    fetch = Fetcher()
    if options.probe:
        try:
            page = fetch(SHOP.format("sell", "op01"))
        except (Refused, OSError) as error:
            sys.exit(f"読めませんでした（{error}）")
        print(f"読めました：カード{len(parse_shop(page))}件・弾{len(parse_sets(page))}")
        return 0
    if not options.out:
        parser.error("--out が要ります")
    key, now = read_key(), datetime.now(JST).isoformat(timespec="minutes")
    target = options.out / "prices.bin"
    old = unlock(target.read_bytes(), key) if target.exists() else {}
    if not options.force and old and datetime.fromisoformat(now) - datetime.fromisoformat(old["at"]) < timedelta(hours=DUE_HOURS):
        print("前回から20時間たっていないので、今回は読みません")
        return 0
    stop = options.out / "refused.txt"
    if stop.exists() and datetime.fromisoformat(now) - datetime.fromisoformat(stop.read_text().strip()) < timedelta(hours=24):
        print("遊々亭に断られてから1日たっていないので、読みません")
        return 0
    options.out.mkdir(parents=True, exist_ok=True)
    try:
        sets, fails = read_shop(fetch, old, now)
    except Refused as error:
        stop.write_text(now)
        sys.exit(f"遊々亭に断られたので止めました（{error}）。前回の価格を残します。")
    except (OSError, ValueError) as error:
        sys.exit(f"保存しませんでした（{type(error).__name__}: {error if isinstance(error, ValueError) else ''}）")
    for s in sets:
        for card in s["cards"]:
            card[1] = normal(card[1])
    count = sum(len(s["cards"]) for s in sets)
    if count < sum(len(s["cards"]) for s in old.get("sets", [])) * 0.7:
        sys.exit("カードの数が前回より大きく減ったので保存しませんでした")
    colors, done, colors_at = read_colors(fetch, old, sets, now)
    value = {"v": 1, "at": now, "sets": sets, "colors": colors, "series_done": done, "colors_at": colors_at,
             "since": old.get("since") or old.get("at") or now,
             "past": track(old.get("past", {}), values(old.get("sets", [])), values(sets), now[:10]),
             "pics": old.get("pics", {})}   # 写真を見比べた結果（pictures.py）
    replace(target, lock(value, key))
    replace(options.out / "meta.json", json.dumps({"at": now, "pics": len(value["pics"])}).encode())
    buys = sum(c[6] is not None for s in sets for c in s["cards"])
    plain = sum(bool(c[1]) and c[1] not in colors for s in sets for c in s["cards"])
    changed = sum(rows[-1][0] == now[:10] for rows in value["past"].values())
    print(f"{now} 弾{len(sets)} カード{count} 買取あり{buys} 今日変わった{changed} 色が不明{plain} 読めない弾{' '.join(fails) or 'なし'} {target.stat().st_size // 1024}KB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
