#!/bin/bash
# このMacで見張りを始める。もう一度実行すると、プログラムと時刻の設定を更新する。
# LINEの設定は先に scripts/setup_page.py で行う。
# 止める：scripts/setup_mac.sh --stop
set -euo pipefail
LABEL="com.onepiece-card-watch"
SOURCE="$(cd "$(dirname "$0")/.." && pwd)"
HOME_DIR="$HOME/Library/Application Support/onepiece-card-watch"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG_DIR="$HOME/Library/Logs/onepiece-card-watch"
DOMAIN="gui/$(id -u)"

if [ "${1:-}" = "--stop" ]; then
  launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
  rm -f "$PLIST"
  echo "見張りを止めました（記録とLINEの設定は残しています）"
  exit 0
fi

# 書類フォルダは自動実行から読めないことがあるので、専用の場所へ写して動かす
mkdir -p "$HOME_DIR" "$LOG_DIR" "$HOME/Library/LaunchAgents"
chmod 700 "$HOME_DIR"

export ONEPIECE_WATCH_HOME="$HOME_DIR"
/usr/bin/python3 "$SOURCE/watch.py" --test   # LINEが未設定か送れない時は、今の見張りを変えずにここで止まる
cp "$SOURCE/watch.py" "$HOME_DIR/watch.py"

/usr/bin/python3 - "$PLIST" "$LABEL" "$HOME_DIR" "$LOG_DIR" <<'PY'
import plistlib, sys
path, label, home, logs = sys.argv[1:]
times = [(8, 7), (11, 7), (13, 7), (16, 7), (19, 7), (22, 7)]
with open(path, "wb") as out:
    plistlib.dump({
        "Label": label,
        "ProgramArguments": ["/usr/bin/python3", home + "/watch.py"],
        "EnvironmentVariables": {"ONEPIECE_WATCH_HOME": home, "PYTHONIOENCODING": "utf-8"},
        "StartCalendarInterval": [{"Hour": h, "Minute": m} for h, m in times],
        "RunAtLoad": True,
        "StandardOutPath": logs + "/watch.log",
        "StandardErrorPath": logs + "/watch.log",
    }, out)
PY
launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
launchctl bootstrap "$DOMAIN" "$PLIST"
echo "見張りを始めました（毎日 8・11・13・16・19・22時すぎ）。変化があった時だけLINEへ届きます。"
echo "動作の記録：$LOG_DIR/watch.log"
