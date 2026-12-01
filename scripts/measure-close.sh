#!/bin/sh
# Repeat the Mac closing measurement and keep every run's full log (2026-11-05).
#
#   sh scripts/build-mac-app.sh && sh scripts/measure-close.sh [runs] [out-dir]
#
# Each run is scripts/mac-touchid-check.mts without --finger (no person needed): it closes the vault by hand and by the
# lock-or-sleep signal, and times how long until a new, locked process serves. Two timings per run. The summary keeps every
# number, the commit, whether anything was uncommitted, and the machine's load at the start, so a busy machine is visible.
set -u
N=${1:-20}
OUT=${2:-../measurements/close-$(date +%Y-%m-%d)}
mkdir -p "$OUT"
git rev-parse HEAD > "$OUT/commit.txt"
git status --porcelain | grep -v ' node_modules$' > "$OUT/uncommitted.txt" || true
sysctl -n vm.loadavg > "$OUT/load-at-start.txt"
: > "$OUT/runs.txt"
i=1
while [ "$i" -le "$N" ]; do
  ./node_modules/.bin/tsx scripts/mac-touchid-check.mts > "$OUT/run-$i.log" 2>&1
  echo "run $i exit $? load $(sysctl -n vm.loadavg)" >> "$OUT/runs.txt"
  i=$((i + 1))
done
python3 -I - "$OUT" "$N" <<'EOF'
import json, re, statistics, sys, pathlib
out, n = pathlib.Path(sys.argv[1]), int(sys.argv[2])
pat = {'by hand': r'^(PASS|FAIL)  a new process is serving, by itself  \[(-?\d+) ms\]', 'by signal': r'^(PASS|FAIL)  the signal closes it and a new process serves  \[(-?\d+) ms\]'}
res = {k: [] for k in pat}
fails = []
for i in range(1, n + 1):
    log = (out / f'run-{i}.log').read_text(errors='replace')
    for k, p in pat.items():
        m = re.search(p, log, re.M)
        if not m: fails.append(f'run {i}: no "{k}" line'); continue
        if m.group(1) != 'PASS': fails.append(f'run {i}: {k} {m.group(1)}')
        res[k].append(int(m.group(2)))
    fails += [f'run {i}: {l}' for l in log.splitlines() if l.startswith('FAIL')]
summary = {'commit': (out / 'commit.txt').read_text().strip(), 'uncommitted': (out / 'uncommitted.txt').read_text().split(), 'load_at_start': (out / 'load-at-start.txt').read_text().strip(), 'runs': n, 'fails': sorted(set(fails))}
for k, xs in res.items():
    summary[k] = {'n': len(xs), 'ms': xs, 'median': statistics.median(xs) if xs else None, 'min': min(xs) if xs else None, 'max': max(xs) if xs else None}
(out / 'summary.json').write_text(json.dumps(summary, indent=2) + '\n')
print(json.dumps({k: (v if k in ('runs', 'fails') else v) for k, v in summary.items() if k != 'uncommitted'}, indent=1))
EOF
