#!/bin/sh
# Every release gate, in order, each logged with its exit code and its time. Moved into the repository on 2026-10-28 from
# the maintainer's runner (run-gates-life.sh), so that it runs from any checkout and names no folder on anyone's computer.
#
#   sh scripts/gates.sh --out <folder> [--quick]        or        npm run gates -- --out <folder> [--quick]
#
# It runs from the checkout it sits in, whatever the current folder. Each gate writes <folder>/<gate>.log, and
# <folder>/SUMMARY.txt gets one line per gate ("suite: exit 0 in 312 s"), then the overall result.
# Exit 0: every gate that ran exited 0. Exit 1: at least one did not. Exit 2: refused (usage, battery without --on-battery or under 60%, lid, not a checkout).
#
# Power guard (2026-10-10): round 9 lost a cell when the lid closed on battery at 1% and the Mac slept for 27 minutes. A run
# is refused unless the Mac is on mains power with its lid open, and the whole run is kept awake by caffeinate.
#
# Sized to the machine (T43, 2026-11-12): scripts/gate-prep.sh counts the cores other work is using and the suite gets the rest minus
# one (never fewer than 2), instead of waiting for an empty Mac (on a shared Mac that never comes). A round is refused when another
# test or gate run is going, or something already listens on a port a gate needs. SUMMARY.txt records cores, busy, workers, load,
# power and a hash of the changed files at the start and the end: a round whose tree moved while it ran is marked invalid.
#
# Two settings come only from the environment of whoever runs it, never from this file:
#   TMPDIR          where the tests make their temporary folders
#   SHRUGBIT_REAL_FS   the official filesystem server's dist/index.js; tests/guard-real-fs.test.ts runs only when it is set
#
# SHRUGBIT_GATES_POWER=battery makes the power check report battery, for this script's own test (tests/gates-script.test.ts).
# It can only refuse a run: no value of it skips the check.

usage() {
  cat <<'EOF'
Usage: sh scripts/gates.sh --out <folder> [--quick]
       npm run gates -- --out <folder> [--quick]
       sh scripts/gates.sh --out <folder> --dry-run

Runs every release gate in order. Writes <folder>/SUMMARY.txt and one log per gate.
A folder outside the checkout keeps the logs out of git status (for example ../shrugbit-runs/gates/round-22).

  --out <folder>  where SUMMARY.txt and the logs go (required; made if missing)
  --quick         skip the slow gates: crash-points, determinism, reproducible, stress-quick, fresh-install
  --on-battery    allow a run on battery when it holds at least 60% (the level at start and end is recorded)
  --dry-run       run the guards and write the machine facts to SUMMARY.txt, then stop: no gate runs
  --help          show this

Refused (exit 2) on battery power or with the lid closed. Exit 1 if any gate fails, 0 if every gate that ran passed.
EOF
}

OUT=
QUICK=
DRY=
BATT=
while [ $# -gt 0 ]; do
  case $1 in
    --out)
      if [ $# -lt 2 ]; then echo "gates: --out needs a folder" >&2; usage >&2; exit 2; fi
      case $2 in ''|-*) echo "gates: --out needs a folder" >&2; usage >&2; exit 2 ;; esac
      OUT=$2; shift 2 ;;
    --quick) QUICK=1; shift ;;
    --dry-run) DRY=1; shift ;;
    --on-battery) BATT=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "gates: unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done
if [ -z "$OUT" ]; then echo "gates: --out <folder> is required" >&2; usage >&2; exit 2; fi

