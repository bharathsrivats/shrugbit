# Shrugbit on one page

**Your AI should know you. You decide how much.**

**The promise.** Shrugbit is a gate on your Mac between what you have written about yourself and the AI apps you use. Each app reads only the sentences in the areas you opened for it; everything else gets one plain refusal, built to be the same whether the app's guess was right or wrong. The AI you already use writes the answers.

**One number.** On the first run of an attack set written without sight of the code, twin vaults that differ only in the secret gave the same answer to 242 of 243 requests.

**The honest limit.** Sorting is cautious and asks you often, a short number such as a PIN sent through a tool can still be told right from wrong, and nobody outside the project has audited it. Proofs, the private market and paid questions are previews on stand-ins: no money is paid today. Alpha for the Mac, free for personal and other noncommercial use (see LICENSE); no account, no cloud service of ours, no tracking.

![A recorded run on a sample person: the everyday note comes back, the locked note does not](figures/readme-example.svg)


## Today, and with Shrugbit

| Today | With Shrugbit |
|---|---|
| Every app starts from zero, so you explain yourself again and again | Tell it once. Each app you connect already knows what you allowed |
| You paste a profile, and the coding assistant gets your diagnosis with your editor settings | Each app gets its slice. Health, money, identity and beliefs start locked |
| A secret in your notes is one careless question from leaving | Values you lock stay home, held back in the forms Shrugbit recognises |
| You cannot say what an app has read about you | Every read is written down, and one button pauses every app |

## Five pillars

1. **The gate.** Every sentence is sorted on your Mac into an area of life. Health, money, identity and beliefs start locked, and an app reads a sentence only if it may read every area it touches. Close calls wait for you.[^gates]
2. **The Iron Chest.** Values that must never leave are held in the forms Shrugbit recognises, and replies are designed so a right guess looks like a wrong one (242 of 243 tested replies identical; spoken, split and partial forms have known gaps).[^limits]
3. **Guard.** The same protection in front of mail, files and other tools; a send to a new address waits for your yes. Every read is logged, and one button pauses every app.[^security]
4. **Prove instead of tell** (experimental). A shop asking "over 21?" gets a zero-knowledge proof and a private name unique to it, never the birth date. Each fact has a monthly question budget shared across all apps, refusals included.[^shops]
5. **The private market, and being paid** (experimental, simulated; no money is paid today; a wish is off until you switch it on, and priced questions are off by default). Wishes leave only as a coarse cell signed as one of at least 8 verified people; sellers can reward the signal with their own discount; agents can name a price for each question, charged even when you refuse.[^rewards]

## The economy

People pay nothing. In the market it is built for, the askers pay, and they pay the person. That market is experimental and simulated, and no money is paid today: a wish is off until you switch it on, and priced questions are off by default. Separately, an asker can offer its own discount code with a proof question, with nothing to switch on, and the asker honours it. Shrugbit moves information, never money: no balance, no cut, no payment seen. The intended business is licensing the technology to companies that build it into their products.

> **Apps that ask, pay for asking** (experimental, simulated, off by default). Switched on, an AI app names a price for each yes-or-no question; your floor decides whether a low offer is answered; every question you decide, answered or refused, gets a receipt signed by your vault's key at the offered price, so probing costs as much as asking. Credits are a record only: nothing is paid or settled and the asker does not countersign. Worked runs: [INVERTED-ECONOMY](INVERTED-ECONOMY.md). Partners get the open [specification](SPEC.md), a one-file verifier kit with accept and refuse vectors, and the full record of tests and benchmarks.


## Results of record

On sample people writing in English, on the release build 0.1.0, one search put every needed note in its top five for 158 of 160 questions, and 0 of 32 locked notes were returned. The search rule was chosen after seeing, as totals only, a stricter build read 128 of 160 on the same set, and the set had been run before, so this shows the result holds, not a fresh measure. One bar set before that run is missed: 3 searches fell back to keywords, where the bar is none.[^english] Every number, method and limit is in the [specification](SPEC.md), Appendix C.

## Live, experimental, next

- **Connecting an app** is like pairing a device: you approve it once, with your passphrase or, on an enrolled phone, Face ID (experimental); it reads only the areas you allowed, and you can end it at any time.
- **Live (alpha):** the gate, your own tags, the Iron Chest, Guard, per-app keys and scopes, the access log, encryption, backups.
- **The caretaker (live, alpha):** our local model is the default caretaker; it is on by default only when a supported model is installed on your Mac. It suggests a tag and you approve each card; measured on simulated people, one run per set. A private model of your own choice can be connected as an additional caretaker, which can only make things stricter or offer cards.
- **Experimental; expected, not measured:** a larger private model of your own choice of vendor, run where only you or your company control it, can take the place of today's very small sorting model, which was chosen so it runs on an ordinary Mac; for sorting, the one 7B model tried had lower recall (`docs/BENCHMARKS-2026-09-28.md`, section 1). A model's verdict does not loosen what a rule or you made stricter, and private notes are not sent to a model elsewhere.
- **Experimental:** on-device answers (off by default, built to take stronger local models as they improve), proofs, the private market, rewards, paid questions, standby, phone approval.
- **Not built, and not promised:** standard cryptography in place of the hand-written pieces, real issuers, private intent for shopping agents, Windows and Android.

## Limits

- Alpha. Mac only. No outside audit; the test people are invented.
- A reworded secret can pass, a short PIN can be guessed slowly through a tool, and Guard does not stop an AI from following an instruction it reads.
- Built and tested for English; other languages get partial protection.
- A caretaker card suggests one tag; check a sentence that is about two things before you approve it.
- Proofs, the market, rewards and paid questions run on simulated parties.

See the [white paper](WHITEPAPER.md), the [README](../README.md) and [ten worked examples](EXAMPLES.md).

[^english]: [ask-english2-2026-11-26](../bench/results/ask-english2-2026-11-26.md)
[^gates]: [RESULTS](RESULTS.md)
[^limits]: [Limits, stated plainly](TECHNICAL.md#limits-stated-plainly)
[^security]: [SECURITY](SECURITY.md)
[^shops]: [FOR-SHOPS](FOR-SHOPS.md)
[^rewards]: [REWARDS](REWARDS.md)
