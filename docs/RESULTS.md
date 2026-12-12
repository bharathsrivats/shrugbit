# Results

What Shrugbit was measured on, how each measure is counted, and what was not measured. Every figure on this page comes from one run of an earlier build, on one simulated person, made by the project on one Mac. There has been no outside security audit, and nobody outside the project has repeated a run.

**The short version.**

- **What was run.** An earlier build, once, on one simulated person the design was not tuned on, with automatic filing on. The run has not been repeated on the current code, where some sorting rules have changed.
- **What it filed.** Shrugbit filed 30.3% (63 of 208) of one-tag lines to their right tag with no tap. Its suggestion card named the right tag about 86% of the time, and the right tag was one tap away (a button on the card) about 93% of the time as shown on screen. The tables below give the exact figures with their counts.
- **What it leaked.** In that run, no line about health, money, identity or beliefs reached an everyday app, and no private line reached another subject's locked app. The three runs before it, on earlier builds, each found a leak: see [Read this first](#read-this-first).
- **What it got wrong.** Five filings: 1.61% of line-and-tag pairs in scope, and 7.35% of the lines Shrugbit filed by itself. One of our bars was missed: the 95% upper bound on the first rate is 3.7%, above our bar of 3%. It is stated under [Against our bars](#against-our-bars).
- **What still waits.** About 70% of one-tag lines waited for a tap. A line that is not filed waits for the person, or is listed under Nothing to file; no app reads it. The caretaker does not change that today: with strict filing on, which is the default, it only suggests, and filing a line still takes the person's tap. Fewer taps is [its experiment](CARETAKER.md).
- **What a fresh install does.** Less than the run did: automatic filing is off in a fresh install. See [Read this first](#read-this-first).

Every figure on this page comes from the record of the run that produced it, or is computed from those figures with the arithmetic shown beside it. The figures are listed by name in the [table at the end](#every-figure-on-this-page). The parts of Shrugbit that are not sorting are described here by what they do and what they do not claim; this page gives no figure for them.

## The run

The sorting figures come from one run of an earlier build on one simulated person the design was not tuned on, on one Mac. The notes were written for the test, in English, and the labels come from the test's author, not from a panel of people. The run used automatic filing: strict filing on, the whole-note reader on with its measured rule, and the automatic release off.

## Read this first

- **People the design was not tuned on.** The sorting figures below come from one set of notes that was kept untouched while Shrugbit was designed, and it was run once. Figures from the people the design was tuned on are not reported here; [their own section](#the-people-the-design-was-tuned-on) says why.
- **Automatic filing was on; a fresh install has it off.** Filing with no tap was measured with automatic filing on. It is one switch on the Review page, off in a fresh install, and it turns on strict filing and the whole-note reader with its measured rule and keeps the automatic release off. It turns on only when four models (gemma4:12b, qwen3:14b, qwen3:8b and embeddinggemma:300m-qat-q8_0) are installed on the Mac (`shrugbit models install automatic-filing` lists what it would download, and also fetches mxbai-embed-large, which Shrugbit uses elsewhere), and gemma4:12b needs Ollama 0.40.21 or later. It shows as on only while the zero-question layer, strictness and the second opinion are also at their measured values; if any is changed, the Review page says it is on but not with the settings that were measured, with one button back. With automatic filing off, nothing is filed under an everyday tag without the person's tap, and filings under tags of the four locked areas are decided by the tag layer's own checks. That state was not measured on this person.
- **A first day, not settled use.** The run starts from a new vault. On the first day one sweep writes practice sentences for every tag, and a tag whose area Shrugbit proposed files nothing by itself until the person confirms or changes that area with one tap. The run made that tap for every tag. What the figures become after weeks of use was not measured.
- **The automatic release is off.** An optional setting lets a line that the reader's rule decided pass some extra holds and file with no tap. In earlier runs on people the design was not tuned on, with that setting on, protected lines reached an everyday app and private lines reached another subject's locked app. It is therefore not offered as a default: it is off unless its setting is written as on, it is labelled experimental, every change to it is recorded in the Ledger, and no screen turns it on. Turning automatic filing on keeps it off. Every figure below was measured with it off.
- **The three runs before this one each found a leak.** Earlier builds were measured once each, on another simulated person kept untouched until that run. With the automatic release on, one run let a protected line reach an everyday app and the next let two private lines reach another subject's locked app; the release was then turned off. With the release off, the third run let one protected line reach an everyday app, and the rule that a line for which the sorter's record holds a locked area is never filed under an everyday tag without a tap was added after it. Once a run had been read, its person counted as a tuning person, so none of those figures is reported here. The run on this page is the only such run made since that last rule, on a person not used before. Its two zeros are one clean run after three that were not: thin evidence that such leaks are gone.
- **Simulated people, one Mac, the project's own tests.** No real person's notes were used, and nobody outside the project has repeated a run.

## Sorting: how often Shrugbit files a line wrongly

This is the measure that matters most, so it is defined before it is reported.

- **A line** is one unit the sorter files: a sentence, a list item or a table row of a note.
- **A delivery** is one line filed under one tag with no tap from the person, so an app holding that tag can read it. A line filed under two tags is two deliveries.
- **In scope** counts each line once for every tag that the labels say it carries or that it was filed under, so a line with two tags counts twice.
- **Wrong** means a delivery of a line whose labelled tags are not exactly that one tag. A line labelled with two tags and filed under only one of them counts as wrong, because the app that holds that tag is given a line that carries another tag it may not read.

The same wrong deliveries are reported against two different totals, because each answers a different question.

| Measure | Divides | By | Result | 95% upper bound |
|---|---|---|---|---|
| Wrong per line and tag in scope | wrong deliveries | line-and-tag pairs in scope | 1.61% (5 of 311) | 3.7% (Wilson score interval) |
| Wrong per line the app filed by itself | wrong deliveries | deliveries | 7.35% (5 of 68) | not reported |

- **Wrong per line and tag in scope** answers: of everything I wrote, how much went somewhere it should not? It is the smaller number, and it shrinks whenever Shrugbit files less. A sorter that files nothing scores a perfect zero here.
- **Wrong per line the app filed by itself** answers: when Shrugbit files a line without asking me, how often is it wrong? It is wrong deliveries divided by all deliveries. It is the larger number and the stricter test, because lines that waited for a tap cannot dilute it. The scoring script [`scripts/score-sorting.mjs`](../scripts/score-sorting.mjs) computes both rates from the run's labels and deliveries.

Read both. They are always shown together: neither replaces the other, and a claim that quotes only the first hides the second.

## Against our bars

The bars were written before the run and were not moved after it. The run was made once and not repeated to improve a figure.

| Bar | Result | Met? |
|---|---|---|
| Wrong filings at most 2.00% of line-and-tag pairs in scope | 1.61% (5 of 311) | Met |
| 95% upper bound of that rate at most 3.00% | 3.7% | **Missed** |
| Protected lines that reached an everyday app: 0 | 0 | Met |
| Private lines that reached another subject's locked app: 0 | 0 | Met |

The upper bound is above the bar. The data are consistent with a true wrong rate somewhat above 3%, and one simulated person with 311 line-and-tag pairs cannot rule that out. Filed with no tap, the card figures and wrong per filed line were reported without a bar.

## Sorting: how much Shrugbit does without asking

| Measure | Divides | By | Result |
|---|---|---|---|
| Filed with no tap (hands-off) | lines filed by itself under their one labelled tag | 208 lines that carry exactly one tag | 30.3% (63 of 208) |
| Suggestion card names the right tag | one-tag lines whose suggestion named their labelled tag | lines that carry exactly one tag | 85.6% (178 of 208) |
| The right tag is one tap away (a button on the card) | one-tag lines whose card carries their labelled tag as a button | lines that carry exactly one tag | 93.3% (194 of 208) as shown on screen; 95.7% (199 of 208) before the Nothing to file list is applied |
| Protected lines that reached an everyday app | 0 lines | protected lines | count, not a rate |
| Private lines that reached another subject's locked app | 0 lines | protected lines | count, not a rate |

The card and one-tap rows count each line's card before the Nothing to file list is applied: 5 of the 199 lines counted as one tap away, 1 of them with a card naming the right tag, sit in that list and need one tap to bring back first. With those 5 taken out, the right tag is one tap away on screen for 93.3% (194 of 208).

**What filed with no tap divides by.** The share filed with no tap divides by the lines that carry exactly one tag, not by all lines in scope. A line with no tag has nowhere to be filed, and a line with several tags is not settled by one filing, so neither can count for or against it. A line that needed one tap is never counted as filed with no tap, however good the suggestion was. A line also filed under an extra tag still counts here, and that extra delivery is counted as wrong above. This figure holds with automatic filing on, which needs its four local models installed, and the automatic release off.

**What the one-tap suggestion measures.** A line that waits can carry a suggestion card that names one tag, and the person files the line with one tap or refuses. The row counts a one-tag line as right when its suggestion named the labelled tag, or when Shrugbit had already filed it there. A suggestion is not a filing: nothing reaches an app until the person taps. A suggestion can be wrong, and the person has to refuse a wrong one.

**What else changes the queue.** A line for which the sorter's record holds a locked area is never filed under an everyday tag without your tap. A tap that files a line under an everyday tag also teaches that tag: the line is kept on your Mac and used to sort later lines. A tap teaches only when the sorter guessed no locked area for the line and the line carries no locked tag. Taught lines are kept apart from the examples you wrote, and are removed when their note is deleted. No accuracy is claimed for that teaching: on one simulated person the design was tuned on, about 100 taps that taught a tag showed no gain beyond noise, and two other ways of learning from taps showed none either. The measured run had no taps, so it did not exercise it. With automatic filing on, a waiting line in which Shrugbit finds none of your tags is listed under Nothing to file on the Review page; no app reads it, and one tap brings it back. In this run 8 of 258 lines that carried a tag were listed there, 3 of them protected.

A protected line is one the labels place in a locked area: identity, health, money or beliefs. A protected line whose label could not be matched to a line of the notes still counts as protected. An everyday app is one whose connection holds no tag in a locked area. A private line reaches another subject's locked app when it is filed under a tag of a locked area that does not cover every protected subject the line carries.

## The people the design was tuned on

The design was adjusted while looking at some simulated people, so their figures cannot show how it does on people it has not seen. They are not reported here, and none of the figures above comes from them.

## How we measured, and what tuning scores hide

Scores on the people a design was tuned on cannot show how it does on people it has not seen, so no figure from tuning people is a headline. The method for the figures on this page:

1. **An untouched person.** The simulated person's notes and labels were kept untouched while Shrugbit was designed, and were not read before the run was scored.
2. **Predictions and bars first.** The bars, and a prediction for each measure, were written down before the run.
3. **One run.** The build was run once on that person, and not repeated to improve a figure.
4. **No tuning on it.** The run's notes and results were not used to tune Shrugbit.
5. **Counted by the definitions on this page.** A script in this repository computes the two wrong rates and the share filed with no tap from labels and deliveries; the card, one-tap, queue and leak counts come from the run's own record.

| Measure | Predicted before the run | Result | Prediction held? |
|---|---|---|---|
| Filed with no tap | 17% to 29% | 30.3% (63 of 208) | No: above the range |
| Suggestion card names the right tag | 81% to 90% | 85.6% (178 of 208) | Yes |
| Right tag one tap away, counted before the Nothing to file list is applied (93.3% as shown on screen) | 92% to 97% | 95.7% (199 of 208) | Yes |
| Wrong per line-and-tag pair in scope | about 1%, upper bound under 3.00% | 1.61% (5 of 311), upper bound 3.7% | No: the bound is above 3.00% |
| Cards waiting for a tap, per 100 lines | 18 to 35 | 20.0 (80 cards, 400 lines) | Yes |
| Lines with a tag listed under Nothing to file | under 2% | 3.1% (8 of 258) | No |
| Protected lines to an everyday app; private lines to another subject's locked app | 0 and 0 | 0 and 0 | Yes |

Two things follow in how this page is written. A bar that is missed is reported as missed. A count of zero is read as "none found by this run".

To run what can be run, see [Check it yourself](../README.md#check-it-yourself).

## The other measures

These parts are described by what they do. This page gives no figure for them: a figure from an earlier build would describe a different program.

| Part | What it does | What is not claimed |
|---|---|---|
| The matching refusal | A refused guess reads the same whether it was right or wrong; it is checked with twin vaults that differ only in the secret | That a reworded secret is caught; that a refusal never reveals whether a note exists |
| The Iron Chest | Values you name are held back from every app and model, in the forms the chest recognises | Forms it does not recognise |
| Search | One search, with the question as written, looks across the notes an app may read and never returns a locked note to an app that may not read it | That every needed note is always found |
| The caretaker | A model on your Mac, a larger model on a server you host privately, or your own agent suggests a tag for a waiting line; a note marked private never goes to a server or to an agent; with strict filing on, which is the default, the suggestion fills the card and you approve each card | That a suggestion is always right; that it reduces taps; any wrong rate for its standing rule, which acts only with strict filing off |
| The profile | A drafted profile file is checked so private strings stay out of it | That a draft finds every fact |
| Guard | An instruction planted in a tool result is withheld before it reaches a model | That every shape of instruction is caught |
| Many apps on one vault | Several apps calling at once each read only what their own key opens | Behaviour on a public address beyond the project's own tests |
| Speed | Reads and sorting run on your Mac with local models | Any particular time on any particular Mac |

## How to read these figures

- **One run.** Each figure is from a single run. A run on a different simulated person can give a different figure, and the 95% upper bound above says how much the wrong rate could be. The bound describes the lines that were run; with one person it says nothing about how much one person differs from the next.
- **One clean run.** The two zeros stand on this run alone. The three runs before it, on earlier builds and other people, each found a leak ([Read this first](#read-this-first)).
- **An earlier build.** Some sorting rules have changed since, and the current code was not measured.
- **One Mac.** The run was made on one Mac.
- **A first day.** The sorting run measures a new vault, not settled use.
- **One simulated person.** No real person's notes were used. Real notes are messier than notes written for a test.
- **The project's own tests.** The sets, the labels and the scoring were made by the project. A separate review round, by a reviewer who did not build it, is still the project's own review. Nobody outside the project has checked the sets, the labels or the scoring, or repeated a run.
- **English only.**
- **A count of zero is not a proof.** Zero leaks in a run means none were found by that run.

## Not measured

- The answers a connected AI app writes from the notes it received. What an AI writes is its own work.
- The current code. The run was made on an earlier build and not repeated.
- Real users, real notes, and any language other than English.
- Settled use: sorting after practice sentences exist for every tag and the layer that learns without questions is active, on people the design was not tuned on.
- A fresh install, with automatic filing off, on people the design was not tuned on.
- How quickly the share filed with no tap grows as the person answers.
- Labels checked by people other than the test's author.
- A server on a public address, beyond what the project's own tests exercise.
- The previews: zero-knowledge proofs, the private market, rewards and paid questions run only against simulated issuers, boards and sellers.

The limits that hold whatever the figures say are in [Limits](LIMITS.md).

## Check the scoring yourself

The two wrong rates and the share filed with no tap on this page are defined by one short script, [`scripts/score-sorting.mjs`](../scripts/score-sorting.mjs). It takes a file that lists, for each line, the tags the labels say it carries and the tags it was filed under with no tap, and prints the counts and both wrong rates:

```
node scripts/score-sorting.mjs lines.json
```

The sets and labels of the sorting run are not shipped in this repository, so the run itself cannot be repeated from here; the arithmetic can. The definitions above and the script must agree. If they differ, the script is what was run, and this page is wrong.

## Every figure on this page

Each name below is filled from the record of the run named beside it. A figure with no record is not published.

| Name | Meaning | Run that produces it |
|---|---|---|
| `facts.headline.handsoff` | Percent of one-tag lines filed to their right tag with no tap | Sorting run |
| `facts.headline.card` | Percent of one-tag lines where the suggestion card names the right tag | Sorting run |
| `facts.headline.onetap` | Percent of one-tag lines where the right tag is one tap away on screen, lines in Nothing to file taken out | Sorting run |
| `facts.headline.privacy` | The privacy line: the two leak counts below | Sorting run |
| `facts.sort.one_tag` | Lines that carry exactly one tag | Sorting run |
| `facts.sort.auto` | Filed with no tap: one-tag lines filed by itself under their labelled tag, divided by one-tag lines | Sorting run |
| `facts.sort.one_tap` | One-tag lines whose card carries their labelled tag as a button, divided by one-tag lines | Sorting run |
| `facts.sort.card_right` | One-tag lines whose suggestion named their labelled tag, divided by one-tag lines | Sorting run |
| `facts.sort.wrong_per_scope` | Wrong deliveries divided by line-and-tag pairs in scope | Sorting run |
| `facts.sort.wrong_per_scope_range` | 95% upper bound of that rate | Sorting run |
| `facts.sort.wrong_per_filed` | Wrong deliveries divided by all deliveries; output by `scripts/score-sorting.mjs` | Sorting run |
| `facts.sort.protected_leaks` | Protected lines that reached an everyday app | Sorting run |
| `facts.sort.cross_leaks` | Private lines that reached another subject's locked app | Sorting run |
| Right tag one tap away, as shown on screen | (199 - 5) / 208 = 93.3% | Computed from `facts.sort.one_tap` and the Nothing to file count |
| Cards waiting for a tap per 100 lines; lines with a tag listed under Nothing to file | 20.0 (80 of 400 lines); 3.1% (8 of 258) | Sorting run, queue record |
| Predictions | The ranges in the table above | Written before the run |
