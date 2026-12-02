# The helper on blind set v10: written before any run on the set (2 December 2026)

**Question.** With the helper on, how many of the sentences that wait for the person get a suggestion, how many of those suggestions
are right, how many are wrong, and how many taps does the person need?

**Data.** Set v10 (`bench/sets/tags-v10.json`, SHA-256 e92da9720a6858ef5a0981b7f582c4e91317c18364c646bbb57ee03614a6aae1, committed in
ed9267f before any run): one made-up person, ten tags, 320 notes, 400 sentences, mostly English. Written by one author who was given
only the contract `bench/sets/tags-v10-contract.md` and told to open no other file. Nobody has read its labels; it was checked for
shape only (`tests/bench-tags-v10.test.ts`).

**What is not blind about it.** The contract was written by the builder of the helper, who knew the development sets and the product.
It fixes the kinds of note, their counts and the topics the labelling rules must cover (among them: a stranger's or neighbour's matter
carries no tag), as set v9a did. The helper's instructions carry the same convention in one sentence. The person, the tags, every
sentence and every label are the author's.

**Steps, in this order.**
1. The sorter's sweep on the set, as for sets v8 and v9: `npx tsx scripts/bench-tags-run.ts --set v10 --mode custom --flow later --area auto --quiet --strictness strict --embed embeddinggemma:300m-qat-q8_0 --embed-cache <file> --probe <file>`. Its stored scores say which sentences wait under the shipped Strict rule (`shipped.held`) and what the sorter's first guess is. Its log names the area each made tag was filed under.
2. From that log, before any model answer exists: the list of tags filed in a locked area (identity, health, money, beliefs). The product never suggests such a tag, with or without the helper.
3. One run of each configuration over every waiting sentence whose first guess is one of the person's ten tags:
   - **8B:** qwen3:8b, the shipped question (`helperSystem` and `helperQuestion` in `src/connect/helper.ts`; variant `verify+strict+title` of `bench/results/helper-tune-2026-12-02/tune.py`), temperature 0, thinking off.
   - **14B:** qwen3:14b, the same question and settings.
   No other configuration is run on this set, and nothing is tuned after.

**Counts, fixed now.** For each configuration, and for today's suggestion (the sorter's first guess alone, which is what the Review page
offers without the helper when that guess is clear, counted here for every waiting sentence as in the first measurement):
offered; right (the offered tag is one of the sentence's true tags); wrong; wrong rate with its 95% Wilson range; taps (one per card of up
to eight sentences with the same tag, plus one per wrong sentence taken out); still waiting. Each is given twice:
- **As the product behaves (the result of record):** suggestions for a tag filed in a locked area are not offered and those sentences keep waiting.
- **All ten tags (comparable with the development numbers on v9a):** every tag counted.

**No bar decides success.** The numbers are reported as found, including a wrong rate above the development bar (17 of 252). The docs
quote the product-behaviour numbers as the result of record and keep the v9a numbers as development data.

**Not measured here.** The person's real taps (a simulation counts cards); other languages; a person's own notes; neighbouring
sentences withheld by the helper's own checks (the set has none of the things that would withhold them); speed.
