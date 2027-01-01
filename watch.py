#!/usr/bin/env python3
"""ワンピースカードの公式サイトとRSSを見張り、変化をLINEへ知らせる。1回の見張りは1通にまとめる。

標準ライブラリだけで動く。応募や購入の操作は一切しない。
  python3 watch.py            見張って通知する
  python3 watch.py --dry-run  通知も保存もせず、送る内容を画面に出す
  python3 watch.py --test     LINEへテスト通知を1通送る
"""
import argparse
import copy
import fcntl
import html
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
import uuid
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urljoin

JST = timezone(timedelta(hours=9))
SITE = "https://www.onepiece-cardgame.com/"
LIST_URL = SITE + "products/?page={}"
RSS_URL = "https://www.inside-games.jp/rss/index.rdf"
USER_AGENT = "Mozilla/5.0 (compatible; personal-card-watch/1.0)"
LIST_PAGES = 3           # 商品一覧の新しい方から何ページ見るか（1ページ12件）
DETAIL_DAYS = 90         # 発売からこの日数までは商品ページも見る（発売後の抽選があるため）
WAIT_SECONDS = 2         # 同じサイトへの間隔
FAILS_BEFORE_ALERT = 3   # 続けて何回失敗したら知らせるか
SEEN_LIMIT = 1000
NOTICE_LIMIT = 30        # メガネで見返せる通知の数
LINE_URL = "https://api.line.me/v2/bot/message/push"
LINE_USAGE_URL = "https://api.line.me/v2/bot/message/quota/consumption"
MONTH_LIMIT = 200        # LINEの無料枠（1か月の通数）
MONTH_SAVE = 150         # ここから先は、急ぎの通知がある時だけ送る（急ぎでない分は一緒に送るか、翌月に送る）
DUE_MINUTES = 110        # --if-due：前回からこの時間がたっていなければ見ない（2時間おき。開始の数分のずれは許す）
TEXT_LIMIT = 4800         # LINEの吹き出し1つは5000文字まで
BUBBLE_LIMIT = 5         # 1通に入る吹き出しの数
URGENT = "🚨⏰🎯🗓📅⚠"   # 入りきらない時に先に送るもの
CARD_WORDS = re.compile(
    r"ワンピース\s*カード|ワンピ\s*カード|ONE\s*PIECE\s*(?:カード|CARD)|『ONE PIECE』.*カードゲーム", re.I)


# ---------- 読み取り ----------

