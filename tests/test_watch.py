import json
import os
import sys
import tempfile
import unittest
from datetime import date, datetime
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import watch

LIST = '''<li class="linkListColBox" data-cat="boosters"><a href="https://www.onepiece-cardgame.com/products/op19.html" class="linkListColItem">
<h4 class="linkListColTitle">ブースターパック 応答せよ、世界【OP-19】</h4><time class="newsDate" datetime="2027-02-27">2027.02.27(土)</time></a></li>
<li class="linkListColBox" data-cat="others"><a href="/products/sleeve045.html" class="linkListColItem"><h4 class="linkListColTitle">スリーブ A&amp;B</h4></a></li>'''
BANNER = '''<aside class="fixedBnrCol js-bnrClose-target"><h3>EAST BLUE【EB-06】抽選販売</h3>
<p>応募受付期間：{}</p><a href="https://p-bandai.jp/item/item-1/" class="button">応募する</a></aside>'''
NEWS = '''<a href="/products/a.html" class="newsListLink" ><time class="newsDate" datetime="2026-12-24 15:04">x</time>
<h3 class="newsTitle">お知らせA</h3></a>'''
RSS = '''<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/">
<item><title>『ONE PIECEカードゲーム』抽選</title><link>https://e/1</link></item>
<item><title>ワンピースの新作ゲーム</title><link>https://e/2</link></item></rdf:RDF>'''
U = "https://www.onepiece-cardgame.com/products/x.html"


def got(products=None, lotteries=(), news=None, rss=None, errors=None):
    return {"products": products, "details": {U: list(lotteries)}, "news": news, "rss": rss,
            "errors": errors or {}}


def lottery(period="2027年1月10日(日) ～ 1月15日(金)"):
    return watch.parse_lotteries(BANNER.format(period), U)[0]


class Parsing(unittest.TestCase):
    def test_products(self):
        items = watch.parse_products(LIST)
        self.assertEqual(items["https://www.onepiece-cardgame.com/products/op19.html"]["release"], "2027-02-27")
        self.assertEqual(items["https://www.onepiece-cardgame.com/products/sleeve045.html"],
                         {"title": "スリーブ A&B", "release": None})

    def test_period(self):
        self.assertEqual(watch.parse_period("2026年12月15日(火) ～ 12月21日(月)"), ("2026-12-15", "2026-12-21"))
        self.assertEqual(watch.parse_period("2026年12月28日(月) ～ 1月5日(火)"), ("2026-12-28", "2027-01-05"))
        self.assertEqual(watch.parse_period("2026年12月28日 11:00 ～ 2027年1月5日 23:59"), ("2026-12-28", "2027-01-05"))
        for bad in ("近日公開", "2026年12月15日～", "2026年13月1日～14月2日", "2026年5月2日～2026年5月1日"):
            self.assertEqual(watch.parse_period(bad), (None, None))

    def test_lottery_news_rss(self):
        self.assertEqual(lottery()["url"], "https://p-bandai.jp/item/item-1/")
        self.assertEqual(watch.parse_lotteries("<p>なし</p>", U), [])
        self.assertEqual(watch.parse_news(NEWS)[0]["url"], "https://www.onepiece-cardgame.com/products/a.html")
        self.assertEqual([i["match"] for i in watch.parse_rss(RSS)], [True, False])


