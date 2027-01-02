#!/bin/bash
# 価格を読み、新しくなっていれば暗号化したものを GitHub の prices ブランチに置く（いつも1コミットだけ）
set -uo pipefail
HOME_DIR="$HOME/Library/Application Support/onepiece-card-watch"
OUT="$HOME_DIR/prices"
REPO="https://github.com/kk1059greenapple-ops/onepiece-card-watch.git"
GH="$HOME/.local/bin/gh"; [ -x "$GH" ] || GH=$(command -v gh || echo /opt/homebrew/bin/gh)
/usr/bin/python3 "$HOME_DIR/prices.py" --out "$OUT" || exit 1
/usr/bin/python3 "$HOME_DIR/pictures.py" --out "$OUT" || true   # 新しいカードの絵柄を、写真で確かめる
[ -f "$OUT/prices.bin" ] || exit 0
cmp -s "$OUT/meta.json" "$OUT/pushed.json" && exit 0
WORK=$(mktemp -d) || exit 1
trap 'rm -rf "$WORK"' EXIT
cp "$OUT/prices.bin" "$OUT/meta.json" "$WORK/" && cd "$WORK" || exit 1
git init -q -b prices && git add prices.bin meta.json &&
  git -c user.name=onepiece-card-watch -c user.email=265527232+kk1059greenapple-ops@users.noreply.github.com commit -q -m prices &&
  git -c credential.helper= -c "credential.helper=!'$GH' auth git-credential" push -q -f "$REPO" prices &&
  cp meta.json "$OUT/pushed.json" && echo "GitHubに置きました" || { echo "GitHubに置けませんでした。次の回でやり直します" >&2; exit 1; }
