#!/bin/sh
# Benchmark Book, performance family. One command, one output folder; run it on a quiet Mac (nothing else building or testing).
#   sh scripts/bench-book-perf.sh <output folder> [--smoke]
# Each step writes its own file; before each step the load average and free memory are recorded in <step>.machine.txt; summary.txt at the end.
# Uses only the local model server on 127.0.0.1:11434, a fake model server on a port the system picks, and ports 4890 to 4899.
# --smoke shrinks every step to prove the runner works; its numbers are not results.
OUT="$1"; SMOKE=0
[ -z "$OUT" ] && { echo "usage: sh scripts/bench-book-perf.sh <output folder> [--smoke]"; exit 2; }
[ "$2" = "--smoke" ] && SMOKE=1
cd "$(dirname "$0")/.." || exit 1
mkdir -p "$OUT"
S="$OUT/summary.txt"
: > "$S"
if [ "$SMOKE" = 1 ]; then
  A="--sizes 50 --calls 10 --asks 3"; B="--sizes 50,100 --calls 10"; BL="--sizes 150 --calls 10"; E="--models embeddinggemma:300m-qat-q8_0 --notes 100 --sentences 100"; T="--set v8"; R=2
else
  A="--sizes 200,2000 --calls 60 --asks 10"; B="--sizes 200,2000 --calls 60"; BL="--sizes 20000 --calls 60"; E="--models embeddinggemma:300m-qat-q8_0,mxbai-embed-large:latest --notes 2000 --sentences 2000"; T="--set v8"; R=5
fi
echo "Benchmark Book performance run $(date '+%Y-%m-%d %H:%M:%S') commit $(git rev-parse --short HEAD) smoke=$SMOKE" | tee -a "$S"
step() { # name, command...
  name="$1"; shift
  {
    echo "--- before $name: $(date '+%H:%M:%S')"; uptime
    vm_stat | awk '/page size/ {ps=$8} /Pages free/ {f=$3} /Pages inactive/ {i=$3} END {printf "free+inactive pages %d (%.1f GiB at %d bytes per page)\n", f+i, (f+i)*ps/2^30, ps}'
  } > "$OUT/$name.machine.txt"
  t0=$(date +%s)
  "$@" > "$OUT/$name.txt" 2>&1
  rc=$?
  t1=$(date +%s)
  { echo "--- after $name: $(date '+%H:%M:%S')"; uptime; } >> "$OUT/$name.machine.txt"
  echo "" >> "$S"
  echo "== $name: exit $rc, $((t1 - t0)) s, $(sed -n 2p "$OUT/$name.machine.txt")" >> "$S"
  tail -n 14 "$OUT/$name.txt" | cut -c1-300 >> "$S"
}
step 1-app-search-real npx tsx scripts/bench-book-app-search-real.ts $A --out "$OUT/1-app-search-real.json"
step 2-search-fake-model npx tsx scripts/bench-search.ts $B
step 3-embed-latency npx tsx scripts/bench-embed-latency.ts $E
# 4. sorting cost per sentence, the embedder pair, cold then warm (one process per cell)
step 4a-sort-one-cold npx tsx scripts/bench-tag-pair-cost.ts --rule one --state cold $T
step 4b-sort-one-warm npx tsx scripts/bench-tag-pair-cost.ts --rule one --state warm $T
step 4c-sort-two-cold npx tsx scripts/bench-tag-pair-cost.ts --rule two --state cold $T
step 4d-sort-two-warm npx tsx scripts/bench-tag-pair-cost.ts --rule two --state warm $T
# 5. Guard overhead: the page's check time, and the proxy's check speed against the frozen old one
step 5a-guard-page npx tsx scripts/bench-guard-playground.ts
step 5b-guard-checks npx vitest run tests/guard-speed.test.ts --reporter verbose
# 6. start of `shrugbit serve` to its first healthy answer
step 6-startup npx tsx scripts/bench-book-startup.ts --runs $R
# 7. the 20,000-note size last, so that a slow build cannot hold up the steps above (2,000 notes build in about 22 s; 20,000 is expected at 4 to 30 minutes)
step 7-search-fake-model-large npx tsx scripts/bench-search.ts $BL
echo "" >> "$S"; echo "finished $(date '+%Y-%m-%d %H:%M:%S')" | tee -a "$S"
