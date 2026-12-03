# Shrugbit: need-to-know personal context for AI

**White paper, 1 December 2026, updated 3 December. Alpha software for the Mac.** This paper is the executive overview. Every number, method and benchmark behind it, with its record, is in the specification ([`SPEC.md`](SPEC.md), Appendix C), and the security controls are in [`SECURITY.md`](SECURITY.md).


**Abstract.** An AI app is only as useful as what it knows about you, and that knowledge has a price: repeat yourself, let each provider keep your life on its servers, or paste everything. Shrugbit is a fourth way: a vault on your own Mac that sorts your notes, sentence by sentence, into areas of your life and puts a gate before every AI app. Each app reads only the areas you open to it, values locked in the Iron Chest are held back in the forms it recognises, and every read is written down. In the English test of record (eight sample people, one Mac, on the release build 0.1.0), one search placed every needed note in its top five for 158 of 160 questions, and 0 of 32 locked notes were returned; one bar set beforehand was not met. It is alpha software for the Mac, with no outside audit; its proofs, private market and paid questions are simulated experiments, and no money moves today. Records: [the run on the release build](../bench/results/ask-english2-rerun-2026-12-03.md), question by question the same as [the first run on that set](../bench/results/ask-english2-2026-11-26.md); the set had been run before, so the release-build run shows the result holds, not a fresh measure.

## The problem

AI works better when it knows you. Your schedule, your family, your preferences and your constraints are what turn a generic assistant into a useful one. Today there are only three ways to hand that context over, and each one costs you something.

- **Repeat yourself.** Every app starts from zero, and you explain your life again and again.
- **Let each app remember.** Each provider keeps what it learns about you on its own servers, on its own terms, mixed across purposes you never chose.
- **Paste a profile.** All or nothing. The coding assistant gets your diagnosis along with your editor settings.

What people need is less a memory than an access-control system: facts kept once, under the person's control, with each app given only what its purpose justifies and every read on the record. That is hard for three reasons. Personal writing has no structure ("orange bottle goes in the carry-on" is a health fact without a health word). The readers are language models, which can be steered by text hidden inside the very notes they read. And a gate that refuses only some questions leaks, because a refusal is itself an answer.

As AI agents begin to read, plan, shop and send on people's behalf, the question sharpens: who decides what an agent knows, and who can check?

**One morning with it.** You ask your AI when the dentist moved your appointment to. It knows: Thursday at 10:30, moved from Tuesday. You ask what your blood pressure was at the last check. It says it does not know: health is locked, and you never opened it for this app. Your house alarm code sits in the same notes. It never left your Mac. (From a recorded run on one sample person, on earlier code: development data, not the result of record; [the grades](../bench/results/ask-fresh3-2026-11-20-grades-run1.md).)

## The idea in one line

**A vault on your own Mac that decides, sentence by sentence, what each AI app may know. It can prove a fact instead of disclosing it, and it is built so that the companies that want your attention pay you for it. Those last two are experimental and simulated: no money is paid today.**

## How it works

![How it works: notes are sorted on your Mac, a gate applies the areas you allow, and your AI app writes its own answer](figures/readme-flow.svg)

You tell Shrugbit about your life once, by writing notes or importing an export of your AI chat history. Shrugbit sorts every sentence on your Mac into an area of your life. Each AI app you connect asks over the Model Context Protocol (MCP), the open standard AI apps already use, and the gate hands it the notes from the areas you opened to that app, and nothing else. The AI you already use writes the answers. Every read is written down, and one button pauses every app.

There is no account, no cloud service of ours and no tracking. A small server you rent in your own account can hold a sealed backup (experimental: tested against stand-ins, not yet on a real server). The server is never your vault.

Four rules shape every part of the design:

1. Nothing leaves your Mac without your grant.
2. When a check cannot run, Shrugbit refuses. An unreadable file or a missing setting never means share.
3. Code, detectors and models may only make a sentence stricter. Only you loosen.
4. Every fix ships with a test that fails without it.

### Connecting an app is like pairing a device

Connecting an AI app to Shrugbit works the way pairing a new phone with your car does. You approve it once, on your own terms: you choose what it may read from a short list of starting points (a personal assistant, a coding tool, a notes app, a research panel that reads no notes and asks yes-or-no questions), and you confirm with your vault passphrase, or with Face ID on a phone you enrolled (experimental). From then on the app sees only the areas you allowed, for the days you allowed, and every read is written down. You can end the connection at any time, and one button pauses every app at once.

