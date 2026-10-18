#!/usr/bin/env bash
# Opens the Scanner generator fullscreen in kiosk mode (UI hidden; scanner / button prints).
# The print server is the systemd user service (generative-flowers); start it first if needed:
#   systemctl --user start generative-flowers
# Own Chrome profile so the kiosk window never merges into an already-open Chrome. Esc leaves kiosk mode.
URL="http://localhost:${PORT:-8765}/scanner-generator/#kiosk"
curl -fs "http://localhost:${PORT:-8765}/api/printer" >/dev/null || { echo "Server not running: systemctl --user start generative-flowers"; exit 1; }
for c in google-chrome google-chrome-stable chromium chromium-browser microsoft-edge; do
  command -v "$c" >/dev/null 2>&1 && exec "$c" --user-data-dir="$HOME/.config/scanner-generator-chrome" \
    --no-first-run --no-default-browser-check --disable-session-crashed-bubble --disable-infobars --noerrdialogs --kiosk "$URL"
done
echo "No Chrome/Chromium/Edge found"; exit 1
