# Shrugbit

**Your AI should know you. You decide how much.**

Shrugbit is a vault on your own Mac that decides, sentence by sentence, what each AI app may know about you.

AI apps are only useful when they know you, and today the choice is to tell each one everything or nothing. Shrugbit keeps what you write in one place you own and gives each app only the sentences you opened for it.

**AI apps ask. Shrugbit answers or shrugs.**

- **Write once, share by the sentence.** Every sentence you write is sorted on your Mac into areas of life and tags. An app connected over MCP (the Model Context Protocol) receives a sentence only if you opened every area and tag that sentence carries.
- **One plain refusal for the rest.** Everything else gets the shrug: a refusal built to read the same whether the app's guess about you was right or wrong.
- **Every read on the record.** Each delivery to a connected app is written to a hash-chained log on your Mac. One button pauses every app at once.

No account. No cloud service run by this project. No telemetry.

**Measured, on one simulated person, on the frozen release build:** Shrugbit filed about 25% of one-tag lines to their right tag with no tap. Its suggestion card named the right tag about 86% of the time, and the right tag was one tap away (a button on the card) about 96% of the time. In that run, no line about health, money, identity or beliefs reached an everyday app, and no private line reached another subject's locked app. Automatic filing is off in a fresh install, and then nothing is filed under an everyday tag without your tap. Every figure, its range and what it leaves out are in [Results](docs/RESULTS.md).

**Status:** alpha, for the Mac. No outside security audit. Tested by the project, on simulated people. Read [Limits](docs/LIMITS.md) before relying on it.

## Try it

You need a Mac and two free downloads. Node.js 20.19 or newer: get it at nodejs.org. The Ollama app: get it at ollama.com, then open it once so its model server is running. Shrugbit installs neither for you.

```
git clone https://github.com/bharathsrivats/shrugbit.git
cd shrugbit
sh install.sh
~/Shrugbit/bin/shrugbit models install
```

Then open the `Shrugbit` folder in your home folder and double-click `Start Shrugbit demo.command`. A practice vault opens in your browser, with a simulated person and simulated apps: watch an app ask for something it may not have, and get the shrug. Nothing in the practice vault is yours. When you are ready for your own vault, double-click `Start Shrugbit.command`.

What those commands do, and nothing more:

- `sh install.sh` builds Shrugbit into the `Shrugbit` folder in your home folder, writes the two launchers and the `shrugbit` command, and runs its own check. It never asks for a password and never changes your PATH or shell files.
- `shrugbit models install` lists the models it would download, with size and licence, and downloads only after you type yes; with nothing missing it says so.
- `shrugbit models install automatic-filing` lists the models it would download, with their total size, and downloads only after you type yes. Automatic filing needs four models (gemma4:12b, qwen3:14b, qwen3:8b and embeddinggemma:300m-qat-q8_0); the command also fetches mxbai-embed-large, which Shrugbit uses elsewhere. You need it only if you will turn automatic filing on.
- If anything is missing, `~/Shrugbit/bin/shrugbit doctor` names it and prints the fix.

With the Xcode command line tools on your Mac, `install.sh` also builds the Touch ID helper. Without them the vault opens with your passphrase.

`install.sh` checks the SQLite module it downloads against a recorded checksum, and that record covers only an Apple silicon Mac running Node.js 22. On any other Mac or Node.js version it builds the module from its source instead, which needs the Xcode command line tools (`xcode-select --install`). On those computers the tools are required, not optional.

The app is served on this computer only, on port 3456. The connector for AI apps is on port 3457, path `/mcp`. The full first run is in [Start here](docs/START-HERE.md).

## Results

Measured on the release build, by the project, on one simulated person the design was not tuned on, run once, with automatic filing on: strict filing on, the whole-note reader on with its measured rule, and the automatic release off.

