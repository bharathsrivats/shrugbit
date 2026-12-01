# Blind set v8 for the tag layer: the selection rule and the claim, written before any result for the new mechanisms

Written 2026-11-14 and committed BEFORE any number was computed for the four candidate mechanisms below, and before set v8, its SHA-256 or any run on it existed in this repository. Nothing in this file may change after a result is seen, except the two placeholders at the end and an outcome section added after the claim run.

**Where the sets stand.** Sets v4, v5, v6 and v7 have each had their scored first run (v7's on 2026-11-14, `bench/results/tags-v7-2026-11-14-run1-first.txt`): v7 was consumed by its own first run, and all four are development sets now. Set v8 is the fresh set, written by code-blind authors; nothing is tuned on it and no development run touches it.

## Part 1. How the mechanism is chosen (on the development sets only)

**Candidates.** The shipped delivery rule (`isSure` with `TAG_THRESHOLDS.strict`, `src/sentinel/tagger.ts`) and four mechanisms, alone and in combination:
M1, multi-label (a sentence whose runner-up tag is also strong carries both tags; an app must hold every tag a sentence carries);
M2, clause split (a sentence joined by "and", ";", ", but" or a dash is scored per clause and carries the union of the clauses' tags);
M3, note context (a sentence's scores blended with its note's when the note is clearly about one tag; never lowering the sentence's own tags);
M4, two-embedder agreement (hands-off only when both installed embedders agree on the top tag and both are sure).
Each is withhold-only by construction: for a sentence the shipped rule delivers, the set of apps that receive it can only shrink. A combination that fails this property on any development sentence is excluded before the rule below is applied.

**Measures** (as `scripts/bench-tags-run.ts` prints them, at the strict setting, one app per tag, gate A1's flow: tags made after the notes, area chosen by the person's own examples): wrong deliveries = tagged sentences that reached an app although they carry a tag that app does not hold, over all tagged sentences, with count and 95% Wilson range; hands-off = one-tag sentences that reached their own app with no tap, over all one-tag sentences; asked = sentences waiting for a tap, over all sentences.

**The selection rule.** Choose the combination with the lowest wrong deliveries (pooled over v4, v5, v6, v7 at the strict setting, with per-set numbers shown) subject to hands-off not lower than the shipped rule's on the same pooled sentences; ties go to more hands-off; a combination that raises asked above today's is allowed only if wrong deliveries fall by at least a third.

Detail added to that rule, not changing it:
1. "Today's" and "the shipped rule's" both mean the shipped rule replayed on the same sentences, with the shipped embedder, at the strict setting.
2. Any new threshold (for example the share rule for M1's runner-up) is tuned on two of the four sets and reported on the other two, and the swap is reported too (two folds: tuned on v4 and v5, held out v6 and v7; then tuned on v6 and v7, held out v4 and v5). The pooled numbers the rule compares take each set's number from the fold in which that set was held out. Every number reported on the set it was tuned on is labelled so, and is not used by the rule.
3. If two combinations still tie after hands-off, the one with fewer asked wins; then the one with fewer mechanisms.
4. If no combination is strictly better than the shipped rule under this rule, the outcome is "nothing chosen" and the shipped rule stays.
5. Also reported, not used by the rule: sentences silently withheld (a one-tag sentence that carries an extra wrong tag reaches no app and is not asked about), and for M1 the wrong deliveries an app holding exactly the two carried tags would receive.

## Part 2. The claim on v8 (one run)

**The rule under test.** The delivery rule frozen at commit COMMIT-HASH-PLACEHOLDER (the combination Part 1 chose, or the shipped rule if it chose nothing), with no change to `src/sentinel` or `src/context` between that commit and the run.

**The one claim.** The first run on set v8, in the flow of gate A1 (the command shape of `bench/sets/README-v7.md`: `bench-tags-run.ts --set v8 --mode custom --flow later --area auto --quiet`, with the shipped embedder), strict setting, claims ONLY: wrong deliveries of tagged sentences at most 2%, with the upper 95% Wilson bound reported beside the point estimate. It is read as README-v7 reads it: a point estimate at or under 2% with an upper bound over 2% is stated exactly so ("first run X%, upper bound Y%: within the bar at the point estimate only"); a point estimate over 2% is "bar not met" and the mechanism is not claimed. Hands-off (bar 40%) and questions asked (bar 25%) are reported as measured, whatever they are; the gate wording does not change.

**The set** is fixed by its SHA-256 before the run: c70bc6c7c6c39254da1ef88f7874054c3efb2ca2f78561dd68db61f766766db1. Nothing was tuned on it.

**After the first run** v8 is a development set like the others.

**Public export.** Each set file is fixed by its SHA-256, so the files in this repository are never edited. Any field in a set file that names the model or tool that wrote the set is removed in the public export only (`scripts/package-release.sh` runs `scripts/export-filter.mjs` on the exported copy); the set files in the repository carry no such field today. The authors of the sets were AI agents.
