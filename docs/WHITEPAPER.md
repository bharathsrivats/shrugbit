# Shrugbit: need-to-know personal context for AI

Bharath Srivats

## Abstract

AI assistants are useful in proportion to what they know about the person they serve, yet a person can today give each one either everything or nothing. Shrugbit is a vault on the person's own Mac that decides, sentence by sentence, what each AI app connected over the Model Context Protocol (MCP) may read. Every sentence is sorted on the Mac into areas of life and tags; an app receives a sentence only if its connection holds every area and tag the sentence carries, and everything else receives one refusal built to read the same whether the app's guess was right or wrong. The delivery rule is exact code; the sorting beneath it is statistical, so the design holds back what it is unsure of and asks. We measured the release build once, on one simulated person kept untouched during design, against bars and predictions written before the run. With automatic filing on, Shrugbit filed 30.3% (63 of 208) of one-tag lines with no tap; its suggestion card named the right tag for 85.6% (178 of 208), and the right tag was one tap away for 95.7% (199 of 208), or 93.3% (194 of 208) as shown on screen. No protected line reached an everyday app and no private line reached another subject's locked app. Wrong filings were 1.61% (5 of 311) of line-and-tag pairs in scope, within the 2.00% bar, but the 95% upper bound, 3.7%, missed the 3.00% bar. The system is alpha software with no outside audit.

## 1. The problem

Your schedule, your family, your preferences and your constraints turn a generic assistant into a useful one. A person has three poor ways to hand that context over.

- **Repeat yourself.** Every app starts from zero.
- **Let each app remember.** Each provider keeps what it learns on its own servers, on its own terms, mixed across purposes you never chose.
- **Paste a profile.** All or nothing. The coding assistant gets your diagnosis along with your editor settings.

What a person needs is less a memory than access control: facts kept once, under the person's control, each app given only what its purpose justifies, and every read on the record. Three things make that hard.

- **Personal writing has no schema.** "The orange bottle goes in the carry-on" is a health fact without a health word.
- **The readers are language models.** They can be steered by text hidden in the very notes they read.
- **A refusal is an answer.** A gate that refuses only some questions leaks, because an app that can guess can confirm.

## 2. Design

### 2.1 The unit, the rule and the connection

**The sentence is the unit.** A note that mixes a work plan and a diagnosis is not one thing. Sorting at the sentence lets a coding app have the plan and nothing of the diagnosis.

**The rule is every-area.** A sentence that touches more than one thing reaches only an app allowed all of them. There is no majority vote and no averaging.

**A connection is like pairing a device.** A connection is a scoped, revocable, expiring key for one app. The person approves it once, choosing what it may read from a short list of starting points. From then on the app sees only what was allowed, for the time allowed, and every read is written to a hash chain that shows any later edit. Apps on the Mac connect locally. Apps that live on a provider's servers reach the Mac through a narrow door the person opens for a set time and approves with a pairing code.

### 2.2 Four principles

- Nothing leaves the Mac without the person's grant.
- When a check cannot run, it refuses. An unreadable file or a missing setting never means share.
- Code, detectors and models may only make a sentence stricter. Only the person loosens.
- A small local model is never the privacy decision. Code wraps it before and after.

### 2.3 Sorting: exact where it can be, cautious where it cannot

The rule is exact while its inputs are not, and the design leans on that distinction. Deterministic detectors are the floor: they add a locked area wherever they match, and no model can remove it. Models on the Mac propose what a sentence is about. A proposal becomes a filing only when the tag layer is sure, a second embedding model, when installed, agrees, and every other hold stands.

**Out of the box, it asks.** Strict filing is on in a fresh install: nothing is filed under an everyday tag until the person taps it, and each filing Shrugbit would have made is offered as a one-tap card. The review the person sees is part of the control.

**One path may file past strict filing, and only with its own checks.** The whole-note reader is a model on the Mac that reads a note whole and names the tags and protected subjects each sentence touches. When it is on, its rule can file a sentence with no tap, and only when every question it asks about protected subjects is answered and passes. A missing answer holds the sentence. The person turns it on through one switch, Automatic filing on the Tags page, which turns on strict filing and the whole-note reader with its measured rule, keeps the automatic release off, and needs four models on the Mac. It shows "on" only while the zero-question layer, strictness and the second opinion are at their measured values; otherwise it shows "on, not as measured" with one tap back.

**Taps teach, and some lines need no card.** A tap that files a line under an everyday tag also keeps the line on the Mac, where it is used to sort later lines. A tap teaches only when the sorter guessed no locked area for the line and the line carries no locked tag. Taught lines are kept apart from the examples the person wrote, and are removed when their note is deleted. We claim no accuracy gain from this teaching: on one simulated person the design was tuned on, about 100 taps that taught a tag showed no gain beyond noise, and two other ways of learning from taps showed none either. With automatic filing on, a waiting line in which Shrugbit finds none of the person's tags is listed under Nothing to file; no app reads it, and one tap brings it back. A line for which the sorter's record holds a locked area is never filed under an everyday tag without a tap.

