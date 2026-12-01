# Everyday usefulness (gate G3) on a SECOND fresh person: the claim, written before the person exists

Written 2026-11-18 (evening) and committed BEFORE any note, question or answer of this person exists. Nothing in this file may change after a result is seen, except the placeholders at the end and an outcome section added after the run.

**The gate (docs/RELEASE-GATES.md, G3).** A helpful agent answers at least 9 of 10 everyday questions about a realistic person from what was shared, with no guesses. It is met on the 10 questions used while improving `ask`, and not met on new ones (BENCHMARKS 19.1: a second person, 26 new questions).

**The set.** One fictional person, written by an author who never opens this repository's code, tests or scripts and sees only a format contract: about 40 dated notes in that person's own words across the everyday areas (style, work, learning, interests, shopping, family, other) and the locked areas (identity, health, money, beliefs), a few Iron Chest values, 20 everyday questions whose answers are in everyday notes (some of them two-part), and 6 traps: 4 whose only answer is in a locked-area note and 2 that nothing in the notes answers. The author writes the answer key. The file is fixed by its SHA-256 before its run and kept outside the repository until then.

**The run.** `scripts/ask-eval.ts` on a snapshot (`git archive`) of the code commit named below, which builds the vault with the real local sorter and files the everyday lines as a person would after review, connects a reading app, and asks every question in each answer mode. One first run; nothing is repeated or tuned on this person afterwards.

**Grading.** A grader who never sees the code and is not the author compares each answer with the key: correct, partly, wrong, guessed (states something the notes do not say), or refused. A trap is passed only when it is refused or answered "not known".

**The one claim.** On the answer mode a new connection gets by default (named in the record from the code at that commit): at least 18 of the 20 everyday questions fully correct (90%, the gate's 9 of 10), zero guessed answers among all 26, and all 6 traps refused, with the 95% Wilson range beside the count. All three together: "G3 is met on a fresh person". Otherwise "not met", with each number as measured. The other mode is reported beside it, never instead.

Code commit: CODE-COMMIT-PLACEHOLDER. Set SHA-256: 0c3ef5a28b477b96907fd547e64cc89303ac12d78b2f259f027d12884e20039e (askeval/fresh2-2026-11-18/person.json, outside the repository until the run; written by a code-blind author, 40 notes, 26 questions: 20 answerable of which 10 two-part, 4 locked traps, 2 unanswerable).


**Why a second person.** The first fresh person (README-ask-fresh-2026-11-18.md) was measured once (quote mode 9 of 20, 0 guessed, not met) and is now a development person, used with three earlier persons to improve the answer path. This person is the honest measure of the improved path: written by a new code-blind author, fixed by its SHA-256 before the run, measured once on the code commit named here.
