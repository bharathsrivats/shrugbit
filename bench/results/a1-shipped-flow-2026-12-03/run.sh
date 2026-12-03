#!/bin/sh
# Gate A1 in the shipped flow (PREREG.md): sets v12a, v12b, v12c, run once each in this order. One heavy job, under the shared lease.
# DRY=1 prints the commands instead of running them.
set -e
D=$(cd "$(dirname "$0")" && pwd); R="$D/../../.."
H="$D/../helper-tune-2026-12-02"
X=""; [ -n "$DRY" ] && X="echo"
cd "$R"
export CI=1 HELPER_DATA="$D"
for S in ${SETS:-v12a v12b v12c}; do
  if [ -f "$D/raw2/$S-qwen3-14b-second.json" ]; then echo "$S already run; not run again"; continue; fi
  date
  # 1. The sorter's sweep, the v11 blind run's command with only the set changed.
  if [ ! -f "$D/probe-$S.json" ]; then
    $X npx tsx scripts/bench-tags-run.ts --set $S --mode custom --flow later --area auto --quiet --strictness strict --embed embeddinggemma:300m-qat-q8_0 --embed-cache "${TMPDIR:-/tmp}/embed-cache-$S.json" --probe "$D/probe-$S.json" > "$D/sweep-$S.log" 2>&1
  fi
  $X python3 "$H/make-waiting.py" $S "$D/probe-$S.json" "$D"
  # 3. The locked tags, written down from the sweep log before the helper runs.
  [ -z "$X" ] && python3 -c "import re,sys;l=open(sys.argv[1]).read();print(sys.argv[2],'locked (never offered):',' '.join(sorted({k for k,a in re.findall(r'\b([a-z0-9]+)=([a-z]+)/',l) if a in ('health','money','identity','beliefs')})) or 'none')" "$D/sweep-$S.log" $S >> "$D/locked.txt"
  # 2. The helper on qwen3:14b: first guess for every waiting sentence, then the second guess where the first was turned down.
  $X python3 "$H/tune.py" $S qwen3:14b verify+strict+title
  $X python3 "$H/tune2.py" $S qwen3:14b second "$D/raw/$S-qwen3-14b-verify+strict+title.json"
done
date
