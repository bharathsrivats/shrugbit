#!/bin/sh
# Round 2 of 3 December, after the blind run: the learning lever on spent set v10 (development data only).
set -x
D=$(cd "$(dirname "$0")" && pwd)
HELPER_DATA="$D" python3 -u "$D/../helper-tune-2026-12-02/tune2.py" v10 qwen3:8b learn+neg
