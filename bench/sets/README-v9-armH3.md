# Tag layer: the flow line (the first answers a person gives in the review queue), three queue orders, the selection rule on the development sets, and arm H3 for v9

Written 2026-11-15 and committed BEFORE any number of the flow line below was computed on any set. Nothing in the flow model, the orders, the measures or the selection rule may change after a result is seen; a later dated section may only add the outcome, and the arm H3 entry for v9 is filled in once, before any v9 run. This file changes nothing in `bench/sets/README-v9.md`.

## Which line the gate row is judged on (decided now)

Gate A1 is judged on the COLD per-sentence line: the first run of a set in the gate's flow (tags made after the notes, the area chosen by the person's own examples, strict setting, one app per tag, no answers given), exactly as `bench/sets/README-v9.md` states. The FLOW line defined here is reported BESIDE the cold line, never instead of it, and no gate bar is read off it.

## The flow model (fixed now)

1. **Start.** The cold state of the gate's flow: `scripts/bench-tags-run.ts` setup (`--mode custom --flow later --area auto`, strict), the product code at the commit that runs it, both embedders installed (embeddinggemma:300m-qat-q8_0 sorts, mxbai-embed-large is the second), so the delivery rule is the shipped two-embedder agreement (`agreedTags`, `src/sentinel/pair.ts`). Embeddings come only from the cached files (`--embed-cache-only` behaviour: a text the cache does not hold stops the run); no model is asked.
2. **The queue.** The waiting sentences exactly as the scorer counts "asked" (`rowsOf` in `scripts/bench-tags-run.ts`: the area gate holds it, or the tag layer is unsure and the first embedder's two best guesses include a tag some app holds). The queue is recomputed after every answer.
3. **The person.** A simulated person answers the sentence at the head of the queue faithfully to the set's labels: a sentence with tags is answered with those tags; a sentence with none is answered "none of my tags" (Everything else). The answer is recorded with the product's own `recordUser`, exactly as `--curve` records it. The person never skips and never answers wrongly.
4. **The refit.** After every answer the product's own `sweep` runs (the tag stage `tagStage` in `src/sentinel/sweep.ts` refits both tag models from the built-in examples, the tags' own examples and every answered sentence as a positive example at weight 3, and judges every sentence again). No part of the refit is re-implemented.
5. **Budget.** N = 20 answers, and N = 40 (the same run continued). One answer is one tap: the queue shows one sentence with its suggestion, and Approve or another tag is one press. The product's "lines of one note that share a first guess answered together" and the tick list are not modelled.
6. **Scored on the rest.** After N answers, every sentence of the set that was not answered (whether or not it ever waited) is scored with the gate's measures: wrong = a tagged sentence that reached an app lacking one of its tags, over tagged sentences in the rest; hands-off = a one-tag sentence that reached its own app, over one-tag sentences in the rest; asked = still waiting, over the rest; untagged sentences that reached an app. Each with its 95% Wilson range. The cold line is the cold state scored on the SAME rest (the same sentences), so the two lines differ only by the answers.

## The three orders (fixed now)

- **Q0, file order (today).** The first waiting sentence in the scorer's row order (notes as imported, sentences in note order), as `--curve` does.
- **Q1, most uncertain first.** The waiting sentence with the smallest stored margin of the first embedder (its best tag's lead over the runner-up); ties in file order; a waiting sentence with no tag verdict goes last.
- **Q2, counterfactual flip-gain.** Planned in rounds of 10 answers (before answers 1, 11, 21 and 31). In each round a sample of 25 waiting sentences is drawn with a fixed pseudo-random generator (mulberry32, seed 20261115 plus the round number, over the waiting sentences in file order). For each candidate and each of its first embedder's two best guesses (a person's tag or a starter), both tag models are refitted with the product's `fitRidge` from exactly the examples the tag stage uses at that moment plus the candidate as a positive example of that guess at weight 3, and the other waiting sentences that would become sure under the shipped agreement rule at the strict setting are counted. The candidate's gain is the mean of its two counts. The 10 candidates with the highest gain (ties in file order) are answered in that order, each followed by the product's sweep as in point 4. The ranking never reads a label.

Nothing here is tuned (the sample of 25, the round of 10, the seed and the two-guess mean are fixed above), so leave-one-set-out has nothing to choose and each set's numbers are its own.

## The selection rule (fixed now)

A queue order is adopted for the product only if, on v4 to v8 (development; any tuned choice leave-one-set-out), its flow-line hands-off after 20 answers is at least 4 points above Q0's with wrong deliveries on the rest at most Q0's plus 0.3 points; it is pre-registered as arm H3 on v9 and reported either way.