def text_of(fragment):
    return html.unescape(re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", fragment))).strip()


def parse_products(page, base=SITE + "products/"):
    """商品一覧 -> {url: {title, release}}"""
    found = {}
    for box in re.findall(r'<li class="linkListColBox".*?</li>', page, re.S):
        link = re.search(r'<a\s[^>]*href="([^"]+)"', box)
        title = re.search(r'class="linkListColTitle"[^>]*>(.*?)</h\d>', box, re.S)
        if not link or not title:
            continue
        day = re.search(r'<time[^>]*datetime="(\d{4}-\d{2}-\d{2})', box)
        found[urljoin(base, html.unescape(link.group(1)))] = {
            "title": text_of(title.group(1)), "release": day.group(1) if day else None}
    return found


def parse_period(text):
    """「2026年12月15日(火) ～ 12月21日(月)」-> (開始, 終了)。読めなければ (None, None)"""
    days = re.findall(r"(?:(\d{4})年\s*)?(\d{1,2})月\s*(\d{1,2})日", text)
    if len(days) != 2 or not days[0][0]:
        return None, None
    try:
        start = date(*map(int, days[0]))
        year = int(days[1][0] or start.year)
        end = date(year, int(days[1][1]), int(days[1][2]))
        if end < start and not days[1][0]:   # 年をまたぐ受付
            end = end.replace(year=year + 1)
    except ValueError:
        return None, None
    return (start.isoformat(), end.isoformat()) if end >= start else (None, None)


def parse_lotteries(page, base):
    """商品ページの抽選・受注の案内 -> [{title, period, start, end, url}]"""
    found = []
    for box in re.findall(r'<aside class="fixedBnrCol\b.*?</aside>', page, re.S):
        title = re.search(r"<h\d[^>]*>(.*?)</h\d>", box, re.S)
        periods = [text_of(p) for p in re.findall(r"<p[^>]*>(.*?)</p>", box, re.S)]
        link = re.search(r'<a\s[^>]*href="([^"]+)"', box)
        if not title or not link:
            continue
        period = " ".join(p for p in periods if p)
        start, end = parse_period(period)
        found.append({"title": text_of(title.group(1)), "period": period, "start": start,
                      "end": end, "url": urljoin(base, html.unescape(link.group(1)))})
    return found


def parse_news(page, base=SITE):
    """公式トップの最新情報 -> [{title, url, date}]"""
    found = []
    pattern = r'<a\s[^>]*href="([^"]+)"[^>]*class="newsListLink"[^>]*>(.*?)</a>'
    for link, body in re.findall(pattern, page, re.S):
        title = re.search(r'class="newsTitle"[^>]*>(.*?)</h\d>', body, re.S)
        day = re.search(r'<time[^>]*datetime="(\d{4}-\d{2}-\d{2})', body)
        if title:
            found.append({"title": text_of(title.group(1)), "date": day.group(1) if day else "",
                          "url": urljoin(base, html.unescape(link))})
    return found


def parse_rss(raw):
    """RSS -> 全記事 [{title, url, match}]"""
    found = []
    for item in ET.fromstring(raw).iter():
        if item.tag.split("}")[-1] != "item":
            continue
        values = {child.tag.split("}")[-1]: (child.text or "").strip() for child in item}
        if values.get("title") and values.get("link"):
            text = values["title"] + " " + values.get("description", "")
            found.append({"title": values["title"], "url": values["link"],
                          "match": bool(CARD_WORDS.search(text))})
    return found


# ---------- 取得 ----------

class Fetcher:
    def __init__(self):
        self.last = 0.0

    def __call__(self, url):
        time.sleep(max(0, self.last + WAIT_SECONDS - time.monotonic()))
        request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return response.read()
        finally:
            self.last = time.monotonic()


def needs_detail(product, today):
    if not product.get("release"):
        return True
    return date.fromisoformat(product["release"]) >= today - timedelta(days=DETAIL_DAYS)


def collect(fetch, today):
    """全部の情報元を読む。1つ失敗しても残りは続ける。"""
    result = {"products": None, "details": {}, "news": None, "rss": None, "errors": {}}

    def attempt(name, work):
        try:
            value = work()
            if not value:
                raise ValueError("中身を読み取れませんでした（ページの作りが変わった可能性）")
            return value
        except Exception as error:   # 情報元ごとに切り離す
            result["errors"][name] = f"{type(error).__name__}: {error}"[:200]
            return None

    def products():
        merged = {}
        for number in range(1, LIST_PAGES + 1):
            page = parse_products(fetch(LIST_URL.format(number)).decode("utf-8", "replace"))
            if not page:
                raise ValueError(f"商品一覧の{number}ページ目を読み取れませんでした")
            merged.update(page)
        return merged

    result["products"] = attempt("公式の商品一覧", products)
    failures = []
    for url, product in (result["products"] or {}).items():
        if not url.startswith(SITE) or not needs_detail(product, today):
            continue
        try:
            result["details"][url] = parse_lotteries(fetch(url).decode("utf-8", "replace"), url)
        except Exception as error:
            failures.append(f"{url} {error}")
    if failures:
        result["errors"]["公式の商品ページ"] = f"{len(failures)}件失敗 {failures[0]}"[:200]
    result["news"] = attempt("公式の最新情報",
                             lambda: parse_news(fetch(SITE).decode("utf-8", "replace")))
    result["rss"] = attempt("インサイドRSS", lambda: parse_rss(fetch(RSS_URL)))
    return result


# ---------- 変化を見つける ----------

def show_day(value):
    if not value:
        return "未定"
    day = date.fromisoformat(value)
    return f"{day.year}/{day.month}/{day.day}({'月火水木金土日'[day.weekday()]})"


def lottery_key(lottery):
    return "|".join([lottery["url"], lottery["start"] or lottery["period"], lottery["end"] or ""])


def lottery_text(head, lottery):
    if lottery["start"]:
        period = f"{show_day(lottery['start'])} 〜 {show_day(lottery['end'])}"
    else:
        period = (lottery["period"] or "記載なし") + "（自動で読めないため要確認）"
    return f"{head}\n{lottery['title']}\n応募期間：{period}\n応募ページ：{lottery['url']}"


def new_state():
    return {"version": 1, "products": {}, "lotteries": {}, "news_seen": [], "rss_seen": [],
            "ready": {}, "fails": {}, "outbox": []}


def remember(seen, keys):
    known = set(seen)
    for key in keys:
        if key not in known:
            seen.append(key)
            known.add(key)
    del seen[:-SEEN_LIMIT]


def update(old, got, today):
    """前回の記録と今回の結果から (新しい記録, 送る文) を作る。通信はしない。"""
    state, messages = copy.deepcopy(old), []
    first_products = got["products"] is not None and not state["ready"].get("products")

    if got["products"] is not None:
        for url, product in got["products"].items():
            before = state["products"].get(url)
            if not first_products:
                if before is None:
                    messages.append(f"🆕 新商品が公式に載りました\n{product['title']}\n"
                                    f"発売日：{show_day(product['release'])}\n{url}")
                elif product["release"] and before["release"] != product["release"]:
                    messages.append(f"📅 発売日が{'変わりました' if before['release'] else '決まりました'}\n"
                                    f"{product['title']}\n{show_day(before['release'])} → "
                                    f"{show_day(product['release'])}\n{url}")
            # 一覧から日付が一時的に消えても、知っている発売日は残す
            state["products"][url] = {"title": product["title"],
                                      "release": product["release"] or (before or {}).get("release")}
        state["ready"]["products"] = True

    for lotteries in got["details"].values():
        for lottery in lotteries:
            record = state["lotteries"].setdefault(lottery_key(lottery), {**lottery, "told": []})
            record["title"] = lottery["title"]

    now = today.isoformat()
    short = f"({today.month}/{today.day})"
    tomorrow = (today + timedelta(days=1)).isoformat()
    for record in state["lotteries"].values():
        start, end, told = record["start"], record["end"], record["told"]
        if end and end < now:
            continue
        if end is None:
            stage, head = "found", "🎯 抽選・受注の案内が載りました"
        elif end == now:
            stage, head = "last", f"🚨 今日{short}が応募の最終日です（締切の時刻は応募ページで確認）"
        elif start <= now and end == tomorrow:
            stage, head = "eve", f"⏰ 応募の締切は明日({(today + timedelta(days=1)).month}/{(today + timedelta(days=1)).day})です"
        elif start <= now:
            stage, head = "open", "🎯 応募を受付中です"
        else:
            stage, head = "found", "🗓️ 抽選・受注の予定が載りました"
        if stage not in told:
            told.append(stage)
            messages.append(lottery_text(head, record))

    known_news = set(state["news_seen"])
    if got["news"] is not None:
        keys = [f"{n['url']}|{n['title']}" for n in got["news"]]
        if state["ready"].get("news"):
            for item, key in zip(got["news"], keys):
                if key not in known_news:
                    messages.append(f"📢 公式のお知らせ\n{item['title']}\n{item['url']}")
        remember(state["news_seen"], keys)
        state["news"] = got["news"]   # メガネ（g2/）で見る分
        state["ready"]["news"] = True

    if got["rss"] is not None:
        known = set(state["rss_seen"])
        for item in got["rss"]:
            if item["match"] and item["url"] not in known and state["ready"].get("rss"):
                messages.append(f"📰 インサイドの記事\n{item['title']}\n{item['url']}")
        remember(state["rss_seen"], [i["url"] for i in got["rss"]])
        state["ready"]["rss"] = True

    for name in set(state["fails"]) | set(got["errors"]):
        if name in got["errors"]:
            state["fails"][name] = state["fails"].get(name, 0) + 1
            if state["fails"][name] == FAILS_BEFORE_ALERT:
                messages.append(f"⚠️ {name}を{FAILS_BEFORE_ALERT}回続けて読めていません。"
                                f"この間の情報は届きません。\n{got['errors'][name]}")
        elif state["fails"].pop(name) >= FAILS_BEFORE_ALERT:
            messages.append(f"✅ {name}をまた読めるようになりました")

    if first_products:
        coming = sorted((p["release"], p["title"]) for p in state["products"].values()
                        if p["release"] and p["release"] >= now)
        lines = [f"・{show_day(day)} {title}" for day, title in coming] or ["・なし"]
        messages.insert(0, "👀 見張りを始めました\nこれからの発売予定\n" + "\n".join(lines))
    return state, messages


def record(state, messages, now):
    """メガネで見る分：確認した時刻と、最近の通知。毎回記録が変わるので、クラウドの定時実行が休止されない。"""
    stamp = now.isoformat(timespec="minutes")
    state["checked_at"] = stamp
    state["last_checked"] = now.date().isoformat()
    state["notices"] = (state.get("notices", []) + [{"at": stamp, "text": m} for m in messages])[-NOTICE_LIMIT:]


# ---------- 送信と保存 ----------

def pack(messages):
    """通知を1通（吹き出し5つまで）に詰める -> (吹き出し, 残り)"""
    ordered = sorted(messages, key=lambda m: m[0] not in URGENT)   # 同じ重さなら元の順
    bubbles = []
    for index, message in enumerate(ordered):
        message = message[:2000]
        if bubbles and size(bubbles[-1]) + size(message) + 14 <= TEXT_LIMIT:
            bubbles[-1] += "\n\n──────────\n\n" + message
        elif len(bubbles) < BUBBLE_LIMIT:
            bubbles.append(message)
        else:
            return bubbles, ordered[index:]
    return bubbles, []


def size(text):
    return len(text.encode("utf-16-le")) // 2   # LINEの数え方（絵文字は2文字）


def send_line(account, bubbles, retry_key):
    """1通送る。同じ retry_key の再送はLINE側で二重にならない（24時間以内）。"""
    body = json.dumps({"to": account["user_id"],
                       "messages": [{"type": "text", "text": b} for b in bubbles]}).encode()
    for attempt in range(3):
        request = urllib.request.Request(LINE_URL, data=body, headers={
            "Content-Type": "application/json", "Authorization": "Bearer " + account["token"],
            "X-Line-Retry-Key": retry_key})
        try:
            with urllib.request.urlopen(request, timeout=30):
                return
        except urllib.error.HTTPError as error:
            if error.code == 409:   # 前の送信がもう受け付けられている
                return
            reason = {400: "送り先のユーザーIDが違う可能性", 401: "トークンが違うか期限切れ",
                      403: "このチャネルでは送れない設定", 429: "今月の200通に達したか、送りすぎ"}.get(error.code, "")
            problem = f"LINEが受け付けませんでした（HTTP {error.code} {reason}）"
            if error.code < 500:
                break
        except OSError as error:
            problem = f"LINEへつながりません（{type(error).__name__}）"
        time.sleep(2 * attempt + 1)
    raise RuntimeError(problem) from None


def line_usage(account):
    """LINEが数えた今月の通数。読めない時は 0（自分で数えた分だけで判断する）。"""
    request = urllib.request.Request(LINE_USAGE_URL, headers={"Authorization": "Bearer " + account["token"]})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return int(json.loads(response.read())["totalUsage"])
    except (OSError, ValueError, KeyError, TypeError) as error:
        print(f"LINEの今月の通数を読めませんでした（{type(error).__name__}）", file=sys.stderr)
        return 0


def may_send(state, used):
    """今月あと何通送れるかを見て、今送ってよいか。送らない分は消さずに残す。"""
    if used >= MONTH_LIMIT:
        return False
    return bool(state.get("pending")) or used < MONTH_SAVE or any(m[0] in URGENT for m in state["outbox"])


def flush(state, send, save, month="", usage=lambda: 0):
    """まとめて1通送る。失敗したら同じ内容と鍵を残し、次回そのまま送り直す。"""
    if not state.get("pending") and not state["outbox"]:
        return
    if state.get("sent", {}).get("month") != month:
        state["sent"] = {"month": month, "count": 0}
    used = max(state["sent"]["count"], usage())
    was_waiting = bool(state.get("pending"))
    for _ in range(2 if was_waiting else 1):   # 前回の送り残しがある時だけ、続けて今回分も送る
        if not state.get("pending"):
            if not state["outbox"]:
                return
        if not may_send(state, used):
            print(f"今月は{used}通送ったので、{len(state['outbox'])}件を残します", flush=True)
            return
        if not state.get("pending"):
            bubbles, state["outbox"] = pack(state["outbox"])
            state["pending"] = {"key": str(uuid.uuid4()), "bubbles": bubbles}
            save(state)
        send(state["pending"]["bubbles"], state["pending"]["key"])
        state["pending"] = None
        used += 1
        state["sent"]["count"] = used
        save(state)


def due(state, now):
    """前回の見張りから十分たったか。記録が無い時は見る。"""
    last = state.get("checked_at")
    return not last or now - datetime.fromisoformat(last) >= timedelta(minutes=DUE_MINUTES)


def load_state(path):
    return json.loads(path.read_text("utf-8")) if path.exists() else new_state()


def save_state(path, state):
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(state, ensure_ascii=False, indent=1), "utf-8")
    os.replace(temporary, path)


