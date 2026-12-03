# The helper on blind set v11: written before any run on the set (3 December 2026)

**Question.** With the helper as built now (first guess, then the second guess only when the first is turned down), how many of the
sentences that wait for the person get a suggestion, how many are right, how many are wrong, and how much of what truly carries a tag
gets a right suggestion (coverage)?

**Data.** Set v11 (`bench/sets/tags-v11.json`, SHA-256 bbf0424206b3f4a9616a07337d9d6bb175f9944e8aa3d4a1b94ca0e71b9b0ac0, committed in
ca48cb3 before any run): one made-up person, ten tags, 320 notes, 400 sentences, mostly English. Written by one author who was given
only the contract `bench/sets/tags-v11-contract.md` (the v10 contract with two more countries ruled out) and told to open no other file.
Nobody has read its labels; it was checked for shape only (`tests/bench-tags-v11.test.ts`).

Note on commit names: ca48cb3 names a step in the author's working history; this public copy folds those steps into one commit.

**What is not blind about it.** The contract was written by the builder of the helper, who knew the development sets and the product.
It fixes the kinds of note, their counts and the topics the labelling rules must cover (among them: a stranger's or neighbour's matter
carries no tag). The helper's instructions carry the same convention in one sentence. The person, the tags, every sentence and every
label are the author's. The second-guess rule was chosen on development sets v9a and v10 (`gates/p1/tune.md`).

**Steps, in this order** (`run.sh`, one heavy job under the shared lease):
1. The sorter's sweep, as for v10: `npx tsx scripts/bench-tags-run.ts --set v11 --mode custom --flow later --area auto --quiet --strictness strict --embed embeddinggemma:300m-qat-q8_0 --embed-cache embed-cache.json --probe probe-shipped-v11.json`, log kept as `sweep.log`. Its stored scores say which sentences wait (`shipped.held`) and the sorter's three best guesses; `make-waiting.py` turns them into `waiting-v11.json`.
2. From that log, before any model answer exists: the tags filed in a locked area (identity, health, money, beliefs). The product never suggests such a tag (locked-areas switch off, its default).
3. For each model (qwen3:8b, then qwen3:14b), temperature 0, thinking off, the product's own question (`helperSystem`, `helperQuestion`): the first guess for every waiting sentence whose first guess is one of the person's tags (`tune.py` variant `verify+strict+title`), then the second guess only where the first was not kept (`tune2.py` variant `second`). The two answers are combined by the product's order (`helperPlan`) and verdict (`helperVerdict`).
   No other configuration is run on this set, and nothing is tuned after.

**Counts, fixed now.** For each model, for its first guess alone (the 2 December product, for comparison) and for first-then-second
(the product now), and for today's suggestion without the helper (the sorter's first guess alone): offered; right (the offered tag is
one of the sentence's true tags); wrong; wrong rate with its 95% Wilson range; coverage (right suggestions over waiting sentences that
truly carry a tag that can be offered); offers on waiting sentences that carry no such tag (untagged distractors, traps and untagged
lines, counted separately); taps (one per card of up to eight alike suggestions, plus one per wrong one taken out). Each is given twice:
- **As the product behaves (the result of record):** a tag filed in a locked area is not offered, and those sentences keep waiting.
- **All ten tags** (comparable with the development numbers).

**No bar decides success.** The numbers are reported as found, worse or better than v10, and the docs quote the product-behaviour
numbers of the model the product prefers (qwen3:14b) as the result of record.

**Not measured here.** The person's real taps; other languages; a person's own notes; neighbouring sentences withheld by the helper's
own checks; speed (seconds are recorded, on a shared Mac); the 8B-then-14B cascade and learning from approved cards (development only).
