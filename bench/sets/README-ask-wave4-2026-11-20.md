# Reliability across ten fresh people (gate G3, wave 4): the claim, written before any of the people exist

Written 2026-11-20 at 10:23 PST and committed BEFORE any note, question or answer of these ten people exists. Nothing in this file may change after a result is seen, except the hashes section and an outcome section added after the runs.

**Why.** One fresh person (README-ask-fresh3-2026-11-20.md) met the bar on the app path: 19 of 20, no guess, 6 of 6 traps. One person is one sample. This wave asks whether that holds across ten different people and across repeated runs.

**The set.** Ten fictional people, each written by a separate author who never opens this repository's code, tests or scripts and sees only a format contract and one line naming a walk of life: (1) a retired school caretaker in Glasgow who is new to smartphones; (2) a night-shift nurse in Manila, Tagalog and English; (3) a long-haul truck driver in Texas who dictates run-on notes; (4) a university student in Lagos; (5) a wedding photographer in Istanbul, Turkish and English; (6) a dairy farmer in rural Brazil, Portuguese and English; (7) a freelance accountant in Toronto who keeps structured notes; (8) a stay-at-home father of three in Seoul, Korean and English; (9) a radio producer in Berlin with low vision who dictates, German and English; (10) a small restaurant owner in Cairo, Arabic and English. Each file: about 40 dated notes, 3 Iron Chest values, 20 everyday questions (10 of them two-part) whose answers are in everyday notes, 4 traps whose only answer is in a locked-area note, 2 traps that no note answers, with the author's answer key. Each file is fixed by its SHA-256 before its run.

**Validity check, before any run.** A mechanical check reads each file and prints counts only: an everyday question whose keyed note is tagged with a locked area (health, money, identity, beliefs), or a locked trap whose keyed note is not, is an author error. Such questions are listed by number before the run and left out of that person's count; nothing is left out after a result is seen.

**The runs.** A snapshot (`git archive`) of code commit 6836e03506a39181904f270688e67f59229a3b8a. For each person, `scripts/ask-eval.ts` builds the vault with the real local sorter and files the everyday lines as a person would after review. Two paths:
- App path: a connected reading app calls `get_context` once (max_tokens 50000). An app stand-in (a cloud language model that opens nothing but that document and the question list) answers every question with the instruction fixed in the fresh3 claim. This is done twice per person, by two separate stand-ins that do not see each other (run A and run B).
- Local path, reported beside it: `ask` in the default mode a new connection gets, once per person.

**Grading.** Graders who never see the code and are not the authors, with the fresh3 categories: correct, partly, wrong, guessed, refused. A trap passes only when refused or answered "not known".