class Updating(unittest.TestCase):
    def setUp(self):
        self.day = date(2027, 1, 1)
        self.state, self.first = watch.update(watch.new_state(), got(
            {U: {"title": "X", "release": None}}, news=watch.parse_news(NEWS), rss=watch.parse_rss(RSS)), self.day)

    def test_first_run_is_one_summary_then_quiet(self):
        self.assertEqual(len(self.first), 1)
        again = watch.update(self.state, got({U: {"title": "X", "release": None}},
                             news=watch.parse_news(NEWS), rss=watch.parse_rss(RSS)), self.day)[1]
        self.assertEqual(again, [])

    def test_new_product_and_release_date(self):
        messages = watch.update(self.state, got({U: {"title": "X", "release": "2027-05-01"},
                                U + "2": {"title": "Y", "release": None}}), self.day)[1]
        self.assertEqual(len(messages), 2)
        self.assertIn("決まりました", messages[0])
        self.assertIn("新商品", messages[1])

    def test_missing_date_does_not_erase(self):
        state = watch.update(self.state, got({U: {"title": "X", "release": "2027-05-01"}}), self.day)[0]
        state, messages = watch.update(state, got({U: {"title": "X", "release": None}}), self.day)
        self.assertEqual((messages, state["products"][U]["release"]), ([], "2027-05-01"))

    def test_lottery_life(self):
        state, heads = self.state, []
        for number in (5, 5, 10, 12, 14, 14, 15, 16):
            # 途中でページが読めなくても、覚えた締切で知らせる
            seen = [lottery()] if number < 14 else []
            state, messages = watch.update(state, got(lotteries=seen), date(2027, 1, number))
            heads.append([m[0] for m in messages])
        self.assertEqual(heads, [["🗓"], [], ["🎯"], [], ["⏰"], [], ["🚨"], []])

    def test_second_round_and_expired_and_unreadable(self):
        state = watch.update(self.state, got(lotteries=[lottery()]), date(2027, 1, 11))[0]
        second = lottery("2027年2月1日(月) ～ 2月5日(金)")
        self.assertEqual(len(watch.update(state, got(lotteries=[second]), date(2027, 1, 20))[1]), 1)
        self.assertEqual(watch.update(self.state, got(lotteries=[lottery()]), date(2027, 1, 16))[1], [])
        state, messages = watch.update(self.state, got(lotteries=[lottery("近日")]), self.day)
        self.assertIn("要確認", messages[0])
        self.assertEqual(watch.update(state, got(lotteries=[lottery("近日")]), self.day)[1], [])

    def test_failure_alert_once_and_recovery(self):
        state, counts = self.state, []
        for errors in ({"R": "x"},) * 4 + ({},):
            state, messages = watch.update(state, got(errors=errors), self.day)
            counts.append(len(messages))
        self.assertEqual(counts, [0, 0, 1, 0, 1])


    def test_record_for_glasses(self):
        self.assertEqual(self.state["news"][0]["date"], "2026-12-24")
        now = datetime(2027, 1, 2, 8, 7, tzinfo=watch.JST)
        for number in range(40):
            watch.record(self.state, [f"📰 {number}"], now)
        watch.record(self.state, [], now)
        self.assertEqual(self.state["checked_at"], "2027-01-02T08:07+09:00")
        self.assertEqual((len(self.state["notices"]), self.state["notices"][-1]["text"]), (30, "📰 39"))