def valid_account(account):
    return bool(re.fullmatch(r"U[0-9a-f]{32}", account.get("user_id") or "")
                and re.fullmatch(r"[A-Za-z0-9+/=._-]{100,400}", account.get("token") or ""))


def read_account(home):
    # クラウドでは暗号化された Secret、Macではファイルから読む
    account = {"token": os.environ.get("LINE_CHANNEL_ACCESS_TOKEN", "").strip(),
               "user_id": os.environ.get("LINE_USER_ID", "").strip()}
    path = home / "line.json"
    if not any(account.values()) and path.exists():
        account = json.loads(path.read_text("utf-8"))
    if not valid_account(account):
        sys.exit("LINEのトークンかユーザーIDが未設定か、形が違います。scripts/setup_page.py で設定してください。")
    return account


def main():
    parser = argparse.ArgumentParser(description="ワンピースカードの見張り")
    parser.add_argument("--dry-run", action="store_true", help="送信も保存もしない")
    parser.add_argument("--test", action="store_true", help="テスト通知を1通送る")
    parser.add_argument("--if-due", action="store_true", help="前回から2時間ほどたっている時だけ見張る")
    options = parser.parse_args()
    home = Path(os.environ.get("ONEPIECE_WATCH_HOME") or Path(__file__).resolve().parent / "data")
    if options.test:
        try:
            send_line(read_account(home), ["✅ ワンピースカード見張りのテスト通知です"], str(uuid.uuid4()))
        except RuntimeError as error:
            sys.exit(str(error))
        print("テスト通知を送りました")
        return 0
    account = None if options.dry_run else read_account(home)
    home.mkdir(parents=True, exist_ok=True)
    with open(home / "lock", "w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print("別の見張りが動いているので終わります")
            return 0
        path = home / "state.json"
        if options.if_due and not due(load_state(path), datetime.now(JST)):
            print("前回の見張りから2時間たっていないので、今回は見ません")
            return 0
        today = datetime.now(JST).date()
        got = collect(Fetcher(), today)
        state, messages = update(load_state(path), got, today)
        stamp = datetime.now(JST).strftime("%Y-%m-%d %H:%M")
        print(f"{stamp} 商品{len(got['products'] or {})} 商品ページ{len(got['details'])} "
              f"お知らせ{len(got['news'] or [])} 記事{len(got['rss'] or [])} "
              f"通知{len(messages)} 失敗{got['errors'] or 'なし'}", flush=True)
        if options.dry_run:
            print("\n\n".join(messages) or "送る内容はありません")
            return 0
        state["outbox"].extend(messages)
        record(state, messages, datetime.now(JST))
        save_state(path, state)
        try:
            flush(state, lambda b, k: send_line(account, b, k), lambda s: save_state(path, s),
                  today.strftime("%Y-%m"), lambda: line_usage(account))
        except RuntimeError as error:
            print(f"{error} 送れなかった分は次回送ります", file=sys.stderr)
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
