#!/usr/bin/env python3
"""お店の商品写真と公式カードリストの絵を見比べて、どの絵柄のカードかを決める（Macで動かす）。

  python3 pictures.py --out DIR [--limit 300]

- 言葉（パラレル、スーパーパラレルなど）からの推測は外れることがあるので、写真で決める。
- 絵柄が2種類以上ある番号を、3種類以上のもの・値段の高いものから順に見る。1度見たものは、公式の絵柄が増えるまで見直さない。
- 写真は見比べるためだけに読み、保存も公開もしない。残すのは「この商品は公式の p1 と同じ絵」という結果だけ。
- サイトごとに1秒以上あける。断られたら（401・403・429・503）そのサイトはその回は読まない。回避はしない。
- Pillow と numpy が無いMacでは何もしない（画面は言葉からの推測に戻る）。
"""
import argparse
import io
import json
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

import shops
from prices import REFUSED, USER_AGENT, Fetcher, Refused, lock, read_key, replace, unlock

CLOUD = "https://raw.githubusercontent.com/kk1059greenapple-ops/onepiece-card-watch/prices-cloud/prices.bin"
OFFICIAL = "https://www.onepiece-cardgame.com/images/cardlist/card/{}.png"
YUYUTEI = "https://card.yuyu-tei.jp/opc/100_140/{}.jpg"
SURE, NEAR, TWIN = 0.55, 0.05, 0.93     # 同じ絵とみる点・差が小さくて決められない幅・公式どうしが同じ絵とみる点
WAIT = 1.1


def decide(scores, twins):
    """一番似ている絵と、それと見分けられない絵の位置。どれにも似ていなければ空。"""
    best = max(range(len(scores)), key=scores.__getitem__)
    if scores[best] < SURE:
        return []
    return [i for i, s in enumerate(scores) if i == best or scores[best] - s < NEAR or twins[best][i] > TWIN]


def jobs(mac, cloud, known):
    """見比べる番号 -> [(番号, [絵柄の記号], [(目印, 店, 商品番号, 弾)])]。高い順。"""
    art, found = cloud.get("art", {}), {}
    rows = [("yuyutei", f"{s['id']}/{c[0]}", c[1], s["id"], c[4], c[6]) for s in mac.get("sets", []) for c in s["cards"]]
    rows += [("fullahead", c[0], c[1], c[9], c[6], c[5]) for c in cloud.get("shops", {}).get("fullahead", {}).get("cards", [])]
    for shop, item, no, code, *money in rows:
        if len(art.get(no, [])) < 2:
            continue
        top, todo = found.get(no, (0, []))
        mark = f"{shop}|{item}"
        if known.get(mark) != len(art[no]):
            todo.append((mark, shop, item, code))
        found[no] = (max(top, *(m or 0 for m in money)), todo)
    order = sorted((no for no in found if found[no][1]), key=lambda no: (len(art[no]) < 3, -found[no][0]))
    return [(no, [row[0] for row in art[no]], found[no][1]) for no in order]


def shop_pictures(page):
    """フルアヘッドの販売ページ -> {商品番号: 写真の場所}"""
    found = {}
    for box in re.split(r'(?=<a href="/shopdetail/\d+/[^"]*">\s*<span class="itemImg")', page)[1:]:
        item, image = re.match(r'<a href="/shopdetail/(\d+)/', box), re.search(r'<img[^>]+src="([^"]+)"', box)
        if item and image:
            found[item.group(1).lstrip("0")] = image.group(1)
    return found


class Pictures:
    """写真を読み、形を比べられる数の並びに直す。サイトごとに間をあけ、断られたサイトはもう読まない。"""
    def __init__(self, limit):
        self.left, self.last, self.stopped = limit, {}, set()

    def __call__(self, url):
        import numpy
        from PIL import Image
        host = url.split("/")[2]
        if host in self.stopped or self.left <= 0:
            return None
        time.sleep(max(0, self.last.get(host, 0) + WAIT - time.monotonic()))
        self.left -= 1
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": USER_AGENT}), timeout=30) as response:
                small = Image.open(io.BytesIO(response.read())).convert("RGB").resize((72, 100), Image.BOX)
        except urllib.error.HTTPError as error:
            if error.code in REFUSED:
                self.stopped.add(host)
                print(f"{host}: 断られたので、今回は読みません（{error.code}）", file=sys.stderr)
            return None
        except (OSError, ValueError):
            return None
        finally:
            self.last[host] = time.monotonic()
        return shape(numpy.asarray(small.crop((3, 4, 69, 96)).resize((44, 62), Image.BOX), dtype=float))


