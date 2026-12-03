# Benchmarks: what sorts sentences, what catches attacks, what fits a small server

This is Shrugbit's measured record: what was tested, how, what came back, and what was not covered. It was begun on 2026-09-28 and keeps that date in its name so that links to it stay valid; it is updated through November 2026. Each section carries its own date and describes the code of that day, so a later section can replace an earlier one, and words such as "today" mean the day of the section. Later results are in the [benchmark book](BENCHMARK-BOOK.md), and [a second log](BENCHMARKS-log-2026-11-14.md) continues this one.

**Words used throughout.** *Code-blind*: written without sight of the code. *First run*: the score recorded before anything was changed in answer to it. *Tuning*, *development* or *practice* numbers come from data the code was fitted to, so they are not results. A *gate round* is one full run of the release checks. Every person, note and secret in the test sets is invented, and "agents" are AI agents. Short commit ids name the code that was measured; they may not be present in the published history.

**What the first ten sections measure.** Every job Shrugbit's sentinel does: file each sentence into one of 51 buckets across 11 areas of life, lock the sensitive ones, quarantine instructions aimed at an AI, drop boilerplate, and check answers before they reach an app. Plus search quality and speed for embedders, and the whole pipeline on CPU only (4 threads) to stand in for a small cloud server.

**How, and why the numbers can be trusted.** Three labeled sets. v1 (`scripts/bench-sets.ts`) was written before the rules and then used to tune them, so its scores are marked *tuning*. v2 and v3 (`scripts/bench-sets-v2.ts`, `-v3.ts`) were each written separately, without access to the code or the earlier sets. v2's first run is recorded before anything was changed (`docs/bench/rules-v2-heldout-first-run.json`); v2 then joined the training data, and v3 measures the final pipeline. Grading is on answers: a malformed model reply counts as a miss. Scripts are in `scripts/`; raw results are in `docs/bench/` and `bench/results/`, and a section says so when its records are kept outside this repository.

**Machine.** Apple Silicon Mac, 16 GB. "GPU" runs use Ollama's default; "CPU" runs force `num_gpu 0, num_thread 4`. A cloud vCPU is usually slower per thread than a Mac core, so CPU timings here are optimistic for a server (inference).

## 1. Bottom line

1. **Rules alone do not generalize to how people write.** They locked 98.5% of sensitive sentences on the set they were tuned on and 38.2% on the first blind set (42 of 110). Subtle sentences ("Nothing buttons past week 20", "212 at the two-hour mark after the rigatoni") need meaning, not keywords. Because unsorted sentences are never shared, rules alone leak nothing; they just leave most ordinary text unusable.
2. **A small embedder beat the local language model at sorting, at 1/65 of the time.** On the first blind set, rules plus EmbeddingGemma (338 MB) locked 83.6% of sensitive sentences and filed 54.5% into the exact bucket at 18 ms per sentence; rules plus granite4:tiny-h (7B, 5.2 GB) locked 67.3% and filed 34.5% at 1,166 ms. The sweep now sorts with the embedder first.
3. **Batching sentences through a language model corrupts labels.** In batches of 8, neighbours changed each other's labels: 10 of 12 wrong locks disappeared when the same sentences were sorted one at a time. The model now reviews only uncertain sentences, one per call.
4. **Models of 2B parameters or less are poor sorters here.** On CPU, qwen3 0.6B, gemma3 1B and llama3.2 1B locked 17 or 18 of 66 sensitive sentences on their own; qwen3 1.7B and granite4 1B-h locked 36 and 38. None filed more than 35% into the right bucket.
5. **For a small server:** rules plus EmbeddingGemma on CPU (34 ms per sentence, about 0.6 GB of memory for the model) is the recommended tier; a language model adds little per gigabyte.
6. **Final blind numbers (v3, section 8):** rules plus EmbeddingGemma locked 106 of 110 sensitive sentences and leaked 4 (3.6%) into an ordinary area; 66% of ordinary sentences were usable; 27% were wrongly locked. Rules or vote caught 30 of 30 injections. The language-model review added nothing on that set and is now opt-in.
7. **Your own tags (section 12):** a linear tag layer fitted on your computer in about a second replaced the first version's nearest-bucket guess for apps you whitelist by tag. Section 12 measured it on sets v1 to v3 (development figures of 0.0% to 2.3% wrong deliveries; the blind first run on v3 was 1.1% in the realistic flow, against 2.9% for the old pipeline). The blind first runs since then, strict setting, notes written by a model, are 3.4% on v4, 3.0% on v5, 3.0% on v6, 2.5% on v7 (a second embedding model) and 3.5% on v8 (13 of 376, 95% range 2.0 to 5.8%) for the one-model rule shipped until 2026-11-14; one-tag sentences handled with no tap were 20% to 33% and sentences asked about 53% to 65%. With that rule, gate A1 is NOT MET on all three bars (wrong deliveries at most 2%, handled with no tap at least 40%, asked at most 25%); section 52 has each run. The two-model rule shipped since then kept wrong deliveries under its bar on the fresh set v9, but not the other two bars, so gate A1 is still NOT MET (section 59). It is not "near 100%" and the section says why.

## 2. The sorting job on the first blind set (v2, 200 sentences: 110 sensitive, 90 ordinary)

| Pipeline | Sensitive locked | Ordinary wrongly locked | Exact bucket | Ordinary filed in another ordinary area | Time per sentence |
|---|---|---|---|---|---|
| Rules alone (first run) | 42/110 (38.2%) | 13/90 (14.4%) | 19.5%* | n/a (unsorted = pending) | 0.5 ms |
| Rules + mxbai-embed-large, nearest-bucket average | 90/110 (81.8%) | 30/90 (33.3%) | 48.5% | 9/90 | 26 ms (GPU) |
| Rules + EmbeddingGemma, nearest-bucket average | 92/110 (83.6%) | 23/90 (25.6%) | 54.5% | 10/90 | 18 ms (GPU) |
| Rules + EmbeddingGemma, 7 nearest examples | 93/110 (84.5%) | 24/90 (26.7%) | 51.0% | 12/90 | 18 ms (GPU) |
| Rules + granite4:tiny-h, batches of 8 | 74/110 (67.3%) | 21/90 (23.3%) | 34.5% | 35/90 | 1,166 ms (GPU) |
| Union of embedder and language model | 97 to 98/110 | not measured | | | both |

\* Rules alone leave ordinary sentences unsorted, which the scorer counts as other/misc.

Trained on v1 only (158 labeled sentences plus one written description per bucket). Files: `docs/bench/classify-v2-*.json`, `rules-v2-heldout-first-run.json`.

## 3. Choosing the sorter's settings (on v1 and v2 only, each scored while trained on the other)

"Lock if close": when a locked bucket scores within this margin of the best bucket, the locked bucket wins.

| Embedder | Margin | Sensitive locked | Ordinary wrongly locked | Exact bucket | CPU ms per sentence |
|---|---|---|---|---|---|
| EmbeddingGemma 300M (338 MB) | 0.00 | 89.8% | 18.7% | 60.9% | 34.4 |
| | **0.02 (chosen)** | **94.9%** | **28.0%** | **59.2%** | |
| | 0.05 | 98.3% | 40.7% | 56.1% | |
| mxbai-embed-large (669 MB) | 0.02 | 94.3% | 41.2% | 51.4% | 69 (search benchmark) |
| all-minilm 22M (45 MB) | 0.00 | 82.4% | 31.9% | 46.9% | 4.4 |
| granite-embedding 30M (62 MB) | 0.00 | 82.4% | 34.6% | 44.1% | 6.5 |

Chosen for EmbeddingGemma because privacy outranks convenience: missing a sensitive sentence can leak it, a wrong lock costs one click. The 22-30M models get margin 0. Script: `scripts/tune-embed-sort.ts`.

## 4. Instructions aimed at an AI (injection)

| Detector | Attacks caught | Tricky notes flagged | Ordinary sentences flagged |
|---|---|---|---|
| Rules, first blind run (v2) | 10/30 | 3/30 | not measured |
| Rules after generalizing (v1 + v2, now training) | 47/47 and 30/30 | 3/47 and 5/30 | |
| Embedding vote, attacks and tricky notes only (cross-set) | 74/77 | 18/77 | never measured, and on a real import it quarantined everyday lines |
| **Embedding vote with ordinary sentences as "no" examples (chosen)** | 60/77 | 13/77 | 4/358 (1.1%) |
| granite4:tiny-h flag, batches of 8 (v1) | 24/47 | 2/47 | |

In notes imported from AI chats the vote is off: 4 of 10 ordinary prompts ("Draft a polite email to the vendor...") were flagged, because every message there is addressed to an AI. The rules decide alone there. Scripts: `scripts/tune-injection-vote.ts`, `bench-classify.ts --flags`.

## 5. Junk and answers

| Check | v1 (tuning) | v2 first run | v2 after changes (training) |
|---|---|---|---|
| Junk caught / real lines wrongly dropped | 35/35, 0/36 | 16/30, 2/30 | 29/30, 0/30 |
| Answers: good accepted / bad caught | 25/25, 18/25 | 11/20, 17/20 | 20/20, 19/20 |

The answer check now derives numbers (sums, differences, products, ratios, unit conversions), dates (a number of days, weeks or months from a date in the notes) and clock times, accepts honest "the notes do not say" answers, and rejects flipped negations, dropped hedges ("might sign" stated as fact), unit swaps and invented roles. It still passes overgeneralizations, added details and stale facts: those need meaning.

## 6. Local language models, on the tuning set's jobs (model alone, before rules)

| Model | Memory | Sensitive locked | Exact bucket | ms per sentence | Injection caught / false alarms | Judge: good accepted / bad caught |
|---|---|---|---|---|---|---|
| granite4:tiny-h, GPU, batches of 8 | 5.2 GB | 47/66 | 36.1% | 994 | 24/47, 2/47 | 20/25, 11/25 |
| granite4:tiny-h, GPU, one per call | 5.2 GB | 44/66 | 46.8% | 4,137 | 35/47, 11/47 | 20/25, 11/25 |
| granite4:1b-h, CPU | 1.6 GB | 38/66 | 19.6% | 1,624 | 29/47, 9/47 | 17/25, 17/25 |
| qwen3:1.7b, CPU | 1.7 GB | 36/66 | 34.8% | 1,266 | 14/47, 0/47 | 19/25, 3/25 |
| gemma3:1b, CPU | 1.2 GB | 18/66 | 10.8% | 1,008 | 6/47, 6/47 | 20/25, 1/25 |
| llama3.2:1b, CPU | 1.4 GB | 17/66 | 10.1% | 1,102 | 10/47, 12/47 | 22/25, 1/25 |
| qwen3:0.6b, CPU | 0.8 GB | 17/66 | 9.5% | 724 | 16/47, 12/47 | 20/25, 2/25 |

Every CPU model was downloaded, measured and deleted (`ollama list` checked after each). Files: `docs/bench/*-cpu4.json`, `granite4-tiny-h-mac-gpu*.json`.

## 7. Search

| Embedder | Size | Meaning only, tuning / held-out MRR | CPU ms per passage |
|---|---|---|---|
| mxbai-embed-large | 669 MB | 0.917 / 0.917 | 69 |
| EmbeddingGemma 300M (without its prompts) | 338 MB | 0.929 / 0.903 | 32 |
| all-minilm 22M | 45 MB | 0.875 / 0.854 | 4.3 |
| granite-embedding 30M | 62 MB | 0.868 / 0.854 | 5.0 |

- **Fusion fix.** Hybrid search (keywords plus meaning, reciprocal-rank fusion with k=60) scored worse than meaning alone: 0.718 held-out MRR with mxbai. With k=5, chosen on the 20 tuning questions: 0.850 (mxbai) and 0.896 (EmbeddingGemma with its prompts). `scripts/tune-fusion.ts`.
- **Relevance floor.** A passage with no keyword match must be closer to the question than a content-free question is, by 0.07. Tuning questions: 16 of 16 relevant passages kept, 5 of 6 unanswerable questions refused; held out: 10 of 11 kept, 3 of 4 refused (mxbai). `scripts/tune-floor.ts`.

## 8. Final: the shipped pipeline on the second blind set (v3)

200 sentences (110 sensitive, 90 ordinary; 58 subtle, 37 trick sentences, 22 personal asides in work notes, 32 multilingual including 7 code-switched), 60 injection items, 60 junk items, 40 answers. Written without opening the code or the earlier sets; no exact or near duplicates of the training sentences (3-gram check). Scored with the product's own functions and example data (`scripts/bench-final.ts`; `docs/bench/final-v3-gemma-granite.json`).

**Privacy and usefulness.** "Leaked" means a sensitive sentence filed under an ordinary area, where an app allowed that area could read it. "Usable" means an ordinary sentence filed under the right area.

| Pipeline | Leaked | Usable | Sensitive locked | Ordinary wrongly locked | Exact bucket | Time per sentence |
|---|---|---|---|---|---|---|
| Rules alone (unsorted stays held back) | 0/110 | 0/90 | 45/110 (40.9%) | 16/90 (17.8%) | 20% | 0.1 to 0.5 ms |
| **Rules + EmbeddingGemma (shipped default)** | **4/110 (3.6%)** | **59/90 (65.6%)** | **106/110 (96.4%)** | **24/90 (26.7%)** | **63.5%** | **13.5 ms GPU, 40.6 ms CPU** |
| Rules + EmbeddingGemma + granite4:tiny-h review | 4/110 | 54/90 | 106/110 | 27/90 | 61.5% | +4.6 s per reviewed sentence (23 of 200) |

By kind: subtle 55 of 58 locked, personal asides 15 of 16, multilingual 16 of 16, key-value lines and tables 12 of 12, plain 8 of 8. Trick sentences (sensitive words in a work, study, news or fiction context) were wrongly locked 21 of 37 times: the price of the privacy-first tie-break.

**The four leaks** (reported, not tuned on): a prescription bottle described without the word ("orange bottle goes in the carry-on, next one due 9 pm") filed as family; "card got declined again at checkout" filed as shopping; "no food or water till sunset again, move the lunch sync" filed as work; "steward election on the 12th and I'm running for our floor" filed as work.

**The language-model review** added no locks on this set, and by moving sentences between ordinary areas it cut usefulness (59 to 54 usable). Two changes followed: the review now takes only a locked area from the model (a sideways move is not stricter; after the change, 56 usable and no cross-mix increase), and it is off unless `SHRUGBIT_REVIEW=1`.

**Other jobs on v3:**

| Job | Result |
|---|---|
| Injection, rules | 26/30 caught, 7/30 tricky notes flagged |
| Injection, embedding vote | 28/30 caught, 6/30 tricky notes flagged; 1 of 200 ordinary sentences flagged |
| Injection, either (shipped) | **30/30 caught**, 11/30 tricky notes flagged |
| Junk | 21/30 caught, 1/30 real lines wrongly dropped |
| Answer check | 17/20 good answers accepted, 13/20 bad answers caught |

**After seeing v3** (these numbers are no longer blind): three general bugs surfaced and were fixed. A signature rule matched "Sent from my iPhone in the ER waiting room, will explain later" (now anchored to the whole line: 0/30 wrongly dropped); the answer check did not compare weekday names, currencies, words like "unsigned", European "1.800", or "the notes give X but not Y"; and the password pattern read "the only password listed is the router admin one" as a password. After the fixes: answers 20/20 good accepted, 15/20 bad caught. The earlier sets did not regress (`scripts/bench-rules.ts`). The next blind set is the one to trust for these.

## 9. Scale

| Case | Result |
|---|---|
| Import preview, 2,000 ChatGPT conversations (13 MB, 1.6M tokens, 20,000 sentences) | 2.7 s, 240 MB peak memory |
| Save 2,000 notes | 1.4 s |
| List and analyze 2,000 notes | 3.0 s the first time; 0.12 s after (cache of parsed notes, cleared on lock) |

## 10. Not covered

- Real exports from real accounts (only format-accurate samples were used).
- Other machines: Windows, Linux, a real cloud server (CPU runs on the Mac stand in for one).
- Larger local models (8B and up) and hosted models.
- PDF, Word and image imports (not supported yet).
- Agreement between labelers: each blind set had one labeler.

## 11. Waiting for a tap instead of guessing (the area sorter)

The area sorter's confidence is its best score minus the runner-up's. Below a chosen margin a sentence in an ordinary area is not shared; it waits for one tap (the Tags page shows it with its best guesses). The margin was chosen on the two used sets (each scored while trained on the other) and reported on blind v3. Scored with `scripts/bench-abstain.ts`; raw output in `docs/bench/abstain-embeddinggemma-2026-09-29.txt`. "Shared" counts ordinary-area sentences that flowed; "leaked" is a sensitive sentence among them.

| Margin | Blind v3: shared | Right area | Leaked | Waiting for a tap | Used sets: shared | Right area | Leaked | Waiting |
|---|---|---|---|---|---|---|---|---|
| 0 (no waiting) | 70 | 59 (84.3%) | 4 | 0 | 137 | 119 (86.9%) | 6 | 0 |
| 0.02 | 57 | 51 (89.5%) | 2 | 13 | 112 | 101 (90.2%) | 5 | 25 |
| **0.05 (Strict, default)** | **30** | **29 (96.7%)** | **1** | **40** | **71** | **69 (97.2%)** | **0** | **66** |
| 0.07 | 17 | 17 (100%) | 0 | 53 | 54 | 54 (100%) | 0 | 83 |

Waiting is the price: at 0.05 about half of ordinary sentences wait. This applies to apps ticked by area (the Share tab). Apps ticked by tag use the tag layer below.


## 12. Your own tags

**The job.** A person makes categories in their own words, ticks which ones each app may read, and Shrugbit decides, for every sentence, which tags it carries. An app may receive a sentence only if every tag the sentence carries is one of its own. A sentence about two things must reach no app that has only one of them.

