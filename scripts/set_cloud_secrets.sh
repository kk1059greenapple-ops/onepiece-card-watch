#!/bin/bash
# このMacに保存したLINEの設定を、GitHubの暗号化された保管場所（Secrets）へ登録する。中身は画面に出さない。
set -euo pipefail
REPO="kk1059greenapple-ops/onepiece-card-watch"
FILE="$HOME/Library/Application Support/onepiece-card-watch/line.json"
# ターミナルの設定によっては gh が見つからないので、よくある場所も探す
GH="$(command -v gh || true)"
for candidate in "$HOME/.local/bin/gh" /opt/homebrew/bin/gh /usr/local/bin/gh; do
  [ -n "$GH" ] || { [ -x "$candidate" ] && GH="$candidate"; } || true
done
[ -n "$GH" ] || { echo "GitHubの道具（gh）が見つかりません。"; exit 1; }
[ -s "$FILE" ] || { echo "LINEの設定がありません。先に scripts/setup_page.py で設定してください。"; exit 1; }
value() { /usr/bin/python3 -c 'import json,sys; sys.stdout.write(json.load(open(sys.argv[1]))[sys.argv[2]])' "$FILE" "$1"; }
value token | "$GH" secret set LINE_CHANNEL_ACCESS_TOKEN --repo "$REPO"
value user_id | "$GH" secret set LINE_USER_ID --repo "$REPO"
echo "登録しました"
