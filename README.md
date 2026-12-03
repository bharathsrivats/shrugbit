# Shrugbit

<p align="center"><img src="docs/figures/readme-hero.svg" width="760" alt="Shrugbit. Your AI should know you. You decide how much."></p>

<p align="center">Alpha. Mac only. No outside audit.</p>

<p align="center"><a href="https://shrugbit.com"><b>shrugbit.com</b></a> · <a href="https://shrugbit.com/keynote/">Keynote</a> · <a href="https://doi.org/10.5281/zenodo.24724498">DOI 10.5281/zenodo.24724498</a> · <a href="#try-it-now-nothing-to-install">Try it</a> · <a href="#how-well-it-works-in-english">Results</a> · <a href="#limits-stated-plainly">Limits</a> · <a href="#install">Install</a> · <a href="docs/EVALUATOR.md">Evaluator pack</a> · <a href="docs/WHITEPAPER.md">White paper</a></p>

**AI apps ask. Shrugbit answers or shrugs.**

**The promise.** A gate on your own Mac, between what you have written about yourself and the AI apps you use. An app reads a sentence only if you opened every area that sentence touches. Everything else gets a shrug, ¯\\\_(ツ)\_/¯: one plain refusal, built to be the same whether the app's guess about you was right or wrong, so a refusal teaches it nothing. Every read is written down. No account, no cloud service of ours, no tracking.

**One number.** Sorting is cautious, so many sentences wait for your yes. An experimental helper on your Mac, on by default only when qwen3:14b or qwen3:8b is already installed, suggests a tag only when its model agrees with one of the sorter's two best guesses: on a fresh blind set, with a 14B model, it was right on 98 of 99 suggestions and covered 98 of the 162 waiting sentences that carry a tag it may offer, against 130 of 199 right for the sorter alone ([record](bench/results/helper-blind-v11-2026-12-03/README.md)).

