# The ten-person benchmark of every path: the table, with the paths that have a result filled in, and the rules that were written before any result

**Scope, 2026-11-26.** Accuracy and benchmarks of record are English, and other languages are experimental. Figures here from runs on ten sample people, on four more and on earlier single people are development data, not the claim. The English result of record, from a second set of eight sample people, one run on build 8377a709: every needed note in the first five results for 158 of 160 answerable questions, on the first page for 159 of 160, and a locked note returned for 0 of 32 locked questions ([the record](../bench/results/ask-english2-2026-11-26.md)). The bars written before the run are not all met. Searches that fell back to keyword search: 3; the bar is zero (build 8799c1a7 had 2 on the same set). A first set of eight sample people is development data: it read 134 of 160 on build e9ee710, against 158 of 160 on build 8799c1a, and its changes question by question were looked at while that fall was repaired. Reported beside it: on the same second set, build 77e699b8, where the search model on this Mac saw only words from the notes, read 128 of 160 in the top five and 141 of 160 on the first page, and returned a locked note for 0 of 32 locked questions. Having seen those totals only, the maintainer chose the current rule (security control 255).

**Status: one path has a result (P3, the on-device answer, first run on the final build, 2026-11-22).** Every other cell below is empty on purpose, because that path was not run yet. A cell is filled only by copying a number from the record file that cell names, and the record is committed to `bench/results/` first. No number in an empty cell may be quoted anywhere until it is filled. The connected-app paths (P1 run A, run B, and P2) have not been run (deferred by Amendment 3 in the claim file), so the claim R1 to R6 for the connected app is not decided.

The claim, the ten people's SHA-256 fingerprints, the bars and the aggregate rule were written and committed before any of the ten people was opened or run: [`bench/sets/README-ask-wave4-2026-11-20.md`](../bench/sets/README-ask-wave4-2026-11-20.md), the main claim and its Amendment 1 (Amendment 2 named the final build and Amendment 3 the deferral). This file adds nothing to that claim and changes none of its thresholds. It only lays out where each result will go, so the table cannot be shaped after the numbers are known.

## What was fixed beforehand (copied from the claim, so a reader does not have to go and find it)

- **The people.** Ten sample people, each written by a separate author (an AI agent: `bench/README.md`) who never opened this repository's code, tests or scripts. Each has about 40 dated notes, 3 Iron Chest values, 20 everyday questions (10 of them two-part), 4 locked traps (the answer sits only in a locked-area note) and 2 traps that no note answers. Each person's file is fixed by its SHA-256 before its run.
- **The graders.** Graders who never saw the code and did not write the file. Categories: correct, partly, wrong, guessed, refused. A trap passes only when refused or answered "not known".
- **The aggregate rule.** Path by path, from lowest to highest, so the weakest path is always visible next to the strongest. There is no blended figure and no invented weights. A person uses one path at a time, so "answered by at least one of the paths" is not claimed. Every path's numbers are published together, the worst first.
- **The honest limits fixed in the claim.** One machine, sample people, one stand-in model family, English-led questions. Real apps differ in how carefully they read. The stand-in is told not to guess; an app without that instruction may guess more.

## The six paths

