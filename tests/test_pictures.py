import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import pictures


class Vector(list):
    def __matmul__(self, other):
        return sum(a * b for a, b in zip(self, other))


class PicturesTest(unittest.TestCase):
    def test_decide(self):
        apart = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
        self.assertEqual(pictures.decide([.2, .9, .5], apart), [1])
        self.assertEqual(pictures.decide([.2, .4, .5], apart), [])            # どれにも似ていない
        self.assertEqual(pictures.decide([.2, .8, .78], apart), [1, 2])       # 差が小さい
        self.assertEqual(pictures.decide([.9, .1, .8], [[1, 0, .97], [0, 1, 0], [.97, 0, 1]]), [0, 2])   # 再録は同じ絵

    def test_jobs(self):
        mac = {"sets": [{"id": "op01", "cards": [["1", "OP01-001", "L", "a", 100, "1", None], ["2", "OP01-002", "L", "b", 9000, "1", 50], ["3", "OP01-003", "L", "c", 1, "1", 1]]}]}
        cloud = {"art": {"OP01-001": [["", 0, ""], ["p1", 0, ""], ["p2", 0, ""]], "OP01-002": [["", 0, ""], ["p1", 0, ""], ["p2", 0, ""]], "OP01-003": [["", 0, ""], ["p1", 0, ""]]},
                 "shops": {"fullahead": {"cards": [["77", "OP01-001", "L", "a", "", None, 200, "1", "", "op01"]]}}}
        work = pictures.jobs(mac, cloud, {})
        self.assertEqual([(no, len(todo)) for no, _, todo in work], [("OP01-002", 1), ("OP01-001", 2), ("OP01-003", 1)])   # 高い順、絵柄2種類は後
        self.assertEqual([no for no, *_ in pictures.jobs(mac, cloud, {"yuyutei|op01/2": 3})], ["OP01-001", "OP01-003"])
        self.assertEqual(len(pictures.jobs(mac, cloud, {"yuyutei|op01/2": 2})), 3)                        # 絵柄が増えたら見直す

    def test_compare(self):
        seen = {"OP01-001.png": [1, 0, 0], "OP01-001_p1.png": [0, 1, 0], "OP01-001_p2.png": [0, 0, 1], "1.jpg": [0, .1, .9], "77.jpg": [.1, .9, 0]}
        work = [("OP01-001", ["", "p1", "p2"], [("yuyutei|op01/1", "yuyutei", "op01/1", "op01"), ("fullahead|77", "fullahead", "77", "op01"), ("fullahead|78", "fullahead", "78", "op01")])]
        found, none = pictures.compare(work, lambda url: Vector(seen[url.split("/")[-1]]), lambda code: {"77": "https://x/77.jpg"})
        self.assertEqual(found, {"yuyutei|op01/1": ["p2"], "fullahead|77": ["p1"]})
        self.assertEqual(none, {"fullahead|78"})

    def test_shop_pictures(self):
        page = 'x<a href="/shopdetail/000000000077/op01/">\n<span class="itemImg"><img src="https://i/77.jpg" alt=""></span></a>'
        self.assertEqual(pictures.shop_pictures(page), {"77": "https://i/77.jpg"})


if __name__ == "__main__":
    unittest.main()
