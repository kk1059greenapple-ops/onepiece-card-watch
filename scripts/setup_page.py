#!/usr/bin/env python3
"""LINEのトークンとユーザーIDを貼るための、このMacの中だけの入力ページ。成功したら自分で終わる。"""
import http.server
import json
import os
import secrets
import subprocess
import sys
import threading
from pathlib import Path
from urllib.parse import parse_qs

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from watch import valid_account  # noqa: E402

PORT = 8597
HOME = Path.home() / "Library/Application Support/onepiece-card-watch"
SETUP = Path(__file__).resolve().parent / "setup_mac.sh"
KEY = secrets.token_urlsafe(16)   # 他のページからの送信を受けないための合言葉

PAGE = """<!DOCTYPE html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>ワンピカード見張りのLINE設定</title><style>body{font:17px/1.7 -apple-system,sans-serif;max-width:620px;margin:40px auto;padding:0 20px}
input{width:100%%;font-size:18px;padding:12px;box-sizing:border-box}button{font-size:18px;padding:12px 24px}
label{font-weight:600}p{margin:4px 0 18px}.m{padding:12px;background:#eef}</style><h1>LINEの設定</h1>%s"""
FORM = r"""<form method="post"><input type="hidden" name="key" value="%s">
<label for="i">1. あなたのユーザーID（U で始まる33文字）</label><input type="password" id="i" name="user_id" autocomplete="off"><p id="im"></p>
<label for="t">2. チャネルアクセストークン（長期）</label><input type="password" id="t" name="token" autocomplete="off"><p id="tm"></p>
<button>設定する</button></form><script>
const $=n=>document.getElementById(n);
function kind(v){if(/^U[0-9a-f]{32}$/.test(v))return 'ユーザーID';if(/^\d{10}$/.test(v))return 'チャネルID';
 if(/^[0-9a-f]{32}$/.test(v))return 'チャネルシークレット';if(/^@/.test(v))return 'ベーシックID（@から始まるもの）';
 if(/^https?:/.test(v))return 'リンク';if(/^[A-Za-z0-9+\/=._-]{100,400}$/.test(v))return 'トークン';return '違う文字（'+v.length+'文字）';}
function check(box,out,want){$(box).oninput=()=>{const v=$(box).value.trim(),k=kind(v);
 $(out).textContent=!v?'':k===want?'✅ 形は正しいです':'❌ 貼られたのは「'+k+'」です';};}
check('i','im','ユーザーID');check('t','tm','トークン');</script>"""


class Handler(http.server.BaseHTTPRequestHandler):
    def answer(self, body, status=200):
        data = (PAGE % body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def allowed(self):
        return self.headers.get("Host") in (f"127.0.0.1:{PORT}", f"localhost:{PORT}")

    def do_GET(self):
        self.answer(FORM % KEY) if self.allowed() else self.answer("", 403)

    def do_POST(self):
        size = min(int(self.headers.get("Content-Length") or 0), 4000)
        form = parse_qs(self.rfile.read(size).decode("utf-8", "replace"))
        value = lambda name: form.get(name, [""])[0].strip()
        if not self.allowed() or not secrets.compare_digest(value("key").encode(), KEY.encode()):
            return self.answer("", 403)
        account = {"token": value("token"), "user_id": value("user_id")}
        if not valid_account(account):
            return self.answer('<p class="m">❌ 形が違うものがあります。何も保存していません。</p>' + FORM % KEY)
        HOME.mkdir(parents=True, exist_ok=True)
        path = HOME / "line.json"
        before = path.read_bytes() if path.exists() else None
        write(path, json.dumps(account).encode())
        done = subprocess.run(["/bin/bash", str(SETUP)], stdin=subprocess.DEVNULL, capture_output=True, text=True)
        print(done.stdout + done.stderr, flush=True)
        if done.returncode:
            write(path, before) if before else path.unlink()
            reason = next((l for l in done.stderr.splitlines() if l.startswith("LINE")), "理由はターミナルに出ています")
            return self.answer(f'<p class="m">❌ テスト通知を送れませんでした。<br>{reason}</p>' + FORM % KEY)
        self.answer('<p class="m">✅ 設定できました。LINEを見てください。このページは閉じて大丈夫です。</p>')
        threading.Thread(target=self.server.shutdown).start()

    def log_message(self, *args):
        pass


def write(path, data):
    path.unlink(missing_ok=True)
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as out:
        out.write(data)


if __name__ == "__main__":
    print(f"http://127.0.0.1:{PORT}/ を開いてください（やめる時は Control+C）", flush=True)
    http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
