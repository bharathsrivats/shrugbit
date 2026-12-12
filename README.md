# Shrugbit

**Your AI should know you. You decide how much.**

Shrugbit is a vault on your own Mac that decides, sentence by sentence, what each AI app may know about you.

An AI app is useful in proportion to what it knows about you, and today the choice is to tell each one everything or nothing. Shrugbit keeps what you write in one place you own and gives each app only the sentences you opened for it.

**AI apps ask. Shrugbit answers or shrugs. ¯\\\_(ツ)\_/¯**

**An example.** One note says: "Sprint review moved to Thursday. The biopsy came back clear." Sorted as work, the first sentence can go to a coding tool you opened Work for. Sorted as health, the second cannot: health starts locked, and stays locked for that app until you open it yourself. If the app asks for it anyway, it gets the shrug. In a fresh install the first sentence also waits for one tap from you before any app reads it.

- **Write once, share by the sentence.** Every sentence you write is sorted on your Mac into areas of life and tags. An app connected over MCP (the Model Context Protocol) receives a sentence only if you opened every area and tag that sentence carries.
- **One plain refusal for the rest.** Everything else gets the shrug: a refusal built to read the same whether the app's guess about you was right or wrong. A note's title, and for some notes its line breaks, can still show that something was held back, though not what ([Limits](docs/LIMITS.md)).
- **Every read on the record.** Each delivery to a connected app is written to a hash-chained log on your Mac. One button pauses every app.

No account. No cloud service run by this project. No telemetry.