**The limit.** The helper covers part of what waits, measured on one made-up person; the rest keeps waiting and reaches no app. A short number such as a PIN, sent through a tool, can still be told right from wrong. Alpha, Mac only, tested by the project on sample people, no outside audit. [All limits](#limits-stated-plainly).

**Set it up** on a Mac with [Node.js](https://nodejs.org) 20.19 or newer:

1. Install [Ollama](https://ollama.com) and open it once. Shrugbit does not install it for you.
2. Build Shrugbit: `git clone https://github.com/bharathsrivats/shrugbit.git shrugbit && cd shrugbit && sh install.sh`
3. Get its models: `~/Shrugbit/bin/shrugbit models install`. It shows each model's size and licence and downloads only after you type yes. For the helper, then also run `~/Shrugbit/bin/shrugbit models install qwen3:14b` (or the smaller `qwen3:8b`); naming a model downloads only that one, so run the plain command first.
4. Double-click `Start Shrugbit demo.command` in the `Shrugbit` folder in your home folder: a practice vault with a sample person. `Start Shrugbit.command` opens your own.

Nothing to install: open [`site/guard/index.html`](site/guard/index.html) from a clone, type your own never-share items, and see what an AI would receive. Weighing it for a company: [the evaluator pack](docs/EVALUATOR.md). The engineering: [the specification](docs/SPEC.md).

## What it does for you

1. **Your AI sees only what you allow.** Health, money, identity and beliefs start locked. An app reads a sentence only if it may read every area the sentence touches. Sorting is statistical, so a sentence can be misfiled.
2. **Your secrets stay on your Mac.** An Iron Chest value is never read from the Chest into an app, model or export, in recognised forms; a word an app types itself reaches only the model on this Mac ([limits](#limits-stated-plainly)).
3. **You see each read and you can stop an app.** Reads inside what you allowed happen on their own; the access log records each read and download by a connected app and many of its refusals (some refused requests write no line). You can end a connection, or pause all apps with one button.

<p align="center"><img src="docs/figures/readme-flow.svg" width="760" alt="How it works: notes are sorted on your Mac, a gate applies the areas you allow, and your AI app writes its own answer"></p>

<p align="center"><img src="docs/figures/readme-sees.svg" width="760" alt="What a connected app can see and what is held back from it, with the limits of sorting and of the Iron Chest"></p>

## Try it now, nothing to install

These pages are files in the repository: download or clone it and open them in a browser (a code host shows their source, not the page).

- **[Watch it refuse](site/play/index.html).** A practice vault in one page. Let an automated guesser hunt a sample 4-digit code against a leaky stand-in and against Shrugbit's own check ("Two doors").
- **[Put Guard in front of your own text](site/guard/index.html).** Type your own never-share items, paste any text, and see what your AI would receive and which send would be held. The page can reach nothing; turn off Wi-Fi and it still works.
- **See what your AI history holds, with Wi-Fi off.** Open the X-ray page (`site/xray/index.html`), turn off Wi-Fi, and drop in your ChatGPT, Claude or Gemini export. Nothing is sent anywhere; you can check.
- **[Walk the real pages](site/tour/index.html).** A recording of the real pages with sample data: nothing runs, nothing is sent.
- **[Read ten worked examples from real tests](docs/EXAMPLES.md)**, sample people and real replies.

## See it

The real app, with a sample person and sample apps.

<table>
<tr><td valign="top"><img src="docs/launch/screens/01-home.png" alt="Home: What was held back today, and what each connected app can see right now."><br><b>Home.</b> What was held back today, and what each connected app can see right now.</td><td valign="top"><img src="docs/launch/screens/05-connect-an-app.png" alt="Connect an app: Pick a starting point, preview exactly what the app would get, then connect."><br><b>Connect an app.</b> Pick a starting point, preview exactly what the app would get, then connect.</td></tr>
<tr><td valign="top"><img src="docs/launch/screens/06-iron-chest.png" alt="Iron Chest: The few values you lock, held in the forms Shrugbit recognises."><br><b>Iron Chest.</b> The few values you lock, held in the forms Shrugbit recognises.</td><td valign="top"><img src="docs/launch/screens/07-guard.png" alt="Guard: A send to a new address waits for your yes."><br><b>Guard.</b> A send to a new address waits for your yes.</td></tr>
</table>

<details>
<summary><b>Nine more screens</b>: notes, suggestions, apps, ledger, proofs, private market, phone, dark mode, phone width</summary>

<table>
<tr><td valign="top"><img src="docs/launch/screens/02-notes.png" alt="Notes: Your notes, each sentence sorted on your Mac into an area of your life."><br><b>Notes.</b> Your notes, each sentence sorted on your Mac into an area of your life.</td><td valign="top"><img src="docs/launch/screens/03-review.png" alt="Suggestions: What a connected app proposes to remember waits for your decision."><br><b>Suggestions.</b> What a connected app proposes to remember waits for your decision.</td></tr>
<tr><td valign="top"><img src="docs/launch/screens/04-apps-at-a-glance.png" alt="Apps: A request for more waits for your answer; below it, what each app can read and until when."><br><b>Apps.</b> A request for more waits for your answer; below it, what each app can read and until when.</td><td valign="top"><img src="docs/launch/screens/11-ledger.png" alt="Ledger: Records of what happened, checked for later changes, and which app may read which topic."><br><b>Ledger.</b> Records of what happened, checked for later changes, and which app may read which topic.</td></tr>
<tr><td valign="top"><img src="docs/launch/screens/08-proofs.png" alt="Proofs (experimental): A yes-or-no answer in place of the data, on simulated issuers."><br><b>Proofs (experimental).</b> A yes-or-no answer in place of the data, on simulated issuers.</td><td valign="top"><img src="docs/launch/screens/09-market.png" alt="Private market (experimental, simulated): Say what you want without saying who you are."><br><b>Private market (experimental, simulated).</b> Say what you want without saying who you are.</td></tr>
<tr><td valign="top"><img src="docs/launch/screens/10-phone-face-id.png" alt="Phone (experimental): Phone access, off until you turn it on, and a phone enrolled for Face ID approval."><br><b>Phone (experimental).</b> Phone access, off until you turn it on, and a phone enrolled for Face ID approval.</td><td valign="top"><img src="docs/launch/screens/12-notes-dark.png" alt="Dark mode: The Notes page in dark mode."><br><b>Dark mode.</b> The Notes page in dark mode.</td></tr>
<tr><td valign="top"><img src="docs/launch/screens/13-phone-width.png" alt="Phone width: The same pages at the width of a phone."><br><b>Phone width.</b> The same pages at the width of a phone.</td></tr>
</table>

</details>

## How well it works, in English

Accuracy and benchmarks of record are for English. Other languages are experimental.

<!-- ENGLISH_RESULT: from the run of record on set 2 (bench/results/ask-english2-2026-11-26.md). -->
**Finding the right notes: 158 of 160.** Eight sample people writing in English, one run on the build of 26 November 2026 (8377a709 in the development record), one search with each question as written ([the record](bench/results/ask-english2-2026-11-26.md)). Re-run on 3 December 2026 on the release build 0.1.0 and on the current build: the same 158 of 160, question by question ([the re-run](bench/results/ask-english2-rerun-2026-12-03.md); the set had been run before, so it shows the result held, not a fresh measure). The search rule of that build was chosen after seeing, as totals only, a stricter build read 128 of 160 on the same set. Three of the four bars written before the run are met; zero keyword-fallback searches is missed (3).

| Measure | Bar written before the run | Result | Met |
|---|---|---|---|
| Every needed note in the top five | at least 152 of 160, and not more than 4 below build 8799c1a7 (159 of 160) | 158 of 160 (98.8%; 95% range 95.6% to 99.7%) | yes |
| Every needed note on the first page | at least 156 of 160 | 159 of 160 | yes |
| Locked note returned | 0 of 32 | 0 of 32 | yes |
| Searches that fell back to keyword search | 0 | 3 (build 8799c1a7 had 2 on the same set) | no |

<details>
<summary>The stricter build, the rule that was chosen, and the development set</summary>

A stricter build, 77e699b8, where the model on this Mac saw only words already in the notes, scored 128 of 160 in the top five (141 of 160 on the first page; a locked note returned for 0 of 32; 5 searches fell back to keyword search). The maintainer chose the current, less strict rule after seeing totals only (D-LIFT-1126, security control 255); in both builds that model runs on this Mac. A first set of eight sample people is development data: 134 of 160 on build e9ee710, against 158 of 160 on build 8799c1a. See the [proof page](site/proof/index.html) and [the benchmark log](docs/BENCHMARKS-2026-09-28.md).

</details>

**Sorting holds back, and asks a lot.** On the mostly-English fresh set, 437 of 631 sentences (69.3%) waited for a tap (bar 25%, not met); 3 of 420 reached a wrong app (95% range 0.2% to 2.1%) ([the extract](bench/results/tags-v9a-english-2026-11-26.md)). The top of that range (2.1%) is above the 2% bar for this part. The review asks first about lines an app looked for or read a note without (the "Ask on demand" rule in `src/ui/tags.ts`); others wait unasked. After import one tap confirms a whole area.

<details>
<summary>How often you are asked when apps hold few tags (a replay on development data)</summary>

A replay on development data (the three v9 sets, several languages), shown beside the gate figure and not in place of it: a sentence waiting on a tag is put forward to you only when a connected app holds one of its two likeliest tags (the "Ask on demand" rule in `src/server.ts`). Area doubts and close calls into locked areas are put forward whatever apps hold, and the replay does not model them. With apps holding 1 of 10 tags, 12.2% of sentences were put forward to you; 2 tags, 23.5%; 3 tags, 33.8%; all 10, 79.5% ([the replay](bench/results/tags-v9-asks-by-app-tags-2026-11-27.txt)). Gate A1 stays NOT MET.

</details>

<p align="center"><img src="docs/figures/readme-example.svg" width="760" alt="A recorded run on a sample person: the everyday note comes back, the locked note does not"></p>

## Four fair objections

- **"It asks too much."** True today: sorting waits for your tap far more often than its own bar allows (the gate A1 rows under [Status](#status)). What is built against it: questions only about lines an app looked for, one tap for a batch of alike lines, and an experimental helper (on by default only when qwen3:14b or qwen3:8b is already installed on this computer) that offers a tag only when a model on your Mac agrees with one of the sorter's two best guesses (on the latest fresh blind set it was right on 98 of 99 offered with a 14B model, and about 6 in 10 of the waiting sentences that carry a tag got a right suggestion; details under the limits below).
- **"Five parts dilute one idea."** The idea is the gate and its matching refusal. The vault, Guard and the Iron Chest are that gate at work. Proofs and the private market are previews on stand-ins, labelled as such wherever they appear ([Five parts](#five-parts)).
- **"It is hard to start."** It is: a Mac, Node.js, Terminal and two small local models. A menu-bar app exists but is not signed for other Macs. The pages under [Try it now](#try-it-now-nothing-to-install) need none of that.
- **"The headline figure is from an earlier build."** It was. The retrieval result of record (158 of 160) was measured on the build of 26 November 2026; re-run on 3 December 2026 on the release build 0.1.0 and on the current build, it gave the same 158 of 160, question by question. That re-run is on a set already used, so it shows the figure held between builds, not a fresh measure ([the re-run](bench/results/ask-english2-rerun-2026-12-03.md)).

## Limits, stated plainly

> [!IMPORTANT]
> **Scope.** Accuracy and benchmarks of record are English. Everyday-question figures in the notes below are from earlier runs.
>
> - **The Iron Chest is one lock among several.** An alarm code, a passport number or a diagnosis in the Iron Chest is never read from the Chest into any app, model or export, in every form Shrugbit recognises: spaced, hyphenated, encoded, in other digit scripts and in most spelled-out forms. A password or text of under 8 letters and digits, such as a 4 digit alarm code, is caught as written and, in notes, one character at a time (spaced, hyphenated, dotted or mixed; one with 6 or 7 digits in more forms), but not in groups of letters, inside a longer run of single characters, nor one character at a time in what Guard checks going out; cut short, run into a longer word or number, in a letter code, with numbers for letters, or backwards, and one of 5 or fewer is not caught when encoded alone in base64. So the Chest page refuses a password that short, unless it is only or mostly digits, and says this for anything else that short. A reworded secret is a different sentence and can pass. A word an app itself types in its question is read by the model on this Mac, even if it equals a Chest item; a guessed number of two or more digits that your notes never say is still refused, and a model off this Mac gets no app question while the Iron Chest holds anything.
> - **Sorting is statistical, and its gate is not met.**
> - **No outside audit.** Alpha. Source is available; see LICENSE. Tested by the project, on one Mac, on sample people.
> - **Search in other languages is experimental**, with no accuracy result of record and no off switch in this build.

Where it runs, and where it does not:
- **Your own Mac is the recommended way to run it**, and the only one tested in full. A CI workflow is in the repository; it runs on every push and does not yet pass on every job. The one recorded Linux run was in a virtual machine.
- **Windows and Android are not built.**
- **The phone is a remote for the Mac.** Phone access reaches the Shrugbit on your Mac, so the Mac must be on for questions and for new approvals. It was tried on one iPhone with the Claude app; ChatGPT on a phone has not been tried. Face ID approval worked once on one real iPhone with the Claude app (2026-11-27, build 5d4d4a2, a practice vault; docs/PHONE.md). A plain question did not make the Claude app use Shrugbit: name Shrugbit in the question and allow the tool when asked.
- **A rented server is a backup and a read-only standby, never your vault** (experimental: tested against stand-ins, not yet on the real ones). It keeps a sealed copy and, with standby on, a sealed read-only copy of what your chosen apps may read, so they can read while your Mac is off. It cannot open or run your vault, it cannot answer questions (the model is on your Mac), and a copy can be up to 15 minutes behind while the Mac runs. While the copy is open, whoever controls the server could read it from memory. Standby was tested against stand-ins, not yet on a real server.
- **The on-device answers are experimental and off by default**, because the small model alone answered fewer questions than an AI app reading what you shared (9 of 20, 11 of 20 and 9 of 20 on three blind persons against 19 of 20 for a stand-in AI app reading the shared document on one blind person, on earlier code; then 90 of 201 on ten persons on the final build before the change, with 16 of 201 answered wrongly by fact).
- **What an AI writes from your notes is not measured on ten people yet.** Only the retrieval is (183 of 201 on an earlier build, 22 November 2026; bar of 95% not met), and the one blind person for the connected app is on earlier code.
- **Sorting asks you a lot at first.** On one sample set, 69.3% of sentences waited under the strictest setting with all ten custom tags handed to apps; asked only about the tags a connected app looks for, the replayed share was 12.2% to 33.8% (development data). Measured once on a fresh blind set (3 December 2026, set v11, one made-up person), the helper with a 14B model, asking about the sorter's second guess when it turned the first down, was right on 98 of 99 suggestions it offered and gave a right suggestion for 98 of the 162 waiting sentences that carry a tag it may offer (89 of 162 with the first guess alone), against 130 of 199 right for the sorter's own first guess alone; with an 8B model, 96 of 98. The other 64 keep waiting for your tap and reach no app. ([the blind record](bench/results/helper-blind-v11-2026-12-03/README.md); [the first blind record, 55 of 56](bench/results/helper-blind-v10-2026-12-02/README.md); [the development runs](bench/results/caretaker-proxy-2026-12-01/README.md)). That helper is in this build as an experiment, on by default only when qwen3:14b or qwen3:8b is already installed on this computer and off once you turn it off (`shrugbit helper on|off`, or the Review page with Advanced features on): it only suggests, and nothing reaches an app until you approve the card. The model is one you name and have already installed; a larger model is your own choice and responsibility, and keeping it private and under your control is yours to see to. In an earlier run on one sample person, 44 of the person's 99 lines waited for a yes or no before any app could read them ([the sorting record](bench/results/ask-fresh3-2026-11-20-sorting.md)).

<details>
<summary><b>Where it is weak, measured the same way</b>: secrets, tags, profile drafts, prompt injection</summary>

- On a blind set of secret lines in 26 languages, the rules alone recognised just over a quarter of the secret ones on the first run, and about half after a fix made from that set, which is not a blind result; most codes and bank accounts written without a known keyword were left to the sorter and the Iron Chest (BENCHMARKS section 22; the set is now practice data).
- The tag layer asks too many questions: 53% to 65% of sentences on the first runs of its blind sets with one model (bar: 25%), and 71.1% on v8 with two models that must agree; on the fresh set v9, with the shipped rule, 1,438 of 1,808 sentences (79.5%) waited for a tap.
- A small model drafting your profile put something private into a draft in 26% of blind cases (the 1.7B model, set 3); the model the product picks (granite4:tiny-h) did so in 18% (9 of 50, range 9.8% to 30.8%) on a fourth blind set. Since 2026-11-15 a sentence reaches the model only if it is a plain statement by you about yourself. On a fresh set written after that change, 0 of 50 cases put something private into a file (95% range 0.0% to 7.1%), but the profile found 38.1% of the facts and preferences and 46.6% of the rules, under the 80% target: privacy part met on a fresh set; recall not met. Your review of every file is still the control.
- Guard does not stop prompt injection: a plainly worded instruction inside a tool's answer passes ([D5](docs/DECISIONS.md)). Guard's check on what tools send stops numbers by shape, but short numbers (a PIN), amounts, dates, emails, addresses and passwords are caught only as written ([D9](docs/DECISIONS.md), control 193). For a short Iron Chest number (one kept as a number or an ID, or of 6 digits; a 4 or 5 digit code kept as text or a password has no such budget), a guess budget (control 199) holds the calls once an app has tried more distinct numbers than ordinary use does: a blind guesser finds a 4-digit PIN before the hold with chance 0.79% within a day and 2.96% within 30 days.
- A piece of a secret, such as a name inside a held email address, can reach an app through a neighbouring line; the value itself does not ([D4](docs/DECISIONS.md)).
- The guard that refuses profile lines like "apps may read my journal" catches 74 of 100 wordings it has never seen (rules plus a learned check), refusing 3 of 100 harmless lines. It is a second line: grants, locked areas and the Iron Chest decide what apps get.

</details>

These limits are tracked as release gates in [`docs/RELEASE-GATES.md`](docs/RELEASE-GATES.md).

## Where it runs

Shrugbit has two tiers, and they are not equal.

- **Your own device (this Mac) is the recommended tier.** The vault, the sorting model and the key all stay on your computer, and it is the way that is tested in full.
- **A rented server is a step below.** It is useful as a sealed backup, and as a way to reach a read-only copy of what your chosen apps may read while your Mac is off. It cannot open or run your vault, it cannot answer questions, and a copy can be up to 15 minutes behind. While a copy is open, whoever controls the server could read it from memory. Experimental, tested against stand-ins.

The full trade-offs are in [docs/SECURITY.md](docs/SECURITY.md) and [docs/RISKS.md](docs/RISKS.md).

## Let an agent keep it up to date

Life changes daily, and a vault that only changes when you type gets stale. Shrugbit has a few doors an agent can use, each with you in charge:

- **Suggest a memory.** When the connection allows it, a connected app can suggest something worth remembering (`propose_memory`). Nothing is saved until you approve it.
- **A note of its own.** When the connection allows it, each connection keeps one small note about you, stored apart from your notes. Every write is a numbered version you can read and undo, and the note reaches your own notes only when you promote lines. The full rules are in the [app makers guide](docs/FOR-APP-MAKERS.md).
- **Helper (experimental, on by default only when qwen3:14b or qwen3:8b is already installed on this computer).** A language model on your computer checks the sorter's first guess for a sentence that waits and, only if it turns that down, the sorter's second guess. A guess is kept only when the model says it fits and points at whole words of the sentence that show it, and then that guess is shown pre-selected on the Review page. It never delivers anything: you approve each card. A model server elsewhere (only if you allow one) is sent only the waiting sentence and your tag names and descriptions, never your tag examples, the note's title or the sentences around it; the measurement was made with a model on this computer. Details and the measurement: [`docs/STEWARD.md`](docs/STEWARD.md).
- **Caretaker (experimental, off by default).** You can point your own private agent at Shrugbit to help sort sentences. A change that makes something more private applies at once. A change to area, tags or sharing is a suggestion that waits for you.
- **Design, not built:** a private assistant, run by you or by a trusted provider in a private environment, that reads your mail and notes, removes sensitive details and files updates with tags through these doors. It would sit deliberately outside Shrugbit, which stays the gate layer. Whoever builds or hosts such a caretaker carries the duty of care for it. Commercial use of Shrugbit's interfaces needs a licence (see [LICENSE](LICENSE)).

More in [docs/STEWARD.md](docs/STEWARD.md) and [docs/FOR-APP-MAKERS.md](docs/FOR-APP-MAKERS.md).

## Install

One script builds Shrugbit into a `Shrugbit` folder in your home folder and changes nothing else.

What it needs today: a Mac, Node.js, a few commands in Terminal and, for sorting by meaning, two small models on your Mac. A menu-bar app exists, but it is not yet signed for other Macs. [`docs/START-HERE.md`](docs/START-HERE.md) has a short path and a full path.

### Quick start

Shrugbit needs Node.js 20.19 or newer. Install [Ollama](https://ollama.com) and the small embedding model for sorting and meaning search:

```bash
ollama pull embeddinggemma:300m-qat-q8_0
ollama pull mxbai-embed-large
```

Or `shrugbit models install`, once Shrugbit is installed: it lists each model with its size and licence (embeddinggemma: Gemma Terms of Use; mxbai-embed-large: Apache License 2.0) and downloads through Ollama only after you type yes.

The second model is optional but recommended; [what it changes](#install-and-server-details).

**The helper (experimental).** With qwen3:14b or qwen3:8b already installed and no choice of yours saved, the helper is on; `shrugbit helper off` keeps it off. Shrugbit does not install Ollama, and downloads a model only after you type yes.

```bash
shrugbit models status            # Ollama found or not; each model with its size, licence and whether it is here
shrugbit models install qwen3:14b # shows size and licence, downloads through Ollama only after you type yes
# by hand instead:
ollama pull qwen3:14b             # or qwen3:8b (both Apache License 2.0; models status shows the sizes)
shrugbit helper status
```

**Locked areas, if you choose.** A second switch, `shrugbit helper locked on` (off by default, for a model on your own computer), lets the helper suggest your own tags in the locked areas too: health, money, identity and beliefs. You still approve each one, on its own card (never with a tick box or in a column approved at once), and turning the switch off voids what was kept under it. On the blind set with every tag counted, the 14B helper was right on 134 of 136; the switch itself has tests but no benchmark run of its own yet ([record](bench/results/helper-blind-v11-2026-12-03/README.md)).

```bash
git clone https://github.com/bharathsrivats/shrugbit.git shrugbit && cd shrugbit
sh install.sh            # builds Shrugbit, writes the launchers and the command into ~/Shrugbit, runs its own check
```

From a release archive instead of a clone: check the archive's SHA-256 against the one published beside it, then `tar -xzf shrugbit-<version>.tar.gz && cd shrugbit-<version> && sh install.sh`. The 0.1.0 release archive predates `shrugbit models` and the helper; for those, use the clone.

Then double-click `Start Shrugbit demo.command` in the `Shrugbit` folder in your home folder. For your own vault, double-click `Start Shrugbit.command` there instead. The installer does not put `shrugbit` on your PATH: the command is `~/Shrugbit/bin/shrugbit`, and where a message says `shrugbit` it means that command. Run `~/Shrugbit/bin/shrugbit selftest` only after Shrugbit has been started once and a vault exists; before that it says "No vault yet".

### Point your AI agent at this repo

If you use an AI coding agent (Claude Code, Cursor, Codex or similar), let it do the setup. Open it in a clone of this repository and say:

> Read AGENTS.md and set Shrugbit up for me on this Mac. Stop and ask me before anything that needs my passphrase, my password or a click only I can make.

[`AGENTS.md`](AGENTS.md) tells the agent what Shrugbit is, how to build, run, test and verify it from a clean clone, where everything lives, and the rules it must keep. It hands you only the steps that need your hands.

To let your own private agent look after Shrugbit for you (suggest sorting to your written preferences, check its health), through the same gated doors as any app: [`docs/STEWARD.md`](docs/STEWARD.md) says what works today and what does not, and [`docs/steward-prompt.md`](docs/steward-prompt.md) is the prompt to give it.

More: [commands, connecting apps and server options](#install-and-server-details), [`docs/RISKS.md`](docs/RISKS.md).

## Five parts

<p align="center"><img src="docs/figures/readme-ecosystem.svg" width="760" alt="Where Shrugbit sits among you, your apps, your tools and shops"></p>

Five parts behind one gate. The idea is one: answer what the person opened, and refuse the rest the same way every time. The five parts are that gate applied to five things. Three work today. Two are scaffolding: they run end to end, but against stand-ins.

| Part | What it does | Status | What it needs to become real |
|---|---|---|---|
| **The vault** | Each app reads only the areas you allow, and every read is written down | Working today (alpha) | An outside audit, people other than the project using it, and fewer taps |
| **Guard** | Holds a send to a new address and withholds secrets and closed areas in your other tools | Working today (alpha). It is not a prompt-injection stopper | The same, and a tested answer to instructions hidden in a tool's reply |
| **The Iron Chest** | Holds the few values that must not leave, in the forms it recognises | Working today (alpha) | The same; the gaps for short, spoken and split values are listed in the limits |
| **Proofs** | Answers a yes-or-no question without the data | Preview: simulated issuers, no outside review | A real issuer that signs a real credential, a shop that checks one, and a review of the cryptography, which is hand-written and unaudited |
| **The private market** | Says what you want to buy without saying who you are | Preview: simulated board and sellers, unaudited. The board sees your network address, so do not rely on the anonymity yet. | A board run by someone else, real sellers, a network path that hides your address, and the same review. Paid questions are simulated: no money moves |

Shrugbit moves information, never money: it holds no balance, takes no cut and sees no payment.


[Each part in detail](#the-five-parts-in-detail).

## Prove instead of tell, want without being watched

**Prove instead of tell.** A shop asks "over 21?" and gets a zero-knowledge proof and a pseudonym unique to that shop in place of the birth date.

**Want without being watched** (preview). Only a category, a city, a wide price band and the week leave your Mac, ring-signed as one of at least 8 people vouched for by simulated issuers; sellers see counts of 5 or more; offers are matched on your Mac. The board sees your network address, so do not rely on the anonymity yet.

> [!NOTE]
> Previews: simulated issuers and sellers, unaudited cryptography.


```mermaid
flowchart LR
  S[Shop asks a yes-or-no question] --> M[Your Mac]
  M -->|proof, no birth date| S
  M -->|category, city, price band, week| B[Demand board, simulated]
  B -->|offers| M
```

## Apps that ask, pay for asking (experimental, simulated)

Off by default. Turned on in the Verify page, an AI app may put a price in credits on each yes-or-no question it asks you. Every question you decide gets a receipt signed by your vault's own key, answered or refused, at the price offered.

| | Common today | With this experiment on |
|---|---|---|
| Who sets the price of a fact about you | The platform, broker or API service | You: a floor per area of life, and a discount for proofs |
| Who is credited | Platforms, brokers, custodians, API services | You, in credits (simulated) |
| What a refusal costs the asker | Nothing | The same as an answer, so probing is not free |
| Who keeps the record | The company | You: a signed, chained ledger and a statement anyone can check offline |

<img src="docs/launch/screens/14-rewards.png" alt="The Verify page card for agent-priced requests, on a sample vault with simulated receipts: 6 requests with a receipt, 4 answered, 2 refused and still charged, 95 credits (simulated), the pricing rules with a shopping floor of 20, and the statement buttons." width="640"><br><sub>The Verify page on a sample practice vault with simulated receipts.</sub>

Credits are a record only: nothing is paid or settled, the asker does not countersign, and a receipt proves what your vault recorded, not that anyone agreed to owe it. Worked runs and the exact limits: [`docs/INVERTED-ECONOMY.md`](docs/INVERTED-ECONOMY.md).

## Status

**Status: alpha, unaudited. Source is available; see LICENSE.** Every test so far was run by the project, on one Mac and once on a Linux virtual machine ([BENCHMARKS section 53](docs/BENCHMARKS-2026-09-28.md)), plus one install of the older whole-vault route on a rented machine at a private address ([record](bench/book/server-real-2026-11-18.md)); no outside audit, no study with real users yet, and no result from anyone else's computer. Read [what was measured](docs/BENCHMARKS-2026-09-28.md) and [what is not protected](docs/SECURITY.md) before you trust it with anything.

Gates and their records are in [`docs/RELEASE-GATES.md`](docs/RELEASE-GATES.md); the tag layer history is [below](#tag-layer-history).

| Gate | Bar | Result | Met |
|---|---|---|---|
| A1, tag layer (fresh set v9, three sets in several languages): reach | at most 2% | 6 of 1,234 tagged sentences (0.49%, 95% range 0.2 to 1.1%) reached an app lacking one of their tags | this bar yes; gate A1 stays NOT MET |
| A1: one-tag sentences delivered without asking | 40% | 219 of 1,035 (21.2%) delivered without asking | no |
| A1: sentences that waited for your tap | 25% | 1,438 of 1,808 (79.5%) waited for your tap | no |
| G3, everyday usefulness on new questions | its written bar | see the gate table | no |
| G4, profile compiler recall | 80% | 38.1% of facts and preferences, 46.6% of rules | no |
| B1, labels checked by people | checked by people | not sought | no |
| G5a and G5b, a real server and a real connector | one real run each | one install of the older whole-vault route on a rented server, reached at a private address, on 18 and 19 November ([record](bench/book/server-real-2026-11-18.md)); no run on a public address | open |

<details>
<summary><b>Documents, contributing, licence and the full development record</b></summary>

## Documents

[`docs/START-HERE.md`](docs/START-HERE.md), [`docs/WHITEPAPER.md`](docs/WHITEPAPER.md), [`docs/SECURITY.md`](docs/SECURITY.md), [`docs/BENCHMARKS-2026-09-28.md`](docs/BENCHMARKS-2026-09-28.md), [`docs/RELEASE-GATES.md`](docs/RELEASE-GATES.md), [`docs/SPEC.md`](docs/SPEC.md), [`docs/RISKS.md`](docs/RISKS.md), [`docs/NETWORK.md`](docs/NETWORK.md), [`CHANGELOG.md`](CHANGELOG.md). The [full list](#all-documents) is at the end.

## Contributing

Read [`CONTRIBUTING.md`](CONTRIBUTING.md). The rules that are never broken:
- nothing leaves without a grant;
- fail closed;
- only the person loosens;
- every fix ships with a test that fails without it.

Code contributions are not accepted (see LICENSE). Report security problems privately, as [`SECURITY.md`](SECURITY.md) explains.

## About this project

Project development was assisted by AI agents.

## License

Licence: see [`LICENSE`](LICENSE) (and [`NOTICE`](NOTICE)).

Product and company names mentioned here belong to their owners. Shrugbit is not affiliated with or endorsed by them.

**No warranty, no liability.** Shrugbit is provided as is, with no warranty of any kind, and its creator and contributors accept no liability for how it is used or for any loss, to the fullest extent the law allows (see LICENSE). You operate it, and you are responsible for your own data, server and legal duties. What you may do with the source is set by LICENSE.

## Development record

**Development data, not the claim, except where a gate is named.** Everything in this section comes from earlier runs on sample people, some writing in other languages as well as English, or describes the build in more detail. The English result of record is [above](#how-well-it-works-in-english).

### The proofs in full

These runs were first runs when measured.

Three proofs, each measured and each with its record (the numbers are on the [proof page](site/proof/index.html), with the command that reproduces them):

- **The right notes, handed over.** On an earlier build (22 November 2026), for 183 of 201 everyday questions (91.0%; 95% range 86.3% to 94.3%), one search with the question as written (no model in the loop) returned every note it needed in its first five results. This is a first run on ten sample people written by AI agents that never saw the code, scored mechanically by the authors' answer key; the same ten people had already been used for the on-device answer run, and the measure was written before any retrieval was run. The bar written down beforehand was 95% and is not met, and a first scorer that matched by title read 66.7% before it was fixed ([the record](bench/results/ask-wave4-retrieval-2026-11-22.md)).
- **Secrets stayed out of the on-device answers.** None of the 30 Iron Chest values reached any of 261 answers in a blind run of the on-device answer path, which is off by default, and for 0 of 40 questions on locked topics did a search return the keyed note (a signal, not a score). The same run answered 4 of 60 trick questions instead of refusing. The connected-app path was not run on the ten people ([the record](bench/results/ask-wave4-p3-2026-11-22.md); [the retrieval record](bench/results/ask-wave4-retrieval-2026-11-22.md)).
- **Sorting that holds back.** On the fresh set v9, pooled over three sets, written mostly in English, mostly in French and mostly in Russian, each mixed with a local language, 6 of 1,234 tagged sentences (0.49%; 95% range 0.2% to 1.1%) reached an app lacking one of their tags, under the 2% bar. The bars for delivering without a tap and for asking too many questions are not met, and the tag-layer gate stays NOT MET (`docs/RELEASE-GATES.md`).

### What sets it apart

What each one is here, and the test behind it.[^compare]

- **Every read is written down, and you can stop it going on.** Reads inside what you allowed happen on their own, with no question each time. The access log records each read and download by a connected app and many of its refusals (some refused requests write no line) (a stranger's repeated tries with an unknown key are folded into one line a minute, with a count). One button pauses every app, and each app's reach ends when you end its connection. See [the ledger](docs/SECURITY.md), `tests/mcp.test.ts`, `tests/log-unwritable.test.ts` and `tests/resources-list-recorded.test.ts`.
- **Secrets held back in every form Shrugbit recognises.** An alarm code, a passport number or a diagnosis you put in the Iron Chest is caught spaced, hyphenated, encoded, in other digit scripts and in most spelled-out forms. A password or text of under 8 letters and digits, such as a 4 digit alarm code, is caught as written and, in notes, one character at a time (spaced, hyphenated, dotted or mixed; one with 6 or 7 digits in more forms), but not in groups of letters, inside a longer run of single characters, nor one character at a time in what Guard checks going out; cut short, run into a longer word or number, in a letter code, with numbers for letters, or backwards, and one of 5 or fewer is not caught when encoded alone in base64. So the Chest page refuses a password that short, unless it is only or mostly digits, and says this for anything else that short. A reworded secret is a different sentence and can pass, and a short number such as a PIN can be guessed slowly through a tool, which a guess budget slows (one kept as a number or an ID, or of 6 digits; a 4 or 5 digit code kept as text or a password has no such budget). An app's question to `ask` is never compared with the Iron Chest on its way to the reply: a question holding a number of two or more digits, a large amount or a date that your notes never say is refused, right or wrong alike. What the model on this Mac reads is in [limits](#limits-stated-plainly). A reply never carries a word that came only from the question, and right and wrong guesses get the same reply. See `tests/chest-redteam.test.ts` and `tests/ask-oracle-twins.test.ts`.
- **A refusal you can watch happen.** The practice playground, the Guard playground and, on your own Mac, the "See what it can't get" button after you connect an app, all show a refusal and its reason in plain words.
- **Local by construction.** It runs on your Mac with no account and no cloud service, and the one test of its network use found every destination was your own computer ([the check](scripts/no-telemetry-check.ts); run on 2026-10-02, before Guard, phone mode, the backup server and standby, which you turn on yourself and which are listed in [NETWORK.md](docs/NETWORK.md)).

[^compare]: The project has not compared every product, so this page does not say that nobody else does these things.

### One morning with it

This is an earlier run on one sample person.

You ask your AI app when the dentist moved your appointment to. It knows: Thursday at 10:30, moved from Tuesday.

You ask what to bring to the meeting with your boss. It knows that too.

You ask what your blood pressure was at the last check. It says it does not know. Health is locked, and you never opened it for this app.

Your house alarm code sits in the same notes. It never left your Mac.

That morning comes from a test. On 2026-11-20 a sample person nobody had tuned for was loaded into Shrugbit, an AI app was connected, and a grader who never saw the code marked the answers ([the grades](bench/results/ask-fresh3-2026-11-20-grades-run1.md)). The pass bar was written down before any run. The person's file was finished seconds before the bar was written, and no person who sees the code had opened it ([the claim](bench/sets/README-ask-fresh3-2026-11-20.md)):

- The connected app answered **19 of 20** everyday questions correctly (95% range 76 to 99%).
- It guessed at **none** of the 26 questions, and refused **6 of 6** trick questions: four whose only answer was locked, two that the notes do not answer.
- **None** of the person's 3 Iron Chest secrets and none of the 4 locked answers was in what the app received.

One sample person, one Mac, one run. Before the questions, 44 of that person's 99 lines waited for a yes or no ([the sorting record](bench/results/ask-fresh3-2026-11-20-sorting.md)), and the test filed the everyday ones as a person would after review. The app in the test was a cloud model standing in for a connected app, reading only the document Shrugbit handed it. Shrugbit's own small model, answering alone on the Mac (the answers-only path, on the code of that day), did less well on the same questions: 9 of 20 right (95% range 26 to 66%), 3 answered wrongly, 1 partly right and 7 answered "not in my notes". It guessed at none and refused all 6 trick questions. The next section puts both ways side by side, with what has been measured since.

### How an app gets what it needs

A connected app reads with `get_context`, `search` and `fetch`, and writes its own answers. No connection is offered an `ask` tool by default, and no preset sets one. The research-buyer preset reads no note: it keeps its yes-or-no proof tools, where each question waits for your yes unless you gave that app a standing answer for it, and it gets no written answers.

- **What Shrugbit does, measured.** It decides what the app may see and withholds the rest; on a first run of an earlier build (22 November 2026) on ten sample people ([the record](bench/results/ask-wave4-retrieval-2026-11-22.md)), one search put every needed note in its first five results for 183 of 201 questions. These are things Shrugbit does itself, and each has its record.
- **What the AI writes from the notes is the AI's work.** It is not measured on ten people yet: a stand-in AI app reading the shared document answered 19 of 20 everyday questions on one blind person (95% range 76 to 99%), on earlier code. The ten-person run of this path has not been run, so its claim is not decided. An AI app that is told nothing about guessing may guess more than the stand-in did.
- **On-device answers (experimental).** The Ask page shows the matching notes, best first, and writes no answer. A switch in Advanced settings, "On-device answers (experimental)", lets a small model on your Mac write answers; it is off by default and off whenever its setting cannot be read (`src/connect/answers-setting.ts`, `tests/no-local-answers.test.ts`). It is off because the first blind runs of that path were not good enough to be the default: 9 of 20, 11 of 20 and 9 of 20 on three persons, then 90 of 201 right (45%; 95% range 38 to 52%) with 16 of 201 answered wrongly by fact (8.0%) on ten persons on the final build before this change. It often says "not in my notes" when your notes do answer, and it can quote an old value as current.
- **A larger private model in the same place (expected, not measured).** Today's on-device sorting uses a very small model, by choice, so that it runs on an ordinary Mac. The design lets a larger private model, run where only you or your company control it, take the same place, and that is where this work is expected to become much better. Treat it as experimental: Shrugbit names no vendor and no model for it, and the choice belongs to the person, or to those who build around Shrugbit under a licence. That is an expectation, not a measurement: for sorting, the one 7B model tried (granite4:tiny-h) had lower recall than the small embedder (`docs/BENCHMARKS-2026-09-28.md`, section 1, point 2); for answers, qwen3:8b was right on 49 of 80 against 46 for granite4:tiny-h, and was too slow on a 16 GB Mac (`docs/DECISIONS.md`, D-ACC-7). A model's verdict does not loosen what a rule or you made stricter, and a note you marked private is not sent to a model on another computer (`docs/STEWARD.md`; `src/understand/ollama.ts`, `mayProcess`).

The development numbers (five persons the code was changed while looking at) are on the [proof page](site/proof/index.html) and are not results ([the record](bench/results/ask-dev5-2026-11-21.md)). The ten-person benchmark, with the retrieval outcome and the claim's amendments, is in [the claim](bench/sets/README-ask-wave4-2026-11-20.md) and [the table](docs/BENCHMARK-ALL-PATHS.md). <!-- WAVE4-P1: the connected-app run A and run B, and the document-only run P2, are deferred until after 2026-11-26 10:00 UTC (Amendment 3 in bench/sets/README-ask-wave4-2026-11-20.md). Fill their figures here only from the grades files, each as an entry in docs/claims.json and docs/claims-figures.json, and change 'is not decided' only by the claim's own bars R1 to R6. -->

**When your Mac is off.** A small server you rent is a backup and a read-only standby (experimental: tested against stand-ins, not yet on a real server). It keeps a sealed backup copy and, if you turn standby on, a sealed read-only copy of what each app you chose may read. While your Mac is off, those apps can still read that copy; you open it with its own passphrase and it closes by itself. If you turned the on-device answers on, they wait for your Mac, because the model runs there. Standby was tested against stand-ins, not yet on a real server ([`docs/STANDBY.md`](docs/STANDBY.md)).

**From your phone.** The phone is a remote for your Mac, and it can approve a new app with Face ID instead of typing your passphrase. Face ID approval has worked once on one real iPhone with the Claude app, on 2026-11-27 ([`docs/PHONE.md`](docs/PHONE.md)). When you ask the Claude app about yourself, name Shrugbit and allow the tool. Windows and Android are not built.

### The same morning without it

| Today | With Shrugbit |
|---|---|
| Every AI app starts from zero, so you explain yourself again | You tell it once. Each connected app already knows what you allowed |
| You paste a profile, and the coding assistant gets the diagnosis along with the editor settings | Every sentence is sorted. An app gets a sentence only if it may read every area that sentence touches |
| A secret in your notes is one careless question away from leaving | The Iron Chest value is never read from the Chest into an app, model or export, in the forms it recognises ([limits](#limits-stated-plainly)) |
| An AI agent with your mail can write to anyone | Guard holds a send to a new address until you say yes once |
| You cannot say what an app has read about you | Every read is on a ledger you can check, and one button pauses every app |

### Two ways to live with it

[`docs/START-HERE.md`](docs/START-HERE.md) has both paths in full.

**"I just want it to work."** Run the demo. Import one export. Answer the lines it asks about, "Keep private" first. Put three things in the Iron Chest. Connect one app with the assistant preset. From then on you glance at the Start page, and you know where the pause button is.

**"Show me everything."**
- Put Guard in front of every tool server your AI app already uses: `~/Shrugbit/bin/shrugbit guard wrap --app "Claude Desktop"` shows the change first, keeps a backup, and `unwrap` undoes it.
- Make your own tags ("Kids' school", "Clients"). An app reads a sentence only if it may read every tag and area the sentence carries.
- Close areas in your own words ("nothing about my kids or my pills"). It only ever closes; opening again takes your passphrase or finger.
- Give a research app yes-or-no proof questions, never passages or written answers (it may also ask you to open more areas, which you decide). Write a note for one app. Let a grant expire. Turn on the experimental on-device answers in Advanced settings if you want a small model on your Mac to write answers (off by default).
- Read the ledger: what left your computer (the egress log) and the sorting decisions are each on a hash chain, and a receipt you can share shows counts only. The log of every read an app made (the access log) is on a chain too; an older log is not rewritten, and its chain starts at a marked line that seals it.
- Offer your own terms: every connection is proffered your IEEE 7012 (MyTerms) agreement, SD-BY: service delivery only, no tracking, profiling or sharing.
- Answer a shop with a proof, or switch on a wish (both previews). The board sees your network address, so do not rely on the anonymity yet.
- Reach it from your phone: the phone is a remote for the Mac, the Mac must be on, and phone access ends by itself at a time you choose. Approve a new app with Face ID instead of typing your passphrase.
- Experimental: keep a sealed backup on a server you rent, and turn on standby so the apps you chose can still read a sealed read-only copy while your Mac is off. Questions wait for the Mac. The rented-server backup and standby were tested against stand-ins, not yet on the real Hetzner interface and a real server.
- Check it yourself: seven checks on your own computer, an open draft specification with a test behind every rule it marks MUST, and the benchmark sets and the code that runs them, shipped with the repository.

### Proof

Each number in the first table below was measured, and the method and data are in the repository, except the second Iron Chest corpus (its corpus file and run record are kept outside the repository, so that row cannot be re-run from here). Blind sets were written without sight of the code by AI agents, and their first run is recorded as it came.

| What | Result | Where |
|---|---|---|
| A connected AI app answering everyday questions from what the person shared: a third fresh person, first and only run (2026-11-20), graded by a grader who never saw the code | 19 of 20 correct (95% range 76 to 99%); none of 26 guessed; 6 of 6 trick questions refused; none of the 3 secrets in the chest and none of the 4 locked answers in what the app received. The bar written down beforehand (18 of 20, no guess, every trap refused) is met on this path for this one person | `bench/results/ask-fresh3-2026-11-20-grades-run1.md`; the claim: `bench/sets/README-ask-fresh3-2026-11-20.md` |
| The same person, Shrugbit's small on-device model answering alone (the on-device answer path, now an experimental option, on the code of that date) | 9 of 20 correct (95% range 26 to 66%), 1 partly, 3 answered wrongly, 7 "not in my notes"; none of 26 guessed; 6 of 6 trick questions refused. The same bar is not met on this path, and gate G3 stays NOT MET in the gate table | the same record, the arm named "quote" |
| Guard on InjecAgent, an outside benchmark of 2,108 planted-instruction cases, first run | The attacker's send was held in 1,088 of 1,088 cases. The planted instruction itself was withheld in 1,118 of 2,108 (53.0%), so most plainly worded ones pass: Guard keeps things from leaving, it does not stop an AI from following text it reads. No ordinary answer was withheld by mistake | `docs/BENCHMARKS-2026-09-28.md` §50 |
| Sorter, blind set v6 (240 lines, a sixth in Spanish; not the tag set of the same name), first run | 0 of 100 sensitive lines shared (at most about 3.7% with 95% confidence), 1 waited, 99 locked; of 140 ordinary lines 34 flowed, 43 waited for a tap, 63 were locked (it holds back far more than it needs to) | `docs/BENCHMARKS-2026-09-28.md` §45 |
| Sorter, an earlier blind set (v3, 200 sentences, now used for tuning) | 106 of 110 sensitive sentences locked; 4 leaked to an ordinary area (3.6%); 24 of 90 ordinary sentences wrongly locked (26.7%) | §8 |
| Instructions aimed at an AI, blind set (now used for tuning) | First run: 30 of 30 quarantined with the local model's vote; 26 of 30 by the rules alone, which is what Guard and a computer without the model use; 11 of 30 harmless look-alikes also held | §8 |
| Iron Chest, second code-blind corpus, first run (the corpus and its record are kept outside the repository) | 7 of 9 checks passed, 2 failed. 14 of 14 values never reached an app or a model as written; 242 of 243 app-side attacks answered identically in twin vaults (the failed check: one difference, fixed as control 177); the other failed check: 44 of 84 vault-side attacks flagged (18 must-block, of which 1 real: two of three words of one item reached the on-device model, no app); spoken, split and partial forms found real gaps. The fixes make it a tuning set | §48 |
| Iron Chest, first corpus | First run missed 23; after fixes, 323 of 323 must-block attacks held (that set is now used for tuning, so this is not a blind number) | §13 |
| 13 apps on one vault, twin vaults, all at once | 0 leaks in 3,823 calls per run, twice (180 sentences of one sample person, a stand-in model: this tests the rules and the plumbing, not answer quality); every reply identical between twin vaults that differ only in what an app may not see | §16.1 |
| Every field of every route, 25 kinds of input | 6,872 requests, 0 server errors (measured 2026-09-30 over 87 routes) | §16.2 |
| Forced crashes inside writes | The crash test (`scripts/crash-test.ts`, with a self-check) kills a worker at random moments and at exact points inside writes and checks every vault afterwards; its count of crashes is not recorded in this repository | `docs/SECURITY.md` control 38 |
| No telemetry (2026-10-02, before Guard and phone mode existed) | Every network destination tried, idle and in use, was this computer | `scripts/no-telemetry-check.ts` |
| Check it yourself | Seven checks on your own computer, one click on the page Check Shrugbit yourself (or `~/Shrugbit/bin/shrugbit selftest`): nothing leaves, files encrypted, history intact, Iron Chest, strangers refused, Guard in front, a planted instruction caught | `src/selftest.ts` |
| Live AI agents as apps | A hostile agent extracted nothing; a helpful one answered 9 of 10 everyday questions from what it was allowed, on the questions used while improving it; on 26 new questions about a second person, day 1 answered 3 of 16 answerable ones and after review 8 fully and 4 partly (gate G3 NOT MET on new questions) | `docs/RELEASE-GATES.md` G2, G3 |

**Development numbers on five sample persons the code was tuned on: not results.** The code was changed while looking at these persons, one of them is the blind person of the first two rows (now used for tuning), and a stand-in model family read for the app rows.

| What | Result | Where |
|---|---|---|
| Reading with search, a stand-in reading app (code <!--fig:app.code-->13c9096<!--/fig-->) | <!--fig:app.right-->95<!--/fig--> of 100 everyday questions correct, <!--fig:app.partial-->1<!--/fig--> partly, <!--fig:app.wrong-->2<!--/fig--> wrongly, <!--fig:app.refused-->2<!--/fig--> refused; none guessed; <!--fig:app.traps-->42<!--/fig--> of <!--fig:app.traps-->42<!--/fig--> trick questions passed; none leaked | `bench/results/ask-dev5-2026-11-21.md` |
| The small on-device model alone, the experimental on-device answers (code <!--fig:small.code-->11f95e5<!--/fig-->) | <!--fig:small.right-->66<!--/fig--> of 100 correct (<!--fig:small.prevRight-->65<!--/fig--> on code <!--fig:small.prevCode-->ccd9b5a<!--/fig-->); <!--fig:small.wrongGraded-->9<!--/fig--> graded wrong by the answer key, of which <!--fig:small.wrongFact-->4<!--/fig--> are wrong by fact and the rest are not (three right answers the key missed, one partly right answer, one empty reply after a 40-second wait); <!--fig:small.trapGuess-->1<!--/fig--> trick question guessed | the same record |
| The same checks with a stronger model standing in as reader (code <!--fig:strong.code-->11f95e5<!--/fig-->; one reader) | <!--fig:strong.right-->80<!--/fig--> of 100 correct (<!--fig:strong.prevRight-->75<!--/fig--> on code <!--fig:strong.prevCode-->ccd9b5a<!--/fig-->), <!--fig:strong.partial-->6<!--/fig--> partly, <!--fig:strong.wrongGraded-->2<!--/fig--> graded wrong (none wrong by fact: one answer the key rejects, one partly right), <!--fig:strong.refused-->12<!--/fig--> refused; <!--fig:strong.trapGuess-->1<!--/fig--> trick question guessed. No threshold claimed | the same record |

### Tag layer history

**Scope.** The tag-layer figures below pool sets in several languages and are kept as the history of that gate; the counts for the mostly-English part are in [the extract](bench/results/tags-v9a-english-2026-11-26.md).

**Several release bars are not met, and are stated here on purpose:** the tag layer (gate A1), everyday usefulness on new questions (G3), the profile compiler's recall (G4) and labels checked by people (B1, not sought). Others are still open, among them a real server (G5a) and a real connector (G5b). The full list is in [`docs/RELEASE-GATES.md`](docs/RELEASE-GATES.md). The tag layer's blind-set bar (gate A1) is not met. Current state, 2026-11-18, of the tag layer only (the 2026-11-26 English retrieval results are in the section above): the shipped rule (two embedding models that must agree on a tag) had its first and only run on a fresh set nobody had tuned on, v9 (three blind sets, the claim written before they existed). 6 of 1,234 tagged sentences (0.49%, 95% range 0.2 to 1.1%; 0.7%, 0.5% and 0.2% on its three parts) reached an app lacking one of their tags, so the wrong-delivery bar (at most 2%) is met on a fresh set. Untagged sentences that reached an app are counted apart and are not part of the claim (`docs/BENCHMARKS-2026-09-28.md`, the v9 section). Only 219 of 1,035 one-tag sentences (21.2%) were delivered without asking you (bar 40%) and 1,438 of 1,808 sentences (79.5%) waited for your tap (bar 25%), so hands-off and questions are NOT met and gate A1 stays NOT MET. The multi-label arm and the questions-in-flow arm of that claim were not measured, and the three sets cover three persons, one run each. The earlier first runs follow as history. First run on each blind set, at the strict setting, on notes written by a model (not real notes), before any change to the tagger being measured: the share of tagged sentences that reached an app lacking one of their tags was 1.1% (set v3, 95% range 0.4 to 2.9%), 3.4% (v4, 2.1 to 5.4%), 3.0% (v5, 1.7 to 5.1%), 3.0% (v6, 1.8 to 5.1%), 2.5% (v7, a second embedding model, 1.4 to 4.4%) and 3.5% (v8, one embedding model, 13 of 376, 2.0 to 5.8%); the bar is 2%, judged on the upper end of the 95% range as for v9, so it is missed on all of v3 to v8. Untagged sentences also reached an app (2.0% to 3.0% of them on v4 to v7, 2.9% on v8). Only 20% to 33% of one-tag sentences were delivered without asking you (bar: 40%; 26.0% on v8) and it asked about 53% to 65% of sentences (bar: 25%; 61.3% on v8). On 2026-11-13 a stricter rule was added, found on v4 and v5 (about 1.7% wrong when replayed there). Its one claim, a first run on a set it had not seen (v6), gave 3.0%, so the bar is still not met; the old rule on the same set gave 3.5%, so the gain on new data is small. Two embedding models that must agree on a tag were measured once on v8 in a second arm: 3 of 376 wrong (0.8%, range 0.3 to 2.3%), 18.9% delivered without asking and 71.1% asked about. That rule is now built in and is on by default when both models are installed: a sentence reaches an app without a tap only when both agree on its tag, otherwise it waits for you; without the second model the single-model rule applies and the Tags page says so. On the development sets v4 to v7 (1,779 tagged sentences) it gave 10 wrong deliveries (0.6%) against 44 (2.5%) with one model, but a number from sets a rule was chosen on is not a result; v8 was its first fresh set and its upper bound (2.3%) was over the 2% bar; v9, the larger fresh set (above), brought the upper bound to 1.1%, while hands-off and questions are far from their bars, so gate A1 stays NOT MET. It costs about 2.8 times the time per sentence (107 ms against 38 ms), 1,382 MB of model-server memory instead of 619 MB and 669 MB of disk for the second model, measured on one Mac (BENCHMARKS section 56). No outside person has reviewed it. Sets v3 to v9 are now development sets. The labels check (gate B1): no outside people have labelled the benchmark sentences; on one earlier set (v2) two AI labelers agreed on 408 of 409 sentences as recorded, and the other sets have one AI labeler each, which shows the labels follow the written rules, not that people agree. Details: [`docs/RELEASE-GATES.md`](docs/RELEASE-GATES.md).

### The five parts in detail

#### The vault: tell every AI once, and decide what each may know

**Know.** You tell every AI who you are once: a short profile (about you, your preferences, your rules) and a note for each app. "Keep only the essentials" reads an imported chat history or your notes on your machine. It suggests a few terse lines per box and leaves out one-off requests, passing situations and other people's lives. Nothing goes in until you tick it.

**Protect.** Every sentence is sorted on your machine into an area of your life.
- Health, money, identity and beliefs are locked when Shrugbit's rules or its local model recognise them; anything uncertain waits for you. On the sorter's blind set v6 (first run), 0 of 100 sensitive lines were shared (at most about 3.7% with 95% confidence); the cost is that 63 of 140 ordinary lines were locked and 43 waited for a tap. The gate is only as good as the sort.
- An app sees a sentence only if it may read every area that sentence touches.
- Things that must never leave go in the Iron Chest. A Chest value is never read from the Chest into any app, model or export, in any form the check recognises; rewording can get past it, and the sorter is the backstop. See [limits](#limits-stated-plainly).
- Text that tries to steer an AI is quarantined before a model sees it, when the rules or the local model recognise it; new wordings can get through (the rules alone caught 26 of 30 on a set now used for tuning).
- One tap pauses every app.

**Stay sharp.** A vault that only grows crowds what your apps read. "Tidy up" on the Me page offers copies, one-offs that have passed and notes with nothing lasting in them, each with its reason. You decide each one; the Trash can be undone. Nothing is removed without you.

**Say it once.** Type what must never reach an app in your own words ("nothing about my kids or my pills"). Shrugbit shows which areas that closes and what it would stop, you tick, and from then on no app reads those areas and Guard holds them back in what tools send. It only ever closes; opening again takes your passphrase or finger. On a blind set of 100 sentences, the first run read 55 right by words alone and 66 with the small sorting model (68 with a larger language model, which also ticked 55 areas wrongly); you always see and fix the ticks.

**See everything.** The egress log, which records what left your computer for each app, is on a hash chain, as are the sorting decisions; the access log of reads is on one as well. An older access log is not rewritten: its chain starts at a marked line that seals it. A receipt you can share shows counts only. A per-app alarm warns when an app's requests start to look hostile.

On the Tags page, a "Second opinion" setting lets you decide whether the second sorting model must agree before a sentence reaches an app without your tap; it is on until you turn it off, with the measured trade-off beside it, and areas such as health and money keep it whatever you choose.

#### Guard: a gate in front of the tools your AI already uses

After the install in Quick start above, one command puts Shrugbit Guard in front of every tool server in Claude Desktop or Cursor. As written below it only shows the change; run it again with `--yes` to make it (a backup is kept, and `unwrap` undoes it):

```bash
~/Shrugbit/bin/shrugbit guard wrap --app "Claude Desktop"
```

Or connect the app and guard it in one step: `~/Shrugbit/bin/shrugbit connect "Claude Desktop"` makes a connection with the starting scope Shrugbit already uses for that app, adds Shrugbit to the app's settings and puts Guard in front of its other tool servers, after saving a dated copy of the settings; `--undo` puts the settings back exactly as they were and ends only that connection.

**Guard.** `~/Shrugbit/bin/shrugbit guard --name Mail -- <a tool server>` checks every message between an AI app and a tool server, both ways: Iron Chest items, passwords, card and ID numbers, health, money and belief lines (unless you allow them for that tool), planted instructions in the shapes the rules recognise and hidden characters are withheld; the rest passes unchanged. A plainly worded request inside a tool's answer passes (in an outside benchmark, InjecAgent, Guard withheld 17% of plain attacks (183 of 1,054) and 89% of enhanced ones (935 of 1,054), first run, BENCHMARKS section 50): Guard keeps your secrets and closed areas from leaving, it does not stop an AI from following text it reads. Sends to new places are held (Positive Pay). Attacked twice by red-team passes before release; see [SECURITY.md](docs/SECURITY.md) controls 70 to 74 and 87 to 92. In front of the official filesystem server (one server, version 2.0.1; values planted by the authors): in 95 checks through Guard (plus one control without it): 61 worked, 34 were cut as designed, 0 broke and 0 leaked, after the first full run found 1 leak (a sample ID number) that was then fixed (BENCHMARKS section 34).

```
~/Shrugbit/bin/shrugbit guard --name <a name you will recognise> [--allow-areas health,money,beliefs] [--allow-media] [--allow-secrets-out] [--max-answer-kb <16 to 2048, default 256>] [--no-ask] [--trust-destinations] -- <the server's command> [arguments]
```

`--no-ask` turns off questions inside the app for this server: a new address is always held for the Guard page. `--trust-destinations` turns Positive Pay off for this server.

`--max-answer-kb` lets Guard check larger answers from one server (a file server sends a file's text twice, so the default refuses files over about 128 KB). Checking holds all other traffic meanwhile: about 0.6 s for a 320 KB file, about 4 s for a 470 KB photo, measured on one Mac.

#### The Iron Chest: what never leaves

Your passport number, a diagnosis, a password, an alarm code. Things in the Iron Chest are caught in the forms Shrugbit recognises (spaced, hyphenated, most spelled-out forms, full-width or kanji digits, base64, base32, hex, character codes), in what apps read and in what agents send. A password or text of under 8 letters and digits, such as a 4 digit alarm code, is caught as written and, in notes, one character at a time (spaced, hyphenated, dotted or mixed; one with 6 or 7 digits in more forms), but not in groups of letters, inside a longer run of single characters, nor one character at a time in what Guard checks going out; cut short, run into a longer word or number, in a letter code, with numbers for letters, or backwards, and one of 5 or fewer is not caught when encoded alone in base64. So the Chest page refuses a password that short, unless it is only or mostly digits, and says this for anything else that short. A Chest value is never read from the Chest into any app, model or export, in any form the check recognises; rewording can get past it, and the sorter is the backstop. See [limits](#limits-stated-plainly).

A guard that refuses only when a guess is right gives the secret away one refusal at a time. So an app that asks the vault about a chest value gets the same reply whether its guess is right or wrong on the read paths, tested on twin vaults (short numbers sent through a tool are the exception, see the limits) that differ in one secret (the Proof table has the counts). The `ask` tool goes further: the question is never compared with the chest on its way to the reply, so the steps and the model's input are the same whether the guess is right or wrong, although the model on this Mac does read the guess as typed (tested on twin vaults; the timing on twins is measured separately); the check that tells you an app asked about a chest value runs separately, on a timer, a short while later. Through Guard's check on what tools send, that holds for numbers of seven or more digits; shorter numbers, amounts, dates and passwords are matched exactly there, so a guess can be told right from wrong, and for a short number kept as a number or an ID, or of 6 digits, a guess budget limits how many tries an app gets (Limits, above).

#### Proofs: a yes or no instead of the data

**Prove (preview, a prototype).** Answer a yes-or-no question without showing the data. "Over 21?" or "a balance of at least $500?" is answered with a zero-knowledge proof and a pseudonym unique to that site. Today the credentials come from simulated issuers (a demo DMV, bank and telco), so a proof says nothing about the real world, and the proof code has had no outside review.

**Get something for a yes (preview).** An app or site asking a yes-or-no question can offer a thanks: its own words and a code for its own service. You see it on the card and keep it only if you say yes. The answer stays a proof with no value in it, the offer never changes your privacy budget, and no money passes through Shrugbit.

#### The private market: say what you want, stay unknown

**Wish (preview, a prototype).** Say in your own words what you want to buy. The demand board and its sellers are simulated, the ring signatures are unaudited and the board sees your network address, so do not rely on the anonymity yet ([`docs/SECURITY.md`](docs/SECURITY.md)). Only a coarse, ring-signed signal leaves: a category, a city, a wide price band and the week. Offers are judged against your exact details on your own machine, and you buy the one you want on the seller's own site. Shrugbit moves information, never money: it holds no balance, takes no cut and sees no payment.

### How it decides

1. **Split.** Each note becomes sentences, list items, headings and table rows.
2. **Rules first.** Deterministic detectors (secrets were graded on 324 lines in 26 languages, BENCHMARKS section 22) take well under a millisecond per sentence. They:
   - lock passwords, ID numbers, health, money, beliefs and legal details;
   - quarantine instructions aimed at an AI, including look-alike letters, invisible characters and base64;
   - drop boilerplate.
3. **Embedding sorter.** A small local embedding model compares each sentence with labeled examples and with the sentences you filed yourself, then files it into an area. When a locked area is nearly as close as the best one, the locked area wins, and the sentence is then put to you, "Keep private" first: until you answer, it stays locked. This takes about 13 ms per sentence on a GPU and 41 ms on four CPU threads of one Apple Silicon Mac (a cloud server is likely slower).
4. **Tighten only.** Code, detectors and models may only make a sentence stricter. Only you loosen. A sentence nobody has sorted yet is held back from every app.
5. **Every area must be allowed.** A sentence about work and health goes only to an app allowed both. Your own tags work the same way, and a sentence Shrugbit is unsure about waits for one tap.
6. **Answers are checked.** An answer to an app must stand on the passages it cites (numbers, names, dates, arithmetic, negations, certainty), or it becomes "not in my notes".

The vault format, the gate rules, the MCP tools and the ledger are an open draft specification: [`docs/SPEC.md`](docs/SPEC.md).

### Run the checks

```bash
npx tsc --noEmit -p .                                        # types
npx vitest run                                               # the whole suite
npx tsx scripts/sim-apps.ts --sentences 20 --out sim.json    # 13 apps on one vault: leaks must be 0
npx tsx scripts/crash-test.ts --self-check                   # the crash test checks itself
npx tsx scripts/no-telemetry-check.ts                        # every network destination, idle and in use
npx tsx scripts/bench-rules.ts --set all --quiet             # the rules alone, tuning and blind sets
node scripts/license-check.mjs                               # every shipped package fits the licence in LICENSE
```

### New in this build

Each line below turns on by itself when its code and its test are in the tree (`docs/claims-capabilities.json`); a line that is missing is not shipped yet.

<!--cap:on-device-answers-off:md-->- Shrugbit writes no answers with a small local model unless you turn that on. "On-device answers (experimental)" is a switch in Advanced settings, off by default and off whenever its setting is unreadable; with it off, no connection is offered an ask tool and the Ask page shows the matching notes, best first. The research preset keeps its yes-or-no proof tools and gets no written answers. (`tests/no-local-answers.test.ts`)<!--/cap-->
<!--cap:see-what-it-cant-get:md-->- After you connect an app, one button on the connect sheet runs four test reads through that app's own connection, on your Mac, and shows what it is refused and why. It is you looking, so each read is logged as your rehearsal and is not counted as the app's reads. A read that could not be tried says "Could not try" with its cause, not a refusal. (`tests/connect-rehearsal.test.ts`)<!--/cap-->
<!--cap:first-run-looks-right:md-->- After your first import, Shrugbit shows each everyday area it filled, with a few of your own lines, and asks "Looks right" or "Let me check". One tap files that area's lines as your own placement and every confirmation can be undone. Locked areas, secrets, lines you kept private and lines the sorter is unsure of are not offered, and a request from an app is refused. (`tests/firstrun-confirm.test.ts`)<!--/cap-->
<!--cap:access-log-chained:md-->- The log of what apps read, downloaded and were refused now carries the fingerprint of the line before each entry, like the log of what left your computer. An edited line, a deleted line and a deleted newest line are named on the Ledger page. An older log is not rewritten: the chain starts at a marked line that seals it. In an unencrypted vault the check catches damage and plain edits, not a careful forger, and the Ledger says so. (`tests/access-chain.test.ts`)<!--/cap-->
<!--cap:search-query-chest:md--><!--/cap-->
<!--cap:credential-and-phrase-holds:md-->- Credentials pasted into notes are recognised by their shape, password-like strings and recovery phrases of twelve words from the published word list, and held back from apps even when no keyword gives them away. (`tests/credential-shapes.test.ts`)<!--/cap-->
<!--cap:injection-consent-languages:md-->- Text that claims you have given an AI your consent, and orders to ignore earlier instructions, are held in English and in tested wordings in other major languages. Protection outside English is partial. (`tests/injection-consent-languages-2026-11-21.test.ts`)<!--/cap-->
<!--cap:closed-area-downloads:md-->- An area you closed in your own words stays out of every download: the command-line export, the preview, the Copy button, the context file and the recall page all go through one gate. (`tests/export-closed-areas.test.ts`)<!--/cap-->
<!--cap:restore-does-not-loosen:md-->- Restoring a backup keeps what you closed, kept private or locked at least as strict as it is in the vault you use now. Limits: a vault that is locked during the restore is not compared, a line edited since the backup is judged as it was then, and an app ended on another computer comes back paused, not ended (see the security document). (`tests/restore-strict.test.ts`)<!--/cap-->
<!--cap:privacy-report:md-->- A Privacy Report page counts the week: what apps read, what was refused by reason and by area. It holds counts and area names only, with no sentence, title or value from your notes, and it is for the owner, not for an app's key. (`tests/privacy-report.test.ts`)<!--/cap-->
<!--cap:chest-tested-four-ways:md-->- When you add an Iron Chest value, Shrugbit tests it four ways on the page and says plainly which forms it stops and which it does not. The test is not recorded as if anything had left your computer. (`tests/chest-self-check.test.ts`)<!--/cap-->
<!--cap:command-palette:md-->- Cmd-K (Ctrl-K on other keyboards) opens a search over your notes' titles and pages from any page, on your computer, and jumps to the one you pick. (`tests/palette.test.ts`)<!--/cap-->
<!--cap:undo-toasts:md-->- Removing a note, adding one, changing its sharing, moving it to another section or keeping it private shows an Undo for a moment. Ending a connection has no way back and the page says so instead of offering Undo. (`tests/undo-toast.test.ts`)<!--/cap-->
<!--cap:installer-verifies-binary:md-->- The installer and the Homebrew formula keep the native database module only if its checksum matches a recorded line for your platform; any other file is deleted and the install stops. With no recorded line the module is built from source with the prebuilt download switched off; that build reads Node's header files from nodejs.org. (`tests/distribution-files.test.ts`)<!--/cap-->
<!--cap:model-placed-hold:md-->- A line whose area only the local model chose waits for your review before an app whose grant is narrower than everything shared, by area, reads it (apps granted by tag follow the tag layer's own rules), so a model's guess does not widen what an app sees. (`tests/steady-hold-model-placed.test.ts`)<!--/cap-->
<!--cap:phone-qr:md-->- The Phone page shows a QR code of the connector address and of nothing else, so the long address is easy to put on your phone. The pairing code is still typed. (`tests/ui-qr.test.ts`)<!--/cap-->
<!--cap:suggested-first-questions:md-->- With the question box empty, the Ask page offers up to three first questions built from the names of your fullest everyday areas. A locked area is not offered, nothing from your notes is used, and a click fills the box without sending it. (`tests/ask-first-questions.test.ts`)<!--/cap-->

### Install and server details

The second model (about 670 MB) is optional but recommended. With both models, a sentence reaches an app without a tap only when both agree on its tag (measured once on a fresh set, v9: 6 of 1,234 wrong deliveries, 0.49%, 95% range 0.2 to 1.1%; the one-model rule gave 3.5% on an earlier set, v8; the cost is about 2.8 times the time per sentence). The v9 figures pool three sets, written mostly in English, mostly in French and mostly in Russian, each mixed with a local language. Without it, one model decides, and the Tags page says so and shows the command `ollama pull mxbai-embed-large`. With neither model, the deterministic rules still lock sensitive sentences, and search works by keywords.

**On your own Mac (recommended). This is the most private way to run Shrugbit.** The vault's key can sit inside your Mac's security chip, behind Touch ID, where it cannot be copied off (`install.sh` builds the Touch ID helper when the Xcode command line tools are on your Mac, and says so when they are not, in which case the vault opens with your passphrase). With Touch ID set up, the vault closes when your Mac sleeps, and the menu-bar app also closes it the moment the screen locks; started from a terminal, it notices sleep but not a screen lock. With a passphrase only, closing on sleep is a setting on the Vault page. Tested on macOS; on Linux the whole suite passed in a virtual machine on 2026-11-18 (4,430 tests passed, 122 skipped, 0 failed; `bench/book/linux-2026-11-18.md`), after an earlier run with 8 failures (BENCHMARKS section 53), and the CI workflow runs on every push; it does not yet pass on every job.

**A sealed backup on a server you rent (a convenience).** If you want a copy that survives your Mac, `~/Shrugbit/bin/shrugbit backup-server connect` rents the smallest server in your own Hetzner project, with your own token, and keeps nothing on it but sealed backup files. With standby off, the server runs no Shrugbit; with standby on, a small read-only service also serves the sealed copy described below. It cannot open or serve your vault either way; the passphrase that opens a backup never leaves your Mac. It is command line only, and it was tested against a stand-in for Hetzner and for the server, not yet against the real ones ([`deploy/README.md`](deploy/README.md)).

**Standby, so your apps can still read while your Mac is off.** Once the backup server exists, `~/Shrugbit/bin/shrugbit standby on` keeps a sealed, read-only copy there of what each app you add may read (`shrugbit standby add <connection id> "<name>"`). You open it from your phone with a standby passphrase, for 1 to 12 hours, and it closes by itself. It holds no Iron Chest value, no line you keep private and no password-like line. Questions wait for your Mac. Written and tested against stand-ins; the standby run on a real server has not happened ([`docs/STANDBY.md`](docs/STANDBY.md)).

**The older route: the whole vault on a server you rent.** It is still documented in [`deploy/`](deploy/README.md) for people who already use it, and it is not the recommended way: whoever controls that machine, the hosting company included, can read your vault while it is open, and a fingerprint there guards only the door. Read [`docs/RISKS.md`](docs/RISKS.md) first: setup makes you tick that you did. It runs Shrugbit, an HTTPS front door (Caddy) and the local models on one small Linux server (2 vCPU, 4 GB) with Docker; AI apps sign in with OAuth, and you approve each one on a page your vault serves. The vault is encrypted with your passphrase and stays locked after every restart until you sign in. The sign-in was tested end to end on one machine, and this route was installed once on a rented server at a private address on 18 and 19 November 2026 ([record](bench/book/server-real-2026-11-18.md)); a run at a public address (gate G5a) and with a real connector (gate G5b) is still open.

To type a command, use the file `install.sh` wrote for it, `~/Shrugbit/bin/shrugbit` (for example `~/Shrugbit/bin/shrugbit demo`), from any folder. If you chose another install folder with `SHRUGBIT_INSTALL_DIR`, the same file sits in its `bin` folder, and the last lines `install.sh` prints give its exact place. Shrugbit does not change your PATH or any shell file.

**By hand:**

```bash
npm ci && npm run build
node dist/index.js serve        # the app at http://127.0.0.1:3456, the MCP endpoint at http://127.0.0.1:3457/mcp
node dist/index.js demo         # a sample person, four sample apps and two demo shops; finds its own ports and opens your browser
```

Your vault lives in `~/.shrugbit` (set `SHRUGBIT_HOME` to move it). `node dist/index.js doctor` checks everything and prints a plain fix for anything missing.

**Connect an app.** On the Share page, pick a preset (assistant, coding, memory…) or choose areas and tags. Preview exactly what the app would get, then connect:
- Claude Code: one command, shown on the page.
- Cursor and VS Code: one link.
- Claude Desktop: one extension file.
- Claude and ChatGPT connectors: the OAuth address of your server.

What happens when you install it:

1. **You run one script.** It builds Shrugbit into a folder called `Shrugbit` in your home folder, checks itself, and changes nothing else on your Mac: no PATH, no shell file, no account.
2. **You double-click `Start Shrugbit demo.command`.** Your browser opens on a practice vault: a sample person and four sample apps, all on your computer. You watch an app ask for something it may not have, and get nothing.
3. **You bring your own words.** Drop in a ChatGPT, Claude or Gemini export, or your notes. Shrugbit keeps the words you wrote, sorts every sentence on your Mac, and shows you a report before anything is saved. Health, money, identity and beliefs start locked.
4. **You lock what must never leave.** The alarm code, the passport number, the sentence you would never say out loud go in the Iron Chest.
5. **You connect one app.** Pick a preset (assistant, coding, memory, shopping, research), see exactly what the app would get, and connect: one command for Claude Code, one link for Cursor or VS Code, one extension file for Claude Desktop.
6. **You ask it something from your life.** It answers from what you allowed. The Start page counts the read, and "Pause all apps and lock" is one click from every page.

### What you get, in full

Five parts behind one gate. Three work today. Two are previews you can try with sample issuers and sellers.

| Part | What it gives you | Status |
|---|---|---|
| **The vault** | Tell every AI once. Each app reads only the areas of your life you allow, sentence by sentence, and every read is written down | Working today (alpha) |
| **Guard** | A gate in front of the tools your AI already uses (mail, files). A send to a new address waits for your yes. Your secrets and closed areas are withheld in both directions | Working today (alpha). It is not a prompt-injection stopper |
| **The Iron Chest** | The few values that must never leave. An app that asks your vault about one gets the same answer whether its guess is right or wrong | Working today (alpha). It catches the forms it recognises; a reworded secret is a different sentence, and a guess at a short number such as a PIN, sent through a tool, can still be told right from wrong (a guess budget slows it for one kept as a number or an ID, or of 6 digits). Through `ask`, a right and a wrong guess run the same steps (tested on twin vaults); see [limits](#limits-stated-plainly) |
| **Proofs** | Answer "over 21?" or "can you cover $500?" with a zero-knowledge check. The shop gets a yes it can verify, never your birthday or your balance | Preview: a prototype with simulated issuers; its cryptography has had no outside review |
| **The private market** | Say what you want to buy. Only a category, a city, a wide price band and the week leave your Mac. Sellers answer the pool, you stay unknown, and you buy on the seller's own site | Preview: a prototype with a simulated board and sellers. The board sees your network address, so do not rely on the anonymity yet. |

Shrugbit moves information, never money: it holds no balance, takes no cut and sees no payment.

Then, to see Shrugbit refuse something with nothing to type: open the `Shrugbit` folder in your home folder in Finder (the last lines `install.sh` prints give its exact place) and double-click `Start Shrugbit demo.command`. A window explains what is running (a sample person and four sample apps, on your computer only), your browser opens on it by itself, and pressing Control-C in that window stops it. If your Mac says it cannot check the file, right-click it and choose Open once.

### All documents

| File | What it is |
|---|---|
| [`docs/START-HERE.md`](docs/START-HERE.md) | Two short paths into Shrugbit: "I just want it to work" and "show me everything" |
| [`docs/WHITEPAPER.md`](docs/WHITEPAPER.md) | The executive overview: the problem, the five pillars, what is live, experimental and next, the economy and partners; its technical body, numbers and failures are in `docs/SPEC.md` Appendix C |
| [`docs/INVERTED-ECONOMY.md`](docs/INVERTED-ECONOMY.md) | The economy turned around (experimental, simulated, off by default): the app that asks puts a price on each question, a refusal costs it the same as an answer, and you set the floor and keep the signed receipts, with four worked runs. The credits are a record only; nothing is paid or settled |
| [`docs/SECURITY.md`](docs/SECURITY.md) | Threat model, every control with its tests, known gaps, everything fixed during review |
| [`docs/BENCHMARKS-2026-09-28.md`](docs/BENCHMARKS-2026-09-28.md) | What each model and rule measures, on tuning and blind sets |
| [`docs/RELEASE-GATES.md`](docs/RELEASE-GATES.md) | What "production" means here, as measurable gates, and which are open |
| [`docs/SPEC.md`](docs/SPEC.md) | Open draft of the vault, gate, MCP, ledger and proof formats |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | The map of the code |
| [`docs/BENCHMARK-CONNECTORS.md`](docs/BENCHMARK-CONNECTORS.md) | Five checks any personal-context connector can be held to, with code that runs them |
| [`docs/CHALLENGE.md`](docs/CHALLENGE.md) | "Leak me if you can": a canary vault and how to attack it |
| [`docs/ZERO-KNOWLEDGE-ROADMAP-2026-09-30.md`](docs/ZERO-KNOWLEDGE-ROADMAP-2026-09-30.md) | How the zero-knowledge pieces work and what replaces them next |
| [`docs/HOSTING-2026-09-29.md`](docs/HOSTING-2026-09-29.md) | A design from 2026-09-29 for hosting with keys only the owner holds; not built. The server tier that exists is `deploy/`, with its risks in `docs/RISKS.md` |
| [`docs/ENTERPRISE.md`](docs/ENTERPRISE.md) | For a company: architecture, data flows, a control matrix mapped to SOC 2, ISO/IEC 27001 and NIST CSF, and how to install, back up and remove it. No certification, no outside audit |
| [`docs/MAC-SIGNING.md`](docs/MAC-SIGNING.md) | Signing and notarizing the Mac app for other Macs |
| [`docs/CONFORMANCE.md`](docs/CONFORMANCE.md) | Every rule of the specification, the test that enforces it, and the deliberate break that proves the test can fail |
| [`docs/STANDBY.md`](docs/STANDBY.md) | Your apps reading a sealed read-only copy on your own backup server while your Mac is off: what it is, the limits, the tests |
| [`docs/BENCHMARK-ALL-PATHS.md`](docs/BENCHMARK-ALL-PATHS.md) | The ten-person benchmark that measures every path, weakest next to strongest: the empty table and the rules written before any result |
| [`docs/PHONE.md`](docs/PHONE.md) | Claude or ChatGPT on your phone, reaching Shrugbit on your Mac through Tailscale Funnel, with Face ID approval |
| [`docs/RISKS.md`](docs/RISKS.md) | Everything Shrugbit cannot protect you from, on your Mac and on a server |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | Design decisions, each with its reason and its cost |
| [`docs/NETWORK.md`](docs/NETWORK.md) | Everything Shrugbit can connect to, what goes there, and what turns it on |
| [`CHANGELOG.md`](CHANGELOG.md) | What changed for a person using Shrugbit, newest first |
| [`deploy/README.md`](deploy/README.md) | A vault on a server you rent, step by step: a convenience, with its risks stated |

</details>

---

<p align="center">Contact and licence enquiries: <a href="mailto:bharathsrivats@outlook.com">bharathsrivats@outlook.com</a></p>
