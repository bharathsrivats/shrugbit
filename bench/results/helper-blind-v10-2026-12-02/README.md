# The helper on a fresh blind set, measured once (2 December 2026)

The result of record for the helper. The plan, the set's fingerprint and what is not blind about it were written before any run: `PREREG.md`. Set v10: one made-up person, ten tags, 320 notes, 400 sentences, mostly English, by an author who saw only a written contract. One run per model, nothing tuned afterwards. 297 sentences waited for the person under the shipped Strict rule.

## As the product behaves (a tag filed in a locked area is never offered)

| Run, as the product behaves | Offered | Right | Wrong | Wrong rate (95% Wilson range) | Taps | Still waiting |
|---|---|---|---|---|---|---|
| today: the sorter's first guess alone | 124 | 83 | 41 | 33.1% (25.4% to 41.7%) | 60 | 173 |
| qwen3-14b | 56 | 55 | 1 | 1.8% (0.3% to 9.4%) | 10 | 241 |
| qwen3-8b | 62 | 55 | 7 | 11.3% (5.6% to 21.5%) | 18 | 235 |
| 8B and 14B both | 42 | 42 | 0 | 0.0% (0.0% to 8.4%) | 8 | 255 |

## All ten tags counted (comparable with the development numbers on v9a)

| Run and rule | Offered | Right | Wrong | Wrong rate | Taps | Still waiting | Seconds |
|---|---|---|---|---|---|---|---|
| today: the sorter's first guess alone | 254 | 165 | 89 | 35.0% | 126 | 43 |  |
| qwen3-14b|verify+strict+title, first | 116 | 115 | 1 | 0.9% | 21 | 181 | 1028 |
| qwen3-8b|verify+strict+title, first | 129 | 120 | 9 | 7.0% | 31 | 168 | 533 |
| qwen3-14b|verify+strict+title & qwen3-8b|verify+strict+title, first | 97 | 97 | 0 | 0.0% | 17 | 200 |  |

## Reading it plainly

With a 14B model the helper's suggestions were right far more often than the sorter's first guess alone, and wrong once. It also offers fewer: the other waiting sentences get no suggestion, wait quietly and reach no app. Fewer taps come partly from offering less, so compare right and wrong, not taps alone. The 8B model is faster and less accurate. One made-up person, mostly English, one run: your notes may differ. Nothing is delivered to an app without the person's own tap.

## Coverage, counted after the run (from the stored answers; not part of the plan)

Of the 297 waiting sentences, 80 carry no tag and should get no suggestion. 217 carry a tag; 109 carry at least one tag filed in an everyday area, the only kind the product offers. As the product behaves, the 14B helper settled 55 of those 109, the 8B 55, and both models agreeing 42. With every tag counted, the 14B helper settled 115 of 217.
