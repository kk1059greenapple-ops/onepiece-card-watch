import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import prices

KEY = "ab" * 32
NOW, LATER = "2027-01-02T07:00+09:00", "2027-01-10T07:00+09:00"


def card(cid, no, rarity, name, price, stock=None):
    return f'''<div
class="card-product position-relative mt-4 "><img
src="https://x/{cid}.jpg" alt="{no} {rarity} {name}" class="card img-fluid"/>
<span
class="d-block border border-dark p-1 w-100 text-center my-2">{no}</span><h4 class="text-primary fw-bold">{name}</h4>
<strong
class="d-block text-end ">
{price} 円
</strong>{f'<label>在庫 :{chr(10)}{stock}{chr(10)}</label>' if stock else ''}
<input
type="hidden" value="{cid}" class="cart_cid">'''


SETS = ('<input type="checkbox" name="vers[]" value="op01" id="a"><label for="a">[OP01]ROMANCE DAWN</label>'
        '<input type="checkbox" name="vers[]" value="op02" id="b"><label for="b">[OP02]頂上決戦</label>') * 2
SELL = SETS + card(1, "OP01-001", "P-L", "ゾロ(パラレル)", "2,480", "◯") + card(2, "-", "-", "ドン!!カード(赤)", "100", "2 点")
BUY = SETS + card(1, "OP01-001", "P-L", "ゾロ(パラレル)", "700")
OFFICIAL = '''<select name="series"><option value="">all</option><option value="550101">A【OP-01】</option>
<option value="550102">B【OP-02】</option></select><dl class="modalCol" id="OP01-001"><div class="infoCol">
<span>OP01-001</span></div><div class="color"><h3>色</h3>赤/緑</div>'''


