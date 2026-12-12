# Shrugbit: your AI should know you. You decide how much.

Bharath Srivats

## Abstract

An AI assistant is only as useful as what it knows about you. Today the ways to hand that over come down to two outcomes: tell every app everything and hope, or stay private and get generic answers. Shrugbit offers a third: share by the sentence. It is a vault on your own Mac that gives each AI app only the sentences you opened for it, and answers everything else with one plain refusal, the shrug. Three parts work today: the vault and its gate, the Iron Chest for values that must never leave, and Guard for the tools your AI already uses. Two more are previews on simulated parties: zero-knowledge proofs, which answer a yes-or-no question without revealing the fact behind it, and a private market that turns the advertising economy around, rewarding people for signalling what they want, with no money moving. Shrugbit is alpha software for the Mac, tested by the project on simulated people, with no outside security audit. This paper states its limits as plainly as its promise; the [specification](SPEC.md) carries every exact figure.

## 1. The problem: everything or nothing

Your schedule, your family, your preferences and your constraints are what turn a generic assistant into a useful one. Today there are three ways to hand that context over, and none is good.

- **Repeat yourself.** Every app starts from zero.
- **Let each app remember.** Each provider keeps what it learns on its own servers, on its own terms, mixed across purposes you never chose.
- **Paste a profile.** All or nothing. The coding assistant gets your diagnosis along with your editor settings.

What is missing is less a memory than a gatekeeper: your facts kept once, under your control, each app given only what its purpose justifies, and every read on the record.

## 2. Why it matters now

AI apps are moving from answering questions to acting for you. They remember across conversations, and they reach into mail, files and calendars through tools. The more an assistant knows and can do, the more it is worth to you, and the more a mistake costs.

Three things make the gatekeeper hard to build, and each shaped the design.

- **Personal writing follows no form.** "The orange bottle goes in the carry-on" is a health fact without a health word.
- **The readers are AI models.** They can be steered by text hidden in the very notes they read.
- **A refusal is an answer.** A gate that refuses only some questions leaks, because an app that can guess can confirm.

## 3. The idea: share by the sentence

**The sentence is the unit.** A note that mixes a work plan and a diagnosis is not one thing. Sorting by the sentence lets a coding app have the plan and, when the sorting is right, nothing of the diagnosis.

**One rule decides.** Every sentence is sorted on your Mac into areas of life, such as work, family, health and money, and into tags in your own words. An app receives a sentence only if you opened every area and tag that sentence touches. There is no majority vote and no averaging.

**Connecting an app is like pairing a device.** You approve each app once and choose what it may read. Its key is limited in scope, expires, and can be revoked at any time. Every read is written to a tamper-evident log, and one button pauses every app.

**Everything else gets the shrug. ¯\\\_(ツ)\_/¯** A refusal is built to read the same whether the app's guess was right or wrong, so a refusal confirms nothing. The AI you already use still writes its own answers; Shrugbit decides only what it may read.

Four promises sit under all of it.

- Nothing leaves your Mac without your grant.
- When a check cannot run, Shrugbit refuses. A missing setting never means share.
- Software may only make a sentence stricter. Only you loosen.
- A small AI model is never the privacy decision. Fixed rules check before and after it.

**When unsure, it asks.** The rule is exact; the sorting beneath it is a judgement, and a judgement can be wrong. So Shrugbit holds back what it is unsure of and offers it to you as a one-tap card. In a fresh install, nothing is filed under an everyday tag until you tap. Automatic filing is a switch you can turn on; it files only the lines its checks are sure about.

**The caretaker is meant to make your tap a confirmation (experimental).** A model on your Mac, or a larger model on a server you host privately, or your own agent, suggests a tag for a waiting line. A note marked private never goes to a server or to an agent, and filing a line still takes your tap. Whether it shortens the asking has not been measured: see [The caretaker](CARETAKER.md).

## 4. Five parts

Three work today and are the core of the product. Two are previews that run only against simulated parties; they show where the same idea leads, and nothing in the core depends on them.

| Part | What it does | Status |
|---|---|---|
| **Vault and gate** | An app reads only the sentences you opened for it | Works today |
| **Iron Chest** | Values that must never leave, held back in the forms it recognises | Works today |
| **Guard** | A send to a new address waits for your yes | Works today |
| **Zero-knowledge proofs** | A yes or no instead of the fact | Preview, simulated issuers |
| **Private market** | Signal a wish; a seller may reward it with a discount | Preview, simulated board and sellers |

**Vault and gate.** The heart of the product: your notes, sorted on your Mac, behind the one rule above. No account, no telemetry, no cloud service run by this project.

**Iron Chest.** Some values should not leave at any price: a passport number, an alarm code, a safe word. The Iron Chest holds them back from every app, model and export, in many spellings and encodings. It matches values, not meaning, so a reworded secret is a different sentence and can pass.

**Guard.** AI apps also read mail, files and drives through tools. Guard stands between an app and those tools and applies the same protection in both directions. Its decisive rule does not depend on recognising an attack: a send to a destination you never approved waits for your yes. Guard does not stop an AI from following an instruction it reads. It stops what matters most from leaving through a tool.

**Zero-knowledge proofs (preview).** Much of what a business needs from you is a yes or a no, not the fact itself. Is this customer over a certain age? Is the budget above a threshold? Does the customer live in a region we serve? A zero-knowledge proof answers exactly that question and nothing more: the shop receives mathematical evidence that the answer is yes, and a pseudonym only that shop sees, never the birth date or the balance. Each shop sees a different pseudonym, so two shops cannot match you by it. Each fact has a limited budget of questions, shared by everyone who asks, so that an asker cannot narrow a value by asking again and again. A yes still tells the asker something, and that is stated, not hidden. Its labels: it is a preview, the issuers who vouch for a fact are simulated, and the cryptography is written for this project from published methods and has not been audited by an outside party.

