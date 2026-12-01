#!/bin/sh
# Machine facts for a gate round or a suite run (T43, 2026-11-12). Prints key=value lines and changes nothing.
#
#   cores        logical cores on this Mac
#   busy         the larger of: processes above 50% CPU, and the cores' worth of CPU in use across the whole machine (the idle share),
#                both from a second sample of top, so a spike that is over does not count. A high estimate on purpose: it counts the
#                antivirus extension and the window server too.
#   workers      what a test run should use: cores - busy - 1, never below 2. The rule replaced "wait until the load is under 5"
#                (2026-11-12): on a shared Mac another project's jobs hold the load at 6 to 8 all day, and a run that waits for
#                an empty machine never starts. SHRUGBIT_GATES_BUSY can only RAISE the busy count (fewer workers), never lower it.
#   load         the three load averages
#   busy_names   up to six process names (names only, never command lines or paths)
#   power        AC, battery or unknown
#   other_runs   "none", or the kinds of test or gate run already going on this Mac (vitest, gates, determinism)
#   listeners    "none", or which of the ports the gates use (3930 demo-journey, 3961 fresh-install) already have a listener
#   tree         a short hash of the list of changed files in this checkout and of their contents' sizes and times, so a round
#                can say whether the tree moved while it ran (a round on a tree being edited is not a round of any commit)
#   sleeps       "n/a" here; gates.sh counts sleeps from the power log for the span of its own round
#
# Usage: sh scripts/gate-prep.sh [--tree-only]
ROOT=$(cd "$(dirname "$0")/.." && pwd) || exit 2
cd "$ROOT" || exit 2

tree() {
  { git rev-parse HEAD 2>/dev/null
    git status --short 2>/dev/null | grep -v 'node_modules' | awk '{print $2}' | sort | while read -r f; do
      [ -f "$f" ] && { if [ "$(uname)" = Darwin ]; then stat -f '%N %z %m' "$f"; else stat -c '%n %s %Y' "$f"; fi; } 2>/dev/null
    done
  } | shasum -a 256 | cut -c1-12
}
if [ "${1:-}" = "--tree-only" ]; then tree; exit 0; fi

CORES=$(sysctl -n hw.ncpu 2>/dev/null || echo 4)
# Second sample of top: the first is the average since boot. Columns: command, cpu.
TOP=$(top -l 2 -s 1 -n 40 -o cpu -stats command,cpu 2>/dev/null)
SAMPLE=$(printf '%s\n' "$TOP" | awk '/^COMMAND/ {b++; next} b==2 && NF>=2 && $NF+0>50 {print $1}')
BUSY=$(printf '%s\n' "$SAMPLE" | grep -c .)
# Many medium processes use cores too: the whole machine's idle share (second sample) gives the other count. The larger one wins.
IDLE=$(printf '%s\n' "$TOP" | sed -n 's/.*CPU usage:.* \([0-9.]*\)% idle.*/\1/p' | tail -1)
if [ -n "$IDLE" ]; then BUSY2=$(awk -v c="$CORES" -v i="$IDLE" 'BEGIN{printf "%d", c*(100-i)/100 + 0.5}'); [ "$BUSY2" -gt "$BUSY" ] && BUSY=$BUSY2; fi
if [ -n "${SHRUGBIT_GATES_BUSY:-}" ] && [ "$SHRUGBIT_GATES_BUSY" -gt "$BUSY" ] 2>/dev/null; then BUSY=$SHRUGBIT_GATES_BUSY; fi
W=$((CORES - BUSY - 1)); [ "$W" -lt 2 ] && W=2
NAMES=$(printf '%s\n' "$SAMPLE" | head -6 | tr '\n' ',' | sed 's/,$//')

echo "cores=$CORES"
echo "busy=$BUSY"
echo "workers=$W"
echo "load=$(uptime | sed 's/.*load averages*: *//')"
echo "busy_names=${NAMES:-none}"
if [ "${SHRUGBIT_GATES_POWER:-}" = battery ]; then echo "power=battery"
elif pmset -g batt 2>/dev/null | grep -q "AC Power"; then echo "power=AC"
elif command -v pmset >/dev/null 2>&1; then echo "power=battery"
else echo "power=unknown"; fi

# Another test or gate run. A run this script belongs to (it can be started by one: the tests of this script, a round that calls it)
# is not "another": every ancestor of this process is left out, and SHRUGBIT_GATES_SELF names the caller's pid as well.
ANC=" $$ $PPID ${SHRUGBIT_GATES_SELF:-0}"
p=$PPID
while [ -n "$p" ] && [ "$p" -gt 1 ] 2>/dev/null; do ANC="$ANC $p"; p=$(ps -o ppid= -p "$p" 2>/dev/null | tr -d ' '); done
# A process counts only if it IS a test or gate run: its program (first word) is node, npm or npx for a test run and sh or bash for a gate
# round, not a shell wrapper that merely has the words in its command line (a person's or a tool's `cd ... && npx vitest run ...`).
others() { # $1 = pattern, $2 = the programs that count, as a case list
  pgrep -f "$1" 2>/dev/null | while read -r pid; do
    case "$ANC " in *" $pid "*) continue ;; esac
    cmd=$(ps -o command= -p "$pid" 2>/dev/null); [ -n "$cmd" ] || continue
    set -- $cmd; base=${1##*/}
    case "$base" in
      node|npm|npx) [ "$KIND" = test ] || continue ;;
      sh|bash) [ "$KIND" = gate ] || continue ;;
      *) continue ;;
    esac
    echo "$pid"; [ -n "${SHRUGBIT_GATES_DEBUG:-}" ] && echo "$KIND matched $pid: $(printf '%s' "$cmd" | cut -c1-80)" >> "$SHRUGBIT_GATES_DEBUG"
  done | grep -c '^[0-9]'
}
OTHER=""
KIND=test; [ "$(others 'vitest run')" -gt 0 ] && OTHER="$OTHER vitest"
KIND=gate; [ "$(others 'scripts/gates.sh')" -gt 0 ] && OTHER="$OTHER gates"
KIND=gate; [ "$(others 'determinism-matrix')" -gt 0 ] && OTHER="$OTHER determinism"
[ -n "${SHRUGBIT_GATES_FAKE_RUNNING:-}" ] && OTHER="$OTHER fake"
echo "other_runs=$(printf '%s' "${OTHER:-none}" | sed 's/^ //; s/ /,/g')"

LIS=""
for p in 3930 3961; do lsof -iTCP:$p -sTCP:LISTEN -n -P >/dev/null 2>&1 && LIS="$LIS $p"; done
echo "listeners=$(printf '%s' "${LIS:-none}" | sed 's/^ //; s/ /,/g')"
echo "tree=$(tree)"