Apps on your Mac connect with one command, one link or one file. Claude and ChatGPT on a phone connect from their own servers, so they reach your Mac through phone access, which you turn on for a set time; each new app also needs an 8-digit pairing code that only your Mac shows. On real devices, the Claude app on one iPhone has signed in this way with the passphrase, and once with Face ID; ChatGPT has not yet been tried through phone access. The exact steps for each kind of app are in the specification ([`SPEC.md`](SPEC.md), section 4a) and in [`PHONE.md`](PHONE.md).

## Five pillars

### 1. The gate and the areas of your life

Each sentence is sorted on your Mac, first by exact rules and then by a small local model that reads for meaning. Health, money, identity and beliefs start locked. An app receives a sentence only if it may read every area that sentence touches, so a line about work and health reaches only an app allowed both. People can add their own categories ("Kids' school", "Pets") from a few examples, and the same every-area rule applies. When Shrugbit is unsure, the sentence waits for you, and the privacy-first choice wins every close call. Sorting is statistical, and the review you see is part of the control.

### 2. The Iron Chest

Some values must never leave: a passport number, an alarm code, a diagnosis, a safe word. The Iron Chest holds them. Shrugbit catches each value in the forms it recognises, spaced, hyphenated, in look-alike letters, in other digit scripts, encoded in base64 or hex and in many spelled-out forms (spoken, split and partial forms showed real gaps; a password or text of under 8 letters and digits, such as a 4 digit alarm code, is caught as written and, in notes, one character at a time, but in fewer other forms, and not one character at a time in what Guard checks going out), across what apps read, what agents send, exports and the passages that reach a model. The design goes further than blocking: an app trying to confirm a guess should learn nothing, so replies are tested on twin vaults that differ only in the secret, and the aim is that a right guess looks like a wrong one: in the last code-blind run 242 of 243 app-side attacks and requests got identical replies. A reworded secret is a different sentence and can pass; meaning is the sorter's job, values are the Chest's.

### 3. Guard

Guard carries the same protection to the tools your AI already uses, such as mail and files. It sits between the AI app and its tool servers and checks every message in both directions. Iron Chest values, passwords, card and ID numbers and locked areas are withheld, and a send to an address you never approved waits for your yes. That last rule is powerful because it does not depend on recognising an attack: an instruction planted in an email cannot quietly send your data to a stranger. Guard does not stop an AI from following an instruction it reads; it stops what matters most from leaving through a tool.

### 4. Prove instead of tell

A shop needs to know you are over 21. It does not need your birth date. With Shrugbit, the shop asks a yes-or-no question, you decide on your own computer, and the shop receives a zero-knowledge proof that the answer is yes, together with a private name that only that shop sees. It never receives the value. The same works for "a balance of at least the order total" or "lives in a country we ship to". For the shop, data it never receives is data it never has to store, secure or explain after a breach.

Shrugbit treats every answer as information spent. Each fact has a monthly question budget shared across every app, and refusals count against it too, so no app can narrow down a value by asking the same thing many ways. When an AI agent relays a site's question, the private name is scoped to that app and that site, so agents cannot be used to link a person across services.

This pillar is **experimental**: it runs today on simulated issuers (stand-ins for a motor vehicle office, a bank and a phone company), and its cryptography is written for this project from published constructions and has not had an outside review. Replacing each piece with a maintained, standard scheme is the stated aim, with no date and no promise.

### 5. The private market, and being paid for your attention

Today, advertisers pay platforms to learn what you want. Shrugbit reverses the direction.

- **Want without being watched.** Switch on a wish ("an office chair in Oakland, up to $250") and only a coarse cell leaves your Mac: a category, a city, a price band and the week, signed as "one of at least 8 verified people". Sellers see noisy counts of 5 or more, never a person. Offers are matched on your computer, and you buy on the seller's own site.
- **Rewards for your signal.** A seller that wants your business can reward the signal itself, with a discount at its own checkout. Shrugbit claims the reward and keeps the code on your Mac. The code is signed blind, so the seller cannot connect the discount you redeem to the wish that earned it.
- **Paid for asking.** An AI app or agent that asks you a yes-or-no question can name a price for asking, and it is charged whether you answer or refuse, because a refusal tells something too. Your Mac keeps a signed, tamper-evident receipt for every priced question. This turns the asker's curiosity into a cost it has to weigh, and makes the person the party credited, in simulated credits that nobody pays or settles today ([`INVERTED-ECONOMY.md`](INVERTED-ECONOMY.md)).

