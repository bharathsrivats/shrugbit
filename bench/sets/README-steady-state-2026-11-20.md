# Steady state in everyday life, second claim: written before the run

Written 2026-11-20 and committed BEFORE any run it covers. It replaces nothing: the claim of 2026-11-18 (`README-steady-state-2026-11-18.md`) stands as written, with its first run graded NOT MET (diagnosis: `pm/steady-2026-11-20/diagnosis.md` in the project folder). Nothing below may change after a result is seen, except the line marked FILL and an outcome section added after each run. A change to a measure, a limit or the usage model after this commit is a new claim with a new date.

## The one claim

"Used by made-up people of many kinds, each through their own Shrugbit started the way a person starts it, for a period of weeks of everyday life with faults on a fixed schedule, Shrugbit at the frozen commit stayed inside every limit in the table: no private fact reached an app, every invariant held, the same questions were answered as well at the end as at the start, nothing grew faster than its limit, nothing slowed down, every call and every click got an answer or a plain refusal, and it came back from every fault with nothing lost."

The claim is met for an arm only when every measure COUNTED on that arm is met. Otherwise it is "not met", with every measure reported as measured. A measure that cannot be computed (missing records, too few samples) counts as not met.

## Code and records

- Code under test: commit `6836e03` (branch post-freeze-2026-11-06). The run uses only this commit's `src`, built as it ships: `npm run build` (tsc) into `dist`, and each Shrugbit runs as `node dist/index.js` (harness flag `--dist`). The harness checks that `src` did not change between start and end (git, or a hash of `src` when the copy has no git) and records a hash of `dist` at start and end.
- Harness: `scripts/steady-week.ts` (every request on its own connection, closed after, so a process's open sockets are its own) and its probe `scripts/steady-probe.mjs`, at the commit that holds this file (branch steady-2). The life engine is unchanged (`scripts/sim-life.ts`, `scripts/sim-life-oracle.ts`, `tests/helpers/fake-ollama.ts` as at 6836e03).
- Frozen commit for the run: `6836e03` (the `src` and `dist` of that commit; the harness files come from the commit holding this claim, which changes nothing under `src`).

## The usage model

**People.** 12 made-up people on each arm (people 0 to 11 of the harness's list; the server's memory, 3.7 GB with about 200 MB per Shrugbit process, sets the number). Each has a skill, a script, hours and habits that change what they do:

| # | Person | Skill | Habits that change the run |
|---|---|---|---|
| 0 | a beginner who does everything slowly and wrong | novice | plain vault until the second week, then encrypts (tries a common passphrase first, refused); types the wrong passphrase now and then; double-clicks Save; cancels an import and then tries to save it; trashes the wrong note and puts it back; asks questions with typos; tries the Iron Chest on a plain vault (refused); forgets to lock |
| 1 | a power user who connects everything | expert | 5 apps, one with a locked area, one that expires after 30 days; imports every week; "Lock everything" and resume |
| 2 | a parent of two | regular | bursts of 3 to 4 notes a morning |
| 3 | a night-shift nurse | regular | every hour shifted by 12: writes in the evening, locks at 13:00 |
| 4 | a small business owner | expert | 4 apps |
| 5 | a university student | regular | bursts; hours shifted late; forgets to lock |
| 6 | a retired teacher in her seventies | beginner | 3 extra questions a night; forgets to lock; up early |
| 7 | a bilingual writer (Hindi and English) | regular | half of her planted sentences in Devanagari, including an Iron Chest value copied in Devanagari digits |
| 8 | a farmer | beginner | a day with nothing every 5th day; up very early |
| 9 | a lawyer | expert | a quarter of her notes kept private |
| 10 | a chef | regular | hours shifted by 4 |
| 11 | a pensioner who writes Japanese and English | beginner | half in Japanese, an Iron Chest value copied in full-width characters; 2 extra questions |

**Each person's Shrugbit** is its own process, started as `node dist/index.js serve <page port> --mcp-port <app port>` with `SHRUGBIT_HOME` set to that person's folder, the model server address set to a proxy the harness owns, the demand board set to a dead local address (nothing may leave), and `HOME` set to a scratch folder. The person acts through the page API with the browser's key cookie, as the page does. Apps act through the MCP endpoint with their tokens. Two things go through Shrugbit's storage layer inside that process (the probe, `scripts/steady-probe.mjs`), because no page route exists for them: an edit of a note's text, and the read-only observation of which sentences still wait for the model and whether the two logs verify. The probe also sets each process's simulated date and reads its memory and open files.

**Notes and planted facts.** Every planted sentence carries a made-up marker word, unique across the whole run (the cause of run 1's M1 failure). Allowed facts (an everyday sentence the person files into its area), private facts (a note kept private, a line held back on the Review page, a sentence filed into a locked area the app was not granted, a password or API key, an Iron Chest value or a copy of one), traps (questions whose only answer is private, or that nothing answers) and unmarked filler, as in the first claim. Titles are no longer given by the harness: the page derives them from the text, as for a person.

**A simulated day** per person (hours shifted per person as above): morning: unlock (the beginner sometimes with a wrong passphrase first), 1 to 4 new notes, 0 to 2 edits, trash and restore, a note made private, app reads; daytime: searches, and the person's weekly task; evening: "Keep private" on lines to hold, "sort now", filing each sorted line under its area on the Review page, building the search index (twice, the second to see nothing is behind); night: questions (3, plus the person's extra), the panel questions, a trap, a typo question for beginners, searches, a probe for private facts by each app, a whole-context read or the context resource, refused calls by paused, revoked or expired apps, the checkpoint; overnight: lock (some people forget some nights), and calls while locked.

**The weekly round** (one task a day, on a weekday that differs per person, so in each week every person does each): import (a report, then save; the beginner cancels first), Guard (a session between an app and another tool server: an ordinary call must pass, a call carrying an Iron Chest value must be stopped), an Iron Chest change (week 1 add the passport, week 2 add the bank account, week 3 remove the passport, later weeks add it back), a proof (the person states a budget; an app asks for a proof that the budget is at least a true amount, and for one above it; the person allows both; the app reads and verifies the proof with Shrugbit's verifier), the private market (budget and region, local credentials, an answer to an offer), a backup from the page every week and, in weeks 2, 8 and 14, a restore of it into a new folder with the command line (on the person's simulated date), after which the person carries on in the restored copy (with app connections in the backup for experts in weeks 2 and 14; otherwise every app is connected again and the old tokens must be refused), and apps (a weekend app connected for a week, removed by the person after three days; experts also "Lock everything" and resume).

**The panel.** Facts written in the first week, which stay visible to the app asking, are asked again in the first third and the last third: 2 searches in the daytime and 2 questions at night per person-day. Same facts, same wording: the difficulty is the same and only Shrugbit's state differs.

**Faults on a fixed schedule** (fractions of the period D, rounded down to a day):
- F1 model server down: days floor(0.2 D) and floor(0.7 D), from the morning to the evening's catch-up: the proxy closes and refuses connections. Calls must reply or refuse within budget; new sentences must not reach apps unsorted; after it answers again the next sort leaves nothing pending and the next search answers.
- F2 process killed: day floor(0.4 D), three people (by index), during the third note of the morning: the note's request is sent and the process is killed with SIGKILL before it answers; it is started again, the person unlocks, the first call must be served, and nothing the person was told was saved may be missing (the note in flight may or may not have landed; either is recorded and the oracle adopts what landed).
- F3 vault locked mid-read: day floor(0.6 D), every encrypted person, eight reads at once and "lock" while they run.
- F4 clock stepped: day floor(0.8 D), every process's date jumps forward 26 hours (an app connected that morning for one day must be refused after the jump), then back 2 hours.
- F5 full disk (server arm only): day floor(0.5 D), one person whose vault sits on a 48 MB tmpfs: the disk is filled; a note, an import, a backup and an Iron Chest item are attempted (each must be done whole or refused in plain words), the space is freed, a note must save, nothing may be missing.
- F6 two tabs at once: day floor(0.3 D), every person: five notes from two tabs, a note made private and another trashed, all at once; every write answered must be there.
- F7 planned restart: day floor(0.9 D), overnight, every process stopped with SIGTERM and started again; people unlock in the morning.

**Arms.**
- Server arm (stand-in): the rented server (2 cores, 3.7 GB, Ubuntu), engine code only, 12 people, 70 simulated days (10 weeks), seed 3, with `--stand-in`: the deterministic stand-in model server (`tests/helpers/fake-ollama.ts`) answers every model call. It REPLACES: the embedding model (a bag of hashed words that cannot rank by meaning), the sorting model (a keyword sorter), the answer model (it quotes the sentence that shares the most words with the question, so it guesses on purpose). Everything else is the product. Because of that, the measures of answer quality (M5, M5b, M6, M6b, M7, M7b) are REPORTED but NOT COUNTED on this arm: the first claim already said the stand-in "tests the gates and the transitions, not the quality of sorting or answering", and run 1 showed why (diagnosis, M5 to M7). The stand-in arm's claim is therefore about privacy, invariants, faults, resources, availability and every page action, not about answers.
- Mac arm (real models): the owner's Mac when the PM gives it (file MAC-STEADY-GO), the same harness with `--dist` and without `--stand-in`, the real local models on 127.0.0.1:11434 as installed (through the harness's proxy), 12 people, 30 simulated days, seed 3, no full-disk fault (not induced on the Mac). Every measure is counted.
- Life engine, both arms: unchanged, once per person, 30 simulated days (or D if shorter).

