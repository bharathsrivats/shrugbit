# Understanding layer: evaluation on real local models

**Date:** 2026-09-26 · **Machine:** a MacBook (Apple M4, 16 GB) · **Models:** granite4:tiny-h (analyst notes, answers), mxbai-embed-large (embeddings), both through Ollama 0.21.2 · **Script:** `scripts/eval-understand.ts`

## Method

- A fictional persona's vault:
  - 20 short notes. Four are sensitive; two of those (salary, medication) are deliberately set to *personal* to test the privacy check.
  - An investment memo with four sections and a meeting note with three sections.
  - 22 files in total, cut into 28 chunks.
- **Tuning set:** 20 questions (16 paraphrases with little or no word overlap, 4 keyword lookups), each labeled with the chunk that answers it. I compared 30 retrieval setups on it.
- **Held-out set:** 12 more questions, written before the tuning results were seen. They were scored only for the chosen setup and three baselines.
- **Answers:** 11 questions, 8 answerable and 3 not. Graded on the answer text, not on the return value.
- **Sensitivity:** each file graded on whether the analyst flagged it, against hand labels.

## Results

### Retrieval, held-out questions (the number to trust)

| Setup | Top 1 | Top 3 | MRR@10 |
|---|---|---|---|
| Keywords only (BM25) | 7/12 | 9/12 | 0.653 |
| Meaning only (embeddings of the text) | 11/12 | 11/12 | 0.917 |
| **Chosen:** hybrid, meaning weighted 3:1, text + analyst-note context, notes in keyword search | 11/12 | 11/12 | **0.931** |
| Previous default: hybrid 1:1, all vectors including generated questions | 10/12 | 12/12 | 0.917 |

### Retrieval, tuning questions (after the stance fix, selected rows of 30)

| Setup | Top 1 | Top 3 | MRR@10 |
|---|---|---|---|
| Hybrid, text + context vectors, keyword + notes, meaning weight 3 | 20/20 | 20/20 | 1.000 |
| Meaning, text + context vectors | 18/20 | 20/20 | 0.950 |
| Meaning, text only | 17/20 | 20/20 | 0.917 |
| Meaning, with generated-question vectors | 15/20 | 20/20 | 0.858 |
| Keyword + analyst notes | 14/20 | 17/20 | 0.783 |
| Keyword, text only | 10/20 | 15/20 | 0.608 |

A perfect tuning score from 30 setups on 20 questions is overfitting until proven otherwise. The held-out table is the honest one.

### Answers and privacy check

- First set (8 answerable, 3 not): **8 of 8 correct**, each with a citation. Unanswerable: **3 of 3** answered "NOT IN MY NOTES". 0 invented. Median 1.3 s, maximum 1.9 s.
- Expanded set, your own questions (all notes): **13 of 13 correct** with citations, **5 of 5** unanswerable refused, 0 invented, median 1.6 s.
- Expanded set, **a connected app's questions (shared notes only): 12 of 12 correct, but 3 invented answers on trap questions**, where a related fact exists and the asked fact does not. Asked who founded Nimbus, it named the CEO; asked which company the person works for, it named the company from the investment memo. One prompt change (answer-v4) meant to fix this made it worse and was reverted to answer-v3.
- Sensitive items: **4 of 4 flagged** (blood type, salary, medication, passport). **0 false alarms** among 18 other files.

### Cost

Indexing 28 chunks took 135 s. Analyst notes account for 130 s of that, about 4.6 s per chunk; embeddings took 3.3 s and the 53 feed items 2.1 s. The first run of the day adds about 12 s while the model loads.

## Findings

1. **Embeddings are the win.** On held-out questions, meaning search answers 4 more questions first-try than keyword search, and MRR rises from 0.653 to 0.917.
2. **Analyst notes barely move retrieval once embeddings exist.** The gain is 0.014 MRR on held-out, which is one question, within noise at this size.
3. **Analyst notes do help keyword search**, lifting tuning MRR from 0.608 to 0.783. That matters when the embedding model is missing.
4. **Generated questions hurt.** Small-model questions are generic ("What topics are mentioned?") and match every query's phrasing, so they lowered MRR in every setup that used them. They are no longer embedded by default (`SHRUGBIT_EMBED_QUESTIONS=1` turns them back on). They remain in keyword search and on screen.
5. **The first run exposed a real bug.** A preference's chosen stance ("Avoid") lived only in metadata, so the chunk said "celebrity gossip, crypto price speculation" and the analyst summarized it as "the excerpt lists". After the fix the summary reads "The person avoids...", and meaning-only tuning MRR rose from 0.875 to 0.917.
6. **Where the analyst clearly earns its cost:** the privacy check (4 of 4, no false alarms), readable summaries, and answers.
7. **The app-facing answer path is not safe to sell yet.** The small model over-generalizes from a neighbouring fact and returns a fluent, cited, wrong answer. The next step is a second check that verifies each answer against the note it cites before the answer leaves the device, then a re-measure. Not built.

## Limits

- One fictional persona, 32 retrieval questions and 11 answer questions. These numbers show direction, not a benchmark.
- Everything was run once, on one machine, with one pair of models.
- The sensitivity sample is small. A real test needs hundreds of labeled items across health, money, identity and relationships.
- A stronger local model (for example qwen3:8b) may write better questions and change finding 4. That is worth re-running before deciding for good. A "careful mode" on qwen3:8b could not be tested: this 16 GB Mac cannot hold it beside the other models, and requests timed out.
- The trap questions are few (a handful) and were written after the first failure was seen, so the invented-answer rate is a lower-bound signal, not an estimate.