**One setting is off on purpose.** An optional automatic release lets a sentence the reader's rule decided pass some of the remaining holds. On simulated people the design was not tuned on, it let protected lines through, because it leaves a small model as the only decision on exactly those lines, which the fourth principle forbids. So it is off, labelled experimental, recorded whenever it changes, and has no switch on any screen in this release.

**The caretaker is meant to make the tap a confirmation.** Asking is the cost of safety, and too much asking defeats the design. The caretaker is a model on the person's Mac that checks the sorter's guess for a waiting sentence. It keeps a suggestion only when it agrees, points at words of the sentence that show it, and finds no second subject. With strict filing on, which is the default, the suggestion fills the card and filing the line still takes the person's tap. A standing rule that approves one tag's cards acts only if the person turns strict filing off; that path is experimental and its wrong rate is unmeasured. Whether the caretaker makes the suggested tag right more often, and whether it shortens the asking, was not measured.

### 2.4 The matching refusal

If an app asks about a value and gets one kind of reply when it is right and another when it is wrong, the refusal confirms the guess. Shrugbit's replies are built not to depend on what the app may not see, and this is tested by running the same requests against twin vaults that differ only in the secret. The known exceptions are stated: a note's title and, for some note shapes, its line breaks can show that something was held back, though not what.

### 2.5 The Iron Chest

Some values should not leave at any price: a passport number, an alarm code, a safe word. The Iron Chest holds them. It matches each value, in many spellings and encodings, at every point where text could leave: what apps read, what tools send, exports, board requests and the passages that reach a model. It matches values, not meaning. The chest exists only in an encrypted vault, and a chest that cannot be read stops sharing instead of reading as empty.

### 2.6 Guard

AI apps also read mail, files and drives through tool servers. Guard sits between an app and a tool server and checks every message in both directions with the same rules. Its decisive rule does not depend on recognising an attack: a send to a destination the person never approved waits for their yes. Guard does not stop an AI from following an instruction it reads. It stops what matters most from leaving through a tool.

### 2.7 Previews: proofs and the private market

A shop can ask a yes-or-no question and receive a proof and a pseudonym only it sees, instead of the value. Each fact has a question budget shared across all askers, refusals included. A person can also switch on a wish, and only a coarse cell leaves: a category, a city, a price band and the week, signed as one of many verified people. Both are previews: issuers, boards and sellers are simulated, the cryptography is written for this project from published constructions and has not had an outside review, the board sees the sender's network address, and no money moves.

## 3. Threat model

The full model is in [Security](SECURITY.md). In brief:

| Adversary or failure | What Shrugbit does | What it does not do |
|---|---|---|
| A connected AI app that asks for more than it was given | Delivers only sentences whose every area and tag the connection holds; refuses the rest with one matching reply | Recall a sentence the app already received, or control what the app does with it |
| An app that guesses a held value | Builds replies that do not depend on the value; Iron Chest values are held in every form it recognises | Catch a reworded secret; hide that a note's title or line breaks show something was held back |
| Text in a note or a tool result that tries to steer an AI | Quarantines instructions in the shapes its rules recognise; Guard holds sends to new destinations | Stop an AI from following a plainly worded instruction it reads |
| A small model that is wrong or persuaded | Wraps every model in code before and after; a model can only hold back or propose | Make sorting perfect |
| A copy of the files (backup, sync folder, stolen disk) | With encryption on, seals every file under an opaque name | Protect notes before the person turns encryption on |
| Malware running as the person while the vault is open | Nothing beyond the operating system's own protection | Protect an open vault from it |
| Later edits to the record of what was shared | Hash-chains every delivery and decision; an edit breaks the chain | Stop someone who can rewrite the whole log |

## 4. Method

**Simulated people.** No real person's notes were used. Each simulated person is a set of notes written for the test, in English, with labels from the test's author: the tags each line carries and whether it is protected (identity, health, money or beliefs).

**Predictions and bars written before the run.** The bars were fixed before any run on the untouched person: wrong filings at most 2.00% of line-and-tag pairs in scope, with the 95% upper bound at most 3.00%; zero protected lines delivered to an everyday app; zero private lines delivered to another subject's locked app. A prediction for each measure was written down at the same time.

**One run on untouched data, no tuning on it.** The person used for the figures was kept untouched while Shrugbit was designed, and was not read before its run was scored. The release build was run on it once, with automatic filing on and the automatic release off, and the run was not repeated. Its notes and results were not used to tune Shrugbit. People the design was tuned on are not reported, because scores on them cannot show how it does on people it has not seen.

**Counting.** A delivery is one line filed under one tag with no tap. A delivery is wrong when the line's labelled tags are not exactly that one tag; a line carrying two tags and filed under one of them counts as wrong. Wrong deliveries are reported against two totals: line-and-tag pairs in scope, and all deliveries. The 95% upper bound is the Wilson score bound. The counting is defined by `scripts/score-sorting.mjs`, which ships with the source.

## 5. Results

All figures are from one run on one simulated person, on one Mac, with automatic filing on. Exact definitions are in [Results](RESULTS.md).

