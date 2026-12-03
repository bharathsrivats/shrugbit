#!/bin/sh
# Blind set v11, run once in this order (PREREG.md). One heavy job, under the shared lease.
set -ex
D=$(cd "$(dirname "$0")" && pwd); R="$D/../../.."
T="$D/../helper-tune-2026-12-02/tune2.py"
cd "$R"
# 1. The sorter's sweep: which sentences wait under the shipped Strict rule, and the sorter's guesses.
CI=1 npx tsx scripts/bench-tags-run.ts --set v11 --mode custom --flow later --area auto --quiet --strictness strict --embed embeddinggemma:300m-qat-q8_0 --embed-cache "$D/embed-cache.json" --probe "$D/probe-shipped-v11.json" > "$D/sweep.log" 2>&1
python3 "$D/../helper-tune-2026-12-02/make-waiting.py" v11 "$D/probe-shipped-v11.json" "$D"
export HELPER_DATA="$D"
# 2. Each model: the first guess for every waiting sentence (tune.py variant verify+strict+title, the product's question), then the
#    second guess where the first was turned down (tune2.py variant second).
for M in qwen3:8b qwen3:14b; do
  N=$(echo $M | tr ':' '-')
  python3 "$D/../helper-tune-2026-12-02/tune.py" v11 $M verify+strict+title
  python3 "$T" v11 $M second "$D/raw/v11-$N-verify+strict+title.json"
done
