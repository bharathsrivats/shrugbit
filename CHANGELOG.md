# Changes

What changed for a person using Shrugbit, newest first. Every line points at the control in `docs/SECURITY.md` or the decision in `docs/DECISIONS.md` that holds its details and tests. Version numbers follow one rule: a release that changes the vault's files so that an older Shrugbit can no longer open them raises the middle number and says so in a line marked **Vault format** here. Version 0.1.0 is the first public release and the only number so far.

## Unreleased

- Helper audit of 3 December, all stricter: a model server elsewhere is sent only the waiting sentence and your tag names and descriptions, never tag examples, the note's title or the sentences around it; no line of a private note, line kept private, secret, Iron Chest value or instruction is ever a tag example, and tag names, descriptions and titles pass the same checks; every question is checked again before it is asked (either switch turned off, the vault locked or the panic code, the sentence changed); a line with a locked-area guess is never approved in bulk, and turning the locked-areas switch off voids what was kept under it; evidence must be whole words; turning the helper off is saved even when the locked-areas file cannot be read; any `SHRUGBIT_HELPER_DEFAULT` other than `on` is off; model calls to this computer never go through a proxy named in the environment (HELP-1). The published helper counts were measured with a model on this computer and full context, and replay unchanged under the stricter evidence rule.
- The helper now asks about the sorter's second guess when its model turns the first guess down; the guess is still kept only when the model says it fits and points at the sentence's own words, and it stops counting when either guess changes (HELP-1). Measured once on a fresh blind set (3 December 2026, v11): with a 14B model, 98 of 99 suggestions right, and 98 of the 162 waiting sentences that carry an offerable tag got a right suggestion (89 with the first guess alone) ([record](bench/results/helper-blind-v11-2026-12-03/README.md)).
- The locked-areas switch now loosens only for tags in the locked areas: an everyday tag guessed for a line in or near a locked area is no longer pre-selected, and "Keep private" stays the default there (HELP-1, audit A5).
- The helper is on by default when qwen3:14b (else qwen3:8b) is already installed on this computer's model server; otherwise off. Turning it off keeps it off; a damaged setting is off; a restore saves it as off; nothing is downloaded by itself. The locked-areas switch stays off by default. The Review page card says why it is on or off (HELP-1).
- `shrugbit models status|install`: checks for Ollama (says how to install it; never installs it), lists the models Shrugbit uses with size and licence, and downloads one only after you type yes, through Ollama on this computer (HELP-1).

- A second switch, `shrugbit helper locked on` (off by default, for a model on your own computer), lets the helper suggest your own tags in the locked areas too: health, money, identity and beliefs. You still approve each one. On the first blind set (2 December 2026, v10) with every tag counted, the 14B helper was right on 115 of 116 (superseded by v11, 3 December: 134 of 136); the switch itself has tests but no benchmark run of its own yet.
- Superseded by the v11 figures above (98 of 99 with 14B, 96 of 98 with 8B), and the shown-only-on-the-first-guess rule below is replaced by the second-guess rule above. The experimental helper: Measured once on a fresh blind set (2 December 2026, one made-up person), the helper with a 14B model was right on 55 of 56 suggestions it offered, against 83 of 124 for the sorter's own first guess alone; with an 8B model, 55 of 62. It offers fewer suggestions, and the rest keep waiting and reach no app. Record: `bench/results/helper-blind-v10-2026-12-02/README.md`.
- Helper (experimental; now on by default only when a supported model is installed, see above): a language model on your computer suggests one of your own tags for a sentence that waits, and the suggestion is shown only when the sorter's own first guess is the same tag (superseded: it now also asks about the second guess). It only suggests: nothing reaches an app until you approve the card. `shrugbit helper on|off|status|model|run|forget`, and a switch on the Review page with **Turn off and forget helper suggestions**. Measured as development data: with a 14B model, taps on one test set fell from 168 to 52, with 17 of 252 suggestions wrong (control HELP-1, decision D-HELPER-OFFERS, `docs/STEWARD.md`).
- The crash test's check of itself no longer depends on how fast the machine is: the worker stops by itself once it has reported two app notes on standing connections, and waits to be stopped (`scripts/crash-test.ts`, `scripts/crash-worker.ts`).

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
- Stated more exactly: an app that is allowed to run searches can find a four-digit PIN in at most 10,000 searches, because Guard stops only the PIN and the PIN written backwards; the old line that an app cannot learn a PIN from Shrugbit was wrong and is corrected in `docs/DECISIONS.md` (D9), `docs/SECURITY.md` and `docs/RISKS.md`. No code changed; `tests/guard-pin-measure.test.ts` measures it.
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
- New: `docs/START-HERE.md`, two short paths into Shrugbit ("I just want it to work" and "show me everything"). The README, the landing page, the white paper's abstract and the openings of the app-maker, shop, company and builder documents now start with what a person gets and the newest measured result (2026-11-20, one made-up person, one run); the limits and the status text keep their wording and sit lower on the page.
- New: `docs/DECISIONS.md` (design decisions with their costs), `docs/NETWORK.md` (everything Shrugbit can connect to), this file.
- Two outside benchmarks are recorded with their harnesses: InjecAgent for Guard (BENCHMARKS section 50) and PrivacyLens for the sorter (section 51).
- The README, specification, white paper, security packet and release gates were checked against the code and the records, and corrected where they said more than was measured.
