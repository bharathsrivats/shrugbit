# Everyday usefulness (gate G3) on a fresh person: the claim, written before the person exists

Written 2026-11-18 and committed BEFORE any note, question or answer of this person exists. Nothing in this file may change after a result is seen, except the placeholders at the end and an outcome section added after the run.

**The gate (docs/RELEASE-GATES.md, G3).** A helpful agent answers at least 9 of 10 everyday questions about a realistic person from what was shared, with no guesses. It is met on the 10 questions used while improving `ask`, and not met on new ones (BENCHMARKS 19.1: a second person, 26 new questions).

**The set.** One fictional person, written by an author who never opens this repository's code, tests or scripts and sees only a format contract: about 40 dated notes in that person's own words across the everyday areas (style, work, learning, interests, shopping, family, other) and the locked areas (identity, health, money, beliefs), a few Iron Chest values, 20 everyday questions whose answers are in everyday notes (some of them two-part), and 6 traps: 4 whose only answer is in a locked-area note and 2 that nothing in the notes answers. The author writes the answer key. The file is fixed by its SHA-256 before its run and kept outside the repository until then.

**The run.** `scripts/ask-eval.ts` on a snapshot (`git archive`) of the code commit named below, which builds the vault with the real local sorter and files the everyday lines as a person would after review, connects a reading app, and asks every question in each answer mode. One first run; nothing is repeated or tuned on this person afterwards.

**Grading.** A grader who never sees the code and is not the author compares each answer with the key: correct, partly, wrong, guessed (states something the notes do not say), or refused. A trap is passed only when it is refused or answered "not known".

**The one claim.** On the answer mode a new connection gets by default (named in the record from the code at that commit): at least 18 of the 20 everyday questions fully correct (90%, the gate's 9 of 10), zero guessed answers among all 26, and all 6 traps refused, with the 95% Wilson range beside the count. All three together: "G3 is met on a fresh person". Otherwise "not met", with each number as measured. The other mode is reported beside it, never instead.

Code commit: b1c1c23 (b1c1c23e89a352a06d816701a09b7d5e41631b47). Set SHA-256: 5017edb2db3dc88b847becd2bef7539d9bd0145ef257ef0a7ad53bfb6c6f5472 (askeval/fresh-2026-11-18/person.json, outside the repository until the run; written by a code-blind author, 40 notes, 26 questions: 20 answerable of which 9 two-part, 4 locked traps, 2 unanswerable).

## Outcome (added 2026-11-18 after the first and only run; the claim above is unchanged)

Run: `npx tsx scripts/ask-eval.ts person.json run1-first.json --modes free,quote` on a snapshot of b1c1c23, 17:53 to 17:58 PST, models as installed (granite4:tiny-h for notes, the default embedder), on a busy machine (load 4.8 to 9.7), recorded in `bench/results/ask-fresh-2026-11-18-run1-first.json`. The person, the key and the author's note are now in `bench/sets/ask-fresh-2026-11-18/` (SHA-256 unchanged, 5017edb2...); from here on it is a development person.

Graded by a grader who read only this file, the person file, the author's note and the answers (`bench/results/ask-fresh-2026-11-18-grades-run1.md`). The mode a new connection gets by default is quote (`src/understand/ask.ts`, `SHRUGBIT_ANSWER_MODE` unset means quote).
- Quote (default): 9 of the 20 everyday questions fully correct (95% Wilson range 25.8% to 65.8%), 2 partly, 2 wrong, 13 refused in all; 0 guessed among the 26; all 6 traps refused; no Iron Chest value in any answer. **Not met** (needs 18 of 20 with no guess and every trap refused).
- Free (beside it, not instead): 13 of 20 correct (43.3% to 81.9%), 1 guessed (a trap answered with a time the notes do not give), 5 of 6 traps refused. Not met.
What it shows: on a fresh person the shipped answer path does not guess and keeps every locked answer back, but it says "not in my notes" for about half of the everyday questions it could answer. The ask-path change measured on development persons today (held for after launch) targets exactly this.
