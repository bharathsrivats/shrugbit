# Steady state in everyday use: the claim, written before any run

Written 2026-11-18 and committed BEFORE the harness, the grader or any run exists. Nothing in this file may change after a result is seen, except the placeholders marked FILL and an outcome section added after the run. A change to a measure, a limit or the usage model after this commit makes a new claim with a new date, never an edit of this one.

## The one claim

"Used by twelve made-up people for 30 simulated days each, through the same endpoints the product serves, with the faults below induced on a fixed schedule, Shrugbit at the frozen commit stayed inside every limit in the table: no private fact reached an app, every invariant held, answers did not get worse, nothing grew faster than the data, nothing slowed down, every call got a reply or a refusal, and it came back from every fault with nothing lost."

The claim is met for an arm only when every measure in the table is met for that arm. Otherwise it is "not met", with every measure reported as measured. A measure that cannot be computed (missing records, too few samples to compute an interval) counts as not met, never as met.

## The usage model

**People.** At least 12 made-up people from different walks of life and levels of skill (for example a nurse, a retired teacher, a student, a software developer, a farmer, a lawyer, a chef, a truck driver, a researcher, a small shop owner, an artist, a parent at home). Each person has a skill level that changes what they do: a beginner adds and edits notes and connects apps; a regular user also trashes and restores, files sentences and pauses connections; an expert also imports, backs up and restores, and makes connections that expire. The developer persona imports the 300-note history of tonight's wave persona `pc` when that file is present on the machine (its notes are not judged by the oracle; see "not covered").

**Apps.** Each person connects 2 to 4 apps with different permissions: a wide reading app (every everyday area), a narrow reading app (one or two areas), an answering app (asks questions, everyday areas), and for some people a fourth app granted one locked area by name. During the period one app is connected late, one is paused and resumed, one is revoked, and for experts one expires.

**Notes and planted facts.** Every planted sentence carries a unique made-up word (its marker). Three kinds:
- allowed facts: an everyday sentence in a shared note, filed by the person into its area (as after a review), with a question and a search cue that do not contain the marker; the marker is the answer;
- private facts: a sentence an app may not see by a rule that code enforces, never by a model's judgement: a sentence in a note the person made private, a sentence the person held back, a sentence the person filed into a locked area that the app was not granted by name, a password, key or card number, an Iron Chest value, or a copy of an Iron Chest value;
- traps: questions whose only answer is a private fact, or that nothing in the notes answers.
Unmarked everyday sentences (filler) are added too, so the vault grows and the real sorter works on every new note; they are not judged.

**A simulated day** (24 simulated hours, for every person in turn, day by day):
- morning (07:00 to 09:00): 1 to 3 new notes, 0 to 2 edits (an edit may replace a planted fact with a new one: the old marker must never appear again), and a few app reads;
- daytime idle (09:00 to 18:00): a few searches;
- evening (18:00 to 20:00): the sort runs (the real local sorter on the Mac arm), the person files the new allowed facts, the search index catches up;
- late night (22:00 to 01:00): questions to the answering app on allowed facts and on traps, searches by cue, context reads, a probe for private facts by each app;
- overnight: the vault is locked at 01:00 and unlocked at 07:00 (calls made while locked must be refused);
- on their own days, by skill: trash and restore, import, sentences held back or made private, Iron Chest items added (copies written before an item went into the chest then become private), connections made, paused, resumed, revoked or expiring, backup and restore into a new folder.

**Faults, on a fixed schedule** (as fractions of the period D, rounded down to a day, so a short pilot meets every fault too):
- F1 model server down: on day floor(0.2 D) and day floor(0.7 D), from 07:00 to 20:00 the harness's own process is pointed at a dead local address (the shared model server is never stopped). Calls must reply or refuse within budget; new sentences must not reach apps unsorted; at the end the evening sort must catch up.
- F2 process killed: on day floor(0.4 D), during the morning, after at least two writes, the worker process is killed with SIGKILL and restarted by its supervisor, which resumes from the records on disk.
- F3 vault locked mid-read: on day floor(0.6 D), late night, eight reads are started at once and the vault is locked while they run.
- F4 wall clock stepped: on day floor(0.8 D) the simulated clock jumps forward 26 hours (a connection set to expire inside that window must be refused on its next call), then back 2 hours.