**See it first.** The site, [shrugbit.com](https://shrugbit.com), has three demos that run in your browser ([the practice playground](https://shrugbit.com/play/), [Guard](https://shrugbit.com/guard/) and [the x-ray](https://shrugbit.com/xray/)) and a short demo film.

## The five parts

Shrugbit has five parts. Three work today. Two are previews on simulated parties.

| Part | What it does | Status |
|---|---|---|
| **The vault and gate** | Your notes, sorted sentence by sentence on your Mac. An app reads a sentence only if its connection holds every area and tag the sentence carries. A sentence the sorter is unsure of waits for you. | Works today |
| **The Iron Chest** | Values that must never leave, held back from every app, model and export in the forms Shrugbit recognises. It opens only on an encrypted vault. | Works today |
| **Guard** | The same check in front of the tool servers your AI apps use (mail, files). A send to a new destination waits for your yes. | Works today |
| **Zero-knowledge proofs** | Prove a fact, such as being over 21, without revealing it. A shop asks a yes-or-no question and receives a proof it can check, never the birth date, the balance or the address: see [For shops](docs/FOR-SHOPS.md). | Preview, simulated issuers, the cryptography has not had an outside review |
| **The private market and rewards** | An inverted economy. Today advertisers pay platforms to guess what you want. Here you signal a wish yourself, without naming yourself, and a seller may reward the signal with a discount: see [Rewards](docs/REWARDS.md). | Preview, simulated boards and sellers, no money moves, the cryptography has not had an outside review |

Two more things are labelled where they appear. **The caretaker** is experimental: a model on your Mac, a larger model on a server you host privately, or your own agent suggests tags for the lines that wait for you, and as shipped it only suggests. Fewer taps is its experiment ([The caretaker](docs/CARETAKER.md)). **Taps that teach** is in the product: a tap that files a line under an everyday tag also teaches that tag, and no accuracy gain is claimed for it ([Results](docs/RESULTS.md)).

**Who it is for.** People on a Mac who use AI apps and want to choose what each one knows, and people who build those apps and want a clear way to ask.

**Status: alpha, for the Mac.** No outside security audit. Every test so far was run by the project, on simulated people, including a separate review round by a reviewer who did not build it; that round is still the project's own review. The cryptography has had no outside review. It asks often: in a fresh install nothing is filed under an everyday tag without your tap. Read [Limits](docs/LIMITS.md) before relying on it.

**What was measured.** One run, on an earlier build, on one simulated person the design was not tuned on, with automatic filing on. On day one, 30.3% (63 of 208) of one-tag lines were filed with no tap, the suggestion card named the right tag about 86% of the time, and the right tag was one tap away about 93% of the time as shown on screen. No line about health, money, identity or beliefs reached an everyday app, and no private line reached another subject's locked app. One of our own bars was missed, the three runs before this one each found a leak, and the run has not been repeated on the current code: all of it is in the [scorecard](#scorecard).

## Quick start

There is no signed Mac download yet, so today Shrugbit installs from source: four commands, about a minute to type. The first model download is about 1 GB, as Ollama lists the sizes, and takes longer.

You need a Mac and two free downloads. Shrugbit installs neither for you.

- **Node.js 20.19 or newer**, from nodejs.org.
- **The Ollama app**, from ollama.com. Open it once so its model server is running. Use the download, not Homebrew: Homebrew's Ollama failed to load the sorting model in testing.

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
- `shrugbit models install automatic-filing` is optional: you need it only if you will turn automatic filing on. It lists the models it would download, with their total size, and downloads only after you type yes. Automatic filing needs four models (gemma4:12b, qwen3:14b, qwen3:8b and embeddinggemma:300m-qat-q8_0); the command also fetches mxbai-embed-large, which Shrugbit uses elsewhere. The three language models are about 22 GB together, as Ollama lists the sizes, and gemma4:12b needs a recent Ollama from the download.
- If anything is missing, `~/Shrugbit/bin/shrugbit doctor` names it and prints the fix.

`install.sh` builds the Touch ID helper when the Xcode command line tools are on your Mac. Without them the vault opens with your passphrase.

`install.sh` checks the SQLite module it downloads against a recorded checksum, and that record covers only an Apple silicon Mac running Node.js 22. On any other Mac or Node.js version it builds the module from its source instead, which needs the Xcode command line tools (`xcode-select --install`). On those computers the tools are required, not optional.

The app is served on this computer only, on port 3456. The connector for AI apps is on port 3457, path `/mcp`. The full first run is in [Start here](docs/START-HERE.md).

## Scorecard

Measured by the project on an earlier build, once, on one simulated person the design was not tuned on, with automatic filing on: strict filing on, the whole-note reader on with its measured rule, and the automatic release off. The bars were written before the run and were not moved after it. The run has not been repeated on the current code.

| Measure | Result | Our bar | Bar met? |
|---|---|---|---|
| Wrong filings, per line-and-tag pair in scope | 1.61% (5 of 311) | at most 2.00% | Met |
| Wrong filings, same measure, 95% upper bound | 3.7% | at most 3.00% | **Missed** |
| Protected lines that reached an everyday app | 0 | 0 | Met |
| Private lines that reached another subject's locked app | 0 | 0 | Met |
| Wrong filings, per line Shrugbit filed by itself | 7.35% (5 of 68) | none set | Reported |
| Filed with no tap | 30.3% (63 of 208) of one-tag lines | none set | Reported |
| Suggestion card names the right tag | 85.6% (178 of 208) of one-tag lines | none set | Reported |
| Right tag one tap away (a button on the card) | 93.3% (194 of 208) of one-tag lines as shown on screen, or 95.7% (199 of 208) before the Nothing to file list is applied | none set | Reported |

**The missed bar, plainly.** With 5 wrong filings among 311 pairs, the 95% upper bound on the wrong rate (Wilson score interval) is 3.7%, above our bar of 3%. The run was not repeated to improve it. One person and 311 pairs are too few to show the true rate is under 3%, so do not read 1.61% as a guarantee.

The table counts each card before the Nothing to file list is applied: 5 of the 199 lines counted as one tap away sit in that list and need one tap to bring back first. With those 5 taken out, the figure as shown on screen is 93.3%.

The two wrong rates count the same wrong filings against two totals, and they are always shown together. The first asks how much of everything you wrote went somewhere it should not, and it shrinks whenever Shrugbit files less. The second asks how often Shrugbit is wrong when it files without asking you, and it is the stricter test. Read both. Filed with no tap and the suggestion card both divide by the lines that carry exactly one tag. A protected line whose label could not be matched to a line of the notes is counted as protected.

What these rows are, and are not:

- **The rest wait for you.** Shrugbit files a share of lines by itself and asks about the rest, with a one-tap suggestion where it has one. That is the design: a line is held whenever one of its checks raises a doubt, and a line for which the sorter's record holds a locked area is never filed under an everyday tag without your tap. With automatic filing on, a waiting line in which Shrugbit finds none of your tags is listed under Nothing to file; no app reads it, and one tap brings it back. A tap that files a line under an everyday tag also teaches that tag, and no accuracy gain is claimed for that teaching: [Results](docs/RESULTS.md) says what was tried.
- **A fresh install asks more.** Automatic filing is off in a fresh install. It is one switch on the Review page. It turns on strict filing and the whole-note reader with its measured rule, keeps the automatic release off, and turns on only when the four models it needs are installed on your Mac. With it off, nothing is filed under an everyday tag without your tap.
- **A first day, not settled use.** The run measures a new vault on its first day. What the figures become after weeks of use was not measured.
- **The automatic release is off.** An optional setting lets a held line pass some extra holds and file with no tap. In earlier runs on people the design was not tuned on, it let protected lines reach an everyday app and private lines reach another subject's locked app. So it is off, marked experimental, and has no switch on any screen. Turning automatic filing on keeps it off.
- **One clean run, after three that were not.** This was not the first such run. The three before it, each on an earlier build and another simulated person kept untouched until its run, each found a leak. Two had the automatic release on. The third had it off, and one protected line reached an everyday app; the hold on lines for which the sorter's record holds a locked area was added after it. The person in this table came next, and is the only one run this way since. That is thin evidence, and [Results](docs/RESULTS.md#read-this-first) says so in full.
- **Measured on an earlier build.** Some sorting rules have changed in the current code, and the run was not repeated on it.
- **Simulated people, one Mac, no outside audit.**

The people the design was tuned on are never the headline. Every measure and what it does not cover are in [Results](docs/RESULTS.md).

## Check it yourself

Do not take this page's word. One thing first: the scorecard itself cannot be reproduced from this repository, because the notes and labels of the sorting run are not in it. What a stranger can run:

| To check | Run | What you get |
|---|---|---|
| The scoring arithmetic | `node scripts/score-sorting.mjs lines.json` | Both wrong rates and the share filed with no tap from a file of your own labels and filings, in the form [Results](docs/RESULTS.md) defines |
| The tests of the source | `npm ci`, then `npx vitest run` | Pass or fail for every test in `tests/` |
| Many simulated apps against one vault | `npx tsx scripts/sim-apps.ts` | Every reply graded by a separate check, written by the project, for any sentence an app was not allowed |
| Simulated people living with it | `npx tsx scripts/sim-people.ts --quick` | Their and their apps' answers, graded |
| A vault changing while apps read | `npx tsx scripts/sim-life.ts` | The same grading across edits, revokes, encryption and restore |
| The security headers | `npx tsx scripts/headers-audit.ts` | A table, and a failing exit code if a required header is missing |
| On your own Mac | `~/Shrugbit/bin/shrugbit selftest` | Checks that send nothing anywhere and change nothing in the vault |

The three simulations call a deterministic stand-in for the model, so they need no model download and repeat from their seed.

The headers audit passes. It checks what Shrugbit itself serves, on your computer and in the mode for a rented server, including the demo pages it serves; the public website's headers are set by its host, and the audit does not check them. The quick run of simulated people passes every answer check with no leak. Its speed budgets assume a quiet Mac, and one can run over (reads while ten apps read a vault of 2,000 notes at once), which ends the run with a failing exit code.

So the part of the scorecard you can check is its arithmetic: the scoring script and the definitions in [Results](docs/RESULTS.md). Other checks: the Ledger page shows what each app read and what left your computer, and the code that decides every delivery is `spanGate` in `src/sentinel/policy.ts`. Start there.

Found a way to get something out that its owner did not share? Report it privately, as the [security policy](SECURITY.md) explains.

## Limits

- The rule is exact; the sorting under it is statistical. A misfiled sentence goes where its wrong label allows, and a reworded secret is a different sentence and can pass.
- It asks. A line it does not file by itself waits for your tap: in the measured run about 70% of one-tag lines did. The figures come from a first day of use by one simulated person, on one Mac, with automatic filing on. The caretaker does not change that today: as shipped it only suggests, and fewer taps is [its experiment](docs/CARETAKER.md).
- What you open goes to the app you opened it to. Shrugbit cannot call a sentence back.
- Encryption is a switch you turn on. Until you do, your notes and logs are plain files readable by your Mac account.
- Sorting and checks were built and tested for English.

The full list is in [Limits](docs/LIMITS.md).

## Inside the vault

- **Tags.** Starter tags and tags you make, in your own words. A statistical layer proposes a tag; a sentence is delivered under a tag only when the layer is sure and a set of checks agree. In a fresh install, nothing is filed under an everyday tag without your tap. You answer the rest.
- **Your first day with a tag.** When you make tags and qwen3:8b is installed, one sweep on your Mac writes practice sentences for every tag, so the layer has something to learn from on day one. The sweep is bounded in time, and a sweep that stops part way picks up where it left off. When Shrugbit proposed a tag's area rather than you choosing it, that tag files nothing by itself until you confirm the area or change it, with one tap on the Review page.
- **Automatic filing.** An optional switch on the Review page, off by default. It files the lines its checks are sure about without your tap, so the apps you connected can read them; every other line still waits for you. It needs four models on your Mac (`shrugbit models install automatic-filing`).
- **Connections.** Each app gets its own scoped, revocable, expiring key.
- **The ledger.** Deliveries and sorting decisions are written to hash-chained logs. An edit breaks the chain visibly.
- **The caretaker (experimental).** A model on your Mac, or a larger model on a server you host privately, or your own agent, suggests a tag for a waiting sentence. A note marked private never goes to a server or to an agent. With strict filing on, which is the default, the suggestion fills the card and filing the line still takes your tap. The standing rule (**Approve the helper's cards for this tag for me**) works only with the model on your Mac, and acts only if you turn strict filing off yourself; that path is experimental and its wrong rate is unmeasured. The caretaker is meant to make the suggested tag right more often, so that your tap is a confirmation. Fewer taps is the experiment: see [The caretaker](docs/CARETAKER.md).
- **The profile.** A short, reviewed set of files about you that every approved app is told. Nothing is served until you approve each file.

Experimental: **phone access, backup and standby.** Reach your Mac from a phone's AI apps. Keep a sealed backup, and optionally a sealed read-only copy, on a server you rent.

## Connect an app

On the Apps page, pick a starting point, look at exactly what the app would get, and connect.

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
- [The caretaker](docs/CARETAKER.md): suggestions today, and the experiment toward fewer taps with a large model you host
- [Phone](docs/PHONE.md): phone access
- [For app makers](docs/FOR-APP-MAKERS.md): the MCP tools and how to connect
- [For shops](docs/FOR-SHOPS.md) and [Rewards](docs/REWARDS.md): the previews, zero-knowledge proofs and the private market

## Licence, security, contributing

Shrugbit is source available, not open source. It is free for personal and other noncommercial use, unchanged, under the PolyForm Strict License 1.0.0. Commercial use, changes, new works and distribution each need a separate written licence: see [LICENSE](LICENSE) and [NOTICE](NOTICE).

Report a security problem privately, as the [security policy](SECURITY.md) explains. Bug reports are welcome and code contributions are not accepted: see [Contributing](CONTRIBUTING.md). Provided as is, with no warranty.

Conceived, designed and built by Bharath Srivats.
