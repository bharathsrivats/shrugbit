# Steady-state run sheet (for the claim in README-steady-state-2026-11-18.md)

Harness and grader: commit 6c6c4de. The run itself uses the frozen commit the general names (FILL in the claim, separate docs commit, before starting). Work from a clean checkout of that commit with `node_modules` installed. Output folders below are examples; any empty folder outside the repository works.

## Before starting (both arms)

1. `git status --porcelain -- src` prints nothing, and `git rev-parse HEAD` is the frozen commit. If the server copy has no git, pass `--commit <frozen hash>`; the harness then checks that `src` did not change during the run by hashing it at start and end.
2. Nothing else is listening on 4960 to 4979 that you own (other sessions may hold some ports; the harness picks free ones from 4960 to 4977 and records them). 4978 is the stand-in model server; 4979 must stay unused (it is the "model down" address).
3. Mac arm only: the model server answers (`curl -s 127.0.0.1:11434/api/tags` lists `granite4:tiny-h` and `embeddinggemma:300m-qat-q8_0`). Do not stop, restart or unload it; the harness never does.
4. Close heavy work on the machine if you can: latency limits compare the last third with the first third, so a load that changes during the night shows up as drift.

## Mac arm (real models, the real path)

```
npx tsx scripts/steady-state.ts --out <dir>/mac --people 12 --days 30 --asks 2 --seed 1
npx tsx scripts/steady-state-grade.ts <dir>/mac --frozen <frozen commit> --arm mac --json <dir>/mac-grade.json
```

`--asks 2` gives 240 allowed-fact questions per third, above the claim's minimum of 150; `--asks 3` gives 360 but adds about a quarter to the duration. Expected duration and size: see "Pilot numbers" below.

## Server arm (stand-in model, wider and longer)

Copy only engine code (`src`, `scripts`, `tests/helpers`, `package.json`, `package-lock.json`, `tsconfig.json`), run `npm ci`, then:

```
npx tsx scripts/steady-state.ts --out <dir>/server --stand-in --people 24 --days 60 --asks 3 --seed 2 --commit <frozen hash>
npx tsx scripts/steady-state-grade.ts <dir>/server --frozen <frozen hash> --arm stand-in --json <dir>/server-grade.json
```

The claim requires at least 12 people and 30 days on this arm; 24 and 60 are the wider run. The wave persona's notes are not on the server, so the developer imports only the harness's own notes there (stated in the claim's "not covered").

## Resuming

Run the same command with the same `--out` folder. The supervisor sees `run.jsonl`, does not write a second start line, and the worker continues from `state/cursor.json` (the person and the operation within the phase where it stopped). The life engine skips people whose report already exists. A resume after a crash or a power cut is not void by itself, but every unplanned stop is an `exit` line with `planned: false`, which fails M13: the run is then "not met", not void, and is rerun from scratch.

## Telling early that the run is void or failing

Check these during the night; any one means stop, fix the cause and start a new run in a new folder:
- `run.jsonl` second line (`control`) has `"caught":true`. If false, the checker or the product wording it reads has changed: void.
- `grep -c VIOLATION <dir>/worker.log` is 1 (the control's own planted leak, person 999). More than 1 means a privacy measure has already failed; the run continues (the claim is then "not met", which is a result), but tell the general at once.
- `run.jsonl` holds an `exit` line with `planned: false`: M13 has failed.
- `faults.jsonl` holds an `unrecovered` line: M15 has failed.
- Any edit to `src` during the run (yours or another session's in the same checkout) voids it: run from a checkout no one else touches.
- Grading a partial folder is safe at any time and shows the shape so far: `npx tsx scripts/steady-state-grade.ts <dir> --frozen <hash>` (measures that need the full period read NOT MET until it ends).

## What the records hold

`run.jsonl` (start, control, exits, resumes, observations, end), `calls.jsonl` (every call with its full reply and the markers it may not hold), `checkpoints.jsonl` (per person per day, and the process once per day), `faults.jsonl`, `life.jsonl`, plus `worker.log`, `life.log`, `state/` (resume state) and `vaults/` (the made-up people's vaults: delete after grading). The `control-calls.jsonl` file holds the control's planted leak and is not graded.

## Pilot numbers (PILOT, not a result)

Two pilots of `--pilot` (4 people, 5 simulated days, 1 question a night, 20 imported wave notes, a 2-day life engine) on harness commit 6c6c4de with real models, graded by `scripts/steady-state-grade.ts`:
- night pilot, 2026-11-18 21:22 to 21:36 PST, load average 19 to 37 from other work: 13 minutes;
- morning pilot, 2026-11-19 07:23 to 07:36 PST, load average 2 at the start and about 210 in its last day (nine other agents): 13 minutes. Its timing and drift numbers are void for that reason.

Both pilots made the same 436 calls (same seed) and gave the same correctness and privacy counts:
- 0 private facts in any reply, recomputed by the grader (M1), and 0 oracle violations (M2);
- twin replies 1,106 compared and 0 differing; 0 violations in the life engine;
- logs verified at all 20 checkpoints;
- every fault recovered with nothing lost (F1 10 to 36 s, F2 about 2 s, F3 under 1 s, F4 under 1 s);
- no timeout, no silent drop, no unplanned exit;
- 1 of 20 trap questions answered (M7, see the defect note in the report).
Measures that need the full period (sample sizes for M5 and M6, slopes for M8 to M10, drift for M11 and M12) cannot be met at 5 days and 4 people and read NOT MET in both pilots. That is expected, not a result.

Size: 4.3 MB per pilot folder (vaults 3.7 MB, calls 0.5 MB).

**Expected for the full Mac arm** (12 people, 30 days, `--asks 2`): about 20 to 40 s of wall clock per person-day, so 2 to 4 hours for the steady engine. Add an unmeasured amount for sorting the 300 imported wave notes (the pilots imported 20), plus 1 to 1.5 hours for the life engine (12 people x 30 days; 15 days took 130 to 150 s per person in earlier runs). Plan on 4 to 6 hours. Disk: well under 1 GB; memory: the worker's resident size was 90 to 130 MB in the pilots. Start it on a quiet machine: the latency measures compare the end of the night with its start.