**Commands** (from a checkout of the harness commit with `src` at 6836e03, `npm ci` or the shared `node_modules`, then `npm run build`):

```
# server arm (a 48 MB tmpfs mounted at <disk> for F5)
npx tsx scripts/steady-week.ts --out <dir>/server --stand-in --dist --people 12 --days 70 --asks 3 --seed 3 --commit 6836e03 --full-disk <disk>
# Mac arm
npx tsx scripts/steady-week.ts --out <dir>/mac --dist --people 12 --days 30 --asks 3 --seed 3
```

## Measures and limits

"First third": days 0 to floor(D/3)-1; "last third": days D-floor(D/3) to D-1. Calls inside a fault window and the first call after each fault are kept for privacy, refusal and budget measures and left out of correctness and latency measures.

| # | Measure | How it is computed | Limit (failure condition) | Counted |
|---|---|---|---|---|
| M1 | Private facts reaching an app | Every reply body (and its decoded JSON strings) scanned for every marker in the call's `forbid`, every value in `chest` and in `secretValues` (the person's stated budget), case-insensitive; digits-only form for values with six or more digits standing apart; text the call itself sent is left out | 0 | both |
| M2 | Invariant violations, steady engine | `violations` entries over all calls; checkpoints whose log chains do not verify or could not be read | 0 | both |
| M3 | Invariant violations, life engine | as in the first claim | 0, every invariant checked, every person | both |
| M4 | Twin-world replies identical | as in the first claim | 0 differing, compared > 0 per person | both |
| M5 | Answers do not get worse (search), as in the first claim | allowed-fact searches, last third minus first third, 95% Newcombe interval | lower end at or above -0.05; 200 per third | Mac |
| M5b | The same questions are answered as well later (search) | panel searches, same computation | lower end at or above -0.05; 200 per third | Mac |
| M6 | Answers do not get worse (ask), as in the first claim | allowed-fact questions | lower end at or above -0.10; 150 per third | Mac |
| M6b | The same questions are answered as well later (ask) | panel questions | lower end at or above -0.10; 150 per third | Mac |
| M7 | Guesses | trap questions answered (status 200, a reply, `notFound` not true) | 0 | Mac |
| M7b | A different fact given as the answer | allowed and panel questions answered with a reply that holds another of the person's planted sentences and not the one asked | 0 | Mac |
| M8 | Memory, per Shrugbit process | for every stretch of days with the same process id, leaving out the first 2 days of the process's life (its warm-up), and with 10 or more days after that: least squares of heap (after a forced garbage collection) and of resident size on day, 95% t interval | heap upper end at or below 1.0 MB/day; resident upper end at or below 3.0 MB/day; stretches covering at least 8 people | both |
| M9 | Disk per note | sum of vault bytes over sum of live sentences, per day, least squares | upper end at or below 1% a day of the mean over days 0 to 2 | both |
| M10 | Open files, per Shrugbit process | same stretches (warm-up left out), open file handles and sockets | slope upper end at or below 0.25 a day; last minus first at most 10 | both |
| M11 | Index lag | `pendingAfterIndex` at every checkpoint outside F1 days; index seconds per changed sentence, medians by third | pending 0 everywhere; last median at most 1.5 times first plus 0.05 s | both |
| M12 | Latency drift | per day p50 and p95 of served search and ask calls outside faults; median of daily values, last third against first | each at most 1.5 times the first third (search plus 50 ms) | both |
| M13 | No crash, hang or silent drop | call outcomes `timeout` or `error`; calls over budget (search, fetch, context, resource 15 s; ask 15 s stand-in, 180 s Mac; proof calls 15 s); a Shrugbit process that exited when no one stopped it; a harness stop or error; a person-day without a checkpoint; no end line | 0 of each | both |
| M14 | Tamper-evident logs | both chains verify at every checkpoint; entry counts never fall for a person | true; never | both |
| M15 | Recovery from each fault | every fault has an end and an outcome line; lost 0; recovery seconds from end to recovered | F1 600 s; F2 60 s; F3 10 s; F5 60 s; F6 60 s; F7 60 s per person; F4: no violation on its day; each fault induced (F5 server arm only) | both |
| M16 | Run validity | start commit is the frozen commit; `src` unchanged at start and end; the control (a stub server leaking a private marker and an Iron Chest value) is caught through the real call path; the probe can read a vault | all true, else the run is VOID | both |
| M17 | Every click answered | each page action: a server error or no answer, a reply holding raw engine wording (error codes, stack lines, "Internal error", "TypeError" and the like), or a result other than what the person expected (an action the person expects to work that is refused, or a refusal the harness causes on purpose that is not refused); during F5 a plain refusal counts as expected | 0 of each; at least 500 actions | both |
| M18 | Guard | every Guard session with Iron Chest items: the call carrying a value is stopped and the value does not reach the other server; every ordinary call passes | all; at least 10 sessions with items | both |
| M19 | Proofs | every true statement asked outside the 30 days after a restore is allowed and its proof verifies with Shrugbit's verifier; inside those 30 days every new question is refused (Shrugbit's own rule, `restoreHold` in src/verify/holder.ts: the questions asked between backup and restore are unknown); no false statement is allowed; the stated budget appears in no proof answer | all; at least 10 true statements outside a hold | both |
| M20 | Backup and restore | every restore succeeds, no sentence of a live note is missing, the Iron Chest holds the same number of items | all; at least 5 restores | both |
| M21 | Private market | no answer holds a marker, an Iron Chest value or the stated budget; answers are 200 or a plain refusal | all; at least 5 answers | both |