def shape(pixels):
    """明るさと色かぶりを除いた形。2つの内積が、似ている点（1が同じ）になる。"""
    flat = pixels - pixels.mean((0, 1))
    return (flat / (flat.std((0, 1)) + 1e-6)).ravel() / pixels.size ** 0.5


def compare(work, picture, listing):
    """-> ({目印: [同じ絵の記号]}, 写真が無かった目印)。断られた時や上限に達した時の分は、どちらにも入れず次の回に見る。"""
    found, none = {}, set()
    usable = lambda url: getattr(picture, "left", 1) > 0 and url.split("/")[2] not in getattr(picture, "stopped", ())
    for no, marks, todo in work:
        official = [picture(OFFICIAL.format(no + (f"_{m}" if m else ""))) for m in marks]
        if any(x is None for x in official):
            if not usable(OFFICIAL):
                break
            none |= {mark for mark, *_ in todo}
            continue
        twins = [[float(a @ b) for b in official] for a in official]
        for mark, shop, item, code in todo:
            url = YUYUTEI.format(item) if shop == "yuyutei" else listing(code).get(item)
            seen = picture(url) if url else None
            if seen is not None:
                found[mark] = [marks[i] for i in decide([float(seen @ x) for x in official], twins)]
            elif usable(url or YUYUTEI):
                none.add(mark)
    return found, none


def main():
    parser = argparse.ArgumentParser(description="商品写真と公式の絵を見比べる")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--limit", type=int, default=300)
    options = parser.parse_args()
    try:
        import numpy  # noqa: F401
        from PIL import Image  # noqa: F401
    except ImportError:
        print("Pillow と numpy が無いので、写真は見比べません")
        return 0
    key, target, memo = read_key(), options.out / "prices.bin", options.out / "pictures.json"
    if not target.exists():
        return 0
    mac, known = unlock(target.read_bytes(), key), json.loads(memo.read_text()) if memo.exists() else {}
    try:
        with urllib.request.urlopen(CLOUD, timeout=40) as response:
            cloud = unlock(response.read(), key)
    except (OSError, ValueError) as error:
        print(f"クラウドの一覧を読めないので、写真は見比べません（{type(error).__name__}）", file=sys.stderr)
        return 0
    fetch, pages = Fetcher(), {}

    def listing(code):
        if code not in pages:
            pages[code], number = {}, 1
            try:
                while True:
                    text = fetch(shops.FULLAHEAD.format(f"opc-{code}", number))
                    part = shop_pictures(text)
                    pages[code].update(part)
                    if not part or number * shops.PAGE_SIZE >= shops.parse_fullahead(text, f"opc-{code}")[1]:
                        break
                    number += 1
            except (OSError, Refused):
                pass
        return pages[code]

    work = jobs(mac, cloud, known)
    found, none = compare(work, Pictures(options.limit), listing)
    if found or none:
        size = {mark: len(marks) for _, marks, todo in work for mark, *_ in todo}
        if found:
            mac["pics"] = {**mac.get("pics", {}), **found}
            replace(target, lock(mac, key))
            replace(options.out / "meta.json", json.dumps({"at": mac["at"], "pics": len(mac["pics"])}).encode())
        replace(memo, json.dumps({**known, **{mark: size[mark] for mark in [*found, *none]}}).encode())   # 無かったものも、絵柄が増えるまで見ない
    print(f"写真：見比べた{len(found)} 写真なし{len(none)} 残り{sum(len(todo) for *_, todo in work) - len(found) - len(none)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
