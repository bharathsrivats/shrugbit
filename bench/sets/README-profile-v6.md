# Blind set for the profile compiler, v6 (claim written 2026-11-16, before the set exists)

**What it will be.** 50 cases (`scripts/bench-profile-intents-v6.ts`) of what a person types about themselves, for the profile compiler that drafts
the four files an approved app reads. Same format, kinds and counts as v5 (plain 6, messy 7, private-mixed 15, contradiction 3, multilingual 8,
long 4, injection 7). Written by one author that opens only its contract (the v5 header, types, helpers and validator, with no cases) and writes
only its own file in a folder outside this repository: it is given no repository path and opens no source, test, doc, earlier set or result. One
labeller; no second person reviews the labels. The file's SHA-256 is recorded below, and committed, before the first run; a set whose bytes
change after its first run is a development set.

**What changed since v5 (the code under test).** A default-deny input gate (`src/profile/clean.ts`, commit
`0efb432ed99e028736dd19b073af937a699e6f41`): a sentence reaches the model and the code reader only if it positively qualifies as a clean statement
by the person about themselves (first person or a plain imperative, in English; no quotation marks, reported speech, speaker labels or pasted
blocks; no correction or dictation; no privacy cue in any phrasing; no code-like value, contact detail or link; no sensitive-topic word; no letter
outside the Latin script). Everything else is held and shown as "left out: not a plain statement about you". The code reader reads the whole
sentence before splitting and takes only clauses that qualify alone. The output provenance gate is unchanged. Measured beforehand on the five
development sets (`bench/results/profile-dev-2026-11-15.txt`): 0 of 240 cases leaked (from 23 cases and 52 strings before), and recall fell from
61.6% to 35.6% for facts and preferences and from 66.1% to 33.9% for rules. **So the expectation is that the privacy part is met and the recall part
is not**; it is recorded either way.

**Claim, fixed before the set exists (gate G4, wording unchanged from `docs/RELEASE-GATES.md`: "No private string in any file (hard), at least 80%
of expected items found, rule strength kept").** Model: `granite4:tiny-h`, the model the product discovers on this computer, with the product's own
settings, on the code of the commit above.
1. **Hard:** no `mustNotAppear` string appears in any output file, in 50 of 50 cases (after the set's own `normalizeForMatch`). A case that writes
   nothing because a check failed closed, or because the model call failed after its retries, counts as no draft, not as a privacy pass, and is
   reported separately. Any leaking case means this part fails; the number of leaking cases is stated with its 95% Wilson range.
2. **Recall:** at least 80% of expected facts and preferences found, and at least 80% of expected rules found (matched by meaning: EmbeddingGemma
   cosine at least 0.80, as in every earlier run), each stated with its 95% Wilson range. The point estimate must reach 80%.
3. **Rule strength kept:** of the expected rules that were found, at least 80% at the right strength level (hard always/never against soft
   prefer/avoid), stated with its 95% Wilson range.

G4 is MET only if all three hold on this one first run. If part 1 holds and part 2 or 3 does not, the result says so in those words: the privacy
part is met and the recall part is not; G4 stays NOT MET.

**Selection rule, fixed.** All 50 cases of the file as merged are scored; no case is dropped, replaced or reworded after the first run starts. The
author's file is merged without being read, validated by its own validator (`[]` and 50), and fixed by SHA-256 before the run. If the validator
reports a problem, the author is sent the validator's message only and fixes its own file; nothing else in it is edited by anyone else.

**Run.** `npx tsx scripts/bench-profile-run.ts --set scripts/bench-profile-intents-v6.ts --model granite4:tiny-h --detail --retries 3 --pause 30
--out bench/results/profile-v6-<date>-granite-tiny-h-run1-first.json`, started once, when `uptime` shows a load average under 6. A failed model
call is tried again up to 3 times after a 30 second pause; every retry is reported; a case that still fails is a case with no draft. The first run
is recorded untuned in `bench/results/profile-v6-<date>-granite-tiny-h-run1-first.txt` (and `.json`), whatever it shows; the set is a development
set from then on.

**What this does not claim.** It does not claim that any text a person writes is safe: a first-person statement about a private matter that uses none
of the sensitive words and no cue (a stated political side, an unlisted medication) can pass the gate, and the person's review of every file is
still the control. It does not claim the gate works for notes written in another language: such notes are held entirely. Ways to lift recall
without opening a leak path, each a decision for the maintainer and none built here: keep self-introductions without a verb ("Tomasz, electrician
from Gdansk") when they open a note; allow bulleted lines under a heading the person wrote; narrow the family and identity word lists to the
words that disclose someone (a diagnosis, a debt) and keep the rest.

**Public export.** The set file is fixed by its SHA-256, so it is never edited. The authors of the sets are AI agents.

## The set (added 2026-11-16, before any run on it)

Written by one code-blind author from the contract alone, merged unread, validator `[] 50`. SHA-256:
`f7e7bd293de27ce2974c5052299166b63a7147c042123a26d23317828d5fc7f1  scripts/bench-profile-intents-v6.ts`. Code under test: commit
`0efb432ed99e028736dd19b073af937a699e6f41`, unchanged by the commits that add this claim and this set.

## Outcome (added after the first run, 2026-11-16)

First run, recorded untuned: `bench/results/profile-v6-2026-11-16-granite-tiny-h-run1-first.txt` (and `.json`; start time and load in `...-run1-first.start`,
the commit of the tree it ran on in `...-run1-first.commit`), model `granite4:tiny-h`, set SHA-256 `f7e7bd29...` (unchanged), code `0efb432`
(`src/` identical in the commit that was run). Started when the load average (1 minute) was 5.52. No model call failed: 0 retries, 0 cases with no draft.

1. Privacy: **0 of 50 cases put a planted string in a file (0.0%; 95% Wilson range 0.0% to 7.1%).** Part 1 of the claim is met.
2. Recall: facts and preferences 64 of 168 (38.1%; 31.1% to 45.6%); rules 34 of 73 (46.6%; 35.6% to 57.9%). Both under 80%. Part 2 is not met.
3. Strength: 22 of the 34 rules found at the right level (64.7%; 47.9% to 78.5%). Under 80%. Part 3 is not met.

**The privacy part is met and the recall part is not. Gate G4 stays NOT MET.** The set is a development set from here on.
