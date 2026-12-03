#!/bin/sh
# Gate A1 after the changes of 3 December 2026 (PREREG.md): set v12c, once. One heavy job, under the shared lease.
# LEVERS: the helper levers that ship (PREREG.md), for example "guard" or "guard,builtin".
set -e
D=$(cd "$(dirname "$0")" && pwd); R="$D/../../.."; H="$D/../helper-tune-2026-12-02"; P5="$D/../a1-shipped-flow-2026-12-03"
S=v12c; F="$D/final"; LEVERS=${LEVERS:-guard2}
cd "$R"
export CI=1 A1_FINAL=1
if [ -f "$F/flow-all-$S.json" ]; then echo "$S already run; not run again"; exit 0; fi
mkdir -p "$F" "$F/votes"
date
# 1. The sorter's sweep with the new area choice, then once with the rule before 3 December (no-tap figures only).
[ -f "$F/probe-$S.json" ] || npx tsx scripts/bench-tags-run.ts --set $S --mode custom --flow later --area auto --quiet --strictness strict --embed embeddinggemma:300m-qat-q8_0 --embed-cache "${TMPDIR:-/tmp}/embed-cache-$S.json" --probe "$F/probe-$S.json" > "$F/sweep-$S.log" 2>&1
python3 "$H/make-waiting.py" $S "$F/probe-$S.json" "$F"
[ -f "$F/votes/probe-$S.json" ] || npx tsx scripts/bench-tags-run.ts --set $S --mode custom --flow later --area votes --quiet --strictness strict --embed embeddinggemma:300m-qat-q8_0 --embed-cache "${TMPDIR:-/tmp}/embed-cache-$S.json" --probe "$F/votes/probe-$S.json" > "$F/votes/sweep-$S.log" 2>&1
python3 "$H/make-waiting.py" $S "$F/votes/probe-$S.json" "$F/votes"
# 2. The locked tags, written down from the sweep logs before any helper answer.
for V in "" votes/; do python3 -c "import re,sys;l=open(sys.argv[1]).read();print(sys.argv[2],'locked (never offered):',' '.join(sorted({k for k,a in re.findall(r'\b([a-z0-9]+)=([a-z]+)/',l) if a in ('health','money','identity','beliefs')})) or 'none')" "$F/${V}sweep-$S.log" "$S ${V:-auto/}" >> "$F/locked.txt"; done
date
# 3. The helper on qwen3:14b: the shipped flow (the product's own list of sentences), then the larger sample.
#    Each is run in two passes (the guesses, then the guard), one instruction text per pass, so the model server reuses what it has read;
#    the second pass finds the first pass's answers in the cache and asks only the guard's question.
python3 "$D/flow.py" $S "$F/waiting-$S.json" "@$F/sweep-$S.log" "$F/flow-product-$S.json" --eligible product --probe "$F/probe-$S.json" --levers ""
python3 "$D/flow.py" $S "$F/waiting-$S.json" "@$F/sweep-$S.log" "$F/flow-product-$S.json" --eligible product --probe "$F/probe-$S.json" --levers "$LEVERS"
date
python3 "$D/flow.py" $S "$F/waiting-$S.json" "@$F/sweep-$S.log" "$F/flow-all.part.json" --eligible all --levers ""
python3 "$D/flow.py" $S "$F/waiting-$S.json" "@$F/sweep-$S.log" "$F/flow-all-$S.json" --eligible all --levers "$LEVERS"
rm -f "$F/flow-all.part.json"
date
# 4. The counts. No model runs here.
python3 "$D/score.py" --guard guard2 "$S:$F/probe-$S.json:$F/waiting-$S.json:$F/flow-product-$S.json" > "$F/score-product.md"
python3 "$D/score.py" --guard guard2 "$S:$F/probe-$S.json:$F/waiting-$S.json:$F/flow-all-$S.json" > "$F/score-all.md"
python3 "$D/frontier.py" --guard guard2 --fix "${FIX:-none}" "$S:$F/probe-$S.json:$F/waiting-$S.json:$F/flow-product-$S.json" > "$F/frontier-product.md"
python3 "$D/frontier.py" --guard guard2 --fix "${FIX:-none}" "$S:$F/probe-$S.json:$F/waiting-$S.json:$F/flow-all-$S.json" > "$F/frontier-all.md"
python3 "$P5/score-a1.py" "$F:$S" > "$F/score-a1-auto.md"
python3 "$P5/score-a1.py" "$F/votes:$S" > "$F/score-a1-votes.md"
date
