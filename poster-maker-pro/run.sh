#!/bin/sh
# Starts the Poster Maker Pro server (if it isn't running yet) and opens the app in its own window.
cd "$(dirname "$0")"
PORT=8772
URL="http://localhost:$PORT/poster-maker-pro/"
if ! curl -s -o /dev/null "http://localhost:$PORT/api/status"; then
  nohup python3 server.py "$PORT" > /dev/null 2>&1 &
  for _ in 1 2 3 4 5 6 7 8 9 10; do curl -s -o /dev/null "http://localhost:$PORT/api/status" && break; sleep 0.5; done
fi
if command -v google-chrome > /dev/null; then exec google-chrome --app="$URL"
elif command -v chromium > /dev/null; then exec chromium --app="$URL"
else exec xdg-open "$URL"; fi
