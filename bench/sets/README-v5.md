# Blind set v5 for the tag layer

Written on 2026-11-12 by four code-blind authors. Each was told to open no file except its contract (`persona.json`, written by
the first author) and to write only its own output; each tool log shows one read and one write (the first author one write). Nobody
opened the source, the tests, the docs or an earlier set. The labels are the authors' own; no second person reviewed them.

| Part | Author | Content |
|---|---|---|
| persona, 10 tags, 9 pair conventions, 10 labelling rules | author 1 | a Mozambican long-haul truck driver; tags health, family, money, work, papers, home, faith, community, beira, school |
| clear, 120 items (12 per tag) | author 2 | |
| subtle 40, multi 50, overlap 50 | author 3 | |
| distractor 125, trap 35 | author 4 | |

420 items, 646 sentences, 82 sentences carrying two or three tags. Facets: 55 prompts to an AI, 49 non-English or code-switched, 28 context
dependent, 26 negated or past, 30 fragments, 25 lists, 13 long notes, 194 plain. Known gaps: prompts to an AI are 13% of items (the third
author wrote about 9 of its 140); the set has no non-Latin script (the persona does not write one).

## Fixed before it was scored

`tags-v5.sha256` holds the SHA-256 of `tags-v5.json`; `tests/bench-tags-v5.test.ts` fails if the bytes change. History of the bytes:

1. First merge: `a81261e7c6e770c5...`. The first run swept the 710 sentences and then stopped: the product's own tag creation refuses a
   description longer than 200 characters (`src/context/tags.ts`), and five of the author's were longer (health 249, money 203, papers 210,
   home 221, beira 227). No score was produced and none was seen.
2. The first author (resumed, same hard rules) rewrote ONLY those five descriptions to at most 190 characters keeping the same boundary;
   merged again: `e93b97047169eab0...`. Labels, items and pair conventions are untouched. The first scored run is on these bytes.

Any run after the first on this set is a development run, not a result.

**Public export.** Each set file is fixed by its SHA-256, so the files in this repository are never edited. Any field in a set file that names the model or tool that wrote the set is removed in the public export only (`scripts/package-release.sh` runs `scripts/export-filter.mjs` on the exported copy); the set files in the repository carry no such field today. The authors of the sets were AI agents.