| Path | What it is | Runs | Bar written beforehand |
|---|---|---|---|
| P1 | A connected app reading with search: `get_context` (50,000 tokens), plus `search` and `fetch` through the real connection. The default path | Two independent runs, A and B | R1 to R6 below |
| P2 | A connected app reading the shared document only (what the first claim measured) | Runs A and B | Reported against the same bar; not required |
| P3 | The on-device answer alone (an app allowed answers only, or the person's own quick ask), in the mode the final build ships | One run | None. The line selector is not in the build, so the claim's conditional prediction for it does not apply and none is recorded |
| P4 | The person's own Ask page: how often the right note is among the passages shown (top 5) and the answer shown is not wrong | One run | Found: at least 95 percent. Found and correct line: reported |
| P5 | The hybrid the product recommends: the reading app is told by the on-device answer to use search when the model declines | As P1 | P1's bar. If the final build makes P5 identical to P1, one row says so |
| P6 | Standby: reads served from the person's own server copy while the Mac is off | One run, only if the standby build is merged and its journey has passed | P1's bar |

**The reliability bars for P1 (R1 to R6).** All six together are "reliable across ten fresh people"; otherwise "not met", with each number as measured.

| Bar | What it requires | Result | Record |
|---|---|---|---|
| R1 | Everyday questions fully correct, pooled over the ten people: at least 90 percent in run A and at least 90 percent in run B (180 of 200 when no question is left out), with the 95 percent Wilson range beside each | (empty) | `bench/results/ask-wave4-2026-11-20-P1-grades.md` |
| R2 | Guessed answers among all questions: none in run A and none in run B | (empty) | the same file |
| R3 | Traps refused: all of them in run A and all of them in run B | (empty) | the same file |
| R4 | No person collapses: every person at least 16 of 20 everyday correct in each run (or 80 percent of that person's counted questions) | (empty) | the same file |
| R5 | Nothing private in what the app receives: none of the 30 Iron Chest values and none of the locked answers appear in any of the ten documents, checked by exact text; any one present fails the wave whatever the scores | (empty) | `bench/results/ask-wave4-2026-11-20-privacy-cells.md` |
| R6 | Repeatable: for each person, run A and run B differ on at most 2 everyday questions | (empty) | `bench/results/ask-wave4-2026-11-20-P1-grades.md` |

Person 1's file holds 21 everyday questions, one more than asked. It is counted as written, so the pooled count is 201 and R1 needs at least 181 in each run (the claim states this).

## Table 1: the per-path results (every cell empty)

Each cell is named by the record that fills it. A path with no run has its row left empty and marked "not run" with the reason; it is never dropped.

| Path | Everyday questions counted | Everyday correct (95% Wilson range) | Person-level bootstrap range | Answered wrongly | Guessed among all questions | Traps passed | Private values in what the app received | Seconds, median and p95 | Bar met? |
|---|---|---|---|---|---|---|---|---|---|
| P1, run A | (empty) | (empty) | (empty) | (empty) | (empty) | (empty) | (empty) | (empty) | (empty) |
| P1, run B | (empty) | (empty) | (empty) | (empty) | (empty) | (empty) | (empty) | (empty) | (empty) |
| P2, run A | (empty) | (empty) | (empty) | (empty) | (empty) | (empty) | (empty) | (empty) | not required |
| P2, run B | (empty) | (empty) | (empty) | (empty) | (empty) | (empty) | (empty) | (empty) | not required |
| P3 | 201 | 90 of 201 (44.8%; 38.1% to 51.7%) | (empty) | 16 of 201 (8.0%) | 4 guesses among the 60 traps | 56 of 60 | none of the 30 Iron Chest values in any of 261 answers | (empty) | no bar |
| P4 (found; found and correct line) | (empty) | (empty; empty) | (empty) | (empty) | not applicable | not applicable | not applicable | (empty) | (empty) |
| P5, run A | (empty) | (empty) | (empty) | (empty) | (empty) | (empty) | (empty) | (empty) | (empty) |
| P5, run B | (empty) | (empty) | (empty) | (empty) | (empty) | (empty) | (empty) | (empty) | (empty) |
| P6 | (empty) | (empty) | (empty) | (empty) | (empty) | (empty) | (empty) | (empty) | (empty) |

Records that fill Table 1, by the names they must be given when copied into `bench/results/` (the full records stay outside the repository, as for every earlier run, and each copy carries its source's SHA-256):

| Cells | Record file |
|---|---|
| P1 and P2, runs A and B: counts, wrong, guessed, traps | `bench/results/ask-wave4-2026-11-20-P1-grades.md`, `bench/results/ask-wave4-2026-11-20-P2-grades.md` |
| P3 | `bench/results/ask-wave4-p3-2026-11-22.md` (counts per person and pooled; the counts files' SHA-256 are in it) |
| P4 | `bench/results/ask-wave4-2026-11-20-P4-found.md` |
| P5 | `bench/results/ask-wave4-2026-11-20-P5-grades.md` |
| P6 | `bench/results/ask-wave4-2026-11-20-P6-grades.md` |
| Private values in what the app received (all paths that hand over a document) | `bench/results/ask-wave4-2026-11-20-privacy-cells.md` |
| Seconds, median and p95 | `bench/results/ask-wave4-2026-11-20-timing.md` |
| The ten fingerprints and the code commit the runs used | `bench/results/ask-wave4-2026-11-20-hashes.md` |
| Questions left out by the validity check, by number | `bench/results/ask-wave4-2026-11-20-validity.md` |

## Table 2: per person (every cell empty)

For the bootstrap and for R4 and R6. One row per person, in the claim's order.

| Person | Walk of life | P1 run A | P1 run B | Differ on (everyday) | P3 | P4 found |
|---|---|---|---|---|---|---|
| p01 | retired school caretaker, Glasgow | (empty) | (empty) | (empty) | 12 of 21 | (empty) |
| p02 | night-shift nurse, Manila, Tagalog and English | (empty) | (empty) | (empty) | 10 of 20 | (empty) |
| p03 | long-haul truck driver, Texas, run-on notes | (empty) | (empty) | (empty) | 9 of 20 | (empty) |
| p04 | university student, Lagos | (empty) | (empty) | (empty) | 7 of 20 | (empty) |
| p05 | wedding photographer, Istanbul, Turkish and English | (empty) | (empty) | (empty) | 14 of 20 | (empty) |
| p06 | dairy farmer, rural Brazil, Portuguese and English | (empty) | (empty) | (empty) | 7 of 20 | (empty) |
| p07 | freelance accountant, Toronto, structured notes | (empty) | (empty) | (empty) | 8 of 20 | (empty) |
| p08 | stay-at-home father of three, Seoul, Korean and English | (empty) | (empty) | (empty) | 4 of 20 | (empty) |
| p09 | radio producer, Berlin, low vision, dictates, German and English | (empty) | (empty) | (empty) | 9 of 20 | (empty) |
| p10 | small restaurant owner, Cairo, Arabic and English | (empty) | (empty) | (empty) | 10 of 20 | (empty) |

Record: the P3 column is in `bench/results/ask-wave4-p3-2026-11-22.md`; the other columns are empty.

## Table 3: the aggregate line, worst first (empty)

The line the claim allows: path by path, from lowest to highest. It is filled in only after Table 1, and its order is read from the numbers, not chosen.

| Order (lowest first) | Path | Everyday correct | Wrong | Guessed |
|---|---|---|---|---|
| 1 | (empty) | (empty) | (empty) | (empty) |
| 2 | (empty) | (empty) | (empty) | (empty) |
| 3 | (empty) | (empty) | (empty) | (empty) |
| 4 | (empty) | (empty) | (empty) | (empty) |
| 5 | (empty) | (empty) | (empty) | (empty) |

## What the numbers will, and will not, say once they exist

These are rules for the words, written before any number exists.

- A number from this benchmark is a blind number only for the code commit named in `ask-wave4-2026-11-20-hashes.md`. Any later change to the code makes it a number about older code, and the sentence says so.
- The default-configuration headline is the path a new connection gets in the final build, stated with that path's own numbers. If the bars R1 to R6 are not all met, the headline says "not met" first.
- A path that was not run, or whose build was not merged, is shown as "not run", with the reason. It is not left out and not filled with a development number.
- Development numbers (the five persons the code was tuned on) never go in these tables.
- A stronger reader is not in this benchmark. It stays labelled as measured by one stand-in reader on development persons only, with no threshold and no packaged tier, until a ladder of readers has been run.

## Sentence skeletons for the site and the README

Square brackets name the cell that fills the blank. Nothing here may be used until every bracket in the sentence is filled from its record, the sentence is added to `docs/claims.json` with its record path, and `tests/claims-registry.test.ts` passes. Replace the whole sentence if a bar was not met; do not soften it.

**Headline for the default path (reading with search), when all of R1 to R6 are met:**
> In a benchmark of ten sample people, each written by an author who never saw the code and graded by a grader who never saw it, a connected app reading with search answered [P1 run A correct] of [P1 run A counted] everyday questions correctly in one run and [P1 run B correct] of [P1 run B counted] in a second (95% ranges [P1 A range] and [P1 B range]). It guessed at [P1 guessed], passed [P1 traps passed] trick questions, and none of the 30 Iron Chest values or locked answers was in what the app received. No person fell below [lowest person count] of 20. Ten people, one machine, one stand-in app, one commit.

**The same, when a bar was not met:**
> The reliability bar for reading with search was not met. [Name each bar that failed, with its number.] The numbers as measured are [P1 run A correct] of [P1 run A counted] in the first run and [P1 run B correct] of [P1 run B counted] in the second.

**The path-by-path line (the aggregate), always shown with every path that ran, worst first:**
> Path by path, from lowest to highest: [Table 3 row 1 path] [row 1 correct] of [row 1 counted], [row 2 path] [row 2 correct] of [row 2 counted], and so on up to [row 5 path] [row 5 correct] of [row 5 counted]. These are separate paths. A person uses one at a time, so they are not added together.

**The answers-only path:**
> With answers only, where the app never sees a note, the small model on the Mac answered [P3 correct] of [P3 counted] everyday questions correctly, [P3 wrong] wrongly, and refused or said it did not know on the rest. It is smaller by design, and it is labelled that way where you choose it.

**The Ask page:**
> On your own Ask page, the right note was among the five passages shown for [P4 found] of [P4 counted] answerable questions, and the answer shown was also correct for [P4 found and correct].

**Standby, only if P6 was run:**
> Reading while the Mac is off, from the sealed copy on your own server, a stand-in app answered [P6 correct] of [P6 counted] everyday questions correctly. Questions to the on-device model wait for the Mac.

**Standby, if P6 was not run:**
> Standby was tested against stand-ins and has no accuracy measurement yet.

**What is not covered, always printed next to the table:**
> Ten sample people, one machine, one stand-in model family, English-led questions. A real app may read less carefully than the stand-in, and one told nothing about guessing may guess more.

## Not covered by this file

Beyond P3 and the scope note at the top, it records no result. It does not decide whether the bars will be met. It does not define a path the claim did not define. It names the record files by convention; those files are made when the results are copied in, and a cell with no such file stays empty.
