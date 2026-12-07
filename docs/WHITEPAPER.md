# Shrugbit: need-to-know personal context for AI

Bharath Srivats

## In one screen

AI apps are only useful when they know you, and today the choice is to tell each one everything or nothing. Shrugbit is a vault on your own Mac that decides, sentence by sentence, what each AI app may know.

- You write about your life once, or import your AI chat history.
- Shrugbit sorts every sentence on the Mac into an area of life and into tags in your own words.
- Each AI app connects over the Model Context Protocol (MCP) and receives only the sentences whose every area and tag its connection holds.
- Everything else gets one plain refusal that reads the same whether the app guessed right or wrong. That refusal is the shrug.
- Every read is written to a log on your Mac. One button pauses every app.

The rule that decides a delivery is exact code. The sorting that feeds it is statistical, so Shrugbit holds back what it is unsure of and asks you. It is alpha software for the Mac, tested by the project on simulated people, with no outside security audit.

This paper gives the reasons for the design, in order: the problem, what Shrugbit does, how it decides, what was measured, and what it does not do. The rules are in the [specification](SPEC.md), the threat model in [Security](SECURITY.md), the measurements in [Results](RESULTS.md), and the full list of limits in [Limits](LIMITS.md).

## The problem

Your schedule, your family, your preferences and your constraints turn a generic assistant into a useful one. A person has three poor ways to hand that context over.

- **Repeat yourself.** Every app starts from zero.
- **Let each app remember.** Each provider keeps what it learns on its own servers, on its own terms, mixed across purposes you never chose.
- **Paste a profile.** All or nothing. The coding assistant gets your diagnosis along with your editor settings.

What a person needs is less a memory than access control: facts kept once, under the person's control, each app given only what its purpose justifies, and every read on the record.

Three things make that hard.

- **Personal writing has no schema.** "The orange bottle goes in the carry-on" is a health fact without a health word.
- **The readers are language models.** They can be steered by text hidden in the very notes they read.
- **A refusal is an answer.** A gate that refuses only some questions leaks, because an app that can guess can confirm.

## What Shrugbit does

**The sentence is the unit.** A note that mixes a work plan and a diagnosis is not one thing. Sorting at the sentence lets a coding app have the plan and nothing of the diagnosis.

**The rule is every-area.** A sentence that touches more than one thing reaches only an app allowed all of them. There is no majority vote and no averaging.

**A connection is like pairing a device.** A connection is a scoped, revocable, expiring key for one app. The person approves it once, choosing what it may read from a short list of starting points. From then on the app sees only what was allowed, for the time allowed, and every read is written to a hash chain that shows any later edit.

Apps on the Mac connect locally. Apps that live on a provider's servers reach the Mac through a narrow door the person opens for a set time and approves with a pairing code.

## How it decides

**Four principles shape every decision.**

- Nothing leaves the Mac without the person's grant.
- When a check cannot run, it refuses. An unreadable file or a missing setting never means share.
- Code, detectors and models may only make a sentence stricter. Only the person loosens.
- A small local model is never the privacy decision. Code wraps it before and after.

**Exact where it can be, cautious where it cannot.** The rule is exact while its inputs are not, and the design leans on that distinction. Deterministic detectors are the floor: they add a locked area wherever they match, and no model can remove it. Models on the Mac propose what a sentence is about. A proposal becomes a filing only when the tag layer is sure, a second embedding model, when installed, agrees, and every other hold stands.

**Taps teach, and some lines need no card.** A tap that files a line under an everyday tag also teaches that tag: the line is kept as one of its examples on your Mac. A line with a sign of a private area teaches nothing. With automatic filing on, a waiting line in which Shrugbit finds none of your tags is listed under Nothing to file on the Review page; no app reads it, and one tap brings it back. A line for which the sorter's record holds a locked area is never filed under an everyday tag without your tap.

**Out of the box, it asks.** Strict filing goes further: nothing is filed under an everyday tag until the person taps it, and each filing Shrugbit would have made is offered as a one-tap card. The review the person sees is part of the control, not a convenience.

**One path may file past strict filing, and only with its own checks.** The whole-note reader is a model on the Mac that reads a note whole and names the tags and protected subjects each sentence touches. When it is on, its rule can file a sentence with no tap, and only when every question it asks about protected subjects is answered and passes. A missing answer holds the sentence. The reader is off in a fresh install. The person turns it on through one switch, Automatic filing on the Tags page, which turns on strict filing and the whole-note reader with its measured rule, keeps the automatic release off, and needs four models on the Mac. It shows "on" only while the zero-question layer, strictness and the second opinion are also at their measured values; otherwise it shows "on, not as measured" with one tap back.

**One setting is off on purpose.** An optional automatic release lets a sentence the reader's rule decided pass some of the remaining holds. On simulated people the design was not tuned on, it let protected lines through, because it leaves a small model as the only decision on exactly those lines, which the fourth principle forbids. So it is off, labelled experimental, recorded whenever it changes, and has no switch on any screen in this release. Turning automatic filing on keeps it off.

**The caretaker keeps the asking short.** Asking is the cost of safety, and too much asking defeats the design. The caretaker is a model on the person's Mac that suggests a tag for a waiting sentence. It keeps a suggestion only when it agrees with one of the sorter's own best guesses and finds no second subject in the sentence. The person approves each card. A suggestion changes nothing any app receives until the person answers.

## The matching refusal

If an app asks about a value and gets one kind of reply when it is right and another when it is wrong, the refusal confirms the guess. Shrugbit's replies are built not to depend on what the app may not see, and this is tested by running the same requests against twin vaults that differ only in the secret.

