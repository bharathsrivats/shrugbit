# The helper's second guess on a fresh blind set, measured once (3 December 2026)

The result of record for the helper as built on 3 December: it checks the sorter's first guess and, only when its model turns that down,
the sorter's second guess. The plan, the set's fingerprint and what is not blind about it were written before any run: `PREREG.md`; the
locked tags were written down from the sweep before any model answer: `step2-locked.md`. Set v11: one made-up person, ten tags, 320
notes, 400 sentences, mostly English, by an author who saw only a written contract. One run per model, nothing tuned afterwards. 330
sentences waited for the person under the shipped Strict rule; 162 of them carry a tag the product may offer, 168 carry none (72
distractors, 16 traps, 18 lines of longer notes, and lines whose only tags are in a locked area).

**Coverage** is the share of waiting sentences that truly carry a tag the product may offer and got a right suggestion. **Offers on
untagged** are suggestions on waiting sentences that carry no such tag, counted separately (each is wrong).

## As the product behaves (the result of record; tags filed in a locked area, here body, money and visa, are never offered)

| Run, as the product behaves | Offered | Right | Wrong | Wrong rate (95% Wilson range) | Coverage | Offers on untagged | Taps |
|---|---|---|---|---|---|---|---|
| today: the sorter's first guess alone | 199 | 130 | 69 | 34.7% (28.4% to 41.5%) | 130 of 162 (80.2%) | 58 of 168 | 96 |
| qwen3-14b, first guess then second guess (the product now) | 99 | 98 | 1 | 1.0% (0.2% to 5.5%) | 98 of 162 (60.5%) | 0 of 168 | 16 |
| qwen3-14b, first guess only (the product of 2 December) | 89 | 89 | 0 | 0.0% (0.0% to 4.1%) | 89 of 162 (54.9%) | 0 of 168 | 15 |
| qwen3-8b, first guess then second guess (the product now) | 98 | 96 | 2 | 2.0% (0.6% to 7.1%) | 96 of 162 (59.3%) | 1 of 168 | 18 |
| qwen3-8b, first guess only (the product of 2 December) | 93 | 92 | 1 | 1.1% (0.2% to 5.8%) | 92 of 162 (56.8%) | 1 of 168 | 17 |

## All ten tags counted (comparable with the development numbers)

| Run | Offered | Right | Wrong | Wrong rate (95% Wilson range) | Coverage | Offers on untagged | Taps |
|---|---|---|---|---|---|---|---|
| today: the sorter's first guess alone | 261 | 178 | 83 | 31.8% (26.4% to 37.7%) | 178 of 224 (79.5%) | 64 of 106 | 119 |
| qwen3-14b, first then second guess | 136 | 134 | 2 | 1.5% (0.4% to 5.2%) | 134 of 224 (59.8%) | 1 of 106 | 23 |
| qwen3-14b, first guess only | 122 | 121 | 1 | 0.8% (0.1% to 4.5%) | 121 of 224 (54.0%) | 1 of 106 | 22 |
| qwen3-8b, first then second guess | 145 | 141 | 4 | 2.8% (1.1% to 6.9%) | 141 of 224 (62.9%) | 2 of 106 | 28 |
| qwen3-8b, first guess only | 137 | 134 | 3 | 2.2% (0.7% to 6.2%) | 134 of 224 (59.8%) | 2 of 106 | 26 |

Derived from the same stored answers, not part of the plan and not built: asking qwen3:14b only where qwen3:8b said no would have
settled 104 of 162 as the product behaves (1 wrong of 105), and 146 of 224 with all tags (3 wrong of 149). Full output of the scorer:
`score-v11.md` (`python3 score-v11.py`).

## Reading it plainly

The second guess raised coverage with the 14B model from 89 to 98 of the 162 waiting sentences that carry a tag the product may offer
(54.9% to 60.5%), for one wrong suggestion, where the first guess alone had none. With the 8B model the rise was smaller (92 to 96) for
one more wrong. The sorter's first guess alone would cover more (130 of 162) but is wrong about one time in three, and about one
waiting sentence in three that carries no tag would get a suggestion; the helper offered on none of those with 14B. About 40% of the
waiting sentences that carry a tag still get no suggestion and wait for the person's own tap, as before; nothing reaches an app
without it.

One made-up person, mostly English, one run per model, on a Mac doing other work (seconds: 14B 907 + 345, 8B 531 + 172). Your notes
may differ. The ranges are wide: 99 offers cannot tell a 1% wrong rate from a 5% one.

## Not measured here

The person's real taps (a simulation counts cards); other languages; a person's own notes; neighbouring sentences withheld by the
helper's own checks; the locked-areas switch (off by default); learning from approved cards (not run, see `gates/p1/tune.md`).