| Measure | Result |
|---|---|
| Protected lines that reached an everyday app | 0 |
| Private lines that reached another subject's locked app | 0 |
| Filed under a wrong tag, per line-and-tag pair in scope | 1.61% (5 of 311) (95% upper bound 3.7%) |
| Filed under a wrong tag, per line Shrugbit filed by itself | 7.35% (5 of 68) |
| Filed with no tap | 30.3% (63 of 208) of one-tag lines |
| Suggestion card names the right tag | 85.6% (178 of 208) of one-tag lines |
| Right tag one tap away (a button on the card) | 95.7% (199 of 208) of one-tag lines |

The two wrong rates count the same wrong filings against two totals, and they are always shown together. The first asks how much of everything you wrote went somewhere it should not, and it shrinks whenever Shrugbit files less. The second asks how often Shrugbit is wrong when it files without asking you, and it is the stricter test. Read both. Filed with no tap and the suggestion card both divide by the lines that carry exactly one tag. A protected line whose label could not be matched to a line of the notes is counted as protected. The card and one-tap rows count each line's card before the Nothing to file list is applied: 5 of the 199 lines counted as one tap away, 1 of them with a card naming the right tag, sit in that list and need one tap to bring back first.

What these rows are, and are not:

- **The rest wait for you.** Shrugbit files a share of lines by itself and asks about the rest, with a one-tap suggestion where it has one. That is the design: a line is held whenever one of its checks raises a doubt. A line for which the sorter's record holds a locked area is never filed under an everyday tag without your tap. A tap that files a line under an everyday tag also teaches that tag: the line is kept as one of its examples on your Mac. A line with a sign of a private area teaches nothing. With automatic filing on, a waiting line in which Shrugbit finds none of your tags is listed under Nothing to file on the Review page; no app reads it, and one tap brings it back.
- **A fresh install asks more.** Automatic filing is off in a fresh install. It is one switch on the Tags page, it turns on strict filing and the whole-note reader with its measured rule and keeps the automatic release off, and it turns on only when the four models it needs (gemma4:12b, qwen3:14b, qwen3:8b and embeddinggemma:300m-qat-q8_0) are installed on your Mac. With it off, nothing is filed under an everyday tag without your tap.
- **A first day, not settled use.** The run measures a new vault on its first day. What the figures become after weeks of use was not measured.
- **The automatic release is off.** An optional setting lets a held line pass four extra holds and file with no tap. In earlier runs on people the design was not tuned on, it let protected lines reach an everyday app and private lines reach another subject's locked app. So it is off, marked experimental, and has no switch on any screen in this release. Turning automatic filing on keeps it off.
- **Simulated people, one Mac, no outside audit.**

The people the design was tuned on are never the headline. Every measure and what it does not cover are in [Results](docs/RESULTS.md).

## Check it yourself

Do not take this page's word.

- **On your own Mac.** `~/Shrugbit/bin/shrugbit selftest`, or the page "Check Shrugbit yourself", runs checks on your computer. They send nothing anywhere and change nothing in the vault.
- **What left.** The Ledger page shows what each app read and what left your computer.
- **The tests.** `npm ci`, then `npx vitest run`, runs the tests of the source you cloned.
- **The scoring.** [`scripts/score-sorting.mjs`](scripts/score-sorting.mjs) is the short script that turns a run's labels and filings into both wrong rates. Read it, or run it on a file of your own: `node scripts/score-sorting.mjs lines.json`.
- **The rule.** The code that decides every delivery is `spanGate` in `src/sentinel/policy.ts`. Start there.

Found a way to get something out that its owner did not share? Report it privately, as the [security policy](SECURITY.md) explains.

## Limits

- The rule is exact; the sorting under it is statistical. A misfiled sentence goes where its wrong label allows, and a reworded secret is a different sentence and can pass.
- It asks. A line it does not file by itself waits for your tap, and the measured figures come from a first day of use by one simulated person, on one Mac, with automatic filing on.
- What you open goes to the app you opened it to. Shrugbit cannot call a sentence back.
- Encryption is a switch you turn on. Until you do, your notes and logs are plain files readable by your Mac account.
- Sorting and checks were built and tested for English.

The full list is in [Limits](docs/LIMITS.md).

## The five parts

