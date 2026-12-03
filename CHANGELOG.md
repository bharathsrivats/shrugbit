# Changes

What changed for a person using Shrugbit, newest first. Every line points at the control in `docs/SECURITY.md` or the decision in `docs/DECISIONS.md` that holds its details and tests. Version numbers follow one rule: a release that changes the vault's files so that an older Shrugbit can no longer open them raises the middle number and says so in a line marked **Vault format** here. Version 0.1.0 is the first public release and the only number so far.

## Unreleased

- A sentence with a word that points back ("It was a bad result.", "She says the stitching is perfect.") is also read together with the two sentences before it, by a model on this computer. A locked area found that way is added to the sentence's areas and never replaces one, and the helper is offered the tag that reading suggests as its next guess; what reaches an app is still decided from the sentence alone (control 292b, `tests/follow-on-context.test.ts`).
- The caretaker (command: `shrugbit helper`) suggests one of your own tags for a sentence that waits. The suggestion is kept only when the caretaker's model says the sorter's first guess fits and, after a no, its second guess, and points at whole words of the sentence. It only suggests: nothing reaches an app until you approve the card (HELP-1). A caretaker card suggests one tag; check a sentence that is about two things before you approve it.
- Our local model is the default caretaker. It is on by default when qwen3:14b (else qwen3:8b) is already installed on this computer's model server, and off otherwise. Turning it off keeps it off, a damaged setting is off, a restore saves it as off, and nothing is downloaded by itself. The Review page card says why it is on or off, and **Turn off and forget helper suggestions** does both at once.
- Measured once per set on a simulated person (3 December 2026, fresh blind set v11): with a 14B model, 98 of 99 suggestions right, and 98 of the 162 waiting sentences that carry an offerable tag got a right suggestion (89 with the first guess alone); with an 8B model, 96 of 98 right; the sorter's first guess alone was right on 130 of 199 ([record](bench/results/helper-blind-v11-2026-12-03/README.md)). As development data on one test set, taps fell from 168 to 52, with 17 of 252 suggestions wrong.
- A private model of your own choice can be connected as an additional caretaker (`shrugbit caretaker`, off by default). It can only make something stricter or offer cards that wait for you (CARE-1, `docs/STEWARD.md`).
- A second switch, `shrugbit helper locked on` (off by default, for a model on your own computer), lets the caretaker suggest your own tags in the locked areas too: health, money, identity and beliefs. Each one is approved on its own card, never in bulk and never with a tick box, and "Keep private" stays the default for a line in or near a locked area. Turning the switch off voids what was kept under it. With every tag counted on set v11 the 14B model was right on 134 of 136; the switch itself has tests but no benchmark run of its own yet.
- A model on this computer is given your tags, the note's title and the neighbouring sentences. A model server elsewhere (only with `SHRUGBIT_REMOTE_MODEL_OK=1`) is given only the waiting sentence and your tag names and descriptions, never tag examples, the title or the sentences around it. No line of a private note, line kept private, secret, Iron Chest value or instruction is ever sent as a tag example. Every question is checked again before it is asked, and calls to this computer never go through a proxy named in the environment.
- `shrugbit models status|install` checks for Ollama (it says how to install it and never installs it), lists the models Shrugbit uses with size and licence, and downloads one only after you type yes, through Ollama on this computer.
- A sentence that leans on the one before ("It was a bad result." after two sentences about a biopsy, "It bounced again." after a failed rent payment) takes the locked areas of the sentences it follows, and waits while they wait, so an app allowed only everyday areas no longer receives it. Stricter only; your own filing of the sentence still decides (control 292).
- A connection whose list of areas is missing or empty reads no area, instead of every everyday area. Every connection Shrugbit makes stores its list, so this matters only for a hand-edited or very old connections file (control 293).
- Guard also counts short numbers across all your apps together, not only per app: past a shared budget (twice one app's), every app is held for numbers of that length until you let "all apps together" continue on the Guard page. Several tools no longer give a guesser several budgets (control 294).
- `shrugbit caretaker suggest on|off|locked|status|model|run|forget|rule` is the command for the caretaker's tag suggestions, matching the documents; `status`, `model`, `run`, `forget`, `locked` and `rule` also work right after `caretaker`. `shrugbit helper` stays as the older name. `shrugbit caretaker on|off` still turns your own sorting agent on or off. `helper rule on|off TAG` was refused by the argument check before it ran; it now runs.
- `docs/NETWORK.md` now also lists the download Ollama makes when you run `models install`, and the standby destroy key's SSH call; a test keeps the page complete (control 295).

## 0.1.0, first public alpha (changes since 2026-11-05)

### Reading, phone and server
- A new app reads with search, `fetch` and `get_context` and has no `ask` tool unless you add one; answers only (a small model on your Mac, the app never sees a note) is a labelled choice (`docs/START-HERE.md`).
- Your apps can still read while your Mac is off: with `~/Shrugbit/bin/shrugbit standby on`, a sealed read-only copy of what each chosen app may read sits on your own backup server, opens with its own passphrase and closes by itself. Questions wait for your Mac. Tested against stand-ins, not yet on a real server (control 222, `docs/STANDBY.md`).
- A sealed backup on a server you rent, set up from the command line with your own Hetzner token (control 221, `deploy/README.md`).
- "See what it can't get": after you connect an app, one button runs four reads through that app's own connection on your Mac (a locked area, an Iron Chest value, a planted instruction, an everyday note) and shows what was refused and why; it is logged as your rehearsal, not as the app's reads, and a read that could not be tried says "Could not try" (control 226, `tests/connect-rehearsal.test.ts`).
- The Phone page shows a QR of the connector address and nothing else (never the pairing code), so the long address is easy to put on your phone (`tests/ui-qr.test.ts`).
- The Ask page offers up to three first questions built from the names of your fullest everyday areas, never a locked one and never text from your notes; a click fills the box and does not send (`tests/ask-first-questions.test.ts`).
- Face ID on the phone can approve a new app instead of typing your passphrase; checked with passkeys in software, and worked once on one real iPhone with the Claude app (2026-11-27, build 5d4d4a2, a practice vault; docs/PHONE.md) (control 220).
- A line whose area only the local model chose now waits for you before an app narrower than everything shared reads it (control 223).
- `SHRUGBIT_OLLAMA_URL` with `SHRUGBIT_REMOTE_MODEL_OK=1` points Shrugbit at a model server you run; both settings are off until you set them, and a line you keep private never goes there (`docs/NETWORK.md`).

### Privacy and security
- A guess budget holds an app that sends too many different short numbers through Guard, right and wrong guesses alike, until you reset it: a blind guesser finds a 4-digit PIN before the hold with chance 0.79% in a day and 2.96% in 30 days (control 199, `docs/DECISIONS.md` D9). Without the budget, an app allowed to run searches could find one in at most 10,000 searches (`tests/guard-pin-measure.test.ts`).
- Tests that start a board no longer fail if the ISO week turns while they run (found by a gate round that began nine seconds before the turn).
- A search that waits on the model judges your latest choices again before it answers, whichever search answers (control 196).
- Guard also holds a phone number's national form and an amount's cued leading half by shape, so a right guess and a wrong one get the same answer (control 195).
- "Pause every app" can no longer turn another process's revoke into a mere pause (control 197).
- A vault locked while an app's request is being answered tells the app it is locked, in words.
- The phone address's token and revoke endpoints are rate limited, and the stdio connection refuses a message over 1 MB.
- Health covers anyone's health in your notes, a relative's or a friend's too, in everyday words such as "a stable health condition" (control 194, D1).
- Guard's check on what your AI sends no longer tells a right guess of an Iron Chest number from a wrong one: anything shaped like it is stopped the same way (control 193).
- A secret split across two sends is put back together, even when the calls carry other fields (control 192).
- A number next to the name of an ID document ("Passport number: ...") is treated as a secret with no Iron Chest item (control 191).
- When a protection cannot be read (a damaged Iron Chest or closed-areas file), Guard and the app refuse and say why, instead of a bare error (controls 187, 190).
- The list of connections is changed under one lock, so two programs adding connections at once lose none (control 188).
- A note whose first line is a key or a number no longer puts that line in its file name, link or heading (control 186).
- The box "What must never reach an app" reads everyday phrasings as you mean them, and "anything about X" closes X, not everything (controls 184, 185).
- Closing the vault forgets the data key; a stop asked for while the vault is closed is kept; turning Touch ID on turns silent opening off unless you keep it (controls 179 to 181).
- Iron Chest matching found more forms on a second code-blind attack set: short pieces, bracketed parts, UK addresses (controls 177, 183).

### Pages
- The Iron Chest page says why when the chest cannot be read, instead of showing an empty, still-loading chest (D8).
- The Risks page names two more limits: an AI can be talked into things by what it reads, and short numbers and pieces of a secret (D5, D4, D9).

### Speed
- A ring signature no longer holds the rest of Shrugbit back while it is made or checked (control 178).

### Documents
- New: `docs/START-HERE.md`, two short paths into Shrugbit ("I just want it to work" and "show me everything"). The README, the landing page, the white paper's abstract and the openings of the app-maker, shop, company and builder documents now start with what a person gets and the newest measured result (2026-11-20, one simulated person, one run); the limits and the status text keep their wording and sit lower on the page.
- New: `docs/DECISIONS.md` (design decisions with their costs), `docs/NETWORK.md` (everything Shrugbit can connect to), this file.
- Two outside benchmarks are recorded with their harnesses: InjecAgent for Guard (BENCHMARKS section 50) and PrivacyLens for the sorter (section 51).
- The README, specification, white paper, security packet and release gates were checked against the code and the records, and corrected where they said more than was measured.
