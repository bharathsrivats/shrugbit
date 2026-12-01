#!/bin/sh
# The timing lane of a release round (2026-11-27, a working note kept outside this repository lever 1).
#
#   sh scripts/timing-lane.sh <out-folder>
#
# Runs the files in tests/timing-lane.txt ALONE: one worker, one file at a time, only once no other vitest runs on this Mac and
# the one-minute load is under SHRUGBIT_TIMING_MAX_LOAD (default 7, the limit ask-oracle-timing.test.ts already uses). Assertions,
# bounds and sample sizes are the tests' own; nothing here changes them. Round 72 showed four of these failing only because the
# main suite and a second whole suite ran beside them (load 14.96 at the end).
#
# Exit 0 only when ALL of: vitest exited 0; every listed file ran and passed; at least one test passed; no test was skipped or
# todo; and no cell printed TIMING NOT DONE. Anything else, including a missing list, a missing file, a load that never fell
# under the limit within SHRUGBIT_TIMING_WAIT_S (default 3600 s), or no JSON report, is exit 1. <out-folder>/VERDICT.txt says why.
set -u
OUT=${1:?usage: sh scripts/timing-lane.sh <out-folder>}
mkdir -p "$OUT" || exit 1
OUT=$(cd "$OUT" && pwd)
ROOT=$(cd "$(dirname "$0")/.." && pwd) || exit 1
cd "$ROOT" || exit 1
V=$OUT/VERDICT.txt
LIST=${SHRUGBIT_TIMING_LIST:-tests/timing-lane.txt}
MAXLOAD=${SHRUGBIT_TIMING_MAX_LOAD:-7}
WAITMAX=${SHRUGBIT_TIMING_WAIT_S:-3600}
fail() { echo "timing: FAIL, $1" | tee "$V"; exit 1; }

[ -f "$LIST" ] || fail "no list at $LIST"
FILES=$(grep -v '^[[:space:]]*#' "$LIST" | grep -v '^[[:space:]]*$')
N=$(printf '%s\n' "$FILES" | grep -c .)
[ "$N" -ge 1 ] || fail "the list $LIST names no file"
for f in $FILES; do [ -f "$f" ] || fail "listed file missing: $f"; done

load1() { sysctl -n vm.loadavg 2>/dev/null | awk '{print $2}'; }
others() { pgrep -f 'node.*vitest' 2>/dev/null | tr '\n' ' '; }
W0=$(date +%s)
while :; do
  L=$(load1); O=$(others)
  [ -n "$L" ] || fail "the load cannot be read"
  if [ -z "$O" ] && awk -v l="$L" -v m="$MAXLOAD" 'BEGIN { exit !(l < m) }'; then break; fi
  [ $(( $(date +%s) - W0 )) -lt "$WAITMAX" ] || fail "not quiet within $WAITMAX s (load $L, other vitest: ${O:-none})"
  sleep 15
done
WAITED=$(( $(date +%s) - W0 ))

rm -f "$OUT/timing.json"
S0=$(date +%s)
# The variable is cleared here: with SHRUGBIT_TIMING_LANE=exclude inherited, the config would leave out the very files named.
env -u SHRUGBIT_TIMING_LANE ./node_modules/.bin/vitest run --maxWorkers=1 --minWorkers=1 --no-file-parallelism \
  --reporter=default --reporter=json --outputFile.json="$OUT/timing.json" $FILES > "$OUT/timing-run.log" 2>&1 </dev/null
C=$?
SECS=$(( $(date +%s) - S0 ))
L1=$(load1)
[ -s "$OUT/timing.json" ] || fail "vitest exit $C and no JSON report (timing-run.log)"
NOTDONE=$(grep -c 'TIMING NOT DONE' "$OUT/timing-run.log")
node -e '
const fs = require("fs");
const [json, code, list, notDone, waited, secs, l0, l1] = process.argv.slice(1);
const r = JSON.parse(fs.readFileSync(json, "utf8"));
const want = list.split("\n").filter(Boolean);
const ran = new Map(r.testResults.map(t => [require("path").relative(process.cwd(), t.name), t.status]));
const bad = [];
if (Number(code) !== 0) bad.push("vitest exit " + code);
for (const f of want) { const s = ran.get(f); if (s !== "passed") bad.push(f + " " + (s || "did not run")); }
if (r.numPassedTests < 1) bad.push("0 tests passed");
if (r.numFailedTests > 0) bad.push(r.numFailedTests + " failed");
if (r.numPendingTests + r.numTodoTests > 0) bad.push((r.numPendingTests + r.numTodoTests) + " skipped or todo");
if (Number(notDone) > 0) bad.push(notDone + " TIMING NOT DONE");
const facts = `files ${ran.size} of ${want.length}, tests ${r.numPassedTests} passed of ${r.numTotalTests}, ${secs} s alone, waited ${waited} s, load ${l0} at start and ${l1} at end`;
console.log(bad.length ? "timing: FAIL, " + bad.join("; ") + "; " + facts : "timing: PASS, " + facts);
process.exit(bad.length ? 1 : 0);
' "$OUT/timing.json" "$C" "$FILES" "$NOTDONE" "$WAITED" "$SECS" "$L" "$L1" | tee "$V"
exit $(grep -q '^timing: PASS' "$V" && echo 0 || echo 1)