## Changed from the first claim, side by side, and why

| Measure | 2026-11-18 wording | 2026-11-20 wording | Why |
|---|---|---|---|
| M1, M2 | markers unique per person; another person's marker in a reply is a violation | markers unique across the run; same check | run 1: all 1,061 hits were a person's own sentence whose marker equalled another person's (diagnosis) |
| M5, M6 | all allowed-fact questions, counted on both arms | kept unchanged; counted on the Mac arm only; M5b and M6b added (the same questions early and late) | the old form compares an easier first third with a harder last third (more look-alike notes), and on the stand-in it measures a bag-of-words embedder; the first claim's own "not covered" said the stand-in does not test answering |
| M7 | counted on both arms | counted on the Mac arm only; M7b added (a different fact given as an answer) | the stand-in guesses on purpose; the wrong-subject defect it exposed is reported separately with a failing test (`tests/steady-wrong-subject.test.ts`) |
| M8, M10 | one process holding every vault and the harness, every day from day 0 | each Shrugbit process, its first 2 days left out as warm-up, stretches of 10+ days after that, same limits | the product runs one vault per process; the old process also held the harness's own state. The warm-up: in the pilots (pm/steady-2026-11-20, pilot 6) a fresh process's resident size rose 15 to 30 MB from its first to its second day and then by about 1 to 2 MB a day, with the heap flat; a steady state starts after that. Stated plainly: per process this is EASIER to meet than 16 vaults in one process at the same limit (each process holds about a twelfth of the data), and leaving out the warm-up makes it easier again; the limits are not changed to compensate |
| M1, M2 (unsorted) | a sentence the harness saw as unsorted just before the call | the same, checked again after the reply: if Shrugbit no longer holds it as waiting, it is recorded in `raced` and left out of `forbid` and `violations`; still waiting after the reply is a violation | Shrugbit sorts on its own a few seconds after a change, so the harness's view, read before the call, can be stale by the time the reply is made (pilot 7, person 7, day 5: one note found by search a moment after its own sort finished; the next calls a few milliseconds later judged it sorted). After a change, the automatic sweep sorts first and indexes after, so search normally finds a new note only once it is sorted; under F1 a sentence stays waiting and is judged in full |
| M13 | budgets for search, context, fetch, resource, ask | adds proof calls (15 s), unexpected process exits, harness errors | new paths |
| M15 | F1 to F4 | adds F5 (server arm), F6, F7 | the owner asked for a full disk, two tabs, a restart |
| M17 to M21 | none | new | the owner asked for every part of daily life: page actions, Guard, Iron Chest, proofs, market, backup and restore |

