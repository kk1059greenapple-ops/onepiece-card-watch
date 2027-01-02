#!/bin/bash
# カードの相場を1日1回読む係を、このMacに入れる。やめる時：bash scripts/setup_prices.sh --stop
# 8〜22時の毎時に機会を作り、前回から20時間たっている時だけ読む（Macが眠っていた時は、起きた後に動く）
set -euo pipefail
HOME_DIR="$HOME/Library/Application Support/onepiece-card-watch"
LABEL="com.onepiece-card-prices"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/onepiece-card-watch/prices.log"
launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
if [ "${1:-}" = "--stop" ]; then rm -f "$PLIST"; echo "止めました（鍵と価格は残しています）"; exit 0; fi
SRC="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p "$HOME_DIR/prices" "$(dirname "$LOG")" "$HOME/Library/LaunchAgents"
chmod 700 "$HOME_DIR"
# 鍵は最初の1回だけ作る。作り直すと、スマホやメガネで開けなくなる
[ -s "$HOME_DIR/price_key.txt" ] || (umask 077; openssl rand -hex 32 > "$HOME_DIR/price_key.txt")
cp "$SRC/prices.py" "$SRC/shops.py" "$SRC/pictures.py" "$HOME_DIR/"
cp "$SRC/scripts/run_prices.sh" "$HOME_DIR/run_prices.sh"
TIMES=""; for h in $(seq 8 22); do TIMES="$TIMES<dict><key>Hour</key><integer>$h</integer><key>Minute</key><integer>41</integer></dict>"; done
cat > "$PLIST" <<XML
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>$LABEL</string>
<key>ProgramArguments</key><array><string>/usr/bin/caffeinate</string><string>-i</string><string>/bin/bash</string><string>$HOME_DIR/run_prices.sh</string></array>
<key>EnvironmentVariables</key><dict><key>PYTHONUNBUFFERED</key><string>1</string><key>LANG</key><string>ja_JP.UTF-8</string></dict>
<key>StartCalendarInterval</key><array>$TIMES</array>
<key>RunAtLoad</key><true/>
<key>StandardOutPath</key><string>$LOG</string><key>StandardErrorPath</key><string>$LOG</string>
</dict></plist>
XML
plutil -lint -s "$PLIST"
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "入れました。今から読み始めます（初回は20分ほど）。記録：$LOG"
