# Hard questions

Short answers to the questions a careful reader asks first. Each answer points to the page that holds the detail.

Alpha, for the Mac. No outside security audit. Tested by the project, on simulated people.

## What leaves my Mac?

Nothing of yours, until you connect an app. Then a sentence leaves only to an app you connected, and only if you opened every area and tag that sentence carries for that app.

- Shrugbit has no account, no cloud service run by this project, no telemetry, no analytics and no update check.
- Sorting, search by meaning and caretaker suggestions use models on your own computer.
- The other ways out are each something you set up yourself: a tool server behind Guard, a model server on another computer, a backup or standby server you rent, a board for the private market (a preview), and phone access.

[Privacy](PRIVACY.md) lists every one, every log, and every place Shrugbit can open a network connection. A connection that is not on that list is a bug.

## What happens to a sentence after an app has it?

It is the app's. Once a sentence reaches an app, that app and the model behind it, wherever it runs, have it. Shrugbit cannot call it back; it can only stop further reads. Terms such as "no training" are recorded on the connection and bind the app by agreement, not by code.

## What happens when the local model is off, or not installed?

Sorting stops, and sharing does not open up.

- The rule that decides a delivery is code and uses no model. It keeps working.
- A sentence that has not been sorted is delivered to no app that reads by area. New sentences stay held until they are sorted.
- A check that cannot run refuses. A model that does not answer means hold back, never share.
- The Start page says that sorting cannot run, and `~/Shrugbit/bin/shrugbit doctor` names what is missing and prints the fix.

Notes, the Iron Chest and sharing of what is already sorted work without the model. Sorting, search by meaning and on-device answers need it.

## What does the wrong rate mean?

A filing is wrong when Shrugbit files a line under a tag, with no tap from you, and the line's labelled tags are not exactly that one tag. An app holding that tag can then read a line it should not.

The same wrong filings are reported against two totals, and you should read both.

| Measure | The question it answers | Result |
|---|---|---|
| Wrong per line-and-tag pair in scope | Of everything I wrote, how much went somewhere it should not? | 1.61% (5 of 311) (95% upper bound 3.7%) |
| Wrong per line Shrugbit filed by itself | When Shrugbit files without asking me, how often is it wrong? | 7.35% (5 of 68) |

The first is the smaller number and shrinks whenever Shrugbit files less: a sorter that files nothing scores zero. The second is the stricter test, because lines that waited for a tap cannot dilute it. The two are always shown together. Both come from one simulated person the design was not tuned on, run once, with labels written by the test's author. [Results](RESULTS.md) defines every term and lists what was not measured.

## How much does it file without asking me?

With automatic filing on, a measured share of lines. In a fresh install, where it is off, nothing under an everyday tag.

- **Measured.** On one simulated person, on the frozen release build, Shrugbit filed about 25% of one-tag lines to their right tag with no tap. Its suggestion card named the right tag about 86% of the time, and the right tag was one tap away (a button on the card) about 96% of the time. In that run, no line about health, money, identity or beliefs reached an everyday app, and no private line reached another subject's locked app. Exactly: filed with no tap 30.3% (63 of 208); card names the right tag 85.6% (178 of 208); right tag one tap away 95.7% (199 of 208). The card and one-tap rows count each line's card before the Nothing to file list is applied: 5 of the 199 lines counted as one tap away, 1 of them with a card naming the right tag, sit in that list and need one tap to bring back first.
- **Your taps and the queue.** A line for which the sorter's record holds a locked area is never filed under an everyday tag without your tap. A tap that files a line under an everyday tag also teaches that tag: the line is kept as one of its examples on your Mac. A line with a sign of a private area teaches nothing. With automatic filing on, a waiting line in which Shrugbit finds none of your tags is listed under Nothing to file on the Review page; no app reads it, and one tap brings it back.
- **A fresh install.** Automatic filing is off. Nothing is filed under an everyday tag without your tap, and each filing Shrugbit would have made waits on the Review page as a one-tap card.
- **The switch.** Automatic filing is one switch on the Tags page, off until you turn it on. It turns on strict filing and the whole-note reader with its measured rule, and keeps the automatic release off. It shows "on" only while the zero-question layer, strictness and the second opinion are also at their measured values; otherwise it shows "on, not as measured", with one tap back to the measured settings. It needs four models (gemma4:12b, qwen3:14b, qwen3:8b and embeddinggemma:300m-qat-q8_0) on your Mac; `shrugbit models install automatic-filing` lists what it would download and prints the total first, and also fetches mxbai-embed-large, which Shrugbit uses elsewhere. Turning it off makes every everyday line wait for your tap again; it cannot take back what an app has already read.
- **A first day.** The run measures a new vault. On the first day one sweep writes practice sentences for every tag, and a tag whose area Shrugbit proposed files nothing by itself until you confirm or change that area with one tap. Settled use was not measured.

The people the design was tuned on score higher. Their figures are shown apart in [Results](RESULTS.md) and are not the claim.

## Why is the automatic release off?

Because it failed on people the design was not tuned on. The setting lets a line pass some extra holds and file with no tap. In earlier runs with it on, protected lines reached an everyday app and private lines reached another subject's locked app. It is off unless its setting is written as on, it is labelled experimental, every change to it is recorded in the decisions log, and no screen in this release turns it on. Turning automatic filing on keeps it off.

## Can I check the numbers myself?

The scoring, yes. [`scripts/score-sorting.mjs`](../scripts/score-sorting.mjs) is the script that turns a run's labels and filings into both rates, and it runs on any file in the same shape. The run itself was made by the project, on its own simulated people; nobody outside the project has repeated it.

On your own Mac, `~/Shrugbit/bin/shrugbit selftest` runs checks that send nothing anywhere and change nothing in the vault, and the Ledger page shows what each app read.

## Can a sentence be filed wrongly?

Yes. The rule is exact; the sorting under it is statistical. A misfiled sentence goes where its wrong label allows, and a reworded secret is a different sentence and can pass. Out of the box, strict filing is on: nothing is filed under an everyday tag until you tap it, and health, money, identity and beliefs start locked.

## Does it stop an AI from following an instruction hidden in a note or an email?

No. Text in the shapes the rules recognise is held back before any model or app sees it, and a plainly worded instruction is not caught. What Guard does stop is the send: a message to a destination you never approved waits for your yes.

## Are my notes encrypted?

Only after you turn encryption on. Until you do, your notes and logs are plain files readable by your Mac account. Encryption protects copies of the files. Malware running as you, while the vault is open, can read what Shrugbit can read.

## Has anyone outside the project checked it?

No. There has been no outside security audit and no outside tester. Every test was run by the project, on simulated people, in English.

## Is it open source?

No. It is source available: free for personal and other noncommercial use, unchanged, under the PolyForm Strict License 1.0.0. Commercial use, changes, new works and distribution each need a separate written licence. See [LICENSE](../LICENSE) and [NOTICE](../NOTICE).

## Where do I report a flaw?

Privately, as the [security policy](../SECURITY.md) explains. Everything Shrugbit does not protect is listed in [Limits](LIMITS.md) and [Security](SECURITY.md).
