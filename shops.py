#!/usr/bin/env python3
"""GitHub Actions から読める2店の価格を読み（おたちゅう。は1日2回、フルアヘッドは1日1回）、暗号化して保存する（.github/workflows/prices.yml）。

  おたちゅう。秋葉原5号店 … 買取（1ページ） / フルアヘッド … 売値と在庫（弾ごとに48件ずつ）

  python3 shops.py --out DIR            店ごとに、前回から DUE の時間がたっていれば読む（DIR/prices.bin を更新）
  python3 shops.py --out DIR --force    時間に関係なく読む（断られて1日たっていない店は読まない）

2店とも無断転載は不可と考え、暗号化したものだけを置く。ログに価格を出さない。断られたら回避しない。
"""
import argparse
import html
import json
import re
import sys
from datetime import datetime, timedelta
from pathlib import Path

from prices import DUE_HOURS, JST, MAX_FAILS, Fetcher, Refused, clean, lock, normal, read_colors, read_key, replace, track, unlock

OTACHU = "https://otachu-akiba.com/1gocard/buying_price/onepiececard/"
FULLAHEAD = "https://fullahead-onepiece-cardgame.com/shopbrand/{}/page{}/recommend/"
NUMBER = r"(?:(?:OP|ST|EB|PRB)\d{2}-\d{3}|P-\d{3})"
RARITY = r"(?:SEC|SR|UC|TR|R|C|L|P)"
OTHER_SETS = {"opc-pr", "opc-pretc", "opc-gss", "opc-pb", "opc-dn"}   # プロモ・限定・プレミアムバンダイ・ドン!!
PAGE_SIZE = 48


def parse_otachu(page, today):
    """買取表 -> [[id, 番号, 種類の記号, 名前, 補足, 買取, 売値, 在庫, 更新日, 弾]]"""
    cards, section, seen = [], "", set()
    for part in re.finditer(r"<h[234][^>]*>(.*?)</h[234]>|<td class=\"column-1\">(.*?)</td>\s*"
                            r"<td class=\"column-2\">(.*?)</td>\s*<td class=\"column-3\">(.*?)</td>", page, re.S):
        if part.group(1) is not None:
            section = clean(part.group(1))
            continue
        words = [clean(x) for x in re.split(r"<br\s*/?>", part.group(2))]
        price = re.sub(r"\D", "", clean(part.group(3)))
        if not price or not words[0]:
            continue
        found = re.match(rf"({NUMBER})[-‐ー]?(.*)", normal(words[1])) if len(words) > 1 else None
        no, code = (found.group(1), found.group(2).strip()) if found else ("", "")
        rest = words[2:] if found else words[1:]
        day = re.fullmatch(r"(\d{1,2})/(\d{1,2})", clean(part.group(4)))
        date = ""
        if day:
            month, number = int(day.group(1)), int(day.group(2))
            date = f"{today.year - ((month, number) > (today.month, today.day))}-{month:02}-{number:02}"
        card = [no, code, words[0], " ".join(rest).strip("（）() "), int(price), None, "", date,
                no.split("-")[0].lower() if no else section]
        if tuple(card[:5]) not in seen:   # 同じカードが別の見出しにもう一度載っていることがある
            seen.add(tuple(card[:5]))
            cards.append([f"o{len(cards)}", *card])
    return cards


def parse_menu(page):
    """フルアヘッドの弾の一覧 -> {記号: 名前}"""
    found = {}
    for code, label in re.findall(r'<a href="/view/category/(opc-[a-z]+\d*)">(.*?)</a>', page, re.S):
        if re.fullmatch(r"opc-(?:op|eb|prb|st)\d+", code) or code in OTHER_SETS:
            found.setdefault(code, re.sub(r"^【([A-Z]+)-(\d+)】", r"[\1\2]", clean(label)))
    return found


def parse_fullahead(page, code):
    """販売ページ -> ([カード], 全部の件数)"""
    cards = []
    for box in page.split('class="itemImg"')[1:]:
        item = re.search(r'class="itemName">(.*?)</span>', box, re.S)
        price = re.search(r'class="itemPrice">\s*<strong>([\d,]+)円', box)
        link = re.search(r"/shopdetail/(\d+)/", box) or re.search(r"M_brand_amount_(\d+)", box)
        if not (item and price):
            continue
        name = clean(item.group(1))
        number = re.search(NUMBER, name)
        no = number.group(0) if number else ""
        notes = re.findall(r"【([^】]*)】|\(([^)]*)\)", name) if no else []
        rarity = ""
        if no:
            name = re.sub(r"【[^】]*】|\([^)]*\)", " ", name.replace(no, " ", 1)).strip()
            tail = re.fullmatch(rf"(.*\S)\s+({RARITY})", re.sub(r"\s+", " ", name))
            if tail:
                name, rarity = tail.group(1), tail.group(2)
        left = re.search(r"残りあと(\d+)個", box)
        stock = "×" if 'class="soldout"' in box else left.group(1) if left else "◯"
        cards.append([link.group(1).lstrip("0") if link else "", no, rarity, re.sub(r"\s+", " ", name),
                      "・".join(a or b for a, b in notes), None, int(price.group(1).replace(",", "")), stock, "", code[4:]])
    total = re.search(r"全\s*(?:<[^>]+>|\s|\[)*(\d+)", page[page.find("並び順"):] if "並び順" in page else page)
    return cards, int(total.group(1)) if total else 0