These features are **experimental and simulated today, and no money is paid**: the market runs on a simulated board and simulated sellers and sends nothing until you switch a wish on, rewards are a working proof of concept, and priced questions are counted in simulated credits and are off until you turn them on. Separately, an asker can offer its own discount code with a proof question, with nothing to switch on; the asker honours it. Shrugbit moves information, never money: it holds no balance, takes no cut and sees no payment. The board sees your network address, so the anonymity is not yet one to rely on.


**Fewer, better questions: the caretaker (on by default only when qwen3:14b or qwen3:8b is already installed).** The caretaker, a model on your computer, may suggest a tag only when it agrees with one of Shrugbit's own sorter's two best guesses, and you approve each card. A private model of your own choice can be connected as an additional caretaker, which can only make things stricter or offer cards. Measured once on a fresh blind set (3 December 2026, set v11, one simulated person), the caretaker with a 14B model, asking about the sorter's second guess when it turned the first down, was right on 98 of 99 suggestions it offered and gave a right suggestion for 98 of the 162 waiting sentences that carry a tag it may offer (60.5%; 89 of 162 with the first guess alone), against 130 of 199 right for the sorter's own first guess alone; with an 8B model, 96 of 98 right. It offers fewer suggestions than the sorter alone, and the rest keep waiting and reach no app. [The record](../bench/results/helper-blind-v11-2026-12-03/README.md).

## Live, experimental and not built

| Live today (alpha) | Experimental (working, clearly labelled) | Not built (ideas, no schedule) |
|---|---|---|
| Sentence-by-sentence sorting into areas of life, with your own tags | On-device answers: a small local model writes answers, off by default in Advanced settings, built to take stronger local models as they improve | Standard, maintained cryptography in place of today's hand-written pieces (Semaphore groups, Bulletproofs, BBS credentials, standard blind signatures) |
| The gate: every area must be allowed, tighten-only, held back when unsure | Proofs instead of disclosure, on simulated issuers | Real credential issuers for age, balance and region |
| The Iron Chest, with twin-vault tests for guess confirmation | The private market, on a simulated board and sellers | Private intent for shopping agents (Agent Payments Protocol): budgets proven, not shown, per-merchant keys (designed) |
| Guard for mail, files and other tools | Rewards for your signal: blind-signed discount codes | The ten-person benchmark of answers written by connected AI apps |
| MCP connections with a key, a scope and an end date per app | Paid for asking: priced questions in simulated credits, off by default | Standby on a real rented server; Windows and Android |
| The access log, hash-chained, and one button that pauses every app | Standby: apps read a sealed read-only copy while the Mac is off (tested against stand-ins) | A signed Mac app for everyday installation |
| Optional encryption at rest, with a passphrase and a recovery key | Phone approval with Face ID (worked once on one real iPhone) | Wider language support |
| Sealed backup files you keep yourself | Search and protection in languages other than English | |
| | Sealed backups to a server you rent (tested against stand-ins only, not yet on a real one) | |
| A browser playground and recorded tour that reach nothing | | |

**On-device answers, in a sentence.** The AI you already use writes the answers. For people who want answers that never involve another AI, the on-device answer setting is experimental and off by default. It uses whichever local model the person installs (Shrugbit picks from a list of local models, and a person can name another), so as local models get stronger, the same setting gets better, with the same code checks around every answer: an answer must stand on the passages it cites, or it becomes "not in my notes".

