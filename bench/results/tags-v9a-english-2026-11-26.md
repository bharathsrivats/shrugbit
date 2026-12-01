# Sorting, the mostly-English part of the v9 first run (extract, 2026-11-26)

This file is an extract. The counts are copied from `docs/BENCHMARKS-2026-09-28.md` section 59 (the column v9a of its table); nothing was run again. The persona of v9a writes mostly English, mixed with Sinhala written in English letters (`bench/sets/tags-v9a.json`, the person line), so this is not a purely English set. The columns v9b (mostly French, mixed with Cameroonian Pidgin English and some Ghomala words) and v9c (Russian with Kazakh words) of the same table are not part of this extract.

| v9a, first run, shipped rule | Count | Share |
|---|---|---|
| Wrong deliveries of tagged sentences | 3 of 420 | 0.7% |
| One-tag sentences delivered with no tap | 99 of 354 | 28.0% |
| Sentences waiting for the person's tap | 437 of 631 | 69.3% |

Computed here from the count, not in the original record: the 95% Wilson range of 3 of 420 is 0.2% to 2.1%. Its upper end is above the 2% bar for this part alone. The claim registered before the set existed pooled all three parts (6 of 1,234, range 0.2% to 1.1%), so the pass of that bar belongs to the pooled set and not to this part. This split was made after the run. Gate A1 stays NOT MET. v9a is a development set from its first run on.
