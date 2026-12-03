# Helper tuning, 3 December 2026: one lever per row, development sets only

Sets: v9a and v10, both spent (v10 was measured once on 2 December and is now development data). Nothing here is a result of record.
Harness: `bench/results/helper-tune-2026-12-02/tune2.py` (questions) and `score2.py` (counts); raw answers in
`bench/results/helper-tune-2026-12-03/raw2/`. One model job at a time.

**Coverage** = of the waiting sentences that truly carry a tag that can be offered, how many got a RIGHT suggestion. **Wrong rate** =
wrong offers over all offers (95% Wilson range). **Offers on untagged** = suggestions on waiting sentences that carry no tag (all wrong),
counted separately. Taps: one per card of up to eight alike suggestions, plus one per wrong suggestion taken out.

Baseline (shipped question, `verify+strict+title`; v10, all ten tags, 297 waiting, 217 carry a tag, 80 carry none):

| Run | Offered | Right | Wrong | Wrong rate (95% Wilson) | Coverage | Offers on untagged | Taps |
|---|---|---|---|---|---|---|---|
| today: the sorter's first guess alone | 254 | 165 | 89 | 35.0% (29.4% to 41.1%) | 165 of 217 (76.0%) | 56 of 80 | 126 |
| 8B shipped question | 129 | 120 | 9 | 7.0% (3.7% to 12.7%) | 120 of 217 (55.3%) | 3 of 80 | 31 |
| 14B shipped question | 116 | 115 | 1 | 0.9% (0.2% to 4.7%) | 115 of 217 (53.0%) | 0 of 80 | 21 |
| 8B and 14B both (shipped) | 97 | 97 | 0 | 0.0% (0.0% to 3.8%) | 97 of 217 (44.7%) | 0 of 80 | 17 |
| 8B, then 14B where 8B said no (cascade) | 148 | 138 | 10 | 6.8% (3.7% to 12.0%) | 138 of 217 (63.6%) | 3 of 80 | 33 |
| 14B: first, then second guess | 140 | 139 | 1 | 0.7% (0.1% to 3.9%) | 139 of 217 (64.1%) | 0 of 80 | 22 |
| 8B: first, then second guess | 143 | 134 | 9 | 6.3% (3.3% to 11.5%) | 134 of 217 (61.8%) | 3 of 80 | 31 |
| 8B first, 14B first, 8B second, 14B second | 164 | 154 | 10 | 6.1% (3.3% to 10.9%) | 154 of 217 (71.0%) | 3 of 80 | 34 |
| 14B first, 14B second, then 8B first, 8B second | 164 | 158 | 6 | 3.7% (1.7% to 7.8%) | 158 of 217 (72.8%) | 3 of 80 | 31 |
| 8B and 14B both on first; else both on second | 108 | 108 | 0 | 0.0% (0.0% to 3.4%) | 108 of 217 (49.8%) | 0 of 80 | 17 |

## One row per lever (development data; v10 numbers above unless named)

| # | Lever | What was run | Effect on coverage | Effect on wrong | Verdict |
|---|---|---|---|---|---|
| 1 | Ask about the sorter's second guess after a "no" | 8B and 14B, v10, only where the first guess was not kept (89 and 100 questions) | 14B 115 to 139 of 217 (53.0% to 64.1%); 8B 120 to 134 (55.3% to 61.8%) | 14B 1 to 1; 8B 9 to 9 (no new wrong) | **Adopted** (built: `helperPlan`, second-guess evidence voided when either guess changes) |
| 2 | 8B everywhere, then 14B on disputes (8B said no) | stored answers, no new run | 8B 120 to 138 (63.6%); with second guess on both, 154 to 158 (71.0% to 72.8%) | 9 to 10; with second guess 10 (8B asked first) or 6 (14B asked first) | Not adopted tonight: biggest coverage gain, but it needs both models (about 14.5 GB) loaded on a 16 GB Mac, alternating per sentence, and adds wrong suggestions over 14B alone (1 to 6). Next candidate, run by model in two passes |
| 3 | Both models must agree | stored answers | down to 97 (44.7%); with second guess 108 (49.8%) | 0 | Not adopted: safest, but lowers coverage, the opposite of the goal |
| 4 | Whole-note judgement (other sentences of the note shown) | 8B on v9a (2 December run, `verify+strict+title+note`) | 212 to 218 right of 437 waiting | 12 to 15 | Not adopted: +6 right for +3 wrong |
| 5 | Per-tag "counts" / "does not count" lines from the person's earlier decisions (approved cards), simulated in arrival order, never the target | 8B, v10, `learn+neg` (harness built: `tune2.py`) | not measured: stopped twice unfinished (02:47, to free the lease for the blind run; 03:49, at sentence 150 of 297 after 22 minutes, about 9 s a question because every question carries a different prompt, so it could not finish before the 04:15 stop). The harness keeps no partial answers | not measured | Open. Building it would also send the person's decided sentences to the model as context, a new input that needs its own privacy cells |
| 6 | Confident no-tag (model says no tag fits: leaves the queue, stays private) | 8B on v9a (2 December run, `best`: "none" and "no") | would clear 105 waiting sentences | 19 of those 105 truly carry a tag (18%) | Not adopted: one in five would leave the queue wrongly (stays private, but the person never gets asked) |
| 7 | More starter examples (six instead of four) | 8B on v9a (2 December, `shots6`) | 212 to 212 | 12 to 13 | Not adopted |

## Winner and what happened next

Picked at 02:44 (before 03:15): lever 1, the second guess, one model. Built in `src/connect/helper.ts` (`helperPlan`, second-guess
evidence) and `src/server.ts` (the Review page offers the agreed guess; every page rule still applies after it), with tests in
`tests/helper.test.ts` and replays in `tests/helper-replay.test.ts`. Then measured once on fresh blind set v11
(`bench/results/helper-blind-v11-2026-12-03/README.md`): as the product behaves, 14B coverage 89 to 98 of 162 (54.9% to 60.5%) with
1 wrong of 99; 8B 92 to 96 of 162 with 2 wrong of 98. Smaller gain than on v10 (64.1% there), as expected of a lever chosen on v10.

Next candidates, in order: the 8B-then-14B cascade run as two passes by model (v11 answers, not built: 104 of 162, 1 wrong of 105);
learning from approved cards (needs its own privacy cells: decided sentences become model context).
