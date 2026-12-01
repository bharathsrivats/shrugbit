#!/bin/sh
# A stranger's first run, end to end (2026-10-22): clone this checkout into an empty folder, run install.sh exactly as the
# README says (offline from the npm cache by default, so nothing is downloaded), double-click the launcher (with a stand-in
# for "open", so no browser opens), follow the link it opens, and require Shrugbit's own Start page, not "not let in".
# Then a new person's first five minutes in it (scripts/first-minutes.ts), and the rules benchmark inside the fresh copy
# compared with this checkout's.
#   sh scripts/fresh-install-check.sh [port]        port defaults to 3961; never use 3456 (the demo)
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${1:-3961}"
W="$(mktemp -d "${TMPDIR:-/tmp}/shrugbit-fresh.XXXXXX")"
say() { printf '%s\n' "$*"; }
fail() { say "FAIL: $*"; exit 1; }
cleanup() { P="$(lsof -t -nP -iTCP:"$PORT" -sTCP:LISTEN 2>/dev/null | head -1 || true)"; [ -n "$P" ] && ps -o command= -p "$P" | grep -q "serve $PORT" && kill "$P" 2>/dev/null; sleep 2; rm -rf "$W" 2>/dev/null || { sleep 2; rm -rf "$W"; }; }
trap cleanup EXIT

git clone -q "$ROOT" "$W/src" || fail "clone"
mkdir -p "$W/home" "$W/bin"
S=$(date +%s)
( cd "$W/src" && SHRUGBIT_HOME="$W/home" SHRUGBIT_INSTALL_DIR="$W/install" npm_config_offline="${SHRUGBIT_FRESH_OFFLINE:-true}" sh install.sh > "$W/install.log" 2>&1 ) || { tail -20 "$W/install.log"; fail "install.sh"; }
say "install: ok in $(( $(date +%s) - S )) s"

printf '#!/bin/sh\necho "$@" >> "%s/opened.txt"\n' "$W" > "$W/bin/open"; chmod +x "$W/bin/open"
( cd "$W/install" && PATH="$W/bin:$PATH" SHRUGBIT_HOME="$W/home" SHRUGBIT_PORT="$PORT" sh "$W/install/Start Shrugbit.command" > "$W/launch.log" 2>&1 & )
i=0; while [ ! -s "$W/opened.txt" ] && [ $i -lt 90 ]; do sleep 1; i=$((i+1)); done
[ -s "$W/opened.txt" ] || { tail -20 "$W/launch.log"; fail "the launcher opened nothing within 90 s"; }
LINK="$(head -1 "$W/opened.txt")"
case "$LINK" in "http://localhost:$PORT/open?k="*) ;; *) fail "the launcher opened $LINK, not the link with the browser key";; esac
# The browser key works only on Shrugbit's own host (2026-11-28, G4-1): the link's first page names it, for the right key only, and moves
# the browser on by script. A browser's next two requests are made here by hand: the same link on that host (it sets the cookie), then /.
P1="$(curl -s -i "$LINK" | tr -s ' \n\r' ' ')"
OWN="$(printf '%s' "$P1" | grep -oE '[0-9a-f]{32}\.localhost' | head -1 || true)"
[ -n "$OWN" ] || fail "the opened link does not name Shrugbit's own host"
printf '%s' "$P1" | grep -qi '^set-cookie: shrugbit_local[^;]*=[^ ;]' && fail "plain localhost got a key cookie"
COOKIE="$(curl -s -i -H "Host: $OWN:$PORT" "http://127.0.0.1:$PORT/open?k=${LINK##*k=}" | grep -i '^set-cookie:' | grep -vi 'max-age=0' | head -1 | sed 's/^[^:]*: *//; s/;.*//' | tr -d '\r')"
[ -n "$COOKIE" ] || fail "the link on Shrugbit's own host sets no key cookie"
PAGE="$(curl -s -H "Host: $OWN:$PORT" -H "Cookie: $COOKIE" -H "Sec-Fetch-Site: same-origin" "http://127.0.0.1:$PORT/" | tr -s ' \n' ' ')"
echo "$PAGE" | grep -q "not been let in" && fail "the opened link shows 'not let in'"
echo "$PAGE" | grep -q "Start here" || fail "the opened link does not show Shrugbit's Start page"
say "launcher: ok, opens the Start page with the browser key in $i s"

# The first five minutes, graded on the answer (2026-10-29): import a ChatGPT export, let Shrugbit sort it, connect an app, and
# the official MCP client asks. The work comes back; the password, keys, card, medication, address and salary never do.
"$ROOT/node_modules/.bin/tsx" "$ROOT/scripts/first-minutes.ts" --port "$PORT" --home "$W/home" || fail "the first five minutes"

( cd "$W/install/shrugbit" && npx tsx scripts/bench-rules.ts > "$W/bench-fresh.json" 2>&1 ) || fail "bench-rules in the fresh copy"
( cd "$ROOT" && npx tsx scripts/bench-rules.ts > "$W/bench-here.json" 2>&1 ) || fail "bench-rules here"
node -e '
const fs = require("fs");
const load = p => { const s = fs.readFileSync(p, "utf8"); return JSON.parse(s.slice(s.indexOf("{"))); };
const strip = x => Array.isArray(x) ? x.map(strip) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).filter(([k]) => k !== "date" && !/usPer|ms|seconds|time/i.test(k)).map(([k, v]) => [k, strip(v)])) : x;
process.exit(JSON.stringify(strip(load(process.argv[1]))) === JSON.stringify(strip(load(process.argv[2]))) ? 0 : 1);
' "$W/bench-fresh.json" "$W/bench-here.json" || fail "the rules benchmark differs in the fresh copy"
say "benchmark: the rules benchmark is identical in the fresh copy (apart from date and timing)"
say "PASS: a stranger's first run works"
