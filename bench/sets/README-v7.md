# Blind set v7 for the tag layer: what will be claimed, written before the set exists and before any run

Written 2026-11-13, after the embedder measurements of this day, under the rule that fewer wrong deliveries come before fewer
questions: a wrong delivery leaks a sentence, while a sentence that is asked about instead of handled only costs the person a tap. Committed BEFORE the set, its SHA-256 and its first run.

**The change under test.** The shipped embedding model becomes `mxbai-embed-large` in place of `embeddinggemma:300m-qat-q8_0` (a replacement, not
a second model), with the delivery rule of commit `a4539b8` unchanged. On the three development sets v4, v5 and v6 this gave 2.0%, 2.0% and 1.6% wrong
deliveries at the strict setting against 3.4%, 3.0% and 3.0%, at a cost of 5 to 12 points of the sentences handled without a tap
(`bench/results/*-embedder-mxbai-dev.txt`). Cost on the same 2,000-note vault's sentences: warm 30.4 against 18.8 ms per sentence (1.6 times),
resident memory 762 against 618 MB, installed size 669 against 338 MB (`bench/results/embed-latency-2026-11-13.txt`).

**The set.** Code-blind authors, a persona and ten tags unlike v4, v5 and v6 (a Lisbon woman in recovery, a Mozambican truck driver, a Doha
pharmacy technician), 420 items in the same six kinds and counts. Labels are the authors' own. Never scored; nothing tuned on it.

**The one claim.** The first run on this set in the flow of gate A1 (`bench-tags-run.ts --set v7 --embed mxbai-embed-large:latest --mode custom --flow later
--area auto --quiet`), strict setting, claims ONLY: wrong deliveries of tagged sentences at most 2%, with the upper 95% Wilson bound reported beside
the point estimate. A point estimate at or under 2% with an upper bound over 2% is stated exactly so ("first run X%, upper bound Y%: within the bar at
the point estimate only", the reading under which v3's 1.1% was called within the bar); a point estimate over 2% is "bar not met" and the model
change is not claimed. Hands-off (bar 40%) and questions asked (bar 25%) stay NOT MET whatever they show. No change to `src/sentinel`, `src/context`
or the rule between the commit that sets the default and the run, other than the one-line model default itself.

**After the first run** this set is a development set like the others.

## Outcome (added after the run, 2026-11-14)

Set bytes: SHA-256 `d97f4ef7750ee8d2...` (`tags-v7.sha256`; four code-blind authors; the first run came after a clean merge with 0 validation errors, 420 items, 677 sentences). The first run, on `mxbai-embed-large` with the rule of `a4539b8` (the delivery rule is unchanged: `git diff a4539b8 HEAD -- src/sentinel/tagger.ts` is empty; the other changes in `src/sentinel` and `src/context` since then are comments and the label rename), strict setting: 11 of 441 tagged sentences wrong = 2.5%, 95% Wilson range 1.4 to 4.4%; 7 of 236 untagged reached an app; hands-off 33.0%, questions asked 54.9%. The point estimate is over 2%: as written above, the claim is "bar not met" and the model change is NOT adopted; the shipped default stays embeddinggemma. The 2.0%, 2.0% and 1.6% seen on v4, v5 and v6 were development numbers. Record: `bench/results/tags-v7-2026-11-14-run1-first.txt`.

**Public export.** Each set file is fixed by its SHA-256, so the files in this repository are never edited. Any field in a set file that names the model or tool that wrote the set is removed in the public export only (`scripts/package-release.sh` runs `scripts/export-filter.mjs` on the exported copy); the set files in the repository carry no such field today. The authors of the sets were AI agents.
