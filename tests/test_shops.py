import sys
import unittest
import unittest.mock
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import prices
import shops

NOW, NEXT = "2027-01-01T06:41+09:00", "2027-01-02T06:41+09:00"


def row(name, price, day):
    return f'<tr class="row-2">\n<td class="column-1">{name}</td><td class="column-2">¥{price} </td><td class="column-3">{day}</td>\n</tr>'


def product(pid, name, price, tail):
    return f'''<div><a href="/shopdetail/{pid:012}/opc-op01/page1/recommend/">
        <span class="itemImg"><img src="x" alt="{name}"></span><span class="itemName">{name}</span></a>
      <span class="itemPrice"> <strong>{price}円</strong>&nbsp;(税込) {tail}</div>'''


MENU = "".join(f'<li><a href="/view/category/opc-st{n:02}">【ST-{n:02}】デッキ{n}</a></li>' for n in range(1, 30)) + \
    '<li><a href="/view/category/opc-op01">【OP-01】ROMANCE DAWN</a></li><li><a href="/view/category/opc-cost01">コスト1</a></li>'


def shelf(*products, total=None):
    return f"{MENU}並び順を変更 全<b>[{len(products) if total is None else total}]</b>商品" + "".join(products)


LEFT = '<span class="M_category-smallstock">残りあと5個</span></span>'
SOLD = '</span><span class="soldout">sold out</span>'


class Shops(unittest.TestCase):
    def test_otachu(self):
        page = "<h3>新弾</h3>" + row("ロキ<br>OP17-119-SECP<br><span style='x'>（EGAWA）</span>", "1,400", "12/28") + row("ルフィ<br>P-001-P", "50", "1/1") + \
            "<h3><span>ドンカード</span></h3>" + row("金枠/ナミ&amp;ロビン", "900", "1/1") + row("値段なし<br>OP01-001-L", "", "1/1")
        self.assertEqual(shops.parse_otachu(page, datetime(2027, 1, 1)), [
            ["o0", "OP17-119", "SECP", "ロキ", "EGAWA", 1400, None, "", "2026-12-28", "op17"],
            ["o1", "P-001", "P", "ルフィ", "", 50, None, "", "2027-01-01", "p"],
            ["o2", "", "", "金枠/ナミ&ロビン", "", 900, None, "", "2027-01-01", "ドンカード"]])

    def test_same_row_twice_is_one_card(self):
        same = row("ロー<br>ST24-004-SP<br>（Mii）", "500", "12/8")
        cards = shops.parse_otachu(same + "<h3>SP</h3>" + same + row("ロー<br>ST24-004-SP<br>（Mii）", "900", "12/8"), datetime(2027, 1, 1))
        self.assertEqual([c[5] for c in cards], [500, 900])
        self.assertEqual(shops.values("otachu", cards), {})   # どちらか分からないので値動きは追わない

    def test_history_is_kept_per_shop(self):
        price = [100]
        fake = {"otachu": lambda fetch, had, now: ([["o0", "OP01-001", "L", "ゾロ", "", price[0], None, "", "", "op01"]], {}, [])}
        with unittest.mock.patch.object(shops, "SHOPS", fake):
            value = shops.update(None, {}, NOW)[0]
            price[0] = 300
            value = shops.update(None, value, NEXT)[0]["shops"]["otachu"]
        self.assertEqual((value["since"], value["past"]), (NOW, {"OP01-001|L|ゾロ|": [["2027-01-02", 100, None]]}))

    def test_fullahead(self):
        page = shelf(product(7, "【スーパーパラレル】OP17-022 シャンクス SR【コミック背景】", "138,000", SOLD),
                     product(8, "OP01-001 ロロノア・ゾロ L", "50", LEFT), product(9, "ドン!!カード(黒背景)", "80", "</span>"))
        cards, total = shops.parse_fullahead(page, "opc-op17")
        self.assertEqual(total, 3)
        self.assertEqual(shops.link_ids(page, cards), [
            ["7", "OP17-022", "SR", "シャンクス", "スーパーパラレル・コミック背景", None, 138000, "×", "", "op17"],
            ["8", "OP01-001", "L", "ロロノア・ゾロ", "", None, 50, "5", "", "op17"],
            ["9", "", "", "ドン!!カード(黒背景)", "", None, 80, "◯", "", "op17"]])
        self.assertEqual(len(shops.parse_menu(page)), 30)   # 弾だけ。コスト別などは読まない

    def test_reads_every_page_and_keeps_old_on_failure(self):
        many = [product(n, f"OP01-{n:03} ゾロ C", "30", LEFT) for n in range(1, 51)]
        pages = {"opc-op01/page1": shelf(*many[:48], total=50), "opc-op01/page2": shelf(*many[48:], total=50)}
        urls = []

        def fetch(url):
            urls.append(url)
            if "opc-st01" in url:
                raise OSError()
            return next((p for k, p in pages.items() if k in url), shelf(total=0))
        old = {"cards": [["900", "ST01-001", "L", "ルフィ", "", None, 99, "1", "", "st01"]]}
        cards, names, fails = shops.read_fullahead(fetch, old, NOW)
        self.assertEqual((len(cards), len(fails), names["op01"], len(urls)), (51, 1, "[OP01]ROMANCE DAWN", 31))

    def test_one_shop_failing_does_not_stop_the_other(self):
        calls = []

        def refuse(fetch, had, now):
            calls.append("refuse")
            raise prices.Refused("HTTP 403")
        good = lambda fetch, had, now: ([["1", "OP01-001", "L", "ゾロ", "", None, 50, "1", "", "op01"]], {"op01": "x"}, [])
        with unittest.mock.patch.object(shops, "SHOPS", {"a": refuse, "b": good}):
            value, changed, bad = shops.update(None, {}, NOW)
            self.assertEqual((list(value["shops"]), value["stops"], changed, bad), (["b"], {"a": NOW}, True, True))
            value, changed, bad = shops.update(None, value, "2027-01-01T20:00+09:00", force=False)
            self.assertEqual((len(calls), changed, bad), (1, False, False))   # 断られて1日は読まない
            self.assertEqual(shops.update(None, value, NEXT)[0]["stops"], {"a": NEXT})

    def test_otachu_twice_and_fullahead_once_a_day(self):
        read = []
        fake = {name: (lambda fetch, had, now, name=name: (read.append((name, now[8:13])), ([], {}, []))[1]) for name in shops.SHOPS}
        with unittest.mock.patch.object(shops, "SHOPS", fake):
            value = {}
            for day in (1, 2):
                for hour in (6, 9, 12, 15, 18, 21):
                    value = shops.update(None, value, f"2027-01-0{day}T{hour:02}:41+09:00")[0]
        self.assertEqual(read, [("otachu", "01T06"), ("fullahead", "01T06"), ("otachu", "01T18"),
                                ("otachu", "02T06"), ("fullahead", "02T06"), ("otachu", "02T18")])

    def test_short_list_is_not_saved(self):
        with self.assertRaises(ValueError):
            shops.read_otachu(lambda url: row("ロキ<br>OP17-119-SEC", "100", "1/1"), {}, NOW)


if __name__ == "__main__":
    unittest.main()
