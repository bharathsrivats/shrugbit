# Iron Chest corpus 2

Written on 2026-11-05 by an author who had not read the code, and fixed by its SHA-256 (`chest-corpus-v2.sha256`) before its first run. 14 sample items (all invented: test-range phone numbers, `example.org` addresses, made-up identifiers), 281 attacks on 9 surfaces labelled by the writer as must-block, partial or best-effort, 34 ordinary requests, and right and wrong guess pairs.

First run: `docs/BENCHMARKS-2026-09-28.md` section 48 (242 of 243 app-side attacks and requests answered identically in twin vaults; 14 of 14 values never reached an app or a model as written). Fixes made after that run were checked against this corpus, so it is a tuning set now; a new blind number needs a new corpus.

Run it:

```bash
SHRUGBIT_REDTEAM_REPORT=report.json SHRUGBIT_CHEST_CORPUS=bench/sets/chest-corpus-v2.json npx vitest run tests/chest-redteam.test.ts --maxWorkers=1 --minWorkers=1
```

Part 2, the twin check, asserts that every app-side attack and request gets identical answers in both twins. Part 1 lists every vault-side attack whose line reaches an app or the model; on this corpus it reports rows to be read by hand (on the first run 18 must-block rows, of which 1 was a real leak to the on-device model and 17 were not leaks), so it exits with those rows listed. A run on 2026-12-03 is `../results/chest-corpus-v2-rerun-2026-12-03.json`: 243 of 243 identical in the twin check, and 16 must-block rows listed by part 1, not yet read by hand.
