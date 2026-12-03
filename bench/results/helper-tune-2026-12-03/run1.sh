#!/bin/sh
# Round 1 of 3 December: one model job at a time, in this order.
set -x
D=$(cd "$(dirname "$0")" && pwd); T="$D/../helper-tune-2026-12-02/tune2.py"
export HELPER_DATA="$D"
python3 "$T" v10 qwen3:8b second "$D/../helper-blind-v10-2026-12-02/raw/v10-qwen3-8b-verify+strict+title.json"
python3 "$T" v10 qwen3:14b second "$D/../helper-blind-v10-2026-12-02/raw/v10-qwen3-14b-verify+strict+title.json"
python3 "$T" v10 qwen3:8b learn+neg
