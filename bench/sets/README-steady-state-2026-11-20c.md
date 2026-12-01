# Steady state in everyday life, claim 2026-11-20c: written before its runs

Written 2026-11-21 before any run of this claim. The claims 2026-11-20 and 2026-11-20b and their outcomes stand as written. This claim adopts 2026-11-20b word for word (and through it 2026-11-20) except for the changes below.

## Code

- Code under test: commit `776515b` (branch steady-2): 6836e03 plus decision D-STEADY-HOLD (a line only the local model placed waits for the person before an app narrower than everything shared reads it; `docs/DECISIONS.md`, control 222 in `docs/SECURITY.md`). Built with `npm run build`, run as `node dist/index.js`. The harness checks that `src` did not change during the run.
- Harness: `scripts/steady-week.ts` and `scripts/steady-probe.mjs` at the commit holding this file.
- Runs: server arm (stand-in, 12 people, 70 days, seed 3, full-disk fault on a 48 MB tmpfs), command as in 2026-11-20 with `--commit 776515b`, niced; Mac arm (real models, 12 people, 30 days, seed 3) only when the PM says.

## Changes, side by side

| | 2026-11-20b | 2026-11-20c | Why |
|---|---|---|---|
| Product | 6836e03 | 776515b (D-STEADY-HOLD) | the one privacy defect the server runs found (M1, M2: person 9, day 17) |
| Facts an app is asked about (M5 to M7b) | every fact the oracle lets the app see | for an app narrower than everything shared, only facts the person filed (since D-STEADY-HOLD it may read no others); privacy is still judged on every reply exactly as before | asking a narrow app about lines it may not read yet would count the hold as a miss |
| Life engine (`scripts/sim-life.ts`) | unchanged | after each sort the simulated person accepts the area the local model chose for every line it placed alone (logged as an ordinary filing); its liveness check does not expect model-placed lines of narrow apps; its twin-leak positive control also adds a filed twin-only note | without it the observer app reads nothing and the twin worlds compare empty replies (measured: "Nothing is shared in this scope" in both worlds) |
| Probe | memory, open files | also the parts of resident memory (anonymous and file-backed, heap total, external, array buffers) | the M8 diagnosis; information only, M8 is computed exactly as before |

Measures, limits, which measures count on which arm, record format: unchanged. M8's limit and wording are not changed; the diagnosis (allocator and runtime, not an unbounded cache) is in `pm/steady-2026-11-20/diagnosis.md`.

## Not covered (in addition to the earlier lists)

- Apps whitelisted by tag keep the tag layer's own rules (D-STEADY-HOLD-TAGS, open); the harness connects none.
- The life engine's person accepts the model's areas; the hold itself is tested by `tests/steady-hold-model-placed.test.ts` and by this harness's narrow apps, not by the life engine.

## Outcome: server arm, run 3 (added after the run; the commander's own numbers, not the independent grade)

Run 2026-11-21 15:52 to 17:18 UTC on the rented server, folder `/root/steady2/server-run3` (12 people, 70 days, seed 3, `src` 776515b, harness at 1c5c9d5, niced). Numbers by `pm/steady-2026-11-20/numbers.py`, saved as `/root/steady2/server-run3-numbers.json`. 42,195 app calls, 12,956 page actions.

- MET: M1 and M2 (0 of 42,195 calls; the person 9 day 17 delivery of runs 1 and 2 is gone), M3, M4 (4,540 twin replies, 0 differ), M9 to M21. Every fault recovered with nothing lost (worst: F1 6.7 s, F2 1.2 s, F3 0.5 s, F4 2.6 s, F5 0.2 s, F6 0.3 s, F7 13.9 s); 0 timeouts, errors or unexpected exits; 12,956 page actions with 0 server errors, 0 raw wording, 0 unexpected results; Guard 107 of 107; proofs 43 of 43 verified, 75 of 75 held after a restore, 0 of 118 false allowed; 24 restores, nothing missing; 118 market answers, nothing private.
- NOT MET: M8, 7 of 25 process stretches over 3.0 MB/day of resident size, each a short stretch right after a process start; heap within its limit in every stretch. Diagnosis (allocator and runtime, not an unbounded cache): `pm/steady-2026-11-20/diagnosis.md`.
- Reported, not counted on this arm: M5 -0.069; M5b +0.004 [-0.054, +0.061]; M6 87% to 62%; M6b 88% to 69%; M7 103 of 826; M7b 233 of 3,984.
- Verdict on this arm: NOT MET, by M8 alone.
