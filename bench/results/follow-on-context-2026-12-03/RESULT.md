# Neighbour context: result (left out)

First and only runs, 3 December 2026, after PREREG.md was written. Offline arm `scripts/bench-tags-run.ts --context`, embedder
embeddinggemma:300m-qat-q8_0 on this computer, Strict, against the stricter-only build (control 292). Counts are over sentences that
lean on the one before and had an eligible piece before them in their paragraph.

| set | read with context | with a true tag | correct area, without / with | right first tag suggestion, without / with | lock added (true) | wrong deliveries, without / with |
|---|---|---|---|---|---|---|
| v9a | 18 | 11 | 10 / 11 | 10 / 9 | 1 (1) | 0 / 0 |
| v10 | 10 | 8 | 4 / 4 | 4 / 4 | 0 | 0 / 0 |
| v11 (extra) | 14 | 12 | 4 / 4 | 7 / 9 | 0 | 0 / 0 |

On v9a and v10 together: correct areas 14 to 15 (the one added Health lock, "It is for my mother."), right first tag suggestions 14 to
13. The bar's letter is met by that one sentence; the tag half falls on development data, so it is left out on its own terms.

The lock half was then wired into the area stage (commit 2df5ff0) and measured on the same sets through the real sweep. The product
keeps one area per sorter verdict, so the context's locked area replaced the sorter's own area instead of adding to it: on v9a three
sentences that waited because the sorter was unsure ("He says the contract may end early.", "They want it before 10 instead, so
roasting moves to 4am.", "Rain again so the washing is still damp.") became shareable in Health, and in six sentences across the sets
the everyday area was dropped, so an app granted only Health could have read them. That breaks the combination rule (never make
shareable what the reading without context keeps waiting), so the wiring was reverted (3b0e40b, c505c33). The analysis rule of
control 292 is unchanged by this.

What would let the lock half ship: a separate stored field for a lock found with context, which the analysis adds to the sentence's
areas (as control 292 does) without touching its own area, margin or state; then the same three sets again.
