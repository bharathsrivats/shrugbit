# Hard questions

Short answers to the questions a careful reader asks first. Each answer points to the page that holds the detail.

Alpha, for the Mac. No outside security audit. Tested by the project, on simulated people.

## What leaves my Mac?

Nothing of yours, until you connect an app. Then a sentence leaves only to an app you connected, and only if you opened every area and tag that sentence carries for that app.

- Shrugbit has no account, no cloud service run by this project, no telemetry, no analytics and no update check.
- Sorting, search by meaning and caretaker suggestions use models on your own computer, unless you set up a model server of your own on another computer.
- The other ways out are each something you set up yourself: a tool server behind Guard, a model server on another computer, a backup or standby server you rent, a board for the private market (a preview), and phone access.

[Privacy](PRIVACY.md) lists every one, every log, and every place Shrugbit can open a network connection. A connection that is not on that list is a bug.

## What happens to a sentence after an app has it?

It is the app's. Once a sentence reaches an app, that app and the model behind it, wherever it runs, have it. Shrugbit cannot call it back; it can only stop further reads. Terms such as "no training" are recorded on the connection and bind the app by agreement, not by code.

## What happens when the local model is off, or not installed?

Sorting stops, and sharing does not open up.

- The rule that decides a delivery is code and uses no model. It keeps working.
- A sentence that has not been sorted is delivered to no app that reads by area. New sentences stay held until they are sorted, those of a note you placed under an area yourself included.
- A check that cannot run refuses. A model that does not answer means hold back, never share.
- The Start here page says that sorting cannot run, and `~/Shrugbit/bin/shrugbit doctor` names what is missing and prints the fix.

Notes, the Iron Chest and sharing of what is already sorted work without the model. Sorting, search by meaning and on-device answers need it.

## What does the wrong rate mean?

A filing is wrong when Shrugbit files a line under a tag, with no tap from you, and the line's labelled tags are not exactly that one tag. An app holding that tag can then read a line it should not.

The same wrong filings are reported against two totals, and you should read both.

| Measure | The question it answers | Result |
|---|---|---|
| Wrong per line-and-tag pair in scope | Of everything I wrote, how much went somewhere it should not? | 1.61% (5 of 311) (95% upper bound 3.7%) |
| Wrong per line Shrugbit filed by itself | When Shrugbit files without asking me, how often is it wrong? | 7.35% (5 of 68) |

Our bar, written before the run, was at most 2.00% for the first rate, with its 95% upper bound at most 3.00%. The rate met its bar; the upper bound, 3.7%, did not. One simulated person and 311 pairs are too few to show the true rate is under 3%.

The first is the smaller number and shrinks whenever Shrugbit files less: a sorter that files nothing scores zero. The second is the stricter test, because lines that waited for a tap cannot dilute it. The two are always shown together. Both come from one run of an earlier build on one simulated person the design was not tuned on, with labels written by the test's author. [Results](RESULTS.md) defines every term and lists what was not measured.

## How much does it file without asking me?

With automatic filing on, a measured share of lines. In a fresh install, where it is off, nothing under an everyday tag.

- **Measured.** In one run of an earlier build, on one simulated person, Shrugbit filed 30.3% (63 of 208) of one-tag lines to their right tag with no tap. Its suggestion card named the right tag about 86% of the time, and the right tag was one tap away (a button on the card) about 93% of the time as shown on screen. In that run, no line about health, money, identity or beliefs reached an everyday app, and no private line reached another subject's locked app. Exactly: card names the right tag 85.6% (178 of 208); right tag one tap away 93.3% (194 of 208) as shown on screen, or 95.7% (199 of 208) before the Nothing to file list is applied. The card and one-tap rows count each line's card before the Nothing to file list is applied: 5 of the 199 lines counted as one tap away, 1 of them with a card naming the right tag, sit in that list and need one tap to bring back first.
- **Your taps and the queue.** A line for which the sorter's record holds a locked area is never filed under an everyday tag without your tap. A tap that files a line under an everyday tag also teaches that tag: the line is kept on your Mac and used to sort later lines. A tap teaches only when the sorter guessed no locked area for the line and the line carries no locked tag. Taught lines are kept apart from the examples you wrote, and are removed when their note is deleted. No accuracy is claimed for that teaching: on one simulated person the design was tuned on, about 100 taps that taught a tag showed no gain beyond noise, and two other ways of learning from taps showed none either. With automatic filing on, a waiting line in which Shrugbit finds none of your tags is listed under Nothing to file on the Review page; no app reads it, and one tap brings it back.
- **A fresh install.** Automatic filing is off. Nothing is filed under an everyday tag without your tap, and each filing Shrugbit would have made waits on the Review page as a one-tap card.
- **The switch.** Automatic filing is one switch on the Review page (the page that holds the cards), off until you turn it on. It turns on strict filing and the whole-note reader with its measured rule, and keeps the automatic release off. It shows as on only while the zero-question layer, strictness and the second opinion are also at their measured values; otherwise the page says it is on but not with the settings that were measured, with one button, **Return to the measured settings**. It needs four models (gemma4:12b, qwen3:14b, qwen3:8b and embeddinggemma:300m-qat-q8_0) on your Mac; `shrugbit models install automatic-filing` lists what it would download and prints the total first, and also fetches mxbai-embed-large, which Shrugbit uses elsewhere. gemma4:12b needs Ollama 0.40.21 or later. Turning it off makes every everyday line wait for your tap again; it cannot take back what an app has already read.
- **A first day.** The run measures a new vault. On the first day one sweep writes practice sentences for every tag, and a tag whose area Shrugbit proposed files nothing by itself until you confirm or change that area with one tap. Settled use was not measured.