def link_ids(page, cards):
    """商品の番号は画像より前のリンクにあるので、並び順で合わせる。"""
    ids = [x.lstrip("0") for x in re.findall(r'<a href="/shopdetail/(\d+)/[^"]*">\s*<span class="itemImg"', page)]
    if len(ids) != len(cards):
        raise ValueError("商品の番号と数が合いません")
    for card, found in zip(cards, ids):
        card[0] = found
    return cards


def read_otachu(fetch, old, now):
    cards = parse_otachu(fetch(OTACHU), datetime.fromisoformat(now))
    if len(cards) < max(300, len(old.get("cards", [])) * 0.5):
        raise ValueError(f"買取表の件数が少なすぎます（{len(cards)}件）")
    return cards, {}, []


def read_fullahead(fetch, old, now):
    before = {}
    for card in old.get("cards", []):
        before.setdefault(card[9], []).append(card)
    page = fetch(FULLAHEAD.format("opc-op01", 1))
    menu = parse_menu(page)
    if len(menu) < 30:
        raise ValueError("弾の一覧を読み取れませんでした")
    found, fails = {}, []
    for code in menu:
        try:
            part, number = [], 1
            while True:
                text = page if (code, number) == ("opc-op01", 1) else fetch(FULLAHEAD.format(code, number))
                cards, total = parse_fullahead(text, code)
                part += link_ids(text, cards)
                if number * PAGE_SIZE >= total or not cards:
                    break
                number += 1
            if len(part) < total or (not part and before.get(code[4:])):
                raise ValueError("件数が足りません")
        except (OSError, ValueError) as error:
            fails.append(f"{code}:{type(error).__name__}")
            part = before.get(code[4:], [])
            if len(fails) > MAX_FAILS:
                raise ValueError(f"読めない弾が多いので保存しません（{' '.join(fails)}）") from None
        for card in part:
            found.setdefault(card[0], card)
    return list(found.values()), {code[4:]: name for code, name in menu.items()}, fails


DUE = {"otachu": 10}          # 1ページだけなので朝と夕方に読む。ほかの店は DUE_HOURS（1日1回）
SHOPS = {"otachu": read_otachu, "fullahead": read_fullahead}


def values(shop, cards):
    """値動きを追うための目印 -> (買取, 売値)。同じ目印のカードが2枚あって見分けられないものは追わない。"""
    found, twice = {}, set()
    for c in cards:
        key = "|".join(c[1:5]) if shop == "otachu" else c[0]
        twice |= {key} & found.keys()
        found[key] = (c[5], c[6])
    return {key: value for key, value in found.items() if key not in twice}


def since(then, now):
    return datetime.fromisoformat(now) - datetime.fromisoformat(then) if then else timedelta(days=999)


def update(fetch, old, now, force=False):
    """店ごとに読む。片方が読めなくても、もう片方は新しくし、読めなかった店は前回の価格を残す。"""
    shops, stops, names, changed, bad = dict(old.get("shops", {})), dict(old.get("stops", {})), dict(old.get("names", {})), False, False
    for shop, read in SHOPS.items():
        had = shops.get(shop, {})
        if since(stops.get(shop), now) < timedelta(hours=24) or (not force and since(had.get("at"), now) < timedelta(hours=DUE.get(shop, DUE_HOURS))):
            print(f"{shop}: 今回は読みません")
            continue
        try:
            cards, menu, fails = read(fetch, had, now)
        except Refused as error:
            stops[shop], changed, bad = now, True, True
            print(f"{shop}: 断られたので、1日は読みません（{error}）", file=sys.stderr)
            continue
        except (OSError, ValueError) as error:
            bad = True
            print(f"{shop}: 読めませんでした（{type(error).__name__}: {error if isinstance(error, ValueError) else ''}）", file=sys.stderr)
            continue
        past = track(had.get("past", {}), values(shop, had.get("cards", [])), values(shop, cards), now[:10])
        shops[shop], changed = {"at": now, "since": had.get("since") or had.get("at") or now, "cards": cards, "past": past}, True
        names.update(menu)
        stops.pop(shop, None)
        print(f"{shop}: カード{len(cards)} 番号あり{sum(bool(c[1]) for c in cards)} 今日変わった{sum(rows[-1][0] == now[:10] for rows in past.values())} 読めない弾{' '.join(fails) or 'なし'}")
    return {**old, "v": 2, "shops": shops, "stops": stops, "names": names}, changed, bad


def main():
    parser = argparse.ArgumentParser(description="クラウドから2店の価格を読む")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--force", action="store_true")
    options = parser.parse_args()
    key, now, fetch = read_key(), datetime.now(JST).isoformat(timespec="minutes"), Fetcher()
    target = options.out / "prices.bin"
    old = unlock(target.read_bytes(), key) if target.exists() else {}
    value, changed, bad = update(fetch, old, now, options.force)
    if changed:
        sets = [{"cards": shop["cards"]} for shop in value["shops"].values()]
        art = dict(old.get("art", {}))
        value["colors"], value["series_done"], value["colors_at"] = read_colors(fetch, old, sets, now, art)
        value["at"], value["art"] = now, art
        options.out.mkdir(parents=True, exist_ok=True)
        replace(target, lock(value, key))
        replace(options.out / "meta.json", json.dumps({"at": now}).encode())
        print(f"保存しました（{target.stat().st_size // 1024}KB・色{len(value['colors'])}件）")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