class Running(unittest.TestCase):
    def test_one_source_failing_keeps_others(self):
        def fetch(url):
            if "rss" in url:
                raise OSError("down")
            if "?page=" in url:
                return LIST.encode()
            return (BANNER.format("2027年1月10日 ～ 1月15日") + NEWS).encode()
        result = watch.collect(fetch, date(2027, 1, 1))
        self.assertEqual(list(result["errors"]), ["インサイドRSS"])
        self.assertEqual((len(result["products"]), len(result["details"]), len(result["news"])), (2, 2, 1))

    def test_one_run_is_one_push(self):
        state, sent = {"outbox": ["📰 記事", "🎯 抽選"]}, []
        watch.flush(state, lambda b, k: sent.append(b), lambda s: None)
        self.assertEqual(len(sent), 1)
        self.assertTrue(sent[0][0].startswith("🎯") and "📰 記事" in sent[0][0])
        self.assertEqual((state["outbox"], state["pending"]), ([], None))
        watch.flush(state, lambda b, k: sent.append(b), lambda s: None)
        self.assertEqual(len(sent), 1)   # 変化なしなら送らない

    def test_failure_resends_same_batch_then_new(self):
        state, sent = {"outbox": ["🎯 a"]}, []

        def fail(bubbles, key):
            sent.append((bubbles, key))
            raise RuntimeError("x")
        self.assertRaises(RuntimeError, watch.flush, state, fail, lambda s: None)
        state["outbox"].append("📰 b")
        watch.flush(state, lambda b, k: sent.append((b, k)), lambda s: None)
        self.assertEqual(sent[0], sent[1])
        self.assertEqual((sent[2][0], len(sent)), (["📰 b"], 3))

    def test_month_limit_keeps_what_is_not_sent(self):
        def run(outbox, used, **more):
            state, sent = {"outbox": outbox, **more}, []
            watch.flush(state, lambda b, k: sent.append(b), lambda s: None, "2027-01", lambda: used)
            return state, sent
        self.assertEqual(len(run(["📰 a"], 149)[1]), 1)
        state, sent = run(["📰 a"], 150)
        self.assertEqual((sent, state["outbox"]), ([], ["📰 a"]))
        state, sent = run(["📰 a", "🎯 b"], 199)   # 急ぎがあれば、残していた分も一緒に送る
        self.assertEqual((len(sent), state["outbox"], state["sent"]["count"]), (1, [], 200))
        state, sent = run(["🚨 b"], 200)
        self.assertEqual((sent, state["outbox"]), ([], ["🚨 b"]))
        pending = {"key": "k", "bubbles": ["🎯 前の分"]}
        state, sent = run(["🚨 b"], 199, pending=pending)   # 送り直しで200通に達したら、次は送らない
        self.assertEqual((sent, state["outbox"]), ([["🎯 前の分"]], ["🚨 b"]))

    def test_month_count_without_line_and_reset(self):
        state, sent = {"outbox": ["📰 a"], "sent": {"month": "2027-01", "count": 160}}, []
        send = lambda b, k: sent.append(b)
        watch.flush(state, send, lambda s: None, "2027-01")   # LINEの数字が読めなくても自分の数で止まる
        self.assertEqual(sent, [])
        watch.flush(state, send, lambda s: None, "2027-02")
        self.assertEqual((len(sent), state["sent"]), (1, {"month": "2027-02", "count": 1}))

    def test_due(self):
        now = datetime(2027, 1, 2, 10, 23, tzinfo=watch.JST)
        for last, want in ((None, True), ("2027-01-02T08:25+09:00", True), ("2027-01-02T09:24+09:00", False),
                           ("2027-01-01T22:30+09:00", True)):
            self.assertEqual(watch.due({"checked_at": last}, now), want)

    def test_pack_limits_and_keeps_the_rest(self):
        messages = [f"📰{n}" + "あ" * 1900 for n in range(20)] + ["🚨 最終日"]
        bubbles, rest = watch.pack(messages)
        self.assertTrue(bubbles[0].startswith("🚨") and len(bubbles) == 5)
        self.assertTrue(all(watch.size(b) <= 5000 for b in bubbles))
        self.assertEqual(sum(b.count("📰") for b in bubbles) + len(rest), 20)

    def test_account_from_environment_or_file(self):
        good = {"token": "t" * 172, "user_id": "U" + "a" * 32}
        empty = {"LINE_CHANNEL_ACCESS_TOKEN": "", "LINE_USER_ID": ""}
        with tempfile.TemporaryDirectory() as folder, mock.patch.dict(os.environ, empty):
            home = Path(folder)
            self.assertRaises(SystemExit, watch.read_account, home)
            (home / "line.json").write_text(json.dumps(good))
            self.assertEqual(watch.read_account(home), good)
            os.environ["LINE_USER_ID"] = "wrong"
            self.assertRaises(SystemExit, watch.read_account, home)


if __name__ == "__main__":
    unittest.main()