**Private market (preview).** A wish is something you want, in your own words: an office chair, in your city, up to a budget. When you switch a wish on, only a coarse signal leaves your Mac: a category, a city, a price band and the week. Not your words, your exact budget or who you are. The signal is signed as coming from one of a crowd of registered people without saying which one, and nothing is sent when the crowd is too small. Sellers answer with offers, and your Mac judges those offers against your private details, so the board never learns which offer fitted. Nothing leaves until you switch a wish on.

**The inverted economy (preview, part of the private market).** Today, advertisers pay platforms to learn what you want, and you are tracked so that they can guess. Here the direction is reversed: you say what you want, on your terms, and you are the one rewarded for saying it. A seller who wants that customer may attach a reward to the signal: its own discount code, used at its own checkout, and the code carries nothing about the wish it came from. Shrugbit moves information, never money. It holds no balance and takes no fee, and nobody is paid. Its labels: the board and the sellers are simulated, no money moves, the cryptography has not been audited by an outside party, the board sees your network address, and the anonymity should not be relied on yet. More is in [Rewards](REWARDS.md).

## 5. What has been shown

Every figure in this section comes from one run of an earlier build on one simulated person, made by the project on one Mac, with automatic filing on; a fresh install has it off. The design had not been tuned on that person, and the bars were set before the run. The figures are rounded here. The exact figures, with their counts and definitions, are in the [specification](SPEC.md#measured-results) and in [Results](RESULTS.md).

| In that one run, on one simulated person | Result |
|---|---|
| Lines about health, money, identity or beliefs that reached an everyday app | 0 |
| Private lines that reached another subject's locked app | 0 |
| The suggestion card named the right tag | about 86% |
| The right tag was one tap away, as shown on screen | about 93% |
| Lines with one tag filed with no tap, on day one | 30.3% (63 of 208) |

Three things belong beside those figures.

- **Wrong filings, and a missed bar.** About 1.6% of everything in scope was filed wrongly, inside the 2% bar. Counted only among the lines Shrugbit filed by itself, the wrong share was about 7%. The statistical upper bound on the first rate, at 95% confidence, came to 3.7% against a bar of 3%. That bar was missed.
- **The zeros were seen once.** The three runs before this one, each on an earlier build and another simulated person, each found a leak, and each was followed by a change. One clean run after three that were not is thin evidence, and a count of zero means none were found by that run.
- **It still asks.** About 70% of lines with one tag waited for a tap in that run. Caution has a price, and the price is asking. The caretaker does not change that today.

The matching refusal, the Iron Chest and Guard are checked by the project's own tests, which ship with the source. This paper gives no figure for them.

## 6. Limits

- **Alpha, for the Mac, no outside security audit.** Every test and review so far is the project's own, on simulated people. Nobody outside the project has audited the code, the cryptography or the results. It is built and tested for English.
- **The rule is exact; the sorting is not.** A sentence that is sorted wrongly goes where its wrong label allows. A short line near a private one can still be shared: a line that carries on from a private sentence, but sits before it, far below it or reads like a topic of its own, can be filed as everyday.
- **The 3% bound was missed.** One simulated person is too few to show that the true wrong rate is under 3%.
- **The figures are from an earlier build, on a first day.** Some sorting rules have changed since and the run was not repeated. Settled use, and a fresh install, were not measured.
- **What you open is open.** Once a sentence reaches an app, that app has it. Shrugbit cannot call it back.
- **A refusal hides what, and sometimes not whether.** A note's title and, for some notes, its line breaks can show that something was held back, though not what.
- **The Iron Chest and Guard recognise forms, not intent.** A description of a secret can pass the chest. A plainly worded instruction can pass Guard.
- **Your Mac is the boundary.** Encryption is a switch you turn on. Malware running as you, while the vault is open, can read what Shrugbit can read.
- **The previews are previews.** For the zero-knowledge proofs and the private market, issuers, boards and sellers are simulated, no money moves, the cryptography has not been audited by an outside party, and the board sees your network address. Do not rely on them.

The full list is in [Limits](LIMITS.md). Read it before relying on Shrugbit.

## 7. Where it goes next

- **Fewer taps.** Most lines still wait for a tap with the small models an ordinary Mac can run. The experiment is the caretaker: a much larger model that you host privately suggests, and your own answers decide how much it may do for you. That a larger model suggests better is a hypothesis, not a result.
- **More evidence.** Several simulated people the design was not tuned on, run once each on the current build, to report a range across people. Settled use and a fresh install, each measured the same way.
- **Outside review** of the code, the cryptography and the results.
- **Previews into practice.** The zero-knowledge proofs and the private market stay previews until real issuers, boards and sellers exist and the cryptography has been audited by an outside party.

## 8. In closing

Shrugbit treats what AI knows about you as a question of who may read which sentence. The rule is simple and exact. The sorting beneath it is cautious by design: it holds back what it is unsure of, and asks. On the one simulated person measured, nothing protected reached an everyday app, the wrong rate met its bar and its upper bound did not, and most lines still waited for a tap. That is the alpha: a working gate, a clear rule, stated limits, and an open question about how much of the asking a larger private model can take over.

The rules, the mechanisms and every exact figure are in the [specification](SPEC.md). The threat model is in [Security](SECURITY.md), the measurements in [Results](RESULTS.md), and the full list of limits in [Limits](LIMITS.md).