Applied mechanically: the pooled counts of the five sets (hands-off as one-tag sentences reaching their own app over one-tag sentences in the rests; wrong as tagged sentences reaching a wrong app over tagged sentences in the rests). If both Q1 and Q2 pass, the one with the higher pooled hands-off at 20 answers is adopted. If a set cannot be measured before the cut (set v8 has no embedding cache today; it is built first if the computer is free), the rule is applied to the sets measured, the record names the missing set, and an order chosen on fewer than five sets says so wherever it is quoted.

Kill rule for Q2: if Q2 does not beat Q0 by 4 points of pooled hands-off at 20 answers, Q2 is dropped.

Ordering the queue only changes which question comes first. It is withhold-only for apps: no sentence becomes readable by an app without the person's own answer, and every delivery is still decided by the shipped rule.

**Reported for every order**, per set and pooled, at N = 20 and N = 40: the cold line and the flow line on the same rest (hands-off, asked, wrong with the 95% Wilson range, untagged reaching an app) and taps (N). Script: `scripts/bench-tags-flow.ts`. Output: `bench/results/tags-h3-flow-2026-11-15-dev.txt`.

## Scope for this release (added 2026-11-15, before the selection rule was applied)

A queue order that passes the rule above is a candidate for a later release. It is NOT built into this release: no file under `src/` changes for arm H3, and the review queue keeps today's order. On v9 the flow line is reported as a replay arm beside the cold line; the gate row stays judged on the cold line.

How the runs went, recorded as it happened (nothing in the model, the orders, the measures or the rule changed):

- The first runs on v5, v6 and v7 stopped at the sweep's model discovery when the model server was busy with other work. From then on the replay answers the sweep's two discovery calls itself (both embedders installed, nothing loaded) and asks no model server at all; every embedding still comes from the cache files, and a text they do not hold still stops the run.
- The v4 run stopped after Q2's 40th answer and before it wrote its file; its numbers are read from its run log (`scripts/bench-tags-flow.ts --pool` reads a log line for line). The log does not hold untagged sentences reaching an app, which the table marks as not recorded.
- Set v8 had no embedding cache; one was built with `scripts/bench-tags-run.ts --set v8 --embed-cache <file>` (both embedders, the gate flow) before its replay.
- N = 40 was measured on v4 for Q0 and Q1 only. The other sets were run at N = 20, the budget the selection rule reads.
- Sets v6, v7 and v8 were not measured. After the replay stopped asking the model server, their runs made no progress for over ten minutes at no processor use while this computer's disk was stalled by other work, and were stopped before the deadline. Set v8's embedding cache was built; its replay did not run.

## Outcome (added after the runs)

Record: `bench/results/tags-h3-flow-2026-11-15-dev.txt` (script `scripts/bench-tags-flow.ts`). Measured on two of the five development sets, v4 and v5; v6, v7 and v8 were not measured (above). The rule is applied, as written, to the sets measured, and the reading is provisional.

| 20 answers, pooled v4 + v5, scored on the sentences not answered | hands-off | asked | wrong (95% range) |
|---|---|---|---|
| Q0, file order: flow / cold on the same sentences | 67 of 678 (9.9%) / 65 (9.6%) | 71.6% / 74.6% | 3 of 876 (0.3%, 0.1 to 1.0) / 3 |
| Q1, most uncertain first: flow / cold | 70 of 687 (10.2%) / 66 (9.6%) | 71.5% / 74.8% | 3 of 884 (0.3%, 0.1 to 1.0) / 3 |
| Q2, counterfactual flip-gain: flow / cold | 80 of 684 (11.7%) / 66 (9.6%) | 71.2% / 74.6% | 5 of 877 (0.6%, 0.2 to 1.3) / 3 |

Selection rule: Q1 is 0.3 points of hands-off above Q0, Q2 is 1.8 points above (with wrong 0.23 points above); the rule needs 4 points. **No order is adopted.** By the kill rule, Q2 is dropped on these sets. The two sets disagree (Q2 on v5: +3.8 points, 57 of 314 against 45 of 313; on v4: +0.2), so the three unmeasured sets could move the pooled figure either way; nothing here supports building any order. Taps: 20 answers are 20 taps in every order. The gate row is unchanged: it is judged on the cold line.

## Arm H3 for v9 (filled in before any v9 run)

Arm H3 on v9, fixed before any v9 run: **the flow line of today's order (Q0) only**, reported as a replay arm beside the cold line, never instead of it, and no gate bar is read off it. No queue order is pre-registered as a candidate (none passed on the sets measured). It is measured once, after the v9 claim run, with `scripts/bench-tags-flow.ts --orders Q0 --steps 20,40` on each of v9a, v9b and v9c (the loader refuses v9 today, so nothing of v9 is opened before the claim run; v9 is added to it then, and nothing else in the script changes), with the measures and the flow model above: hands-off, asked and wrong with the 95% Wilson range on the sentences not answered, beside the cold line on the same sentences, per sub-set and pooled. If the replay cannot be run, the v9 report says so and gives the cold line alone.
