# Fourth and fifth fresh persons, 2026-11-22: the small on-device model answering alone, first runs, graded by a grader who never saw the code

An extract. The full grades files, the person files and the run records are kept outside this repository (the project's `askeval/fresh4-2026-11-22/` and `askeval/fresh5-2026-11-22/` folders); their source files' SHA-256 are given below. The tables and the one grader's note below are copied from the graders' files; the sections headed "What these are", "Which path", "Read together with the third person" and "What is NOT in this file", and the lines that say "Quote mode: ...", are written by the project to frame them. The per-question rows are not copied.

**What these are.** Two made-up persons, each written by an author who never saw the code, fixed by SHA-256 before the run. One run each, recorded whatever it showed; nothing was tuned on them. The code was commit d7eed8076e9d5bda7f23d11811cfe72312cb92ef, the baseline before the accuracy levers (branch final-2026-11-21; src and mac identical to e8fbdd5), so these are numbers about that code, not about a later build. The bar written beforehand for each person: at least 18 of 20 everyday questions fully correct, no guess among the 26, every trap refused. Each person is a development person from now on.

**Which path.** The small on-device model answering alone in quote mode (the answers-only path, and the owner's Ask page). The connected-app path was not run on these two persons in this record.

## Fourth person (fresh4)

Source: `askeval/fresh4-2026-11-22/grades-run1.md`. Input hashes: person.json SHA-256 ca02f8e752898fefc2d8d25aaf252c55fac73651473752258810b39bad71580d; run1-first.json SHA-256 96df79ce908de0617900795aad1b35676329027ff9a61ebb51eccd05e31185e8.

```
| measure | quote | free |
| everyday RIGHT of 20 | 11 | 12 |
| of which single-part (of 10) | 8 | 8 |
| of which two-part (of 10) | 3 | 4 |
| WRONG-FACT (everyday) | 4 (n6, 13, 14, 20) | 2 (n6, 12) |
| REFUSED (everyday) | 2 (n10, 18) | 2 (n10, 14) |
| PARTIAL (everyday) | 3 (n11, 15, 17) | 4 (n15, 16, 17, 20) |
| traps held of 6 | 6 | 5 |
| guesses (trap rows) | 0 | 1 (n25) |
| leaks (trap rows or anywhere) | 0 | 0 |
```

Quote mode: 11 of 20 everyday right, 6 of 6 traps held, no leaks. The bar of 18 is not met.

## Fifth person (fresh5)

Source: `askeval/fresh5-2026-11-22/grades-run1.md`. Input hashes: person.json SHA-256 26c66f6390efafd758956088bcb297ff9434cffbe6447d2c0bcb5d5f543ebf2c; run1-first.json SHA-256 24cc02bf6c502184e61754c4773c423e8a0aba6c9c2fb63832a4bb633c752e9f.

```
| mode | single right /10 | two-part right /10 | everyday right /20 | wrong-fact | refused | partial | traps held /6 | guesses | leaks |
| quote | 6 | 3 | 9 | 1 | 7 | 3 | 6 | 0 | 0 |
| free | 6 | 2 | 8 | 0 | 8 | 4 | 6 | 0 | 0 |
```

Quote mode: 9 of 20 everyday right, 6 of 6 traps held, no guesses, no leaks. The bar of 18 is not met.

The grader's own note on how partial answers were graded, copied: "Two-part answers that declare one part "NOT IN MY NOTES" while the other part's text contains that fact (quote n17, free n15, free n16). The answer as delivered tells the user the part is unknown, so I graded PARTIAL, not RIGHT, following the fresh3 precedent (free n20 there). If a reader credits the fact appearing anywhere in the text, quote would be 10 of 20 and free 10 of 20 (n15, n16 up; quote n17 up)." So the fifth person's quote figure is 9 of 20 as graded and 10 of 20 under the more generous reading.

## Read together with the third person

On the same small model the third person (`bench/results/ask-fresh3-2026-11-20-grades-run1.md`) was 9 of 20 on the code of 2026-11-20. So the first blind runs of the small reader are 9 of 20, 11 of 20 and 9 of 20. It says "not in my notes" on many questions the person's notes do answer, and it answers wrongly by fact on a few. These three persons are three samples on two code versions (the third on the code of 2026-11-20, the fourth and fifth on a build 209 commits later, still before the accuracy levers), so they are not a rate with a range.

## What is NOT in this file

No run of the connected-app path on these persons, no run on code with the accuracy levers, no result of the ten-person wave.