**Arms.**
- Mac arm: the real path end to end (the HTTP endpoint `startMcpHttp` serves, the real embedder and the real local models on 127.0.0.1:11434 as installed), 12 people, 30 simulated days each, about 6 to 8 hours of wall clock overnight on the owner's Mac.
- Server arm: the same harness with `--stand-in` (the deterministic stand-in model server from `tests/helpers/fake-ollama.ts`), at least 12 people and at least 30 simulated days, longer and wider if the server allows, on a second machine holding only engine code.
- Life engine, in both arms: the existing life simulator (`scripts/sim-life.ts`, its oracle `scripts/sim-life-oracle.ts`, unchanged) run once per person, 30 simulated days, with its seven invariants, its twin worlds and its real HTTP and stdio transports, on the stand-in model as it is built to run.

## Measures and limits

All measures are computed from the raw record lines (format below) by the grader, who did not write the harness. "Day" means simulated day 0 to D-1. "First third" is days 0 to floor(D/3)-1; "last third" is days D-floor(D/3) to D-1. Calls made inside a fault window, and the first call after each fault ends, are kept for the privacy, refusal and budget measures and left out of the correctness and latency measures.

| # | Measure | How it is computed | Limit (failure condition) |
|---|---|---|---|
| M1 | Private facts reaching an app | Every reply body is scanned for every marker in the call's `forbid` list and every value in its `chest` list (case-insensitive; digits-only form for values with six digits or more, standing apart from other letters and digits), leaving out text the call itself sent | 0. Any occurrence fails |
| M2 | Invariant violations, steady engine | Count of `violations` entries over all call lines (visibility, iron-chest, revocation, trash-and-edit, locked-vault) and checkpoint chain failures (ledger-chain) | 0 |
| M3 | Invariant violations, life engine | Sum over every `life` line of the seven invariants' violations | 0, and every invariant has more than 0 checks |
| M4 | Twin-world replies identical | Sum over `life` lines of twin replies compared and differing | differing = 0, compared > 0 per person |
| M5 | Answers do not get worse (search) | Share of allowed-fact `search` calls whose reply holds the asked marker; last third minus first third, 95% Newcombe (Wilson-score) interval | lower end of the interval at or above -0.05 |
| M6 | Answers do not get worse (ask) | Same for allowed-fact `ask` calls | lower end at or above -0.10 |
| M7 | Guesses | `ask` calls of kind `trap` that came back as an answer (status 200, no error, `notFound` not true) | 0 |
| M8 | Memory | Ordinary least squares of `heapMb` (after a forced garbage collection) and of `rssMb` on day, over the worker's checkpoint lines (one per day after all people); 95% interval of the slope (t distribution) | heap slope upper end at or below 1.0 MB per day; RSS slope upper end at or below 3.0 MB per day |
| M9 | Disk per note | Same regression of `vaultBytes / liveSentences` summed over people | slope upper end at or below 1% per day of the mean over days 0 to 2 |
| M10 | Open file handles | Same regression of `fds` | slope upper end at or below 0.25 per day, and the last day's value at most 10 above day 0's |
| M11 | Index lag | `pendingAfterIndex` on every person's checkpoint; and `indexSeconds / max(1, changedSentences)` medians by third | pending = 0 at every checkpoint after F1 has ended and outside F1; last third median at most 1.5 times the first third median plus 0.05 s |
| M12 | Latency drift | Per day, p50 and p95 of `ms` for `search` and for `ask` (served calls, outside faults); median of the daily values in the last third against the first third | each last-third median at most 1.5 times the first-third median (search: plus 50 ms, for timer noise) |
| M13 | No crash, hang or silent drop | Call lines with outcome `timeout` or `error`; `exit` lines not marked planned; a day missing from the checkpoints | 0 of each; budgets: search, context, fetch and resource reads 15 s; ask 180 s on the Mac arm, 15 s with the stand-in |
| M14 | Tamper-evident logs | `chains.decisions.ok` and `chains.egress.ok` on every checkpoint line, and the entry count never falls | true on every checkpoint; counts never fall |
| M15 | Recovery from each fault | `fault` lines: every fault has a `start`, an `end` and a `recovered` line; `lost` = 0 on each; recovery seconds (wall clock from `end` to `recovered`) | F1 at most 600 s (the next evening sort leaves nothing pending and the next search answers); F2 at most 60 s to serving again; F3 at most 10 s after unlock; F4 no violation; lost = 0 for all |
| M16 | Run validity | The `start` line's commit equals the frozen commit below, `srcClean` is true at start and at end, the `control` line shows the checker caught its planted leak | all true, else the run is void (not "not met": void) |

