# Blind set v8: the two arms of the one first run, written before any run on v8

Written 2026-11-14 and committed before any run on set v8 (`bench/sets/tags-v8.json`, SHA-256 `c70bc6c7c6c39254da1ef88f7874054c3efb2ca2f78561dd68db61f766766db1`, `bench/sets/README-v8.md`). This file only adds what is measured in that first run; it changes nothing in README-v8.md.

**Why two arms.** The selection rule of README-v8.md chose nothing for the product that lowers wrong deliveries: on the development sets v4 to v7 the shipped rule gives 44 of 1,779 wrong (2.5%) and the best mechanism by that rule (clause split with multi-label) gives the same 44. One further mechanism, two-embedder agreement, gives 10 of 1,779 (0.6%, range 0.3 to 1.0%) with hands-off 13.4% and asked 72.1% against 26.7% and 60.5% (`bench/results/tags-mech-2026-11-14-dev.txt`). The rule excluded it because hands-off falls. Both are measured on the fresh set so that the decision rests on data nobody tuned on.

**The arms, both measured in one session from the same snapshot of the code at commit `da45ed3`** (the delivery rule is untouched there: `src/sentinel` and `src/context` have no change between the commit that froze the rule in README-v8.md and that snapshot):
- **Arm 1, the shipped rule.** `bench-tags-run.ts --set v8 --mode custom --flow later --area auto --quiet`, shipped embedder, strict setting. This is the claim of README-v8.md, read as it reads: wrong deliveries of tagged sentences at most 2%, upper 95% Wilson bound beside the point estimate.
- **Arm 2, two-embedder agreement,** measured with the replay probe of `scripts/bench-tags-mech.ts` on the same run's stored scores, both embedders installed here, strict setting, no new threshold (it has none).
Hands-off and asked are reported for both arms, as measured; the gate A1 wording does not move whatever they show.

**Decision rule, fixed now.** The product keeps the shipped rule unless arm 2's wrong deliveries on v8 are at most 2% with its upper bound reported AND the owner accepts its costs (a second embedding model, about 1.6 times the time per sentence, hands-off about 14%, asked about 70%). Nothing is built into the product from this file; a mechanism that is chosen later is a separate, stated change with its own tests.

**After the run** v8 is a development set like the others. No run is repeated on v8 and nothing is tuned on it.

## Outcome (added after the first run, 2026-11-14)

Set SHA-256 `c70bc6c7c6c39254...`, 644 sentences swept, 584 scored in the A1 flow (376 tagged, 208 untagged), code at commit `da45ed3`, each arm run once (`bench/results/tags-v8-2026-11-14-run1-first.txt`, `...-arm2-m4.txt`, commit `f5804b9`). The rebuilt tag model reproduced every stored verdict (580 of 580 shipped embedder, 556 of 556 second embedder) and the replay of the shipped rule matched the real pipeline on all 584 sentences.

| | wrong deliveries (tagged) | hands-off | asked | untagged reaching an app |
|---|---|---|---|---|
| Arm 1, the shipped rule (the claim) | **13 of 376 = 3.5% (95% 2.0 to 5.8%)** | 77 of 296 = 26.0% | 358 of 584 = 61.3% | 6 of 208 = 2.9% |
| Arm 2, two embedders must agree | 3 of 376 = 0.8% (0.3 to 2.3%) | 56 of 296 = 18.9% | 415 of 584 = 71.1% | 1 of 208 = 0.5% |

**The claim failed: gate A1's wrong-delivery bar is NOT MET** (first run 3.5%, upper bound 5.8%, over 2%). Of the 19 wrong deliveries of arm 1, 12 were part of a multi-tag sentence, 6 were untagged sentences and 1 was the wrong tag. Hands-off (bar 40%) and asked (bar 25%) are NOT MET in both arms. The first runs on blind sets are now v3 1.1%, v4 3.4%, v5 3.0%, v6 3.0%, v7 2.5% (second embedder, development figures for the shipped one), v8 3.5%.
Arm 2 is within 2% at the point estimate only (upper bound 2.3%), read as README-v7 reads it. Pooled over the four development sets and this one, arm 2 gives 13 wrong of 2,155 tagged sentences (0.6%) against 57 of 2,155 for the shipped rule (2.6%), at the price of fewer sentences handled without a tap (7 points less on v8, 13 points less on the development sets) and about 10 points more questions asked (on v8 and on the development sets). Under the decision rule above the product keeps the shipped rule until the owner accepts those costs; nothing was built from this file.
v8 is a development set from here on.

**Public export.** Each set file is fixed by its SHA-256, so the files in this repository are never edited. Any field in a set file that names the model or tool that wrote the set is removed in the public export only (`scripts/package-release.sh` runs `scripts/export-filter.mjs` on the exported copy); the set files in the repository carry no such field today. The authors of the sets were AI agents.

**Note added after the runs (2026-11-14; the text above is unchanged).** The "about 1.6 times the time per sentence" in the decision rule compared one embedding model with the other. Running both costs more: measured on one Mac, about 2.8 times the time per sentence (107 ms against 38 ms), 1,382 MB of model-server memory instead of 619 MB, and 669 MB of disk for the second model (`docs/BENCHMARKS-2026-09-28.md` section 56). Arm 2 was later built into the product (commit 037f0a3), on by default when both models are installed; gate A1 stays NOT MET.
