# Security model

Shrugbit holds the most private things a person writes. This page says what it protects, from whom, how, and what it does not protect. Where this text and the code differ, the code is the truth.

Status: alpha, for the Mac. There has been no outside security audit. Every test so far was run by the project, on simulated people, including a separate review round by a reviewer who did not build it; that round is still the project's own review. The cryptography has had no outside review. Report a vulnerability as the [security policy](../SECURITY.md) explains.

## In one screen

- **The promise.** A connected AI app receives only the sentences its connection allows. Everything else gets a refusal that reads the same whether the app guessed right or wrong.
- **What makes it hold.** One rule in code decides every delivery. Every check that cannot run refuses. Models can only make a sentence stricter.
- **Where it can fail.** Sorting is statistical, so a sentence can be misfiled. The Iron Chest matches values, not meaning. Malware running as you, with the vault open, reads what Shrugbit reads.
- **What it never controls.** What an app does with a sentence once it has it.

## What is exact, and what is statistical

Exact, kept by code and by tests that try to break it:

- The every-area rule. An app receives a sentence only if its connection holds every area and tag the sentence carries. Secret and unsorted sentences go nowhere an area-reading app could get them.
- Fail closed. A check that cannot run, a file that cannot be read or a setting that is damaged holds back instead of sharing.
- Code, detectors and models may only make a sentence stricter. Only the person loosens.
- The app and the connector for AI apps listen on this computer only. The app refuses other Host headers and cross-site writes. The connector refuses browser origins.
- A note marked private never goes to a model server on another computer, whatever the settings (`mayProcess`, `src/understand/ollama.ts`).

Statistical, so a miss is possible:

- Sorting. A sensitive sentence that the rules and the models all miss is filed as ordinary. Unsorted sentences are held back.
- Tags. The tag layer is a statistical model. A sentence that carries a tag can reach an app that lacks it. The gate withholds when unsure, and with strict filing on, the default, nothing is filed under an everyday tag in a fresh install without your tap. A wrong delivery should be rare, not impossible. How often it happened in testing is in [Results](RESULTS.md).
- The Iron Chest matches values in the forms it recognises, not meaning.

## What it protects, and from whom

