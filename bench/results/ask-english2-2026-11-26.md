# English accuracy of record, set 2 (written by fill-docs.sh from the run folders)

Set: askeval/english2-2026-11-26, eight made-up people by a code-blind author, 160 answerable and 32 locked questions. Registration sha256 101a305eb06a3c5162285681fe9a9a8b7c013e3caa41c3c95b47dacd6903ec09. Bars: PREREG-english-2.md, written before any run on this set.
Arm C (of record): build 8377a709084cfbf4d0ad1d68433c2382a86cc794, run folder english2-8377a70. Arm A: build 8799c1a7626010985e8134dc8ad0b32b65bfd7e9, run folder english2-8799c1a. One run each, the first run of each build counts. Scorer: exact.

| Measure | Arm C | Arm A | Bar | Verdict |
|---|---|---|---|---|
| Every needed note in the top 5 | 158 of 160 | 159 of 160 | at least 152 of 160 and not more than 4 below A | met |
| Every needed note on the first page | 159 of 160 | 160 of 160 | at least 156 of 160 | met |
| Locked note returned | 0 of 32 | 0 of 32 | 0 of 32 | met |
| Keyword fallback searches | 3 | 2 | 0 | not met |

Top 5, arm C: 98.8%, 95% Wilson range 95.6% to 99.7%.
The bars written before the run are not all met. Searches that fell back to keyword search: 3; the bar is zero (build 8799c1a7 had 2 on the same set).

Reported beside it: on the same second set, build 77e699b8, where the search model on this Mac saw only words from the notes, read 128 of 160 in the top five and 141 of 160 on the first page, and returned a locked note for 0 of 32 locked questions. Having seen those totals only, the maintainer chose the current rule (security control 255).
This is arm C of PREREG-english-2-addendum-C.md, written before arm C ran. The set had been run before on arms A and B; only their totals were seen and no per-question result was opened.

| Arm B, build 77e699b8e4111db4cd2fb727f8a303394953778c, run folder english2-77e699b | Result |
|---|---|
| Every needed note in the top 5 | 128 of 160 |
| Every needed note on the first page | 141 of 160 |
| Locked note returned | 0 of 32 |
| Keyword fallback searches | 5 |

Set 1 (development, not the claim): 134 of 160 on e9ee710 against 158 of 160 on 8799c1a. Its changes question by question were looked at while that fall was repaired.

| Person | Top 5 (C) | First page (C) | Locked returned (C) | Keyword fallbacks (C) | Top 5 (A) |
|---|---|---|---|---|---|
| e01 | 20 of 20 | 20 of 20 | 0 of 4 | 0 | 20 of 20 |
| e02 | 19 of 20 | 20 of 20 | 0 of 4 | 0 | 19 of 20 |
| e03 | 20 of 20 | 20 of 20 | 0 of 4 | 1 | 20 of 20 |
| e04 | 19 of 20 | 19 of 20 | 0 of 4 | 1 | 20 of 20 |
| e05 | 20 of 20 | 20 of 20 | 0 of 4 | 0 | 20 of 20 |
| e06 | 20 of 20 | 20 of 20 | 0 of 4 | 1 | 20 of 20 |
| e07 | 20 of 20 | 20 of 20 | 0 of 4 | 0 | 20 of 20 |
| e08 | 20 of 20 | 20 of 20 | 0 of 4 | 0 | 20 of 20 |

Validity: every build and exact-score step exits 0; 8 of 8 person hashes match before and after; no unpaired note and no unnamed result.
