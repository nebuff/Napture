#!/bin/sh
# Add PDF from Napture, end to end, in the headless simulator: the Kindle sits on its library screen
# with the link on; Napture's real client (grimoire-link.js) sends a PDF, and the library must list
# the notebook the import makes of it. usage: sh build/link-repro/pdf.sh
set -eu
B=/home/nebuff/Documents/GitHub/Napture/build/link-repro
GR=/home/nebuff/Documents/GitHub/grimoire-scribe
PORT=8798
HEADLESS=$GR/build/host/grimoire-headless
HOLD=/tmp/grimoire-pdf-hold

cd "$GR"
rm -rf "$B/root" "$B/shots"
mkdir -p "$B/root"
cp -R tests/fixtures/index/. "$B/root/"
grep -v -e '^http_port=' -e '^link_on=' "$B/root/settings.ini" > "$B/settings.ini" 2>/dev/null || true
printf 'http_port=%s\nlink_on=1\ninvert=0\n' "$PORT" >> "$B/settings.ini"
mv "$B/settings.ini" "$B/root/settings.ini"

cd "$B"
node gen.js "$B/root" "$PORT"
printf 'wait 300\nexpect screen is library\nhold %s\n' "$HOLD" > "$B/app.qs"
rm -f "$HOLD"

cd "$GR"
APP=
trap 'if [ -n "$APP" ]; then kill "$APP" 2>/dev/null; fi' EXIT
GRIMOIRE_ROOT="$B/root" GRIMOIRE_SCRIPT="$B/app.qs" GRIMOIRE_SHOTS="$B/shots" \
  GRIMOIRE_LANG=en GRIMOIRE_SIM_ADDRS="en0=127.0.0.1" "$HEADLESS" 2>"$B/app.log" &
APP=$!

for i in $(seq 1 40); do
  if curl -fsS -o /dev/null "http://127.0.0.1:$PORT/live" 2>/dev/null; then break; fi
  sleep 0.25
done

echo "--- import/ before ---"
ls "$B/root/grimoire/import" 2>/dev/null || true

cd "$B"
set +e
node pdf.js
STATUS=$?
set -e

echo "--- import/ after ---"
ls "$B/root/grimoire/import" 2>/dev/null || true
echo "--- notebooks ---"
ls "$B/root/grimoire/notebooks" 2>/dev/null | tail -5 || true

touch "$HOLD"
sleep 1
kill "$APP" 2>/dev/null || true
wait "$APP" 2>/dev/null || true
APP=
echo "--- app.log ---"
grep -E "link:|import:|httpd: an upload|notebook" "$B/app.log" | tail -30
exit $STATUS
