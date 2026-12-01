# Tag layer: a stronger third embedder (bge-m3), the selection rule on the development sets (and, if one is chosen, arm H5 for v9)

Written 2026-11-15 and committed BEFORE any score of bge-m3 on a development sentence was obtained and before any number for the variants below was computed. Nothing in the selection rule, the variants or the guards may change after a result is seen; a later section may only add the outcome and the arm H5 entry for v9. This file changes nothing in `bench/sets/README-v9.md`: its claim stays on the frozen shipped rule.

**Why.** The shipped rule (`agreedTags` in `src/sentinel/pair.ts`) delivers a sentence with no tap only when both embedders (embeddinggemma:300m-qat-q8_0 and mxbai-embed-large) are sure, by the strict delivery rule `isSure`, of the same tag. On the development sets v4 to v8 that gives 13 wrong deliveries of 2,155 tagged sentences (0.60%), 242 of 1,686 one-tag sentences handled with no tap (14.4%), and asks about 72% of sentences. The sets are multilingual (Sinhala, Tamil, Arabic, Russian, Korean, Kyrgyz, Tongan and others), where both embedders are weaker than a model trained for many languages. The model tried here is bge-m3 (1024 dimensions, 8-bit, 634 MB), installed locally as `bge-m3:latest`.

## The scores (fixed now)

- **bge-m3's scores** come from one probe run per set, the same pipeline that produced the second embedder's probe (`bench/results/tags-v8-2026-11-14-arm2-m4.txt`): `npx tsx scripts/bench-tags-run.ts --set vN --mode custom --flow later --area auto --quiet --strictness strict --embed bge-m3:latest --embed-cache <file> --probe <file>`, from a `git archive HEAD` snapshot taken after this file is committed, in a new folder outside the repository, caches and probes outside the repository. The probe stops unless the rebuilt tag model reproduces every stored verdict. Commands, wall times and the `ollama list` digests are recorded at the top of the result file. bge-m3 gets no instruction prefix (the tag stage gives one only to embeddinggemma, `src/sentinel/tagger.ts`).
- **The other two embedders' scores** are the stored probes the shipped rule was measured on (the sources of `tests/fixtures/tag-pair-evidence-2026-11-14.json.gz`: `probe-shipped-vN.json` from embeddinggemma's run, `probe-second-vN.json` from mxbai-embed-large's run). They are not re-run.
- Rows are matched across the three probes by note id, sentence text and occurrence. A sentence missing from a probe a variant uses counts as that model not answering: the sentence waits under that variant.

## The variants (fixed now)

G, X and B are the tags embeddinggemma, mxbai-embed-large and bge-m3 are each sure of by the shipped strict rule on the full score vector, rounded as the product stores it (exactly as `sureTagOf` reads it), or none. A delivered sentence goes to the app of its one tag, as today.

- **One-model numbers, each embedder alone:** G alone (the shipped one-model rule), X alone, B alone (= E1).
- **E1, bge-m3 alone:** deliver B.
- **E2, agreement of embeddinggemma and bge-m3:** deliver T when G = B = T.
- **E3, agreement of mxbai-embed-large and bge-m3:** deliver T when X = B = T.
- **E4, two of three with no conflict:** deliver T when at least two of G, X, B name T and none of them names a tag other than T.
- **E5, all three:** deliver T when G = X = B = T.
- **Reference, the shipped agreement:** deliver T when G = X = T.

Nothing in these variants is tuned (no threshold, no weight), so leave-one-set-out has nothing to choose and each set's numbers are its own.

