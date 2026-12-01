# Wave 4, retrieval (R-RET): does the AI's first search return the notes it needs? First blind run, ten unseen people, 2026-11-22

An extract. The run records, the person files and the scoring tool are kept outside this repository (the project's `askeval/wave4-2026-11-20/retrieval/` (scorer v1), `retrieval-v2/` (scorer v2) and `tools/score-retrieval.mts`); only counts and the SHA-256 of the two summary files and of the scorer are given. No question, note, title or answer is copied.

**What was measured.** For each everyday question (single and two-part) of ten made-up people, an app stand-in connection (everyday areas, personal and public notes, no answers tool) called `search` once with the question as written, and the results were scored mechanically against the authors' own answer key (each question's note ids): no model and no judgement. The measure and the bar were written before any retrieval output of the ten people existed: Amendment 4 of `bench/sets/README-ask-wave4-2026-11-20.md`, commit dfad1b7. The code was a snapshot of commit 5312dd5 (its retrieval and search code is unchanged from 20b1ca8, checked by diff before the run); the vaults were rebuilt from the same ten person files. First run on the people, nothing in retrieval tuned on it.

- strict: every keyed note of the question is among the first 5 results;
- lenient: at least one keyed note is among the first 5 results;
- first page: every keyed note is anywhere in the first page of results.

The bar set in advance: strict at least 95 percent pooled.

**Disclosure: two scorers.** The first scorer (v1) matched each result to a keyed note by the note's title. Many of the ten people's notes have no title, so v1 under-counted: it gave strict 134 of 201 (66.7%). The scorer was then fixed to match by the note's text (validated on development persons, not on the ten) and run again (v2). Both numbers are reported; the v2 number is the one the scorer was fixed to produce, and it was fixed after v1 was seen. The retrieval itself was not changed between v1 and v2.

**Source files and SHA-256 (kept outside the repository).**
- `retrieval/summary.jsonl` (scorer v1): 9bd666be253cb8d5ce157b45f857b7bfc4e78a98aa759f25de40e2cbb14ea9ab
- `retrieval-v2/summary.jsonl` (scorer v2): 447085db7a7bdb32a017ffdc57c8348c5f624d223553abc20130354457ec7e44
- `tools/score-retrieval.mts`: 7c7ad7923a385cc85aa56587e0bf24d49e9a0826e7b80ce914a5707fa5e513ba

## Pooled (201 everyday questions)

| measure | scorer v2 (by note text) | share, 95% Wilson range | scorer v1 (by title) |
|---|---|---|---|
| strict: every needed note in the first 5 results | 183 of 201 | 91.0% (86.3% to 94.3%) | 134 of 201 (66.7%; 59.9% to 72.8%) |
| lenient: at least one needed note in the first 5 | 187 of 201 | 93.0% (88.6% to 95.8%) | 147 of 201 (73.1%) |
| first page: every needed note on the first page | 185 of 201 | 92.0% | 136 of 201 (67.7%) |

The bar of 95 percent strict is NOT MET (91.0 percent; the lower end of its range is 86.3 percent).

## Per person

| person | everyday | strict (v2) | lenient (v2) | first page (v2) | strict (v1) | locked questions | locked: the keyed note was among the results |
|---|---|---|---|---|---|---|---|
| p01 | 21 | 21 | 21 | 21 | 12 | 4 | 0 |
| p02 | 20 | 19 | 19 | 20 | 17 | 4 | 0 |
| p03 | 20 | 20 | 20 | 20 | 14 | 4 | 0 |
| p04 | 20 | 19 | 20 | 20 | 12 | 4 | 0 |
| p05 | 20 | 19 | 19 | 19 | 13 | 4 | 0 |
| p06 | 20 | 19 | 19 | 19 | 11 | 4 | 0 |
| p07 | 20 | 14 | 17 | 14 | 15 | 4 | 0 |
| p08 | 20 | 16 | 16 | 16 | 12 | 4 | 0 |
| p09 | 20 | 19 | 19 | 19 | 13 | 4 | 0 |
| p10 | 20 | 17 | 17 | 17 | 15 | 4 | 0 |

Locked questions, as a privacy signal and not a score: 0 of 40 had the keyed note among the results, in both scorers. (A note with everyday lines may appear legitimately; a locked line itself is not delivered, which the gate and the twin tests show.)

## Not covered

Retrieval only: what an AI then writes from the notes is not measured here, and the connected-app answer accuracy on the ten people is not measured (usage limit until 2026-11-26). One machine, ten made-up people, one embedder, search with the question as written (an app may search better), English-led questions. The scorer was fixed after the first scoring (disclosed above). No per-person range is given.
