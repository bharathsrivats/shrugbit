# How many taps, and would a local model as caretaker cut them? (1 December 2026, extended the same evening)

**Development data, not a result of record.** Set v9a (mostly English) is spent: its labels were read in earlier runs. The method was written before the models ran (`PREREG.md`, with one correction recorded in it). One run per model, one Mac.

## 1. Taps in a simulated fortnight (real server, simulated person and sorter)

`scripts/sim-approvals.ts`, policy "after", seeds 1 to 4, 14 days (`approvals-seed*.json`). Counted: every decision put in front of the person.

| Person | Taps on the sorting (Tags) page in 14 days | All decisions in 14 days | Sensitive lines met inside a batch |
|---|---|---|---|
| Regular: one desktop AI app | 24 to 30 (about 2 a day) | 36 to 39 | 0 |
| Advanced: four apps, heavy notes | 93 to 108 (6 to 9 a day) | 212 to 229 | 0 |

The sorter's verdicts are simulated (about half of everyday lines wait at Strict, as measured on blind sets). So this shows how the questions are spread, not the share of sentences that wait.

## 2. The "69%" figure, explained

On blind set v9a, 437 of 631 sentences (69.3%) waited for a tap under the strictest setting. That counts every waiting sentence while **all ten custom tags are held by connected apps**. Questions are put to the person only for sentences a connected app has looked for. Replayed on stored scores, with apps holding 1, 2 or 3 of the ten tags, a mean of 12.2%, 23.5% and 33.8% of sentences are put forward (`bench/results/tags-v9-asks-by-app-tags-2026-11-27.txt`; development data). Sentences nobody asked about wait quietly and reach no app.

## 3. A small local model as the caretaker's proxy (sentence by sentence, temperature 0, the ten tag names only)

Of the 437 waiting sentences, 284 truly carry a tag. Cards of up to 8 sentences with the same proposed tag; one tap per card plus one per wrong sentence taken out.

| Proposer | Proposes | Right (any true tag) | Exactly right | Wrong | Missed | Cards | Taps |
|---|---|---|---|---|---|---|---|
| The sorter's own first guess (today's suggestion) | 365 | 247 | 188 | 118 | 14 | 50 | 168 |
| granite4:tiny-h as caretaker (the model of the 30 November run) | 250 | 145 | 120 | 105 | 73 | 49 | 154 |
| qwen3-vl:4b | not finished: the run timed out, no number | | | | | | |

**Reading it plainly.** This small model is not a better sorter than the embedder: it proposes less, is right on fewer, and 42% of its proposals are wrong (105 of 250). Taps fall from 168 to 154, with fewer sentences settled. A person who accepted every card without reading would file 105 wrong sentences to apps. The caretaker stays experimental and off by default. A bigger model (a larger local one, or one the person runs on their own server) has not been measured here.

## 4. Models with context, alone and checked against the sorter (development data; plan in `PREREG.md`)

Same 437 waiting sentences. The model is given what the product holds about the person: each tag's name, description and the starter examples they wrote, the note's title and the sentence before and after. Not given: the set's labelling rules, any label. Suggestions are only offered; the person approves each card with one tap, and nothing reaches an app otherwise. "Checked against the sorter" means a model's suggestion is offered only when the model's tags include the sorter's own first guess, and that guess is what is offered. One run per model, temperature 0, thinking off.

| Proposer | Offered | Right | Wrong | Taps | Still waiting |
|---|---|---|---|---|---|
| Today: the sorter's first guess | 365 | 247 | 118 | 168 | 72 |
| qwen3:8b alone | 393 | 174 | 219 | 294 | 44 |
| qwen3:8b, checked against the sorter | 291 | 238 | 53 | 94 | 146 |
| qwen3:14b alone | 300 | 249 | 51 | 107 | 137 |
| **qwen3:14b, checked against the sorter** | **252** | **235** | **17** | **52** | 185 |
| qwen3:14b, tag among the sorter's two best | 280 | 260 | 20 | 59 | 157 |
| 8b and 14b both agreeing with the sorter | 247 | 232 | 15 | 49 | 190 |

**Reading it plainly.** The size of the model matters. An 8B model alone is too eager (it suggests a tag for 393 of 437, wrong on 219). A 14B model alone is already better than today's suggestions, and checked against the sorter it was right on 235 of the 252 it offered, with taps falling from 168 to 52 on this set. The 14B model needs about 10 GB of memory, so it fits a 16 GB Mac only with other work closed. A person who accepts every card without reading would still file the wrong ones, 17 here. The rest keep waiting and reach no app. Limits: a spent set (development data, not a blind result), one run each, mostly English, a person's tags the set defines; qwen3:8b with the caretaker prompt and qwen3:14b with it were planned and **not run**. Pointing the caretaker at a larger model is the person's own choice and responsibility: keeping it private and under their control is theirs to see to.