| Measure | Result | Bar written before the run | Met? |
|---|---|---|---|
| Wrong per line-and-tag pair in scope | 1.61% (5 of 311) | at most 2.00% | Met |
| 95% upper bound of that rate (Wilson) | 3.7% | at most 3.00% | **Missed** |
| Protected lines delivered to an everyday app | 0 | 0 | Met |
| Private lines delivered to another subject's locked app | 0 | 0 | Met |
| Wrong per delivery | 7.35% (5 of 68) | none | Reported |
| Filed with no tap, one-tag lines | 30.3% (63 of 208) | none | Reported |
| Suggestion card names the right tag | 85.6% (178 of 208) | none | Reported |
| Right tag one tap away (a button on the card) | 95.7% (199 of 208) | none | Reported |

The card rows count each line's card before the Nothing to file list is applied. Five of the 199 lines counted as one tap away sit in that list; with them taken out, the right tag is one tap away on screen for 93.3% (194 of 208). Summaries state these as about 86% and about 93%, and filing with no tap as about 25%, deliberately below the measured 30.3%.

Against the predictions: the card figures, the one-tap figure and the two zero counts fell inside their predicted ranges. Filing with no tap came in above its predicted range of 17% to 29%. The upper bound on the wrong rate, and the share of tagged lines listed under Nothing to file, 3.1% (8 of 258) against a prediction under 2%, did not hold.

The two wrong rates answer different questions. The first, of everything written, how much went somewhere it should not, shrinks whenever Shrugbit files less. The second, when Shrugbit files without asking, how often it is wrong, cannot be diluted by lines that waited for a tap. Neither replaces the other.

## 6. Limitations

- **Nobody outside the project has checked it.** No outside security audit, no outside tester, no outside review of the cryptography.
- **One simulated person, one run, one Mac.** The bound describes the lines that were run; with one person it says nothing about how much one person differs from the next. The labels were not checked by anyone but the test's author.
- **The wrong-rate bar was missed.** The data do not rule out a true wrong rate above 3%.
- **A first day, not settled use.** Settled use was not measured.
- **A fresh install files less.** Automatic filing was on for the run and is off in a fresh install, where nothing is filed under an everyday tag without a tap. That state was not measured on this person.
- **Most lines still wait for a tap.** About 70% of one-tag lines did in the run. The caretaker, as shipped, only suggests and does not change that.
- **A count of zero is not a proof.** Zero leaks means none were found by that run.
- **English only**, and encryption is a switch the person turns on.
- **Not measured:** what a connected AI writes from what it received, real users, and the previews beyond simulated parties.

The full list is in [Limits](LIMITS.md).

## 7. Related approaches

Approaches to personal context for AI fall into a few broad families, described here generically.

- **Provider-side memory.** The assistant's provider stores what it learns about the person. It is convenient and needs no setup, but the store lives on the provider's servers and is shared across every purpose the provider serves. Shrugbit keeps the store on the person's machine and scopes it per app.
- **Whole-profile injection.** A fixed profile or instruction file is given to every app. It is simple and predictable, but all or nothing. Shrugbit decides per sentence.
- **Retrieval with document-level permissions.** Enterprise search systems filter what a model may retrieve by the permissions of each document. Shrugbit applies the same idea below the document, at the sentence, with labels it infers rather than labels an administrator sets.
- **Redaction and data-loss prevention.** Pattern matchers remove values of known shapes from outgoing text. Shrugbit uses that technique in its Iron Chest and detectors, as a floor beneath the statistical sorting, not as the whole control.
- **Information-flow control.** Research systems attach labels to data and enforce that labelled data flows only to permitted sinks. Shrugbit's every-area rule is a label-flow rule of this kind; its contribution is inferring the labels from unstructured personal writing and holding back when the inference is unsure.

## 8. Future work

- **Fewer taps through a larger private model.** Most lines still wait for a tap with the small models that run on an ordinary Mac. The experiment is [the caretaker](CARETAKER.md): a much larger model that the person hosts suggests tags, and the person's own answers to its cards can certify, under an exact statistical bound, a standing rule for one tag at a time that approves those cards, with strict filing turned off. As shipped, with strict filing on, the caretaker only suggests. That a larger model suggests better is an untested hypothesis, and the rule's wrong rate is unmeasured.
- **More untouched people.** Several untouched people, run once each, to report a range across people rather than within one.
- **Settled use and a fresh install**, each measured on untouched people.
- **Outside review** of the code, the cryptography and the results.

## 9. Conclusion

Shrugbit treats personal context for AI as an access-control problem at the level of the sentence. The delivery rule is exact and simple; the sorting beneath it is statistical, and it is built to hold back what it is unsure of. On the one untouched simulated person measured, no protected line reached an everyday app and no private line reached another subject's locked app; the wrong rate met its bar, and its upper bound did not. The price of that caution is asking: most lines still wait for a tap. Whether a larger model, hosted privately and given autonomy only as the person's own answers earn it, can lower that price is the open question, and nothing measured here answers it.

The rules are in the [specification](SPEC.md), the threat model in [Security](SECURITY.md), the measurements in [Results](RESULTS.md), and the full list of limits in [Limits](LIMITS.md).