class Prices(unittest.TestCase):
    def fetch(self, **fail):
        self.urls = []

        def get(url):
            self.urls.append(url)
            for part, error in fail.items():
                if part in url:
                    raise error
            return OFFICIAL if "cardlist" in url else BUY if "/buy/" in url else SELL
        return get

    def test_pairs_sell_and_buy(self):
        cards = prices.merge(prices.parse_shop(SELL), prices.parse_shop(BUY))
        self.assertEqual(cards, [["1", "OP01-001", "P-L", "ゾロ(パラレル)", 2480, "◯", 700],
                                 ["2", "", "", "ドン!!カード(赤)", 100, "2", None]])
        self.assertEqual(prices.parse_sets(SELL), [("op01", "[OP01]ROMANCE DAWN"), ("op02", "[OP02]頂上決戦")])

    def test_failed_set_keeps_old_price(self):
        old = {"sets": prices.read_shop(self.fetch(), {}, NOW)[0]}
        sets, fails = prices.read_shop(self.fetch(op02=OSError()), old, LATER)
        self.assertEqual([s["at"] for s in sets], [LATER, NOW])
        self.assertEqual(len(fails), 1)

    def test_empty_page_is_not_trusted(self):
        old = {"sets": prices.read_shop(self.fetch(), {}, NOW)[0]}
        sets, fails = prices.read_shop(lambda url: SETS, old, LATER)
        self.assertEqual((len(fails), sets[0]["cards"]), (2, old["sets"][0]["cards"]))

    def test_refusal_stops_at_once(self):
        with self.assertRaises(prices.Refused):
            prices.read_shop(self.fetch(op02=prices.Refused("HTTP 403")), {}, NOW)
        self.assertEqual(len(self.urls), 3)   # 断られた後は読まない

    def test_colors_only_when_needed(self):
        sets = [{"cards": [["1", "OP01-001", "", "x", 1, "", None], ["2", "P-999", "", "y", 1, "", None]]}]
        colors, done, at = prices.read_colors(self.fetch(), {}, sets, NOW)
        self.assertEqual((colors, done, at), ({"OP01-001": "赤/緑"}, ["550101", "550102"], NOW))
        old = {"colors": colors, "series_done": done, "colors_at": at}
        prices.read_colors(self.fetch(), old, sets, "2027-01-03T07:00+09:00")
        self.assertEqual(self.urls, [])
        prices.read_colors(self.fetch(), {"colors": {"OP01-001": "赤", "P-999": "青"}}, sets, LATER)
        self.assertEqual(self.urls, [])

    def test_track_records_only_changes(self):
        past = prices.track({}, {}, {"a": (100, 300), "b": (None, 50)}, "2027-01-01")
        self.assertEqual(past, {})
        past = prices.track(past, {"a": (100, 300), "b": (None, 50)}, {"a": (150, 300), "b": (None, 50)}, "2027-01-02")
        self.assertEqual(past, {"a": [["2027-01-02", 100, 300]]})
        past = prices.track(past, {"a": (150, 300)}, {}, "2027-01-05")            # 表から消えた
        past = prices.track(past, {}, {"a": (200, 300), "c": (1, 1)}, "2027-01-07")  # また載った
        self.assertEqual(past, {"a": [["2027-01-02", 100, 300], ["2027-01-05", 150, 300], ["2027-01-07", None, None]]})
        past = prices.track(past, {"a": (200, 300)}, {"a": (200, 300)}, "2027-07-08")  # 半年より前は消す
        self.assertEqual(past["a"][0][0], "2027-01-05")
        self.assertEqual(prices.track(past, {}, {}, "2027-08-01"), {})

    def test_art_list(self):
        def box(name, rarity, place):
            return (f'<dl class="modalCol" id="{name}"><div class="infoCol"><span>{name[:8]}</span> | <span>{rarity}</span> | <span>L</span></div>'
                    f'<div class="getInfo"><h3>入手情報</h3>{place}<a>カードリスト</a><a>商品情報</a></div></dl>')
        art = {}
        prices.add_art(art, box("OP01-001_p4", "SPカード", "新時代【OP-05】") + box("OP01-001", "L", "ROMANCE【OP-01】"))
        prices.add_art(art, box("OP01-001_r2", "L", "再録【PRB-01】") + box("OP01-001_p10", "L", "ジャンプ付録") + box("OP01-001_p2", "L", "ROMANCE【OP-01】") + box("OP01-001", "L", "ROMANCE【OP-01】"))
        self.assertEqual(art, {"OP01-001": [["", 0, "op01"], ["p2", 0, "op01"], ["p10", 0, "ジャンプ付録"], ["r2", 0, "prb01"], ["p4", 1, "op05"]]})

    def test_art_is_collected_once(self):
        sets = [{"cards": [["1", "OP01-001", "", "x", 1, "", None]]}]
        old = {"colors": {"OP01-001": "赤/緑"}, "series_done": ["550101", "550102"], "colors_at": NOW}
        prices.read_colors(self.fetch(), old, sets, NOW, {})
        self.assertEqual(len(self.urls), 2)     # まだ絵柄が無いので全部読む
        prices.read_colors(self.fetch(), old, sets, NOW, {"OP01-001": [["", 0, "op01"]]})
        self.assertEqual(self.urls, [])

    def test_lock_and_unlock(self):
        data = prices.lock({"名前": [1, None]}, KEY)
        self.assertNotIn("名前".encode(), data)
        self.assertEqual(prices.unlock(data, KEY), {"名前": [1, None]})
        for bad, key in ((data, "cd" * 32), (data[:-40] + b"x" + data[-39:], KEY)):
            with self.assertRaises(ValueError):
                prices.unlock(bad, key)

    def test_refused_day_is_left_alone(self):
        with tempfile.TemporaryDirectory() as folder, mock.patch.dict(prices.os.environ, {"PRICE_KEY": KEY}), \
                mock.patch.object(sys, "argv", ["prices.py", "--out", folder]):
            with mock.patch.object(prices, "Fetcher", lambda: self.fetch(op01=prices.Refused("HTTP 403"))):
                self.assertRaises(SystemExit, prices.main)
                self.assertEqual(len(self.urls), 1)
                self.urls.clear()
                prices.main()
                self.assertEqual(self.urls, [])
            (Path(folder) / "refused.txt").unlink()
            with mock.patch.object(prices, "Fetcher", lambda: self.fetch()):
                prices.main()
                value = prices.unlock((Path(folder) / "prices.bin").read_bytes(), KEY)
                self.assertEqual(([s["id"] for s in value["sets"]], value["colors"]), (["op01", "op02"], {"OP01-001": "赤/緑"}))
                self.urls.clear()
                prices.main()   # 20時間たつまでは読まない
                self.assertEqual(self.urls, [])

    def test_http_refusal_codes(self):
        error = prices.urllib.error.HTTPError("u", 403, "", {}, None)
        with mock.patch.object(prices.urllib.request, "urlopen", side_effect=error):
            with self.assertRaises(prices.Refused):
                prices.Fetcher(0)("https://x")


if __name__ == "__main__":
    unittest.main()