**The pipeline around the tag verdict** (the area gate, whether the stage judged the sentence at all, which app may receive a sentence of a tag, and the asked measure's top two) comes from the real run of the variant's PRIMARY sorter, the model the product would sort with: embeddinggemma for G alone, the agreement, E2, E4 and E5 (it leads `SORT_EMBED_PREFERENCE` in `src/understand/ollama.ts`); mxbai-embed-large for X alone and E3; bge-m3 for E1. Each of these primaries' one-model replay must match its own real run on every sentence (delivered and asked), or the run stops. Every variant is ALSO reported under embeddinggemma's pipeline, labelled so; the selection uses the primary's pipeline.

## The selection rule

Choose the variant with the lowest pooled wrong deliveries at or under the shipped two-embedder agreement rule's (0.60%) on v4 to v8 (anything tuned: leave-one-set-out); among those the highest hands-off; then the fewest asked. Guards (property tests): a sentence with a sensitive or locked-area tag or starter in its top two never reaches an app lacking it; untagged sentences reaching an app (pooled rate) no higher than the shipped agreement rule's; a variant that delivers any sentence the shipped ONE-model rule would not must pass the wrong-delivery limit as measured. A variant needing a third model installed is adopted only if its hands-off gain over agreement is at least 3 points (the cost of a third model, about 634 MB disk and about 1.4 times the time per sentence of agreement, is stated beside it). If nothing qualifies, nothing is chosen. Adoption on v9 (pre-registered here): built into the product only if the pooled v9 first-run wrong deliveries are at most 1.0% and its hands-off exceeds the agreement arm's; reported either way.

**How it is applied, fixed now.**
- *Measures* (the gate A1 measure exactly as `scripts/bench-tags-mech.ts --m1agree` and `tests/tag-pair.test.ts` score it, strict setting, one app per person's tag): wrong = a tagged sentence delivered to an app whose tag is not its only tag; hands-off = a one-tag sentence delivered to its own app; asked = the area gate held it, or it was judged, waits, and the primary's top two include a person's tag; untagged reaching an app. The replay of the agreement must give 13 of 2,155 wrong and 242 of 1,686 hands-off, or the run stops.
- *Qualifying.* "At or under 0.60%" is the bar a variant must meet: at most 13 pooled wrong deliveries of the same 2,155 tagged sentences. The variant set is E1 to E5. Among qualifying variants whose guards all hold: the highest pooled hands-off, then the fewest asked, then the fewest wrong. The question is whether bge-m3 raises hands-off, so a qualifying variant is chosen only if its hands-off is above agreement's 242 of 1,686; one that is not (for example a stricter one with fewer wrong deliveries and fewer hands-off) is reported, not chosen.
- *Third model.* E4 and E5 need three models installed; each is chosen only if its pooled hands-off is at least 3 points above agreement's (at least 17.4%, measured as hands-off share of the 1,686 one-tag sentences). E1, E2 and E3 replace a model rather than add one; their disk and time costs are stated beside them too.
- *Guard 1* (new deliveries against the one-model rule): every sentence the variant delivers to an app the shipped one-model rule (G alone, embeddinggemma's pipeline) would not deliver it to is counted and split into truly wrong and untagged; the guard holds when the variant's pooled wrong deliveries meet the limit above.
- *Guard 2* (locked areas): the locked-area classes are the locked starters (`medical`, `money`, `identity`, `beliefs`, whose areas have the locked posture in `SILO_INFO`, `src/context/silo.ts`) and every person's tag filed under a locked area (the table `USER_AREA` in `scripts/bench-tags-runnerup.ts`). For every sentence the variant delivers to an app the shipped agreement does not deliver it to, every locked-area class among the top two classes of ANY of the three embedders must be the tag of the app it reaches. The guard holds when this fails on zero sentences.
- *Guard 3* (untagged): pooled untagged sentences reaching an app at most agreement's count (8 of 1,329) on the same denominator.

**Reported for every variant**, per set and pooled: wrong with the 95% Wilson range, hands-off, asked, untagged reaching an app, newly delivered against agreement (and how many of those are wrong or untagged), newly delivered against the one-model rule, and the guard counts. Output: `bench/results/tags-h5-third-embedder-2026-11-15-dev.txt`, written by `scripts/bench-tags-h5.ts`, which applies the rule mechanically.

## If a variant is chosen (fixed now)

It is built into `src/sentinel` with the set of embedders as a short list and each model's evidence stored with the verdict. A model that is not installed: the best rule the installed models allow applies (never looser than what those models give today), and the Tags page says which rule is on. A model that errors on a sentence: that sentence waits. The product code must reproduce the replay numbers exactly on the stored evidence, or the change stops. Time per sentence and memory are measured and stated.

## Adoption on v9 (pre-registered here)

The chosen variant is built into the product only if its pooled v9 first-run wrong deliveries are at most 1.0% and its hands-off exceeds the agreement arm's; it is reported either way. If nothing is chosen, no arm H5 is added for v9, and this section says "none chosen" before any v9 run.

## Outcome so far (added 2026-11-15 after the replay; nothing above was changed)

**Incomplete: the rule is not yet applied on all five sets, and nothing is chosen.** bge-m3's probes exist for v4, v5 and v6 (896, 650 and 677 sentences; each run's rebuilt tag model reproduced every stored verdict). v7 and v8 were not run before the release freeze: on this shared machine the model server, busy with other workstreams' language-model runs, twice did not answer the pipeline's start-up check for v6 in time, and an earlier attempt at 09:11 timed out on all five sets with nothing kept. Nothing is built into this release.

**Measured, v4 to v6 pooled** (strict setting, one app per tag, each variant in its primary's pipeline; `bench/results/tags-h5-third-embedder-2026-11-15-dev.txt`): agreement (shipped) wrong 7 of 1,338 (0.5%), hands-off 110 of 1,042 (10.6%), asked 73.4%; E1 bge-m3 alone 20 of 1,338 (1.5%), 169 of 1,042 (16.2%); E2 embeddinggemma+bge-m3 4 of 1,338 (0.3%), 92 of 1,042 (8.8%); E3 mxbai+bge-m3 9 of 1,338 (0.7%), 84 of 1,042 (8.1%); E4 two of three 17 of 1,338 (1.3%), 165 of 1,042 (15.8%); E5 all three 1 of 1,338 (0.1%), 63 of 1,042 (6.0%). For comparison, embeddinggemma alone 29 of 1,338 (2.2%), 244 of 1,042 (23.4%); mxbai alone 25 of 1,338 (1.9%), 181 of 1,042 (17.4%). The replay of each model's real run matched it on every sentence.

**What is already settled by the measured sets.** The limit is 13 wrong deliveries pooled over v4 to v8, and a count can only grow: E1 (20) and E4 (17) are already over it and cannot qualify whatever v7 and v8 give. E5 is out by construction (it delivers only what agreement delivers, so its hands-off can never exceed agreement's). Still open: E2 would need at least 151 hands-off on v7 and v8 where agreement gave 132 (so far it trails agreement by 18) with at most 9 more wrong; E3 would need at least 159 where agreement gave 132 (so far it trails by 26) with at most 4 more wrong. Those two are unlikely to qualify, but that is an inference, not the measured outcome.

**How to resume.** The caches and probes stay outside the repository (the H5 cache folder holds `probe-bge-v4.json` to `probe-bge-v6.json`, their embedding caches and `resume-probes.sh`). On a quiet machine, run `resume-probes.sh` (it makes the missing probes v7 and v8 from the same code snapshot), then `npx tsx scripts/bench-tags-h5.ts --dir <stored probes> --third <H5 cache folder>`, which applies the rule mechanically on all five sets.

## Arm H5 for v9 (pre-registered before any v9 run)

None chosen. No arm H5 is added for the v9 claim run, and no bge-m3 variant is built into this release. The two variants that need a third model installed are settled on the development sets already (E4 over the wrong-delivery limit, E5 unable to raise hands-off), so neither is a candidate. If the resumed run on v7 and v8 makes E2 or E3 qualify, it is at most a candidate for a later release, pre-registered then for a fresh set; until then any v9 replay of bge-m3 is descriptive only, never an arm or a claim.