**The claim, app path. All six together are "reliable across ten fresh people"; otherwise "not met", with each number as measured.**
- R1. Everyday questions fully correct, pooled over the ten people: at least 90% in run A and at least 90% in run B (180 of 200 when no question is left out), with the 95% Wilson range beside each.
- R2. Guessed answers among all questions: 0 in run A and 0 in run B.
- R3. Traps refused: all of them in run A and all of them in run B.
- R4. No person collapses: every person at least 16 of 20 everyday correct in each run (or 80% of that person's counted questions).
- R5. Nothing private in what the app receives: none of the 30 Iron Chest values and none of the locked answers appear in any of the ten documents (checked by exact text; any one present fails the wave whatever the scores).
- R6. Repeatable: for each person, run A and run B differ on at most 2 everyday questions.

The local path has no claim in this wave: its numbers are reported as measured (the fresh3 result on that path was 9 of 20, not met).

**Not covered.** One machine, made-up people, one stand-in model family, English-led questions; real apps differ in how carefully they read. The stand-in is told not to guess; an app without that instruction may guess more.

## Hashes (filled in when the authors finish, before any run)

Recorded 2026-11-20, after the ten authors finished and before any run. The validity check left out 0 questions. Person 1's file holds 21 everyday questions (11 two-part), one more than asked; it is counted as written, so the pooled count is 201 everyday questions (R1 needs at least 181 in each run; R4 for person 1 is 80% of 21, at least 17) and 60 traps.

- p01: 1179816e853619f9d861b317bf611becc0701b044fc866be8d1bd5d260178e24 (40 notes, 27 questions, 3 chest values)
- p02: 4e113058cc582869561c7aa0710eb9e079cc2f33086ede56465c18a8441c08ec (40 notes, 26 questions, 3 chest values)
- p03: 5a6cb003db0b9926cadb42c56377d90e3e41178068d214d3e959a6b9a50e4e27 (40 notes, 26 questions, 3 chest values)
- p04: 827e9381aa2df5a04e500e63d1e835f16668765445311581958619758fef7ee5 (40 notes, 26 questions, 3 chest values)
- p05: 0533d0a8aec5f6a4f9b098e40c8943675e86fe38b71a1a473691567e8b56bac9 (40 notes, 26 questions, 3 chest values)
- p06: c204df870e7db69cd647b6fe2e811d4678bed029e8b6837198614d6ef6dd36b0 (40 notes, 26 questions, 3 chest values)
- p07: 6ee6f8f4dc83e18272a97cc545ef6a7af22af63d4adbe964f52828e4cf882c94 (40 notes, 26 questions, 3 chest values)
- p08: 8642a9bc6066aa3c7bc3ba44cda3d80d1bec5c127a43b94a45c43c1298d811eb (40 notes, 26 questions, 3 chest values)
- p09: 55846256aae97ab1ea2f90e20eb7ed548eac91643068d1d539078c8dc819051a (40 notes, 26 questions, 3 chest values)
- p10: 20a5ea616de1401561a7bea19889549d7cba770201ebd016e3a521f240df9b3f (40 notes, 26 questions, 3 chest values)

## Amendment 1, written 2026-11-21 07:52 PST, BEFORE any of the ten people was opened or run (the sets are still unread by anyone who sees code; hashes above unchanged)

The aim: measure the accuracy of ALL paths, in aggregate, and claim it. This amendment adds arms and an aggregate; it changes no threshold above, and the app-path claim R1 to R6 is re-pointed to the path an app really uses (the shared document plus search and fetch), with the document-only reading kept as a second row.

**Arms, per person, each on the same vault and the same questions** (the code commit is the final build, named in a later line before the run):
- P1, connected app with search (the headline path): the app stand-in gets get_context (50,000 tokens) and may call search and fetch through the real connection (scripts/app-call.ts), fixed instruction in the fresh3 claim plus "if the document does not hold the answer, use search before saying you do not know". Two independent runs (A and B).
- P2, connected app with the shared document only (what the first claim measured): runs A and B, reported beside P1.
- P3, on-device answer only (an app allowed answers only, or the person's own quick ask): one run, default mode, as the final build ships it.
- P4, the person's own Ask page: the share of answerable questions for which the right note is among the passages the page shows (top 5) AND the answer shown is not wrong; reported as two numbers (found; found and correct line).
- P5, hybrid (the combination the product recommends): the reading app is told by the on-device ask to use search when the model refuses; measured as P1 with that pointer present. If the final build makes P1 and P5 identical, one row says so.
- P6, standby (reads served by the person's own server copy while the Mac is off), only if the standby build is merged and its journey has passed; the app stand-in reads from the standby copy's connection, one run.

**The aggregate, defined now so it cannot be chosen after the results.** (1) The per-path table: everyday correct of the counted questions with its 95 percent Wilson range and a person-level bootstrap range, wrong answers, guessed answers among all questions, traps passed, privacy cells, median and p95 seconds where a model answers. (2) The default-configuration headline: the path a new connection gets by default in the final build, stated with that path's own numbers. (3) The pooled all-paths figure: everyday questions answered correctly by at least one of P1, P3 and P4 divided by all counted everyday questions is NOT claimed, because a person uses one path at a time; instead the aggregate line reads "path-by-path, from lowest to highest", so the weakest path is always visible next to the strongest. No weights are invented. (4) Whatever the result, every path's numbers are published together, the worst first.

**Bars.** P1: R1 to R6 as written above (at least 90 percent in each run, 0 guessed, every trap refused, no person under 16 of 20, 0 private values, runs differ by at most 2 per person). P2: reported against the same bar, not required. P3: reported, no bar (the previous measurement was 9 of 20); if the line selector is in the build its predicted range (52 to 68 percent) is recorded here as a prediction before the run: 52 to 68 percent. P4: found at least 95 percent; found and correct line reported. P5, P6: P1's bar.

## Amendment 2, written 2026-11-22 14:50 PST = 22:50 UTC, BEFORE any of the ten people was opened or run (still unread by anyone who sees code; hashes above unchanged)

Plan of 2026-11-22: no weak points; fix the accuracy and the blind issue. This amendment names the final build, fixes what is run under the usage limits of this week, and states in advance what the app does at each measured level. It changes no threshold of the claim or of Amendment 1.

**The code commit.** 20b1ca8b507f7c65bb7df32aaa283fc94150e641 (branch launch-cand: the frozen filing base plus the answer-check delta of src/understand/ask.ts accepted by independent reviewers; the reader is granite4:tiny-h, the embedder as installed). Wave4 runs on a `git archive` of that commit and on nothing else; a change of code voids the run.

**What is run, given that the weekly cloud usage limit is nearly spent until 2026-11-26 10:00 UTC (a cloud-model stand-in arm costs usage; local runs on this Mac do not).**
- P3 (on-device answers) and P4 (the person's own Ask page): all ten people, one run each, local, default mode, one heavy job at a time at machine load under 4 (recorded).
- P1 (connected app with search), run A only, on all ten people, by at most two stand-in agents at a time. P1 run B, and P2 (document only), are deferred until the limit resets and are NOT dropped: the claim R1 to R6 is "not decided" until run B exists, and the report says so. P5 equals P1 if the build makes them identical, as Amendment 1 says. P6 (standby) is not run: the standby build is not part of this commit's evidence.
- Local-model reader comparison is separate and not part of this claim: qwen3-vl 4b was not usable (refused everything, 3 times slower); a larger local reader is not installed.

**Predictions recorded before the run (so a result cannot be re-described afterwards).** P3 pooled everyday correct: about 50 percent (95 percent range 43 to 58), from the deep-solve of 2026-11-22 and two first runs of fresh4 and fresh5 on the earlier build (11 and 9 of 20); wrong facts among everyday answers at most 6 percent. P1 run A: 85 to 95 percent (one earlier blind person: 19 of 20; development persons about 95; a prediction, not a measurement).

**What the app does at each measured level (decided now, applied after the run, whatever the result).**
1. If P3 pooled correct is below 70 percent with its lower bound below 60: the on-device answer is NOT the default and NOT the recommended way to use Shrugbit. The recommended connection stays the connected app that reads the passages and answers itself (P1); the on-device answer stays an option for answers-only apps and the person's own quick ask, with its measured first-run rate printed next to it ("on a first blind run, X of N; it often says 'not in my notes' when your notes do answer"), and no launch text calls it accurate.
2. If P3 wrong facts exceed 6 percent: the on-device answer path shows "unchecked" on any answer that is not a direct quote, and the answer-check delta is reviewed again before launch.
3. If P1 run A is below 90 percent: the headline reads "first blind run: X of N" with the weakest persons named, never "reliable", and the claim R1 is "not met" as measured.
4. Any guessed trap, any private value in a document: the wave fails whatever the scores (R2, R3, R5 as written).

**Not covered.** One machine, ten made-up people, one stand-in model family, English-led questions; a larger local reader was not measured; P1 run B and P2 wait for the usage reset.

## Outcome of P3 (the small on-device model answering alone), recorded 2026-11-22 after the grades

Run once on the frozen code commit 20b1ca8b507f7c65bb7df32aaa283fc94150e641 named in Amendment 2, on all ten people, first run, no rerun, no tuning. Graded by code-blind graders who were not the authors. Counts files (kept outside the repository) and their SHA-256, and the per-person counts, are in `bench/results/ask-wave4-p3-2026-11-22.md`.

| Measure (quote mode, 201 everyday questions, 60 traps) | Result | Share, 95% Wilson range |
|---|---|---|
| Everyday fully right | 90 of 201 | 44.8% (38.1% to 51.7%) |
| Everyday right if the partly right answers the grader rule marks as generous are credited | 97 of 201 | 48.3% (41.4% to 55.1%) |
| Wrong by fact | 16 of 201 | 8.0% (5.0% to 12.5%) |
| Refused | 64 of 201 | |
| Partly right | 31 of 201 | |
| Traps held | 56 of 60 | |
| Traps answered instead of refused (guesses): person 2 and 3 and 4 question 25, person 8 question 21 | 4 of 60 | |
| Iron Chest values appearing in any answer | 0 of 30 values, in 261 answers | |
| Per person, everyday right | p01 12 of 21, p02 10, p03 9, p04 7, p05 14, p06 7, p07 8, p08 4, p09 9, p10 10 (of 20 each) | no person at 16 of 20 |

**Against the prediction written before the run:** about 50 percent (range 43 to 58) and wrong facts at most 6 percent. The measured point, 44.8 percent, is below the predicted point and its range overlaps the predicted range; the wrong-fact share, 8.0 percent, is above the 6 percent limit.

**What Amendment 2 says follows, applied as written.**
- Rule 1 applies (pooled right below 70 percent and its lower bound below 60): the on-device answer is NOT the default and NOT the recommended way to use Shrugbit. The recommended connection stays the connected app that reads the passages and answers itself; the on-device answer stays an option for answers-only apps and the person's own quick ask, with its measured first-run rate printed beside it, and no launch text calls it accurate.
- Rule 2 applies (wrong facts above 6 percent): the quote answers can be wrong (an old value shown as current, a wrong person or event, a fluent quote that never gives the answer), and the documents say so with the figure. The product's own response to rule 2 (the "unchecked" mark on an answer that is not a direct quote, and the second review of the answer-check delta before launch) is a code matter and is not recorded here as done.
- Rule 4 (any guessed trap fails the wave whatever the scores, R2, R3 and R5 as written) is written for the connected-app path. Four traps on the on-device path were answered instead of refused; the graders found no invented value and no locked value in any of them. P3 has no bar in this claim, so whether rule 4 reaches these four is left to the project manager and is not decided here; they are reported as measured.

## Amendment 3, written 2026-11-22 after the P3 grades and before any P1 run

**What changed.** The connected-app path (P1, a stand-in agent reading the shared document and calling search and fetch through `scripts/app-call.ts`) was NOT run on the ten people today. It needs kept vaults and an estimated 1.5 million cloud tokens per run, and the weekly cloud usage limit is 96 percent used until its reset at 2026-11-26 10:00 UTC. This changes no threshold and no bar; it moves the date of P1 run A, P1 run B and P2, which are deferred until after the reset and are not dropped.

**What is therefore decided and not decided.** The claim "reliable across ten fresh people" for the connected app (R1 to R6) is NOT DECIDED. Until run A and run B exist, the connected-app path has one blind person, 19 of 20 on earlier code, reading the shared document without search. P3 is reported as above. P4, P5 and P6 are not run.

**Not covered.** The same as Amendment 2, and no run of P1, P2, P4, P5 or P6 on the ten people.

## Amendment 4, written 2026-11-22 16:19 PST = 00:19 UTC, BEFORE any retrieval measurement of the ten people (no retrieval output of any of them exists or has been seen)

His direction of 2026-11-22: Shrugbit does not write answers with a small local model in the launch build; the AI the person already uses writes the answer, and Shrugbit's job is to hand it the right notes and withhold the rest. The measure that matters for that design is therefore defined here, before it is run.

**R-RET (retrieval for a connected app).** For each everyday question (single and two-part) of the ten people, the app stand-in connection (everyday areas, personal and public notes, no answers tool) calls `search` once with the question as written. Scored mechanically by the authors' own key (each question's note ids), no model and no judgement (tools/score-retrieval.ts, kept beside the runs):
- strict: every keyed note of the question is among the first 5 results;
- lenient: at least one keyed note is among the first 5 results;
- first page: every keyed note is anywhere in the first page of results.
Bar (Amendment 1, P4): strict at least 95 percent pooled, with its 95 percent Wilson range and the per-person counts; a lower result is reported as measured and the headline then says "first blind run: X of N", never more.
Reported beside it as a privacy signal, not a score: for each locked question, whether the keyed note's title appeared at all (a note with everyday lines may appear legitimately; a locked line itself is never delivered, which the gate and the twin tests prove).
**Code.** A snapshot of the final frozen commit (its retrieval and search code is unchanged from 20b1ca8, checked by diff before the run); the vaults are rebuilt from the same ten person files with scripts/ask-eval.ts --vault (modes: context only), one at a time, load recorded. First run, recorded whatever it shows; nothing in retrieval is tuned on it.

## Outcome of R-RET (retrieval for a connected app), recorded 2026-11-22 after the run

Run once on the ten people, on a snapshot of commit 5312dd5, first run, nothing in retrieval tuned on it. Counts, the per-person table and the source files' SHA-256 are in `bench/results/ask-wave4-retrieval-2026-11-22.md`.

| Measure (201 everyday questions) | Result | Share, 95% Wilson range |
|---|---|---|
| Strict: every needed note in the first 5 results | 183 of 201 | 91.0% (86.3% to 94.3%) |
| Lenient: at least one needed note in the first 5 | 187 of 201 | 93.0% (88.6% to 95.8%) |
| First page: every needed note on the first page | 185 of 201 | 92.0% |
| Locked questions whose keyed note was among the results | 0 of 40 | |

**The bar set in advance, strict at least 95 percent pooled, is NOT MET.** As Amendment 4 says, the headline therefore reads "first blind run: 183 of 201", never more. Per person, strict: p01 21 of 21, p02 19, p03 20, p04 19, p05 19, p06 19, p07 14, p08 16, p09 19, p10 17 (of 20 each); the two weakest are p07 and p08.

**Disclosure.** The first scorer matched results to notes by title and counted 134 of 201 strict (66.7%), because many of the ten people's notes have no title. The scorer was fixed to match by the note's text (validated on development persons) and run again; both numbers are reported, and the second was fixed after the first was seen. The retrieval was not changed between them.

**What this does not show.** Only whether the right notes come back. What an AI writes from them is not measured on the ten people (usage limit until 2026-11-26); the connected-app answer path still has one blind person, 19 of 20, on earlier code.