| Part | What it does | Status |
|---|---|---|
| **The vault** | Your notes, sorted sentence by sentence on your Mac. An app reads a sentence only if its connection holds every area and tag the sentence carries. A sentence the sorter is unsure of waits for you. | Works today |
| **The Iron Chest** | Values that must never leave, held back from every app, model and export in the forms Shrugbit recognises. It opens only on an encrypted vault. | Works today |
| **Guard** | The same check in front of the tool servers your AI apps use (mail, files). A send to a new destination waits for your yes. | Works today |
| **Proofs** | Answer a yes-or-no question with a proof instead of the value. | Preview, simulated issuers |
| **The private market** | Signal what you want without naming yourself, and collect a seller's reward as a discount. | Preview, simulated boards and sellers, no money moves |

Inside the vault:

- **Tags.** Starter tags and tags you make, in your own words. A statistical layer proposes a tag; a sentence is delivered under a tag only when the layer is sure and a set of checks agree. In a fresh install, nothing is filed under an everyday tag without your tap. You answer the rest.
- **Your first day with a tag.** When you make tags and qwen3:8b is installed, one sweep on your Mac writes practice sentences for every tag, so the layer has something to learn from on day one. The sweep is bounded in time, and a sweep that stops part way picks up where it left off. When Shrugbit proposed a tag's area rather than you choosing it, that tag files nothing by itself until you confirm the area or change it, with one tap on the Tags page.
- **Automatic filing.** An optional switch on the Tags page, off by default. It files the lines its checks are sure about without your tap, so the apps you connected can read them; every other line still waits for you. It needs four models on your Mac (`shrugbit models install automatic-filing`).
- **Connections.** Each app gets its own scoped, revocable, expiring key.
- **The ledger.** Deliveries and sorting decisions are written to hash-chained logs. An edit breaks the chain visibly.
- **The caretaker.** A model on your Mac that suggests a tag for a waiting sentence. You approve each card.
- **The profile.** A short, reviewed set of files about you that every approved app is told. Nothing is served until you approve each file.

Experimental: **phone access, backup and standby.** Reach your Mac from a phone's AI apps. Keep a sealed backup, and optionally a sealed read-only copy, on a server you rent.

## Connect an app

On the Share page (named Apps in the simple view), pick a starting point, look at exactly what the app would get, and connect.

- **Apps on your Mac** (Cursor, Claude Desktop, other MCP clients) connect with one command, one link or one file.
- **ChatGPT and the Claude app on a phone** connect from their own servers and need phone access: see [Phone](docs/PHONE.md).
- **Building an app?** See [For app makers](docs/FOR-APP-MAKERS.md).

## Documents

- [Start here](docs/START-HERE.md): install, the practice vault, your own vault
- [Hard questions](docs/FAQ.md): what leaves the Mac, what happens when the model is off, what the wrong rate means
- [One page](docs/ONE-PAGER.md): how it works
- [White paper](docs/WHITEPAPER.md): the idea and the design
- [Specification](docs/SPEC.md): the rules the code keeps
- [Security](docs/SECURITY.md): what it protects, from whom, and what it does not
- [Privacy](docs/PRIVACY.md): what stays on the Mac, what can leave, what it connects to
- [Results](docs/RESULTS.md) and [Limits](docs/LIMITS.md)
- [Phone](docs/PHONE.md): phone access
- [For app makers](docs/FOR-APP-MAKERS.md): the MCP tools and how to connect
- [For shops](docs/FOR-SHOPS.md) and [Rewards](docs/REWARDS.md): the previews
- [Changes](CHANGELOG.md): what each release changed

## Licence, security, contributing

Shrugbit is source available, not open source. It is free for personal and other noncommercial use, unchanged, under the PolyForm Strict License 1.0.0. Commercial use, changes, new works and distribution each need a separate written licence: see [LICENSE](LICENSE) and [NOTICE](NOTICE).

Report a security problem privately, as the [security policy](SECURITY.md) explains. Bug reports are welcome and code contributions are not accepted: see [Contributing](CONTRIBUTING.md). Provided as is, with no warranty.

Conceived, designed and built by Bharath Srivats.
