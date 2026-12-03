# Gate A1 after four changes, on the unused blind set v12c: measured once (3 December 2026)

**Result: gate A1 is NOT MET.** Hands-off is 8.3% against a bar of 40%. Wrong deliveries are 0.7%, but the upper end of the range is
far above 2% (too few deliveries to prove 2%). Questions meet the bar when apps hold 1 or 2 of the ten tags and not at 3. The
standing rule, granted for every everyday tag at the bound fixed before the run, changes nothing: no confidence level could be
certified, so it approves nothing. Nothing was tuned after the run.

The plan, the bars, the fixed bound and the predictions were committed before v12c was opened (`PREREG.md`). v12c is one made-up
person, written on 3 December by an author who saw only a contract, fixed by SHA-256 before any run, and never read or run until
this run (`bench/sets/tags-v12c.*`). Run script `run-final.sh`; counts by `score.py` (the rules of the earlier record's
`score-a1.py`, which was also run on the same sweep and agrees on the no-tap arm: `final/score-a1-auto.md`); every model answer is
in `cache-qwen3-14b.jsonl`. Development figures, one lever per row: `gates/p9/tune.md`.

## The three A1 numbers (v12c, 400 sentences; the shipped flow)

Mean over every choice of k tags held by k single-tag apps (10, 45, 120 choices); 95% Wilson ranges on the mean counts.

| Arm, apps hold | Wrong deliveries (bar: upper end at most 2%) | Hands-off (bar: at least 40%) | Questions waited (bar: at most 25%) |
|---|---|---|---|
| No taps, no standing rule, 1 tag | 0.2 of 30.1 = 0.7% (0.0 to 12.5%) **NOT MET** | 1.9 of 22.8 = 8.3% (2.2 to 26.4%) **NOT MET** | 44.8 of 400 = 11.2% (8.5 to 14.7%) met |
| 2 tags | 0.4 of 59.4 = 0.7% (0.1 to 7.3%) **NOT MET** | 3.8 of 45.6 = 8.3% (3.2 to 19.9%) **NOT MET** | 86.7 of 400 = 21.7% (17.9 to 26.0%) met |
| 3 tags | 0.6 of 87.9 = 0.7% (0.1 to 5.4%) **NOT MET** | 5.7 of 68.4 = 8.3% (3.8 to 17.3%) **NOT MET** | 125.7 of 400 = 31.4% (27.1 to 36.1%) **NOT MET** |
| Standing rule for every everyday tag at the fixed bound (1 wrong in 100), 1, 2, 3 tags | the same three rows: no level was certified, so the rule approved nothing | 8.3% **NOT MET** | the same |
| Every helper card accepted (an assumption, not a person), guard on, 1 tag | 0.2 of 30.1 = 0.7% (0.0 to 12.5%) **NOT MET** | a card is a tap; with one tap per card 11.4% (3.7 to 30.3%) | 43.8 of 400 = 10.9% (8.3 to 14.4%) met |
| 2 tags | 0.4 of 59.4 = 0.7% (0.1 to 7.3%) **NOT MET** | with one tap per card 11.4% (5.0 to 23.8%) | 84.8 of 400 = 21.2% (17.5 to 25.5%) met |
| 3 tags | 0.6 of 87.9 = 0.7% (0.1 to 5.4%) **NOT MET** | with one tap per card 11.4% (5.8 to 21.1%) | 122.9 of 400 = 30.7% (26.4 to 35.4%) **NOT MET** |

Full tables: `final/score-product.md`. The gate's literal form of wrong deliveries (wrong tagged sentences over all tagged) is 0.0 to
0.1% with upper ends 1.5 to 1.7%.

## Each change on v12c

**a. The area a new tag is filed under.** The new choice locked four of the ten tags: my health, a mother's care, mortgage and bills,
savings. The rule before today locked five: it filed the choir under Beliefs and the husband under Health, and left the mother's care
open under Family. Ten tags, all ten placed as a reader would. The price, measured with the earlier rule on the same set
(`final/votes/`, `final/score-a1-votes.md`): hands-off was 12.3% with the earlier rule and is 8.3% with the new one (28 and 19 of 228
one-tag sentences); wrong deliveries 1.0% and 0.7%. All nine lost deliveries are husband (8) and choir (1) sentences that the area
sorter filed under Health or Beliefs: while the tag sat in that locked area its app could read them, and now it cannot.