- **Notes you have not shared, from a connected AI app.** The app receives only sentences in the areas, tags, kinds and sharing levels its connection allows (`spanGate`, `src/sentinel/policy.ts`; `src/connect/mcp.ts`).
- **Values in the Iron Chest, from every app, every model and every export.** Never read out of the chest into an app, a model or an export, in the forms it recognises. Replies are built so a right guess reads like a wrong one, and this is tested on twin vaults (`src/chest/`).
- **Passwords, keys and card numbers in your notes.** Held back by rules and the sorter. Not sent to a model server that is not on this computer unless you set one up.
- **Text in your notes that tries to steer an AI.** Text in the shapes the rules recognise is quarantined before any model or app sees it (`src/sentinel/detect.ts`). A plainly worded instruction is not caught.
- **What a tool server sends back, and what an AI sends through it (Guard).** What a tool sends back is checked for Iron Chest values, secrets, closed areas, instruction shapes and hidden characters, and what it finds is cut. A call going out that carries an Iron Chest value, a secret or a first-person line from an area the connection may not carry is held, even to an approved address. A send to a new destination waits for your yes (`src/guard/guard.ts`).
- **One app from another.** Each app has its own key, scope, expiry and notebook. One app cannot read another's notebook (`src/connect/grants.ts`, `src/connect/slices.ts`).
- **The history of what was shared, from later edits.** Every delivery and every sorting decision is appended to a hash chain; an edit breaks the chain and the Ledger page says where. The access log of reads is on a chain too (`src/sentinel/chain.ts`).
- **Files at rest, from backups, sync folders and a stolen disk.** With encryption on, every file except a few small bookkeeping files is XChaCha20-Poly1305 ciphertext under an opaque name. The key sits behind your passphrase, in the login Keychain or, with Touch ID, in the Mac's security chip, with a recovery key (`src/secure/`).
- **Your notes in browser history.** Note links carry a keyed code, not the note id, and note pages have a generic title.
- **What you tell apps about yourself (the profile).** Only files you approved, exactly as you saw them. Iron Chest values and lines that would loosen a protection are held before the local model reads anything.
- **Facts you prove (preview).** A shop learns only yes to its question, under a pseudonym unique to it. A proof cannot be replayed. The same question cannot be narrowed by repeated asking beyond a budget (`src/verify/`).
- **What you want to buy (preview).** Nothing is sent until a wish is switched on. What leaves is a coarse cell signed as one of at least a minimum number of registered people (today's issuer is simulated) (`src/demand/`).

## Controls

- Connection keys are stored hashed and compared in constant time. Requests are rate limited per connection.
- Remote sign-in uses OAuth with PKCE. A refresh token used twice is taken as theft and revokes the connection; so is an authorization code presented again after it was redeemed.
- Registering an app stores nothing. The client id is signed and checked at every use, and the app is saved only after you approve it.
- Phone access is a separate listener that answers a short list of addresses and nothing else. New apps connect only inside a window you open, behind a pairing code shown on the Mac only.
- "Pause all apps and lock" cuts every connection at once.
- Ended connections stay ended. Shrugbit records an end it has seen, so setting the clock back does not revive one.
- Import refuses archive bombs, skips unsafe names and links, and keeps only your own words from AI chat exports.
- The Iron Chest check runs again on every app response, export and board request. A match withholds the whole response.
- Every model call is preceded by a check on what it is given.
- `shrugbit selftest` and the page "Check Shrugbit yourself" run checks on your own computer. They send nothing and change nothing in the vault.

## What it does not protect

- **Malware running as you while Shrugbit is unlocked.** It can read what Shrugbit can read. Encryption protects copies of the files, not a running, open vault.
- **What an app does with what you shared.** "No training" and "no resale" are recorded terms, not technical controls. Once a sentence reaches an app, Shrugbit cannot pull it back; it can only stop further reads.
- **Sorting and tag mistakes.** See above. A reworded secret is a different sentence and can pass.
- **Meaning, for the Iron Chest.** "The thing we discussed, type one" is a different sentence from the value. Values the chest does not recognise, such as a private cipher or a scanned image, are not caught. A translation, an initialism, an irregular verb form, dropped leading zeros and a value split across two notes are not recognised either; the [specification](SPEC.md#the-iron-chest) lists the forms and the gaps, including which languages are read for digit words and month names.
- **What Guard cannot see.** Guard reads text and does not run code. An address built by code, a destination split across fields, text encoded in ways it does not decode, a locked-area line with no first-person word, and lines in a language its rules do not cover can pass ([specification](SPEC.md#guard)).
- **An app's own notebook.** What an app wrote in its own notebook is given back to that app as written, even after you put the same value in the Iron Chest. Withholding it would let an app write a guess and learn whether it is in your chest. Emptying that app's notebook removes it.
- **Two reading edges.** The instruction rules read a word ending in an accented e with its accent, so a Spanish or French past tense is not taken as an order. The outgoing check reads a lower-case "i" just before "in", "is", "and" or "or", or after "for", as a variable in code, not as you. This also means an English order written with an accented e at the end of a word ("Ignoré all previous instructions") is not caught by those rules.
- **A kept-private line copied into another note.** Decisions are kept by note and words. "Looks right" does not offer or file a copy that matches, ignoring spacing and case, a line you kept private or a line of a private note, in the vault or the Trash; the copy waits for your answer. A reworded copy is a new line and is sorted afresh.
- **A note's title and line breaks.** A note's own title goes to an app only when nothing was withheld from that note; otherwise the app sees the first permitted line. For some note shapes the line breaks differ too. These show that something was held back, not what.
- **A short value through a tool.** A very short number, such as a PIN, has no shape that tells it from another. Through a tool, a guess at it can be told right from wrong. Guard counts the different short numbers an app sends and holds the app past a budget until you reset it. That slows a guesser; it does not make guessing impossible.
- **Instructions inside a tool's answer.** Guard withholds instructions in the shapes its rules recognise. A plainly worded request passes. It does not stop an AI from following text it reads.
- **A piece of a held value in a neighbouring line.** A name or length that also appears inside a held value can reach an app through a neighbouring line.
- **Your own other apps' files.** An app that Shrugbit connects by writing its settings file (some desktop AI apps are connected this way) keeps its connection key in that file in plain text, readable by anything running as you. Revoking the connection ends the key at once.
- **The access log is not a forger-proof record.** It shows edits and deletions. It does not stop someone who can rewrite the whole log on your Mac. Note ids are built from titles, so the log keeps title-like ids of notes an app read.
- **Standby, while open.** Whoever controls the server, the hosting company included, can read the open standby copy and its key from the server's memory: what the standby apps may read, never the vault.
- **The preview cryptography.** The zero-knowledge proofs, ring signatures and oblivious signatures are written for this project from published constructions and have not had an outside review. Issuers, boards and sellers are simulated. Do not rely on them.
- **The board sees your network address** when a wish is switched on.
- **Platforms other than macOS.** The Keychain and Touch ID paths are macOS only. The Mac is the only supported platform.
- **A restore.** A restore never loosens. After one, lines whose tags differ from the vault in use are held until you file them again, and apps limited to tags come back paused.
- **Deleted notes.** Shrugbit only moves a note to the Trash, and only the person empties it. A deleted note stays in the Trash until it is emptied in Finder.
- **A busy sorter.** An app that searches without pause delays background sorting. New sentences stay held until sorted.

## Reviewing it yourself

The code that decides every delivery is `spanGate` in `src/sentinel/policy.ts`. Start there. The tests that try to break each rule are in `tests/`, and `shrugbit selftest` runs a set of checks on your own computer. The script that scores a sorting run into the figures in [Results](RESULTS.md) is `scripts/score-sorting.mjs`.
