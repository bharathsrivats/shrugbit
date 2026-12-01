# Silo sorting: evaluation on the real local model

**Date:** 2026-09-26 · **Model:** granite4:tiny-h (the loaded `granite4:tiny-h-64k` variant) via Ollama on a 16 GB MacBook · **Scripts:** `scripts/eval-silos.ts`, `scripts/silo-sets.ts`

## What is being measured

Every note is sorted into one of ten silos. Three silos are **locked** (identity, health, money) and stay out of new connections unless you turn them on. Two numbers matter, and they are not equal:

1. **Sensitive notes locked** (recall). A miss can leak. This is the number to protect.
2. **Ordinary notes wrongly locked**. A miss is an annoyance, fixed with one click on the note.

The shipped decision is the strictest of three signals: deterministic detectors, the local model, and (when your notes have been analyzed) the analyst's sensitivity flag. Automation can only tighten a silo. The analyst signal was measured separately on 2026-09-26 (4 of 4 sensitive, 0 false alarms of 18) and is not part of these tables.

## Method

| Set | Notes | Written | Used to shape |
|---|---|---|---|
| Sample vault | 22 (4 sensitive) | with the sample persona | the detectors |
| A: held-out | 26 (9 sensitive) | before any result | nothing |
| B: subtle sensitive, no keyword | 16 (all sensitive) | before the first prompt change | the v2 prompt (so optimistic) |
| C: business text with health or money words | 12 (none sensitive) | before the first prompt change | the v2 prompt (so optimistic) |
| **D: fresh subtle sensitive** | 16 (all sensitive) | **before** the v2 prompt existed | nothing |
| **E: fresh vocabulary traps** | 12 (none sensitive) | **before** the v2 prompt existed | nothing |

Each note has a hand label and, where a note could sensibly go in several silos, a set of acceptable silos. "Right silo" counts a hit when the chosen silo is in that set.

## Results (shipped configuration, prompt v2)

| Set | Sensitive locked | Ordinary wrongly locked | Right silo |
|---|---|---|---|
| Sample vault | 4 / 4 | 1 / 18 | 18 / 22 |
| A: held-out | 9 / 9 | 0 / 17 | 25 / 26 |
| B: subtle sensitive (optimistic) | 14 / 16 | n/a | 14 / 16 |
| C: business traps (optimistic) | n/a | 4 / 12 | 8 / 12 |
| **D: fresh subtle sensitive** | **16 / 16** | n/a | 16 / 16 |
| **E: fresh traps** | n/a | **1 / 12** | 11 / 12 |
| **All sensitive notes** | **43 / 45** | | |
| **All ordinary notes** | | **6 / 59** | |

Prompt v1 on the same fresh sets: D **13 / 16** locked, E **5 / 12** wrongly locked. v2 added five few-shot examples (support groups, court and immigration, where you live, industry news, personal debt) and three rules (money is your own finances, health is your own body, identity includes where you live and legal matters).

Of the 6 wrongly locked ordinary notes, **4 come from detector keywords firing by design** ("medication adherence trends", "diabetes research", "passport control", "diabetes drug trial"). Strong keywords lock even in a business sentence, because a wrong lock is cheap and a wrong unlock is not.

Detectors alone caught every sensitive note in the sample vault and set A, and **none** of the subtle notes in B and D: the model does that work.

Speed: 1.4 s per note median with the model warm and the machine idle; 2.9 s median in the longest run, which shared the Mac with a test suite. A 22-note vault sorts in under a minute.

## What was tried and rejected

**A second opinion for a lone locked verdict** (ask the model "is this about the person's own life?"). With prompt v1 it removed most over-locking (5/12 → 2/12 on set E). It also **lost two genuinely private notes on the fresh set** (a rent increase, an apartment unit), taking recall from 13/16 to 11/16, so it was changed to a hint only. With prompt v2 it never fired on a wrongly locked note and wrongly doubted 5 of 43 correct locks. It was removed. Prompt work beat verification; privacy recall matters more than convenience.

## Findings

1. **Detectors and the model are complementary.** Detectors have no false negatives on the patterns they know and the model covers wording no list can.
2. **The model misses about 1 in 20 sensitive notes overall, 0 in 16 on the fresh set.** The two misses were "Owes his brother twelve thousand dollars" (filed as family) and "Employer sponsors the work visa" (filed as work), both from the set that informed the prompt.
3. **Read the preview.** The Share tab shows, note by note, what an app would receive before you create a connection. That preview, not this table, is the real safety net.
4. **A wrong lock is fixed in one click** and stays fixed: the model can never override a silo you set.

## Limits

- 104 notes, one fictional person, English only, short single-topic notes. Treat the numbers as direction, not a benchmark.
- Sets B and C shaped the prompt, so their scores flatter it. D and E are the honest ones (16 and 12 notes).
- Sorting is per note. A long document that mixes a memo with a personal aside gets one silo, and per-passage sorting is not built.
- The detectors are English-only patterns. Other languages rely on the model alone.
- One model. A stronger local model (for example qwen3:8b) may do better and was not tested; on this 16 GB Mac it competes for memory with the other model.
