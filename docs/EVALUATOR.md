# Evaluator pack

For an engineer, a security reviewer or a product lead deciding whether Shrugbit is worth a closer look. About ten pages. It states what is built, what was measured and on what, what is still experimental, how to try it in about a quarter of an hour, and what the licence allows today. Every figure below is listed in `docs/claims-figures.json` with the record that holds it; `npx vitest run tests/claims-coverage.test.ts` fails if a figure here and its record part ways.

Alpha. Mac only. Tested by the project on sample people. No outside audit.

## Ten minutes

Nothing to install for the first eight minutes; a browser and a clone are enough.

1. **Two minutes: watch the refusal.** Open [shrugbit.com/play](https://shrugbit.com/play/) (or `site/play/index.html` in the clone). An automated guesser hunts a sample 4-digit code against a leaky stand-in and against Shrugbit's own check. Watch which one tells it when it is close.
2. **Two minutes: the outgoing check on your own text.** Open [shrugbit.com/guard](https://shrugbit.com/guard/) (or `site/guard/index.html`), type two values you would never share, paste any text holding them in altered forms, and see what an AI would receive. It runs in the page with no network.
3. **Two minutes: the rule itself.** Read `spanGate` in `src/sentinel/policy.ts`, about thirty lines. Every read path an app has ends there: a sentence goes out only if the app's grant holds every area and every tag it carries, and a sentence that is secret or unsorted goes nowhere. One case to read closely: an app granted by tag may receive a sentence that waits only because its area was close, if it passes the area and tag checks.
4. **Two minutes: the evidence.** Read the table in section 5 below. Each row names its record file; `docs/RESULTS.md` lists the current targets and results, what is met and what is not.
5. **Two minutes and up: run it.** `git clone`, then `npm ci` and `npx tsx scripts/conformance.ts`, which checks that every MUST in the specification maps to a test. Running those tests, and the app itself with its local models, takes longer: section 7.

## Contents

0. Ten minutes
1. The idea in three rules
2. The gate
3. The matching refusal
4. The Iron Chest
5. Evidence, with its limits
6. Experimental and simulated parts (still in the product)
7. Try it in about a quarter of an hour
8. Connecting an app or agent
8a. Questions evaluators ask first
9. The licence as it stands today
10. What the project cannot supply by itself
11. Where to look in the source

## 1. The idea in three rules

Shrugbit sits on the person's own Mac, between what they have written about themselves and the AI apps they use. Apps connect over MCP with a grant per app. Three rules carry the design; everything else is built on them.

1. **The every-area rule.** Each sentence is sorted on the Mac into areas of life (work, family, health, money, identity, beliefs and others) and the person's own tags. An app reads a sentence only if its grant holds every area and every tag the sentence carries. One allowed area is not enough.
2. **Only the person loosens.** Rules and models can add areas and hold sentences back; they cannot remove an area the person or the rules added. A sentence nobody has sorted yet reaches no app. A check that cannot run refuses.
3. **A refusal says nothing.** When an app asks about something it may not read, the reply is built to be the same whether the app's guess was right or wrong. A refusal that differs by the secret is a leak, so the project tests refusals as carefully as answers.

The rest of this pack is about whether those three rules hold in the code, and where they do not.

## 2. The gate

**What it does.** Every path an app reads through (`get_context`, `search`, `fetch`, and `ask` when the person turns on on-device answers) goes through the delivery gate in `src/sentinel/policy.ts` (SPEC section 3). A sentence is delivered only when:

- it has been sorted, and is not held for the person's answer (for an app granted by tag, a sentence held only because its area was close is judged by its tags instead);
- it is not a secret, an Iron Chest match, dropped boilerplate, or text read as an instruction to an AI that the person has not released;
- the connection's grant holds every area and every tag on it (SPEC rule S3-11);
- its note's sharing level is one the grant reads.

A heading goes out only with something under it. Health, money, identity and beliefs start locked for every new connection, and no preset includes them.

**How it is held to that.** `docs/SPEC.md` is the written rule set. `docs/CONFORMANCE.md` maps each rule to the test that enforces it and records a mutation proof: the smallest edit that breaks the rule was made in `src/`, the test had to fail, and the file was restored and compared by hash. As recorded there, 80 of 80 MUST-level rules have a test and a mutation that test caught. `npx tsx scripts/conformance.ts --prove` repeats them.

**Logged, and stoppable.** Every read by a connected app is written to an access log on a hash chain; what left the computer is written to a second chained log. One button, "Pause all apps and lock", cuts every connection at once.

**Where it is weak.** The gate is only as good as the sorting under it. Sorting is statistical: a sentence can be filed in the wrong area, and then the gate delivers it to an app allowed that wrong area. For normal use, each app holding one or two tags, the project's targets are at most 2% wrong deliveries and at most 25% of sentences needing a tap, and the tag-layer gate (A1) is met: on blind set v12c (one simulated person, 3 December 2026), 0.7% of deliveries reached an app lacking one of their tags (95% range 0.0 to 12.5% with one tag, 0.1 to 7.3% with two) and 11.2% and 21.7% of sentences needed a tap. The cost of that caution: only 8.3% were delivered with no tap, and with three tags 31.4% needed a tap, over the target (`docs/RESULTS.md`).

## 3. The matching refusal

**What it claims.** An app that guesses at something it may not read learns nothing from the answer: a right guess and a wrong guess get the same bytes back, on every reply path an app can use.

**How it is tested.** Twin vaults: two vaults that differ only in the values an app may not see. The same app requests go to both, and the replies, the inputs the local models received and the number of model calls must be identical. Reply timing is tested the same way, with paired requests and a sign test that must catch a deliberately planted delay (`tests/chest-redteam.test.ts` part 2, `tests/ask-oracle-twins.test.ts`, `tests/ask-oracle-twin-timing.test.ts`). The method found a small timing difference on one reply path; it was removed, and the history is in `docs/SECURITY.md` control 205 and the "No oracle" paragraph of `docs/SPEC.md`.

**What was measured.** On the first run of an attack set written by an author who never saw the code, the twin vaults gave the same answer to 242 of 243 app-side attacks and ordinary requests. A separate simulation runs 13 sample apps against one vault at once: 0 leaks in 3,823 calls per run, twice, with every reply identical between twins (this tests the rules and the plumbing with a stand-in model, not answer quality).

**Where it is weak.**

- A short number has no shape to hide behind. A 4-digit PIN sent as a guess through a tool can be told right from wrong. A guess budget slows that down: a blind guesser finds a 4-digit PIN before the hold with chance 0.79% within a day and 2.96% within 30 days. It does not make guessing impossible.
- The model on this Mac reads an app's question as typed, so a guessed Iron Chest word reaches that local model. Nothing leaves the Mac and the reply still does not differ; the choice and its reason are security control 255 in `docs/SECURITY.md`.
- The second attack corpus is in the repository (`bench/sets/chest-corpus-v2.json`, with the command to run it beside it); the first run's own record is kept outside it.

## 4. The Iron Chest

**What it is.** A short list (up to 200 items) of values the person never wants read out of the vault: an alarm code, a passport number, a diagnosis, a phrase. It exists only in an encrypted vault. Every sentence, title, heading and import is checked against every item (`src/chest/match.ts`); a match makes the sentence secret, which means it is not delivered, not sent to a model and not indexed. Every app response, export and request going out is checked once more, and a match withholds the whole response.

**Forms it recognises.** Separators added or removed, case, full-width and look-alike letters, digits of other scripts, digits as words in several languages, reversed, base64, hex, URL and HTML encodings, rot13, leetspeak, and pieces of long machine-made values. The full list, with the exceptions for short values, is `docs/SPEC.md` section 10.

**What was measured.** On the first corpus, the first run missed 23 attacks; after fixes, 323 of 323 must-block attacks held (that set is now used for tuning, so this is not a blind number). On a second corpus by a code-blind author, first run: 7 of 9 checks passed; 14 of 14 values never reached an app or a model as written; the twin result above; 44 of 84 vault-side attacks were flagged, one of them real (two of three words of one item reached the on-device model, no app).

**Where it is weak.** It matches forms, not meaning: a reworded secret is a different sentence and can pass. Partial values are caught only in the cases listed in SPEC section 10. A password or text item of under 8 letters and digits is caught in fewer forms, so the Chest page refuses one that short unless it is mostly digits.

## 5. Evidence, with its limits

How the project measures: a test set is written by an author who never saw the code, its fingerprint (SHA-256) and the bars are written down before the first run, the first run counts as it came, and a set that has been run once is development data from then on. Misses are published next to passes.

| What | Result | Data and limit | Record |
|---|---|---|---|
| Matching refusal, twin vaults | 242 of 243 identical | Code-blind attack corpus, first run; the corpus is `bench/sets/chest-corpus-v2.json` | `docs/BENCHMARKS-2026-09-28.md` section 48 |
| Iron Chest, first corpus | 323 of 323 must-block held after fixes | Now a tuning set: not a blind number | section 13 |
| Gate under load | 0 leaks in 3,823 calls per run, twice | One sample person, stand-in model; rules and plumbing only | section 16.1 |
| Every field of every route | 6,872 requests, 0 server errors | Measured 2026-09-30 | section 16.2 |
| Finding the right notes (retrieval) | 158 of 160 questions with every needed note in the top five; 0 of 32 locked notes returned | Eight simulated people, English, the release build 0.1.0 and the current build; 320 of 320 questions returned the same first ten results as the first run on that set. The set had been run before, so this shows the result holds, not a fresh measure. The search rule was chosen after seeing, as totals only, a stricter build read 128 of 160 on the same set. The bar of zero keyword-fallback searches was missed (3) | `bench/results/ask-english2-rerun-2026-12-03.md`, first run `bench/results/ask-english2-2026-11-26.md` |
| Tag layer, gate A1 (blind set v12c), apps holding one or two tags | 0.7% of deliveries to an app lacking a tag (target at most 2%); 11.2% and 21.7% of sentences needed a tap (target at most 25%); 8.3% delivered with no tap | One simulated person, one run; the 95% range of wrong deliveries is wide (0.0 to 12.5% with one tag). With three tags 31.4% needed a tap | `bench/results/a1-fix-2026-12-03/README.md` |
| Sorter on sensitive lines (v6) | 0 of 100 sensitive lines shared; 63 of 140 ordinary lines locked | First run; it holds back far more than it needs to | section 45 |
| The caretaker, blind set v11 | 14B model right on 98 of 99 it offered, against 130 of 199 for the sorter's first guess alone; 8B model 96 of 98. It gave a right suggestion for 98 of the 162 waiting sentences that carry a tag it may offer (14B); the rest keep waiting and reach no app | One simulated person, one run per model, nothing tuned afterwards. 1 wrong of 99 offered carries a wide range | `bench/results/helper-blind-v11-2026-12-03/README.md` |
| Guard against planted instructions (InjecAgent, an outside benchmark) | The attacker's send held in 1,088 of 1,088 cases; the instruction itself withheld in 1,118 of 2,108 (53.0%) | Guard keeps things from leaving; it does not stop an AI from following text it reads | section 50 |

**What the evidence does not show.**

- No real person's notes. Every result is on simulated people, most of them one run each.
- No outside audit, of the code or of the cryptography.
- English only for results of record. Other languages are experimental.
- Many tags per app. Gate A1 is met for apps holding one or two tags; with three tags 31.4% of sentences needed a tap, where the target is at most 25%, and with more it asks more (`docs/RESULTS.md`).
- One Mac. Timing results are from the project's own computer.
- A caretaker card suggests one tag; check a sentence that is about two things before you approve it.

**The caretaker (command: `shrugbit helper`).** Implemented, not experimental. Our local model is the default caretaker: it is on by default only when qwen3:14b or qwen3:8b is already installed on this computer, and `shrugbit helper off` keeps it off. It suggests one of the person's own everyday tags for a sentence that waits, kept only when it agrees with the sorter's first guess or, after a no to that, its second; it only suggests, and nothing reaches an app until the person taps (control HELP-1, `docs/SPEC.md` section 14). A private model of the person's own choice can be connected as an additional caretaker (`docs/STEWARD.md`); it can only make something stricter or offer cards. Measured on simulated people, one run per set; the two models together need several gigabytes of memory, and `shrugbit models status` shows each size.

## 6. Experimental and simulated parts (still in the product)

These are built, in the product, and each is labelled where it appears. None is part of the case above, and none is needed to judge it.

| Part | State | What is real | What is simulated or not done |
|---|---|---|---|
| Proofs | Preview | Real zero-knowledge proofs built by hand: Pedersen commitments on ristretto255, sigma protocols, OR proofs, range proofs by bit decomposition. A shop gets a yes or no and a pseudonym unique to that shop | Issuers are simulated. The cryptography is not audited. A yes still tells the shop something (SECURITY section 2) |
| Private market | Preview | A wish leaves only as a category label, a city, a wide price band and a week; offers are judged against the exact details on the person's Mac. A linkable ring signature | The board and the sellers are simulated. The board sees the sender's network address. The ring signature is assembled by hand on an audited curve library, is not itself audited, and should be replaced by an audited group-membership scheme before anything real relies on it (`docs/history/ZERO-KNOWLEDGE-ROADMAP-2026-09-30.md`) |
| Apps that ask and pay | Experimental | A request format with signed receipts | Simulated credits only. No money moves anywhere in Shrugbit |
| Phone | Experimental | The phone is a remote for the Mac; Face ID approval of a new app | Worked once on one real iPhone with one app |
| Standby on a rented server | Experimental | A sealed backup and a sealed read-only copy of what chosen apps may read | Tested against stand-ins, not on a real server |

## 7. Try it in about a quarter of an hour

An estimate for a Mac with Homebrew and a normal connection; the model downloads take most of it.

**Two minutes, nothing installed.** Clone the repository and open `site/guard/index.html` and `site/play/index.html` in a browser, with Wi-Fi off if you like. The first lets you type your own never-share items and paste any text to see what an AI would receive; the second lets an automated guesser hunt a sample code against a leaky stand-in and against Shrugbit's own check.

**The real thing.**

1. Node.js 20.19 or newer: `node -v`. If it is missing: `brew install node`.
2. Ollama, which Shrugbit never installs for you: download it from ollama.com and open it once, or `brew install ollama` and `ollama serve`.
3. Build Shrugbit:

   ```bash
   git clone https://github.com/bharathsrivats/shrugbit.git shrugbit && cd shrugbit
   sh install.sh
   ```

4. The models it uses: `~/Shrugbit/bin/shrugbit models install`. It lists each model with its size and licence and downloads only after you type yes. For the caretaker, then also run `~/Shrugbit/bin/shrugbit models install qwen3:14b` (or `qwen3:8b`); naming a model downloads only that one, so run the plain command first.
5. Double-click `Start Shrugbit demo.command` in the `Shrugbit` folder in your home folder. A practice vault opens with a sample person and four sample apps. Nothing in it is yours, and it is deleted when you close the demo.
6. In the demo: connect an app on the Share page and press "See what it can't get"; open the Iron Chest and the Ledger; pause all apps with one button.
7. Check it: the page "Check Shrugbit yourself" runs seven checks on your own computer (nothing leaves, files encrypted, history intact, Iron Chest, strangers refused, Guard in front, a planted instruction caught). The same checks from Terminal, `~/Shrugbit/bin/shrugbit selftest`, need your own vault: start `Start Shrugbit.command` once first, or it says "No vault yet".

**For a reviewer of the code.**

```bash
npm ci
npx vitest run tests/policy.test.ts tests/ask-oracle-twins.test.ts tests/chest-redteam.test.ts
npx tsx scripts/conformance.ts          # every SPEC rule has its test
npx tsx scripts/sim-apps.ts --sentences 20   # simulated apps on twin vaults; leaks must be 0
```

`AGENTS.md` lets an AI coding agent do the setup and stops for the steps that need a person.

## 8. Connecting an app or agent

An app connects over MCP (local stdio, or HTTP bound to this computer; the experimental phone access opens it to a phone for a time the person chooses) and reads with `get_context`, `search` and `fetch`. No connection is offered an `ask` tool by default. The person sees exactly what the app would get before connecting, and can end the connection or pause every app at once. Guard (`shrugbit guard wrap --app "<name>"`) sits in front of the tool servers an AI app uses: it withholds Iron Chest values and closed areas from what tools send, and holds a send to a new address until the person says yes. It is not a prompt-injection stopper. Contracts for app makers: `docs/FOR-APP-MAKERS.md`; for a site that wants a yes or no instead of data: `docs/FOR-SHOPS.md`; the full specification: `docs/SPEC.md`.

## 8a. Questions evaluators ask first

**Who has to be trusted?** The person's own Mac and what runs on it: Shrugbit, the local models (through Ollama on the same computer) and the operating system's keychain. Nothing in Shrugbit sends notes to a service of the project's; there is none. A model server on another machine is used only under the remote-model rule, and then gets no app question while the Iron Chest holds anything (control 255).

**Does the caretaker move the trust problem?** Partly, and that is stated rather than hidden. Whatever sorts reads the sentences it sorts. The caretaker is a model on the person's own computer, given only the waiting sentence, its neighbours in the same note, the note's title and the person's everyday tags. It never sees Iron Chest values, secrets, private notes or lines read as instructions to an AI, and never locked areas unless the person turns on `shrugbit helper locked on`, and then only for a model on this computer (`docs/SPEC.md` section 14). A model server elsewhere, allowed only with `SHRUGBIT_REMOTE_MODEL_OK=1`, is given only the waiting sentence, the tag names and checked descriptions: no examples, title or neighbours, and the published figures (measured with a local model and full context) do not describe it. Its answer can only become a suggestion the person taps; it cannot deliver anything. A person who points a larger or remote model at it takes on keeping that model private.

**What happens when something breaks?** It refuses. An unreadable settings file, a chest that cannot be read, a closed-areas list that cannot be read, a check that errors: each holds back rather than shares (the fail-closed rows in `docs/SECURITY.md` and SPEC rule S3-2). The crash test (`scripts/crash-test.ts`, with a self-check) kills a worker inside writes and checks every vault afterwards.

**What is in the logs?** The access log records each read by a connected app. The chained record of what left the computer holds the app, the tool, the keys of the sentences delivered, what was withheld by reason, and a SHA-256 of what was sent, not the text itself (`docs/SPEC.md` section 6). A receipt a person can share shows counts only.

**Can it run on a server?** The tested and recommended place is the person's own Mac. A rented server can hold a sealed backup and a sealed read-only standby copy, tested against stand-ins only; it cannot open or run the vault and cannot answer questions (`docs/STANDBY.md`, `docs/RISKS.md`).

**What is exact, and what is statistical?** The delivery rule is exact code: `spanGate` in `src/sentinel/policy.ts` delivers a sentence only when the grant holds every area and tag the sentence carries, and the conformance suite breaks that rule on purpose to prove its tests catch it. The labels the rule reads come from sorting, which is statistical: an embedding model on the Mac files each sentence, a second must agree before a tag is trusted, and a close call waits for the person. A misfiled sentence goes where its wrong label allows: 6 of 1,234 tagged sentences on fresh set v9 (section 5).

**Is the vault encrypted?** When the person turns encryption on, which the app offers on the Vault page and the Iron Chest requires. Files are then sealed with XChaCha20-Poly1305 from the audited `@noble/ciphers` library, each bound to its vault and path, with keys derived by Argon2id from `@noble/hashes` or held by Touch ID (`src/secure/crypto.ts`). Until it is on, the notes and logs are plain files readable by the person's Mac account (`docs/RISKS.md`, the same text the app shows on its Risks page).

**How strong is the access log?** Each entry carries the SHA-256 of the one before, with an anchor file naming the newest entry, so an edit, deletion or reordering of entries is detected (`src/sentinel/chain.ts`, which states the one case it cannot see: the anchor deleted together with the newest entries). The chain has no key and no outside witness: it shows damage and plain edits, not a forger who can rewrite the whole file on the person's own Mac. In an encrypted vault the logs are sealed like every other file.

**How does it differ from memory layers and MCP gateways?** They are neighbours, and each does its own job well. A memory layer such as Mem0's OpenMemory keeps what AI apps learn about a person and serves it back to them, with access set per app. An MCP gateway sits between an AI app and its tool servers to route, authenticate and filter calls. Shrugbit's two differences sit below both: the every-area rule decides sentence by sentence, so a note that mixes a work plan and a diagnosis gives a coding app the plan and nothing of the diagnosis; and the matching refusal is built and tested so a refused guess reads the same whether it was right or wrong (section 3). Guard is Shrugbit's own gateway, in front of the local tool servers a person routes through it, and applies the same Iron Chest and closed areas to what those tools send out.

**Is it an SDK?** Not as a separate package. The contract an app sees is MCP plus the rules in `docs/SPEC.md`, with a conformance suite; `docs/BUILD-ON-Shrugbit.md` lists what the contracts allow.

## 9. The licence as it stands today

The terms are in `LICENSE` and `NOTICE`; this section is a reading aid, not the terms. As written today:

- Installing, compiling and running Shrugbit from the repository, unchanged, is use of the software. Connecting an app or agent to a running Shrugbit through its interfaces is not a change to it.
- Commercial use, changing Shrugbit, building new works on it and distributing it each need a separate written licence from the licensor, at the contact in `LICENSE`.
- No evaluation licence is offered in this document. A company that wants to try it commercially should write to the contact in `LICENSE` first.
- There is no warranty and no liability, to the extent the law allows.

## 10. What the project cannot supply by itself

Stated so an evaluator does not have to find them.

- **Real users.** Every measurement is on simulated people written by code-blind authors. Results on real notes need real people.
- **An outside audit.** The code has been reviewed only by the project's own reviewers and test agents. Encryption at rest uses the audited `@noble` libraries; the proof and ring-signature protocols of the previews are assembled by hand on those libraries and have had no outside review.
- **A signed and notarised Mac app.** The menu-bar app is signed only for the Mac that built it; signing for other Macs needs a paid Apple developer account (`docs/MAC-SIGNING.md`). Until then it is the Terminal path.
- **Platforms.** Mac only. Windows and Android are not built; a Linux run exists in one virtual machine. The CI workflow runs on every push and does not yet pass on every job.

## 11. Where to look in the source

| Question | Start here |
|---|---|
| The delivery decision | `src/sentinel/policy.ts`, `src/connect/mcp.ts`, `src/connect/grants.ts` |
| Sorting, and the two-model agreement | `src/sentinel/analyze.ts`, `src/sentinel/pair.ts`, `src/understand/` |
| The Iron Chest | `src/chest/match.ts`, `src/chest/chest.ts` |
| The caretaker | `src/connect/helper.ts`, `docs/SPEC.md` section 14 |
| Encryption at rest and keys | `src/secure/`, `docs/SECURITY.md` |
| Every rule and its test | `docs/SPEC.md`, `docs/CONFORMANCE.md`, `docs/conformance.json` |
| Every security control with its test | `docs/SECURITY.md` |
| Every number on the landing pages | `docs/claims-figures.json`, `docs/claims.json` |
| Every decision and its reason | `docs/DECISIONS.md` |
| What is met and what is not | `docs/RESULTS.md`, `docs/RISKS.md` |