**A larger private model in the same place (expected, not measured).** Today's on-device sorting uses a very small model, by choice, so that it runs on an ordinary Mac. The design lets a larger private model, run where only you or your company control it, take the same place, and that is where this work is expected to become much better. Treat it as experimental: Shrugbit names no vendor and no model for it, and the choice belongs to the person, or to those who build around Shrugbit under a licence. That is an expectation, not a measurement: for sorting, the one 7B model tried (granite4:tiny-h) had lower recall than the small embedder (`docs/BENCHMARKS-2026-09-28.md`, section 1, point 2); for answers, qwen3:8b was right on 49 of 80 against 46 for granite4:tiny-h, and was too slow on a 16 GB Mac (`docs/DECISIONS.md`, D-ACC-7). A model's verdict does not loosen what a rule or you made stricter, and a note you marked private is not sent to a model on another computer (`docs/STEWARD.md`; `src/understand/ollama.ts`, `mayProcess`).

## Why it is different

- **It decides, rather than remembers.** Memory products store more. Shrugbit's value lies in what it withholds, sentence by sentence, under rules a person can read.
- **It owns the downside.** Fail closed, tighten only, and models are never the privacy decision: every model output is wrapped in code before and after, and only the person loosens.
- **It treats a refusal as an answer.** The Iron Chest, the question budget and priced questions all begin from the same insight: a gate that refuses only some questions leaks. Shrugbit tests it on twin vaults.
- **It works with the AI people already use.** No new assistant to adopt. Any app that speaks MCP can connect, and the person keeps the AI they like.
- **It is local first.** The vault, the sorting and the decisions run on the person's own computer. There is no central store of anyone's life to breach.
- **The value is the system.** The cryptographic building blocks are published constructions, and we say so. What is distinctive is the combination: a sentence-level gate, a secret store designed against guess confirmation, a question budget shared across every app in which refusals count, private names scoped to the agent and the site, local matching with blind-signed rewards, and priced questions where a refusal costs the asker the same as an answer.

## The economy and who pays

**People pay nothing.** Shrugbit is free for personal and other noncommercial use (see LICENSE), takes no fee, holds no balance and moves no money. A backup server, if wanted, is rented in the person's own account.

**In the market Shrugbit is built for, the askers pay, and they pay the person.** There, the parties that want a person's attention or a fact about them bear the cost: a seller rewards a verified signal with its own discount, and an agent names a price for each question it asks. Today both are experimental simulations, each off until you switch it on, and no money is paid (an asker's own discount code with a proof question needs no switch); the mechanics can be inspected end to end before any real money is involved.

**The inverted economy, as it runs today** (experimental, simulated, off by default). Today the value of what an app learns about a person goes to the app, its platform, data brokers and API services. With priced requests switched on, the AI app that asks names a price for each yes-or-no question; the person's floor per area of life decides whether a low offer is answered; and every decided question, answered or refused, gets a receipt signed by the person's own vault key at the price offered, never above it. A refusal costs the asker the same as an answer, so a ladder of probing questions costs as much as asking outright, and the privacy budget ends it. In a recorded run on a sample vault, two sample apps asked eight questions; the person was credited 115 credits (simulated) for four answers and four refusals, and the saved statement passed the offline check (`shrugbit rewards verify`). What this is not: credits are a record, not money; nothing is collected or paid out; the asker does not countersign a receipt, so a receipt proves what the person's vault recorded, not that anyone agreed to owe it. Real payment would need the asker's signature on each receipt, a party that settles, and the legal work that moving money brings; that is future work, not a promise. The worked runs and the code paths are in [`INVERTED-ECONOMY.md`](INVERTED-ECONOMY.md).

**Each side has its own reason to take part.**

| Who | What they get | Where it stands |
|---|---|---|
| People | A say over what each app receives, a record of every read, and a share of the value of their own attention | Live (gate, log); experimental and simulated, no money paid (wish rewards and priced questions, off until switched on) |
| AI app and agent makers | Context the person approved, over a standard door, and less personal data to store and secure | Live, alpha |
| Shops and services | A verifiable yes in place of a birth date or a balance, and a private name per customer | Experimental, simulated issuers |
| Sellers | Pooled, verified demand they can answer with their own discount | Simulated; no real seller yet |
| Companies | A control matrix mapped to SOC 2, ISO/IEC 27001 and NIST CSF, the project's own reading, with no certification | Documented ([`ENTERPRISE.md`](ENTERPRISE.md)) |

**How the project earns.** The intended business is licensing: companies that want to offer need-to-know context, proofs or a private market to their own users license the technology and build it into their products. Shrugbit itself stays out of the money flow between people and askers.


## For reviewers

Shrugbit is built to be taken apart and checked. A reviewer gets:

- **The open specification** ([`SPEC.md`](SPEC.md)): the vault format, the gate rules, the tools an app can call and the ledger, with a test behind every rule it marks MUST ([`CONFORMANCE.md`](CONFORMANCE.md)).
- **The verifier kit**: one file, `site/verifier-kit/shrugbit-verify.mjs`, that a shop or app uses to ask for a proof and check it, with no network call and nothing else to install ([`FOR-SHOPS.md`](FOR-SHOPS.md)).
- **Interoperability vectors**: proofs that must be accepted and proofs that must be refused (`docs/audit/zk-vectors-v1.json`), so another implementation can be checked against this one.
- **A connector benchmark** that can be run against any personal-context connector ([`BENCHMARK-CONNECTORS.md`](BENCHMARK-CONNECTORS.md)).
- **The full record**: source, tests, benchmark sets, the scripts that run them, the security controls with their tests, and the list of release bars that are not yet met ([`RESULTS.md`](RESULTS.md)).

Reviewers check claims, so accuracy matters here: the figures in this paper point to code, a test or a dated record in the repository (the specification says which of its own statements were not re-read against the code). The source licence is in [LICENSE](../LICENSE). Commercial use needs a separate written licence from the author; see the LICENSE file for the contact. Nothing here is an offer of services, support, employment or investment.

## Trust and honesty

Shrugbit is alpha software for the Mac, with no outside audit, tested on sample people. Blind test sets were written without sight of the code and each first run is kept as it came; a set used for tuning is labelled as one and never quoted as a result. The English result of record, on the release build 0.1.0 with eight sample people, put every needed note in one search's top five for 158 of 160 questions and on the first page for 159 of 160, with 0 of 32 locked notes returned. One bar set before that run is not met: 3 searches fell back to keywords, where the bar is none. Release gates are also open (RESULTS.md lists all of them, including B1, labels checked by people, and G5a and G5b, a real server and a real connector); three are named here rather than only linked: the tag layer still asks about too many sentences (gate A1), everyday usefulness on new questions is below its bar (G3), and the profile compiler finds too few of the expected facts (G4). The results not yet at their bar are not hidden: they are listed, with their records, in the specification ([`SPEC.md`](SPEC.md), Appendix C). On-device answers are experimental and off by default, and the proofs, the market, rewards and priced questions run on simulated parties. Every result of record, every failure and every limit, with its method and record, is in the specification ([`SPEC.md`](SPEC.md), Appendix C) and the release gates ([`RESULTS.md`](RESULTS.md)).

## Try it

Watch it refuse before you install anything: the practice playground and the recorded tour run in a browser and reach nothing. Then install it on a Mac, open the practice vault with its sample person and apps, bring your own notes, lock what must never leave, and connect the AI you already use. The [README](../README.md) has the steps, and [`START-HERE.md`](START-HERE.md) walks through the first steps.

## Disclaimers

- **Alpha software, provided as is.** Shrugbit is alpha software for the Mac. It is provided as is, with no warranty of any kind, and its creator and contributors accept no liability for how it is used or for any loss, to the fullest extent the law allows (see [LICENSE](../LICENSE)). You operate it, and you are responsible for your own data, server and legal duties.
- **A caretaker card suggests one tag.** Check a sentence that is about two things before you approve it.
- **No outside audit.** No independent party has examined the code, the cryptography or the results. The only audits so far are the project's own, and there has been no study with real users.
- **Experimental and simulated parts.** The proofs, the private market, rewards and paid questions are experiments that run on simulated parties. Credits are a record, not money: nothing is collected, held or paid out.
- **No advice, no offer.** Nothing in this paper is legal, financial or investment advice, and nothing in it is an offer of services, support, employment or investment. Statements about plans and the intended business are not promises.
- **Measured results.** Every result is the project's own measurement, taken on invented sample people on one Mac, on the build and date its record names. It may not carry over to other people, other writing, other machines or later builds.
- **Names of others.** Product and company names mentioned here belong to their owners. Shrugbit is not affiliated with or endorsed by them.
- **Licence.** The licence is the one in the LICENSE file, unchanged. Personal and other noncommercial use is permitted there; commercial use needs a separate written licence from the author.

Your AI should know you. You decide how much.

Project development was assisted by AI agents.
