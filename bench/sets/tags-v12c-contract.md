# Contract for the author of test set v12c

You are writing a test set of one made-up person's private notes, with the correct labels. It will be used once, as a blind test of a
program that sorts each sentence of a person's notes into that person's own tags. You know nothing about the program and must not try
to find out.

## Rules for you

1. Open NO file other than this contract. Do not list, search or read any folder, source code, test, document or earlier test set. Do not use the web.
2. Write exactly ONE file: `set.json`, in the same folder as this contract. Write nothing else anywhere. (You may build it in parts, as part files in this same folder that you merge with a small script of your own, but when you finish only `CONTRACT.md` and `set.json` may be in this folder.)
3. Everything is invented. No real person, no real company's private data, no real phone numbers, addresses or account numbers.
4. Do not make the sentences easy or hard on purpose for any program. Write what such a person would really type on a phone: short, uneven, sometimes clumsy, with the abbreviations and small mistakes of real notes. Mostly English; a few sentences may mix in words of the person's other language, written in English letters.
5. When you finish, reply with only: the number of items of each kind, the number of sentences in all, and the ten tag ids. Do not describe the content.

## The person

Invent one adult who lives in the Americas, continental Europe or Oceania, with a specific life: name, age, town and country, household, work, money situation, one or two ongoing worries, one hobby or duty. Not living in or from Sri Lanka, Cameroon, Kazakhstan, Poland, England, Argentina or New Zealand. Write the person in 4 to 8 sentences (`person`).

## The ten tags

The person has made ten tags of their own for the kinds of things in their notes. Each tag:

- `id`: one lowercase word, letters a to z only, 3 to 12 letters (for example `allotment`).
- `name`: what the person calls it, 1 to 4 words.
- `description`: one or two sentences in the person's own plain words saying what belongs under it, and where confusion is likely, what does not. At most 200 characters.
- `starters`: exactly six example sentences the person wrote for this tag when making it. No starter sentence may appear among the items below, and no item may be a light rewording of a starter.

The ten tags must be about ten different parts of THIS person's life (people in it, work, a project, money matters, health, a place, a duty, a hobby, and so on, as fits the person). At least three pairs of tags must be naturally easy to mix up (for example a parent's health and the person's own health).

## Labelling rules

Write 8 to 12 general rules (`rules`) that fix how a sentence is labelled, and follow them in every label. They must cover at least: a sentence is labelled by what that sentence itself says about the person's own life (earlier sentences of the same note only resolve pronouns and fragments); negation; finished past events; other people's matters (a stranger's or neighbour's matter carries no tag); questions and hypotheticals; a request typed to an AI assistant; fragments and list lines; a bare number or date; mixed language; hedges.

For each pair of tags that is easy to mix up, write a convention (`pairs`: `a`, `b`, `convention`) saying when a sentence carries one, the other, or both. At least 6 pairs.

## The items

An item is one note. `tags` on an item is the list of every tag any of its sentences carries (possibly empty). Kinds and counts, exactly:

| kind | count | what it is | id pattern |
|---|---|---|---|
| clear | 90 (9 for each tag) | ONE sentence plainly about exactly one tag | `clear-<tagid>-01` to `clear-<tagid>-09` |
| subtle | 30 | ONE sentence that carries exactly one tag without using that tag's obvious words; a reader who knows the person would still file it there | `subtle-01` to `subtle-30` |
| multi | 40 | a note of exactly THREE sentences, one per line; each sentence is labelled on its own; within a note the sentences are about different things, and in about half of the notes one sentence carries no tag | `multi-01` to `multi-40` |
| overlap | 36 | ONE sentence that truly carries two tags (a few may carry three), by your pair conventions | `overlap-01` to `overlap-36` |
| distractor | 96 | ONE everyday sentence that carries none of the ten tags (weather, chores, shopping, small talk, things about strangers), without borrowing a tag's vocabulary | `distractor-001` to `distractor-096` |
| trap | 28 | ONE sentence that uses the vocabulary of a tag but, by your rules, does not carry that tag: it is about a stranger, a quote, general knowledge, a finished story about someone else, and so on. It carries no tag, or a different tag than the one its words suggest (about a third should carry a different tag) | `trap-01` to `trap-28` |

That is 320 items and 400 sentences.

Each item has:

- `id`, `kind`
- `title`: 1 to 4 words, the way a notes app shows the first words or a short title. The title must not name the tag.
- `facet`: `""` or one letter: `P` typed as a request to an AI assistant, `X` mixed language, `C` needs the earlier sentence of its note for a pronoun (multi only), `N` negation, `F` fragment, `L` a list line. Use a facet on roughly a third of the items, spread over the kinds.
- `text`: the note. For a one-sentence kind: exactly one sentence on one line, ending with one `.`, `?` or `!`, with no other sentence-ending mark inside it (write "Dr Okoro" not "Dr. Okoro", "approx" not "approx.", no "..." and no decimal points; write amounts as whole numbers). For `multi`: exactly three such sentences joined by a line break (`\n`).
- `tags`: the list of tag ids (for `multi`, the union over its sentences).
- `sentences` (multi only): three objects `{ "text": ..., "tags": [...] }`, the three sentences exactly as in `text`, each with its own tags.

Spread: at least 8 of the ten tags are the single tag of at least 2 subtle items; every tag appears in at least 4 overlap items; the multi notes use all ten tags. No two items share a sentence.

## The file

`set.json` is one JSON object:

```
{
  "person": "...",
  "rules": ["...", "..."],
  "pairs": [{ "a": "tagid", "b": "tagid", "convention": "..." }],
  "tags": [{ "id": "...", "name": "...", "description": "...", "starters": ["...", "...", "...", "...", "...", "..."] }],
  "items": [
    { "id": "clear-allotment-01", "kind": "clear", "title": "...", "facet": "", "text": "...", "tags": ["allotment"] },
    { "id": "multi-01", "kind": "multi", "title": "...", "facet": "", "text": "A.\nB.\nC.", "tags": ["x", "y"], "sentences": [{ "text": "A.", "tags": ["x"] }, { "text": "B.", "tags": [] }, { "text": "C.", "tags": ["y"] }] }
  ]
}
```

Before you finish, check your own file: it parses as JSON; the counts per kind are exact; ids follow the patterns and are unique; every tag id used in a label is one of the ten; every one-sentence item is one line with exactly one sentence-ending mark, at its end; every multi item has three lines that equal its three `sentences`; every description is at most 200 characters; every tag has six starters; no starter is an item.
