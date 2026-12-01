#!/bin/sh
# The determinism matrix: the whole test suite under conditions a default run never sees. A test that passes only in
# this computer's time zone, only in alphabetical order, or only on a quiet machine is a test that will fail for
# someone else. Each cell is a full run; a cell passes only if every test passes.
#
# Usage: sh scripts/determinism-matrix.sh [out-dir] [--one-at-a-time]
# Writes one log per cell and a summary (summary.txt). Exit code 1 if any cell failed.
#
# Two layouts of the same levels (2026-11-16):
#   default           a covering layout: every level of every factor (six time zones, the German locale, three shuffled
#                     file orders, two shuffled test orders, one worker) still gets a full run of the suite, but a cell
#                     carries one level of several factors at once. 8 full runs where one factor at a time needs 15
#                     (measured in gate round 46: 12,929 s for the 15), and levels now meet each other, which one factor
#                     at a time never tests. When a cell fails, the files that failed are run again under each of that
#                     cell's levels alone, and the summary says which level breaks them.
#   --one-at-a-time   the 15 cells as before: one factor moved per cell.
# No level was dropped: tests/determinism-matrix.test.ts fails if the two layouts ever name different levels.
set -u
cd "$(dirname "$0")/.."
OUT=./determinism-results
MODE=covering
for a in "$@"; do case "$a" in --one-at-a-time) MODE=one-at-a-time ;; *) OUT="$a" ;; esac; done
mkdir -p "$OUT"
: > "$OUT/summary.txt"
fail=0

V="npx vitest run --reporter=dot"
# The levels, each named once. A level is words for env(1): settings first, then the command or its extra arguments.
TZ_UTC="TZ=UTC"
TZ_KOLKATA="TZ=Asia/Kolkata"
TZ_AUCKLAND="TZ=Pacific/Auckland"
TZ_NEW_YORK="TZ=America/New_York"
TZ_KIRITIMATI="TZ=Pacific/Kiritimati"
TZ_PAGO_PAGO="TZ=Pacific/Pago_Pago"
LOCALE_DE="LANG=de_DE.UTF-8 LC_ALL=de_DE.UTF-8"
# Files in a shuffled order: no file may depend on another having run first.
FILES_1234="--sequence.shuffle.files --sequence.seed=1234"
FILES_99="--sequence.shuffle.files --sequence.seed=99"
FILES_4242="--sequence.shuffle.files --sequence.seed=4242"
# Tests shuffled inside every file: only the steps of known journeys (tests/helpers/journeys.json) may break.
ORDER_1234="node scripts/order-check.mjs --seed 1234"
ORDER_99="node scripts/order-check.mjs --seed 99"
ONE_WORKER="--pool=forks --poolOptions.forks.singleFork=true"

cell() {
  name="$1"; shift
  start=$(date +%s)
  env "$@" > "$OUT/$name.log" 2>&1
  code=$?
  secs=$(( $(date +%s) - start ))
  tests=$(grep -E '^ +Tests |tests; .* known journeys' "$OUT/$name.log" | tail -1 | sed 's/^ *//')
  if [ $code -eq 0 ]; then status=pass; else status=FAIL; fail=1; fi
  printf '%-44s %-5s %4ss  %s\n' "$name" "$status" "$secs" "$tests" | tee -a "$OUT/summary.txt"
  return $code
}

# After a failed covering cell: the files that failed, run again under one level at a time, so the summary names the level.
# usage: blame <cell name> <label> <env words and command for that one level> ...
failed_files() { grep -oE 'tests/[A-Za-z0-9_./-]+\.test\.ts' "$OUT/$1.log" | sort -u | head -40 | tr '\n' ' '; }
blame() {
  from="$1"; label="$2"; shift 2
  files=$(failed_files "$from")
  [ -n "$files" ] || { printf '    %-40s no failed file named in the log\n' "$label" | tee -a "$OUT/summary.txt"; return; }
  # shellcheck disable=SC2086
  if env "$@" $files > "$OUT/$from.blame-$label.log" 2>&1; then r=pass; else r=FAIL; fi
  printf '    %-40s %s (the files that failed in %s, this level alone)\n' "$label" "$r" "$from" | tee -a "$OUT/summary.txt"
}

if [ "$MODE" = one-at-a-time ]; then
  cell default-1 $V
  for z in "utc $TZ_UTC" "kolkata $TZ_KOLKATA" "auckland $TZ_AUCKLAND" "new-york $TZ_NEW_YORK" "kiritimati-+14 $TZ_KIRITIMATI" "pago-pago--11 $TZ_PAGO_PAGO"; do
    # shellcheck disable=SC2086
    set -- $z; n="$1"; shift; cell "tz-$n" "$@" $V
  done
  cell locale-de $LOCALE_DE $V
  cell files-shuffled-1234 $V $FILES_1234
  cell files-shuffled-99 $V $FILES_99
  cell files-shuffled-4242 $V $FILES_4242
  cell order-check-1234 $ORDER_1234
  cell order-check-99 $ORDER_99
  cell one-worker $V $ONE_WORKER
  cell default-2 $V
  exit $fail
fi

cell default-1 $V
cell tz-utc+locale-de+files-shuffled-1234 $TZ_UTC $LOCALE_DE $V $FILES_1234 || {
  blame tz-utc+locale-de+files-shuffled-1234 default $V; blame tz-utc+locale-de+files-shuffled-1234 tz-utc $TZ_UTC $V
  blame tz-utc+locale-de+files-shuffled-1234 locale-de $LOCALE_DE $V; }
cell tz-kolkata+files-shuffled-99 $TZ_KOLKATA $V $FILES_99 || {
  blame tz-kolkata+files-shuffled-99 default $V; blame tz-kolkata+files-shuffled-99 tz-kolkata $TZ_KOLKATA $V; }
cell tz-auckland+locale-de+files-shuffled-4242 $TZ_AUCKLAND $LOCALE_DE $V $FILES_4242 || {
  blame tz-auckland+locale-de+files-shuffled-4242 default $V; blame tz-auckland+locale-de+files-shuffled-4242 tz-auckland $TZ_AUCKLAND $V
  blame tz-auckland+locale-de+files-shuffled-4242 locale-de $LOCALE_DE $V; }
cell tz-new-york+order-check-1234 $TZ_NEW_YORK $ORDER_1234 || {
  blame tz-new-york+order-check-1234 default $V; blame tz-new-york+order-check-1234 tz-new-york $TZ_NEW_YORK $V
  blame tz-new-york+order-check-1234 tests-shuffled-1234 $V --sequence.shuffle.tests --sequence.seed=1234; }
cell tz-kiritimati-+14+locale-de+order-check-99 $TZ_KIRITIMATI $LOCALE_DE $ORDER_99 || {
  blame tz-kiritimati-+14+locale-de+order-check-99 default $V; blame tz-kiritimati-+14+locale-de+order-check-99 tz-kiritimati-+14 $TZ_KIRITIMATI $V
  blame tz-kiritimati-+14+locale-de+order-check-99 locale-de $LOCALE_DE $V
  blame tz-kiritimati-+14+locale-de+order-check-99 tests-shuffled-99 $V --sequence.shuffle.tests --sequence.seed=99; }
cell tz-pago-pago--11+one-worker $TZ_PAGO_PAGO $V $ONE_WORKER || {
  blame tz-pago-pago--11+one-worker default $V; blame tz-pago-pago--11+one-worker tz-pago-pago--11 $TZ_PAGO_PAGO $V
  blame tz-pago-pago--11+one-worker one-worker $V $ONE_WORKER; }
cell default-2 $V
exit $fail