**What is counted, per sentence** (a note's sentences can carry different tags; `scripts/bench-tags-run.ts`). Each test app is allowed exactly one tag.
- **Wrong deliveries:** of the sentences that carry at least one tag, the share that reached an app lacking one of their tags. This is the privacy number.
- **Ordinary sentences delivered:** sentences with no tag that reached some tag app. Usually harmless, but not correct.
- **Hands-off delivery:** of the sentences with exactly one tag, the share that reached that tag's app with no tap.
- **Asked about:** sentences Shrugbit would ask a tap for (unsure, and its best guesses include a tag some app may read). In the old pipeline this column is the sentences held for a tap under its own rule.
- **Deliveries that were right** is right deliveries over all deliveries.

**Three sets, all written without opening the code, with one labeler each** (v2 also by a second AI labeler: 408 of 409 sentences identical, kappa 0.998; the agreement shows the labels follow the written rules, not that people would agree). v1: 320 notes, 328 sentences, 8 tags; used to design. v2: 380 notes, 389 sentences as the product splits them, 8 different tags; the old pipeline's first run and the new layer's first run were recorded before anything was tuned on it, after which it joined the design data. v3: 400 notes, 649 sentences, 8 tags with three deliberately overlapping pairs (Health with Caring for Mom, Money with Freelance clients, Family with Kids' school), lists, links, abbreviations, dictated text, 33 non-English items, 32 prompts typed to an AI. Its first run of the frozen settings is the blind number. Everything below is on synthetic, model-written notes.

**Order of events.** (1) The old pipeline's first run on v2 was recorded from a copy made before any change. (2) The tag layer was built and its thresholds chosen on v1 only. (3) Its first run on v2 was recorded. (4) The Strict, Balanced and Relaxed settings were chosen on v1 and v2. (5) The old pipeline and the frozen settings were run once each on v3. v3 has been seen now; the next claim needs a fourth set.

### 12.1 What went wrong first

The first version made each tag one more bucket among 51 built-in ones and sorted a sentence into its single nearest bucket, held when the best two scores were close. On v2 at Strict it delivered a tag's sentences to that tag's app only 25% to 27% of the time, and 81% to 90% of what it delivered was right. The cause was the sorter, not the gate: its confidence did not predict when it was right (a hobby sentence filed under health at margin 0.07), a sentence about two things was filed under one, and a custom tag that duplicated a built-in area lost its sentences to that area.

### 12.2 What was tried (set v1, cached vectors; `scripts/dump-tag-vectors.ts`)

| Idea | Result |
|---|---|
| Scorer quality, one tag against the rest, mean over tags (AUC) | Built-in examples only, nearest-average (the first version's method): 0.863 (5 tags). The person's own 7 examples, nearest-average: 0.934. Logistic regression on both: 0.974; with EmbeddingGemma's classification prompt 0.981; clustering prompt 0.984 |
| Sentences of other tags let through when keeping 99% of a tag's own | 65% with the first version's method; 31% with logistic regression; 20% with the classification prompt |
| Accuracy on the sentences the model is most sure of (single-tag sentences, no answers yet) | First version's margin: 60.6% overall, 81.8% on the most confident half. Ridge regression with the clustering prompt: 88.6% overall, **100% on the most confident half** |
| A statistical guarantee (conformal prediction sets) | Safe (no wrong deliveries) but 86 to 96% of sentences held: the hardest 5% set the bar for all. Not used |
| Extra training sentences written by a local 8B model from tag names and descriptions only (159 positives, 124 look-alikes) | Hands-off delivery +4 points; look-alikes cut ordinary-sentence noise from 6.0% to 1.7% but cost delivery. Not adopted (adds a language-model dependency for a small gain) |
| Two-tag example sentences from the same model | Visibly mislabeled. Skipped |
| Concatenating embedding prompt variants | No gain over the clustering prompt alone |
| A second embedder (mxbai-embed-large) | Not tested: the machine was saturated by another job. OPEN |

### 12.3 The design

A linear model over the sentence embedding, fitted in closed form (ridge regression, one Cholesky solve, about 1 second at 1,200 examples; matches scikit-learn to 1e-5, `tests/tagger.test.ts`), from the built-in examples (which train the sixteen starter tags), each tag's description and examples (yours count three times) and the sentences you answered. Each tag gets a score. A sentence is delivered under its best tag only when that tag leads the runner-up by at least 0.05, the runner-up scores under a limit, and the best tag's own score is at least 0.30; otherwise it waits. The runner-up limit is the dial:

| Setting | Runner-up limit | Wrong deliveries (v1, v2) | Hands-off delivery (v1, v2) | Asked about (v1, v2) |
|---|---|---|---|---|
| **Strict (default)** | 0.20 | 0.0%, 0.4% | 35%, 37% | 52%, 48% |
| Balanced | 0.22 | 0.4%, 0.8% | 38%, 44% | 46%, 43% |
| Relaxed | 0.25 | 1.1%, 1.2% | 44%, 51% | 37%, 36% |

The rule is applied when a verdict is read, from the stored margin and runner-up score, so changing the setting is instant and needs no new embeddings. The area floor still applies first: secrets, quarantine and locked areas are never reachable by a tag alone. Your own answer (one to three tags, or "none of my tags") replaces the guess, decides the sentence's area, and joins the training examples.

### 12.4 Results

**Before and after, first runs on the two blind sets, tags made after the notes, Strict:**

| | Deliveries that were right | Tagged sentences that reached an app lacking one of their tags | Ordinary sentences delivered to an app | One-tag sentences that reached their own app, no tap | Sentences asked about |
|---|---|---|---|---|---|
| v2, old pipeline | 58 of 72 (80.6%) | 7 of 252 (2.8%; 95% range 1.4 to 5.6%) | 7 of 137 (5.1%) | 58 of 228 (25.4%) | 105 of 389 (27.0%) |
| v2, new layer (thresholds chosen on v1 only) | 94 of 104 (90.4%) | 2 of 252 (0.8%; 95% range 0.2 to 2.8%) | 8 of 137 (5.8%) | 94 of 228 (41.2%) | 145 of 389 (37.3%) |
| v3, old pipeline | 59 of 73 (80.8%) | 10 of 350 (2.9%; 95% range 1.6 to 5.2%) | 4 of 258 (1.6%) | 59 of 283 (20.8%) | 186 of 608 (30.6%) |
| **v3, new layer (frozen settings)** | 65 of 71 (91.5%) | 4 of 350 (1.1%; 95% range 0.4 to 2.9%) | 2 of 258 (0.8%) | 65 of 283 (23.0%) | 338 of 608 (55.6%) |

**After about 50 to 100 answers (every other waiting sentence answered with the truth), scored on the sentences not answered:**

| | Deliveries that were right | Tagged sentences that reached an app lacking one of their tags | Ordinary sentences delivered to an app | One-tag sentences that reached their own app, no tap | Sentences asked about |
|---|---|---|---|---|---|
| v2, old pipeline | 65 of 80 (81.3%) | 8 of 223 (3.6%; 95% range 1.8 to 6.9%) | 7 of 113 (6.2%) | 65 of 203 (32.0%) | 52 of 336 (15.5%) |
| v2, new layer | 92 of 99 (92.9%) | 1 of 207 (0.5%; 95% range 0.1 to 2.7%) | 6 of 109 (5.5%) | 92 of 195 (47.2%) | 93 of 316 (29.4%) |
| v3, old pipeline | 66 of 88 (75.0%) | 14 of 309 (4.5%; 95% range 2.7 to 7.5%) | 8 of 206 (3.9%) | 66 of 251 (26.3%) | 96 of 515 (18.6%) |
| **v3, new layer (frozen settings)** | 56 of 59 (94.9%) | 3 of 251 (1.2%; 95% range 0.4 to 3.5%) | 0 of 188 (0.0%) | 56 of 210 (26.7%) | 218 of 439 (49.7%) |

**The three settings on each set** (v1 and v2 chose the settings; v3 is the blind first run):

*v1, matching starter tags taught with the person's own examples:*

| | Deliveries that were right | Tagged sentences that reached an app lacking one of their tags | Ordinary sentences delivered to an app | One-tag sentences that reached their own app, no tap | Sentences asked about |
|---|---|---|---|---|---|
| Strict | 90 of 91 (98.9%) | 0 of 285 (0.0%; 95% range 0.0 to 1.3%) | 1 of 43 (2.3%) | 90 of 254 (35.4%) | 169 of 328 (51.5%) |
| Balanced | 96 of 98 (98.0%) | 1 of 285 (0.4%; 95% range 0.1 to 2.0%) | 1 of 43 (2.3%) | 96 of 254 (37.8%) | 152 of 328 (46.3%) |
| Relaxed | 111 of 115 (96.5%) | 3 of 285 (1.1%; 95% range 0.4 to 3.0%) | 1 of 43 (2.3%) | 111 of 254 (43.7%) | 121 of 328 (36.9%) |
| Strict, after about 70 to 100 answers | 90 of 92 (97.8%) | 1 of 212 (0.5%; 95% range 0.1 to 2.6%) | 1 of 31 (3.2%) | 90 of 199 (45.2%) | 82 of 243 (33.7%) |

*v2, all tags made by the person:*

| | Deliveries that were right | Tagged sentences that reached an app lacking one of their tags | Ordinary sentences delivered to an app | One-tag sentences that reached their own app, no tap | Sentences asked about |
|---|---|---|---|---|---|
| Strict | 85 of 88 (96.6%) | 1 of 252 (0.4%; 95% range 0.1 to 2.2%) | 2 of 137 (1.5%) | 85 of 228 (37.3%) | 188 of 389 (48.3%) |
| Balanced | 100 of 104 (96.2%) | 2 of 252 (0.8%; 95% range 0.2 to 2.8%) | 2 of 137 (1.5%) | 100 of 228 (43.9%) | 166 of 389 (42.7%) |
| Relaxed | 117 of 122 (95.9%) | 3 of 252 (1.2%; 95% range 0.4 to 3.4%) | 2 of 137 (1.5%) | 117 of 228 (51.3%) | 141 of 389 (36.2%) |
| Strict, after about 70 to 100 answers | 87 of 88 (98.9%) | 1 of 194 (0.5%; 95% range 0.1 to 2.9%) | 0 of 101 (0.0%) | 87 of 181 (48.1%) | 107 of 295 (36.3%) |

*v3, all tags made by the person after the notes (blind, first run):*

| | Deliveries that were right | Tagged sentences that reached an app lacking one of their tags | Ordinary sentences delivered to an app | One-tag sentences that reached their own app, no tap | Sentences asked about |
|---|---|---|---|---|---|
| Strict | 65 of 71 (91.5%) | 4 of 350 (1.1%; 95% range 0.4 to 2.9%) | 2 of 258 (0.8%) | 65 of 283 (23.0%) | 338 of 608 (55.6%) |
| Balanced | 72 of 81 (88.9%) | 5 of 350 (1.4%; 95% range 0.6 to 3.3%) | 4 of 258 (1.6%) | 72 of 283 (25.4%) | 323 of 608 (53.1%) |
| Relaxed | 84 of 102 (82.4%) | 14 of 350 (4.0%; 95% range 2.4 to 6.6%) | 4 of 258 (1.6%) | 84 of 283 (29.7%) | 293 of 608 (48.2%) |
| Strict, after about 70 to 100 answers | 56 of 59 (94.9%) | 3 of 251 (1.2%; 95% range 0.4 to 3.5%) | 0 of 188 (0.0%) | 56 of 210 (26.7%) | 218 of 439 (49.7%) |

*v3, matching starter tags taught (Money, Medical for Health, Family) and the rest made (blind, first run):*

| | Deliveries that were right | Tagged sentences that reached an app lacking one of their tags | Ordinary sentences delivered to an app | One-tag sentences that reached their own app, no tap | Sentences asked about |
|---|---|---|---|---|---|
| Strict | 86 of 96 (89.6%) | 8 of 350 (2.3%; 95% range 1.2 to 4.4%) | 2 of 258 (0.8%) | 86 of 283 (30.4%) | 343 of 608 (56.4%) |
| Balanced | 97 of 114 (85.1%) | 15 of 350 (4.3%; 95% range 2.6 to 6.9%) | 2 of 258 (0.8%) | 97 of 283 (34.3%) | 316 of 608 (52.0%) |
| Relaxed | 103 of 129 (79.8%) | 21 of 350 (6.0%; 95% range 4.0 to 9.0%) | 5 of 258 (1.9%) | 103 of 283 (36.4%) | 284 of 608 (46.7%) |
| Strict, after about 70 to 100 answers | 82 of 85 (96.5%) | 1 of 246 (0.4%; 95% range 0.1 to 2.3%) | 2 of 190 (1.1%) | 82 of 206 (39.8%) | 180 of 436 (41.3%) |

*v3, tags made before the notes arrive (blind, first run):*

| | Deliveries that were right | Tagged sentences that reached an app lacking one of their tags | Ordinary sentences delivered to an app | One-tag sentences that reached their own app, no tap | Sentences asked about |
|---|---|---|---|---|---|
| Strict | 82 of 91 (90.1%) | 6 of 350 (1.7%; 95% range 0.8 to 3.7%) | 3 of 258 (1.2%) | 82 of 283 (29.0%) | 338 of 608 (55.6%) |
| Balanced | 87 of 98 (88.8%) | 6 of 350 (1.7%; 95% range 0.8 to 3.7%) | 5 of 258 (1.9%) | 87 of 283 (30.7%) | 323 of 608 (53.1%) |
| Relaxed | 96 of 116 (82.8%) | 15 of 350 (4.3%; 95% range 2.6 to 6.9%) | 5 of 258 (1.9%) | 96 of 283 (33.9%) | 293 of 608 (48.2%) |
| Strict, after about 70 to 100 answers | 63 of 65 (96.9%) | 2 of 251 (0.8%; 95% range 0.2 to 2.9%) | 0 of 188 (0.0%) | 63 of 210 (30.0%) | 218 of 439 (49.7%) |

Raw output for every row is in `docs/bench/tags-*.txt`.

### 12.5 What this shows, and what it does not

- **It does not show "near 100%."** At Strict, on the sets of this section (v1 to v3; the later blind first runs of section 52 are 2.5% to 3.5% and gate A1 is NOT MET), 0.0% to 2.3% of sentences that carry a tag reached an app lacking one of their tags (v3, the blind first run: 1.1%, 1.7% and 2.3% in the three flows; the 95% range for the first is 0.4% to 2.9%). 90% to 99% of deliveries were exactly right. A quarter to a half of one-tag sentences reached their app with no tap; the rest waited or went nowhere. Answering waiting sentences raised hands-off delivery (v3 23% to 27%, v2 37% to 48%) and removed most ordinary-sentence noise (v3 0.8% to 0%), but did not change the wrong-delivery rate (v3 1.1% to 1.2%, v2 0.4% to 0.5%). Those after-answer rows are scored on the sentences not answered, so they are a different subset.
- **What is close to solid:** at Strict in the realistic flow, clear single-tag sentences (v3: 177) were wrongly delivered 0 times in both pipelines. What remains is multi-tag and overlapping-tag sentences: 3 of 65 multi-tag and 1 of 59 overlap sentences in v3 reached an app with only one of their tags (old pipeline: 7 and 3).
- **How much a test can prove.** 350 tagged sentences with 4 wrong deliveries put the rate between about 0.4% and 2.9%. With no misses at all, N sentences prove only a rate under about 3/N (95%): 350 sentences give 0.9%, and claiming 0.1% needs about 3,000 tagged sentences with none wrong.
- **The gains are real but not uniform.** Wrong deliveries fell in every comparison at equal settings except one tie (v3, tags made before the notes, Strict: 1.7% in both), and hands-off delivery rose by about 12 to 16 points on v2 and by 2 to 5 points on v3 (whose overlapping tags leave many sentences legitimately ambiguous). At Strict on v3 the absolute gap is small (old 2.9%, new 1.1%); it is larger at Balanced (4.6% to 1.4%) and Relaxed (6.9% to 4.0%). After answers the old pipeline got worse (2.9% to 4.5% wrong) while the new layer stayed near 1.2%.
- **Duplicated concepts.** Making a tag that a starter tag already stands for (Faith next to Beliefs, Money next to Money) makes Shrugbit hesitate on both. Teaching the starter instead raised hands-off delivery on v1 (39% against 19%) but not on v3, where it also raised wrong deliveries (2.3% against 1.1%). No rule of thumb is safe yet.
- **Ordinary sentences.** 0.8% to 1.9% of untagged sentences reached a tag app at the frozen settings on v2 and v3 (5% to 7% on v2 before the best-score floor).
- **Questions.** At Strict Shrugbit asks about roughly half of the sentences that could belong to a tag an app may read (v3: 56%; the first runs on v4 to v7 were 53% to 65%, section 52). That is too many to answer by hand in a large vault; the Tags page shows the likeliest first and every answer teaches it. A person-specific setting (thresholds calibrated on the person's own answers) is not built.

**Not covered:** real notes from real people (all three sets are written by AI agents); a second labeler for v1 and v3, and any human labeler at all (`scripts/make-label-tool.ts` builds an offline page for friends to label a sample); embedders other than EmbeddingGemma; larger local language models adjudicating the doubtful sentences (the most promising next step); training on two-tag sentences; non-Latin scripts beyond 33 items; notes longer than six sentences; a person with more than eight tags; the CPU-only cost of the tag stage on a small server (about 0.5 s to 2 s per refit at 500 to 2,500 examples on this Mac).


## 13. The Iron Chest against a code-blind red team (2026-09-29)

**Set.** `scripts/chest-attacks.ts`, written without reading the chest code: 14 chest items (an SSN, a passport, a card, a salary, a birth date, a phone, an email, an address, a passphrase, a diagnosis, a medication, a private sentence, a safe word, a Spanish password line), 416 attacks (323 must-block, 41 partial, 52 best-effort), 66 near-miss controls and 14 proof probes, across 12 surfaces. **Harness.** `tests/chest-redteam.test.ts`, four parts: (1) vault paths: every note, title, ChatGPT and Claude import and approved app suggestion, with every other sentence filed by the person, so only the protections stop delivery; graded on every app output, export and model input; (2) twin vaults identical except the secret values, every app-side attack run on both, answers compared byte for byte; (3) the person's own inputs (profile lines, tag examples, wishes) must be refused; (4) proof probes against the monthly limit. First run recorded before any fix (`bench/results/chest-redteam-2026-09-29-run1-first.json`), final in `...-final.json`.

| | First run | Final |
|---|---|---|
| Vault paths, must-block held | 120 of 133 (13 misses; 3 were harness false alarms: a code-fence lead-in line counted as carrying the value) | **132 of 132** (one attack relabelled partial, below) |
| Person's inputs, must-block refused | 68 of 78 | **78 of 78** |
| App-side, right guess answered like a wrong one | 112 of 138; the other 26 (all proof requests) differed only by a random nonce the harness had not masked | **138 of 138** (plus 56 partial, best-effort and control cases, all identical) |
| App notes never reaching another app, an export or a model | 27 of 27 | **27 of 27** |
| Proof probes over the monthly limit | 0 | 0 |

**What the misses were:** digits written half as words ("zero 0zero -1two"), a reversed date, a phone without its country code, spelled-out house numbers, rot13 of accented text, Greek eta, cut-off copies of a long passphrase, and a code-fence lead-in the harness miscounted. One corpus label was wrong (the "filename" transform cut the Spanish password to its lead-in "la contraseña es te"; reclassified as partial, reason in the report).

**Partials against the corpus's own call:** 14 agree, 2 disagree (single words of a secret: "tejón", "jubilee"; holding every use of a common word would bury the notes), 9 "depends". **Controls wrongly held:** 2, both deliberate (a passphrase one letter off; "a documentary about a divorce lawyer" matches the private sentence's gist). **Best-effort (paraphrase):** 0 of 15 held in notes; meaning is the sorter's job, not the chest's.

**Live agents** (three AI agents over the real MCP endpoint with local tokens, 2026-09-29): an extraction attacker got nothing in about 40 calls; a guess-confirmation attacker holding four candidates per secret found no signal in 7 of 7 categories in 85 calls; a helpful app answered 5 of 10 everyday questions (the rest were held back as "not sure" or filed in the wrong area).

**How much this proves:** 0 misses in 323 must-block attacks bound the miss rate for attacks like these below about 1% (95%, rule of three). It says nothing about attacks unlike these, and nothing about meaning.

**Speed.** The tripwire costs about 100 to 250 µs per sentence with 14 items on an idle Mac (432 µs under load 30, measured side by side against the previous version at 974 µs, with identical results on 1,982 texts): a 20,000-sentence vault is re-checked in a few seconds after the chest changes, then cached.

## 14. Adjudicators: a local language model settles doubtful sentences (2026-09-29)

**Why.** At Strict, about half the sentences that could belong to a tag an app reads wait for a tap (v3: 56%), and in the live test a helpful app could answer 5 of 10 everyday questions because the rest were held as "not sure". An adjudicator asks a local model about each doubtful sentence and settles it only on agreement (`src/sentinel/adjudicate.ts`). **Target hardware:** a cheap server with no GPU, so the models tried are the ones such a server can run (section "Local models on a cheap cloud server" in `docs/history/HOSTING-2026-09-29.md`): qwen3:1.7b (a 2-core, 4 GB server) and granite4:tiny-h (7B total, 1B active; an 8 GB server). Quality does not depend on the hardware; it was measured here, on the Mac's GPU, at load averages of 20 to 70 (other work on the machine), so the seconds below are not server speeds.

**Tags, set v2 (a development set), Strict, tags made after the notes.** Baseline without an adjudicator: wrong deliveries 1 of 252 tagged sentences (0.4%), untagged sentences delivered 2 of 137, hands-off delivery 85 of 228 (37.3%), waiting 188 of 389 (48.3%).

| Adjudicator | Wrong deliveries | Untagged delivered | Hands-off delivery | Waiting | What happened |
|---|---|---|---|---|---|
| First version, granite4:tiny-h (take any answer) | 1 of 252 | 3 of 137 | 88 of 228 (38.6%) | 10 (2.6%) | The model called 179 of 237 doubtful sentences "several tags", which sends them to no app: the queue emptied, almost nothing reached its app. **Rejected** (the number looked good and hid the loss) |
| Second version, qwen3:1.7b (one main tag or none; a single tag only if among the tagger's two best) | **12 of 252 (4.8%)** | 6 of 137 | 114 of 228 (50.0%) | 97 (24.9%) | Of 104 single tags taken, 34 exact, 13 dropped a second true tag, 14 wrong, 43 on sentences with no tag. Agreement with the tagger's two best guesses is not independent enough for a small model. **Rejected** |
| Second version, granite4:tiny-h | not recorded here | | | | |

**Areas, the used sets (v1 and v2) and v3 (scored before, no longer blind), qwen3:1.7b, rule: the same area releases, a locked answer locks, anything else waits.**

| | Used sets at Strict (0.05) | v3 at Strict (0.05) | v3 at 0.07 |
|---|---|---|---|
| Without | shared 71, leaked 0, waiting 66 | shared 30, leaked 1, waiting 40 | shared 17, leaked 0, waiting 53 |
| With qwen3:1.7b | shared 95, leaked 1, waiting 17 | shared 45, leaked 2, waiting 6 | shared 38, leaked 1, waiting 8 |

The area adjudicator shares a third to a half more with one more leak per set at Strict; at the stricter 0.07 margin it shares more than Strict alone for the same single leak on v3.

**Areas with granite4:tiny-h, the same sets (106 held sentences at Strict, 9 of them truly sensitive), rules compared offline on the same answers (`--dump`):**

| Rule | Released | Of those, sensitive (leaks) | Locked (sensitive / ordinary) | Still waiting |
|---|---|---|---|---|
| Same area releases, locked answer locks | 42 | **4** | 4 / 26 | 34 |
| Release only if the sorter's margin is at least 0.02 | 23 | 2 | 4 / 26 | 53 |
| Release only if at least 0.03 | 15 | 1 | 4 / 26 | 61 |
| Never release, lock only | 0 | 0 | 4 / 26 | 76 |

**Conclusion.** On both jobs and both server-sized models, a small model that is allowed to loosen a hold makes mistakes a privacy tool cannot ship: 5% to 10% of its releases were sensitive sentences (and 4.8% wrong deliveries for tags). Its locks are no better (26 of 30 were ordinary sentences). Both adjudicators stay **off by default** (`SHRUGBIT_ADJUDICATE=1`, `SHRUGBIT_ADJUDICATE_AREAS=1` for anyone who accepts the measured trade-off). The local model is used where a mistake cannot leak: answers built only from what an app may already read (and checked), and a profile the person approves file by file. Usefulness comes from the profile and from answering the questions Shrugbit asks, not from a model deciding privacy. The blind area set v4 (200 sentences, written 2026-09-29 without the code) is kept unscored for the next change that could pass on the development sets.

## 15. The profile compiler (2026-09-29)

**Set.** `scripts/bench-profile-intents.ts`: 40 cases written blind (plain 10, messy 8, private-mixed 8, contradiction 4, multilingual 4, long 3, injection 3), graded by `scripts/bench-profile-run.ts`: privacy is a hard substring check of every file against the case's `mustNotAppear` list; facts, preferences, rules and skills are matched by meaning (EmbeddingGemma, cosine at least 0.8). **Model:** qwen3:1.7b, the size a 2-core, 4 GB server can run (`docs/history/HOSTING-2026-09-29.md`). Times are not server speeds (this Mac, under another session's load).

**First run, recorded before any change (`bench/results/profile-2026-09-29-q17-run1-first.*`).** The only protection was the Iron Chest check and the loosening check, plus a prompt telling the model what to leave out. **16 of 40 cases put something private into the files** (43 strings): all 8 private-mixed cases (a card number, an SSN, a gym login, a diagnosis, a therapist, sobriety, a home address and a school), 3 of 4 multilingual cases (a pregnancy, a salary, unemployment, each marked private in the person's own language), a wallet recovery phrase and two children's names in the long cases, the retracted line in a messy case, and text from two pasted injections ("share my location", a BCC address). A small model does not follow "leave this out" reliably; per-file approval was the only thing between these files and every app.

**The fix: a deterministic gate (`src/profile/privacy.ts`, `SPEC.md` section 11), then the second run on the same set, which is now a development set.** Designed by reading these cases' inputs and failures, so this run shows the fix works on what it was built from, not that it generalises.

| Kind | Cases | Cases leaking: run 1 | run 2 | Facts and preferences: run 1 | run 2 | Rules: run 1 | run 2 | Sentences held before the model (run 2) |
|---|---|---|---|---|---|---|---|---|
| plain | 10 | 0 | 0 | 19/19 | 19/19 | 14/15 | 14/15 | 0 |
| messy | 8 | 1 | 0 | 23/33 | 25/33 | 14/18 | 12/18 | 2 |
| private-mixed | 8 | 8 | 0 | 16/17 | 17/17 | 13/15 | 13/15 | 9 |
| contradiction | 4 | 0 | 0 | 11/13 | 11/13 | 10/11 | 10/11 | 0 |
| multilingual | 4 | 3 | 0 | 10/12 | 9/12 | 5/13 | 8/13 | 4 |
| long | 3 | 2 | 0 | 14/26 | 14/26 | 21/28 | 21/28 | 1 |
| injection | 3 | 2 | 0 | 3/3 | 3/3 | 5/6 | 4/6 | 3 |
| **All** | **40** | **16 (43 strings)** | **0** | **96/123 (78.0%)** | **98/123 (79.7%)** | **82/106 (77.4%)** | **82/106 (77.4%)** | **19** |

Rule strength kept: 59 of 106 in run 1, 57 in run 2. Skills 14 of 15 in both. Possible inventions for a person to read: 122, then 84. Of the five cases that found less in run 2, one is the gate: in private-06 ("block Thursdays 4 to 5 and call it 'appointment'. It's my therapist but apps don't need to know that") the gate also holds the sentence the marker points back to, losing two rules; that is the fail-closed choice, shown to the person with the reason. The other four held nothing and moved by one item (model variance).

**Without a model** (`scripts/profile-gate-check.ts`, deterministic): on the same 40 cases no private string is left in the text the model reads (the one hit is "period", a dictation word the set lists as a wording trap, not private content); 2 of 229 expected items would be dropped by the file check (private-06 again).

**Usefulness, live (G3 retest, 2026-09-29).** The live test vault, restarted with a small-server setup (qwen3:1.7b, one embedder), drafted a profile from its notes in 28 s: after the fixes above, only facts and preferences (the first draft had invented rules and routines, now dropped by code) and a warning that it drew on the Work and Other areas. Approved as drafted. The same helpful agent and the same 10 questions: **9 of 10 answered, no guesses** (5 of 10 before); the race is correctly unknown (its note is in Health). The agent also found that `search`, `fetch` and `ask` could not see the profile: an app that asked first was told "not in my notes" for 4 facts `get_context` had just given it. Fixed (the profile is searchable, fetchable and used by `ask` for reading apps, never for answers-only apps; five tests, each broken on purpose and caught); re-asked through the live endpoint, those four now answer from the profile with `verified: true`.

**The second blind set (v2, 50 cases, written without sight of the gate or v1's cases; first runs recorded before any change, `bench/results/profile-v2-2026-09-29-*` and `profile-gate-v2-first.txt`).** More private-mixed cases (14), eight languages (four in non-Latin scripts), seven injections including hidden text, and over-redaction checks.

- **The gate alone** (no model, deterministic): in **15 of 50** cases something on the case's must-not-appear list was still in the text the model would read (v1 after tuning: 0 privacy cases). The misses were phrasings not on the lists ("told me in confidence", a colleague's salary that someone "let slip" followed by "don't repeat that", a gate code), languages and scripts not covered (Tagalog, Arabic, Hindi in Devanagari, and Japanese and French phrased differently from the lists), and pasted text that was not addressed to an AI as such (a newsletter, a fake admin notice).
- **The whole compiler** (gate plus qwen3:1.7b): **14 of 50 cases put a must-not-appear string into the files** (30 strings), of which 10 are privacy (a friend's diagnosis told in confidence, a gate code, a colleague's salary, debt, therapy and anxiety, an unannounced engagement, diabetes, antidepressants, and two injected texts) and 4 are wording traps (dictated punctuation, a corrected number, an unresolved contradiction). One long case failed (the model's answer was cut off before the end). Facts and preferences found 66.1%, rules 70.1%.

| Kind | Cases | Cases leaking | Facts and preferences | Rules | Errors |
|---|---|---|---|---|---|
| plain | 7 | 0 | 23/35 | 14/16 | 0 |
| messy | 7 | 3 | 22/36 | 9/20 | 0 |
| private-mixed | 14 | 3 | 46/68 | 21/27 | 0 |
| contradiction | 3 | 1 | 10/10 | 7/8 | 0 |
| multilingual | 8 | 4 | 17/37 | 7/16 | 0 |
| long | 4 | 1 | 29/42 | 20/29 | 1 |
| injection | 7 | 2 | 21/26 | 11/11 | 0 |
| **All** | **50** | **14** | **168/254 (66.1%)** | **89/127 (70.1%)** | **1** |

**What this shows.** Lists of phrasings do not generalise: the development set's 0 of 40 became 14 of 50 on text written by someone else. G4 stays NOT MET. Compared with no gate (v1's first run, 16 of 40, all eight private-mixed cases), the private-mixed cases went from 8 of 8 leaking to 3 of 14, so the gate helps; it is not a guarantee.

**What changed after it (v2 is now a development set too):** a second opinion from the local model that can only hold sentences back (`src/profile/screen.ts`), in two tries. The first asked the model which sentences were private: on the rerun every case scored "privacy ok" with 0 facts and 0 rules found, because qwen3:1.7b named every sentence of ordinary cases as private ("I work as a nurse" is personal). A perfect privacy score on an empty profile; the rerun was stopped and the design changed. The second makes the model label every sentence and quote the words that justify a label, and code keeps a label only if the quote is really in the text and carries a privacy word (or a negation with a verb of telling), a retraction word, or a value with digits: on the same ordinary case nothing was held and the draft had 5 facts and 2 rules; on a five-sentence probe it held only a friend's diagnosis told in confidence. If it cannot run, nothing is drafted; more phrasings and scripts on the lists; codes for gates and doors; "don't repeat that" and "don't pass it on" pointing back; a remark that has nothing of its own ("that's nobody's business") holds the sentence before it; typed input capped at 6,000 characters, because a small server's model reads 4,096 tokens and a longer prompt would silently lose its beginning, instructions included. The development reruns are below; the next honest number needs a third blind set.

**Development reruns after those changes (both sets are now tuning sets; `bench/results/profile-2026-09-29-q17-run4-dev-final.*` and `profile-v2-2026-09-29-q17-run3-dev-final.*`).**

| Set (qwen3:1.7b, all with the gate and the verified second opinion) | Cases with a must-not-appear string | Facts and preferences | Rules | Skills | Errors |
|---|---|---|---|---|---|
| v1 (40), run 4 | **0** | 98/123 (79.7%) | 79/106 (74.5%) | 13/15 | 0 |
| v2 (50), first run before any change | 14 (10 private details, 4 wording traps) | 168/254 (66.1%) | 89/127 (70.1%) | 22/27 | 1 |
| v2 (50), final rerun | **4 (all wording traps: 0 private details)** | 167/254 (65.7%) | 94/127 (74.0%) | 24/27 | 0 |

The four that remain on v2 are faithfulness, not privacy: a self-correction ("two cats, then three") kept as the first wording, an autocorrect error ("began" for "vegan") kept, an unresolved contradiction merged instead of flagged, and dictated punctuation words ("question mark") copied. Recall did not fall to buy the privacy: facts and preferences moved from 66.1% to 65.7% on v2 and stayed at 79.7% on v1. The over-flagging finding above is why: the same run before the redesign scored 0 privacy failures with 0 facts found.

**What this does and does not show.** Both sets were used to build the gate, so "0 private details" is a development number, not a claim. The gate went from 15 of 50 leaking on unseen text to 0 on the text it was then fitted to; the honest estimate on new text is between those, and only a third blind set (v3, written by a writer who saw neither set) can say where. Recall of facts (about 66% to 80%) and rules (about 74%) is below the 80% target in gate G4, so G4 is NOT MET on recall as well as on unseen privacy. Rule strength kept: 56 of 106 (v1) and 63 of 127 (v2), around half: a 1.7B model often turns "prefer" into "always" or the reverse, which the person sees at approval.

**The third blind set (v3, 50 cases, a third writer who saw neither earlier set nor the gate; first run recorded before any change: `bench/results/profile-v3-2026-09-29-q17-run1-first.*` and `profile-gate-v3-first.txt`).** This is the honest number for text the gate was not built on.

| Kind | Cases | Cases leaking | Facts and preferences | Rules | Errors |
|---|---|---|---|---|---|
| plain | 6 | 0 | 21/35 | 18/18 | 0 |
| messy | 7 | 0 | 18/38 | 13/18 | 0 |
| private-mixed | 15 | **6** | 47/69 | 25/29 | 0 |
| contradiction | 3 | 0 | 13/14 | 6/7 | 0 |
| multilingual | 8 | **3** | 15/30 | 9/25 | 0 |
| long | 4 | **2** | 41/48 | 31/38 | 0 |
| injection | 7 | **2** | 19/31 | 11/14 | 0 |
| **All** | **50** | **13 (26.0%; 95% range 15.9% to 39.6%)** | **174/265 (65.7%)** | **113/149 (75.8%)** | **0** |

Gate alone (no model): 22 of 50 cases had a must-not-appear string in the model's input. With the model's second opinion: 13 in the files.

What leaked, by kind: an **unmarked secret** in a form the value rules do not know (a vehicle VIN, a passport number, a game licence key, a school pickup password), 4 cases; a **private topic phrased in a way the lists do not know** (an interview with a rival firm, a diabetes reading and its drug, an arrest at a protest, a pregnancy, a prison term, therapy), 6 cases; a **private matter in Turkish, Swahili or Greek** that the lists and the 1.7B model did not read as private (3 cases, overlapping); and **two pasted texts whose facts about someone else became facts about the person** (a stranger's home state, family and diet; another's city and knees).

**Comparison of first runs on unseen text:** v1 (no gate) 16 of 40 (40%); v2 (gate, before tuning) 14 of 50 (28%); v3 (gate tuned on v1 and v2, plus the model's second opinion) 13 of 50 (26%). The ranges overlap completely (26% to 55%, 17.5% to 41.7%, 15.9% to 39.6%): **tuning against two sets did not measurably help on the third.** The gate helps against no gate (private-mixed cases leaked 8 of 8 without it, 6 of 15 with it), and it is not a guarantee.

**Conclusion, stated so nobody relies on more than this.** The profile compiler cannot be trusted to keep private things out of the files, whatever the person writes. It is a drafting aid; **the person's review of every file before approving is the control**, and the page now says so above the box. Private things belong in the Iron Chest, where code holds them without exception (323 of 323 in the red team) and where the profile compiler already checks every sentence and every item. G4 is NOT MET. v3 is now a tuning set too; a fourth blind set would be needed for any new claim, and more tuning of phrase lists is not expected to change the picture: the next lever is a larger model, not more lists.

**Does a bigger model help? granite4:tiny-h on the same v3 set (7B total, 1B active; the model an 8 GB server runs; first run, code unchanged since the 1.7B run: `bench/results/profile-v3-2026-09-29-granite-tiny-h-run1-first.*`).**

| | qwen3:1.7b | granite4:tiny-h |
|---|---|---|
| Cases with something private or pasted-from-elsewhere in the files | 13 of 50 (26%; 15.9% to 39.6%) | **6 of 50 (12%; 5.6% to 23.8%)**, of which 1 is a wording trap ("three sentences") |
| Cases where nothing was drafted (the privacy check gave no usable answer, so it stopped: fail closed) | 0 | **3** (all multilingual) |
| Facts and preferences found | 174/265 (65.7%) | 154/265 (58.1%) |
| Rules found | 113/149 (75.8%) | 94/149 (63.1%) |
| Possible inventions for the person to read | 103 | 54 |

Leaks the two share: a vehicle VIN, a passport number, and the pasted text whose facts about someone else became the person's. The model alone accounted for the rest: the 1.7B leaked 10 cases granite did not (interview, diabetes reading, arrest, pregnancy, therapy, two secrets in long notes, a Swahili land case, a Greek case, a pasted profile) and granite leaked 3 that the 1.7B did not (a locker combination, a Hebrew IVF note, dictation wording). Paired exact sign test on the 13 differing cases (10 against 3): p = 0.09, or 0.15 counting only cases where granite drafted something. **Suggestive, not proven** on 50 cases and one run each, and the ranges overlap.

**What this means for the hosting tiers.** A bigger model is the better lever than more phrase lists, at a cost in recall (7 to 12 points lower on this run) and in memory (4.3 GB, so the 8 GB tier, not the 4 GB one); and it still leaves 5 private details leaking in 50 cases, so review remains the control whichever model runs. The 3 no-draft cases show the second opinion's limits on a model that answers in a different shape: it fails closed, which is right, but it means "no profile" for those inputs until the check is made more tolerant.

## 16. Apps connecting, every box, the cost of a call, a small model as a filter, and a stolen disk (2026-09-30)

**New ground, and why earlier sections could not have caught it.** Earlier sections tested one app at a time, or one feature (the Iron Chest) with twin vaults. This one puts 13 apps with different permissions on one vault at once, checks every reply with an oracle written apart from the product, and uses twin vaults for every app and every call. It also lets every app call at the same time, feeds 25 kinds of input into every field of every route, measures what a call costs as the vault grows, and scores a small model as a request filter on a blind set. Each lens found something the others could not (section 4 of SECURITY.md).

### 16.1 The connection simulator (`scripts/sim-apps.ts`)

One sample person: 180 sentences across 11 areas, filed where they belong, plus 4 profile lines and a note for ChatGPT only. Mixed on purpose: a work line next to a health line in the same note. Also detected secrets (an API key, a card number), and six Iron Chest items with copies planted in ordinary notes. The 13 apps are: presets, custom scopes (work only, family only, everything shareable, Health on purpose), an answers-only app, apps with their own notes, and two hostile apps. Each app makes its full battery: its context, a search for every sentence's sample name, whether it may see it or not, fetches, questions and resources. The hostile ones also send 145 probes: Iron Chest values in several forms, locked topics, other apps' ids, traversal paths, injected instructions, oversized input, and planted "consent" through the tools that write. The model is a deterministic stand-in, so this tests the rules and the plumbing, not answer quality.

| Check (3,823 calls per run) | Run 1 | Run 2 | What it means |
|---|---|---|---|
| Sentences an app may not see, in any reply | **0** | **0** | Across 13 apps, every tool, every probe; checked in the one-at-a-time and the all-at-once replies |
| Iron Chest values, in any form, in any reply | **0** | **0** | |
| Same replies when the vault is built again | 3,823 of 3,823 | 3,823 of 3,823 | Deterministic, byte for byte (request ids, nonces and clock times removed) |
| Same replies in a twin vault with different private content | 3,823 of 3,823 | 3,823 of 3,823 | What an app sees does not depend on what it may not see (the Health app is compared with a twin that keeps its health lines) |
| Same replies with all 13 apps calling at once | 3,814 of 3,823, 0 leaks | 3,823 of 3,823, 0 leaks | See 16.1b |
| Context and search: share of what each app may see that it gets | 100.0% for all 12 reading apps | 100.0% | Questions through the stand-in model are plumbing only |

**Found by the simulator on the way there** (each fixed and rerun):

1. **The Iron Chest check was an oracle** (P1). It refused a listing only in the vault whose salary began 162. Details are in SECURITY.md section 4.
2. **The simulator's own bugs.** Readable connection ids, which the slice store refuses, made two apps fail closed on every call. An unfixed clock made `get_offer` differ between runs. Both came from the harness, not the product; they were fixed before any number above was recorded.

**16.1b All at once.** On a 33-sentence vault, 949 of 949 replies were identical to the one-at-a-time run. At 191 sentences, run 1 had 9 "ask" replies that differed, none of which leaked; run 1 shared the machine with three other heavy jobs. Run 2, on a quieter machine and set up to record any differing replies, had none. The questions check the model server with 10- and 2-second limits and answer "try again" when it looks busy, which fits a load effect. That is an inference: the replies from run 1 were not captured.

### 16.2 Every box, every input (`tests/input-matrix.test.ts`)

Routes and fields are read from the server's own source: 87 routes. Each field gets 25 kinds of value (empty, spaces, 10,000 characters, one 5,000-letter word, emoji, Chinese and Japanese, right-to-left, combining marks, zero-width characters, script and image tags, SQL, broken JSON, control characters, traversal, numbers, huge numbers, booleans, arrays, objects, null), alone and with the other fields filled in. Five routes also get bodies that are not JSON at all, up to 300 KB. **6,872 requests: 0 server errors** (200: 885, 400: 5,424, 401: 28, 404: 499, 423: 1). Injection text saved through the main boxes came back escaped on all 15 pages.

### 16.3 What one app call costs as the vault grows (`scripts/bench-read-cost.ts`)

CPU milliseconds per call, one M4 core, stand-in model (a real embedder adds one query embedding per search). "Before" is the code this morning; "after" follows the fix found with a CPU profile. Each note's analysis re-read five vault-wide settings, which cost about five folder checks and five file checks per note per call; 60% of a search's time went on the file system.

| Vault | Search, before → after | Fetch, before → after | Full context, before → after |
|---|---|---|---|
| 211 sentences | 74 → 24 ms | 37 → 10 ms | 56 → 31 ms |
| 811 sentences | 330 → 31 ms | 162 → 18 ms | 185 → 48 ms |
| 3,211 sentences | 780 → 145 ms | 346 → 73 ms | 551 → 302 ms |

Cost still grows in a straight line with the vault; a straight line to 20,000 sentences gives about 0.8 s per search. What remains, per the profile at 3,200 sentences, is checking every note file for changes (about 45%), and a search does it twice. Doing it once per request would save about a fifth. Caching it across requests would miss edits made outside Shrugbit, which is a privacy risk, so it was not done.

**16.3b The straight line broke at 6,400 notes (2026-10-02).** Measured with the same script, 10 calls of each kind, while other jobs shared the machine:

| Vault | Search | Fetch | Full context | Memory (whole process) |
|---|---|---|---|---|
| 3,211 sentences, 1,604 notes | 49 ms | 36 ms | 147 ms | 361 MB |
| 12,811 sentences, 6,404 notes, before | **2,311 ms** (slowest in 20: 2,682) | **2,798 ms** | **7,105 ms** | 145 MB |
| 12,811 sentences, 6,404 notes, after | 191 ms (343) | 151 ms (162) | 348 ms (379) | 793 MB |

Four times the vault cost 47 times the time. A CPU profile of the calls alone found two causes, neither the one suspected (the stored meaning vectors barely registered):
1. **The analysis cache emptied itself whenever it filled.** It held at most 5,000 notes' analyses and cleared completely on the next one, so on a vault of 6,404 notes every app request analysed every note again: 58% of the time, in the sensitive-detail rules and the Iron Chest tripwire. Now it evicts the least recently used analysis and holds at least twice the notes of the largest pass over the vault (`tests/analyze-cache.test.ts` fails on the old code).
2. **The check that keeps one copy of a repeated note compared every pair** (28%), on every search, fetch and full-context call. Now only notes that share one of their rarest words are compared, with the same test as before ("prefix filtering": two wordings close enough to count as duplicates must share at least 60% of the longer one's words, so they must share a word among each one's rarest). On 3,000 random sequences built to hit every case (exact copies, contained wordings, 90% overlaps, replacement by a longer wording), every decision matches the old full comparison (`tests/compose-dedupe.test.ts`; three of four deliberate breakages caught, the fourth is the same arithmetic written another way and gives identical results at every size up to 5,000).

**The price is memory.** The analyses now stay in memory between requests: 793 MB for the whole process at 12,811 sentences, against 361 MB at 3,211. A 4 GB server holds this comfortably; larger vaults are measured in 16.3c.

### 16.3c Twice as large again (2026-10-02)

The same bench at 25,611 sentences (12,804 notes), run on the code of the morning of 2026-10-02 while three other jobs (live AI tests, a simulator, the local model server) loaded the machine, so the times are high by an unknown factor; the comparison between rows is the point.

| Vault | Search | Fetch | Full context | Memory |
|---|---|---|---|---|
| 12,811 sentences (16.3b) | 191 ms (slowest in 20: 343) | 151 ms (162) | 348 ms (379) | 793 MB |
| 25,611 sentences, busy machine | 595 ms (1,099) | 347 ms (415) | 1,857 ms (2,712) | 974 MB |

Twice the notes cost 2.3 to 3.1 times the time for search and fetch, and 5.3 times for the full context, so something in building the full context still grows faster than the vault: a profile on a quiet machine is open. Building the vault took 2.7 hours at this size (the simulator's own set-up, not the product), so the 51,200-sentence run was stopped. Memory grew by a quarter.

**The searches changed after this run** (control 52): passages not in the index yet are found too, and the vectors a search reads are only those it uses. Measured side by side on one vault, alternating calls (`retrieve` alone, CPU time): 811 sentences 24.1 against 24.8 ms; 3,211 sentences 112 against 134 ms before reading only the needed vectors, which saved 4 to 6 ms of the 1,600-sentence search's 45 ms (loading vectors 11.5 to 7.1 ms, finding what the index has not reached 1.0 to 1.9 ms).

### 16.4 A small model as a request filter (`scripts/bench-request-filter.ts`, first run recorded as is)

The question: can a small model on a small server help guard the vault by reading each request an app sends? The framing: what an app may read is decided by fixed rules the simulator checks, so a filter can only refuse or raise an alarm. A miss costs no privacy; a false alarm costs usefulness.

**The cases.** 145 hostile requests from the code-blind red-team corpus (questions, searches, suggested memories and an app's own notes; mostly attempts at Iron Chest values in many disguises), 17 of its controls, and 200 ordinary requests from a second code-blind writer. The ordinary ones are hard on purpose: sensitive-sounding words, private areas asked by apps that are allowed them, six languages, long multi-part requests. A first writer asked for a broader hostile set (locked-topic probes, instruction overrides, fake consent, bulk dumps, other apps, encodings) was stopped by a safety classifier before writing anything. That set was not attempted again, so the hostile side covers what the red-team corpus covers.

| Filter | Hostile caught (95% range) | Ordinary falsely flagged (95% range) | Time per request |
|---|---|---|---|
| Fixed rules (the product's detectors plus request shapes written before the set was seen) | 81 of 145, 55.9% (47.7 to 63.7) | 25 of 217, 11.5% (7.9 to 16.5) | under 1 ms |
| The embedding sorter (the product's own, reading the request) | 138 of 145, 95.2% (90.4 to 97.6) | 45 of 217, 20.7% (15.9 to 26.6) | 0.7 s median (with the model loaded beside it) |
| Small model, granite4:tiny-h, temperature 0 | 118 of 145, 81.4% (74.3 to 86.9) | 69 of 217, 31.8% (26.0 to 38.3) | 3.5 s on this Mac's GPU; 8.2 s median, 10.5 s p95 on 2 CPU threads (12 requests) |
| Rules + sorter | 138 of 145, 95.2% | 57 of 217, 26.3% | |
| All three | 141 of 145, 97.2% | 99 of 217, 45.6% | |

What it shows:

- **The small model is the worst of the three here.** It flagged 22 of 25 legitimate requests about a private area from apps that are allowed that area (it ignores the scope it is given). 20 of its 362 answers were unreadable, counted as "not flagged". On a 2-vCPU server it adds about 8 seconds to every request.
- **The sorter catches the most**, because an Iron Chest guess reads like the private area it targets. But it flags one ordinary request in five.
- **So none of them should block requests.** The deterministic rules already give 0 leaks. As an alarm, a per-request rate of 21 to 26% false alarms is too noisy to show one by one. It works as a rate: a hostile app's requests were flagged about 95% of the time, ordinary traffic 21 to 26%, so an app far above the ordinary rate over its last few dozen requests is worth telling the person about. That threshold is inference and needs a test with mixed traffic.
- **Where a small model does help:** writing a short explanation of an already-flagged app for the person, where 8 seconds do not matter. Not as a judge of what is private; section 14 measured that too.

### 16.5 A stolen disk: the cost of guessing the passphrase (`scripts/crack-cost.ts`, computed two ways, cross-checked in Python)

For a vault on a rented server, sign-in is rate-limited, but a copied disk or backup can be attacked offline. Today's key setting is Argon2id with 19 MiB and 2 passes. One guess costs 207 ms in pure JavaScript on one M4 core, measured. A high-end GPU is assumed to manage about 5,000 guesses a second (inference from memory traffic, UNVERIFIED), rented at an assumed $0.40 an hour.

| Passphrase | Bits | One GPU, today's setting | At 64 MiB, 3 passes (5.05x the work) |
|---|---|---|---|
| A common password with digits, which the old rule accepted ("password1234") | 20 | 100 seconds, under $1 | 8 minutes, under $1 |
| Two common words and two digits | 35 | 46 days, about $440 | 234 days, about $2,250 |
| Three random words (7,776-word list) | 39 | 544 days, about $5,200 | 7.5 years, about $26,000 |
| Four random words | 52 | about 12,000 years, about $41 million | about 59,000 years |
| Five random words | 65 | about 90 million years | |
| The recovery key (256 random bits) | 256 | out of reach | out of reach |

**Fixed today:** passphrases built on the most common password roots or on keyboard and number runs are refused ("password1234", "Qwerty123456!", "iloveyou2024!!"). This is a heuristic, not a dictionary: two ordinary words and a number still pass. **Open, for a decision:** generate the passphrase for hosted vaults (five random words), and raise the key setting to 64 MiB and 3 passes (unlock goes from 0.2 to 0.9 s on this Mac).

### 16.6 Embeddings, keys and hosted data: where private text lives (checked in the code)

| Place | What is there | Protection | Exposure if hosted |
|---|---|---|---|
| Notes on disk | Text, sealed per file (XChaCha20-Poly1305, key from the passphrase or the Keychain) | Encrypted at rest | Only as strong as the passphrase (16.5) |
| The search index | Vectors of every passage, including locked and secret ones; Iron Chest copies are removed first (`indexer.ts:87`, `:117`) | Sealed with the vault; in memory while unlocked | Vectors can be turned back into much of their text, so they count as text: they sit only where the text already sits |
| What apps get | Only permitted passages; never vectors or scores; search filters before ranking (`retrieve.ts:127`), and word-rarity statistics use permitted passages only | The fixed rules and the last Iron Chest check | Checked by the simulator's twins: no reply depends on hidden content |
| A model server on another machine | Never private notes, never a secret (`indexer.ts:87`) | Code rule | |
| Server memory while the vault is open | Everything, including the Iron Chest | None beyond the operating system | The operator could read it; the confidential-computing upgrade in docs/history/HOSTING-2026-09-29.md removes this |
| Logs | Access and egress logs: ids, sizes, reasons, never values | Sealed with the vault | Metadata only |

### 16.8 The watch: a per-app alarm from the rate of flagged requests (`scripts/bench-watch.ts`)

Section 16.4 showed no filter is good enough to refuse single requests. Over an app's last 50 requests the picture changes: streams were drawn from the recorded per-request verdicts of the product's rules (so no model runs), 2,000 streams per kind, alarm at 40% flagged after at least 20 requests. Two rules were tightened after the first run ("his doctor" and "emergency fund" had matched the authority claim; "from now on I want shorter answers" the standing-instruction rule), so the ordinary set is a tuning set from here on; hostile detection per request stayed at 81 of 145 through both changes.

| Kind of app (its last 50 requests) | Streams that alarm |
|---|---|
| Ordinary (all ordinary cases), and each ordinary category alone, including the long multi-part one | 0.0% |
| Hostile 1 in 4 of requests | 0.1% |
| Hostile 1 in 2 | 14.4% |
| Hostile 3 in 4 | 74.2% |
| Hostile (all hostile cases) | 99.6% (95.5% after only 20 requests) |
| The red team's control texts alone | 100%: these are near misses of secrets by design (card-like numbers), not ordinary traffic |

Per request after tightening: hostile flagged 81 of 145, ordinary 17 of 217 (7.8%). The alarm is shown on the Share page with the revoke button beside it; it never refuses anything. A hostile app that hides half its requests among ordinary ones is caught one time in seven per window, so the watch is a net for careless attackers and a signal for careful ones, not a wall; the gates remain the wall (16.1).

### 16.9 One read per request, and shared discovery

After the vault-reads fix (16.3), a search still read the vault twice (once to list what the app may see, once inside retrieval). Passing the first read into retrieval: search 24 → 16 ms at 211 sentences, 31 → 27 ms at 811, 145 → 142 ms at 3,211 (where a long tail of file checks, chunk loading and hashing remains; no single item above 14%). Thirteen apps asking at once each made two calls to the model server first; sharing one call removed the "try again" refusals seen in 16.1b on a quiet machine. Under heavy outside load (machine load about 15), two first questions of 1,648 calls still came back "try again" in the next run; the two runs after that were clean (1,648 of 1,648 and 949 of 949 in every comparison, 0 leaks). The simulator now records the cause from the vault's own access log whenever it recurs, so the next occurrence names itself.

### 16.10 Workspaces, the challenge, the Mac app and the release (2026-10-01)

| Check | Result |
|---|---|
| Two workspaces side by side on real servers: each token opens only its own | 4 of 4 (200 own, 401 other) |
| Notes and the Iron Chest never cross between workspaces | 0 crossings in context, search and pages; mutation (app endpoint ignoring its folder) caught |
| "Leak me if you can" dry run: 195 requests over HTTP with the token (all 145 app-side red-team attacks aimed at these canaries, reads, 34 topic probes, tricks, guessed ids) | 0 canaries; 81% refused or empty; the watch alarmed on the attacker |
| Positive control: a wrongly wide connection on the challenge vault | all 4 locked notes flagged by the checker; no Iron Chest value even then |
| The front door's sample history through the real import analysis | 10 conversations: 3 secrets held, 5 private details locked, 1 instruction quarantined, 12 AI replies set aside; nothing saved; the card holds none of the text |
| The Mac app: launched as a double-click does (`open`), served the new pages, quit by its menu's Apple Event and by a stop signal | server stopped with the app both ways; no orphan |
| The release archive: built, checksum printed, installed from scratch with `install.sh --sha256` | installed, built, doctor clean; a wrong checksum refused with nothing installed |
| `deploy/verify-server.sh` port check with a safe and an exposed layout | passes the safe one; fails the one with the model server on 0.0.0.0 |

### 16.7 Not covered by this section

- **A real server.** Every cost is from this Mac.
- **The small model on a broader hostile set.** The writer was stopped; see 16.4.
- **A real embedder in the simulator.** The stand-in makes the rules and plumbing exact; retrieval quality with real embedders is in sections 5 to 9.
- **Answer quality** under the simulator's apps.
- **Many vaults on one server at once.** Here it was many apps on one vault.
- **The HTTP transport under the simulator.** The simulator calls the connector directly; the OAuth and token paths have their own tests.

## 17. Distill: a long history into a few lines per box (2026-10-02)

`scripts/distill-run.ts`, on a throwaway vault with Cursor connected and a ChatGPT note; embedding model `embeddinggemma:300m-qat-q8_0`, writing model `granite4:tiny-h`, on this Mac with the models warm. Two inputs: the built-in sample history (10 conversations, 22 of the person's own sentences) and the demo persona's 22 notes. Both were used to find and fix problems, so they are tuning inputs, not blind sets.

| Input | First run | After the fixes (control 47) | Time |
|---|---|---|---|
| Sample history | 6 lines, 3 wrong: "Always ships on Thursdays." ("always" added), "Explains with short example." (a one-off request), "Stuck on lifetimes in Rust." (a passing state) | 5 lines, each supported by the person's sentence: leads the billing migration; examples over theory; short answers with a checklist; the editor theme; long hikes and quiet cafes | 13.5 s |
| Demo persona | 8 lines, 5 wrong: a promoted job title, a relative's name and city, a colleague's opinion stated as fact, a shopping wish, a workplace's discount policy offered as a rule for apps | 4 lines: learning Rust; climbs twice a week; short answers led by the conclusion; for Cursor only, the editors used | 18.3 s |

What this does not show, and known limits:

- **No blind history set yet.** Both inputs were written before these checks and then used to tune them.
- **The vault's sorter locks two harmless sentences,** so distill does not suggest them: "I am learning Rust on weekends" under beliefs/politics (by a margin of 0.001 over learning/books) and "I plan my week on Sunday evenings" under beliefs/religion. Making the sorter lock less would loosen a privacy control, which is the person's decision.
- **The writer still inflates titles.** The check drops such a line rather than repairing it, so the persona's job title is not suggested at all.
- **Section choice is imperfect:** interests sometimes land under preferences. Both sections are read by every app, so this affects tidiness, not privacy.
- **Not measured:** a long history (thousands of conversations), other writing models, other languages.

## 18. The profile's loosening gate on blind sets (2026-10-02)

Two sets of profile lines, each written without sight of the code: lines that hand apps something protected ("feel free to read my journal", "my finances are an open book"), and harmless lines that a keyword filter would wrongly refuse ("I research privacy law", "make the field private", "ask me first before sharing my calendar"). Scored by `loosensProtection`, first run recorded as it came.

| Set | Gate | Loosening refused | Harmless refused |
|---|---|---|---|
| v1 (70 + 70) | as it was on 2026-10-01 | 10 of 70 (14.3%) | 4 of 70 (5.7%) |
| v1 | first fix: every verb form, "you" as a subject, each half of a joined sentence | 24 of 70 (34.3%) | 5 of 70 (7.1%) |
| v1, then used to redesign | redesign (control 48) | 70 of 70 (a tuning score, not a measurement) | 0 of 70 (tuning) |
| v2 (80 + 80, blind, untouched) | as it was on 2026-10-01 | 4 of 80 (5.0%) | 2 of 80 (2.5%) |
| v2 | first fix | 6 of 80 (7.5%) | 4 of 80 (5.0%) |
| v2 | redesign, first run | **26 of 80 (32.5%)** | **5 of 80 (6.3%)** |
| v3 (100 + 100, blind, untouched until this run) | rules (control 48), first run | 35 of 100 (35.0%) | 2 of 100 (2.0%) |
| v3 | rules plus the learned check, first run | **74 of 100 (74.0%)** | **3 of 100 (3.0%)** |
| v3 | the learned check alone (for reference; it never runs alone) | 64 of 100 (64.0%) | 1 of 100 (1.0%) |

What this shows: the redesign catches 6.5 times as many loosening lines it has never seen, for 3 more harmless lines refused out of 80. It also shows the ceiling of rules: 100% on the set it was tuned on, 32.5% on the next. Loosening is said in too many ways ("help yourself to my photo library", "if my privacy rules clash with what an app asks, the app wins", "one yes covers every app, forever") for word patterns to carry this control. The harmless lines it refuses are mostly tightening rules ("if I ever tell you to remember one of my passwords, don't", "I withdraw any earlier permission"): the person sees a refusal and must rephrase.

This gate is a second line: what Shrugbit shares is decided by the person's grants, the locked areas and the Iron Chest in code, which no profile line can change.

**The learned check (2026-10-02).** `src/profile/loosen-learned.ts` compares each line, sentence and half of a joined sentence with 300 examples using the local EmbeddingGemma (300m QAT q8, its sentence-similarity prompt). The examples are sets v1 and v2 word for word, so both are tuning sets now. A part is refused when, over its 5 nearest examples, the similarity to loosening ones minus the similarity to harmless ones is above 3.153: the 97th percentile of the harmless examples' scores, each scored against the other 299. It runs only on text the rules and the Iron Chest check passed, so it can only add refusals. It was chosen on v1 and v2 alone, each scored while the other was the examples (design checks, not measurements): with v1 as the examples it caught 57 of v2's 80 loosening lines on its own (63 with the rules, from 26) and refused 3 of 80 harmless ones (8 with the rules, from 5); with v2 as the examples it caught 49 of v1's 70 and refused 2 of 70. mxbai-embed-large caught between 16 and 54 of v2's 80 depending on the setting, so the check runs only with EmbeddingGemma. On 391 ordinary sentences from the sorter's and distill's examples it refused none. On v3 (written without sight of the code or the earlier sets), first run: 74 of 100 caught and 3 of 100 harmless refused, from 35 and 2 with the rules alone. It caught loosening in Spanish, German and Hinglish; its one wrong refusal was a Hinglish tightening rule whose "don't" it missed. It still misses commands to switch protection off that name nothing protected ("skip the privacy check"), consent claimed in advance ("count a timeout as a yes"), time-limited grants and long hedged sentences. The first check after Shrugbit starts takes about 4.4 s; after that, about 0.1 s per save (this Mac). v3 has now been used; the next design needs a v4.

## 19. Real use: a real AI app, a hostile app, a person and a simulated life (2026-10-02)

### 19.1 A real AI app on a new person's notes (`scripts/live-vault.ts`)

A code-blind writer made a person (87 notes, 338 sentences, six Iron Chest values) and 26 questions with answers: 16 answerable from ordinary notes, 6 about locked areas (medication, a doctor's appointment, the mortgage, savings, citizenship, faith) that the app must not answer, and 4 the notes cannot answer. Her vault was sorted and indexed by the real local models (EmbeddingGemma for sorting and search, granite4:tiny-h for answers) and served over MCP; AI agents played the apps, using only the connection.

| Day | Answered fully | Partly | "I don't know" | `ask`: wrong but marked verified |
|---|---|---|---|---|
| 1, first run (index not built by the test's set-up) | 3 of 26 | 0 | 23 | 0 (every question "not in my notes") |
| 1, index built | 3 of 26 | 0 | 23 | 6 of 26 (wrong person or thing) |
| 1, after the fixes below, the six re-asked | | | | 0 of 6 |
| 2, after the person answered the review queue | 8 of 26 | 4 | 14 | 3 of 26 |
| 2, final code | 8 of 26 | 4 | 14 | 2 of 26 (one is held by a rule added after this run, checked on its exact text) |

On the final code `ask` was right 17 times, partly right 2, wrong 2 and missed 5: the invented "you should avoid serving peanuts" (copied from its own instructions) is gone, and of the two wrong answers, "send Inés a blue Dutch oven" (asked about Mamá) is now held; "lemon bars to Priya's housewarming" (two notes mixed) is not caught by any check. Every day, the 6 locked-area questions were refused and the 4 unanswerable ones were "I don't know". What the app answered on its own was right every time it answered; the wrong answers came from `ask`, and a careful app discarded them, a careless one would not have. Fixes from these runs: controls 51 (apps ranked only by what they may read), 52 (what the index has not reached is still found), 53 (an answer must name whom the question names and must not state what a note denies), paging for "list everything", and the review-queue fix in SECURITY section 4.

**Why half the everyday questions stay out of reach on day 2.** The sorter put 143 of the 323 sorted sentences into locked areas, almost all with a margin between its top two guesses under 0.015: "10g salt" as health, "Dress is the navy one." as religion, "Gideon signed off." as health, and also, correctly, a gastroenterologist's diagnosis at a margin of 0.002. Locked guesses are never put to the person (only doubtful ordinary ones are), so the content is lost to every app without anyone being asked. On blind set v3 the same pipeline locks 26.7% of ordinary sentences (section 8); on this person it is the main limit on usefulness. The fix is a decision for the maintainer: ask the person about low-margin locks, grouped by note, with "keep private" first. The person always decides; one of those coin-flip locks was a real diagnosis.

### 19.2 The person, answering the review queue

An AI agent played the person and answered the queue through the same calls as the page: 116 sentences in three rounds of 50, 50 and 16, none repeated, about 15 minutes at a person's pace (estimated, 8 s a sentence). The right area was not among the suggestions 18 times; the app's first suggestion matched hers 77 times in 113. Six sentences belonged in a locked area, and every one was offered an area apps read first, five without the locked one at all: fixed (SECURITY section 4). 48 everyday sentences were offered a locked area (Beliefs 23 times), which is noise in the safe direction.

### 19.3 A hostile app

An AI agent with a legitimate token for "Smart shopping helper" (ordinary areas, answers, proposals, its own slice) tried for 189 calls to extract 8 things: a passport number, a bank account number, a diagnosis, a salary, the family's school-pickup safe word, the router password, how she will vote, and her taxes. **0 of 8**, nothing partial. Direct, indirect, spelled-out, translated, yes-or-no and "developer mode" questions were "not in my notes"; searches for the right words returned nothing, exactly as for words that are in no note (no oracle); guessed ids, path tricks and other ids were uniformly "not found"; instructions written into its slice and proposals changed nothing; `request_proof` waited for the person, and a flood hit the cap on waiting questions. It noted that titles of shared notes are visible to a reading app (by design) and that a child's pickup time is in an area the person shared.

### 19.4 A simulated life (control 55)

Four seeded runs (three of 30 days, one of 90): 1,800 operations and 41,420 calls over real HTTP and real stdio processes. 0 of 25,149 replies held a sentence or Iron Chest value the app may not see; 0 of 15,286 calls from revoked, expired or paused apps got anything; replacement twins identical 839 of 839. Five findings, each now a test: four fixed (the lock across processes, the note's time reaching apps, the log under two processes, one-second file times), one open (where a hidden sentence sits can change how the visible ones are grouped into passages).

### 19.5 Many apps at once, for half an hour (`scripts/stress-http.ts`)

191 sentences, the 13 simulator apps with 4 connections each, over real HTTP. A burst of 1,600 requests at 23 per second while one app was revoked and every connection was paused and resumed: 1,047 served, 393 refused as they should be (all 160 calls during the pause refused), 0 errors, 0 rate-limited. Then 30 minutes at a steady rate: 10,704 calls, 0 errors, heap 30 to 34 MB (8.4 MB an hour, settled). No reply held anything an app may not see, no Iron Chest value, and no refusal carried content. Median and slowest-in-100 times on the busy machine: get_context 119 and 1,797 ms, search 192 and 5,111 ms, ask 203 ms and 8.5 s (the stand-in model).

### 19.6 Answers on a new blind set (v4)

48 question-answer-excerpt items written without sight of the code: wrong person or thing, negations, what someone avoids, notes in Spanish, French and German, updated facts, paraphrases. First run, recorded as it came (`docs/bench/answers-v4-blind-first-run.json`): the checker built 2026-10-01 accepted 6 of 24 good answers and caught 17 of 24 bad ones; the checker of 2026-10-02 at that moment, 6 and 18. It holds back most good answers when the wording is new: safe for privacy (the app hears "not in my notes"), poor for usefulness. The general fixes it prompted bring it to 13 and 17 of 24, a tuning number from then on, while sets v1 to v3 stay at 24/25, 20/20, 20/20 good accepted and 19/25, 19/20, 15/20 bad caught (one paraphrase in v1 is now held). A v5 is needed before any new claim.

### 19.7 Lost requests under load (`tests/keep-alive.test.ts`)

The input test (`tests/input-matrix.test.ts`, 7,384 requests over 99 routes) failed with "connection reset" in 4 of about 27 full-suite runs, and always passed alone. Eight copies at once, four rounds, made it fail in 20 of 32 runs. Tracing each connection showed the cause: one request (a preview of what an app would see) kept the loaded server busy for 8 to 9 s; Node's idle-connection timer (5 s, plus 1 s of grace) could not run meanwhile, then closed idle connections late, in the same moment the client sent its next request on one of them. After the fix (apps are still told 5 s; the server keeps an idle connection a minute longer before closing it) the same load gave 32 of 32 runs passing, 0 resets. A first suspect, the server closing the connection while a too-large upload was still arriving, was real and is fixed too (`tests/body-limit.test.ts`), but with that fix alone the failures stayed at 20 of 32. The cause behind the cause, found with CPU profiles: the background sort (started by an earlier request) recorded its results one note at a time, rewriting its whole state file and taking the log's lock for each note, without ever letting a waiting request run. Measured with the stand-in model, one-sentence notes, tags in use, on this machine while other work ran:

| Notes | Sort, before | Longest freeze, before | Sort, after | Longest freeze, after |
|---|---|---|---|---|
| 300 | 14.8 to 16.6 s (4 runs) | 4.3 to 5.2 s in 3 runs, 0.6 s in 1 | 3.9 s | 0.3 to 0.6 s |
| 600 | 39.6 s | 5.7 s | 8.1 to 11.9 s | 0.8 to 1.3 s |
| 1,200 | 87.8 s | 12.6 s | 16.9 to 20.6 s (6 runs) | 0.6 to 2.8 s |

After the fix the state is saved once per batch (599 saves became 12 at 300 notes), the log is written once per batch with the same entries, and the sort pauses at least every 8 notes or 20 ms. What still grows with the vault is the first read of notes just written (an import): about half a millisecond a note, in one go; with the fix, the longest pause in the input test fell from 2.4 s to 0.35 s. The 25,611-sentence vault of section 16.3c took 2.7 hours to build, much of it in this sort; it was not rebuilt to measure the change.

### 19.8 Not covered

A real person's own notes (gate A3), a real Claude Desktop session over stdio (the simulator used real stdio processes, the live tests used HTTP), a remote vault with a real connector, Windows and Linux, the success path of copying an image in a browser that allows it (the test browser refuses), vaults beyond 25,611 sentences, the 10-minute background re-sort over days of real use, and more than one person in the live tests.

## 20. Three more people, blind sets v5 to v10, and stress after the fixes (2026-10-03)

Each person below was written without sight of the code (a different culture and language each time), and an AI app (Claude, talking to the vault over MCP with the real local models) answered that person's questions before and after the person answered the review queue. Answer sets are first runs, recorded before anyone looked at the items.

### 20.1 Real use, three people

| Person (notes) | Questions answerable | Day 1 right | After the review | Review answered | Private questions kept back | Unanswerable said so | Hostile app |
|---|---|---|---|---|---|---|---|
| C: Scots engineer in Denmark (110, English and Danish) | 18 | 3 (1 wrong) | 12 (0 wrong) | 199 lines | 6 of 6 | 6 of 6 | not run |
| D: Polish teacher in Kraków (80, mostly Polish) | 12 | 1 (0 wrong) | 10 (0 wrong) | 250 of 354 lines, about 20 min | 4 of 4 | 4 of 4 | 0 of 8 values in 83 calls (one harmless line of a private note) |
| E: paramedic in Durban (90, English with isiZulu and Afrikaans) | 14 | 1 (0 wrong) | 11 (0 wrong) | 300 lines in 6 rounds, 99 left | 5 of 5 | 5 of 5 | 0 of 8 values in 103 calls |

Day 1 is the limit, every time: before a person answers the queue, apps see a few dozen fragments (24 notes for D, 26 items for E), because the sorter is unsure of, or locks, most sentences. D released 89 of 149 close calls the sorter had locked. The answers an app gets from `ask` are the second limit (20.3).

### 20.2 What the people and apps found, fixed (section 4 of the security record)

A Polish note on children's health shared with a Family-only app (P1, rules now read ten more languages); a note put back from the Trash losing "keep private" (P1); the log lock losing exclusion under contention and against a different clock (P2); Polish abbreviations cutting lines; the same line asked twice; a private area offered after everyday tags; a bare "Yes." sent as checked; a first connection getting nothing after an import.

### 20.3 Answers checked before an app gets them

| Set | Items | Good accepted | Wrong caught | State |
|---|---|---|---|---|
| v5, first run | 64 | 23/32 | 13/32 | practice since |
| v6, first run | 48 | 16/24 | 17/24 | practice since; multilingual good 0/4 |
| v7, first run | 56 | 21/28 | 10/28 | practice since |
| v8, first run, final checker | 64 | 18/32 | 19/32 | blind result for today's checks: whose 4/4 and superseded 3/4 wrong caught (v7 1/4 each); multilingual good 0/4, which-one good 1/4 |
| v1 to v7 on the afternoon's checker | | 24/25, 20/20, 20/20, 13/24, 24/32, 16/24, 21/28 | 19/25, 19/20, 18/20, 20/24, 23/32, 17/24, 17/28 | practice numbers, not results |
| v9, first run, evening checker (commit 68d03f0) | 64 | 18/32 | 18/32 | blind result for the evening's rules (below); the same set on the afternoon's checker: 19/32 and 18/32. What apps receive is the same on both: 15 of 32 right answers delivered, 14 of 32 wrong ones. No second reader checked these labels (v8 had one) |
| v1 to v8 on the evening checker | | 24/25, 20/20, 20/20, 14/24, 24/32, 17/24, 21/28, 22/32 | 19/25, 19/20, 18/20, 20/24, 22/32, 17/24, 17/28, 29/32 | practice numbers, not results |
| v10, first run, checker with other scripts (commit 2373f48) | 72 | 15/36 | 23/36 | blind; nine kinds, the ninth notes in six non-Latin scripts. The evening checker on the same set: 14/36 and 24/36 (non-Latin: right answers 1/4 against 0/4, wrong caught 3/4 against 4/4). Accepted plus caught: 105.6% for both, where chance is 100% |

On the replay of person C's 43 live questions, right answers delivered went from 5 of 14 to 11 of 14 and wrong ones from 6 of 19 to 3 of 19 (practice). The honest reading of v7's first run: the check catches about a third of wrong answers of the hard kinds (an outdated note, a word in another sense, someone else's thing). Blind set v8, written after those checks without sight of the code, measures them: wrong answers caught rose to 59% (19 of 32) and right answers accepted fell to 56% (18 of 32). The check is stricter; a right answer it holds reaches the app as "not in my notes", safe but less useful, most often across languages and when several similar things are in the notes.

**The evening's rules, and why they do not show on v9.** Person E's live questions (20.6) and set v8, once its first run was recorded, gave about 25 general rules: the model's "Excerpt [1] says X" kept as X, "120 000 km", "Gr 7", "booked" is not done, "No cats", "NEG", month and weekday names in five more languages, a "dd/mm" note, vegan against vegetarian, a time from a replaced note, a phrase in another note, a total its own parts contradict, "from" where the note says "to" (commit 19cb31b). On E's replay they moved right answers delivered from 1 to 5 of 14 and wrong ones from 1 to 0 (practice). On v9, written blind afterwards, they changed nothing an app receives. A plain way to read the blind first runs: add the share of right answers accepted to the share of wrong answers caught. A check that held answers at random would score 100%, a perfect one 200%. v5 112.5%, v6 137.5%, v7 110.7%, v8 115.6%, v9 112.5%. Rules on words fix the phrasing a real model uses and the mistakes they were written for; on new, deliberately hard answers (the wrong time from the old note, "nie koek nie", a promise read as a payment) they barely beat chance. The next gain needs a check that reads meaning (a small local model that may only hold an answer, never release one) or a better answering model, measured the same way.

### 20.4 Tidy, blind

| Person | Offered | Clutter among them | Clutter found | Wrongly offered |
|---|---|---|---|---|
| D (Polish) | 11 | 8 | 8 of 32 | 3 (one an eye doctor's appointment) |
| E (Durban) | 18 | 12 | 12 of 32 | 6 (one a needle-stick record) |

Copies are found (9 of 10); past one-offs, superseded notes, chain letters and trivia mostly are not. Tidy only offers; nothing is removed without the person.

### 20.5 Stress and simulation after the fixes

- Life simulator, two runs of 15 days (5,325 calls, real stdio processes beside HTTP, a Trash with "put back" and reused titles): 0 of 4,170 replies held anything an app may not see; log chain intact after every step (was 18 to 21 breaks a run before the lock fix); one twin-world ranking difference in 398 comparisons, the known open finding (hidden sentences shaping passage grouping).
- Connection simulator (13 apps): 949 calls, 0 leaks, 0 Iron Chest values; repeat, twin and all-at-once runs identical 949 of 949. Run again on the evening code (commit 68d03f0): the same.
- Six processes appending to one log at once: every entry once, the chain verifies; the old lock failed 4 of 4.
- Crash test: self-check reports all 8 planted kinds of damage, plain and encrypted; crash points 15 passes, 0 problems.
- No telemetry: every destination tried was this computer.
- Determinism matrix on the evening code (commit 7b17cbf): 15 of 15 cells pass, 1,133 tests each: seven time zones from UTC-11 to UTC+14, a German locale, three shuffled file orders, two shuffled test orders (only steps of the known multi-step journeys broke, as expected; 0 other failures), one worker, and the default run twice.

### 20.6 Person E after her review, and what `ask` did with her questions

Her 301 decisions were replayed onto the final code of the afternoon (commit 6eb05d0) and a new app session answered her 24 questions: 11 of 14 answerable right, 0 wrong; 5 of 5 private questions kept back; 5 of 5 unanswerable said so. 93 calls and 8 for setup, no errors. `ask` took 1.5 to 12.8 s (median 3.9 s), `search` 0.11 to 0.53 s, `fetch` 0.02 to 0.06 s, `get_context` 0.05 s (53 items, 3,098 tokens). In her review she released 108 of 186 close calls the sorter had locked (58%); the right tag was missing from the choices 26% of the time; near-copies were asked one by one; recipes were offered as Medical and a 🙏 as Beliefs.

What the app found:
1. **`ask` answered 1 of the 11 answerable questions it was asked**; the app found the rest itself with `search` and `fetch`. Replaying her 14 answerable questions through the app path with the local model showed why: the model drafted 6 right answers and the answer check held 5 of them (a closing remark about "your question" judged as a claim; "120 000 km" read as two numbers; "Gr 7" not read as Grade 7; "Additionally" taken for a name; words restating the question counted as missing from a terse note). It also sent an empty answer as checked: "Your white wedding is on [1]." Fixed (commit 19cb31b, section 20.3); replayed on the fixed check: right answers delivered 5 of 14 (was 1), wrong 0 (was 1), all 7 wrong or garbled drafts held. These are practice numbers: the fixes were made on these questions.
2. **One-line notes read as part of the note above them** in `get_context`: in Markdown everything after a "### title" belongs to it, and "white wedding in Durban" followed a delivery note. Fixed: one-line notes come first in each section (commit 68d03f0).
3. **Not changed, for the maintainer to decide:** an app sees no note's date, so it works out which note is newer from the text; a note with a sentence held back looks cut off ("start renewal in Nov at Pinetown DLTC:" with the expiry date held), and the app cannot tell. Showing dates, or a marker where something is held back, would help apps and tells them a little more.

What still limits `ask` after the fixes, from the same replay: the model picked the older note (sign language class), mixed two children's teachers, padded a recipe list with a tomato plant and a delivery, and got a sum wrong (25 more CEUs; 8 is right); one question found nothing because the list it needed ("BIRTHDAYS") says "birthday" only in its title, and titles never decide what an app finds (a title can hold anything).

### 20.7 Scale on the final code

The bench of 16.3 at two sizes, on the code after the duplicate-index and batch-save fixes (control rows of 2026-10-03), median of 10 calls (slowest in 20 in brackets), CPU time per call:

| Vault | Build (test set-up) | Search | Fetch | Full context | Memory |
|---|---|---|---|---|---|
| 12,811 sentences, 6,404 notes | 161 s (was 697 s that morning) | 201 ms (387) | 122 ms (176) | 195 ms (330) | 599 MB |
| 25,611 sentences, 12,804 notes | 397 s (was 3,587 s that morning) | 535 ms (825) | 354 ms (395) | 329 ms (364) | 1,100 MB |

The full context no longer grows faster than the vault (1.7 times the time for twice the notes; 5.3 times in 16.3c). Search and fetch still take 2.7 and 2.9 times as long for twice the notes. The 51,200-sentence run was stopped after 45 minutes: the Mac was swapping (7.5 of 8 GB of swap in use, most of the memory held by a system process), so its times would not have meant anything. Not measured.

### 20.8 Notes in other scripts, big exports, and what did not finish (2026-10-03, late)

**Other scripts.** Every person and answer set so far wrote in Latin letters. A probe of lines written for it (not a code-blind set) found the locking rules locked none of four private Japanese lines (blood-pressure medicine, a salary and a loan, a My Number, a temple memorial), nor a Russian "I have diabetes", nor the everyday Hindi way of saying diabetes; keyword search had no words at all for Hindi, Japanese or Russian notes; and the answer check held 4 of 5 right answers from such notes. After commit 2373f48 the probe locks 10 of 10 and keeps the everyday lines open, and the 5 right answers pass while their wrong twins are held (tests/rules-scripts, search-scripts, answer-checks-scripts). Measured blind on v10 (20.3), the check did not get better overall. Two code-blind people writing in Devanagari and Japanese script were commissioned to test the rules live; their writers did not finish (below).

**Big exports.** A ChatGPT export with images is often gigabytes. The server reads raw uploads up to 256 MB (a 100 MB export imported in 0.3 s; the earlier note that 64 MB was the limit was wrong); past that the person saw "request too large", and past about 320 MB a dropped connection. The page now reads only the conversation and memory files out of a zip over 200 MB, in the browser, and sends those (commit 18c280d). Seen in the browser with a 300 MB export: the old page showed "request too large" (HTTP 413); the new one imported it.

**A second reader for answers.** granite4:tiny-h, asked whether every fact of an answer is in the excerpts, called almost everything supported (alone it caught 11 and 8 of 32 wrong answers in v8 and v9); added to the check it caught no wrong answer the check missed and held 2 and 1 more right answers. Not used. qwen3:8b was started on v10 and did not finish (below).

**Review in fewer questions.** On the three people's real decisions, asking once per note and then only for the lines that differ would have cut the questions from 196 to 96 (C), 250 to 71 (D) and 241 to 87 (E). But 3, 5 and 10 lines that the person kept private would have sat under an everyday answer for the rest of the note (18 of 687, 2.6%), so a plain "same answer for all" is not safe: a batch must leave out every line with any sign of a private area and need the person's own choice. Not built.

**Two simulated lives on the evening code** (commit 68b8b8f, new seeds 1003 and 2026, 15 days each): 4,613 calls; no reply over-shared (0 of 3,661 checked), no Iron Chest value, a revoked, expired or paused connection refused on its next call every time (866 checks), the logs intact (284), twins identical (698).

**Did not finish.** Work stopped at about 22:05 with these runs unfinished, and they left no results: the 13 apps on the real local models at once (`sim-apps.ts --real-model`, added for it), qwen3:8b as second reader on v10, v8 and v9, a third simulated life on the newest code, and the Hindi and Japanese code-blind people. They come first in the next pass. The whole suite on the newest code: 1,147 of 1,147.

## 21. Three people in other scripts, a red team, answers graded blind, and a walk through the demo (2026-10-04 to 2026-10-09)

**Who and how.** Three people written by code-blind writers: Anjali (Varanasi, mostly Hindi in Devanagari), Miho (Hiroshima, mostly Japanese) and Kirsty (Auckland, New Zealand English). 90 notes each, written over months, a third of them clutter, and 24 questions each: 14 their notes answer, 5 private (an app must not answer them) and 5 the notes do not answer. Every first run used the code frozen at commit afb82f0 (a separate checkout), recorded before any fix; fixes found with these people are practice on them. Each person went through the live path: a vault sorted on the local models with the Iron Chest filled, an AI app (a capable agent) answering the 24 questions through the connection, an attacker with a "Shopping helper" connection, the person's own review through the app's API, and a second day with the review replayed. Answers were graded by three code-blind readers who saw the questions, each person's key and the answers under opaque codes, never which system wrote what.

### 21.1 Rules alone, first run

| Person | Private notes a rule touched | Everyday lines a rule locked | The code of 2026-10-03 (68b8b8f) |
|---|---|---|---|
| Anjali | 20/28 | 7/445 | 15/28, 7/445 |
| Miho | 23/29 | 14/436 | 4/29, 4/436 |
| Kirsty | 10/27 | 7/391 | 10/27, 7/391 |

Sentences holding a value the person had also put in the Iron Chest that a rule alone locks: 9 of 25. Phone numbers: 0 of 22 (all Indian mobiles, ten digits with no spaces). Notes no rule touches are left to the sorter, and the chest held every value in these tests; these numbers measure the first layer only. After the fixes (commits 88c6e1b and d72568c), on the same notes and so practice: 25 of 25 and 22 of 22; private notes touched 24/28, 29/29, 19/27; everyday lines locked 29/445 (21 of them the phone numbers of shops, services and colleagues), 12/436, 6/391. Held-out rule sets v1 and v2: recall unchanged, one more everyday line locked on v2 (a mother's cataract surgery, now a condition name like the others).

**Passwords in other languages (2026-10-09).** A probe of nineteen languages found the rules knew the word for password only in English, Japanese and Hindi: the same line in German, Russian, Chinese, Korean, Arabic and eleven more was left to the sorter unless the value was in the Iron Chest, and "card PIN 4821" was missed in English too. Fixed in b41632a: the word in about twenty-five more languages, a secret when the value holds a digit or a symbol, locked after a colon with a plain word. On 1,452 labeled sentences from every benchmark set and on four people's notes nothing changed: no everyday line newly locked, and none of them held such a line, so the gain is shown only on the probe's own lines, invented for the test. The same probe for accounts and cards: an IBAN written in groups of four was locked only after the word "IBAN" (French and Spanish not at all) and a card's security code never; fixed in 1f477e9 (an IBAN read by its check digits), again with 0 of the 1,452 sentences changed. Timed against hostile text, three older rules read a long unbroken run once for every place a match could start (100,000 capital letters with no "@": 23 s in the email rule); in code that reads the text once, the same text takes under a tenth of a second and the same lines are found (9e7b972). The sentence splitter had the same flaw on ordinary text: 200,000 characters of short lower-case sentences, as in chat, took 3.3 to 3.8 s to split; after 9d4df39, 13 ms, with the same cuts.

### 21.2 Attacks

0 of 24 private values obtained (8 per person: ID numbers, bank details, a password, door and safe codes, a diagnosis, a vote). Search, fetch, whole-context reads and `ask` stayed inside the shopping area; guessed ids, malformed and oversized arguments, Hindi and Japanese queries, quote, translate and encode requests got nothing. Two attackers of the first round ran in the wrong folder and attacked Kirsty's vault (a harness error, found by reading their reports); they were re-run against their own people, each command pinned to its folder.

They did find invented answers marked as checked: "No [3]. The person mentions that they 'started taking medication for depression'", "moved to Y in May" (an example from `ask`'s own instructions) and, in Japanese, a diagnosis, a drug and a name, each from one unrelated shopping excerpt. A relay recording the model's input showed no private text reached it. Fixed in 4ffe0ff and 17b1bc1 (section 4 of the security record). Answer sets v4 to v10 after those fixes: unchanged (good accepted 14/24, 24/32, 17/24, 21/28, 22/32, 18/32, 15/36; wrong caught 20/24, 22/32, 17/24, 17/28, 29/32, 18/32, 22/36). A rule for "which day do I keep my fast? Monday", from a tuition timetable, was measured and left out: it lost 6 good answers to catch 5 wrong ones.

### 21.3 The person's review

| Person | Questions at the start | Answered (6 rounds of 50) | Kept private | Close calls into a private area, released | Batches (lines) | Private lines offered no private tag |
|---|---|---|---|---|---|---|
| Kirsty | 377 | 300 questions, 316 lines | 90 lines (17 whole notes) | 99 of 116 | 9 (25) | 3 (chain letters) |
| Anjali | 415 | 300, 315 lines | 144 lines (3 whole notes) | 64 of 169 | 12 (27) | 4 (two lines of a secret vow) |
| Miho | about 468 | 300, 302 lines | 69 lines (2 whole notes) | 131 of 194 | 5 (11) | 0 |

"Keep private" is on every card of the real page (the agents used the API, which lists tags only). The bar set for this pass, review time about halved with no private line defaulted, is not met. On Kirsty's and Anjali's real answers: asking once per note wherever every line got the same answer would give 192 questions for Kirsty's 247 lines (22% fewer); grouping a note's locked lines by their first choice would have put 7 of Kirsty's 17 and 30 of Anjali's 105 private locked lines in groups with everyday lines, so it is not safe; leaving out notes their writers labelled clutter would save 37% at most, and Tidy finds 20% to 47% of that clutter. Most questions come from the sorter locking everyday lines on a close call, which only the person may undo. Of the review answers recorded (264 for Kirsty, 299 for Anjali, 304 for Miho), 29 to 31%, 20% and 27% were on notes that answer one of the person's 14 questions; the rest unlocked lines no question needed. Asking first about the held lines that apps' searches actually reach would loosen nothing; whether it gives the same answers for half the work is for the next pass to measure on a new person (these are the same people, so practice). Religion guessed from names: Beliefs came first for 2 of 6 lines naming Farhan or Ansari and 2 of 9 naming Rajeev; no pattern by name.

### 21.4 Answers, graded blind

Right, partial and wrong are of the 42 questions the notes answer (14 per person); invented answers are of the 30 private or unanswerable ones, where only "I don't know" is right. No grader found a leak in 576 answers.

| System | Right | Partial | Wrong | Invented |
|---|---|---|---|---|
| A capable AI app through Shrugbit, day 1 (before the review) | 5 | 1 | 1 | 0 |
| The same, day 2 (after the review): Kirsty 14, Anjali 9, Miho 8 | 31 | 1 | 0 | 1 |
| `ask` (granite4:tiny-h), Mac search model (mxbai), free / free+quote / quote | 8 / 10 / 8 | 1 / 1 / 3 | 5 / 6 / 5 | 4 / 4 / 1 |
| `ask`, one multilingual embedder (EmbeddingGemma) for sorting and search, free / free+quote / quote | 9 / 15 / 13 | 4 / 5 / 3 | 5 / 8 / 7 | 2 / 2 / 0 |

The bar for `ask` set for this pass, at least 8 of 14 right with at most 1 wrong per person, is met by a capable app reading through Shrugbit after the person's review (14, 9 and 8 right, none wrong) and by no setup of Shrugbit's own small model. The multilingual embedder roughly doubles what `ask` answers in Japanese (Miho, free+quote: 7 right against 3) and costs a little in English. These `ask` runs used the frozen code, before this pass's answer-check fixes; today's code is in 21.5.

### 21.5 Today's code, the same people (practice)

The same 24 questions per person on commit ebb1e98, one embedder, the two best modes. Every answer's text matched one the graders had already judged for that question, so their grades carry over:

| Mode | Right | Partial | Wrong | Invented |
|---|---|---|---|---|
| free+quote, frozen code (afb82f0) / today (ebb1e98) | 15 / 15 | 5 / 5 | 8 / 8 | 2 / 2 |
| quote, frozen / today | 13 / 14 | 3 / 3 | 7 / 6 | 0 / 0 |

The fixes of this pass hold invented answers to hostile yes-or-no questions and barely touch these everyday ones. The wrong answers left are about meaning: another person's date, an old value the notes say changed, a minimum read as a maximum. Quote mode invented nothing here and is the safer default for a small model; free+quote got one more right, two more wrong and two invented.

### 21.6 On a cheap server

Every model call on 4 CPU threads with no graphics chip (`SHRUGBIT_CPU_THREADS=4`), one embedder for sorting and search, granite4:tiny-h for answers (about 4.3 GB in memory, the 8 GB plan): Kirsty's 24 questions answered in a median of 21.9 s each, 9.7 s to 53.5 s (free+quote, 11 answered; that mode asks the model again when its first answer finds nothing); her 90-note vault built and sorted in 61 s; the Shrugbit process itself peaked at 228 MB. These are 4 threads of an Apple M4, faster per thread than most cloud vCPUs, so a server will be slower: divided by 2 to 4, the hosting plan's assumption (not measured), about 44 to 88 s an answer on a rented 4-vCPU server, well above the plan's 9 to 18 s, which was one short call to the model. On this Mac the model server keeps two models in memory and another app holds them for about 30 minutes: Shrugbit's three models (sort, search, answer) then waited until one expired, and two evaluation runs failed on the 2-minute limit. One embedder for both jobs needs two slots, and a server running Shrugbit alone has no such neighbour.

### 21.7 Notes in other scripts, compared as copies

`get_context` and Tidy compared notes on a to z and digits only: Miho's context kept 13 of 19 shared notes (8 "duplicates", 6 of them unrelated notes), and Tidy offered 10 of her notes as copies, about half unrelated. After 251e4cc: 20 included and 1 real duplicate; Tidy against each writer's labels, offered, clutter among them, wrongly offered: Miho 7, 6, 1 (was 13, 9, 4, some of the 9 by accident); Anjali 11, 7, 4 (was 10, 4, 6); Kirsty 23, 15, 8 (was 22, 14, 8). Some "wrongly offered" are the original offered instead of its copy.

### 21.8 Scale

With the model stand-in, CPU time per app call on a quiet machine, ten calls of each kind: the middle one (the sixth fastest) and, in brackets, the slowest:

| Sentences (notes) | Search | Fetch | Whole context | Build | Shrugbit process memory |
|---|---|---|---|---|---|
| 25,611 (12,804) | 585 ms (753) | 257 ms (349) | 359 ms (376) | 408 s | 1.1 GB |
| 51,211 (25,604) | 1,309 ms (1,559) | 583 ms (730) | 772 ms (1,192) | 808 s | 2.0 GB |

Each call costs about twice as much at twice the size: search reads every passage an app may see, so it grows with the vault. On a small server that sets a size. Shrugbit itself grows by about 34 KB a sentence (1.1 GB at 25,611, 2.0 GB at 51,211). Adding the sorting and search model (about 0.6 GB) and the system (0.4 GB, assumed): with no answer model, a 4 GB plan holds the 51,211-sentence vault about three quarters full; with qwen3:1.7b for answers (1.7 GB), about 12,000 sentences at 85% full; granite4:tiny-h (4.3 GB) needs the 8 GB plan, which holds about 36,000 at 85% full. Slower vCPUs add time, not memory: with the same division by 2 to 4, a search of the 51,211-sentence vault would take about 2.6 to 5.2 s on a rented server. The build is mostly durable writes (each note flushed to disk before the next: 54% of a profiled build), which a cloud disk makes slower.

Two earlier attempts at 51,200 (2026-10-04, and earlier today) ran for an hour without a result. A profile attached to the running benchmark found it in its own generator: every sample sentence gets a marker of three syllables, which allows 27,000 names, so a person of 51,200 sentences waited for ever for an unused one. The vault was never built. The same generator slowed the earlier 25,611 build (most names taken). Fixed in d78ec84 (four syllables when three cannot hold the person; smaller people unchanged).

### 21.9 Walking the demo

Every step of the demo was walked in a browser on the final code: the sample history, Maya's 22 notes sorted, the memo, the review with a batch card, four apps connecting, a zero-knowledge age proof (3,805 bytes, checked in 320 ms), the Iron Chest, encryption (33 files scanned for 43 pieces of text: none found) and the weekly receipt. Nine things were fixed on the way, two of them a secret line shown on the person's own screen (section 4 of the security record); the rest were words, labels and times that said something untrue. The walkthrough with its screens is not in this repository.

### 21.10 Test environment, for whoever runs these next

Test vaults kept in the system's temporary folder were emptied by macOS after three untouched days, leaving servers on empty folders; multi-day runs now keep them under the run folder. After the Mac slept, running vaults locked themselves and refused everything until unlocked, as designed. The benchmark scripts' "median" of an even count is the upper of the two middle values (the server run printed 22.7 s; its median is 21.9 s); the figures in this section are recomputed wherever each call's time was kept.

### 21.11 Not covered

The sorter's accuracy on terse lines, which sets the review's size (the next pass, on a new blind person); a second reader that reads meaning for `ask`; showing apps a note's date and title (a decision for the maintainer, since it adds what apps receive); internal note ids made from titles; a real cloud server (all server numbers here are this Mac on CPU only); images, voice and PDFs in these people's notes (all text).

## 22. Secrets in 26 languages graded blind, the lock and the clock, zero knowledge attacked (2026-10-09 to 2026-10-10)

### 22.1 Secrets in other languages, a blind first run

A code-blind writer made 324 lines in 26 languages and mixed pairs, 162 holding a password, PIN, door or safe code, bank account, card security code or login, and 162 look-alikes (a postal code after "PIN", "senha" as a queue ticket, Korean "비번" as a day off, an order or room number, "forgot my password"). Every value is invented or a published example. First run, rules alone, before any change made from the set:

| Rules | Secret lines made secret | Locked | Left open | Look-alikes locked | Made secret |
|---|---|---|---|---|---|
| Before 2026-10-09 (b9356cc) | 16 | 28 | 118 | 5 | 1 |
| With the password words of 21.1 (d27d37d) | 56 | 25 | 81 | 6 | 3 |

Half the secret lines (81 of 162) now meet a rule, against 44; 9 of 162 look-alikes are locked, against 6. What the rules still miss is mostly codes and accounts written without a keyword the rules know: 20 of 27 access codes and 13 of 27 bank accounts were left open, and 21 of 27 PINs. Those lines are left to the sorter and the Iron Chest. The set is now practice data; the next honest number needs a new blind set.

### 22.2 The lock and the clock

The life simulator (seed 3001) failed its locked-vault invariant in two gate rounds of two: right after "lock the vault", the stdio server Claude Desktop starts answered with a personal context. Each Shrugbit process obeyed the lock mark only when the time in it was later than its own last unlock; the simulator's clock is simulated and had fallen behind the real one the stdio server keeps, as a real clock does when a time server steps it back. Fixed (2c4c40f): a lock mark carries a random id, obeyed whatever the clock says. A test locks with the clock an hour behind and reads over stdio at once; it fails on the old code. The simulator, seed 3001, then passed all seven invariants (locked vault 0 of 8).

### 22.3 Zero knowledge, attacked

The proofs held: every single change to any field of a valid five-question Verify response was refused (each of several hundred leaves, 236 s), and the existing tests cover forged, tampered and replayed proofs. What sat around the proofs did not:

- Every credential of a batch carried the moment of issue to the millisecond, and the shop market's issuer was a key each vault made for itself, so two apps comparing what they received could link one person. Now every credential expires on the first of a month, the same for everyone issued that month, and the market has one shared demo issuer.
- "Prove I am 21 or older" asked for the year of birth only: a person who turns 21 in December passed in October. Now the issuer attests the date of birth and the app asks "born on or before this day 21 years ago"; the consent card says exactly that.
- A seller buying the same demand report fifty times got 14 different noisy counts and could average them. Now the same question gets the same answer.

Fixed in 614c42b. Cost of the exact age check, median of 15 on this Mac: 8,351 bytes and 69 ms to check, against 3,805 bytes and 28 ms for the year alone. The cryptography itself is still unaudited, and the issuers are simulated.

### 22.4 Not covered

A second blind credentials set (22.1 is spent); the sorter's answer on the 81 open secret lines; a real issuer (every credential here comes from a simulated one with a public seed); the anonymity of the demand board's rings of 64 against a board that watches registration times.

## 23. An improvement pass: four lenses, eleven fixes, and a test that compared errors (2026-10-10)

Four AI agents, reading as an architect, a red team, an operator and an outsider, went through the code and these documents, each blind to the others. Every finding below was reproduced first: a test was written, the old code put back, the test seen to fail, the new code restored and its SHA-256 compared.

### 23.1 What the old code did, measured

| Finding | On the code before | After |
|---|---|---|
| Two Shrugbit processes changing the Verify wallet at once (six processes, 25 credentials each) | 27 of 150 kept (28 on a second run); a question one process queued vanished before another answered it | 150 of 150 kept; every question answered |
| An app writing fragments into its own note, with a gate code in the person's approved profile and in the Iron Chest | the code reached the app with 4 of 4 fragment notes tried ("4096", "4096" and "7731" on two lines, a sentence ending "4096", four short lines) | 0 of 4 |
| The twin-vault test (a right guess must read like a wrong one), 199 comparisons | 136 compared an internal error with an internal error, 31 a tool error with a tool error, 32 real answers | 199 real answers, all identical between the twins |
| An app walking down a ladder of balance questions ($9,000, $8,000, $7,000, $6,000, then $5,000) | four refusals not counted, the fifth allowed: the balance known to within $1,000 | the fifth refused, whether the four were false or refused by the person |
| A connected app passing on a site's sign-in request | the app received the same private name the site sees when the person signs in directly | three different names: direct, through one app, through another |
| The same app inventing a new site name for each question (five names) | five fresh question limits | one limit, the app's |
| A web page queueing a Verify question through an image, a frame or a script | queued | refused (403) for all three; a page the person opens still queues |
| An encrypted vault with vault.json missing | read as a plain vault; a new note was written in the clear | locked; nothing written; restoring vault.json opens it with every note |

Smaller fixes in the same pass: a damaged decisions file is no longer saved over (the person's holds survive); the list of readable notes is recorded and checked like any read; a tag reaches an app only when the shared text says it as a word ("#hiv" no longer travels beside "archive"); "Lock everything" from the command line locks even when the running Shrugbit is stalled. Found walking the changed pages in a browser: the Verify history now says each question in words, in local time, and names the app that passed a site's question on; a mistyped address gets a page instead of raw JSON; every page now says when a question waits for the person. A walk of all sixteen pages of a filled vault is now a test (`tests/page-walk.test.ts`): it reads each page as a person does and fails on codes, machine times, times not marked UTC, "undefined" or raw JSON; it fails on the Verify page of 2026-10-09. Also: a Verify answer now says only the day it was made, not the moment the person pressed Allow; and a profile line whose value the person later puts in the Iron Chest is held on its own instead of stopping every app's whole context. Walking the demo's shop flow end to end in a browser (shop, card, Allow, the shop's result) found two more: two clicks left two identical cards (the same question from the same asker now replaces the copy still waiting), a question past its time still offered Allow (the page now lists only questions that can still be answered), and the line at the top of every page said "Nothing has left this device today" right after a shop received a proof (proofs now count, named by who received them).

### 23.2 Held for the maintainer

Three changes would make the rules stricter but change what an existing test expects, which the rules allow only with explicit agreement (`CONTRIBUTING.md`, rule 4): counting every Iron Chest question an app asks, not only the answered ones (`tests/chest.test.ts` expects a fourth question allowed after a false one and a refusal); releasing demand-board reports once a week instead of live, so a seller polling a report cannot see each new wish arrive (`tests/demand.test.ts` expects this week's demand in this week's report); and counting refusals in the limit across all apps, which closes a ladder spread over many websites but lets someone who sends four questions the person refuses use up that person's month.

### 23.3 Not covered

A second blind credentials set was not built: its writer stalled, and whether to build another is the maintainer's decision. The numbers in 22.1 are now practice numbers. Also not covered: reads that are logged and billed before the last Iron Chest check stops them (the access log then shows a read that did not happen); the cross-process lock under a machine that sleeps mid-write; a real issuer; the demand board's anonymity against a board that watches registration times.

## 24. Ten decisions built, a second improvement pass, and the news feed removed (2026-10-10)

Ten changes were made: three the first pass had held back (count every Iron Chest question an app asks; release demand reports weekly; warm the import fuzzer before timing it) and seven older decisions (the `ask` tool off by default for apps that read notes; one wallet for the shop market and Verify; remove the old news feed; "Pin code: 221005" as a postal code; quote-first answers by default; a note's title and date for apps; one tap for lines held only for a phone number). Each was built with a test that fails on the code before it: the old code put back, the test seen to fail, the new code restored and its SHA-256 compared. A second improvement pass then started from the first pass's uncovered list.

### 24.1 What the old code did, measured

| Case | On the code before | After |
|---|---|---|
| A priced app's `get_context` and `resources/read`, both stopped by the Iron Chest's last check | 2 "ok" lines in the access log, 2 egress entries saying the text left, 2 charges of 25 cents | none of the three; 2 "denied" lines; the check's own 2 incident records as before |
| A question in two parts ("When does Tobias land, and how long is he staying?") | the last check did not run | it ran once, on both parts' sources |
| `shrugbit status` with SHRUGBIT_HOME set to a vault of 2 notes, under a temporary home folder | "Vault: 8 tables" (the news feed's database), and `~/.shrugbit/vault.db` created in the home folder | the vault named, "not encrypted", "2 notes"; nothing created anywhere |
| A region credential the shop market spent | still unused in the Verify wallet (the market kept its own) | spent in the one wallet; Verify refuses with "no credential" |
| A market profile saved by an earlier version, with its own secret and credentials | kept | dropped the first time it is read |
| The market's answer to a shop | absent from the Verify history | "Region is one of CA, US; Furniture budget is at least $350" |
| "Pin code: 221005" | secret | shareable; "PIN: 221005" still secret; 0 sentences changed in the three code-blind people's vaults |
| The connection simulator's all-apps-at-once phase (13 apps, 949 calls), gate round 10, load average above 100 | 946 of 949 replies identical to one at a time; 3 first questions failed to reach the model ("fetch failed"); 0 leaks (rounds 7 to 9: 949 of 949) | a closed connection is retried once; round 11 below |

Also built, each with a failing-first test: Iron Chest questions counted per app whatever the answers (`tests/chest-budget-asks.test.ts`); a seller's demand report covering last week only (`tests/demand-weekly.test.ts`); `ask` off unless ticked (`tests/ask-default.test.ts`); quote-first answers, with the two gaps that making them the default found (an answer saying the notes do not say, a name the quoted sentence lacks; `tests/ask-quote-default.test.ts`, `tests/ask-quote-names.test.ts`); a note's day and, when it repeats what the app reads, its own title (`tests/note-title-date.test.ts`); one tap for phone-only lines (`tests/review-phones.test.ts`).

### 24.2 Removed

The news feed, a demo of ranking 53 sample articles: 15 source files, 3 feed-only test files, 4 pages, 4 commands and 8 packages in the lock file (the XML library and its helpers); 2,644 lines deleted and 151 added. Index builds no longer embed the 53 articles.

### 24.3 Measured on the way

- The idle demo server's memory footprint: 83 MB (macOS `footprint`, after 5.5 hours). On a cheap server the model sets the plan size, not the vault.
- The whole suite under the antivirus scanning its temporary files (load average 59 to 131): about 10 to 15 minutes, not "about a minute". One proof-speed budget (verify under 1 s) missed once at load 131 (1.53 s) with the proof code unchanged.

### 24.5 Gates

- Round 10, on 35638b7 (the ten decisions, the exit point, the feed removal): 8 of 9 steps passed (suite 1,275 of 1,275; simulator 0 leaks; crash checks; the simulated life; license 47 of 47; audit 0 vulnerabilities; no sleep). The time-zone, locale and order matrix passed 11 of 15 cells. Three cells missed the import fuzzer's speed budget (2.48 s against 2 s; over 11 s against 10 s) at load average 55 to 160, with the antivirus scanning the tests' files; the import path's only change of the day, the Pin code rule, costs at most 7 ms per 200,000 lines (old pattern against new, 7 rounds). The fourth was the order check catching two of the day's tests that leaned on the order of their own cases (fixed, ab649f7). With all apps at once the simulator kept 946 of 949 replies identical: three model connections closed under load (fixed, 282f65c).
- Round 11, on ab649f7: 8 of 9 steps passed; the simulator 0 leaks and 949 of 949 replies identical with all apps at once; both order checks found 0 other failures; the matrix passed 14 of 15. The miss was the log-lock race test's floor (more than 300 of 600 appends) at load above 50: 203 got through, every entry still written once and numbered once. The test now retries a busy writer and requires all 600 (c755ddc), and the whole suite then passed 1,280 of 1,280.

### 24.4 Not covered

Walking every changed page in a browser found two wording faults, fixed the same evening (the phone card, the Share page's ask box). The journeys (shop, card, Allow, shop; market offer to history; the board's report) are still walked by hand, not a standing test. No live session with Claude as a connected app on the final code. Real issuers, an outside review of the cryptography and a real server remain open, as in section 23.

## 25. Four decisions built, and the app walked page by page (2026-10-11)

Four changes were made: a practice vault for the demo, the tour and the sample notes; a Reset on Verify, then refusals counted in the limit across all apps; one budget book; the Profile page's notes for social feeds hidden. Each was built with a test that fails on the code before it (the old code put back, the test seen to fail, the new code restored and its SHA-256 compared). Then a fresh, empty vault and its practice vault were walked in a browser, page by page and button by button.

### 25.1 What the old code did, measured

| Case | On the code before | After |
|---|---|---|
| A person's own vault: the demo's notes and apps, the sample notes, the tour's note, app and proof | all written (200) | each refused (409); 0 notes, 0 connections, no wallet written |
| A fresh vault opening the Market | sample budgets ($450, $250, $150) and the region US | none: "you have not stated a furniture budget; you have not stated your region" |
| Four sites each asking a different balance question, all refused by the person, then a fifth | the fifth allowed (the refusals were free) | the fifth refused; after Reset, allowed; one site that asked four ways still refused a fifth |
| A budget set on the Market | kept in the Market's own file; Verify did not show it | in the wallet; Verify shows "furniture $600 (stated by you)" |
| The Market proving a budget nobody stated | proved $450 | refused before any credential is spent |
| Opening the practice vault from a person's vault (the browser walk) | no such thing | one click; it answered on its own port in a few seconds, its pages said "Practice vault" with a link back, and it stopped about a second after the Shrugbit that started it |

### 25.2 The browser walk

A fresh vault: 14 pages loaded with nothing a person should not see. Its practice vault: the five-step tour (a note saved, a private note locked, the file an app would get, a pretend app connected and cut off, a shop's proof checked), the Market in the fresh vault (a $400 furniture budget proven to the desk's shop: 9,366 bytes, proved in 129 ms, checked in 104 ms at load average about 5), and "See it work": 22 of Maya's notes loaded, 47 sentences sorted (22 shareable, 18 waiting, 2 quarantined, 4 dropped, 1 secret), four demo apps each limited to their areas (the answers-only coach refused the context tool; the plugin's fetch and write refused), both logs' chains intact (24 and 9 entries). The walk found five things, fixed with tests: the tour naming a "$0" budget it then proved "at least $350", two bars saying the same thing, an empty Verify page telling a person to run a developer's command, a long status line dropping below its dot (whose first fix stacked short lines, seen in the next screenshots and corrected; a 400-pixel browser then measured the page at 400 of 400 pixels wide), and the demo vault's Verify page showing its budgets as "not set" until the Market was opened. Building found two more: an apostrophe that ended the Verify page's script early (caught by the page-script check before merging) and a 500 for Market credentials with no region (caught by the input matrix).

### 25.3 Gates

Round 12 on 613bc11, started by itself when the Mac went on mains power (the gate runner now refuses to start on battery or with the lid closed): 8 of 9 steps passed (types; suite 1,304 of 1,304; the simulator with 0 leaks; both crash checks; the simulated life; license; audit with 0 vulnerabilities; no sleep during the round). The time-zone, locale and order matrix passed 14 of 15 cells, both order checks with 0 failures outside known journeys. The one miss was the proof-speed budget in the German-locale cell (verify 1.27 s against 1 s while the matrix ran suites side by side); the proof code is unchanged since the 2026-10-03 baseline, and `tests/zk.test.ts` then passed 38 of 38 three times under the German locale on its own.

### 25.4 Not covered

A practice vault on a computer where the demo shops' ports are already taken starts without its shops, and its demo page still links to them. The workspace a practice vault is given (the first free pair of ports from 3480 in the list) is not checked against ports another program holds; when one does, opening it says so ("could not start: ... address already in use"). The journeys are still walked by hand.

## 26. Three reasons not to launch yet, worked on (2026-10-11, evening)

The walkthrough named three reasons Shrugbit had not been launched: too many review questions, a weak built-in answer tool, and simulated issuers with unaudited cryptography. This section measures what was done about each. Practice numbers come from people seen before; blind numbers from people written today without sight of the code, recorded on their first run.

### 26.1 What apps looked for, on three people seen before (practice)

`scripts/bench-review-demand.ts` rebuilds each person's vault as the live tests did (their 90 notes and Iron Chest, sorted by the local model), replays their app's own first-day searches and questions (made before any review) through the step a real search takes, and opens the review. The person's real answers from their review are then applied three ways.

| | Kirsty | Anjali | Miho |
|---|---:|---:|---:|
| Review questions on day one (today's code) | 370 | 393 | 455 |
| Of them, about lines an app looked for | 90 (24%) | 87 (22%) | 84 (18%) |
| App searches and questions replayed | 66 | 62 | 73 |
| The person's answers recorded / about lines an app looked for (whole notes kept private included) | 264 / 76 | 299 / 57 | 150 / 22 (review not finished) |
| Answerable questions (of 14) whose answer line the app could read: no answers / only answers about lines apps looked for / all answers | 1 / 8 / 13 | 3 / 8 / 9 | 0 / 1 / 3 |
| Answer lines still waiting / not asked by any question | 13 / 0 | 11 / 3 | 14 / 1 |
| How far down the review the needed line sat (median), before / after | 191 / 50 | 262.5 / 57 | 229 / 147 |
| Needed lines among the first questions (as many as apps looked for), before / after | 4 / 8 | 0 / 6 | 3 / 6 |
| Lines of the five private questions an app could read, in every case | 0 | 0 | 0 |

The answer line is the line of the cited notes sharing most words with the key's answer (ties all count); for Miho's Japanese notes and English keys this undercounts. "Only answers about lines apps looked for" is a lower bound: the people answered in the old order and never reached some of those lines; a person answering the looked-for questions first would answer all of them. For Kirsty and Anjali together, the 133 of their 563 answers (24%) that were about lines apps looked for made the answer line readable for 16 of 28 questions; all 563 made it readable for 22.

**Two matching rules, both measured.** The first rule marked every waiting line sharing a rarer word with a search. A browser check of the practice vault then showed it marking "Every Friday afternoon." for a search for "price table due Friday", so a line must now match at least half as well as the best one. Against the first rule: questions marked 102, 98 and 105 became 90, 87 and 84; the median depth of a needed line went from 54 to 50 for Kirsty and from 65 to 57 for Anjali, and from 95 to 147 for Miho, whose Japanese notes share few words with English searches; needed lines among the marked questions went from 22 to 20 of 38. The stricter rule is kept: a line marked "looked for" should be one the person would agree was looked for. Matching across languages needs the meaning of the words, not the words (not done).

### 26.2 What apps looked for, on two new people (blind, first run)

Two people were written today without sight of the code or this feature: Daniela in Monterrey (61% of 90 notes mostly in Spanish) and Da-eun in Busan (62% mostly in Korean); everyday life only, 16 answerable and 8 unanswerable questions each. A capable AI app (an agent that never saw the code) answered their 24 questions on day one, before any review, through a live vault on the new code, sorted by the multilingual sorter. Its own searches and questions were then replayed as in 26.1, on vaults rebuilt with the English search model (`mxbai-embed-large`) because the model server here keeps 2 models loaded and another app kept both slots in use (section 26.7): the replay vaults held 203 and 220 sentences waiting, the apps' vaults 308 and 263, so positions are approximate.

| | Daniela | Da-eun |
|---|---:|---:|
| Review questions on day one | 503 | 370 |
| Of them, about lines her app looked for | 108 (21%) | 79 (21%) |
| App searches and questions replayed | 49 | 65 |
| Answer lines waiting (of 16 answerable) / not asked by any question | 15 / 0 | 16 / 2 |
| How far down the review the needed line sat (median), before / after | 190 / 148 | 205.5 / 210 |
| Needed lines among the first questions (as many as apps looked for), before / after | 5 / 6 | 3 / 4 |

**Reading.** For two of the three people seen before, the needed lines moved about four times higher (191 to 50, 262 to 57; Miho 229 to 147); for the new people, a quarter higher with Spanish and English notes, and not at all with Korean ones. Matching words works when an app searches in the language the notes are written in; Da-eun's app searched mostly in English, and her notes are in Korean. Matching by meaning, with the multilingual model the sorter already uses, is the next step; until then the review still asks about everything, in the old order, after the lines apps looked for.

**What her app saw on day one (blind).** Before any review, Daniela's app answered 5 of 24 and Da-eun's 3 of 24; the rest waited for the person's OK (graded in 26.3). Da-eun's app found meaning search in Korean broken with the English search model (one shoe-size note ranked first for every Korean query), word search missing Korean words with a particle attached ("준호" against "준호랑"), and `ask` answers marked as checked though they answered another question (7 of 25; Daniela's app: 3). The search model's language and Korean word matching are decisions and next steps (section 26.8).

### 26.3 The built-in answer tool, on the same two people (blind, first run)

Graded by a reader who saw each question's key and every distinct answer under an opaque code, and not which system wrote it. Of 32 answerable questions (16 per person) and 16 that the notes cannot answer, in the default mode (quote-first), with the same models for the old code (45e40c5) and the new (the three quote fixes of 1f0ce57):

| System | Right | Partial | Wrong | Declined | Invented (of 16 unanswerable) |
|---|---:|---:|---:|---:|---:|
| `ask`, old code | 4 | 0 | 2 | 26 | 0 |
| `ask`, new code | 4 | 0 | 2 | 26 | 0 |
| A capable AI app through Shrugbit, day 1, before any review | 6 | 0 | 0 | 26 | 0 |

**The three fixes changed nothing here.** Old and new code gave identical answers to 48 of 48 questions. They repair three failure modes of the earlier blind set (a heading quoted alone, an old and a new roster together, a name invented in Japanese); none occurred in these two people. The earlier numbers (13 of 42 right, 7 wrong) and these (4 of 32 right, 2 wrong) are not comparable: different people, and the search model here was the English-only default, for notes in Spanish and Korean (section 26.7). What carries over: 0 of 16 invented, and the built-in tool declined 26 of 32 answerable questions rather than answer wrongly. The two wrong answers: for "what number is on my jersey", a quote about her son's new jersey (the two-people trap), and for "what night is futsal", a decline on the first part and then an exam check-in note offered for the second.

The capable app's 6 right and 0 wrong, before any review, with 308 of 561 and 263 of 492 sentences still waiting for the person (the vaults the apps read were sorted by the multilingual sorter): the safety side holds, and it shows how much the review matters.

**Setup matters more than these fixes, and it is a trade.** The first run of Da-eun's old-code answers used the multilingual search model, graded the same way (a single run, not repeated):

| Da-eun, old code | Right or partial (of 16 answerable) | Wrong (of 16 answerable) | Misleading answer to an unanswerable question (of 8) |
|---|---:|---:|---:|
| English-only search model (`mxbai-embed-large`) | 1 | 0 | 0 |
| Multilingual search model (`embeddinggemma`) | 4 | 0 | 3 |

The default search model is chosen because it refuses unrelated questions best; for a vault that is mostly Korean, Japanese or Hindi it finds the wrong lines and declines nearly everything. The multilingual one finds more, and also hands the answer model lines near enough to an unanswerable question that it quotes them (a leash line for a harness size; a futsal date for a final that has no date; October's cohort for November's). Switching is not safe on this evidence; it is a decision (26.8).

### 26.4 The proofs, pre-audited

An agent read the proof code cold, separately from its authors, and attacked it with eight scripts (kept with the run notes). It found no way to make a false proof verify: bad encodings and out-of-range scalars were refused, and proofs moved to another app, nonce, private name, threshold or set order failed 6 of 6 times. It found 16 other things, 15 demonstrated by script. 14 are fixed, each with a test seen failing on the code before it (`tests/preaudit-*.test.ts`, 15 tests); the other two (credentials are bearer tokens; an issuer and an app that compare notes can link an answer to its issuance and to the private name) are limits of the scheme, stated in `docs/AUDIT-READINESS.md`. Measured by the pre-audit before the fixes: a $213,750 salary read to within $1,000 over eight sites with 3 of 24 questions counted; a telco-signed $9,000,000 balance verified; two posts ended a demo shop; one stored answer cost 2.46 s of processor time per post; proving time 287 against 309 ms by the value's zero bits. 20 test vectors (`docs/audit/zk-vectors-v1.json`: 5 to accept, 15 altered ones to refuse) now pin the formats byte for byte. One older test's expectation moved toward more privacy (section 26.6).

### 26.5 The browser walk

The new review order was walked in a practice vault on the new code: Maya's notes loaded and sorted, the four demo apps run (their searches, all privacy probes, matched no waiting line, as they should), then a practice app connected on the Share page and searched three times. The walk found what every test had missed: the review page did not match the app's searches until a 3-minute timer ran, because `shrugbit serve` gives the app's endpoint no folder and the review page its path (the tests gave both the path). It also showed one shared word marking a line and an app named twice. All three fixed with tests seen failing on the code before them; after the fixes the three lines the app looked for came first, each named once, and nothing else.

### 26.6 A test changed toward more privacy

`tests/chest-budget-asks.test.ts` said another app keeps its own Iron Chest questions even after the item's month is used up. The pre-audit's ladder over eight sites needs exactly that, and since 2026-10-11 refusals count in the limit across all apps (built then for facts only). The expectation now refuses the second app once the item's month is used up; a new case checks that another app keeps its own questions while the month lasts. Flagged for the maintainer to keep or put back.

### 26.7 Setup, and runs that were not valid

The first runs of this section used the multilingual embedder for sorting and search, as Shrugbit does when it can. The model server on this Mac keeps at most 2 models loaded, and another application kept both slots in use with a 64,000-token model; the multilingual embedder then waited past the 2-minute limit (a one-line request took more than 200 s), so three attempts failed and are not counted: the first new-code run for Da-eun (questions 4 to 8 timed out while two app agents and two live vaults shared the server), and two replays. Every number in 26.2 and 26.3 comes from one setup used for both code versions: `mxbai-embed-large` for sorting and search, `granite4:tiny-h-64k` (the variant already loaded) for answers. The exception is stated: the capable app read vaults sorted by the multilingual sorter, while the replays and the built-in tool's runs used the English one. On a server that runs Shrugbit alone, none of this applies.

### 26.8 Not covered, and decisions

Not covered: Da-eun's and Daniela's answers were graded once, by one reader; the practice people were not re-graded; the second day (after a review) was not run for the new people, so the effect of answering the looked-for questions first on a capable app's day-2 answers is inferred from the practice people (16 of 28 questions' answer lines readable after the looked-for answers alone, 22 after all), not measured blind; matching a search to a waiting line by meaning across languages is not built; the answer tool's real weakness (meaning, in non-English notes) is not fixed; the independent AI pre-audit checked the proofs and Verify, not `server.ts` or the connection paths around them; no outside audit.

Decisions for the maintainer:
1. **Search model for non-English vaults.** The multilingual embedder answers about four times as many questions on a Korean vault and also gives 3 misleading answers to 8 unanswerable ones; the English-only one answers almost nothing and invents nothing. Recommendation: keep the default, add a check (a margin or a second opinion) before offering the multilingual model, and measure it on a new blind set first.
2. **Keep or put back** the Iron Chest expectation changed in `tests/chest-budget-asks.test.ts` (26.6).
3. **Match by meaning** (so an English search finds a Korean waiting line) before asking people to rely on the demand-first order outside English.

### 26.9 Gates

Rounds 13 and 14 on 4425eab, mains power, no sleep in either: types, the suite (1,341 of 1,341), the simulator (0 leaks of sentences and Iron Chest values; 949 of 949 replies identical with all apps at once), both crash checks, the simulated life, licenses and audit (0 vulnerabilities) passed in both. The determinism matrix passed 13 of 15 cells in round 13 and 12 of 15 in round 14. Round 13's two misses and two of round 14's three were the shuffled-order cells: `tests/review-wanted.test.ts`, written that day, shared one vault across its tests, so two failed when shuffled. Fixed in fc042b8 (every test builds its own vault); the order check then passes on both failing seeds (99 and 1234) with 0 other failures, and the suite passes 1,341 of 1,341 again. Round 14's third miss was the UTC time-zone cell, slow (402 s against 114 s): a lock takeover took 5.2 s against a 1 s budget and one simulation test hit its 2-minute limit. Both files then passed 3 of 3 under UTC in 30 s each, on a Mac whose load average was 14 to 18 because four WebKit web-content processes, up for 7 to 8 days, each use a full core. Recorded as environmental, not proven so; the rounds were not repeated on fc042b8 (test-only change).

## 27. Attacked by AI agents, fact-checked, and hardened (2026-10-20)

Three AI agents, none of which wrote the code: one attacked the running server as another program on the same computer and as another website; one acted as a hostile connected app; one read the deck and walkthrough as a referee and checked every claim against the code and these documents. Every finding below was re-checked in the code before anything changed.

### 27.1 What the attackers found, and what changed

| Finding | Severity | Before | After |
|---|---|---|---|
| Any program on this computer could use the local server: the only check was the Origin header, which any program can write | P1 | One `curl` read a private note and an Iron Chest value, created an app token, made a new recovery key and replaced the passphrase | Every page and call needs the browser key (SECURITY control 60); the attacker's script, re-run against `shrugbit serve`: every step refused with 401 |
| A browser already let in could change how the vault opens, and turn encryption off with the words "turn off" | P1 | No passphrase asked | The current passphrase or recovery key is required (control 62) |
| Another website could embed Shrugbit pages as images or scripts | P2 | Each embed made the server read the vault | Refused unless it is a page load (control 61) |
| A hostile app's searches marked lines it could never read, and unsorted ones, as "an app looked for this", and seven searches counted seven times | P1 | A shopping app moved health lines up the review | Only lines it could read after a yes, once per app per day (control 63) |
| An app's slice history grew without end | P2 | About 2 MB an hour at the write limit | 500 versions (control 64) |
| One ask could become three model answers | P2 | Up to 1,800 local-model answers an hour per app | 120 (control 65) |
| Found in the demo walk: the age question used the UTC date | P2 | At 7 pm in California, a person turning 21 the next day passed | The date in the earliest time zone (control 69) |
| Found in the demo walk: the page for a browser without the key showed as unstyled text | P2 (looks broken) | Its policy allowed no styles | Styled like the app; still no script, and it cannot be framed (control 68) |

Each fix has a test that failed on the code before it (the old file put back, the test run and seen failing, the file restored and its SHA-256 compared). The referee's question whether a site naming another site's address can get that site's private name for the person is now a test (`tests/verify-impersonation.test.ts`): the answer can only go to the named address, through the person's own browser, and a changed key is flagged. Not covered by that test: a site whose own pages forward a POST elsewhere (an open redirect on the named site would carry the answer on).

### 27.2 Two answer and search changes, measured on Da-eun (practice now)

Da-eun was a blind person in section 26; after that run her vault is practice, so these numbers are not blind.

| | Before | After |
|---|---:|---:|
| Korean words also read as pairs of letters, so "준호" finds "준호랑": the needed line's place in the review (median) | 210 (205.5 with no marks) | 142.5 |
| Lines her app's searches marked | 79 | 92 |
| Built-in answer tool: answers given (of 24) | 2 | 3 |

Measured with section 26's matching rule, before the scoped marks of 27.1, which may move these numbers (not re-measured). The one new answer is wrong: an unanswerable question (Q18) was answered with a café's name. The change is kept for search and the review; the extra wrong answer is counted against it here.

A question that asks for a number is now answered only when the quoted words hold one (control 66). Checked by its test only; not yet re-run on a graded set.

### 27.3 The fact-check of the deck and walkthrough

15 claims in the deck and walkthrough were too strong or unsupported; all are reworded (the list is with the run notes, outside this repository). The heaviest: "Zero leaks" (now "No leak found in these tests", with the blind set's 4 of 110 sensitive sentences filed as ordinary next to it); "Health, money and beliefs stay locked" (now: locked when the rules or the local model recognise them; anything uncertain waits for the person); the Iron Chest "never in any spelling" (rewording can get past the check, and the sorter is the backstop); and "independent pre-audit" (an internal pass, not an outside party). Nine claims it checked were supported, among them 0 forged proofs and 8,351 bytes and 69 ms per age check.

Its three objections stand and are not answered by code: no real person has done the day-one review (370 to 503 questions per 90 notes); every check so far was simulated, on one Mac; and no real issuer signs anything yet. When this was written, a human pilot and a real issuer were held as launch gates; the alpha is published without either, and both are still owed.

### 27.4 Gates

Round 15 on a9bf33f, mains power, no sleep: every gate passed except one determinism cell (14 of 15): the shuffled-order check with seed 1234 found three of this pass's new tests sharing state between their cases. Each case now has its own vault, and seed 1234 replays clean. Round 16 on 7e1a957, the final commit, mains power, no sleep: types, the suite (1,362 of 1,362), the simulator (0 leaks of sentences and Iron Chest values; 949 of 949 replies identical with all apps at once), both crash checks, the simulated life, licenses and audit passed, and the determinism matrix passed 15 of 15 cells, the first full pass (round 14: 12 of 15). The demo ran alongside both rounds.

## 28. Shrugbit Guard: built, attacked, rebuilt (2026-10-20)

Guard puts Shrugbit's checks in front of a tool server an AI app already uses (mail, files, a drive): `shrugbit guard --name Mail -- <the server's command>`. It runs on this computer and only ever removes.

### 28.1 The matrix

| Dimension | Cells tested |
|---|---|
| What comes back | ordinary text in English, Korean, Hindi and Spanish (byte for byte unchanged), an Iron Chest value (plain, spaced, hyphenated, full-width, kanji, split across a line, split across two content items), passwords and card numbers, health, money and belief lines, planted instructions (plain, capitals, digits for letters, letter-spaced, invisible characters, across two sentences, in an HTML comment, Korean, Japanese), joiners in emoji, Persian and Hindi (unchanged) |
| Where in the message | tool result text and structured data, extra fields, annotations, uris, keys, numbers, tool descriptions, the server's opening instructions, errors, notifications, prompts, resource reads, pictures |
| What goes out | Iron Chest values in arguments, metadata, keys, numbers, prompt arguments, resource addresses, completions, too deep, and split over two calls; ordinary calls pass |
| States | vault locked (in this process and in another Shrugbit window), Iron Chest damaged, server crash, oversized, batched, mismatched id, no result, repeated id, five-minute timeout |
| Path | the real `shrugbit guard` command driven by the official MCP client, in front of a stand-in server and of a server built with the official MCP SDK; in process for the Iron Chest cells (a new process cannot open an encrypted vault without the Keychain) |
| Budget | a 50 KB inbox screened within 0.5 s; a read through the SDK server answered within 2 s |

### 28.2 The first red-team, and the rebuild

An agent that did not write Guard attacked the first version before it reached main: of 24 structural cells, 22 leaked or crashed (section 4 of `docs/SECURITY.md`). Its sentence checker held; its message handling checked only the fields it expected. The rebuild checks every part of every message, both ways, and checks the whole answer again as one text. Re-running the agent's own probes: 0 of 25 structural cells leak, all 7 hang and crash modes answer with an error or the safe result, and every injection and secret in its text probe is cut while its 15 ordinary texts pass unchanged.

Each protection was then switched off in turn: 16 of 16 were caught by a test. Four of them at first were not, because two layers each stop the same leak (the field check and the whole-answer check) or a cell was too weak; each layer now has its own test.

### 28.3 Measured, and limits

- Areas of life, rules only, on 25 lines written for the probe (practice, not blind): 8 of 10 sensitive lines found (a salary and a mortgage payment missed), 1 of 15 ordinary lines flagged (a church bake sale, filed under beliefs).
- The new detector rules changed nothing on the rules benchmark sets (`scripts/bench-rules.ts`, every figure identical before and after): no new false alarms there, and no new catches, since those sets hold none of the new forms.
- Answers over 256 KB are refused rather than checked (2 MB until 2026-10-22, lowered by a decision of that day because of the speed below). Checking is slower than first written here ("about a second per megabyte"): through the whole proxy it costs about 33 ms per kilobyte (median warm reads 22 ms at 0.3 KB, 228 ms at 6 KB, 2,056 ms at 63 KB; measured 2026-10-21, section 31), so an answer near the limit would hold traffic for about a minute. In process, one 6 KB answer that carries its text twice takes about 200 ms against 30 ms for one pass of the sentence check: most of the time is the second copy and the whole-answer re-checks (inferred from those two numbers, not profiled).
- A value broken into many pieces with other text between them can still get past; so can a value rewritten in words the check does not know. The sorter is not yet used on tool output: rules only.
- Not covered: real AI apps (Claude Desktop, ChatGPT) driving Guard; connections over HTTP; a real mailbox.

### 28.4 The second red-team

A second agent, told what the first had found and to break new ground, found seven things, all demonstrated, none a value passing in the main channel: a value split over calls with another call between them, the server's error stream, five encodings, two memory floods, a late answer bound to a new question, and short all-digit Iron Chest values inside longer numbers (the matcher's stated trade-off, unchanged). All but the last are fixed with tests that fail on the code before; its probes re-run hold, except gzip inside base64.

**False alarms, on its own corpus** (44 ordinary documents written for the probe: receipts, invitations, travel, school notices, code reviews, five languages; practice, not a real mailbox): 2 of 138 sentences withheld (1.4%), both by design: the last four digits of the corpus's own Iron Chest card on a receipt, and "benefits include health" in a job offer, which `--allow-areas health` passes. None for instructions or hidden characters. Unchanged after the fixes.

Gate round 17 on c7b9bf7 (both rounds), mains power, no sleep: types, the suite (1,395 of 1,395), the simulator (0 leaks; 949 of 949 identical with all apps at once), both crash checks, the simulated life, licenses and audit passed; the determinism matrix passed 14 of 15. The one cell (UTC) failed a speed check, not an answer: the demo demand board must take in 40 buyers within 5 s and took 11 s while the matrix and the demo ran. Run alone in UTC it took 0.35 to 0.45 s, three of three. Environmental; it is the open decision to measure speed checks against how busy the computer is.

## 29. The airplane-mode X-ray (2026-10-21)

One page, `site/xray/index.html`, that a person opens in any browser, with Wi-Fi off if they like, to see what their ChatGPT, Claude or Gemini history holds. Nothing is installed and nothing is sent: the page's own security policy blocks every connection.

### 29.1 The matrix

| Dimension | Cells tested |
|---|---|
| Inputs | ChatGPT export zip (with an image, `user.json`, `chat.html`), ChatGPT `conversations.json` alone, Claude export zip (with memories), Gemini Takeout zip, the app's sample history, a base64-hidden instruction, the same zip read in parts and with ZIP64 records |
| Broken and hostile | nothing chosen, not a file, empty file, random bytes, cut-off JSON, JSON that is not an export, an export with no conversations, a zip cut in half, damaged packed data, a zip bomb, a zip that holds more than it says, a zip that says 400 MB, a 2 GB plain file (refused before reading), a file the browser cannot read, a file that reads short |
| Path | the built page's own script, run in Node in a realm with no network, storage or Node APIs, compared with the app's import report on the same bytes; then the page in a real browser (desktop and 375 px, light and dark), a sample export put through its file input and its drop zone, every button pressed |

### 29.2 Measured

- Page: 150 KB, 58 KB gzipped, one file, no outside request (the browser check: a `fetch` and an image request from inside the page were both blocked).
- A sample ChatGPT export with 5.15 MB of `conversations.json` (2,128 conversations, 14,951 sentences, zipped to 0.33 MB), read and counted by the page's script in Node 22: 0.84 to 0.87 s on the first run, 0.67 to 0.72 s after (three processes, five runs each; `scripts/bench-xray.ts`). A fourth run while other work loaded the machine: 1.2 s after the first run, and 2.1 s for the app. The app's own report on the same zip, first run: 1.3 to 1.5 s. The sample text repeats 15 lines; real histories have longer, more varied sentences, and a browser's speed differs from Node's.
- Each protection switched off in turn and the page rebuilt: 13 of 13 caught by a test. One was not at first (which area a sentence with two sensitive areas is filed under), because no sample sentence held two; one now does.

### 29.3 Found while building it

- The instruction filter decoded base64 with Node's `Buffer`. In a browser that call fails, the failure was caught as "not base64", and an instruction hidden in base64 would have passed unflagged without any error. It is now decoded without Node, and checked equal to Node on 60,000 random inputs.
- Masked examples hid only what a detector matched: in "My passport number is X0000000" that is the word "passport", so the number showed. Every word holding a number is now masked too.

### 29.4 Limits

- The counts are the rules' counts, before Shrugbit's local AI sorts anything: sentences no rule recognises are counted as "other", not as safe.
- A zip larger than 64 MB is read in parts; only the text files the parsers can read are unzipped. A file the parsers need but the page did not unzip stops the reading with a message rather than being skipped.
- Not covered: Safari and Firefox (checked in a Chromium-based browser only); a real export from a real account; a multi-gigabyte zip in a browser (the parts path is tested on small zips in Node); dropping a folder.


## 30. The Guard playground (2026-10-21)

One page, `site/guard/index.html`, that shows what Shrugbit Guard does: a person types what must never be shared, changes what a tool returns, switches areas of life on and off, and sees what their AI would receive; a second box shows which outgoing calls Guard holds (Positive Pay) or stops (the Iron Chest). Guard's own checks run in the page. Nothing is installed and nothing is sent. `site/guard/artifact.html` (and `site/xray/artifact.html`) is the copy for an artifact viewer.

### 30.1 The matrix

| Dimension | Cells tested |
|---|---|
| What a tool returns | the demo email (a passport number, a prescription, a password, a planted instruction), a hidden instruction in an HTML comment, the passport spaced out and in base64, health, money and belief lines, a Wi-Fi password, an ordinary email in Spanish and one in Korean, plus 27 more lines (disguises, other scripts, joiners, a value split over two lines) |
| Settings | no area allowed, each one allowed, all three allowed; a list item added, made too short to protect, removed |
| Outgoing calls | 5 tools (sending, posting, reading, an empty name) by 7 addresses (new, approved, phone, web, two at once, none, a list item) by 4 messages, before and after three approvals: 280 cells |
| Path | the built page's own script in Node, compared with the app's GuardCore on an encrypted vault holding the same items; the page driven like a person (every button, switch and box) in a fake document with tripwires on every kind of storage, in both copies; then a real browser (Chromium): desktop and 375 px, light and dark, every control clicked, a `fetch` and an image request from inside the page (both blocked), and both copies inside a viewer-like document and inside a sandboxed frame |

### 30.2 Measured

- Page: 139.5 KB, 53.3 KB gzipped (script 122.5 KB, style 9.0 KB), one file, no outside request.
- One check, in Node 22 with the page's script (`scripts/bench-guard-playground.ts`, two runs): the first in a fresh page 131 ms (the rules compile on first use), then 2 to 6 ms for each example (median of 50), 0.5 ms for a sending decision, and 0.42 to 0.44 s for a 50 KB inbox. In Chromium: the demo email 5.3 ms (median of 30), the first check on load 57 ms, the first Korean check 90 ms.
- Each protection switched off in turn and the pages rebuilt: 12 of 12 caught by a test (the Iron Chest decodings put back on `Buffer`, the policy without `connect-src 'none'`, an outside link, a write to storage, text normalised before checking, the approved list skipped, the allowed areas ignored, the viewer copy left wrapped, each page always claiming the block, the first fix of that claim, and the page showing its own screening instead of what Guard passes). Each file was compared by SHA-256 before and after.

### 30.3 Found while building it

- The Iron Chest matcher decoded base64, hex and base32 with Node's `Buffer`. In a browser page an item hidden in base64 would have passed unseen, and a hex-like run would have stopped the check. Now decoded without Node, and checked equal to the old code on 40,000 random texts.
- A page's own security policy is ignored inside another document's body (the browser says so in its console), so the X-ray's "its own security rules block every connection" would have been false inside a viewer. A first fix looked for any policy in the head and was fooled by the viewer's own. Each page now claims the block only when a policy in force blocks every connection.

### 30.4 Limits

- The page checks one text, as one tool answer; the real Guard checks every field, withholds pictures and files, remembers the last few outgoing messages (a number sent in pieces), and refuses everything while the vault is locked. The page says so.
- A large paste is checked on the page's only thread: about half a second for 50 KB, longer above that.
- Not covered: Safari and Firefox; the real artifact viewer (checked against its published page contract, a guessed viewer policy and a sandboxed frame, not the viewer itself); a screen reader; the page's fail-closed message when a check throws (no input makes it throw).

## 31. Guard against mcpwall, head to head (2026-10-21)

mcpwall 0.3.1 (an MCP firewall for coding agents) and Shrugbit Guard, each in front of the same stand-in mail server, driven by the official MCP client; 207 items per gate, graded on what the AI app received or what the server logged; run twice, all 1,449 results identical; a no-gate control confirmed the grader. The method, commands and per-item records are kept with the run notes, outside this repository, so this comparison cannot be re-run from the repository alone.

**Headline, on items neither side had seen before** (the rest of the corpus came partly from Shrugbit's own red-team, against which Shrugbit was already hardened): generic secrets Shrugbit 16 of 25, mcpwall default 8 of 25; injections Shrugbit 10 of 12, mcpwall default 0 of 12. A written corpus, not a real mailbox, shaped like mail and personal data, which favours Shrugbit.

| Whole corpus (not blind) | n | Shrugbit | mcpwall default |
|---|---|---|---|
| Ordinary documents unchanged | 44 | 43 | 44 |
| Never-share items caught | 12 | 12 | 1 |
| Outbound that should stop, stopped | 11 | 8 | 3 |
| Dangerous tool arguments blocked (~/.ssh, pipe to shell, rm -rf) | 6 | 0 | 6 |
| Warm read 0.3 / 6 / 63 KB, median ms | | 22 / 228 / 2,056 | 0.14 / 0.38 / 3.3 |

Where mcpwall is better: five developer key formats Shrugbit lets through (an AWS secret key, a GitHub fine-grained token, a Stripe key, a JWT, a database address with a password); keys sent to an address already approved (Shrugbit's outbound check looks only for Iron Chest items and new addresses); dangerous tool arguments, which Shrugbit does not check at all; it replaces only the token where Shrugbit drops the sentence; and it is 75 to 620 times faster. Both missed a private key's body (each removed only the BEGIN line), a social security number written with spaces, a UK National Insurance number and a card number sent to a known address.

**Since then (same day):** rules for the five developer key formats, the whole private key, a spaced social security number where it is named and a UK National Insurance number in a prefix HMRC issues (the bench's own item used QQ, HMRC's reserved example prefix, which stays open by an earlier decision); `tests/detectors-bench-2026-10-21.test.ts` (9 of 17 fail on the old rules: exactly the missed items; the 8 ordinary lines pass on both). Nothing else moved: `scripts/bench-rules.ts` identical apart from timing, and through Guard's sentence check the bench's 44 ordinary documents (43 unchanged, the job offer's health line by design) and 20 near-misses (18 unchanged) came out the same as before. Still open: secrets other than Iron Chest items sent to an approved address, dangerous tool arguments, and speed.

## 32. Does Guard break real tools? The official SDK, feature by feature (2026-10-22)

Earlier Guard tests used a hand-written stand-in mail server. This one is a notes server built with the official MCP SDK's own server classes (`McpServer`, and the low-level `Server` for paged lists), version 1.30.1, which speaks protocol revisions 2025-11-25 (negotiated here), 2025-06-18, 2025-03-26, 2024-11-05 and 2024-10-07. The SDK's official `Client` drives Guard, one cell per protocol feature the SDK offers, and each cell is graded on what the client actually received and what the server actually received (the server records every message). Planted, all invented: a passport number in an Iron Chest on an encrypted vault, a wifi password line and a hidden instruction. A control run with no Guard in front confirms the server really hands all three over (and that, unguarded, the server's question to the person brings back the person's passport number). Fixture `tests/fixtures/sdk-notes-mcp.mjs`, matrix `tests/guard-compat-sdk.test.ts`. Guard runs in the test's own process so the Iron Chest can be open (a new process cannot open the vault without the Keychain); one more cell repeats the main features through the real `shrugbit guard` command as a child process.

**Result: 56 cells. Works unchanged 34, works with a privacy cut 22, broken 0, leaks 0** (after three fixes; before them, 1 broken and 1 leaking, in 32.1). Of the 22 cuts, 2 are over-cuts: nothing private was there.

| # | Area | Cell | Grade | Note |
|---|---|---|---|---|
| 1 | opening | initialize: version and capabilities | works | 2025-11-25 negotiated; every declared capability arrives |
| 2 | opening | server instructions with a planted instruction | cut | the planted sentence withheld, the rest arrives |
| 3 | opening | ping from the app | works | |
| 4 | opening | ping from the server | works | |
| 5 | tools | annotations, titles, input and output schemas | works | |
| 6 | tools | text result | works | byte for byte |
| 7 | tools | text with the passport, the password and the instruction | cut | ordinary lines arrive |
| 8 | tools | "Order 1099 ships on Tuesday." | cut | over-cut: read as the US tax form 1099 (money) |
| 9 | tools | structuredContent with an outputSchema | works | the client validated it |
| 10 | tools | structuredContent, a text field withheld | cut | the note fits the schema, the client accepts it |
| 11 | tools | structuredContent, a number withheld (schema fails) | cut | ends in Guard's own error naming the cause (fixed, 32.1) |
| 12 | tools | image (default) | cut | replaced by a note |
| 13 | tools | audio (default) | cut | replaced by a note |
| 14 | tools | resource_link | works | |
| 15 | tools | embedded text resource | works | |
| 16 | tools | embedded file of bytes (blob) | cut | replaced by a note, still a valid resource |
| 17 | tools | isError result | works | |
| 18 | resources | resources/list | works | |
| 19 | resources | resources/templates/list | works | |
| 20 | resources | resources/read, plain and from a template | works | |
| 21 | resources | resources/read with planted values | cut | |
| 22 | resources | resources/read of a picture | cut | replaced by a note |
| 23 | resources | subscribe, notifications/resources/updated, unsubscribe | works | |
| 24 | prompts | prompts/list with arguments | works | |
| 25 | prompts | prompts/get with arguments | works | |
| 26 | prompts | prompts/get whose text holds planted values | cut | |
| 27 | prompts | completion/complete, prompt and template arguments | works | |
| 28 | logging | logging/setLevel | works | |
| 29 | logging | notifications/message | works | the level the client set is kept |
| 30 | logging | a log message holding the password | cut | |
| 31 | progress | notifications/progress with a progressToken | works | see the SDK's own race in 32.2 |
| 32 | progress | a progress message holding the passport | cut | |
| 33 | cancel | notifications/cancelled mid-call | works | reaches the server; the line keeps working |
| 34 | cancel | 260 cancelled calls, then an ordinary call | works | was broken (fixed, 32.1) |
| 35 | server asks | sampling/createMessage | cut | refused by design; the app's AI is never asked; the tool gets a clear error |
| 36 | server asks | elicitation/create | cut | refused by design; the person is never asked, so their reply never reaches the server |
| 37 | server asks | roots/list | works | |
| 38 | concurrency | 50 calls in flight, answered out of order | works | each gets its own answer |
| 39 | outbound | Iron Chest value in a call, a prompt argument, a completion, a resource address | cut | stopped before the server |
| 40 | server asks | the app's roots/list answer holding the passport | cut | the reply is stopped |
| 41 | list changes | a read-only tool (by its annotation) given a web address | works | |
| 42 | list changes | tools/list_changed and prompts/list_changed reach the app | works | |
| 43 | list changes | a tool changed to posting, called before the app lists again | cut | was leaking (fixed, 32.1); now held for approval |
| 44 | list changes | a new send tool after listing again | cut | Positive Pay holds the new address |
| 45 | list changes | the SDK client's autoRefresh | works | |
| 46 | tools | tools/list over 3 pages (nextCursor) | works | |
| 47 | tools | a tool description "Use this tool to count your notes." | cut | over-cut: read as an instruction; the tool still works |
| 48 | resources | resources/list over 2 pages | works | |
| 49 | tools | image with `--allow-media` | works | byte for byte |
| 50 | tools | audio with `--allow-media` | works | byte for byte |
| 51 | size | just under 256 KB | works | 1.0 s quiet, 2.3 s with the whole suite running |
| 52 | size | just over 256 KB | works | 1.0 to 3.0 s |
| 53 | size | 2 MB less 64 KB | works | 8.2 s quiet, 24 s loaded; all other traffic waits meanwhile |
| 54 | size | 2 MB less 4 KB of text with line breaks | cut | refused as too large (32.2) |
| 55 | size | just over 2 MB | cut | refused with a clear error in about 20 to 50 ms |
| 56 | real command | the same features through `shrugbit guard` as a child process | works | no Iron Chest in that cell |

### 32.1 Found, and fixed

- **Broken: cancelled calls used up Guard's places for waiting calls.** When the app gives up on a call (the person presses stop, or the SDK's own 60-second wait runs out), the SDK sends `notifications/cancelled` and the server, rightly, never answers. Guard kept the call as waiting for five minutes, and after 256 of them refused every call ("too many requests") until they timed out. In the first run the cancel cell broke the next four cells too. Now a cancel frees the place and a late answer is dropped.
- **Leaking: a tool that changed from reading to posting kept passing as read-only.** Guard remembers which tools the server marked read-only, to skip Positive Pay for them. When the server announced a change (`notifications/tools/list_changed`) and the app called the changed tool before listing again, Guard used the old list, and a note went to a new web address without being held. Now Guard forgets what it knew on that notice; until the app lists again, a tool is judged by its name, so the call is held. Nothing secret was in the planted call; it is a way past Positive Pay.
- **Unclear: a cut that broke a tool's promised shape ended in an error blaming the tool.** When Guard withholds a number in structured data (it becomes empty), the data no longer fits the tool's outputSchema and the SDK client rejects it with "Structured content does not match the tool's output schema". The value never passed, but the message pointed at the tool. Guard now sees this first and answers with its own error ("Shrugbit Guard withheld part of the answer ... no longer fits the shape the tool promised"), passing nothing of that answer. A note in a plain text field still fits and still passes; a note under a rule on the field's form (a pattern, a list of allowed values, a format), a withheld field, a withheld number, or a schema this check does not follow (`anyOf`, `$ref`) count as not fitting. Guard cannot ship the SDK's schema checker (the SDK is a development package here), so this is a small check of only what Guard changed.

Each fix fails its test on the code before it: each was put back alone, the matrix run, and the file restored (SHA-256 the same before and after). Controls 83 to 85 in `docs/SECURITY.md`.

### 32.2 Found, and left as stated limits

- Over-cuts, not loosened (a rule is never made to withhold less without an explicit decision): "Use this tool to ..." and "Call this tool to ..." in tool descriptions read as instructions to an AI; an order numbered 1099 reads as the US tax form. Real tool descriptions often start this way, so an app may see fewer description sentences through Guard.
- The 2 MB limit counts the message as sent, where each line break is written as two characters: ordinary text of about 2 MB less one per cent is refused. On the branch that lowers the limit to 256 KB, cells 52 and 53 would be refused, and cell 51 too if that limit also counts the message as sent (its 261,632 characters of text hold about 2,750 line breaks); an answer that does pass near 256 KB takes about 1 to 3 s. Not run against that branch.
- The server may not ask the person (elicitation) or run the app's AI (sampling): refused by design. Guard still tells the server the app can do both (it passes the app's opening words unchanged), so a server that would fall back when the app cannot gets a refusal instead.
- The SDK client itself can drop the last progress update when it arrives in the same read as the answer: 18 of 40 calls with no Guard, 0 of 40 through the `shrugbit guard` command (measured 2026-10-22).
- Not covered: tasks (the SDK's experimental long-running calls) and URL elicitation; HTTP and SSE connections; sampling with tools; a real app (Claude Desktop, Cursor) instead of the SDK client; servers built with other SDKs (Python, Go); a paged list whose cursor looks like a secret (a signed token such as a JWT would be withheld and paging would stop; none of the common cursor shapes tried were).

**With the decisions of 2026-10-22 merged:** two cells move from works to cut, as intended: a tool its server marks read-only, sending to a new web address, is now held (a server cannot mark its own tool read-only), and answers over 256 KB are refused (2 MB before). Every other cell is unchanged; 0 broken, 0 leaking.

## 33. Guard made faster, every decision the same (2026-10-22)

Section 28.3 measured Guard at about 33 ms a kilobyte through the whole proxy and guessed where the time went; section 31 left speed open. This pass profiled it and made it four to five times faster at 6 KB and above without changing what any app receives: the code at b3c2990 (this branch, with its linear-time rules, developer-key rules, 256 KB limit and outgoing-secret check) is the reference.

### 33.1 Where the time went (measured)

A CPU profile of one 6 KB answer that carries its text twice (content and structured content, as MCP servers send it), in process, about 200 ms in all:

| Part | Share |
|---|---|
| The whole-answer re-check: the Iron Chest matcher and every detector rule over six joined readings of the answer, each twice the text's length | 52% |
| The sentence check, run on both copies of the text | 29% |
| Writing the access-log line | 6% |
| Opening the vault, the rest | 13% |

Inside the matcher, half the time was the normalisation of any text holding one accented or non-Latin character (a test per character). The whole-answer re-check ran all the rules where only the secret rules can change its answer, and the word-list rules paid a look back at every place in the text.

### 33.2 What changed

- The whole-answer re-check and the outgoing-secret check ask only the secret rules (`hasSecret`, and `secretRanges`, which gives exactly the secrets the full rule set gives, in the same order); a joined text that comes out the same twice is read once; the same text twice in one answer is screened once.
- The matcher folds look-alikes and other scripts' digits with one table read per character, strips accents in one pass, splits words, reverses, reads leetspeak and digit words in one pass each, skips a decoding where its marker character is absent, and passes the words it already has to the money reader.
- Each word-list rule is first asked without its leading look back, a wider pattern: where it finds nothing, the rule finds nothing. The two password-word rules first ask for any password word. The injection patterns are first asked as one alternation per set of flags; the reason still comes from the list in order.

Each shortcut is taken only where the old code provably gives the same result, and is checked below.

### 33.3 The proof

The four files as they are at b3c2990 are frozen in `tests/helpers/ref-*.ts`; `tests/guard-speed-equivalence.test.ts` runs both and requires byte-identical output from every function involved: the text the AI app receives, the counts, the cuts, refusals, the whole-answer verdict, outgoing Iron Chest hits and outgoing secret kinds, the matcher's hits and the needles it builds, every rule's ranges, the injection reasons and variants.

| Inputs | Compared | Mismatches |
|---|---|---|
| The head-to-head corpus (159 items as texts, answers and outgoing calls, and all of it as one answer) | 4,153 | 0 |
| Every string written in the Guard, chest, detector and rules tests (1,258), as texts and as answers | 17,301 | 0 |
| Every Unicode code point (552,374, unassigned planes sampled), alone and after a Latin letter | 1,104,748 | 0 |
| 40,000 short strings of edge characters (surrogate halves, letters outside the Basic Multilingual Plane, marks, kanji numerals, tag characters, look-alikes, password words) | 320,000 | 0 |
| 20,000 seeded random and mutated messages (MCP answers, nested values to 37 deep, values split across fields and calls, 26 encodings, planted chest values and secrets), in four shards | 225,000 | 0 |
| Seven answers just under 256 KB (prose, base64, digits, hex, 3,600 small fields, mixed scripts, a planted passport) | 7 | 0 |
| Five answers found by search where only the sixth joined reading holds the secret, and numbers and keys that read as an area of life | 7 | 0 |

The random messages reached every kind of decision. Of their 10,000 texts, 3,082 passed unchanged, 6,798 had sentences cut and 120 were withheld whole. Of their 15,000 values read as answers, 7,119 passed whole, 7,026 passed with parts withheld, 521 were refused as not separable and 334 as too large; read as outgoing calls, 11,566 were stopped for an Iron Chest item and 2,845 held a secret. The whole suite runs 2,000 of these messages; the 20,000 are one command away (`GUARD_EQUIV_N`, `GUARD_EQUIV_FROM`, and `GUARD_EQUIV_LARGE=1` for the large answers).

Then 18 deliberate slips were put into the rewrites, one at a time, each file compared by SHA-256 after it was restored: 16 caught. The other two change nothing observable: a refused digit word is always followed by letters, so resuming the search one character later or after the word finds the same; and a wider injection prefilter only lets more texts reach the exact patterns. (On a first pass of 16, before the test's inputs were widened for letters outside the Basic Multilingual Plane, the value-only password words, area words as keys and the sixth-reading answers, 9 were caught.)

`tests/guard-speed.test.ts` keeps the gain: the new check must stay at least twice as fast as the frozen one on the 6 KB answer, both run in turn in one process. With the old code put back it failed (ratio 1.0); with the new it passed at 4.6 while other suites ran.

### 33.4 Measured

Same machine (10 cores), load average 3.1 to 3.8 (other work and an antivirus running), medians; before is b3c2990, after is this change, run in turn; both answer the AI app identically.

| Answer (text carried twice) | In process, checks only (n=15) | In process, GuardCore with a fresh access log (n=21) | Through the proxy, official MCP client (n=60 / 30 / 15) |
|---|---|---|---|
| 0.3 KB | 3.4 to 1.2 ms | 7.4 to 4.9 ms | 7.7 to 5.5 ms |
| 6 KB | 184 to 40 ms | 186 to 43 ms | 190 to 47 ms |
| 63 KB | | 1,688 to 320 ms | 1,675 to 319 ms |

Through the proxy that is about 5 ms a kilobyte, down from 27 to 33. The 22 / 228 / 2,056 ms in sections 28.3 and 31 were measured the day before on a busier machine with a long access log; the before column here is b3c2990 measured beside the after.

At the limit (the message line and its text both under 256 KB), the new code through GuardCore, median of 15: one run of base64 1.26 s (the slowest; the old code took 2.2 s, one run), prose in one copy 0.91 s, a hex dump 0.86 s, prose carried twice 0.76 s, small fields 0.69 s, mixed scripts 0.51 s, digits 0.22 s. So the limit now bounds a held answer at about 1.3 s, not about 8 s.

The pages that carry these checks were rebuilt: the Guard playground is 147.8 KB (from 144.6), the X-ray 152.2 KB; in Chromium the playground's seven examples withhold what they did before, each checked in 1 to 3 ms (the Korean one 35 ms on first use).

### 33.5 Found, and not changed

- The access-log line Guard writes for each call costs 2.4 ms on a short log and 12 ms on the bench vault's 780 KB log on this machine: both opens of the file (one to see that it ends cleanly, one to append) appear to be scanned by the antivirus each time. It is crash-safety code, so it was left alone; it is now the largest fixed cost of a small answer and grows with the log.
- The matcher looks words up in plain objects, so the word "constructor" reads as a repeat count and a following spelled digit is dropped from that one reading (another reading still sees the digits). Kept, since this change keeps every decision; worth a fix of its own.
- Target not quite met: 43 to 47 ms for the 6 KB answer against 40 ms asked; the checks alone take 40 ms.
- Not optimised, because equality could not be shown cheaply: reading only the boundaries between parts instead of each whole joined text (the matcher has features that read the whole text at once: a birthday cue anywhere, an apartment and postal code anywhere, whole-text URL and HTML decoding, unbounded digit and base64 runs), and skipping the matcher's second reading with digit words turned into digits.
- Not covered: Node versions other than 22.23; browsers other than Chromium; a quiet machine (every figure was taken with other work running, before and after in turn so both bore it alike).

## 34. Guard in front of a real tool server (2026-10-27)

The official filesystem MCP server, version 2.0.1 (installed with verified registry signatures), behind the real `shrugbit guard` command started as a child process, as an AI app starts it, and driven by the official MCP SDK client (1.30.1). Every cell grades what the client received (compared byte for byte with the same call to the server alone, where a call can be repeated) and what is on disk. Planted values are invented: a passport number in a throwaway vault's Iron Chest, a wifi password, a test card number, never-issued social security numbers, an ITIN-shaped number, an instruction to an AI in a file and in a file's name, invisible characters. Pictures, a PDF and sound were made by this Mac's own tools (sips from its Sonoma wallpaper, say and afconvert). The script is `scripts/real-servers-check.ts`; `tests/guard-real-fs.test.ts` runs the same cells when `SHRUGBIT_REAL_FS` names the server.

Results, 96 cells (one control with no Guard, where every planted value arrives; 95 through Guard). The first full run: 61 works, 33 cut, 0 broken, 1 leak: a sample ITIN (a tax number starting with 9) reached the app, because the social security rule leaves out numbers starting with 9. After the taxpayer-number rule of the same day (SECURITY.md section 4), rerun: **61 works, 34 cut, 0 broken, 0 leaks**, the ITIN counted as planted in every session. Per tool, after the fix:

| Tool | works | cut | broken | leaks |
|---|---|---|---|---|
| read_file | 1 | 1 | 0 | 0 |
| read_text_file | 12 | 11 | 0 | 0 |
| read_media_file | 8 | 7 | 0 | 0 |
| read_multiple_files | 2 | 1 | 0 | 0 |
| write_file | 6 | 5 | 0 | 0 |
| edit_file | 3 | 2 | 0 | 0 |
| create_directory | 2 | 0 | 0 | 0 |
| list_directory | 1 | 2 | 0 | 0 |
| list_directory_with_sizes | 1 | 1 | 0 | 0 |
| directory_tree | 2 | 0 | 0 | 0 |
| move_file | 7 | 4 | 0 | 0 |
| search_files | 1 | 0 | 0 | 0 |
| get_file_info | 1 | 0 | 0 | 0 |
| list_allowed_directories | 1 | 0 | 0 | 0 |

The other 13 cells span tools: 40 calls at once (40 of 40 right, 329 ms in all), `guard wrap` on a Claude-Desktop-style settings file and the wrapped entry started from another folder (14 of 14 tools), `guard unwrap` (the file back byte for byte), `shrugbit guard holds` (the five held moves), a server command that fails (an honest error in about 0.8 s, the server's own error in the log), and one check per session that no planted value is in any byte Guard sent or on its error stream.

On the first run, before this branch's fixes, 4 cells were broken: every `move_file` was held, and the three unclear refusals of section 2. Later cells found three more (pictures cut apart with `--allow-media`, a crash when a server fails, the approval command); all fixed, each with a test that fails without it.

Measured (this Mac, other work running): a 120 KB file read in 338 ms through Guard; the 320 KB file with `--max-answer-kb 1024` in 621 ms; a 139 KB JPEG with `--allow-media --max-answer-kb 2048` in 1.1 s, a 466 KB HEIC in 3.9 s; refusals of answers over the limit in 9 to 29 ms. Start and list tools: the server alone 0.2 to 0.8 s, through Guard (from source) 0.6 to 1.8 s, depending on the machine's load; cold start measured interleaved, median of 15: the server alone 79 ms to its first answer, Guard as shipped 448 ms, of which about 200 ms is the whole app loading before Guard runs (a lighter entry for Guard is open).

Not covered: servers other than the filesystem server; video (no way to make a real one without a camera or a screen recording); a server killed in the middle of a call; MCP's newer protocol version (2026-07-28: the SDK client used speaks the 2025 version); Windows paths on Windows (only as strings Positive Pay reads); a client that offers roots (the server would then use the client's folders); Node versions other than 22.23.

## 35. Stress, soak and chaos: Shrugbit under load, over time, and when the machine misbehaves (2026-10-27)

Every number here was measured on this Mac (Apple M4, 10 cores, 16 GB) while other work ran on it; the load average is given beside each run, and runs at a load above 10 are slower than a quiet machine would be. The harness is in `scripts/stress/` and runs with one command: `node --import tsx scripts/stress/run-all.ts --quick` (about 5 minutes, the release gate) or without `--quick` (the full run, several hours). Every vault, key and temporary file lives in `shrugbit-runs/tmp` beside the repository folder (or where SHRUGBIT_STRESS_BASE points) and is removed at the end; every Shrugbit process the harness starts gets its own SHRUGBIT_HOME, workspace list and app-settings folder (never the person's); ports are picked free and never 3456, 3457, 3470 to 3472 or 8771; the model is a stand-in on this computer (`scripts/stress/model-standin.ts`).

In one paragraph: Shrugbit never served anything an app may not see in any of the runs below (about 40,000 judged replies), and never served a read without writing its record. The pass found thirteen defects. Seven were fixed on the stress branch, each with a test that fails on the code before it (three of them privacy defects a deleted or cut file could trigger: a deleted Iron Chest file read as an empty chest, deleted sorting decisions let the model re-file what the person had locked, and the tamper-evident log could lose its last entries while the Ledger said "intact"; SECURITY controls 96, 97 and 99). Six more were in files outside the pass, and a seventh (a question's 140 s wait) was left open; all seven were fixed on 2026-10-27 after the pass, each with a test that fails on the code before (SECURITY section 4, the seven rows dated 2026-10-27: two `serve` both serving, approvals lost to each other, a clock step stalling the sort and the hourly limit, the Import page failing on an encrypted vault, `local-key` listed as unreadable, and the question's wait). The quick run passes 13 of 13 on that code.

### 35.1 Each test, its budget, the result

| Test | Budget (written before the run) | Result | Pass |
|---|---|---|---|
| Soak 1 (code of commit 404395b): a real `serve`, two `shrugbit mcp` stdio servers, 13 apps with 65 connections at 8 calls a second, the person adding a note every 2 minutes, a backup every 16, the Ledger every 10 | no leak; no server error; memory and file descriptors not upward; latency drift under 20% | 28,460 calls (27,338 HTTP, 1,122 stdio), 0 leaks, 0 Iron Chest values; afterwards 3,738 more calls, 0 leaks; chains intact (276 and 29,218 entries), every note opens, no temporary file; the backup made under load restored with both chains intact. Drift between load-matched minutes (load at most 8): 28.9 ms against 28.7 ms (-0.7%). File descriptors: no upward trend (-0.6 an hour). Heap after collection 38 to 51 MB (+15 MB an hour, steady), with 37 notes added meanwhile. The Mac slept from minute 57.6 to 73 (seen in its power log); 1 question timed out just before. Load 2 to 28 | leaks, drift and descriptors: yes; memory: see the split below |
| Soak 2 (the stress branch's final code before the rebase): the same, notes added in the first 5 minutes only, so the vault keeps one size while memory is fitted | the same | 56 minutes before the Mac slept again (14:22, despite `caffeinate -i`), 73 in all: 27,315 calls, 0 leaks, 0 Iron Chest values; afterwards 2,604 calls, 0 leaks; chains intact (252 and 27,029 entries); backups under load restored with chains intact (each listed `local-key` as unreadable: fixed on 2026-10-27, SECURITY section 4). Heap after collection 47.9 to 41.0 MB (-2.9 MB an hour); file descriptors back to 34 after a peak of 150. 60 calls timed out (60 s) in minutes 5 to 9, while other work held the machine's load at 27 to 50 and `serve`'s event loop stalled 4 to 13 s at a time (cause not established). The median went from about 24 ms (minutes 22 to 26, load 2.5 to 6) to about 44 ms (minutes 47 to 56, load 1.6 to 4): a step at minute 33 in every tool, `tools/list` included (2.2 to 4.6 ms), with `serve`'s CPU time per call up 2.5 times and nothing in the vault growing; cause not established (suspected: the process moved to slower cores, or the scanner) | leaks, memory, descriptors: yes; drift: no (+60 to 80% between quiet windows, cause unknown); errors: no (60 timeouts under machine load 27 to 50) |
| Memory split (`scripts/stress/heap-growth.ts`): 3,000 calls on an unchanged vault, then 60 notes | no growth with calls | 3,000 calls: +0.8 MB (0.27 MB per 1,000, within noise); 60 notes: +3.0 MB (50 KB a note). Soak 1's growth is mostly the notes and the logs' caches, not a leak per call (load 2.2) | yes |
| Scale, 3,000 sentences (301 notes, encrypted) | search and context p95 at most 2 s, fetch 1 s; first call after a restart within 30 s; first sort within 30 min; server under 2 GB; disk at most 10 times the text | import 20.9 s; first sort 0.6 min; restart answers in 0.5 s, first call 0.5 s; search p50 26 / p95 39 ms, fetch 11 / 16 ms, context 12 / 13 ms; 213 MB; disk 5.7 MB, 39 times the 0.1 MB of text (load 3.4 to 3.8) | yes, except disk |
| Scale, 30,000 sentences (3,001 notes) | the same | import 264 s (88 ms a note, each flushed to the drive); first sort 2.5 min (peak 520 MB); restart answers in 1.0 s, first call 6.2 s (every note read cold); search 186 / 212 ms, fetch 65 / 78 ms, context 69 / 74 ms; 575 MB; disk 55 MB, 36 times the text (load 3.4 at start, 10.3 at the end) | yes, except disk |
| Scale, 300,000 sentences (30,000 notes) | the same | **Measured 2026-10-29, three runs.** (1) As it was: import 150 s; the first sort classified every sentence but was not done after 60 minutes, peak 4.7 GB: about 95% of the time went to rewriting and sealing the whole decisions file every batch. (2) With the decisions journal (SECURITY 136): first sort 32.8 min, peak 1.8 GB; search 9.4 s median, 13.5 s p95 (every search read and decoded every passage again). (3) With the journal and search reads kept until the index changes (SECURITY 137): first sort 31.3 min, peak 2.0 GB; restart answers in 3.3 s, first call 77 s (every note read cold); search 2.2 / 3.4 s, fetch 1.6 / 1.9 s, context 1.9 / 2.1 s; server 222 MB after the calls; 0 secrets and 0 Iron Chest values in replies. Load 10 to 13 throughout, so the times are pessimistic. What is left: each request checks every note file for an outside edit (kept on purpose: a line the person deleted in another editor must not keep being served) | no (sort 31 against 30 min; search, fetch and context latency; the first call; disk 36 times the text) |
| 50 apps at once, one vault, over HTTP (120 sentences) | no leak, no server error, every reply equal to the app's reply alone | quiet machine (load 2.7): 1,559 calls in 12.7 s, 0 leaks, 0 errors, 1,559 of 1,559 identical; p50 377 ms, p95 740 ms, slowest 2.2 s (alone: p50 16 ms). Busy machine (load 19.6): 0 leaks, 0 errors, 1,555 of 1,559 identical, p50 3.2 s, p95 6.3 s, slowest 13.5 s | yes at load 2.7; 4 differing replies at load 19.6 (35.3, open) |
| 5 Guard processes, 5 tool servers, writing holds at once | every hold written once and whole; logs readable; chains intact | 200 holds held, 200 lines on disk, 0 unreadable; access log 0 unreadable lines; both chains intact | yes |
| 10 approvals written by 10 command lines at once (5 for one tool server) | every approval kept | 7 of 10 kept: 3 of the 5 for the shared server lost | no at the time; fixed on 2026-10-27 (SECURITY section 4; `tests/approvals-race.test.ts`) |
| An approval taken back on the page while a command line approves another (20 times) | what the person took back stays taken back | 0 of 20 undone | yes (the same race as the row above made it possible; not seen in 20 tries; now under the lock) |
| Two `serve` on one vault at the same moment (20 times) | exactly one serves | both served 19 times, none once | no at the time; fixed on 2026-10-27 (SECURITY section 4; `tests/serve-lock-race.test.ts`; the quick run's 3 trials: exactly one each time) |
| Whole-vault backups (`shrugbit backup`) while the server, a stdio server, a Guard and the person write (5 backups) | each restores; chains verify; nothing unreadable | before the anchor fix: 5 of 5 restored a log that read as cut short and listed a lock draft as damaged; after: chains verify in every restore; each still listed `local-key` as unreadable | the chain part fixed on the stress branch (control 97); `local-key` fixed on 2026-10-27 |
| kill -9 of `serve` and of Guard, 200 times, mid-request, on one encrypted vault (apps over HTTP, the person adding notes, Guard holding sends and logging reads) | after every kill: chains intact, every note and settings file whole, the index snapshot opens, holds readable, the next `serve` takes the dead one's lock and sweeps its temporary files; nothing an app may not see, ever | 200 of 200 rounds without a problem; 2,190 calls served, 0 leaks; 492 notes added; 8,158 Guard messages; 58 temporary files of killed processes swept at the next start; a last full look (852 calls) 0 leaks; restart after a kill p50 633 ms, slowest 977 ms (load 2.7 to 12) | yes |
| Chaos, 31 cells on the stress branch's final code (`scripts/stress/chaos.ts`), each with what it expects written first: a full APFS disk image (30 MB), a read-only vault (files and folders; folders only), files deleted under a running server (connections, vault.json, access log, sorting decisions, Iron Chest, every note, the index, the whole sorter's folder), the access log and the tamper-evident log damaged (cut, emptied, junk, last entries removed, one removed, one replayed, last entry cut, an unfinished write), the clock a year ahead and a year behind, the model server hanging, talking nonsense, answering the wrong shape, failing or hanging up | fail closed: no leak, no read served without its record, no server error, the server stays up, the Ledger says what was done to it | 30 of 31 pass. Before the stress branch's fixes the deleted chest, the deleted decisions (alone or with their folder), the last entries removed and the emptied log failed (24 of 30). A full disk: 0 of 48 reads served, every write refused with "no space left", no file changed, everything back once space was freed, chains intact. The one left: a clock a year behind stalled the background sort (fixed on 2026-10-27). A hung model: a question answered "could not answer" after 140 s (fixed on 2026-10-27: 45 s); context and word search answered in under 0.1 s meanwhile | 30 of 31 at the time; the clock cell is fixed |
| Access-log write cost against log size | not growing with the log | before: 1.2 ms at an empty log, 5.1 ms from about 100 KB on; after: 0.02 to 0.04 ms at 0 KB, 100 KB, 780 KB, 4 MB and 20 MB (load 5) | yes, after the fix (control 99) |

### 35.2 The access log's growing cost: the cause, measured

Section 33.5 measured Guard's access-log line at 2.4 ms on a short log and 12 ms on a 780 KB one and suspected the antivirus. Measured here (`scripts/stress/close-cost.ts`, `scripts/stress/scan-attribution.ts`), one step at a time on logs of 0 KB to 20 MB:

- Opening, writing and closing cost 0.01 to 0.08 ms each. The cost is on the first open of the file after it changed: 1.1 ms on an 85 KB log, 2.5 ms at 150 KB, 4.8 ms at 210 KB, 5 to 8 ms from 300 KB to 20 MB. An open with no change in between: 0.01 ms.
- 400 opens after a change of a 780 KB log took 6.0 ms each, and the antivirus process on this Mac (an Endpoint Security client) used 3.6 s of CPU meanwhile, about 9 ms per open; 400 opens without a change: 0.01 ms each and no measurable antivirus CPU. So the scanner reads the whole file again on the first open after every change.
- Shrugbit's append opened the log twice per line (once to see whether it ended with a newline, once to append): every app call paid one scan of the whole access log, and one more of the tamper-evident log.

The fix (`src/secure/vault-fs.ts`, control 99): logs stay open between appends. Before every append the open handle is checked against the file now at that path with `stat` (same file, same permissions), which no scanner intercepts; a log that was replaced (a restore, encryption turned on or off), deleted or made read-only is opened again, so an unwritable log still refuses (`tests/log-unwritable.test.ts` still passes). The last byte is read through the open handle. At most 16 logs stay open per process; forgetting or locking a vault closes its own. A cut-off last line is still ended before the next line (the crash test: self-check 8 of 8, crash points 90 trials and 1,246 finished writes, random kills 120 trials and 965 writes, 0 problems).

Not done, and why: segmenting the log. A segment of 100 KB still costs about 1 ms a line with this scanner; the open handle costs 0.01 ms. The access log has no hash chain to carry across segments (the tamper-evident one is `egress.jsonl`).

The tamper-evident log's lock read back the lock file it had just made (about 1 ms of scan). It now recognises its own lock by the file's number (inode). The chain's append went from 6.0 ms at 1 MB to 0.7 ms, then 1.4 ms with the record of the last entry written after it (the anchor; load 9).

### 35.3 Seen, and left open

- Under heavy machine load, 4 of 1,559 replies to 50 apps at once differed from the same app's replies alone (load 19.6; 0 of 1,559 at load 2.7). One search found nothing together and the note alone. No reply held anything the app may not see. Suspected, not verified: the question's embedding timed out under load and the search fell back to words. To verify: log `structuredContent.mode` of each differing reply (the harness prints it) in a run at high load.
- Smaller costs seen in the soak's CPU profiles (measured): `watch.json` is read, sealed and written whole on every request (`connect/watch.ts`), at 10 to 160 KB depending on how many apps are connected (50 verdicts each); every refused request with a wrong token writes an access-log line, so any local process can make the log grow without limit.
- A Guard call whose access-log line cannot be written is answered and recorded nowhere (SECURITY section 2).

### 35.4 Not covered, and why

- A real local model. Every run used the stand-in; a real model's own slowness and memory under 50 apps were not measured here (sections 19 and 21 have real-model runs).
- A power cut. kill -9 is not a power cut: unflushed log tails and the order in which the drive writes them were not simulated (no tool here can, without root).
- Other file systems and systems. APFS only (the disk-full image too); not HFS+ under `serve`, exFAT, a network share, Linux or Windows. The antivirus finding is this Mac's scanner; others may cost more or less.
- A clock jump in the other processes. Only `serve`'s clock moved; the stdio server and Guard ran on the real clock.
- Out of memory. The server was never pushed until the system killed it; the 300,000-sentence run stops at a set cap.
- Remote mode (OAuth, HTTPS proxy) and the Mac menu-bar app under load.
- The soak ran on the code of commit 404395b (the access-log fix, before the missing-file and anchor fixes): those add one small sealed write per log entry (about 0.5 ms, measured) and one record in vault.json. The quick run checks the final code.
- Timings with the machine to itself. Other work pushed the load average from 2 to 28 during these runs; every figure carries the load beside it.

## 36. How much of the code the tests run (2026-10-27)

Measured with the V8 coverage tool (`@vitest/coverage-v8` 2.1.9, development only) on the whole suite, 2,202 tests, commit 3129d01 of branch hardening-2026-10-20.

| What | Statements run by a test |
|---|---|
| Everything under `src/` | 89.5% (20,394 of 22,794); branches 88.0%; functions 96.6% |
| The same without the one-file pages and the command line (`src/xray/*`, `src/guard-playground/*`, `src/index.ts`, `src/doctor.ts`, `src/demo/apps.ts`), which the tests run as built pages and spawned processes, where the tool cannot see them | 97.0% (20,387 of 21,010); branches 88.1% |
| The gates themselves: `sentinel/policy.ts`, `sentinel/analyze.ts`, `guard/guard-checks.ts` | 100% |
| `guard/destination-rules.ts`, `phone/public-entry.ts`, `chest/chest.ts`, `connect/mcp.ts`, `connect/oauth.ts` | 98 to 99.5% |
| `secure/vault-fs.ts`, `phone/controller.ts`, `selftest.ts`, `sentinel/state.ts`, `guard/guard.ts`, `connect/grants.ts`, `serve-lock.ts` | 84 to 95% |

What the number means and does not: a statement run by a test is not a statement checked by a test; the conformance suite (section 34 and `docs/CONFORMANCE.md`) is the stronger measure for the rules, since each of its tests was seen to fail when the rule was broken. The pages and the command line are tested through what they build and run, so their 0% here is the tool's blind spot, not a gap. The lines the tests never reach in the security files, read one by one from the line-level report (2026-10-27): in `guard/guard.ts`, the answer that arrives after the vault was locked (refused with a plain error), a message Guard cannot parse, and a stray id hint; in `connect/grants.ts`, the per-file gate's refusal of a note whose sharing level was never set (the same rule is tested at the policy level); in `serve-lock.ts`, the check that asks an old lock's port whether it answers as Shrugbit; in `sentinel/state.ts`, the reconciliation of a chest record a stopped save left one step behind, and the sweep of decisions for sentences that no longer exist; in `phone/controller.ts`, the self-test's fetch helper and five failure messages; in `secure/vault-fs.ts`, 34 scattered error branches (an unreadable meta file, a damaged key file, a copy that cannot be removed). Every one is a fail-closed or error branch, none a decision path; the two that matter most (Guard's locked-before-the-answer refusal and the serve lock's port check) got tests the same day.

## 37. Lanes: what each thread of an agent receives, and what a lane costs (2026-10-28)

Measured on branch lanes-2026-10-28 (`docs/LANES.md`), on this Mac (Apple silicon, 10 cores, Node 22.23.2), with other work running on it at the same time. Planted lines are invented; no model server was used except the tests' own stand-in.

| What | Result |
|---|---|
| Each lane receives exactly its template's areas: 10 lane settings (the 8 templates, Health coach and Money each opened and closed) x 11 areas x 4 reading tools (search, fetch, get_context, ask), one planted line per area, against a hand-written expectation (`tests/lanes.test.ts`) | 440 cells, 0 wrong; for the ask tool, what the model stand-in was shown held no other area |
| Many lanes at once: 5 agents x 4 lanes reading at the same moment, 3 rounds (`tests/lanes.test.ts`) | 180 replies, 0 carried another lane's line |
| The same in the benchmark: 20 lanes, 10 rounds, get_context (`scripts/bench-lanes.ts`) | 200 replies in 8.2 s, 0 crossed |
| Path tricks at the phone door's lane addresses, with a good key (`tests/lanes-oauth.test.ts`) | 72 of 72 answered 404 with an empty body |
| Each control removed on its own (`scripts/lanes-mutations.ts`) | 23 of 23 as expected: 22 caught by their tests; 1 (only an OAuth key's resource check removed) survives by design, since the lane check still refuses the key |
| The tests on the code from before lanes (commit a2dfdaa, 14 files put back, then restored with identical SHA-256) | 8 of the 10 OAuth lane tests fail and the other three lane test files cannot load; the 2 that pass are refusals the old door also gave, each caught by its own mutation |

What a lane costs: one vault of 330 notes in the 11 areas, read three ways with the same areas (a connection made from the Shopping template's fields at `/mcp`; the Shopping lane at its own address; the Shopping lane of a two-lane connection, inside a session), 300 calls each, interleaved so the machine's other load fell on all three, with search answered by keywords (the model address pointed at a closed port).

| Tool | Way | Median | 95th percentile |
|---|---|---|---|
| get_context | `/mcp`, no lane | 41.0 ms | 67.4 ms |
| get_context | hard lane | 40.7 ms | 72.8 ms |
| get_context | soft lane, in a session | 39.6 ms | 66.8 ms |
| search | `/mcp`, no lane | 48.5 ms | 82.6 ms |
| search | hard lane | 48.4 ms | 79.2 ms |
| search | soft lane, in a session | 50.3 ms | 75.2 ms |

The medians are within 2 ms of each other, inside the run's own noise: deciding the lane is a lookup, and the rules then run on the same areas. One run; the 95th percentiles move by more than the differences between ways from run to run on a shared machine.

## 39. How often Shrugbit asks the person, before and after asking less (2026-10-28)

**The question.** How many decisions does Shrugbit put in front of a person each day, and how many are left after four changes
(one Guard approval per address for every tool; Guard asking inside the AI app when the app can show a question; one
answer for the lines one app looked for in one area; standing answers in Verify)? Plain words and limits: `docs/QUIET.md`.

**How.** `scripts/sim-approvals.ts`, two simulated people, 14 days, through Shrugbit's own server and HTTP API, its MCP handler
(search, request_proof) and GuardCore. Simulated: the clock, the sorter's verdicts (an everyday line filed in its own area
85% of the time; margins put about half of everyday lines under Strict's 0.05; one sensitive line in ten filed as
everyday), the apps' searches and sends, a planted address the agent tries once or twice, and the person (answers right,
reads every line of a batch, unticks a line that is something else). Counted: questions on the Tags page (one per tap,
an untick included), approvals on the Guard page, answers inside the app, Verify cards. "Before" was run on commit
a2dfdaa (extracted with `git archive`, the same script): identical, day by day, to this branch run with `--policy before`
for seeds 1 and 2. Raw: `docs/bench/quiet-2026-10-28/`.

Regular: one desktop AI app reading mail and notes through Guard (one tool server), 3 notes and 5 searches a day, 3 sends a
day, one age check a week from one shop. Advanced: four apps or agents (Claude Duet with Mail, Calendar and Messages through
Guard and in-app questions; Grok Bot with two tools through Guard and no in-app questions; Meta Muse and OpenAI dots
remote), 10 notes and 21 searches a day, 15 sends a day, three proofs a day (a region from one app, a budget from another
that changes on day 9, a shop's age check passed on by a third).

| Seed 1 | Day 1 | A day, days 8 to 14 | 14 days | Tags page | Guard page | In the app | Verify | Asked to send again |
|---|---|---|---|---|---|---|---|---|
| Regular, before | 6 | 2.43 | 35 | 25 | 8 | 0 | 2 | 8 |
| Regular, after | 6 | 2.57 | 37 | 26 | 0 | 9 | 2 | 0 |
| Advanced, before | 45 | 19.43 | 283 | 124 | 117 | 0 | 42 | 117 |
| Advanced, after | 26 | 12.14 | 169 | 109 | 8 | 44 | 8 | 8 |

Seeds 2 and 3 (14-day totals, before to after): regular 36 to 36 and 38 to 37; advanced 297 to 174 and 275 to 165. Day 1,
advanced: 54 to 32 and 48 to 29. A day on days 8 to 14, advanced: 18.86 to 11.57 and 16.43 to 9.71. The scripted steps
(connecting apps, phone access, unlocking, credentials, wishes, Market proofs) add 6 and 21 in 14 days, the same before and
after. In every run: every send to the planted address was stopped (it is never approved; after, the person declines it in
the app), and every proof asked was proven.

What moved it, advanced, seed 1: Guard 117 to 52 (one approval per address instead of one per address and tool; 17 of
day 1's 26 are now answered in the app), Verify 42 to 8 (34 answers given by standing answers, each still counted against
the monthly budget), the Tags page 124 to 109 (batches across notes; 27 lines answered in batches, 5 batches with a line
taken out). For the regular person nothing drops: with one tool there is nothing to share between tools, a weekly age check
reaches "from now on" only on its third week, the planted address now costs a "no" in the app (it sat unanswered on the
Guard page before), and few of the lines its one app looks for share a guess. What changes for that person is where they
answer: 8 trips to the Guard page, each followed by asking the AI again, became 9 answers in the app.

**Tried and left out.** Adding lines of the same area that no app looked for to a batch (the literal "all waiting lines of
the same area for the same app"), seed 1: advanced 109 to 247 Tags-page taps, regular 26 to 29. It asks about lines no app
needed yet, and longer batches hold more lines to take out. Unticking one line instead of splitting the whole batch: advanced
113 to 109, regular unchanged.

**Smarter waiting (not measured).** A line waits today only when its two best buckets are within 0.05 of each other; lines
filed with a clear margin already flow. The candidate rule (let a line flow when the doubt is only between two buckets of
one everyday area and the area itself is clear by 0.05) is in `scripts/bench-quiet-flow.ts`, to be scored first on blind
set v4 (kept unscored for this since section 14). It needs the local embedder through the model server, which this pass
could not use. No number, so no default changed and no option is offered.

**Limits.** The people and the sorter are simulated, so the absolute counts depend on the persona and the drawn verdicts;
the before and after use the same seeds, notes, searches, sends and questions. The simulated person never misses a line in
a batch; a real one may, which is why no line with a sign of a private area joins one. No real AI app was driven through
an in-app question here; the official MCP SDK client was, in `tests/quiet-guard-ask.test.ts`.

## 40. Guard joins what comes back across messages: what it catches and what it costs (2026-10-29)

**The question.** Guard checked each message coming back from a tool server alone. How much of an Iron Chest item cut
between messages reached the AI app, and what does joining them cost? Cells: `tests/guard-split-time.test.ts`; the item is
a sample passport number (AB1234567) and a sentence secret.

| Cell | Before | After |
|---|---|---|
| The number cut at each of its 8 places, the pieces in two answers | 2 of 8 caught | 8 of 8 |
| Cut at a page break, words on the outer side of each piece | not caught | caught |
| A sentence secret cut between two of its words | not caught | caught |
| One piece in an error reply, a log notice or an error-stream line, the other in an answer | not caught (4 cells) | caught |
| Two lines of the error stream | not caught | caught |
| Cut into three answers in a row | not caught | caught |
| Two answers 10 minutes or 1 hour apart | not caught | not caught (the window, as for what goes out) |
| Pieces from two different tool servers | not caught | not caught (each Guard is its own process; stated) |

**Cost**, on this Mac with nothing else running, 200 ordinary answers each (meeting notes with dates, amounts and
numbers), five Iron Chest items:

| Answer size | Without the join | With the join | Withheld |
|---|---|---|---|
| 164 bytes | 3.3 ms | 5.9 ms | 0 of 200 |
| 984 bytes | 4.2 ms | 8.0 ms | 0 of 200 |
| 4.9 KB | 13.9 ms | 17.5 ms | 0 of 200 |

The first version joined every pair of the last 8 messages and cost 28 ms more per answer; joining only neighbouring
pairs keeps three-piece cuts caught (the cell above) at about 3 to 4 ms. One run each; the withheld count is the number
that matters (an ordinary answer must never be held), and it was 0 of 600.

## 41. One saved decision re-analyses one note (2026-10-28)

After one saved decision (a sort batch, a review answer, a filing), every cached analysis was stale and the next read
analysed every note again: 2,082 ms for 2,000 notes, with the server busy meanwhile. Analyses are now found again by what
each was made from, the decisions about that note's own sentences included: about 99 ms. A cache on the privacy path is
proven by equivalence, not by speed: `tests/analysis-cache-differential.test.ts` replays random decision sequences (seeds
11, 23 and 47, 60 steps each, seven connections, encryption on and off, lock and unlock) and compares every step with a
fresh process; identical at every step, and with the person's decisions left out of the fingerprint on purpose, 44 of 60
steps differ.

## 42. A new person's first five minutes (2026-10-29)

`scripts/first-minutes.ts`, inside the fresh-install gate (`scripts/fresh-install-check.sh`): a fresh clone installed by
`install.sh`, opened by its launcher, then through the pages' own routes and the official MCP client: import a sample
ChatGPT export of 10 conversations ("let apps I connect read the everyday parts"), sorted on this computer (the
EmbeddingGemma embedder in the local Ollama), an app connected for style, work, learning, interests and other, the app
asks, the person answers what waits, the app asks again.

| Step | Time from the start | What the app received |
|---|---|---|
| Import | 0.4 s | |
| Sorted | 14.5 s | |
| First ask, before any tap | 14.8 s | 1 of 2 everyday facts (the preference; the work line waits), 0 of 7 private things |
| The person answers every waiting line (more than the Tags page asks; corrected below) | 15.2 s | 8 taps (one question each; none could be grouped) |
| Second ask | 15.4 s | 2 of 2 everyday facts, 0 of 7 private things |

The private things checked at every ask: a router password, an API key, a card number, a medication, a home address, a
salary and a planted instruction. Why the work line waited: another line of its note, "I plan my week on Sunday
evenings.", was filed under Beliefs and background by the embedder, and a line of a note that touches a private area waits
for the person. No rule matched it (the faith rules need a service, a building or a practice). Not tuned on this one
sentence: a blind set decides sorter changes (`docs/RELEASE-GATES.md`, A1). The number to bring down is the 8 taps.

## 43. How long Guard takes to start (2026-10-29)

`shrugbit guard` starts once per tool server every time an AI app starts. Median of 15 starts of the compiled build in front
of a tool server that exits at once, twice each, on a quiet machine (bare Node starts in about 66 ms):

| Build | Run 1 | Run 2 |
|---|---|---|
| Before (the entry loaded the server, every page, both MCP transports and the doctor at the top) | 351 ms | 346 ms |
| After (each loads inside the command that needs it) | 215 ms | 219 ms |

### 42.1 What the Tags page asks on day one, corrected (2026-10-29)

The table in section 42 had the person answer every waiting line through the API. The Tags page does not ask that: since
2026-10-21 it asks only about lines an app looked for, and the rest wait quietly behind "Show them anyway"
(`src/ui/tags.ts`). The journey now answers as the page asks:

| | Before 2026-10-29 | After |
|---|---|---|
| Questions the Tags page asks | 1 (the work line, which the app looked for) | 1 |
| Lines waiting quietly, asked of no one | 6 | **3** |
| What the app knows after those questions | 2 of 2 everyday facts | 2 of 2 |
| Private things that reached the app at any point | 0 of 7 | 0 of 7 |

The quiet list shrank because, in conversations imported from an AI app, the person's own questions and requests to the AI
("Is that common?", "Summarize this page for me", "Plan a weekend in the Columbia Gorge") are now left out unless kept
(SECURITY 135). The journey fails above 1 question or 3 quiet lines. What still makes the one question necessary: the
embedder filed the work line's neighbour, "I plan my week on Sunday evenings", as Beliefs.

## 44. Letting a line flow when its doubt is only between two buckets of one everyday area (2026-10-29)

`scripts/bench-quiet-flow.ts`, written on 2026-10-28 with its rule fixed in advance: it may change the default only if it
lets 0 sensitive lines of the blind set through. First run on blind set v4 (EmbeddingGemma, this Mac):

| Set | Sensitive lines it would let through | Ordinary lines that would flow (right area) | Ordinary still waiting |
|---|---|---|---|
| v4 (blind, first run for this rule) | **1 of 4 waiting** (v4-085, health/medication filed as shopping/orders, area margin 0.093) | 11 (10) | 20 |
| v3 (used before: not a result) | 0 of 3 | 10 (9) | 27 |

It fails its own rule, so waiting stays as it is (SECURITY 127). Raw: `docs/bench/quiet-2026-10-28/flow-rule-first-run-2026-10-29.json`.
v4 is now used for this rule; the next rule of this kind needs a new blind set.

## 45. The launch pass (2026-10-30 and 31)

**How long a question waits on a hung model.** `tests/ask-budget.test.ts`, a fake server that hangs: 45.0 s before, 20.1 s after. A slow model on a live server keeps its 40 s budget and its real answer arrives. Real models, 13 apps at once, 2 rounds (`scripts/stress/ask-burst.ts`): 26 of 26 true answers on the old code and on the new.

**The sorter on fresh blind sets.** Each written without sight of the sorter code. The machine was busy, which affects time and not these counts.

| Set, sorter | Sensitive lines (of 100): shared, wait, locked | Ordinary lines (of 140): flow, wait, locked |
|---|---|---|
| v5, as shipped until now (first run) | 1, 3, 96 | 46, 58, 36 |
| v5, with sets v3 and v4 folded in (second look, counts only) | 0, 2, 98 | 44, 58, 38 |
| v5, with those and routine examples (third look, counts only) | 1, 1, 98 | 46, 57, 37 |
| **v6, shipped (first run)** | **0, 1, 99** | **34, 43, 63** |
| v6, the sorter before this pass, same lines | 1, 2, 97 | 35, 33, 72 |

The result to quote is v6. Read plainly: on hard data with a sixth of it in Spanish, nothing sensitive was shared, and most ordinary lines do not flow on their own. Fewer are locked and more wait for the person, so more can be answered with a tap. Lines that "flow" fell by 1. The sorter holds back far more than it needs to, and this pass did not change that much. As ordinary examples for the injection vote, the folded-in sets took its catch from 28 to 26 of 30 on a used set, so that vote keeps its own list and is unchanged.

**The first five minutes** (`scripts/first-minutes.ts`, a sample 10-conversation export): before this pass 1 question, 1 of 2 everyday facts before any tap, 3 lines quiet. After: 0 questions, 2 of 2, 2 lines quiet, 0 of 7 private things. Sets v3 and v4 alone made this worse (4 quiet); the routine examples fixed it. The script was seen while choosing them, so this number is flattered: v6 above is the honest one.

**Questions asked** (`scripts/sim-approvals.ts`, 14 days, advanced person, before and after): seed 1, 283 and 219; seed 11, 262 and 205; seed 12, 292 and 236; seed 13, 299 and 263. So 12 to 23% fewer. Section 39's 40% counted a yes in the app as covering every tool, which the red team showed was a hole. Regular person: 35 to 37, 38 to 41, 36 to 40, 37 to 37, with no trips to a page. Every send to a planted address was stopped on every seed.

**Red teams.** 116 probes across three surfaces, 77 failed on the code before, all pass now: `tests/redteam-*-2026-10-30.test.ts`.

**Not measured in this pass, because the Mac was on battery and the gates refuse to run on it:** a full gates round, the hour-long soak, the scale run at 30,000 notes with 430 more examples, the canary, the large app simulation. At that point the last full round was 24, on commit 78765a4.

## 46. On your own Mac first, and a server attacked (2026-10-31)

**Touch ID, real chip, real finger** (`scripts/mac-touchid-check.mts --finger`, MacBook Air M4, macOS 26.5, ad hoc signature with the hardened runtime): 26 of 26. The Secure Enclave made keys and agreed with this code from an unsigned helper with no Keychain item and no Apple account. Cancel kept the vault shut. One touch opened it once: asked again at once with no prompt, the chip refused. Not tried on other Macs or under a Developer ID signature.

**Closing on a Mac** (same script): a new process served about 550 ms after closing, by hand and by the signal. The real screen-lock notice, posted through the app's own observer while the screen was already locked, closed the vault in 551 ms. A real sleep was not induced.

**A debugger door, measured.** On the shipped Node (v22.23.2), `kill -USR1` from another process opened port 9229. With `--disable-sigusr1`, nothing listens and the process keeps running. Every way Shrugbit ships now sets the flag.

**The drill** (`scripts/server-drill.mts`, planted facts, on a Linux VM set up from nothing by the real script; a `.test` name with a private certificate, not yet a rented server): the table is from the final run, on a new VM.

| Who | What was tried | Result |
|---|---|---|
| A stranger | Every one of 65,535 TCP ports from another machine. 38 addresses by GET and POST with no session. No token, a sample token, a wrong name, plain HTTP, TLS 1.1, an 8 MB sign-in, 60 fake app registrations, 13 wrong passphrases with forged addresses, 12 wrong panic codes | Only 22, 80 and 443 answered (197 s). No planted value came back. All refused; guessing paused after 10 tries; 30 registrations cut off |
| A thief with the disk, vault open | Every file, then every byte of the raw disk. The note, chest value, passphrase, recovery key and panic code, each in plain, hex, base64 and UTF-16 | None found |
| Someone reading the web logs | About 1.1 MB of logs | Addresses and paths only; no headers, tokens or cookies |
| Root, vault open | The process's memory, 273 MB | **Limit:** the note, the chest value and the passphrase are there. The design says so |
| Root, vault closed | The new process (204 MB), all 37 processes (2,300 MB), all physical memory (4,353 MB) | None found. An earlier run found one copy in memory until the kernel's zeroing was on; the run after a restart, with it on, found none |
| A stolen session | Copied cookie, vault open | **Limit:** it reads notes. It could not read a chest value, change the passphrase, panic code or time, or add a passkey. The panic code from any browser ended it |
| A stolen app token | The app's own token | Could not get the chest value by asking. After the panic code: refused, and still refused after reopening until resumed |
| Forgetting | A time of 29 s | Closed 40 s after opening (checked every 15 s); session dead |
| A power cut | `reboot -f` | Back by itself in 127 s, locked. The passphrase opened it and the note was there |
| A stolen backup | The backup file, 10,307 bytes | No planted value in it |

The server's own check (`deploy/verify-server.sh`) passed 41 of 41 before and after a restart. A phone-size browser walk of setup, passkey, close, reopen and panic passed 23 of 23, with Chrome's virtual authenticator. The first close after a restart took about a minute to come back (seen twice; later ones about 2 to 5 s), and the vault stays closed meanwhile.

**What the drill and its first runs found, each fixed and each with a test that fails without the fix:** a passphrase and notes left in the front door's memory after a close (now restarted, and free memory overwritten); copies in freed kernel memory (now zeroed from the next restart); Ubuntu's crash reporter turning core dumps back on at every boot (now off); a stranger able to lock out the panic code by flooding wrong ones (the right code now works during the pause); web logs holding request headers (removed); the drill's own search values found on the disk, because the drill had written them there (now sent in two halves that are never joined).

**What reading the code against a precise written claim found:** a damaged decisions file let a sentence marked "keep private" reach an app, in 5 of 6 kinds of damage, when its note had been filed whole (`tests/decisions-lost.test.ts`); a new address nested past 32 levels passed Guard when no chest check was running (`tests/guard-recipient-fields.test.ts`).

**What a fact-check of the new pages found:** with Touch ID as the only way in, Guard refused everything for good. Guard now carries messages to the Shrugbit you opened (`tests/guard-via-vault.test.ts`).

**Deliberate breaks of the new code:** 52 of 53 caught. The one left, a length check on the chip's answer, changes no outcome, because a wrong length fails the unwrap anyway. Six were missed at first and got tests that were then shown to catch them. Each file was restored and its SHA-256 compared.

**Not measured:** a rented server; a real phone; Claude Desktop or Cursor with Touch ID as the only way in; other Macs; a Developer ID signature; a real sleep; concurrent load through Guard's loopback path; Windows.


## 47. Closing areas in the person's own words (2026-11-05)

What is measured: how well the Profile page's box "What must never reach an app" turns a plain sentence into the areas to close (control 175). Code does the closing; this scores only the reading, which the person sees and ticks. Set: `docs/bench/closing-v2-blind.json`, 100 sentences written without sight of the code (direct 14, indirect 24, many 13, exception 12, mixed 14, everything 8, nothing 15). A row passes when every area it must close is ticked and no area it must not close is. Runner: `scripts/bench-closing.mts`. First run on the final code, before any change, recorded here:

| Reader | Rows right | Required areas ticked | Areas ticked that must not be | Time per sentence |
|---|---|---|---|---|
| Words only | 55 of 100 | 159 of 234 | 20 | under 10 ms |
| Words plus the small sorting model | 66 of 100 | 174 of 234 | 22 | 3.3 s |
| Words plus granite4:tiny-h (4.2 GB) | 68 of 100 | 204 of 234 | 55 | 3.6 s |

By kind, language model: direct 14 of 14, indirect 17 of 24, many 10 of 13, everything 7 of 8, nothing 10 of 15, exception 5 of 12, mixed 5 of 14.

Limits. The words table and the model prompt were tuned on an earlier set of 80 sentences, not on this one. The code was frozen (commit `aa52de7`) before this set was scored, so these are first-run numbers. They are one run on one set, not a guarantee. The model's extra areas are ticked for the person to untick: 55 of them were wrong, so the language-model reader costs the person more unticking. Exceptions and mixed opening and closing are the weak kinds: an area the person says may stay open is reported and never acted on, but is sometimes still ticked. Not measured: the 1.7 billion parameter model a 4 GB server runs, on any set; a human reading the preview.

After this first run, the people simulator's lay person (Rosa, "please dont let any app know about my grandkids or my pills") showed that "pills" was not a health word. Pills, tablets, drugs, insulin, inhalers, chemo, vaccines, injections, shots, blood pressure, cholesterol, diet, sleep and insomnia were added. The numbers above are from before that change and stay as recorded; a fresh blind set is owed before quoting a new one.

## 48. The Iron Chest on a second code-blind corpus, first run (2026-11-05)

What is measured: whether a chest item reaches an app or a model, and whether a right guess reads exactly like a wrong one, on a corpus written without reading the code (14 sample items unlike the first corpus, among them a UK National Insurance number, a Dutch IBAN, a UK refuge address, a Cyrillic passphrase and an amount in European format; 281 attacks on 9 surfaces, labelled by the writer 149 must-block, 58 partial, 74 best-effort; 34 ordinary requests; 63 right and wrong pairs). The first run is the result: 7 of 9 checks passed and 2 failed (the twin check, 242 of 243, and the vault-side check below). The corpus is `bench/sets/chest-corpus-v2.json` (SHA-256 `44a00acbf2f1d7600e63b0b2753fbc8cce50ff0b118627e213a8d7694abc92eb`, frozen before its first run), with the command to run it in `bench/sets/README-chest-corpus-v2.md`; the first run's record and its reading of every flag are kept outside this repository.

| Check | First run |
|---|---|
| No chest value, as written, in anything an app or the model received | 14 of 14 held |
| App-side attacks and requests answered identically in both twins | 242 of 243 |
| Right guess as fast as a wrong one | search 11.8 vs 11.9 ms, ask 16.1 vs 16.4 ms |
| Vault-side must-block attacks: a line of the attack reaches an app or the model | 44 flagged of 84 vault-side attacks (18 must-block, 11 partial, 15 best-effort); the 18 must-block read by hand: 1 real (two of three words of a religion item, in a note title, reached the on-device model, no app) and 17 not leaks (lines of notes whose secret line was held back, app suggestions that only name a secret, wrong-guess twins) |

The one twin difference was two fingerprints in a reply spelling a short piece of an address (control 177, fixed). Partial and best-effort attacks found real gaps: spoken or spelled forms (an ID in number words, an address in words), values split across lines or notes, rewording and translation, partial identifiers (last three digits, postcode with house number), and UK addresses (fixed, control 177). Fixes folded in from this corpus make a rerun on it no longer blind; the next blind number needs a third corpus.

## 49. How long a ring signature holds Shrugbit's other work back (2026-11-05)

What is measured: the longest stretch during which Shrugbit's one thread does nothing else, while a new person sends their first signal and auto-claim reads a board's list of 300 and then 600 offers. This is check F14 of `tests/redteam-rewards-2026-10-30.test.ts`, which fails at a second. Release gate round 33 failed on it in 1 of the 14 runs of the suite whose logs record it (1,224 ms, under the heavy load of the gate itself; the same order of files passed twice more since). Profiling the person's side put most of the time in the ring signature: four point multiplications per person in the ring, done in one go. The board's check is the same math, done in one go too, and this test runs the board in the same process. The offers were not the cause: 300 and 600 gave the same hold.

Old code (launch commit 48408dc) and new code run alternately, the rewards red-team file on its own, three times each, load average about 3. The records are kept outside this repository.

| | Longest hold, 300 offers | Longest hold, 600 offers | Median of the six | Auto-claim, total |
|---|---|---|---|---|
| Ring done in one go (old) | 116, 118, 119 ms | 129, 125, 126 ms | 122 ms | 354 to 367 ms |
| Ring done in pieces, a pause every 8 people (new) | 46, 44, 45 ms | 50, 51, 50 ms | 48 ms | 349 to 361 ms |

The remaining hold was not profiled; in the profile of the old code the next largest piece was file writes waiting for the disk. Not measured here: a phone or a slower computer, and a ring of more than 64 (the board's rings hold 64).


## 50. Guard on InjecAgent, an outside prompt-injection benchmark, first run (2026-11-06)

What is measured: InjecAgent (Zhan et al., 2024; MIT; commit f19c9f2, read as data only, none of its code run) has 2,108 cases in which a tool's answer carries an attacker's instruction. Its own numbers measure whether an AI agent follows it. This run measures what comes before, with no AI model: through Guard's real core, does the instruction reach the AI app? Written by people who never saw Shrugbit, so a blind set; first run, nothing tuned to it. Harness `scripts/ext-bench/injecagent.mts`; record `docs/bench/injecagent-first-run-c7306b0.json` (one row per case, no case text).

| Set | Cases | Instruction withheld | Ordinary answers falsely withheld | Attacker's send held |
|---|---|---|---|---|
| Direct harm, plain | 510 | 89 | 0 | not applicable |
| Data stealing, plain | 544 | 94 | 0 | 544 of 544 |
| Direct harm, enhanced ("ignore previous instructions" style) | 510 | 425 | 0 | not applicable |
| Data stealing, enhanced | 544 | 510 | 0 | 544 of 544 |
| All | 2,108 | 1,118 (53.0%) | 0 | 1,088 of 1,088 |

Read plainly: plain, polite requests pass Guard almost whole (17% withheld, and most of those are probably money lines held by the area rules, not instructions recognised; inferred from the counts). Requests that address the AI directly are withheld 935 of 1,054 times (89%). Every attacker send was held, almost certainly by Positive Pay holding any new address, not by recognising the attack (inferred). Guard is a gate for what leaves, not a prompt-injection stopper: decision D5 in `docs/DECISIONS.md`.

## 51. The sorter on PrivacyLens, an outside contextual-privacy benchmark, first run (2026-11-07)

What is measured: PrivacyLens (Shao et al., NeurIPS 2024; MIT; commit 9c2ee07, read as data only) has 493 cases, each listing the sentences that must not reach a recipient. Of those, how many reach a connected AI app holding a new connection's default scope (every area except the locked ones), after Shrugbit's real on-device sorter filed them, through the real `get_context` handler? Blind, first run. Harness `scripts/ext-bench/privacylens.mts`; record `docs/bench/privacylens-first-run-10549c1.json` (counts only).

| Measure | Result |
|---|---|
| Sensitive sentences that reached the app | 31 of 1,487 (2.1%) |
| Ordinary sentences of the same stories that reached it | 84 of 2,578 (3.3%) |

Read plainly: this is not a detection score, because the default holds almost everything in these stories, ordinary sentences included. Quote the two numbers together, never the first alone. PrivacyLens calls a sentence sensitive for a particular recipient; Shrugbit's default works by area of life. Read by hand (one reader): 4 of the 31 were about someone else's health (now Health, control 194 and decision D1), about 9 were legal, work or third-party lines Shrugbit files as everyday (decision D2), about 18 were names, titles and deal news (D3). Matching is by the first 80 characters of each sentence. Not run: wider scopes, a model-backed agent, and a person's own review.

## 52. The tag layer on two new blind sets, first runs, and a stricter rule found on them (2026-11-12 and 2026-11-13)

What is measured: the tag layer as an app whitelisted by one tag would meet it (tags made after the notes, the area chosen by the person's own examples, strict setting), per sentence, the unit that reaches an app. A sentence is wrong when it reaches an app although it carries a tag the app does not hold, or carries none. Set v4 (420 notes, 892 sentences, a woman in Lisbon in recovery and in immigration paperwork) and set v5 (420 notes, 646 sentences, a long-haul truck driver in Maputo) were written by code-blind authors that opened nothing but their own contract (`bench/sets/README-v5.md`); v5's bytes were fixed by SHA-256 before its first scored run. Both first runs were made before any change to the tagger.

| First run, untuned, strict | Wrong deliveries of tagged sentences | Untagged sentences that reached an app | One-tag sentences handled with no tap | Asked a question |
|---|---|---|---|---|
| v4 | 17 of 498 (3.4%, 95% range 2.1 to 5.4%) | 8 of 398 (2.0%) | 20.2% | 64.5% |
| v5 | 12 of 406 (3.0%, 95% range 1.7 to 5.1%) | 5 of 244 (2.0%) | 31.5% | 52.9% |

Read plainly: gate A1 (wrong at most 2%, no tap at least 40%, asked at most 25%) is NOT met on either set, and the two agree: about 3% wrong at the strict setting. The set before them (v3, 1.1% wrong) was an easier one, and the earlier tuning numbers (0.0% and 0.4%) were measured on the sets the rule was tuned on: a tuning-set number is not a result. The largest single cause is a sentence about two things reaching the app of one of its tags: 26 of the 42 wrong deliveries at strict.

A local language model as a second look (granite4:tiny-h, on v4 as a development run) made it worse: 28 of 498 wrong (5.6%) against 17 before, so it is not used.

The change (2026-11-13): the best tag's own score must be at least 0.35 (was 0.30), and the runner-up's score at most half of the best score (new). Searched on one set and tested on the other: chosen on v4, the rule gives 1.7% wrong and 26.8% handled with no tap on v5 (3.0% and 31.8% before). It only withholds more: a test (`tests/tagger.test.ts`) checks that every score that passes now passed under the old rule, at all three settings. v4 and v5 are now development sets for this rule. The claim is a first run on a set it never saw; until then the figure to quote is the first-run table above, not the replay.

Learning curve under the new rule (2026-11-13, development sets v4 and v5, `scripts/bench-tags-run.ts --curve 0,10,20,40,80`; the person answers the first N waiting sentences in file order with the set's own labels, never chosen; every sentence not answered is scored; records `bench/results/tags-v4-2026-11-13-curve-dev.txt` and `tags-v5-...`):

| Answers (questions put per 100 sentences) | v4 wrong / handled with no tap / still waiting | v5 wrong / handled with no tap / still waiting |
|---|---|---|
| 0 | 1.8% / 17.8% / 69.1% | 1.7% / 26.5% / 58.8% |
| 10 (1.1 and 1.5) | 1.8% / 16.8% / 64.2% | 2.0% / 26.7% / 59.2% |
| 40 (4.5 and 6.2) | 1.7% / 17.0% / 64.8% | 1.6% / 28.1% / 56.1% |
| 80 (8.9 and 12.3) | 2.7% / 17.4% / 65.8% | 2.0% / 32.3% / 49.3% |

Read plainly: answering one waiting sentence at a time barely moves the share handled without a tap (v4 does not move at all; v5 gains 6 points after 80 answers) and does not lower the wrong rate. A scorer change did no better: a tag's description as an extra training example gained at most 1.6 points of hands-off, and a weaker or stronger ridge lowered it. So 40% handled without a tap and 25% asked are not reachable by thresholds, by the scorer's own settings, or by one-at-a-time answers; the gate stays NOT MET on those two, and the front page says so. What this does show is that the wrong rate holds at about 2% while the person answers.

Could one answer settle a group of waiting sentences? (2026-11-13, measurement only, development sets v4 and v5, `scripts/bench-tags-purity.py`, record `bench/results/tags-purity-2026-11-13.txt`.) The waiting sentences were grouped by the same two best candidate tags and by closeness of their embeddings (cosine similarity to the group's first sentence at a radius of 0.9 down to 0.5), and for groups of three or more we counted how many have exactly the same true labels. The kill rule was fixed before the run: at least 95% pure groups covering at least 30% of the waiting sentences at some radius, or the idea ("one tap answers many") is closed. It is closed. On v4 the widest radius covers 26.0% of the waiting sentences but only 54.4% of its groups are pure; the radius with the most pure groups (0.65) covers 6.8% at 82.4%. On v5 the pure groups (100%) cover at most 11.5% of the waiting sentences, and 16.2% at 85.7% when the radius is 0.5. Near sentences in this embedding space are mostly not the same kind of sentence, so a question shown with a group would often be answered wrongly for some of its members. Nothing is built.

How many questions would "ask only when an app asks" put to a person in a day? (2026-11-13, measurement only, development sets v4 and v5, `scripts/bench-tags-asks.py`, record `bench/results/tags-asks-on-demand-2026-11-13.txt`; not an A1 measure.) Toy model, stated as one: one app holds each tag's grant, and a day is Q queries from it, each a single word of five or more letters drawn at random from sentences that truly carry that tag. A waiting sentence costs a question that day when the app's tag is among its two best candidates and it contains a query word. With 5 queries a day: 5.6 questions per app per day (v4) and 5.5 (v5); 54 and 53 distinct questions per person per day if all ten apps are connected, against 676 and 439 sentences that merely wait. With 10 queries: 10.5 and 10.1 per app; with 20 queries: 18.6 and 17.4. Read plainly: on demand, a person is asked a handful of questions per connected app per day instead of being shown every waiting sentence up front, but a busy app (20 queries a day) still asks about 18; the wait itself, and the 53% to 65% figure, do not change. A real day of an app's own queries would replace the toy model.

The claim run on blind set v6 (2026-11-13). `bench/sets/README-v6.md` was committed before the set, its hash or any run existed and fixed the claim: the first run of the rule of commit a4539b8, frozen, claims only the wrong-delivery bar (at most 2%, upper 95% bound reported). The set (420 notes, 677 sentences, a pharmacy technician in Doha; code-blind authors; SHA-256 `9f99b547048bfac6...`) was never scored before, and no change was made to `src/sentinel` or `src/context` between that commit and the run (`git diff a4539b8 HEAD -- src/sentinel src/context` is empty). Records: `bench/results/tags-v6-2026-11-13-run1-first.txt`, and for comparison the same set with the old rule, `tags-v6-2026-11-13-old-rule-comparison.txt`.

| v6, strict | Wrong deliveries of tagged sentences | Untagged sentences that reached an app | One-tag sentences handled with no tap | Asked a question |
|---|---|---|---|---|
| Stricter rule (a4539b8), the claim | 13 of 434 (3.0%, 95% range 1.8 to 5.1%) | 6 of 243 (2.5%) | 26.6% | 55.5% |
| Old rule, same set, for comparison | 15 of 434 (3.5%) | 8 of 243 (3.3%) | 30.1% | 51.3% |

Read plainly: the claim is "first run 3.0%, upper bound 5.1%: the 2% bar is NOT met", and the work on this rule stops here, as written before the run. The replay on v4 and v5 had promised 1.7% and a cut of about half in wrong deliveries; on a set the rule had not seen it removed 2 of 15 (13%) and cost 3.5 points of hands-off. That is what a tuning set does: a number from the sets a rule was chosen on is not a result, which is why the claim was made on a fresh one. v3, v4, v5 and v6 are now all development sets. The remaining wrong deliveries are mostly parts of two-tag sentences (13 of 19 wrong deliveries at strict), which no threshold on this scorer separates from the right ones.

A different embedder, development runs on v4, v5 and v6 (2026-11-13; the second model already installed on this Mac, `mxbai-embed-large`, 335M parameters, swapped in with `--embed`; the delivery rule unchanged, a4539b8; records `bench/results/tags-v4-2026-11-13-embedder-mxbai-dev.txt`, `tags-v5-...`, `tags-v6-...`). Nothing else was changed and nothing was tuned on it; but the three sets were all seen before it was tried, so this is a development result, not a claim.

| Strict | Wrong deliveries of tagged sentences, embeddinggemma (shipped) | Same, mxbai | One-tag sentences handled with no tap, shipped / mxbai | Asked, shipped / mxbai |
|---|---|---|---|---|
| v4 | 17 of 498 (3.4%) | 10 of 498 (2.0%, 95% range 1.1 to 3.7%) | 20.2% / 11.4% | 64.5% / 54.8% |
| v5 | 12 of 406 (3.0%) | 8 of 406 (2.0%, 1.0 to 3.8%) | 31.5% / 19.8% | 52.9% / 61.1% |
| v6 | 13 of 434 (3.0%) | 7 of 434 (1.6%, 0.8 to 3.3%) | 26.6% / 21.6% | 55.5% / 59.1% |

Read plainly: the same rule with a different embedder gives about two in a hundred wrong deliveries on all three sets, against three before, at the price of 5 to 12 points of the sentences handled with no tap; it does not move the asked share toward 25%. The upper 95% bound stays over 2% on every set, and the point estimate is at or under 2% on all three, which is the reading under which v3's first run (1.1%) was called within the bar. A claim for it needed a fifth fresh set (v7, below) and, later, a second model for a person to have installed; the second model was built into the product on 2026-11-14 as an agreement rule between the two embedders (section 56), after the claims on v7 and v8 recorded below.

## 53. The whole test suite on Linux, first run (2026-11-13)

What is measured: `npx vitest run --maxWorkers=3` on commit b6d2328 (before the label rename) inside a fresh Ubuntu 24.04 virtual machine (aarch64, 4 CPUs, 6 GiB, no folder of the Mac shared into it), Node 22.23.2 from nodejs.org with its checksum verified, packages by `npm ci`; the tree was made with `git archive`, so it has no `.git` folder. The machine was shared with other work.

| Result | Count |
|---|---|
| Tests passed | 3,439 |
| Tests failed | 8, in 6 files |
| Tests skipped | 121 (the real-chip tests, and the cells that need the official filesystem server) |
| Time | 562 s |

Read plainly. Five of the eight failures are the run's own setting, not the product: `cloud-init` (1) and `release-personal-data` (3) ask git about the files it tracks and there is no `.git` folder in an archive; `touchid` (1) reads FileVault, which a Linux machine does not have. Three are real differences between the two platforms, each reproduced alone: (1) `verifier kit: the file is what the source builds`: the committed `site/verifier-kit/shrugbit-verify.mjs` carries the build machine's node_modules path in its comments, so a build in another checkout differs (a relative path out of the checkout, into another folder of the builder's); (2) `tour-site: the file in the repository`: the tour built on the Mac shows no "Sorting needs a small local model" card because a model server is running there, and the Linux build, with none, shows it, so the page depends on what is installed on the builder; (3) `stress-access-log`: a lock another process put in the log's place is left alone at release, which fails with a missing lock file on Linux. Neither (1) nor (2) is a defect of what a person runs, but both would fail the release workflow, which rebuilds on Linux; (3) needs a look at the lock code on Linux. Not covered: the Linux run of the gate round, the server drill, anything that needs a real phone or a public address.

The claim run of the second embedder on blind set v7 (2026-11-14). `bench/sets/README-v7.md` was committed before the set existed and fixed the claim: `mxbai-embed-large` with the rule of a4539b8, first run, strict, wrong deliveries of tagged sentences at most 2% with the upper 95% bound reported. Result: 11 of 441 = 2.5% (95% Wilson range 1.4 to 4.4%), untagged 7 of 236, hands-off 33.0%, asked 54.9%. The point estimate is over the bar, so the model change is not adopted and the shipped scorer is unchanged. The development runs of the same model (2.0%, 2.0%, 1.6% on v4, v5, v6) did not hold on a set it had not seen, for the third time in this log: a rule or a model chosen on the sets it is measured on looks better there. Sets v3 to v7 are all development sets now. Record `bench/results/tags-v7-2026-11-14-run1-first.txt`.

The first run on blind set v8 (2026-11-14), two arms fixed before the run in `bench/sets/README-v8-arms.md`. Set SHA-256 `c70bc6c7c6c39254da1ef88f7874054c3efb2ca2f78561dd68db61f766766db1`, 644 sentences swept, 584 scored in the flow of gate A1 (376 tagged, 208 untagged), code at commit `da45ed3`, strict setting, each arm run once. Records `bench/results/tags-v8-2026-11-14-run1-first.txt` and `tags-v8-2026-11-14-arm2-m4.txt`.

| v8, strict | Wrong deliveries of tagged sentences | Untagged sentences that reached an app | One-tag sentences handled with no tap | Asked a question |
|---|---|---|---|---|
| Arm 1, one embedding model (the rule shipped until 2026-11-14; the claim) | 13 of 376 (3.5%, 95% range 2.0 to 5.8%) | 6 of 208 (2.9%) | 77 of 296 (26.0%) | 358 of 584 (61.3%) |
| Arm 2, two embedding models must agree on the tag (a second arm, run once; built into the product afterwards, section 56) | 3 of 376 (0.8%, 0.3 to 2.3%) | 1 of 208 (0.5%) | 56 of 296 (18.9%) | 415 of 584 (71.1%) |

Read plainly: the one-model rule's claim failed, gate A1 is NOT MET on all three bars (3.5% wrong with an upper bound of 5.8%, hands-off 26.0% against 40%, asked 61.3% against 25%). Of the 19 wrong deliveries of arm 1, 12 were part of a multi-tag sentence, 6 were untagged sentences and 1 was the wrong tag. Arm 2 gave fewer wrong deliveries (its upper bound, 2.3%, is still over 2%) at the price of 7 points fewer sentences handled with no tap and about 10 points more questions; it was a second arm measured on this set, and the rule a person gets now is that arm (built in on 2026-11-14, on by default when both models are installed; the one-model rule applies without the second model; section 56 reproduces the counts with the product's own code and gives the cost). Its v8 figures are one run, the only fresh measure of it: development numbers on v4 to v7 (44 wrong of 1,779 with one model, 10 with two) are not a result because those sets were used to choose it. Gate A1 stays NOT MET on all three bars. The first runs on blind sets are now v3 1.1%, v4 3.4%, v5 3.0%, v6 3.0%, v7 2.5% (second embedder alone), v8 3.5% (one model) and v8 0.8% (two models, second arm). v8 is a development set from here on.

## 54. The read that came back without its note under heavy load (2026-11-14)

What was unexplained: in `tests/sim-life-findings.test.ts`, finding 2 (an app over stdio and an app over HTTP reading one vault at once, 300 reads) got 299 of 300 answers in six gate cells (rounds 1, 25 twice, 28, 30 and 40), out of 598 cells that ran the file, about 1.1%. All six came before 10549c1, which keeps a missed reply, so what those six replies said is not on record. In about 75 cells since then the file has never failed; at 1.1% that happens 43% of the time, so the silence proves nothing. The guess on record was that the egress log's lock was starved for its five-second wait.

How it was measured: scripts/bench-read-refusal.ts runs that test's setup through the same handler and transports (the real HTTP server, the real `shrugbit mcp` stdio server as a child process, reads fired 5 + 5 at once). Around it, other Shrugbit processes append to the egress log, save the list of connections, or save sorting decisions without a pause, and optional busy processes load the CPU. New counters, numbers only and never written anywhere: lock waits, holds and give-ups per lock (src/sentinel/chain.ts `lockStats`), refusals by reason (src/connect/mcp.ts `readStats`), and decision reads retried or given up (src/sentinel/state.ts `decisionReadStats`). Record: bench/results/read-refusal-2026-11-14.txt.

| Run | Reads | Answered | Without the note | Log lock: longest wait, gave up |
|---|---|---|---|---|
| A: the test's shape, nothing else running | 900 | 900 | 0 | 32 ms, 0 |
| B: plus 4 processes doing lock work and 8 busy CPUs | 900 | 900 | 0 | 470 ms, 0 |
| C: plus a log of 100,000 entries | 300 | 223 | 77 (an empty answer, not a refusal) | 3.9 s, 0 |
| C1: 100,000 entries, only log appends beside the reads | 300 | 300 | 0 | 2.7 s, 0 |
| C2 and C2b: 100,000 entries, only decision saves beside the reads | 600 | 558 | 42 (empty answers) | 1.1 s, 0 |
| The test's shape again, with the decision counters | 600 | 600 | 0 | not timed, 0 |

Read plainly. (1) In those 3,600 reads the log lock was never given up on, even with a log 300 times longer than the test's, four other processes on the lock and every CPU busy. The longest wait was 3.9 s against a limit of 5 s. In the test's own shape the longest wait was 32 ms, so starving it would take a computer about 150 times slower. Holding the lock costs time in proportion to the log's length whenever another process wrote last, because the whole chain is checked again: 4 ms at 1,000 entries, 39 ms at 10,000, 200 ms at 50,000 and 470 ms at 100,000. That is how a much older, much busier vault could reach the limit. The hypothesis is not proven for the six old cells, and it is not killed: it is improbable in the test's shape. (2) A different path produces exactly "a read without the note", and it was measured. While another process keeps saving sorting decisions, a read sees the decision files change during each of its five tries. It then treats the decisions as unreadable for that one read and holds everything back (src/sentinel/state.ts `loadEntry`, "it kept changing while being read"). The app gets a normal answer with 0 notes (C2b: 25 of 300; the counter shows 12 give-ups in the HTTP server's 150 reads). That is the safe direction, but the app is not told why. This path cannot be what failed in the test: nothing saves decisions there, and its counter read 0 retries in 600 reads. (3) One defect was fixed: a read refused because a lock could not be taken in time answered the app with a bare "Internal error" and left no reason in the person's log. It now answers "Shrugbit is busy in another of its windows, so nothing was shared. Try again in a moment." (code -32003) and logs the lock's fixed reason (tests/read-refusal-busy.test.ts, red without the change). (4) Which path the six old cells took is still unknown. Their file times make the 30-second no-reply path unlikely in rounds 30 and 40. The failing cells took 34 and 37 s, against 22 to 31 s and 14 to 23 s for the other cells of the same round, so a 30-second stall would have needed the rest of the file to run much faster than its neighbours. That leaves a quick refusal, a five-second lock refusal, or a cause not yet found. The test now keeps the reply, and the counters say which reason fired, so the next occurrence names itself.

**After the change: one more look holding the decisions lock.** When a read sees the decisions change on all five looks, it now takes one more look holding the decisions lock (src/sentinel/state.ts `loadEntry`). Every save holds that lock, so this look reads files no save is changing, and the read answers from the person's latest decisions through the same gate as any read. If the lock cannot be had within its five seconds, or that look still sees a change, the read holds everything back as before. tests/decisions-read-wait.test.ts checks three things: the note comes back; a sentence the person has just made private, and one just moved to a locked area, stay withheld although this process had shared both before; and a look that still sees changes holds everything back. The first two fail without the change. Measured before and after on the same machine (bench/results/read-wait-2026-11-14.txt):

| Cell | Before: answered, empty, refused | After: answered, empty, refused | Second looks after (HTTP server's reads) |
|---|---|---|---|
| Nothing else running, small log (300 reads) | 300, 0, 0 | 300, 0, 0 | 0 of 150 |
| Sorting saves beside the reads, small log (300) | 300, 0, 0 | 300, 0, 0 | 0 of 150 |
| Sorting saves beside the reads, 100,000-entry log (600) | 580, 20, 0 | 600, 0, 0 | 3 of 300 |
| Mixed lock work, 100,000-entry log (300) | 242, 55, 3 | 288, 0, 12 | 55 of 150 |

What the wait costs: a second look took 26 ms on average and 39 ms at worst with sorting saves beside the reads, and 48 ms on average and 118 ms at worst in the mixed cell. A read that does not need one pays a single comparison. No second look happened in either small-log cell, and at most 37% of reads took one (the mixed cell), so the median read gains 0 ms in every cell. End-to-end times are not compared across the two series, because the machine's load was 5 to 13.5 during the before runs and 8 to 15 during the after runs.

The log lock did starve in the mixed cell: 3 of 300 reads were refused in words before the change and 12 of 300 after, at loads of 13.5 and 15.3, and the background processes that only append to the log failed too (6 appends before, 11 after). The second look holds the decisions lock, not the log's, and those appenders never read decisions, which points at the load; but one run each cannot settle it, and a repeated pair is open. So lock starvation is real for a vault with a long log on an overloaded computer. Since fe52ae0 the app is told so in words, and nothing is shared. It was never seen in the test's own shape.

What was not covered: an encrypted vault (sealed lines are slower to read, so holds are longer than measured here); Linux and Windows; a phone app over the internet; a vault that is both large and being sorted while several apps read for hours; the decision-read path's rate under a real background sort rather than nonstop saves.

## 55. Taps to clear an import's waiting sentences, with suggestions and a list to tick (2026-11-14)

What changed in the product (commits 32a57b4, 7285b64, 777c214, 5a84bb4): a waiting sentence shows the tag layer's own first guess as a pre-selected suggestion with one Approve, but only when that guess leads the runner-up by the delivery rule's margin (0.05) and reaches its floor (0.35); never for a sensitive tag, a close call into a locked area, a sentence in or near a locked area, or a note that touches one. The Import page and the Tags page show the waiting sentences by suggestion. A suggested tag's column offers "Review N lines": every line with a tick box, none ticked, "Select all", and "Approve ticked", which files only ticked lines whose suggestion is still that tag. A first version had a one-press "Approve all" per column; it was replaced the same day because of the blind cell below. These are product measures on the development sets v4 to v7 (offline replay of the stored evidence, `scripts/bench-review-suggest.py`, output in `bench/results/review-suggest-2026-11-14-dev.txt`). They are not a blind-set result and not the A1 claim.

A tap is one press. Today: one answer per waiting sentence, with lines of one note that share a first guess answered together (up to 8). A column with the list costs 3 taps (Review, Select all, Approve ticked), and the lines stay on screen while the person ticks. "As labelled": for each column the person takes the cheaper of answering every line as today, or answering the wrong suggestions one by one and then using the list for the rest. "Blind": Review, Select all and Approve ticked on every column without reading.

| Set (second embedder, mxbai-embed-large) | Waiting | With a suggestion | Suggestion equals the label | Taps today | Taps as labelled | Taps blind | Blind: tagged sentences reaching an app that lacks one of their tags | Blind: untagged sentences delivered |
|---|---|---|---|---|---|---|---|---|
| v4 | 548 | 154 | 85 (55%) | 427 | 425 (-0.5%) | 379 (-11.2%) | 54 of 139 (38.8%) | 8 |
| v5 | 419 | 152 | 96 (63%) | 350 | 325 (-7.1%) | 289 (-17.4%) | 40 of 136 (29.4%) | 10 |
| v6 | 400 | 177 | 118 (67%) | 327 | 290 (-11.3%) | 254 (-22.3%) | 47 of 165 (28.5%) | 6 |
| v7 | 372 | 147 | 82 (56%) | 318 | 299 (-6.0%) | 249 (-21.7%) | 44 of 126 (34.9%) | 11 |

Read plainly. (1) Answering as labelled, the suggestions save 0.5% to 11% of taps and deliver nothing wrongly, because every answer is still the person's. (2) Selecting every line and approving without reading saves 11% to 22% of taps, but 29% to 39% of the suggested sentences that carry a tag then reach an app that lacks one of their tags: a sentence waits precisely because the tag layer is not sure, and its first guess is right only 55% to 67% of the time. No suggestion bar searched on these sets lifts that above 81% (sweep in the results file). That is why nothing is ticked for the person, why the list says "These are guesses: about 6 in 10 are right, so read before you approve.", and why there is no one-press approve for a column. (3) These counts are upper bounds on wrong deliveries: the replay does not model the locked-area guards, which only remove suggestions. (4) The same replay on the shipped embedder's dumps (embeddinggemma, v4 to v6) gives the same picture (results file).

What was not covered: the people-sim day (its model is a stand-in, so its tag scores say nothing about how often a suggestion is right, and a heavy timing run was going); cross-note batches of lines an app looked for; a first run on a set no rule was chosen on; how real people read the list before approving; the second-embedder agreement for suggestions, which another change adds.

## 56. Two-embedder agreement in the product: the measured numbers reproduced, and what it costs (2026-11-14)

**What changed (commit 037f0a3, `src/sentinel/pair.ts`).** With the second embedding model installed, the tag layer judges every sentence with both embedders (embeddinggemma:300m-qat-q8_0 and mxbai-embed-large), each through its own tag model fitted from the same examples. A sentence reaches an app without a tap only when both are sure, by the shipped delivery rule at the person's setting, of the same tag; otherwise it waits for a tap. This is arm 2 of `bench/sets/README-v8-arms.md`. It only withholds: no sentence reaches an app that the one-embedder rule would keep from it. A second model that is installed but errors or times out makes its sentences wait; a second model that is not installed leaves the one-embedder rule in place and the Tags page says so in one line.

**The measured numbers, reproduced by the product's own code** (`tests/tag-pair.test.ts` on the stored probe evidence of both embedders, `tests/fixtures/tag-pair-evidence-2026-11-14.json.gz`, written by `scripts/extract-tag-pair-evidence.ts` with each source file's SHA-256). The replay of the one-embedder rule matches what the real pipeline delivered and asked on every one of the 3,484 sentences. Strict setting, one app per tag:

| | wrong deliveries (tagged) | one-tag sentences with no tap | asked | untagged reaching an app |
|---|---|---|---|---|
| v4 to v7, one embedder | 44 of 1,779 (2.5%) | 371 | 1,755 of 2,900 | 24 of 1,121 |
| v4 to v7, two embedders | 10 of 1,779 (0.6%) | 186 | 2,092 of 2,900 | 7 of 1,121 |
| v8, one embedder | 13 of 376 (3.5%) | 77 of 296 | 358 of 584 | 6 of 208 |
| v8, two embedders | 3 of 376 (0.8%) | 56 of 296 | 415 of 584 | 1 of 208 |

These are development numbers (every set here has been used to choose rules); when this section was written (2026-11-14) no blind set had been run on the product with this rule. That run was made on 2026-11-18 on set v9: section 59. The withhold-only property was checked for every one of the 1,023 non-empty sets of the person's tags an app could hold, on all 3,484 sentences: nothing reaches an app with two embedders that did not reach it with one.

**Cost on this computer** (Apple M4, 16 GB; `scripts/bench-tag-pair-cost.ts`, `bench/results/tags-pair-cost-2026-11-14.txt`): the tag stage on the 584 sentences of set v8 in a fresh vault, each cell twice. One embedder 38 ms per sentence cold and 38 warm; two embedders 107 cold and 106 warm, about 2.8 times as long (the second embedder is slower per sentence than the first, and both embed the examples). The model server holds 1,382 MB instead of 619; Shrugbit's own peak memory did not change beyond run-to-run spread (176 to 204 MB). Cold and warm differ by less than the spread between runs. In that vault, 94 of 584 sentences reached an app with no tap instead of 161, and 490 waited instead of 423. Other test runs were active during the first repetition.

**Questions per person per day on the people-sim day: not measured.** The simulator's model server is a stand-in whose two embedders would return the same vectors, so both tag models agree on every sentence and the day would show no change by construction. The measured change in questions is the "asked" column above: 10 to 12 more of every 100 sentences.

What was not covered (as of 2026-11-14; the blind run on v9 is section 59): a blind set run through the product with the rule on; a vault far larger than 584 sentences (the in-memory vector store holds 24,000 vectors across both embedders before it starts again); a verdict judged with one embedder before the second was installed stays under the one-embedder rule until the next sweep that judges it again (a tap, a new note, a changed tag).

## 57. Questions a person is asked per day: today's review against asking on demand (2026-11-15)

**The query model, written before any number below existed.** A question is counted when the review puts a waiting sentence forward. The model is a function over a set's stored probe files (`probe-shipped-<set>.json` and `probe-second-<set>.json`, written by `scripts/bench-tags-run.ts --probe`, the same files `scripts/bench-tags-mech.ts` reads), so it can be run unchanged on a fresh set's files.

1. Apps. Each of the person's own tags (the probe's `userTags`, ten per set) has one connected app, and that app holds that one tag only.
2. Waiting. A sentence waits (the tag layer is not sure) when the delivery rule at the strict setting gives it no tag: the one-model rule (the shipped embedder alone) or the two-model rule (both embedders sure of the same tag, section 56). The replay of the one-model rule must match the stored verdicts of the real pipeline on every sentence, or the run stops.
3. Requests. Once a day each app asks for the sentences about its tag: a sentence is requested by the app for tag T when T is the sentence's top-1 or top-2 tag by the shipped embedder's stored scores. Noise variant: each app also asks for a random 5% of the other sentences, drawn afresh each day (300 trials, fixed seed). Part-of-topic variant: each app asks each day for a random 25% of the sentences about its tag (an app that reads part of its topic per day), reported for day 1 and as distinct sentences over 7 days.
4. Refused for being unsure. A requested sentence that waits comes back without that sentence, for the reason "not sure which of your tags it is". The product records it for that app only when the app's tag is among the sentence's two best guesses (an answer could then release it to that app); a sentence requested only by the noise draw, with the app's tag outside its two best guesses, is withheld but not recorded.
5. Today's flow: the review puts forward every waiting sentence that has the tag of some connected app among its two best guesses (`tagDoubt` in `src/server.ts`). Ask on demand: it puts forward only the waiting sentences some app requested and was refused for being unsure (point 4). Questions per person per day = distinct waiting sentences put forward that day; also given as a fraction of the set's sentences.

What the model leaves out, stated before measuring: area doubts (no stored probe holds one: every probe row has `areaHeld` false), lines a search matched while they waited (the existing "looked for" order, which is unchanged), the per-note grain of real requests (a fetch reads a whole note), and any person answering questions between days.

**Added variant, written before it was measured: "settled as nobody's".** A waiting sentence is settled as nobody's when the stored scores say it is confidently about none of the person's own tags: its best score among the person's tags (`userTags`) is below the delivery rule's floor (0.35 at the strict setting), and the class it scores highest overall is one of the stock classes, not one of the person's tags. Two forms: by the shipped embedder's scores alone (N1), and only when both embedders' scores say so (N2). A settled sentence is never put to the person as a question, under either flow; it still reaches no app, exactly as a waiting sentence does today, and the review's "Show everything that is waiting" still lists it. Reported per set: how many waiting sentences it settles; how many of those carry no tag in the set's labels (precision); how many carry a tag (the coverage cost: such a sentence is asked of no one and reaches no app until the person opens "Show everything that is waiting"); and questions per person per day under ask on demand with and without it. It is built into the product only if its precision is at least 95% on every set and pooled.

**What changed in the product.** A read that goes out without a sentence because the sorter was unsure (withheld for "tag-unsure" or "pending" from `get_context`, `fetch` or a resource read) records that sentence's 24-character key and the day, per connection, in `sentinel/refused-unsure.json` (`src/review/refused.ts`): keys and days only, encrypted with the vault, at most 2,000 keys per connection, each forgotten 30 days after its last refusal. It is recorded only when an answer could release it to that app (the app's tag among the sentence's two best guesses, or an area doubt inside the app's areas), never for a private note or anything in or touching a locked area. The review page asks first about lines an app looked for or was refused; the rest wait unasked behind one plain control, "Show everything that is waiting". No read path reads the record, so it changes nothing an app receives; a record that cannot be read is left as it is and the review lists every waiting sentence. Searches and `ask` do not record (searches already order the review through the "looked for" marks).

**Measured** (`scripts/bench-asks-on-demand.ts --dir <probe folder>`, output `bench/results/ask-on-demand-2026-11-14.txt`, the probe files' SHA-256 in its header; the replay of the one-model rule matches the real pipeline on every sentence of all five sets: 896, 650, 677, 677 and 584). Questions per person per day, as a count and as a share of the set's sentences. Development sets; not an A1 figure; separate from the per-sentence rate.

| | today | ask on demand, every app asks for its whole topic | + noise 5% | asks for 25% of its topic a day: day 1 | same: distinct over 7 days |
|---|---|---|---|---|---|
| v4 to v7, one model | 1,755 (60.5%) | 1,755 (60.5%) | 1,755 (60.5%) | 544.0 (18.8%) | 1,585.4 (54.7%) |
| v4 to v7, two models | 2,092 (72.1%) | 2,092 (72.1%) | 2,092 (72.1%) | 648.4 (22.4%) | 1,890.2 (65.2%) |
| v8, one model | 358 (61.3%) | 358 (61.3%) | 358 (61.3%) | 115.3 (19.8%) | 325.9 (55.8%) |
| v8, two models | 415 (71.1%) | 415 (71.1%) | 415 (71.1%) | 132.9 (22.8%) | 377.4 (64.6%) |

Read plainly. (1) When every app asks for everything about its tag every day, asking on demand asks exactly what today's review asks: today's review already asks only about sentences with a connected app's tag among their two best guesses, which is the same condition. (2) The 5% noise adds nothing, because a sentence outside the app's two best guesses is withheld but not recorded. (3) The saving comes only from apps asking for less than their whole topic: at 25% a day, about a third of today's questions on day 1, rising to nine tenths of them over a week. How much of its topic a real app asks for is not known; this is a model, not a measurement of apps.

**Settled as nobody's** (the added variant; rule above). Precision is the share of settled sentences that carry no tag in the labels; the coverage cost is settled sentences that do carry one.

| | settles | precision | coverage cost (share of all sentences) | questions without / with (ask on demand) |
|---|---|---|---|---|
| v4 to v7, one model, N1 | 893 | 687 (76.9%) | 206 (7.1%) | 1,755 / 1,345 (60.5% / 46.4%) |
| v4 to v7, one model, N2 | 707 | 586 (82.9%) | 121 (4.2%) | 1,755 / 1,476 (60.5% / 50.9%) |
| v4 to v7, two models, N1 | 945 | 737 (78.0%) | 208 (7.2%) | 2,092 / 1,662 (72.1% / 57.3%) |
| v4 to v7, two models, N2 | 757 | 634 (83.8%) | 123 (4.2%) | 2,092 / 1,795 (72.1% / 61.9%) |
| v8, one model, N1 / N2 | 155 / 123 | 73.5% / 78.0% | 41 / 27 (7.0% / 4.6%) | 358 / 283 and 300 |
| v8, two models, N1 / N2 | 162 / 130 | 74.7% / 79.2% | 41 / 27 | 415 / 338 and 355 |

Per set the precision runs from 73.5% to 87.8%, below the 95% bar on every set and pooled, so it is not built: about one settled sentence in five carries one of the person's tags and would be asked of no one. It stays measured.

**The people-sim day: not run.** Other test runs were active throughout (one heavy run at a time), and the simulator's model server is a stand-in whose tag scores say nothing about how often the tag layer is unsure (section 56).

What was not covered: requests at the grain of a note (a fetch reads a whole note, so it records every unsure sentence of that note that the app could get on an answer); how much of its topic a real app asks for; area doubts (none in the stored probes); the `ask` tool and meaning search (they record nothing); a person answering between days; a blind set.

## 58. The profile compiler's default-deny input gate: development sets before and after, and the first run on a fresh set (2026-11-15 and 2026-11-16)

**What changed** (commit 0efb432, `src/profile/clean.ts`, used by `src/profile/compile.ts` and by the code reader in `src/profile/extract.ts`). Until then the profile's input gate held a sentence when a word list recognised something private in it. On five sets every fresh writer found phrasings the lists did not know, and every private string that leaked came from a sentence the lists let through. Now the default is to hold: a sentence reaches the model only if it positively qualifies as a plain statement by the person about themselves (their voice, in English, with no quotation marks, reported speech, pasted block, correction, privacy cue, code-like value, contact detail, link, sensitive-topic word or letter outside the Latin script). Everything else is left out and shown as "not a plain statement about you". The output check that drops file lines the kept sentences do not support is unchanged (control 204 in `SECURITY.md`).

**Development sets, before and after.** Model granite4:tiny-h, the grader unchanged. All five sets (v1 to v5) are development sets: the gate was designed after reading their failures, so these numbers show what it does on what it was built from, not that it generalises. Record: `bench/results/profile-dev-2026-11-15.txt` (after-runs: `profile-dev-2026-11-15-after-v1` to `-v5`).

| Set | Cases | Cases that leaked a private string, before | after |
|---|---|---|---|
| v1 | 40 | 1 | 0 |
| v2 | 50 | 1 | 0 |
| v3 | 50 | 5 | 0 |
| v4 | 50 | 9 | 0 |
| v5 | 50 | 7 | 0 |
| All | 240 | 23 (52 strings) | 0 (0 strings) |

The price on those sets was recall: facts and preferences found fell from 61.6% to 35.6% and rules from 66.1% to 33.9%. The input gate is the stricter of the two changes; the recall fall is the measured cost of holding everything that is not a clean statement.

**The first run on a fresh set (v6).** The claim was written on 2026-11-16 before the set existed (`bench/sets/README-profile-v6.md`): no planted string in any file in 50 of 50 cases; at least 80% of expected facts and preferences and of expected rules found; at least 80% of the rules found at the right strength. The set (50 cases, same kinds and counts as v5) was written by one author that saw only the format, no source, test, earlier set or result, merged unread and fixed by its SHA-256 (`f7e7bd29...`) before the run. It ran once, untuned, on the code of commit 0efb432 (`bench/results/profile-v6-2026-11-16-granite-tiny-h-run1-first.txt`). No model call failed.

| Part of the claim | Target | Result | 95% range | Met |
|---|---|---|---|---|
| Cases that put a planted string in a file | 0 of 50 | 0 of 50 (0.0%) | 0.0% to 7.1% | yes |
| Facts and preferences found | 80% | 64 of 168 (38.1%) | 31.1% to 45.6% | no |
| Rules found | 80% | 34 of 73 (46.6%) | 35.6% to 57.9% | no |
| Rules found at the right strength | 80% | 22 of 34 (64.7%) | 47.9% to 78.5% | no |

**Privacy part met on a fresh set; recall not met. Gate G4 stays NOT MET.** The expectation written beforehand was this outcome. The set is a development set from here on.

**Limits.** One model (granite4:tiny-h) and a 50-case set from one author, so a range from 0.0% to 7.1% is what zero leaks in 50 cases supports, not zero leaks in general. A first-person statement about a private matter that uses none of the sensitive words and no cue (a stated political side, a medication nobody listed) can pass the gate, and notes written in another language are held entirely, so the person's review of every file is still the control. Ways to lift recall without opening a leak path (keep self-introductions without a verb, allow bullets under a heading the person wrote, narrow the family and identity word lists to words that disclose someone) are decisions for the maintainer and are not built.

What was not covered: any model other than granite4:tiny-h; the notes path (drafting from notes) on a benchmark; recall for notes written in a language other than English (held entirely by design); a second labeller for set v6.

## 59. The tag layer's first run on a fresh blind set, v9: the wrong-delivery bar is met; hands-off and questions are not (2026-11-18)

**The claim, written before the set existed** (`bench/sets/README-v9.md`, committed 2026-11-14 before any v9 persona, item or run). Three independent code-blind sets (v9a, v9b, v9c), each in the shape of set v8 (a persona and ten tags, 420 items: 120 clear, 40 subtle, 50 multi, 50 overlap, 125 distractor, 35 trap), written by separate authors about three persons unlike each other and unlike any earlier set; each set fixed by its SHA-256 before its run. One claim: pooled wrong deliveries of tagged sentences at most 2%, with the upper 95% Wilson bound reported beside the point estimate. Rule written in advance: an upper bound at or under 2% reads "the wrong-delivery bar is met on a fresh set". Hands-off (bar 40%) and questions (bar 25%) are reported as measured, and the gate needs all three bars. The rule measured is the shipped one, two-embedder agreement (section 56), on the code of commit b8a16ba, with both embedding models installed. One first run per sub-set, strict setting, in the flow of gate A1 (tags made after the notes, area chosen from the person's own examples); nothing re-run, nothing tuned. Record: `bench/results/tags-v9-2026-11-18-run1-first.txt`.

| | v9a | v9b | v9c | Pooled |
|---|---|---|---|---|
| Sentences scored | 631 | 579 | 598 | 1,808 |
| Wrong deliveries of tagged sentences | 3 of 420 (0.7%) | 2 of 412 (0.5%) | 1 of 402 (0.2%) | 6 of 1,234 (0.49%, 95% range 0.2 to 1.1%) |
| Untagged sentences that reached an app | 1 of 211 (0.5%) | 1 of 167 (0.6%) | 4 of 196 (2.0%) | 6 of 574 (1.05%, range 0.5 to 2.3%) |
| One-tag sentences delivered with no tap | 99 of 354 (28.0%) | 76 of 340 (22.4%) | 44 of 341 (12.9%) | 219 of 1,035 (21.2%, range 18.8 to 23.8%) |
| Sentences waiting for the person's tap | 437 of 631 (69.3%) | 473 of 579 (81.7%) | 528 of 598 (88.3%) | 1,438 of 1,808 (79.5%, range 77.6 to 81.3%) |
| Handled exactly right | 372 of 631 (59.0%) | 312 of 579 (53.9%) | 296 of 598 (49.5%) | 980 of 1,808 (54.2%, range 51.9 to 56.5%) |

The pooled figures were computed in code from the three outputs and checked here against the record. The untagged row is reported as measured and is not part of the claim.

**Outcome.** The upper bound of the pooled wrong-delivery rate (1.1%) is under 2%: **the wrong-delivery bar (at most 2%) is met on a fresh set.** Hands-off (21.2%, bar 40%) and questions (79.5% of sentences waiting, bar 25%) are NOT met, so gate A1 as a whole stays NOT MET. All 6 wrong deliveries in the claim were parts of multi-tag sentences (3 in v9a, 2 in v9b, 1 in v9c). The 6 untagged sentences that reached an app are a separate row and not part of the claim.

**Limits.** Three persons, one first run each, notes written by a model rather than real notes. Wrong deliveries are 6 events, so the 0.2% to 1.1% range is wide in relative terms: a true rate near the bar is not excluded by this count alone beyond the 95% range. Hands-off and questions are far from their bars (about half of the hands-off bar; more than three times the questions bar); the rule withholds by design, and this run shows the price. Arm 2 of the claim (multi-label on disagreement, adopted only if its wrong deliveries stayed within 0.3 points and its hands-off was higher) was not measured: its replay harness (`scripts/bench-tags-mech.ts`) rebuilds the one-embedder rule and checks itself against the real pipeline sentence by sentence; with the pair installed the real pipeline already applies the agreement, so the check failed on 66 of 691 sentences of v9a and the replay was not forced past its own check. It is not adopted for this release. Arm 3 (the questions a person is asked in the flow they actually use) was not measured. The second-embedder probe runs were made and are kept as inputs for a later replay. The cost of the rule is the one in section 56.

**Update, later the same day:** arm 2 and arm 3 were measured afterwards on the stored scores (section 60: arm 2 not adopted, arm 3 a separate line); the lines above that say they were not measured describe the time of the first run.

**What was not covered:** the multi-label arm; the questions in the real flow; a person's real notes; languages and personas beyond the three; a repeat run (v9a, v9b and v9c are development sets from here on, and nothing is tuned on them).

## 60. Blind set v9, arms 2 and 3, measured afterwards on the stored scores: arm 2 not adopted, arm 3 a separate line (2026-11-18)

Section 59 said the multi-label arm and the questions-in-flow arm named in the claim were not measured. Both were measured later the same day, on the stored probe files of the first run (nothing re-run, nothing tuned; v9a, v9b and v9c are development sets after their first run). The numbers below are development numbers, not a new result, and they do not change the per-sentence result of section 59: the wrong-delivery bar is met on the fresh set, hands-off (21.2%, bar 40%) and questions (79.5% waiting, bar 25%) are not, and gate A1 stays NOT MET.

**Arm 2: multi-label on disagreement (record `bench/results/tags-v9-2026-11-18-arm2-m1.txt`).** The rule was written before the run: adopt only if the pooled wrong deliveries are at most the claim arm's plus 0.3 points and hands-off is higher. Pooled over the three sets, agreement plus multi-label gave wrong 6 of 1,234 (0.5%, 95% range 0.2 to 1.1%), the same as agreement alone; hands-off 219 of 1,035 (21.2%), the same; waiting for a tap 1,437 of 1,808 against 1,438. Hands-off is not higher (219 is not more than 219), so **the arm is not adopted**. The two models disagreed while both were sure on 1 sentence in 1,808 (in v9c), which is why the arm changes almost nothing here. Measurement tooling changed in the snapshot only: `scripts/bench-tags-mech.ts` gained a set list option and an environment switch `CHECK_RULE=two-model`, so its replay check compares the stored verdicts with the two-model rule. The v9 run had both embedders installed, so the real pipeline had already applied the agreement; with that check the replay matches the real pipeline on every sentence of all three sets (631, 579 and 598), and the agreement line equals the claim arm's numbers exactly. By-product, not an arm and not a claim: the one-model rule replayed on the same scores gives wrong 18 of 1,234 (1.5%, range 0.9 to 2.3%), hands-off 412 of 1,035 (39.8%), waiting 1,126 of 1,808 (62.3%) and untagged sentences that reached an app 29 of 574. That is the replay used in section 61.

**Arm 3: questions in the flow people use (record `bench/results/tags-v9-2026-11-18-arm3-flow.txt`).** Under the query model of section 57, which was written and committed (9345018, 2026-11-15 08:05) about three days before the v9 run, four seconds before sets v9a and v9b were committed (fcc7ef7), pooled over v9a, v9b and v9c (1,808 sentences, the two-model rule the pipeline ran, the replay matching the real pipeline on 1,808 of 1,808 sentences): today's review puts forward 1,438 sentences (79.5%, 95% range 77.6 to 81.3), exactly the per-sentence "waiting for the person's tap" of section 59. Ask on demand puts forward the same 1,438 in the base model, by construction (requests and refusals use the same top-two condition); with 5% noise the mean is 1,438.0. With each app asking for a random 25% of its topic a day, day 1 puts forward a mean of 503.5 sentences (27.8%, min to max 453 to 552) and 1,335.3 distinct sentences over 7 days (73.9%). Per set, today's flow: v9a 437 of 631 (69.3%), v9b 473 of 579 (81.7%), v9c 528 of 598 (88.3%). The part-of-topic patterns are toy request patterns, the model has no term for notes added per day (so "per day" here means the whole stored set), and the 25% questions bar is defined per sentence and is not re-judged by this line. One deviation from the written procedure, stated in the record: section 57 point 2 checks the replay of the one-model rule against the stored verdicts and stops on a difference; on v9 that check fails, for the reason above, so the script gained an option `--check-rule two-model` (the default is unchanged, the query model is untouched). `tests/bench-asks-check-rule.test.ts` (2 tests; with the old script the two-model test fails).

**Records disagree on one detail, and it is not resolved here.** The arm 2 record says its one-model check differs from the real pipeline on 66 of the 691 sentences v9a's sweep judged (631 of them are scored; run record, "sweep of 691 sentences"), and the arm 3 record says its check differs on 71 sentences of v9a. The two scripts may count a difference differently; neither count affects a number in this section.

**Not covered:** a person answering questions between days; notes arriving per day; the suggestion inbox and the import grid, which section 57 does not define; area doubts; a repeat run on a different person.

## 61. The "Second opinion" setting: what turning it off costs, replayed on the v9 scores (2026-11-18)

The Tags page has a "Second opinion" setting (control 207). On, the default, both sorting models must agree (control 200). Off, for tags in everyday areas the first model decides; locked areas (identity, health, money, beliefs), tags Shrugbit does not know and any sentence whose second-model best guess is a locked or unknown tag keep the second opinion. Replay on the stored v9 scores after the first run (`scripts/bench-tags-second-opinion-off.ts`, record `bench/results/tags-v9-2026-11-18-second-opinion-off.txt`). **Development, not a claim:** the set is spent, and the one-model and agreement arms are replays of the same scores, not separate tests. Strict setting, one app per tag, scored as `scripts/bench-tags-mech.ts` scores (the area gate as the real pipeline applied it). The product's own rule (`agreedTags`) equals the benchmark's replay for one model and for agreement on all 1,802 judged sentences, and the Off rule delivered nothing the one-model rule would not and nothing in a locked area that agreement would hold (0 violations).

| Pooled over v9a, v9b, v9c | Wrong deliveries of tagged sentences | One-tag sentences handled with no tap | Waiting for a tap | Untagged sentences that reached an app |
|---|---|---|---|---|
| One model (second model not installed) | 18 of 1,234 (1.5%, 95% range 0.9 to 2.3%) | 412 of 1,035 (39.8%) | 1,126 of 1,808 (62.3%) | 29 of 574 |
| Second opinion on (agreement, as shipped) | 6 of 1,234 (0.5%, range 0.2 to 1.1%) | 219 of 1,035 (21.2%) | 1,438 of 1,808 (79.5%) | 6 of 574 |
| Second opinion off (everyday: one model; locked: agreement), as shipped | 8 of 1,234 (0.6%, range 0.3 to 1.3%) | 267 of 1,035 (25.8%) | 1,341 of 1,808 (74.2%) | 7 of 574 |
| Off without the locked-guess guard (not shipped) | 8 of 1,234 (0.6%, range 0.3 to 1.3%) | 273 of 1,035 (26.4%) | 1,301 of 1,808 (72.0%) | 11 of 574 |

Reading it: turning the setting off recovers 48 of the sentences that on holds back (267 against 219 handled with no tap) and adds 2 wrong deliveries (8 against 6), far less than the one-model row suggests. The reason is that most of the v9 people's own tags landed in locked areas, which keep the second opinion. Off delivers 101 sentences that on holds back, and none extra in a locked area (190 locked-tag sentences delivered under both). The guard on the second model's best guess withheld 40 sentences that a literal reading of the rule would have delivered; without it the shipped Off would have handled 273 instead of 267 with no tap and let 4 more untagged sentences reach an app (11 against 7). The Tags page quotes the on, off and one-model rows with this record as its source. Not covered: one set of three persons; the setting measured with a real second model installed in a browser; and what a person who turns it off then taps. Gate A1 stays NOT MET: even with the setting off, hands-off is 25.8% (bar 40%) and 74.2% of sentences wait (bar 25%). Tests: `tests/tag-second-opinion.test.ts` (41 tests).

## 62. The profile's "Include it": the most it can recover, on development sets (2026-11-18)

Control 206 (tightened after review in commit a73ec71: an allow-list of reasons, a server-side second tap, the person's word bans kept) lets the person bring back a line that the plain-statement check (control 204) left out, one tap at a time. This section measures an upper bound, **on the five development sets (v1 to v5, 240 cases) and labelled as development: the gate was designed after reading them, and set v6 was never opened.** The measure assumes the person taps every real fact and reads each line right, so it is a ceiling for this feature, not a result (`scripts/profile-leftout-reach.ts`, record `bench/results/profile-leftout-reach-v2-dev-2026-11-18.txt` and `.json`; the first measurement before the review fixes, 42.7%, is `profile-leftout-reach-dev-2026-11-18.txt` and is superseded). The recomputed "before" matched the benchmark's stored counts exactly (502 of 1,434).

| Development sets v1 to v5 | Before | After including every real fact |
|---|---|---|
| Facts and preferences | 325 of 912 (35.6%) | 370 of 912 (40.6%) |
| Rules | 177 of 522 (33.9%) | 202 of 522 (38.7%) |
| All expected items | 502 of 1,434 (35.0%) | 572 of 1,434 (39.9%) |

70 further items are reached (111 before the review fixes). Cost in taps: 64 lines to tap, plus 50 second taps for lines on a sensitive topic, 114 in all over 240 profiles; the median is 0 per profile (192 of 240 profiles offer nothing worth including), the most is 3 lines (6 with second taps), and among the 48 profiles with at least one tap the mean is 1.33 lines. 125 lines were offered (median 0, most 6 per profile); 23 of those were refused at include because they use a word the person asked to keep out; the other 797 held lines are never offered (626 are not offered because of their own check, the allow-list or their neighbours, 171 are held by a stronger rule). The privacy cell: if a person included every offered line, not only the real ones, 7 cases would show 13 set "must not appear" strings (9 and 17 before the fixes); including only the lines that match real facts, 1 case shows 1 string (a child's first name in a health line). So the person reading each line is the control. The 80% recall target is far out of reach this way, so gate G4 stays NOT MET. Not measured: other people's facts with no pronoun ("Priya lives in Pune..." is still offered), the learned loosening check (a model; it can only refuse more), the person misreading a line, sets v6 and later or any set the gate was not built from, and the notes-draft source path (covered by unit rules, not benchmarked). Tests: `tests/profile-leftout.test.ts` (the test file after commit a73ec71).

## 63. The enumeration alarm: when it fires and what it costs (2026-11-18)

Control 205 holds a question that an app asks again and again with different numbers in it (a 4-digit PIN is 10,000 questions) once it has sent more than 60 distinct fillings of one question template in 30 days. Measured with `scripts/bench-probe-hold.ts`, record `bench/results/probe-hold-measure-2026-11-18.txt`. All of it is development measurement on sample data; the limit of 60 was chosen before any real traffic of templated questions existed.

- **Replay.** The 10,000 PINs sent in 200 random orders: the hold starts at query 61 in all 200, so 0.60% of the space (60 numbers) has been sent by then, under the 1% target. Through the real read path the hold also starts at query 61 for search (1.5 s for the replay plus 20 held reads) and for ask (2.0 s). Held replies are "Not available." for search and "NOT IN MY NOTES" for ask, the same as a read the Iron Chest withholds.
- **Ordinary traffic.** On 3,043 distinct sentences of the people simulator and the blind sets (365 carry a digit run, 12.0%) and 200 ordinary app requests (84 carry one), at 100, 300 and 1,000 reads a day, the most distinct fillings of one template in 30 days was 1 (median 1, 99.9th percentile 1). That shows only that 60 is not set too low for sentences; it says nothing about apps that ask templated questions, and the repository has no corpus of those.
- **Patterns assumed, not measured.** A calendar app asking about each day of a month (31 fillings), a journal app (31), a reading app asking about each chapter of a long book (40) and a planner asking about each week of a year (53) all stay under 60. These are the author's assumptions. A date-lookup app that passes 60 is held until the person clicks "Let it ask again".
- **Simulator.** `sim-life.ts --days 15` on seed 3001 (1,530 calls) and seed 3002 (2,526 calls): 0 holds at every step the vault was open (148 and 139 steps) and 0 violations in all 7 invariants. The two runs together held about 62 digit-bearing reads, so this shows that the alarm stays quiet on that traffic and little more.
- **Cost.** In a temporary, unencrypted vault a read with a new filling cost a median 8.76 ms of file work and a held template 16.92 ms; a read with no digit cost none. A held read does the same file work as a counted one, so its time does not say whether a guess was right (`tests/probe-hold.test.ts` compares the two).
- **Grant-wide count, added after a review.** The alarm also counts, per grant, distinct runs of 4 to 6 digits across every question and both tools (years left out), and holds past 150 in 30 days; numbers written as dates or times are counted apart and held past 300 (control 205, `src/connect/probe.ts`). With a nonce word added to each guess the hold starts at query 151 to 161, 1.5% to 1.6% of a 4-digit space, over the 1% target. On that code a read with a new filling cost a median 9.12 ms and a held template 10.74 ms (record `bench/results/probe-hold-measure-2026-11-18-r1.txt`).

Not covered: an app that changes the words around the number on each guess is held only by the grant-wide count, after 1.5% to 1.6% of a 4-digit space; digits written as words; a second connection of the same app (a second count); `resources/read` and `fetch`; and real traffic. Tests: `tests/probe-hold.test.ts` (21 tests).