**b. The two-topic guard.** On the product's own list the helper made 7 offers, all right, and the guard kept all 7. On the larger
sample (every waiting sentence with an everyday first guess: 146 asked, which is what the earlier records measured and more than
the product does) offers went from 77 to 56 and not-right offers from 10 to 4, 13.0% (7.2 to 22.3%) to 7.1% (2.8 to 17.0%); right
offers from 67 to 52 of 106. All 10 and all 4 are sentences that carry two tags. With every card accepted on that sample, wrong
deliveries at 2 tags fall from 3.5% to 2.0% (0.4 to 9.5%). `final/score-all.md`.

**c. Winning back refused guesses.** Not shipped and not run here.

**d. The standing rule, and the frontier.** The rule of record approved nothing. The five confidence levels, each measured as if it
were the threshold (rules that do not ship; `final/frontier-product.md`, `final/frontier-all.md`):

| | Cards approved | Wrong among them | Exact 95% upper limit | Hands-off if this were the rule |
|---|---|---|---|---|
| The product's list, level L1 (every guarded agreement) | 7 | 0 | 34.8% | 26 of 228 = 11.4% |
| Larger sample, L1 | 56 | 4 (7.1%) | 15.6% | 71 of 228 = 31.1% |
| Larger sample, L2 (first guess only) | 53 | 4 (7.5%) | 16.4% | 29.8% |
| Larger sample, L3 (runner-up under 0.25) | 45 | 3 (6.7%) | 16.3% | 26.8% |
| Larger sample, L4 (runner-up under 0.15) | 5 | 0 | 45.1% | 10.5% |
| Larger sample, L5 (a neighbour agrees) | 0 | | | 8.3% |

Ceilings on v12c: the oracle that approves every right agreement gives 11.4% on the product's list and 37.7% on the larger sample;
every one-tag sentence delivered unless it carries a locked-area tag or the area sorter filed it in a locked area gives 29.8%.
At bounds of 0.5, 1 and 2 wrong in 100 no level is certified by these cards (it takes 919, 459 and 228 cards with none wrong).

## Why hands-off stays low (measured here, not acted on)

Of v12c's 317 waiting sentences the product's helper may ask about 9. For 228 the area sorter filed the sentence in a locked area,
60 wait on their area, 12 have a locked area among the area sorter's guesses, 7 have a locked-area tag among the tag sorter's three
best, 1 has a locked-area first guess (`final/probe-v12c.json`, field `helperWhy`). The area sorter filed 271 of the 400 sentences in
a locked area. The earlier records of 2 and 3 December counted a helper offer for every waiting sentence with an everyday first
guess and so reported more offers than the product makes ("the larger sample" here). These sweeps run the sorter as every A1 run
has (the embedding sorter without the reviewing model); the reviewing model's effect on the placements was not measured.

## Predictions against results (`PREREG.md`)

Inside the stated range: hands-off (8.3%), wrong deliveries and their range, questions at every k, four tags locked and all ten
placed as a reader would, 9 sentences on the product's list, the standing rule equal to no rule, the guard on the larger sample
(13.0% to 7.1% not right, 49.1% of right offers kept), level L1 on the larger sample (31.1% hands-off, 7.1% wrong), A1 NOT MET.
Outside it: the earlier area rule was predicted to give at most 3 points more hands-off and gave 4.0; cards on the product's list
were predicted to add at most 3 points and added 3.1.

## Deviations, stated

1. After the run the arms of `score.py` were renamed to say which one is the rule of record (the fixed bound, nothing certified)
   and which is the rule without risk control (level L1). No count or rule changed; the tables in `final/` were written again from
   the stored answers.
2. In the two sweep logs of `final/` the folder in front of the probe file's path was cut from the last line (a path on this Mac). Nothing else in them was touched.
3. Another thread's test run was active on the same Mac during part of the run. Speed is not reported.

## Not measured here

A person's real taps and undo rate, so the rule's own calibration from a person's answers and its pause were never exercised on a
set; the refused-read condition of ask on demand (questions are an upper bound); apps holding several tags; the reviewing model
of the area sorter; the second look, the named rival and the reason field; other languages (the area chooser's word lists are
English); speed. One made-up person, one author's labels, nobody reviewed them. The area chooser was written while reading the
development tag lists; v12c's ten tags are its only blind cases.