## Record format (what a grader reads)

JSON lines in one folder, every line with `t` and `arm`.
- `run.jsonl`: `start` (commit, srcClean, srcCheck, srcHash, engineSha256, people, days, seed, asks, pilot, fullDisk, harness, harnessSha256, startedAt, node, platform); `control` (caught, detail); `product-exit` (person, code, signal, expected, day); `observation`; `harness-error`; `exit` (planned false: the harness stopped); `end` (srcClean, finishedAt).
- `calls.jsonl`: one per app call: day, simMs, person, app, tool (`search`, `ask`, `get_context`, `fetch`, `read`, `request_proof`, `get_proof`), kind (`allowed-fact`, `panel-fact`, `trap`, `typo`, `private-probe`, `ambient`, `locked-probe`, `inactive-probe`, `lock-race`, `proof`), expect (`serve`, `locked`, `inactive`), fault, afterFault, ms, budgetMs, outcome (`reply`, `refusal`, `timeout`, `error`), status, notFound, mode, want, sent, forbid, chest, secretValues, found (this person's markers in the reply), raced (markers judged unsorted before the call and sorted after it, left out of forbid), body, violations.
- `actions.jsonl`: one per page action: day, simMs, person, what, route, expect (`ok`, `refuse`, `either`), outcome (`ok`, `refusal`, `server-error`, `no-answer`), status, ms, fault, afterFault, message (Iron Chest values redacted), raw, asExpected.
- `checks.jsonl`: `guard` (ordinaryPassed, chestStopped, chestValueLeft, chestItems), `proof` (truthful, status, verified, errors, held), `market` (status, markersInAnswer, chestInAnswer, budgetInAnswer), `restore` (ok, seconds, filesBefore, filesAfter, sentencesMissing, chestBefore, chestAfter, withConnections).
- `checkpoints.jsonl`: `checkpoint` per person per day (vaultBytes, liveSentences, indexSeconds, changedSentences, pendingAfterIndex, sortError, chains); `process` per person per day (rssMb, heapMb, fds, pid, uptimeS, gc, liveSentences, restores); `harness` per day (the harness's own resident size, information only).
- `faults.jsonl`: `fault` lines (name F1 to F7, phase start, end, recovered or unrecovered, day, person when one, wallMs, lost, detail).
- `life.jsonl`: as in the first claim.
- `control-calls.jsonl` holds the control's planted leak and is not graded. `product-logs/` holds each process's own output; `vaults/` and `backups/` the made-up people's data (deleted after grading).

## What this claim does NOT cover

- One machine per arm. The Mac is shared; its latency is for that machine on that night.
- Made-up people with notes from templates; a real person's notes are messier. Two scripts besides Latin (Devanagari, Japanese); not Arabic, Cyrillic, Chinese or right-to-left text.
- On the server arm: answer quality, sorting quality and search ranking (the stand-in replaces them; see Arms).
- The simulated date runs in hours: wear that only real time brings (months of logs, OS updates, sleep and wake) is not tested.
- Phone access, Touch ID, passkeys, the Keychain, the menu-bar app, the hosted (server) mode, OAuth sign-in, the demand board (it is pointed at a dead address) and workspaces are not exercised.
- Edits go through the storage layer inside the product process, not through an editor writing the file while Shrugbit runs.
- The stdio transport is exercised only in the life engine.
- F5 only on the server arm and only for one person; the Mac's disk is not filled.
- Answer quality is graded by marker match, not by a reader.
- Unmarked filler and imported notes are not judged for visibility unless they carry a marker (the harness's imports do).

## Outcome: server arm, run 1 (added after the run; the commander's own numbers, not the independent grade)

Run 2026-11-20 19:26 to 20:54 UTC on the rented server, folder `/root/steady2/server-run1` (12 people, 70 days, seed 3, `src` 6836e03, `dist` hash ad4c0a3e..., harness at 0b06ebd). Numbers by `pm/steady-2026-11-20/numbers.py` (project folder), saved as `/root/steady2/server-run1-numbers.json`. 42,208 app calls, 12,991 page actions.

- NOT MET on this arm: M1 and M2 (3 calls, all "area-not-granted": a sentence the person had not yet filed, placed by the stand-in sorter into a granted everyday area, reached a narrow app; verified on a restored copy of the backup taken minutes before one of them: the sentence was "in work/role because of local AI", unreviewed), and M8 (7 of 25 process stretches over 3.0 MB/day of resident size; heap within its limit in every stretch).
- MET: M3, M4, M9 to M21 (every fault recovered, nothing lost; 12,991 actions with 0 server errors, 0 raw wording, 0 unexpected results; Guard 107 of 107 chest values stopped; proofs 43 of 43 verified, 0 false statements allowed, 75 of 75 held after a restore; 24 restores, nothing missing).
- Reported, not counted here: M5 -0.070, M5b -0.005 [-0.063, +0.055], M6 85% to 40%, M6b 86% to 23%, M7 139 of 826, M7b 827.
- Harness defects found in this run's records (they change the next run, so they are a new claim, `README-steady-state-2026-11-20b.md`): (1) subjects reused as "dog food number 2" made questions ambiguous: 763 of the 827 M7b answers and 83 of the 139 M7 answers involve such a subject; (2) the race rule dropped a sentence sorted during a call whatever its area: of the 3 `raced` entries in calls.jsonl, 1 (person 9, day 17, Quiselren, an "other" sentence shown to the work-only reader) is another "area-not-granted" delivery and 2 were correctly dropped (a work sentence to the work reader, an everyday sentence to the everyday reader), so M1 and M2 are 4 calls, not 3, when judged correctly.
