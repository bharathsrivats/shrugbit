# Shrugbit

A local MCP server in front of your notes that filters, sentence by sentence, what each AI app may read, and keeps a log of the reads.

<p align="center"><img src="docs/figures/readme-hero.svg" width="760" alt="Shrugbit. Your AI should know you. You decide how much."></p>

**AI apps ask. Shrugbit answers or shrugs.**

A gate on your own Mac, between what you have written about yourself and every AI app you use. A model on your Mac sorts each sentence into areas of your life; an app reads a sentence only if you opened every area that sentence touches. Everything else gets a shrug, ¯\\\_(ツ)\_/¯: our name for one plain refusal, built to be the same whether the app's guess about you was right or wrong, so the reply teaches it nothing about the secret. Every read by a connected app is written down. No account, no cloud service of ours, no tracking.

<p align="center">Alpha · Mac · no outside audit · <a href="https://shrugbit.com">shrugbit.com</a> · <a href="https://doi.org/10.5281/zenodo.24724498">DOI 10.5281/zenodo.24724498</a></p>

## Measured

Each figure links to its record. The test sets were written by AI agents that had not seen the code, and first runs are kept as they came; a row says when its set had been used before.

| What it shows | Result | Record |
|---|---|---|
| **Each app gets only its tags, and you are asked little.** The tag-layer gate (A1) is met for apps holding one or two tags. | 0.7% of deliveries reached an app lacking one of their tags (target at most 2%; 95% range 0.0 to 12.5% with one tag, 0.1 to 7.3% with two); 11.2% and 21.7% of sentences needed a tap (target at most 25%); 8.3% were delivered with no tap. One simulated person, a fresh blind set, one run | [Results](docs/RESULTS.md), [the record](bench/results/a1-fix-2026-12-03/README.md) |
| **A refused guess learns nothing from the reply.** A right guess about you and a wrong one get the same reply. | 242 of 243 attacks answered identically in twin vaults that differ only in the secret, on the first run of a code-blind attack set; the one difference was fixed. The Iron Chest gate (G1) is partly met: that set is now used for tuning | [Benchmarks, section 48](docs/BENCHMARKS-2026-09-28.md#48-the-iron-chest-on-a-second-code-blind-corpus-first-run-2026-11-05), [the corpus, to re-run](bench/sets/README-chest-corpus-v2.md) |
| **The right notes, not the locked ones.** One search with the question as written. | 158 of 160 questions found every needed note in the top five; 0 of 32 locked notes returned (eight sample people, English, release build 0.1.0; the search rule was picked after a stricter build was run on the same set) | [run on the release build](bench/results/ask-english2-rerun-2026-12-03.md), [first run](bench/results/ask-english2-2026-11-26.md) |
| **Fewer questions, nearly all right.** The caretaker, a model on your Mac, suggests a tag; you approve each card. | Of the suggestions it offered, 98 of 99 right with a 14B model (96 of 98 with 8B), against 130 of 199 for the sorter's first guess alone. It offers fewer: a right suggestion for 98 of the 162 waiting sentences it may suggest for; the rest keep waiting and reach no app | [caretaker, blind set v11](bench/results/helper-blind-v11-2026-12-03/README.md) |

## See it now, nothing to install

- **[Watch it refuse](https://shrugbit.com/play/).** An automated guesser hunts a sample 4-digit code against a leaky stand-in and against Shrugbit.
- **[Put Guard in front of your own text](https://shrugbit.com/guard/).** Type your never-share items, paste any text, see what an AI would receive. Turn off Wi-Fi and it still works.
- **[Walk the real pages](https://shrugbit.com/tour/).** A recording of the app with sample data.

The same pages are in the clone: [site/play](site/play/index.html), [site/guard](site/guard/index.html), [the tour](site/tour/index.html).

## Install in four steps

On a Mac with Node.js 20.19 or newer ([nodejs.org](https://nodejs.org)):

1. Install [Ollama](https://ollama.com) and open it once.
2. `git clone https://github.com/bharathsrivats/shrugbit.git shrugbit && cd shrugbit && sh install.sh`
3. `~/Shrugbit/bin/shrugbit models install`: it shows each model's size and licence and downloads only after you type yes. For the caretaker (command: `shrugbit helper`), add `~/Shrugbit/bin/shrugbit models install qwen3:14b` (or `qwen3:8b`).
4. In the `Shrugbit` folder in your home folder, double-click `Start Shrugbit demo.command` for a practice vault; `Start Shrugbit.command` opens your own.

`install.sh` builds the Touch ID helper when the Xcode command line tools are on your Mac. It also runs on Linux, where it has been tried in one virtual machine; the Mac is the tested platform. Or let your AI coding agent do it: [`AGENTS.md`](AGENTS.md).

## What it is

One idea, carried by three parts that work today:

- **The gate.** The every-area rule above, on each read an app makes over MCP, with a matching refusal for the rest.
- **The Iron Chest.** Values that must never leave, held back from every app, model and export in the forms Shrugbit recognises. Guard applies the same check to what your local tool servers send.
- **The caretaker.** A model on your Mac that suggests a tag for a sentence waiting for you; you approve each card (command: `shrugbit helper`). A private model of your own can be connected as an additional caretaker that may only make things stricter (command: `shrugbit caretaker`).

Two previews show where the same gate leads: **proofs**, a yes or no instead of the fact, and **a private market**, where those who want your attention name a price. Both are built and have run only with simulated parties; no money moves.

## How it differs

Memory layers such as Mem0's OpenMemory keep what AI apps learn about you and give it back to them, with access set per app. MCP gateways sit between an AI app and its tool servers to route, authenticate and filter calls. Shrugbit adds two things under both:

- **The every-area rule, sentence by sentence.** A note that mixes a work plan and a diagnosis gives a coding app the plan and nothing of the diagnosis.
- **The matching refusal.** A refused guess reads the same whether it was right or wrong, tested with twin vaults that differ only in the secret.

## Who it is for

- **People who use more than one AI app** and want one place to decide what each may know, and a record of what each read.
- **AI app makers** who want a user's context on day one over MCP, with a clear contract: [for app makers](docs/FOR-APP-MAKERS.md).
- **Companies weighing it**: [the evaluator pack](docs/EVALUATOR.md) opens with a ten-minute walk-through and names the file, test or script behind each claim.

## Limits, plainly

- **Alpha, made for the Mac, no outside audit.** Tested by the project on one Mac, on simulated people; the installer has also run once on Linux.
- **The rule is exact; the sorting under it is statistical.** A misfiled sentence goes where its wrong label allows: 6 of 1,234 tagged sentences on the last fresh test set. A reworded secret is a different sentence and can pass. It lowers risk; it does not remove it.
- **What you open goes to the app you opened it to.** Shrugbit decides what leaves your Mac; once a sentence reaches an app, that app and the model behind it, wherever it runs, have it.
- **Encryption is a switch you turn on.** Until you do, your notes and logs are plain files readable by your Mac account. The access log is a hash chain that shows edits, not a forger with full access to your Mac.
- **It still asks, more with more tags.** The tag-layer gate (A1) is met for apps holding one or two tags: on the latest blind set, 11.2% and 21.7% of sentences needed your tap (target at most 25%) and 0.7% of deliveries reached an app lacking one of their tags (target at most 2%; one simulated person, so the 95% range is wide). With three tags, 31.4% needed a tap. Only 8.3% were delivered with no tap ([results](docs/RESULTS.md)).
- **A caretaker card suggests one tag.** Check a sentence that is about two things before you approve it.
- **A refusal hides what, and sometimes not whether.** The reply to a refused guess does not depend on the secret, but a note's title and, for some note shapes, its line breaks can show an app that something in that note was held back ([security notes, section 2](docs/SECURITY.md#2-what-shrugbit-does-not-protect)).
- **Guard stops sends, not instructions.** It holds what leaves through your tools; it does not stop an AI from following an instruction it reads.

## Fair questions

- **"It asks too much."** Within the target for normal use: with apps holding one or two tags, 11.2% and 21.7% of sentences wait for your tap on a fresh blind set, under the 25% target. A waiting sentence is put to you only when an app holds one of its two likeliest tags, and the caretaker settles more, 98 of 99 right on a fresh blind set. With three tags it asks more (31.4%).
- **"Too many parts."** One idea: the gate and its matching refusal. The Iron Chest, Guard and the caretaker are that gate at work today. Proofs and the private market are previews on simulated parties, labelled as such wherever they appear.
- **"It is hard to start."** The three pages above need nothing installed. The app takes four steps, Node.js and Ollama; the menu-bar app is not yet signed for other Macs.
- **"Who checked it?"** Only the project, so far. What you can check yourself: each number above names its record, blind sets come from authors who never saw the code, first runs are kept as they came, and misses are published beside the hits in [the results](docs/RESULTS.md).

## Read more

[All documents, by reader, and the words used](docs/README.md) · [Evaluator pack](docs/EVALUATOR.md) · [Specification](docs/SPEC.md) · [In depth: every part, result and limit](docs/TECHNICAL.md) · [White paper](docs/WHITEPAPER.md) · [Results](docs/RESULTS.md) · [Security controls](docs/SECURITY.md) · [Changelog](CHANGELOG.md) · [shrugbit.com](https://shrugbit.com)

Cite: Srivats, Bharath. *Shrugbit*, v0.1.0. Zenodo, 2026. [doi.org/10.5281/zenodo.24724498](https://doi.org/10.5281/zenodo.24724498)

## Contributing, licence

Read [`CONTRIBUTING.md`](CONTRIBUTING.md); report security problems privately as [`SECURITY.md`](SECURITY.md) explains. Code contributions are not accepted. Licence: see [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE); commercial use is by written licence. Provided as is, with no warranty and no liability (see LICENSE). Project development was assisted by AI agents.

<p align="center">Contact and licence enquiries: <a href="mailto:bharathsrivats@outlook.com">bharathsrivats@outlook.com</a></p>
