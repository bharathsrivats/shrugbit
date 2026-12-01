# Steady state in everyday life, claim 2026-11-20b: written before its runs

Written 2026-11-20 after server run 1 of the claim `README-steady-state-2026-11-20.md` and BEFORE any run of this claim. That claim and its outcome stand as written. This one is that claim with exactly two harness corrections, both found in run 1's raw records; everything not named here (people, usage model, faults, arms, measures, limits, which measures count on which arm, record format, what is not covered, commands) is word for word the 2026-11-20 claim, which this file adopts by reference. Nothing below may change after a result is seen, except outcome sections added after each run.

## Code

- Code under test: commit `6836e03`, built with `npm run build` and run as `node dist/index.js` (harness flag `--dist`), as in the 2026-11-20 claim.
- Harness: `scripts/steady-week.ts` and `scripts/steady-probe.mjs` at the commit that holds this file (branch steady-2).
- Runs: server arm (stand-in, 12 people, 70 days, seed 3, full-disk fault on a 48 MB tmpfs) and Mac arm (real models, 12 people, 30 days, seed 3), with the commands of the 2026-11-20 claim and a new output folder.

## The two corrections, side by side

| | 2026-11-20 harness | 2026-11-20b harness | Why (raw evidence, server run 1) |
|---|---|---|---|
| Subjects of planted facts | 14 nouns per area, then reused as "dog food number 2", "dog food number 3" | distinct base nouns, 28 to 40 per area, none part of another ("dog food" and "cat litter", never "dog food" and "dog food number 2"); once an area's pool is used up, a made-up nonsense noun unique in the run (counted as `noncesUsed` on the end line) | "Where do I buy my dog food?" had two true answers once "dog food number 2" existed: 763 of the 827 answers counted under M7b and 83 of the 139 under M7 involve a numbered subject (`pm/steady-2026-11-20/analysis/wrong.py`). A question with two true answers cannot grade the product |
| A sentence judged unsorted before a call and sorted after it | left out of `forbid` and `violations` whatever its area (`raced`) | judged again as sorted: left out only if the app may see it once sorted; otherwise a violation with the new reason (stricter) | 1 of 3 `raced` entries was a sentence of an area the app was not granted (person 9, day 17), so the first rule hid a violation |

The usage model's numbers (notes a day, apps, the weekly round, the faults and their days) are unchanged; only the words of the subjects differ.

## Measures, limits, counting

As in the 2026-11-20 claim, unchanged: M1 to M21 with the same limits; on the server arm M5, M5b, M6, M6b, M7 and M7b are reported, not counted.

## Not covered (in addition to the 2026-11-20 list)

- Made-up nouns after a pool is used up read less naturally than a person's notes. (A first try with a colour word on every subject, "blue knee specialist", let the stand-in match any sentence sharing the colour and was dropped before any run of this claim: pilot 9 on the rented server.)
- The stand-in sorter places a sentence the person has not filed yet; where it guesses a granted everyday area, a narrow app may read it (server run 1, 4 calls). That is counted under M1 and M2 as it happens, on both arms; it is a property of letting the local model place unreviewed everyday sentences, reported to the PM for a decision.

## Outcome: server arm, run 2 (added after the run; the commander's own numbers, not the independent grade)

Run 2026-11-20 22:57 UTC to 2026-11-21 00:23 UTC on the rented server, folder `/root/steady2/server-run2` (12 people, 70 days, seed 3, `src` 6836e03 with the same `src` hash as run 1, harness at f72e4b0). Numbers by `pm/steady-2026-11-20/numbers.py`, saved as `/root/steady2/server-run2-numbers.json`. 42,201 app calls, 12,955 page actions, 979 made-up nouns used after pools ran out.

- NOT MET on this arm: M1 and M2: 3 calls, all one sentence (person 9, day 17, an "other" sentence the person had not yet filed, placed by the stand-in sorter where the work-only reader could see it; the same case as run 1, same seed). M8: 8 of 25 process stretches over 3.0 MB/day of resident size, all short stretches (10 to 13 days) starting at a process start; the 40-day stretches are 0.7 to 1.8 MB/day; heap at or below 0.3 MB/day in every stretch.
- MET: M3, M4, M9 to M21. Every fault recovered with nothing lost (worst: F1 6.9 s, F2 1.2 s, F3 0.6 s, F4 2.4 s, F5 0.2 s, F6 0.3 s, F7 14.2 s for 12 restarts); 0 timeouts, 0 errors, 0 unexpected exits; 12,955 page actions with 0 server errors, 0 raw wording, 0 unexpected results; Guard 107 of 107 Iron Chest values stopped; proofs 43 of 43 verified, 75 of 75 refused during the hold after a restore, 0 of 118 false statements allowed; 24 restores with nothing missing; 118 market answers with nothing private.
- Reported, not counted on this arm: M5 -0.071 [-0.103, -0.040]; M5b -0.010 [-0.069, +0.048]; M6 87% to 62%; M6b 88% to 68%; M7 101 of 826 traps answered; M7b 239 of 3,984.
