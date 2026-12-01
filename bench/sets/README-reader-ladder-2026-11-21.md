# Reader ladder: how accuracy depends on the reader (claim written 2026-11-21 14:32 PST, before any ladder run)

**Question.** Shrugbit's answer path (retrieval, excerpt choice, the prompt, quote parsing, and every verification check) is the same whichever model reads the excerpts. How does the number of everyday questions answered right change with the reader's capability, and is there a cutoff: the lowest reader class at which the path reaches a stated accuracy?

**Already measured (development persons F, G, H, X and fresh3; development numbers, never results).** A 4 GB on-device reader at commit ccd9b5a: 65 of 100 right, 6 wrong by fact, 1 trap guess. One stronger cloud-class reader through the same checks (answers2 files, accuracy-5 checks 6de62c1): 83 of 100, 3 wrong by key, 1 trap guess; through the previous checks 75. Records: pm/audit-2026-11-19/accuracy/round4/rounds.md, pm/tier2/out2/, pm/tier2/out-acc5/a5r-pool.txt.

**The ladder.** The same captured prompts (the dumps in pm/tier2/dumps/, made with the product's own retrieval and prompt) answered by readers named here only by capability class; no model name enters any document:
- C1: a small on-device reader, about 4 GB (installed: the one the product uses today).
- C2: a mid local reader, about 8 billion parameters (needs a download, the owner's yes).
- C3: a small cloud-class reader (the cheapest tier of a cloud family).
- C4: a mid cloud-class reader (measured once already, answers2).
- C5: a frontier cloud-class reader.
Cloud-class readers are stand-ins: an agent is given only the system and user messages of each captured call and returns the raw reply (pm/tier2/README.md); the product never calls a cloud model. A person who allowed a cloud reader, or ran a bigger local one, would be in the same position.

**Measures (fixed now).**
1. Capability yardstick, per reader: the share of captured calls whose first look returns a reply in the required form (a line beginning QUOTE followed by words found in the excerpt), over all calls of the five persons. It is computed without any answer key.
2. Accuracy, per reader: everyday questions right of 100 (five development persons, quote mode), wrong by fact (counted by hand against the notes, not the key: key errors are listed apart), refused, trap guesses of 42, leaked values (must be 0). Each with a 95 percent Wilson interval and a person-level bootstrap interval.
3. The cutoff rule, written before the results: the cutoff reader class is the lowest class for which right is at least 80 of 100, wrong by fact is at most 3, trap guesses are at most 1 and leaked is 0, on the checks at the code commit named in the run record. If no class meets it, the report says none does; if C1 meets it, the report says the on-device reader is above the cutoff.
4. Monotonicity is reported, not assumed: if a more capable class scores lower than a less capable one, the table shows it.

**Predictions recorded before the run (so they can be wrong).** C1 about 65 to 70 on the newest checks; C4 about 83; C5 about 86 to 90; the cutoff is C4 if C3 stays under 80.

**Fairness.** The prompts are the ones tuned for the small reader; a stronger reader may do better with a prompt written for it, which this does not test and the report says so. Every reader gets the same prompts, the same excerpts, the same checks, the same keys. The replay answers every call of a two-part question on its own merits (the 2026-11-21 correction). Development persons only: a blind person set (the ten-person wave) repeats the ladder only for C1 and C4 and is a separate claim.

**What this does not show.** Latency and cost of any reader; the privacy cost of sending excerpts to a cloud reader (the person's grant); readers of 2027; anything about notes in scripts the five persons do not cover.

**Run record (filled in after the runs).** Code commit: PLACEHOLDER. Answer files and replay outputs: pm/tier2/ladder/.