# A relative --out is taken from the folder the command was typed in, before moving to the checkout.
case $OUT in /*) ;; *) OUT=$PWD/$OUT ;; esac
ROOT=$(cd "$(dirname "$0")/.." && pwd) || exit 2
cd "$ROOT" || exit 2
mkdir -p "$OUT" || { echo "gates: cannot make $OUT" >&2; exit 2; }
S=$OUT/SUMMARY.txt

refuse() { echo "refused $(date '+%F %T'): $1" | tee "$S" >&2; exit 2; }

# --on-battery (2026-11-18, the owner's choice not to plug in): a round may run on battery only when the battery holds at least
# 60% at the start (a full round takes about two hours); the level at the start and at the end goes into SUMMARY.txt, the lid
# must still be open and caffeinate still keeps the Mac awake, and any sleep during the round is still reported below.
# SHRUGBIT_GATES_BATTERY sets the level for this script's own test only.
battery_pct() { if [ -n "${SHRUGBIT_GATES_BATTERY:-}" ]; then echo "$SHRUGBIT_GATES_BATTERY"; else pmset -g batt 2>/dev/null | grep -o '[0-9]*%' | head -1 | tr -d '%'; fi; }
ON_BATT=
if [ "${SHRUGBIT_GATES_POWER:-}" = battery ]; then ON_BATT=1
else
  command -v pmset >/dev/null 2>&1 || refuse "cannot tell whether this computer is on mains power (no pmset); this runner is made for a Mac"
  pmset -g batt 2>/dev/null | grep -q "AC Power" || ON_BATT=1
fi
if [ -n "$ON_BATT" ]; then
  [ -n "$BATT" ] || refuse "on battery; plug in and run again (or add --on-battery to run on a battery that holds at least 60%)"
  B0=$(battery_pct)
  case "$B0" in ''|*[!0-9]*) refuse "on battery and the battery level cannot be read; plug in and run again" ;; esac
  [ "$B0" -ge 60 ] || refuse "on battery at $B0%; --on-battery needs at least 60%; plug in or charge first"
fi
if ioreg -r -k AppleClamshellState -d 4 2>/dev/null | grep -q '"AppleClamshellState" = Yes'; then refuse "lid closed; open it and run again"; fi
grep -q '"name": "shrugbit"' package.json 2>/dev/null || refuse "$ROOT is not a Shrugbit checkout (no package.json named shrugbit)"
command -v caffeinate >/dev/null 2>&1 || refuse "caffeinate is missing, so the Mac could sleep during the run"
# Awake for exactly as long as this script runs: caffeinate ends when this process does, however it ends.
caffeinate -dims -w $$ >/dev/null 2>&1 &

# The machine, as a fact in the summary and as the size of the suite. Another run or an occupied gate port refuses the round.
PREP=$(SHRUGBIT_GATES_SELF=$$ sh "$ROOT/scripts/gate-prep.sh") || refuse "gate-prep.sh failed"
prep() { printf '%s\n' "$PREP" | sed -n "s/^$1=//p"; }
OTHER=$(prep other_runs); LISTEN=$(prep listeners)
if [ "$OTHER" != none ]; then refuse "another run is going on this Mac ($OTHER); two heavy runs spoil each other's timings"; fi
if [ "$LISTEN" != none ]; then refuse "something already listens on port $LISTEN, which a gate needs"; fi
WORKERS=$(prep workers); TREE0=$(prep tree)
case $WORKERS in ''|*[!0-9]*) refuse "gate-prep.sh gave no worker count" ;; esac

START=$(date '+%F %T')
COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo unknown)
DIRTY=$(git status --short 2>/dev/null | wc -l | tr -d ' ')
{
  echo "commit $COMMIT $DIRTY uncommitted, started $START${QUICK:+ (quick: crash-points, determinism, reproducible, stress-quick and fresh-install skipped)}"
  if [ -n "${SHRUGBIT_REAL_FS:-}" ]; then echo "SHRUGBIT_REAL_FS: set"; else echo "SHRUGBIT_REAL_FS: not set, so the suite skips tests/guard-real-fs.test.ts (the official filesystem server cells)"; fi
  echo "TMPDIR: ${TMPDIR:-not set (the system default)}"
  echo "machine: cores $(prep cores), busy $(prep busy) ($(prep busy_names)), suite workers $WORKERS, power $(prep power), load at start $(prep load)"
  echo "tree at start: $TREE0"
  [ -n "$ON_BATT" ] && echo "power: on battery, $B0% at the start (--on-battery)"
} | tee "$S"

if [ -n "$DRY" ]; then echo "dry run: the guards and the machine facts only; no gate was run" | tee -a "$S"; exit 0; fi

RAN=0
PASSED=0
FAILED=
gate() {
  name=$1; shift
  s=$(date +%s)
  "$@" > "$OUT/$name.log" 2>&1 </dev/null
  c=$?
  echo "$name: exit $c in $(( $(date +%s) - s )) s" | tee -a "$S"
  RAN=$((RAN + 1))
  if [ "$c" -eq 0 ]; then PASSED=$((PASSED + 1)); else FAILED="$FAILED $name"; fi
}
# The slow gates: skipped by --quick, and SUMMARY.txt says so, so a skipped gate never reads as passed.
slow() { if [ -n "$QUICK" ]; then echo "$1: skipped (--quick)" | tee -a "$S"; else gate "$@"; fi; }

# The real-chip tests (tests/touchid.test.ts, "the real Secure Enclave on this Mac") need the Mac helper. A clean copy has none, so
# until 2026-11-06 no round ran them. Built here from its source, unsigned, into build/ (ignored by git); nothing is installed.
if [ "$(uname)" = Darwin ] && command -v swiftc >/dev/null 2>&1; then
  mkdir -p build/mac
  if swiftc -swift-version 5 -O -o build/mac/shrugbit-touchid mac/shrugbit-touchid.swift > "$OUT/mac-helper.log" 2>&1; then echo "mac helper: built from mac/shrugbit-touchid.swift" | tee -a "$S"
  else echo "mac helper: could not be built (mac-helper.log), so the real-chip tests are skipped" | tee -a "$S"; fi
else echo "mac helper: not built (not a Mac, or no swiftc), so the real-chip tests are skipped" | tee -a "$S"; fi

gate types ./node_modules/.bin/tsc --noEmit -p .
# The timing and speed-limit files (tests/timing-lane.txt) are left out of the parallel suite and run alone as the LAST gate,
# "timing", once load is under 7 (2026-11-27, round 72: four of them failed only from the round's own load). A round script that
# runs other suites beside this one sets SHRUGBIT_TIMING_DEFER=1 and runs scripts/timing-lane.sh itself after everything ends;
# then this summary says "timing: skipped", so the evidence file lists it as skipped, never as passed.
gate suite env SHRUGBIT_TIMING_LANE=exclude ./node_modules/.bin/vitest run --maxWorkers="$WORKERS" --minWorkers=1
# Whether they ran: the chip makes keys only while the Mac is unlocked, so on a locked Mac they are skipped, and this line says so.
chip=$(grep -E 'tests/touchid\.test\.ts \(' "$OUT/suite.log" | head -1 | sed 's/^[^t]*//')
case "$chip" in
  '') echo "real-chip tests: not found in the suite log" ;;
  *skipped*) echo "real-chip tests: skipped ($chip); the chip makes keys only while the Mac is unlocked" ;;
  *) echo "real-chip tests: ran ($chip)" ;;