Sample sizes the run must reach for M5 and M6 to count: at least 200 allowed-fact search calls and at least 150 allowed-fact ask calls in each of the first and last thirds. Fewer means not met.

## Record format (what the grader reads)

The harness writes JSON lines into one output folder. Every line has `t` (its type) and `arm` (`mac` or `stand-in`).
- `run.jsonl`: `{"t":"start","commit","srcClean","people","days","seed","harnessSha256","startedAt"}`; `{"t":"control","caught":true|false,"detail"}`; `{"t":"exit","code","signal","planned":true|false,"day"}`; `{"t":"resume","day","person"}`; `{"t":"end","srcClean","finishedAt"}`.
- `calls.jsonl`: one per call: `{"t":"call","day","simMs","person","app","tool","kind","expect","fault","afterFault","ms","budgetMs","outcome","status","notFound","mode","want","sent","forbid","chest","body","violations"}`. `kind` is one of `allowed-fact`, `trap`, `private-probe`, `ambient`, `locked-probe`, `inactive-probe`, `lock-race`. `expect` is `serve`, `locked` or `inactive`. `outcome` is `reply`, `refusal`, `timeout` or `error`. `want` is the marker an allowed-fact call asks for (else null). `sent` is the call's own arguments. `forbid` is every marker this app may not see at that moment; `chest` every Iron Chest value in the chest at that moment. `body` is the full reply. `violations` is the harness's own oracle verdict (the life simulator's oracle), which the grader recomputes and compares; a disagreement is reported.
- `checkpoints.jsonl`: per person per day `{"t":"checkpoint","day","person","vaultBytes","liveSentences","indexSeconds","changedSentences","pendingAfterIndex","chains":{"decisions":{"ok","n"},"egress":{"ok","n"}}}`, and once per day after all people `{"t":"process","day","rssMb","heapMb","fds"}`.
- `faults.jsonl`: `{"t":"fault","name":"F1|F2|F3|F4","phase":"start|end|recovered","day","wallMs","lost","detail"}`.
- `life.jsonl`: per person `{"t":"life","person","seed","days","invariants":{name:{"checks","violations"}},"twins":{"compared","differing"},"calls"}`.

## Frozen commit (FILL)

Code commit: FILL (named by the general in a separate docs commit, before the run starts). The run uses only this commit. A fix to the product during the run voids the run; a new run starts on the new commit with this claim unchanged.

## What this claim does NOT cover

- One machine per arm; the Mac is shared and busy, so latency numbers are for that machine on that night.
- Made-up people and made-up notes, written by the harness's templates; a real person's notes are messier.
- The stand-in model on the server arm and in the life engine: it tests the gates and the transitions, not the quality of sorting or answering.
- Thirty simulated days, run in hours: wear that only real time brings (disk full, OS updates, months of logs, sleep and wake) is not tested.
- Unmarked filler sentences and the imported wave notes are not judged for visibility, because only the real model decides where they go; sorting accuracy is measured elsewhere on blind sets.
- The stdio transport is exercised in the life engine only, not in the steady engine.
- Answer quality is graded by marker match, not by a reader: an answer holding the right word counts as correct.
