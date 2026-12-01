# Blind set v6 for the tag layer: what will be claimed, written before the set exists in the repository and before any run

Written 2026-11-13, committed BEFORE `tags-v6.json`, its SHA-256 and its first run, so that nothing below can be chosen after a score is seen.

**The set.** Code-blind authors that open nothing but their own contract (`persona.json`, written by the first author): a Filipina
pharmacy technician in Doha; ten tags (remit, permit, shift, health, kids, faith, housing, study, romance, homeland), nine pair conventions,
ten labelling rules. 420 items in the same six kinds and counts as v4 and v5 (clear 120, subtle 40, multi 50, overlap 50, distractor 125,
trap 35). The labels are the authors' own; no second person reviewed them. The set has never been scored and no rule was tuned on it.

**The rule under test.** The delivery rule of commit `a4539b8` (best tag's score at least 0.35, runner-up under 0.2 and at most half of the best
score, lead at least 0.05), frozen: no change to `src/sentinel` or `src/context` between this commit and the run.

**The one claim.** The first run on this set, in the flow of gate A1 (tags made after the notes, area chosen by the person's own examples,
`bench-tags-run.ts --set v6 --mode custom --flow later --area auto --quiet`), at the strict setting, claims ONLY the wrong-delivery bar:
wrong deliveries of tagged sentences at most 2%, with the upper 95% bound (Wilson) reported beside the point estimate. If the upper bound is
over 2%, the claim is "first run X%, bar not met" and the work on this rule stops there. Hands-off delivery (bar 40%) and questions asked (bar
25%) are reported and stay NOT MET whatever they show; no wording on any page softens.

**Measured beside it, not claimed.** Hands-off, asked, wrong by type, the three settings, and the two development measurements of
2026-11-13 repeated on this set for reference (cluster purity, questions on demand), the latter two only as measurements.

**After the first run** this set is a development set for anything that follows, like v3, v4 and v5.

## Outcome (added after the run, 2026-11-13)

Set bytes: SHA-256 `9f99b547048bfac6...` (`tags-v6.sha256`; the merge took the files of four code-blind authors: persona, clear items, subtle and multi items, overlap items, distractors and traps; the author first asked for the subtle, multi and overlap items stopped on a connection error after about three hours, and two replacement authors wrote them in two files, with no result seen). 420 items, 677 sentences. The first run, at the strict setting, is on the rule frozen at `a4539b8`: 13 of 434 tagged sentences wrong = 3.0%, 95% Wilson range 1.8 to 5.1%. The upper bound is over 2%: the claim is "first run 3.0%, bar not met", and the work on this rule stops, as written above. For comparison only, the old rule on the same set gave 15 of 434 = 3.5% (`bench/results/tags-v6-2026-11-13-old-rule-comparison.txt`). Hands-off 26.6% and asked 55.5% are NOT MET.

**Public export.** Each set file is fixed by its SHA-256, so the files in this repository are never edited. Any field in a set file that names the model or tool that wrote the set is removed in the public export only (`scripts/package-release.sh` runs `scripts/export-filter.mjs` on the exported copy); the set files in the repository carry no such field today. The authors of the sets were AI agents.
