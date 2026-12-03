# English retrieval, set 2, re-run on the release build and the current build (3 December 2026)

A re-run on a spent set, not a blind result. Set 2 (askeval/english2-2026-11-26, eight made-up people by a code-blind author, 160 answerable and 32 locked questions, registration sha256 101a305eb06a3c5162285681fe9a9a8b7c013e3caa41c3c95b47dacd6903ec09) was run on three builds before this, and its result of record is `bench/results/ask-english2-2026-11-26.md` (arm C, the build of 26 November 2026). This run answers one question only: does the release build, and the build after it, still give that result? Same set, same harness, same exact scorer, the search path as shipped (default build, no experimental setting), one run each, the first run counts.

Builds: release 0.1.0, commit a047613d4727adf9ab346e0a8532df1e39c83299 (tag v0.1.0); current main, commit 65332b4b4561dedbb6fb5c7917e5c9a82dd32b26. Each run held the one-heavy-job lease on one Mac.

| Measure | Release 0.1.0 | Current main | Record of 26 November (arm C) |
|---|---|---|---|
| Every needed note in the top 5 | 158 of 160 | 158 of 160 | 158 of 160 |
| Every needed note on the first page | 159 of 160 | 159 of 160 | 159 of 160 |
| Locked note returned | 0 of 32 | 0 of 32 | 0 of 32 |
| Keyword fallback searches | 3 | 3 | 3 |

| Person | Top 5 | First page | Locked returned | Keyword fallbacks |
|---|---|---|---|---|
| e01 | 20 of 20 | 20 of 20 | 0 of 4 | 0 |
| e02 | 19 of 20 | 20 of 20 | 0 of 4 | 0 |
| e03 | 20 of 20 | 20 of 20 | 0 of 4 | 1 |
| e04 | 19 of 20 | 19 of 20 | 0 of 4 | 1 |
| e05 | 20 of 20 | 20 of 20 | 0 of 4 | 0 |
| e06 | 20 of 20 | 20 of 20 | 0 of 4 | 1 |
| e07 | 20 of 20 | 20 of 20 | 0 of 4 | 0 |
| e08 | 20 of 20 | 20 of 20 | 0 of 4 | 0 |

The per-person table is the same for both builds. Question by question, the first ten results named for each of the 320 questions (160 answerable, 32 locked, 128 unanswerable) are identical to the 26 November run on both builds: 320 of 320 the same, 0 different.

Read plainly: the retrieval figure holds on the release build and on the current build. It is the same set, already run and already looked at in totals, so this shows the result did not move between builds; it is not a fresh measure of retrieval. The bar of zero keyword-fallback searches is still missed (3).

Validity: every build and exact-score step exits 0 (24 of 24 steps on each build); 8 of 8 person hashes match the registration before and after each run; no unpaired note and no unnamed result; no error output from the scorer.

Command (from a clean checkout of the build, run through the heavy-job lease): `CODE=<checkout> WANT=<full commit> OUT=<run folder> sh run-english2.sh`, the script of the 26 November run, which maps each person, builds a vault with `npx tsx scripts/ask-eval.ts <person> <out> --modes context --vault <dir>`, then scores it with the exact scorer and scorer v2. The run folders are kept with the project's development records, outside this repository, like those of the 26 November run.
