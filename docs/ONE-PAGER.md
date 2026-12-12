# Shrugbit on one page

**AI apps ask. Shrugbit answers or shrugs. ¯\\\_(ツ)\_/¯**

Shrugbit is a vault on your Mac that stands between what you have written about yourself and the AI apps you use. It decides, sentence by sentence, what each app may know. An app reads only the sentences whose every area and tag you opened for it. Everything else gets one plain refusal, the shrug, built to read the same whether the app's guess was right or wrong. The AI you already use writes its own answers.

**Five parts.** The vault and gate, the Iron Chest and Guard work today. Zero-knowledge proofs, and the private market with rewards, are previews on simulated parties: no money moves. The caretaker is experimental. Each is described below, with its status.

**Measured once, on an earlier build, on one simulated person, with automatic filing on:** 30.3% (63 of 208) of one-tag lines were filed with no tap on day one; the suggestion card named the right tag about 86% of the time; the right tag was one tap away (a button on the card) about 93% of the time as shown on screen. In that run, no line about health, money, identity or beliefs reached an everyday app, and no private line reached another subject's locked app.

| Exact figure, one-tag lines | Result |
|---|---|
| Filed with no tap | 30.3% (63 of 208) |
| Card names the right tag | 85.6% (178 of 208) |
| Right tag one tap away | 93.3% (194 of 208) as shown on screen; 95.7% (199 of 208) before the Nothing to file list is applied |
| Filed wrongly, per line Shrugbit filed by itself | 7.35% (5 of 68) |

Filed wrongly, per line-and-tag pair in scope: 1.61% (5 of 311), within our bar of 2.00%. Its 95% upper bound is 3.7%, above our bar of 3.00%: that bar was missed. The three runs before this one, each on an earlier build and another simulated person, each found a leak; this run is the only such run since the hold on locked-area lines was added. It has not been repeated on the current code. Details are in [Results](RESULTS.md#against-our-bars).

The card and one-tap rows count each line's card before the Nothing to file list is applied: 5 of the 199 lines counted as one tap away, 1 of them with a card naming the right tag, sit in that list and need one tap to bring back first. With those 5 taken out, the right tag is one tap away on screen for 93.3% (194 of 208).

Alpha, for the Mac. No outside security audit. Tested by the project, on simulated people. No account, no cloud service run by this project, no telemetry.

## The flow

- You write notes or import an export of an AI chat history.
- On your Mac, every sentence is sorted into areas of life (eleven; health, money, identity and beliefs start locked) and into tags in your own words.
- You connect an AI app. It gets a scoped key: which areas, which tags, which kinds of note, until when.
- When the app asks over MCP, the gate returns only the sentences whose every area and tag the key holds. Secret, unsorted and waiting sentences go nowhere it could read by area.
- Every delivery is logged. One button pauses every app.

## Rules

- Nothing leaves your Mac without your grant.
- When a check cannot run, Shrugbit refuses.
- Code, detectors and models may only make a sentence stricter. Only you loosen.
- A refusal does not depend on the secret.

## The parts

- **The gate and tags.** One rule, applied sentence by sentence: an app reads a sentence only if its connection holds every area and tag the sentence carries. A note that mixes a work plan and a diagnosis gives a coding app the plan and, when the sorting is right, nothing of the diagnosis.
- **The Iron Chest.** Values that must never leave (an ID number, an alarm code, a phrase). They are held back from every app, model and export, in the forms Shrugbit recognises. A reworded secret is a different sentence and can pass.
- **Guard.** The same check in front of your other tool servers. A send to a new destination waits for your yes. It does not stop an AI from following an instruction it reads.
- **The caretaker (experimental).** A model on your Mac, or a larger model on a server you host privately, or your own agent, suggests a tag for a waiting sentence. A note marked private never goes to a server or to an agent. With strict filing on, which is the default, the suggestion fills the card and filing the line still takes your tap. A standing rule that approves one tag's cards works only with the model on your Mac, and acts only if you turn strict filing off yourself; that path is experimental and its wrong rate is unmeasured: see [The caretaker](CARETAKER.md).
- **The profile.** Reviewed files about you that every approved app is told. Nothing is served until you approve each file.
- **Connections.** Each app gets its own scoped, revocable, expiring key.
- **The ledger.** Hash-chained logs of deliveries and sorting decisions. An edit breaks the chain visibly.
- **Taps that teach.** A tap that files a line under an everyday tag also teaches that tag, on your Mac. No accuracy gain is claimed: see [Results](RESULTS.md).

## Previews and experiments

- **Phone access.** Your phone's AI apps reach your Mac through a narrow door you turn on for a set time. The Mac must be on.
- **Backup and standby.** A sealed backup on a server you rent, and optionally a sealed read-only copy that chosen apps can read while the Mac is off.
- **Zero-knowledge proofs** (preview, simulated issuers). Prove a fact, such as being over 21, without revealing it. A shop asking "over a certain age?" gets a proof it can check and a pseudonym only it sees, never the birth date. The cryptography has not had an outside review: see [For shops](FOR-SHOPS.md).
- **The private market and rewards** (preview, simulated boards and sellers, no money moves). An inverted economy: instead of advertisers paying platforms to guess what you want, you signal a wish and a seller may reward the signal. A wish leaves only a coarse category, city, price band and week, signed as one of many registered people, and the reward comes back as a discount: see [Rewards](REWARDS.md).

## Limits

- Sorting is statistical. A sensitive sentence that every check misses is filed as ordinary.
- It asks. In a fresh install nothing is filed under an everyday tag without your tap. Automatic filing, a switch on the Review page that is off by default, files the lines its checks are sure about. What was measured with it on, on a first day of use by one simulated person, is in [Results](RESULTS.md).
- What you open goes to the app you opened it to. Shrugbit cannot call a sentence back.
- Encryption is a switch you turn on.

The full list is in [Limits](LIMITS.md). To install, see [Start here](START-HERE.md). For short answers, see [Hard questions](FAQ.md). For the detail: [Security](SECURITY.md), [Privacy](PRIVACY.md), [Results](RESULTS.md), the [specification](SPEC.md) and the [white paper](WHITEPAPER.md).
