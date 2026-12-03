# Gate A1 in the shipped flow, on fresh code-blind sets: measured once (3 December 2026)

**Result: gate A1 is NOT MET in the shipped flow.** The questions bar is met when apps hold 1 or 2 of the person's ten tags and not at 3.
The wrong-delivery bar is not met, because the upper end of its range is far above 2% (too few deliveries to prove 2%). Hands-off is
about a third of its 40% bar. Nothing was tuned after the run.

The plan, the bars and what counts were committed before any set existed (`PREREG.md`). The sets were then written by three separate
authors on the Sonnet model, each of whom saw only a written contract (`bench/sets/tags-v12a-contract.md`, `-v12b-`, `-v12c-`). Each
set passed the v11 shape check unedited and was fixed by SHA-256 before any run (`bench/sets/tags-v12?.sha256`). Scorer:
`score-a1.py`, full output `score-a1.md`. Run script: `run.sh`, under the shared lease.

## What ran, and what did not

| Set | Person (one made-up adult) | Sorter sweep | Helper (qwen3:14b) | In this record |
|---|---|---|---|---|
| v12a | South, Southeast or East Asia | ran once | ran once: first guess 1,107 s, second guess 397 s | both arms |
| v12b | Africa or the Middle East | ran once | **stopped at 126 of 328 sentences** (deadline moved to 07:55; partial answers kept as `raw/v12b-...part`, never scored) | no-tap arm only |
| v12c | the Americas, continental Europe or Oceania | **not run** | **not run** | nothing; the set is still unused and blind |

The no-tap arm needs only the sorter's sweep, so v12b counts there. The tap arm (cards accepted) is v12a alone: 400 sentences, one person.

## The three A1 numbers (pooled v12a + v12b for no taps; v12a alone for cards)

Mean over every choice of k tags held by k single-tag apps (10, 45 and 120 choices). The 95% Wilson ranges are computed on the mean counts.

| Arm, apps hold | Wrong deliveries (bar: upper end at most 2%) | Hands-off (bar: at least 40%) | Questions waited (bar: at most 25%) |
|---|---|---|---|
| No taps, 1 tag | 1.0 of 60.6 = 1.7% (0.3 to 8.8%) **NOT MET** | 6.0 of 45.3 = 13.2% (6.2 to 26.0%) **NOT MET** | 91.9 of 800 = 11.5% (9.5 to 13.9%) met |
| No taps, 2 tags | 2.0 of 119.4 = 1.7% (0.5 to 5.9%) **NOT MET** | 12.0 of 90.6 = 13.2% (7.7 to 21.7%) **NOT MET** | 177.5 of 800 = 22.2% (19.4 to 25.2%) met |
| No taps, 3 tags | 3.0 of 176.6 = 1.7% (0.6 to 4.9%) **NOT MET** | 18.0 of 135.9 = 13.2% (8.5 to 20.0%) **NOT MET** | 256.9 of 800 = 32.1% (29.0 to 35.4%) **NOT MET** |
| Cards accepted, 1 tag (v12a) | 1.3 of 30.7 = 4.2% (0.9 to 17.8%) **NOT MET** | not counted: a card is a tap. With one tap per card: 30.4% (15.5 to 51.0%) | 36.8 of 400 = 9.2% (6.7 to 12.4%) met |
| Cards accepted, 2 tags (v12a) | 2.6 of 60.4 = 4.3% (1.4 to 12.7%) **NOT MET** | with one tap per card: 30.4% (19.0 to 44.9%) | 71.3 of 400 = 17.8% (14.4 to 21.9%) met |
| Cards accepted, 3 tags (v12a) | 3.9 of 89.2 = 4.4% (1.7 to 10.8%) **NOT MET** | with one tap per card: 30.4% (20.8 to 42.1%) | 103.5 of 400 = 25.9% (21.8 to 30.4%) **NOT MET** |

How to read the columns (all fixed in `PREREG.md`):

- **Wrong deliveries.** Sentences that reached an app whose tag is not their only true tag, over the sentences in scope (those carrying a
  held tag, plus any other sentence that reached an app). The gate's literal form (wrong tagged sentences over all tagged sentences) is
  smaller and is in `score-a1.md`: 0.17%, 0.34% and 0.51% with no taps, upper ends 1.0%, 1.3% and 1.6%. Every wrong delivery in both sweeps
  is a sentence that truly carries two tags reaching the app of one of them (v12a 5 of 5; v12b 4 of 5 plus one untagged sentence).
- **Hands-off.** One-tag sentences whose tag an app holds that reached that app with no tap.
- **Questions.** Sentences put to the person over all sentences. A sentence counts when it waits and one of the sorter's two best tags is
  held by an app, or when it waits on an area doubt. This follows the 2026-11-27 replay. Ask on demand puts a sentence forward only after
  an app's read was refused, and that condition is not modelled, so these counts are an upper bound.
- **Cards accepted. This is an assumption, not a measurement of a person:** every one-tap card that the helper pre-selects on a waiting
  sentence is accepted as it is, and nothing else is tapped. v12a costs 1.8, 3.1 and 4.1 taps on average for 1, 2 and 3 tags.

The spread over choices of tags is wide. With no taps and 2 tags, hands-off runs from 2.3% to 37.0% on v12a and from 0.0% to 32.6% on
v12b, and questions run from 16.5% to 27.5% and from 15.5% to 33.5%. Every row is in `score-a1.md`.

## Found along the way (reported, not acted on)

- **The helper had little to offer, because the area chooser filed 6 of 10 tags in a locked area in each of the two sets** (`locked.txt`,
  from the sweep logs before any helper answer). In v12a, "kids" and "husband" were filed under beliefs, beside two health tags and two
  money tags. In v12b, "home", "mother", "committee" and "khaled" were filed in locked areas. The helper never offers a locked tag, which is
  the product's default, so on v12a it made 44 offers on 309 waiting sentences. Filing a person's children and spouse under beliefs looks
  like a defect of the automatic area choice (`--area auto`, the way the Tags page files a tag by its own examples). It is the likeliest
  single lever for both hands-off and the tap arm. Nothing was changed here.
- **Accepting cards raises wrong deliveries** (1.7% to about 4.3% on v12a). The helper's offer counts as right when it is one of a
  sentence's true tags. But a sentence that carries two tags, filed under one of them, reaches that one app, and by the gate's rule that
  is a wrong delivery.

## Deviations from the plan, stated

1. The plan said the probe would be extended. That was not needed: the probe already stores `areaHeld` and the sentence's tags. The
   scorer checks, on every sentence of every set, that its waiting rule with all ten tags held reproduces the sweep's own verdict.
2. After the run, the scorer was changed for one thing only: a set whose helper run did not finish now gets the no-tap arm alone instead
   of stopping. No count, bar or rule changed. The dry run on the stored v11 files gives the same numbers before and after the change.
3. v12b's helper run and all of v12c were cut by the deadline (the plan's clause for an unrun set). v12b's sweep is spent. v12c is unused.

## Not measured here

A person's real taps; the refused-read condition of ask on demand; apps holding several tags each, or more than three tags; the second
sorting model (the sweep is the v11 blind-run command, one embedding model); the cards arm on more than one person; other languages
beyond a few mixed words; speed (a shared Mac); and a person's own notes. Each set's labels are one author's and nobody reviewed them.
Each set is one made-up person.
