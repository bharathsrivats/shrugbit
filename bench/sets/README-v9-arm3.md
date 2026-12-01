# Tag layer: how the runner-up is read, the selection rule on the development sets (and, if one is chosen, arm 3 for v9)

Written 2026-11-15 and committed BEFORE any number for the candidates below was computed. Nothing in the selection rule may change after a result is seen; a later section may only add the outcome and, if a candidate is chosen, arm 3 for v9. This file changes nothing in `bench/sets/README-v9.md`: its claim stays on the frozen shipped rule.

**Why.** The shipped one-model rule (`isSure` in `src/sentinel/tagger.ts`, strict setting) takes the runner-up over all 26 classes: the person's ten tags and the sixteen built-in starter tags. A starter on the same topic as the person's own tag (for example `starter:work` beside the person's `work`) then blocks a sentence that is plainly about the person's tag. Two exploratory notes written earlier on 2026-11-15, outside the repository, replayed related but different rules (starters as background, a fixed starter discount); none of the exact candidates below has been scored before this commit.

**Evidence.** Only the development sets v4, v5, v6, v7 and v8, read from the stored score vectors of both embedders in `tests/fixtures/tag-pair-evidence-2026-11-14.json.gz` (each source probe file named there with its SHA-256). No file of set v9 is opened: not `tmp/tags-v9*`, not `bench/sets/tags-v9*.json`, not `scripts/*v9*`. Strict setting, one app per tag, the gate A1 measure exactly as `tests/tag-pair.test.ts` and `scripts/bench-tags-mech.ts` score it (wrong = a tagged sentence delivered to an app whose tag is not its only tag; hands-off = a one-tag sentence delivered to its own app; asked; untagged sentence reaching an app). The replay of the shipped one-model rule must match the stored verdicts of the real pipeline on every sentence, or the run stops.

**Areas, from the code.** A starter's area is the area of its bucket in `STARTER_TAGS` (`src/context/tags.ts`); an area is locked when `SILO_INFO` gives it the locked posture (`src/context/silo.ts`: identity, health, money, beliefs), which is also what makes a tag `sensitive`. So the locked starters are `medical`, `money`, `identity` and `beliefs`. A person's tag's area is the area the benchmark filed it under when it made the tag in the shipped embedder's run (`createTag` with `area auto`; printed in the `notes; tags` line of each set's run record), which is the product's `Tag.silo`. A person's tag is locked when its area is locked.

## The candidates (fixed now)

For a sentence whose top-1 class (over all 26) is one of the person's tags T, the runner-up R is read in a changed way; when the top-1 is a starter, nothing changes (the all-class runner-up, as shipped). The changed rule is then `isSure(s1 - R, R)` at the strict thresholds, on the same rounding to four decimals the product stores.
- **C1, alias fold.** R = the highest score of every class except T and except the starters in T's own area (the stock counterpart of T). Every other starter counts at full weight. On every development set each starter with the same name as a tag of the person also lies in that tag's area (checked by the replay, which stops if not), so the same-name case adds nothing beyond the same-area case here.
- **C2(lambda), user-tag runner-up.** R = the highest of: every other tag of the person at full weight; every locked starter at full weight; lambda times the highest non-locked starter. A locked starter is never discounted and never ignored. Lambda is chosen from {0, 0.25, 0.5, 0.6, 0.7, 0.75, 0.8, 0.9} by leave-one-set-out (below).
- Each of C1 and C2 in three forms. **single**: the first embedder alone. **agree**: both embedders sure of the same tag by the same changed rule (the shape of `agreedTags` in `src/sentinel/pair.ts`). **veto**: the first embedder sure by the changed rule, and the second embedder names the same top-1 and its changed runner-up is under the strict `second` threshold (0.2, not tuned).
- Each of these six also in a **guarded form (-G)**: a sentence in the guard set (below) as seen by the evidence the form reads (first embedder for single, both embedders for agree and veto) gets the verdict of the shipped counterpart instead (single-G: the shipped one-model rule; agree-G and veto-G: the shipped two-embedder agreement).
That is twelve candidates. If the second model is missing, the product would apply a single form only if that same single form itself passed the selection rule; otherwise it applies the shipped one-model rule.

**Leave-one-set-out.** For each held-out set, a candidate's free choices are made on the other four sets only and then applied unchanged to the held-out set; each set's numbers come from the fold in which it was held out, and the pooled numbers add those five. C2's lambda: the value with the highest pooled hands-off on the four sets subject to all of: wrong at most 1.0%, untagged reaching an app no higher in rate than the shipped one-model rule's on those four, and the guard holding on those four; ties go to fewer asked, then to the larger lambda. If no lambda meets those limits on the four, that fold uses the shipped counterpart. C1 and the veto threshold have no free choice.

## The selection rule

Choose the candidate with the highest pooled hands-off subject to ALL of: pooled wrong deliveries at most 1.0% (leave-one-set-out: the numbers for each set come from thresholds or choices made on the other four), untagged sentences reaching an app (pooled rate) no higher than the shipped ONE-model rule's, and the guard below holds on every development sentence; ties to fewer asked; if none beats the shipped two-embedder agreement's hands-off (14.4%, 242 of 1,686) under these limits, nothing is chosen.

**The guard (a property, checked sentence by sentence, not a statistic).**
- The guard set: every development sentence for which, in either embedder, the top-2 classes include a locked-area class (a locked starter or a person's tag in a locked area), or any locked-area class scores at least the shipped floor (0.35).
- G1: no sentence of the guard set is delivered by the candidate to any app that the shipped one-model rule would not deliver it to.
- G2: no sentence anywhere is newly delivered (to an app the shipped one-model rule would not deliver it to) while its labels carry a tag that app lacks. An untagged sentence carries no tag, so it is not a G2 failure; it counts under the untagged limit.
The guard holds when G1 and G2 both count zero. G2 is the stricter of the two readings of the guard; the looser reading (G1 alone) is reported beside it, labelled as not used by the rule.

**Reported for every candidate**, per set and pooled: hands-off, wrong deliveries with the 95% Wilson range, asked, untagged reaching an app, and the newly delivered sentences counted against the shipped two-embedder rule and against the shipped one-model rule, each split into truly wrong (a tag the app lacks) and untagged. A candidate that delivers any sentence the shipped one-model rule does not is flagged NEW-DELIVERY; it must pass the guard and the wrong-delivery limit like every other. Output: `bench/results/tags-runnerup-2026-11-15-dev.txt`. The rule is applied mechanically by the replay script; the outcome is added below without changing anything above.

## Outcome (added after the replay, 2026-11-15)

Replay: `scripts/bench-tags-runnerup.ts`, output `bench/results/tags-runnerup-2026-11-15-dev.txt` (run twice, identical output). The replay of the shipped one-model rule matched the real pipeline on all 3,484 sentences, and C2 at lambda 1 reproduced the shipped one-model rule and the shipped agreement on every sentence (a self-check of the replay).

**CHOSEN: nothing.** No candidate beats the shipped two-embedder agreement (242 of 1,686 hands-off, 13 of 2,155 wrong) under the limits. Pooled, held-out numbers:

| candidate | hands-off | wrong (95% range) | asked | untagged to an app | newly delivered vs one-model (wrong) | why excluded |
|---|---|---|---|---|---|---|
| C1-agree | 22.1% | 20 = 0.9% (0.6 to 1.4) | 67.6% | 9 | 83 (3) | G1 74, G2 3 |
| C1-veto | 24.4% | 24 = 1.1% | 65.0% | 17 | 92 (3) | wrong over 1.0%, G1 83, G2 3 |
| C1-agree-G | 15.4% | 15 = 0.7% | 71.2% | 8 | 9 (1) | G2 1 |
| C1-veto-G | 15.4% | 15 = 0.7% | 70.9% | 10 | 9 (1) | G2 1 |
| C2-agree-G | 15.5% | 15 = 0.7% | 71.1% | 8 | 14 (1) | G2 1 |
| C2-veto-G | 15.7% | 16 = 0.7% | 70.6% | 12 | 14 (1) | G2 1 |
| C1-single, C1-single-G | 34.1%, 27.4% | 3.2%, 2.9% | | | | wrong over 1.0%, guard |
| C2 single, agree, veto (unguarded) | as shipped | | | | 0 | no lambda met the limits on any four sets, so every fold used the shipped counterpart |

Why the lift is small: 2,597 of the 3,484 sentences are in the guard set, because 33 of the 50 tags of the person on these sets lie in a locked area. Of the 764 one-tag sentences the one-model rule withholds although its top-1 is right (518 with a starter as runner-up), 622 (409) are in the guard set, where no candidate may deliver more than the one-model rule. The one G2 failure shared by C1-agree-G, C1-veto-G and C2-agree-G is v8:multi-15, truly paddle plus money, newly delivered to the paddle app: a money part, outside the guard set because money was neither in the top-2 nor at the floor in either embedder. Under the looser reading of the guard (G1 alone, not used by the rule) the four guarded agree and veto forms would pass, for 1.0 to 1.3 points of hands-off.

No arm 3 is added for v9. The product keeps the shipped rule.