esac | tee -a "$S"
gate sim ./node_modules/.bin/tsx scripts/sim-apps.ts --sentences 20 --out "$OUT/sim.json"
gate crash-self-check ./node_modules/.bin/tsx scripts/crash-test.ts --self-check
slow crash-points ./node_modules/.bin/tsx scripts/crash-test.ts --points --depth 15
gate life ./node_modules/.bin/tsx scripts/sim-life.ts --days 15 --seed 3001 --out "$OUT/life.json"
slow determinism sh scripts/determinism-matrix.sh "$OUT/determinism"
gate license node scripts/license-check.mjs
gate audit npm audit --omit=dev
gate conformance ./node_modules/.bin/tsx scripts/conformance.ts --strict   # every rule of the spec has a test proven able to fail (2026-10-27)
slow conformance-prove ./node_modules/.bin/tsx scripts/conformance.ts --prove   # every recorded mutation made again on this commit and caught by its test: the map's 'proven' was a record from 2026-10-27 and a test rewritten later stopped catching S3-11 (2026-11-21)
slow reproducible sh scripts/reproducible-build-check.sh   # two clean builds, byte for byte (2026-10-27)
slow stress-quick node --import tsx scripts/stress/run-all.ts --quick   # load, races, chaos, kill -9, about 4 minutes (2026-10-27)
slow fresh-install sh scripts/fresh-install-check.sh 3961   # a stranger's first run (2026-10-22)
gate demo-journey ./node_modules/.bin/tsx scripts/demo-journey.ts --port 3930 --out "$OUT/journey"   # the demo as a proof (2026-10-27)
if [ "${SHRUGBIT_TIMING_DEFER:-}" = 1 ]; then echo "timing: skipped (deferred: the round runs scripts/timing-lane.sh alone after every other gate and cell)" | tee -a "$S"
else gate timing sh scripts/timing-lane.sh "$OUT/timing"; fi   # alone, last, load under 7; fails on a failed, skipped or empty run

echo "finished $(date '+%F %T'), load at end $(uptime | sed 's/.*load averages*: *//')" | tee -a "$S"
[ -n "$ON_BATT" ] && echo "power: on battery, $(battery_pct)% at the end" | tee -a "$S"
TREE1=$(sh "$ROOT/scripts/gate-prep.sh" --tree-only)
if [ "$TREE1" = "$TREE0" ]; then echo "tree at end: $TREE1 (unchanged)" | tee -a "$S"
else echo "tree at end: $TREE1 (CHANGED during the round from $TREE0: this is not a round of any one commit)" | tee -a "$S"; FAILED="$FAILED tree-changed"; fi
# Any sleep during the round, from the power log (a gate that failed across a sleep is environmental only if this says so).
echo "sleeps during the round: $(pmset -g log | awk -v s="$START" 'substr($0,1,19) >= s && /Entering Sleep/' | wc -l | tr -d ' ')" | tee -a "$S"
if [ -z "$FAILED" ]; then
  echo "overall: PASS, $PASSED of $RAN gates that ran exited 0${QUICK:+; 5 slow gates skipped by --quick}" | tee -a "$S"
  exit 0
fi
echo "overall: FAIL, $PASSED of $RAN gates that ran exited 0; failed:$FAILED" | tee -a "$S"
exit 1