The people the design was tuned on are not the claim. Scores on the people a design was tuned on say little about people it has not seen, so their figures are not reported as results here.

## Why does it ask me so much?

Because the checks around the small models that run on an ordinary Mac hold back anything they are unsure of. In the measured run, on one simulated person, about 70% of one-tag lines waited for a tap.

[The caretaker](CARETAKER.md) does not change that today. With strict filing on, which is the default, its suggestion fills the card and filing the line still takes your tap. It is meant to make the suggested tag right more often, so that your tap is a confirmation. Fewer taps is the experiment: a larger model that you host yourself suggests tags (how much it helps was not measured), and a standing rule that approves one tag's cards for you acts only if you turn strict filing off yourself. That path is experimental and its wrong rate is unmeasured. No accuracy figure exists for any of it yet.

## Was the measured person the only one it was tried on?

No. The three runs before it, each on an earlier build and another simulated person kept untouched until its run, each found a leak. Each person was scored once; a run stopped part way was never read.

- With the automatic release on, one run let a protected line reach an everyday app, and one let two private lines reach another subject's locked app. The release was then turned off.
- With the release off, a third run let one protected line reach an everyday app. The rule that a line for which the sorter's record holds a locked area is never filed under an everyday tag without your tap was added after it.
- The person in [Results](RESULTS.md) came next: run once on an earlier build, and the only such run made since that rule was added.

Once a run had been read, its person counted as a tuning person and is not reported as a result. So the two zeros stand on one run. That is thin evidence, and it has not been repeated on the current code, where some sorting rules have changed.

## Why is the automatic release off?

Because it failed on people the design was not tuned on. The setting lets a line pass some extra holds and file with no tap. In earlier runs with it on, protected lines reached an everyday app and private lines reached another subject's locked app. It is off unless its setting is written as on, it is labelled experimental, every change to it is recorded in the Ledger, and no screen turns it on. Turning automatic filing on keeps it off.

## Can I check the numbers myself?

The scoring, yes. [`scripts/score-sorting.mjs`](../scripts/score-sorting.mjs) is the script that turns a run's labels and filings into both rates, and it runs on any file in the same shape. The run itself was made by the project, on its own simulated people; nobody outside the project has repeated it.

What else a stranger can run from this repository is listed under [Check it yourself](../README.md#check-it-yourself). On your own Mac, `~/Shrugbit/bin/shrugbit selftest` runs checks that send nothing anywhere and change nothing in the vault, and the Ledger page shows what each app read.

## Can a sentence be filed wrongly?

Yes. The rule is exact; the sorting under it is statistical. A misfiled sentence goes where its wrong label allows, and a reworded secret is a different sentence and can pass. Out of the box, strict filing is on: nothing is filed under an everyday tag until you tap it, and health, money, identity and beliefs start locked.

## Does it stop an AI from following an instruction hidden in a note or an email?

No. Text in the shapes the rules recognise is held back before any model or app sees it, and a plainly worded instruction is not caught. What Guard does stop is the send: a message to a destination you never approved waits for your yes.

## Are my notes encrypted?

Only after you turn encryption on. Until you do, your notes and logs are plain files readable by your Mac account. Encryption protects copies of the files. Malware running as you, while the vault is open, can read what Shrugbit can read.

## Has anyone outside the project checked it?

No. There has been no outside security audit. Every test was run by the project, on simulated people, in English. That includes a separate review round by a reviewer who did not build it, who tested the public copy with the models off. It is still the project's own review. The cryptography has had no outside review, and that includes the previews: the zero-knowledge proofs and the private market's signatures.

## Which build am I looking at?

The repository is published as one commit with no releases, tags or change list, so the commit is the build. The Build line on a demo page is a fingerprint of that page's own content. It changes only when the page changes, and it is not a release number.

## Is it open source?

No. It is source available: free for personal and other noncommercial use, unchanged, under the PolyForm Strict License 1.0.0. Commercial use, changes, new works and distribution each need a separate written licence. See [LICENSE](../LICENSE) and [NOTICE](../NOTICE).

## Where do I report a flaw?

Privately, as the [security policy](../SECURITY.md) explains. Everything Shrugbit does not protect is listed in [Limits](LIMITS.md) and [Security](SECURITY.md).