The known exceptions are stated, not hidden: a note's title and, for some note shapes, its line breaks can show that something was held back, though not what.

## Secrets that must never leave: the Iron Chest

Some values should not leave at any price: a passport number, an alarm code, a safe word. The Iron Chest holds them. It matches each value, in many spellings and encodings, at every point where text could leave: what apps read, what tools send, exports, board requests and the passages that reach a model.

It matches values, not meaning. A reworded secret is a different sentence, and that case belongs to the sorter and the locked areas. The chest exists only in an encrypted vault, and a chest that cannot be read stops sharing instead of reading as empty.

## The same gate for other tools: Guard

AI apps do not only read notes. They read mail, files and drives through tool servers. Guard sits between an app and a tool server and checks every message in both directions with the same rules.

Its decisive rule does not depend on recognising an attack: a send to a destination the person never approved waits for their yes. An instruction planted in an email cannot quietly send data to a stranger. Guard does not stop an AI from following an instruction it reads. It stops what matters most from leaving through a tool.

## Previews: proofs and the private market

**Prove instead of tell.** A shop needs to know a customer is of age, not the birth date. The shop asks a yes-or-no question, the person decides on their own computer, and the shop receives a proof and a pseudonym only it sees. Each answer is information spent, so each fact has a question budget shared across all askers, refusals included. That slows an asker who tries to narrow a value by asking many ways.

**The private market.** A person who wants something can switch on a wish, and only a coarse cell leaves: a category, a city, a price band and the week, signed as one of many verified people. Offers are matched on the person's computer. Shrugbit moves information, never money.

Both are previews. Issuers, boards and sellers are simulated. The cryptography is written for this project from published constructions and has not had an outside review. The board sees the sender's network address. Do not rely on either.

## What is measured, and how

A design that leans on statistical sorting owes its reader a number, and the way the number is counted.

**The method.** The release build is run on simulated people: notes written for the test, in English, with labels from the test's author. The sorting figures come from one simulated person the design was not tuned on: the set was kept untouched while Shrugbit was designed, and was run once. Refusals are tested on twin vaults that differ only in the secret, and the two replies must be the same. Every run was made by the project, on one Mac.

**The measure that matters most** is how often Shrugbit files a line under a wrong tag with no tap from the person. The same wrong filings are reported against two totals, because each answers a different question.

| Measure | The question it answers | Result |
|---|---|---|
| Wrong per line-and-tag pair in scope | Of everything the person wrote, how much went somewhere it should not? | 1.61% (5 of 311) (95% upper bound 3.7%) |
| Wrong per line Shrugbit filed by itself | When Shrugbit files without asking, how often is it wrong? | 7.35% (5 of 68) |

The first shrinks whenever Shrugbit files less, so a sorter that files nothing scores zero on it. The second cannot be diluted by lines that waited for a tap. Neither replaces the other, so they are always shown together.

**Beside it:** 0 protected lines reached an everyday app and 0 private lines reached another subject's locked app. A refused guess reads the same whether it was right or wrong, which is checked with twin vaults that differ only in the secret.

**How much it does without asking.** On one simulated person, on the frozen release build, Shrugbit filed about 25% of one-tag lines to their right tag with no tap. Its suggestion card named the right tag about 86% of the time, and the right tag was one tap away (a button on the card) about 96% of the time. In that run, no line about health, money, identity or beliefs reached an everyday app, and no private line reached another subject's locked app. Exactly: filed with no tap 30.3% (63 of 208); card names the right tag 85.6% (178 of 208); right tag one tap away 95.7% (199 of 208). The card and one-tap rows count each line's card before the Nothing to file list is applied: 5 of the 199 lines counted as one tap away, 1 of them with a card naming the right tag, sit in that list and need one tap to bring back first. A line that is not filed waits for the person or is listed under Nothing to file. This is the price of the design, stated as a number: Shrugbit files what its checks clear and asks about the rest.

[Results](RESULTS.md) defines every term, gives each measure with its count, and lists every figure by name. The scoring script, `scripts/score-sorting.mjs`, ships with the source.

## Limits

These hold whatever the figures say.

- **Nobody outside the project has checked it.** There has been no outside security audit, no outside tester and no outside review of the cryptography.
- **The people are simulated.** Real notes are messier than notes written for a test, and the labels were not checked by anyone but the test's author.
- **One run, on one Mac.** A run on a different simulated person can give a different figure.
- **A first day, not settled use.** The sorting run measures a new vault on its first day. Settled use was not measured.
- **A fresh install files less than the run did.** Automatic filing was on for the run and is off in a fresh install, where nothing is filed under an everyday tag without a tap.
- **The automatic release is off.** In earlier runs on people the design was not tuned on it let protected lines reach an everyday app and private lines reach another subject's locked app, so it is not offered as a default.
- **A count of zero is not a proof.** Zero leaks in a run means none were found by that run.
- **English only.** Sorting and checks were built and tested for English.
- **Encryption is a switch.** Until the person turns it on, notes and logs are plain files readable by the Mac account.
- **Not measured:** what a connected AI app writes from the notes it received, real users, and the previews beyond simulated parties.

## What Shrugbit does not do

- It cannot recall a sentence an app has received.
- It cannot stop an AI from following an instruction it reads.
- It cannot protect against malware running as the person while the vault is open.
- It cannot make sorting perfect. The design aims for misses that fail toward holding back, and treats a miss that gets through as a defect.

[Limits](LIMITS.md) lists the rest.
