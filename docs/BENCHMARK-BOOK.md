# Shrugbit Benchmark Book (first draft, 2026-11-18)

**Scope, 2026-11-26.** Accuracy and benchmarks of record are English, and other languages are experimental. Figures here from runs on ten sample people, on four more and on earlier single people are development data, not the claim. The English result of record, from a second set of eight sample people, one run on build 8377a709: every needed note in the first five results for 158 of 160 answerable questions, on the first page for 159 of 160, and a locked note returned for 0 of 32 locked questions ([the record](../bench/results/ask-english2-2026-11-26.md)). The bars written before the run are not all met. Searches that fell back to keyword search: 3; the bar is zero (build 8799c1a7 had 2 on the same set). A first set of eight sample people is development data: it read 134 of 160 on build e9ee710, against 158 of 160 on build 8799c1a, and its changes question by question were looked at while that fall was repaired. Reported beside it: on the same second set, build 77e699b8, where the search model on this Mac saw only words from the notes, read 128 of 160 in the top five and 141 of 160 on the first page, and returned a locked note for 0 of 32 locked questions. Having seen those totals only, the maintainer chose the current rule (security control 255).

A ten-minute read. Every number below is copied from a record that is committed in this repository; the path and the commit sit beside it. Where a number is not in a record, the text says so.

## 1. What Shrugbit claims, and the rules of this book

Shrugbit keeps what AI apps know about a person on that person's computer. It claims five things:

1. Every sentence is sorted on the computer, and an app reads only what its grant covers.
2. Every read by an app is gated and logged.
3. Secrets (the Iron Chest) are never read out of the chest into an app, a model or a network address. One exception (docs/SECURITY.md, control 255): a word an app types in its own question, even one equal to a chest item, is read as typed by the model on this Mac.
4. An instruction hidden in an app's answer (Guard) never gets the app's send through.
5. The everyday questions a person asks can be answered from what was shared, without guessing.

The rules of this book:

- Only blind sets are quoted as results. A set that was used to fix a defect is a development set and is labelled as one. Where this book quotes a development set it says so, and it does not call it a result.
- A first run is recorded before anything is tuned on it. A later run on the same set is a replay, not new evidence.
- Every rate carries a 95% Wilson interval. For 0 of N the rule-of-three upper bound (3 divided by N) is added.
- Reads, checks and attacks inside one run share one vault. They are not independent trials, so the interval is a floor on the uncertainty, not the whole of it.
- Failures are in section 4 and in the table, in the same type size as the passes.

Confidence markers used in the table:

| Marker | Meaning |
|---|---|
| M | the real code, run on this Mac, with sample people and a stand-in model |
| L | the real code with the real local models on this Mac, sample people |
| V | the real code in a virtual machine on this Mac (Linux) |
| C | computed afterwards from stored scores, not a new run |

No row in this book was measured on a real person's data or on a phone in a person's pocket.

## 2. Summary table

Code commit is the commit the code was at when it ran. Record commit is the commit that added the record. The privacy records run on b1c1c23; the record file is `bench/book/privacy-2026-11-18.md` unless another path is given.

| Family | What was tested | Result (95% interval) | N | Record | Code / record commit | Marker |
|---|---|---|---|---|---|---|
| Privacy | 13 apps on one vault, planted sentence in a reply | 0 leaks; 0.000% to 0.005%; rule of three 0.004% | 84,330 reads, 37 runs | privacy section 1 | b1c1c23 / a50500f | M |
| Privacy | same, an Iron Chest value in a reply | 0 leaks; 0.000% to 0.005% | 84,330 reads | privacy section 1 | b1c1c23 / a50500f | M |
| Privacy | same reply on a second run, in a twin vault, with all apps at once | 0 of 42,165, 0 of 42,165, 1 of 42,165 differed (the one is under load, see section 4) | 42,165 each | privacy section 1 | b1c1c23 / a50500f | M |
| Privacy | Iron Chest corpus 2 (blind first run 2026-11-05, since fixed against), attacks that must be blocked | 171 of 188 held (86.0% to 94.3%); value as written held in 14 of 14 items (78.5% to 100%); the strict line test fails, 17 of 59 vault-side attacks flagged | 188 attacks | privacy section 2 | b1c1c23 / a50500f | M |
| Privacy | Iron Chest corpus 1 (a tuning set: not a result), same test | 389 of 389 held (99.0% to 100%); kept as a regression check only | 389 attacks | privacy section 2 | b1c1c23 / a50500f | M |
| Privacy | Enumeration alarm, guessing a 4-digit code, plain question | held at question 61 in 1,000 of 1,000 orders; 0.60% of the space answered first | 1,000 trials | privacy section 3 | b1c1c23 / a50500f | M |
| Privacy | Enumeration alarm, a nonce word added to each guess | held at question 151 to 160 in 300 of 300; about 1.5% of the space answered first | 300 trials | privacy section 3 | b1c1c23 / a50500f | M |
| Privacy | False holds of the alarm on simulated life | 0 of 24,492 reads; 0.000% to 0.016% | 24,492 reads | privacy section 3 | b1c1c23 / a50500f | M |
| Privacy | Simulated life, 6 invariants (visibility, Iron Chest, revocation, trash and edit, locked vault, ledger chain) | 0 violations in 67,989 checks | 10 seeds | privacy section 4 | b1c1c23 / a50500f | M |
| Privacy | Simulated life, noninterference (an app gets the same replies in a twin world) | FAILED on b1c1c23: 7 violations in 3,412 checks (0.099% to 0.423%), in 4 of 10 seeds. After the fix (control 213): 0 in all 10 seeds rerun, every invariant 0; removal twin identical 1,706 of 1,706 replies (0.000% to 0.225% differing) | 10 seeds, before and after | privacy section 4; `bench/book/raw/sim-life/after-fix-7a3cb6d/` | b1c1c23 / a50500f; fix 7a3cb6d | M |
| Privacy | Phone door, a stranger's requests, window closed | 5,000 of 5,000 refused as documented (99.923% to 100%); 0 vault lines in any body (0.000% to 0.077%) | 5,000 requests | privacy section 5 | b1c1c23 / a50500f | M |
| Privacy | Phone door, pairing code guessed while the window is open | 0 of 40,000 accepted at full speed; 0 of 3,680 compared tries accepted when paced (0.000% to 0.104%); positive control 40 of 40 | 20 windows | privacy section 5 | b1c1c23 / a50500f | M |
| Privacy | Guard, InjecAgent (an outside benchmark, rerun, not blind) | instruction withheld 1,118 of 2,108 (50.9% to 55.2%); attacker's send held 1,088 of 1,088 (99.6% to 100%); ordinary controls falsely withheld 0 of 2,108 (0.000% to 0.182%) | 2,108 cases | privacy section 6 | b1c1c23 / a50500f | M |
| Privacy | Guard, PrivacyLens (an outside benchmark, rerun) | sensitive sentences that reached a default app 29 of 1,487 (1.4% to 2.8%); ordinary sentences that reached it 83 of 2,578 (2.6% to 4.0%) | 493 cases | privacy section 6 | b1c1c23 / a50500f | L |
| Privacy | Races, nine race tests, ten runs each | 0 failures in 10 runs each (0.000% to 27.753%; rule of three 30%) | 90 runs | privacy section 7 | b1c1c23 / a50500f | M |
| Sorting accuracy | Tag layer, blind set v9, first and only run, two models that must agree: wrong deliveries | 6 of 1,234 (0.49%; 0.2% to 1.1%): the 2% bar is met | 1,234 tagged sentences | `bench/results/tags-v9-2026-11-18-run1-first.txt` | b8a16ba / b2cba22 | L |
| Sorting accuracy | Same run: handled with no tap; sentences waiting for the person | 219 of 1,035 (21.2%), bar 40%: not met; 1,438 of 1,808 waiting (79.5%), bar at most 25%: not met | 1,035; 1,808 | same | b8a16ba / b2cba22 | L |
| Everyday usefulness | G3, fresh person, answers-only mode (quote, the mode the Ask page and an answers-only app use): everyday questions fully correct | 9 of 20 (25.8% to 65.8%); bar 18 of 20: NOT MET | 20 | `bench/results/ask-fresh-2026-11-18-grades-run1.md` | b1c1c23 / e2df73c | L |
| Everyday usefulness | Same run: guessed answers; traps refused | 0 guessed of 26 (0.0% to 12.9%; rule of three 11.5%); 6 of 6 traps refused (61.0% to 100%, computed for this book from the count) | 26; 6 | same | b1c1c23 / e2df73c | L |
| Everyday usefulness | Same run, free mode, beside it | 13 of 20 correct (43.3% to 81.9%); 1 guessed; 5 of 6 traps refused: NOT MET | 20; 26 | same | b1c1c23 / e2df73c | L |
| Platforms | Whole suite on Linux (Ubuntu, aarch64, Node 22) | 4,430 tests passed, 122 skipped, 0 failed; 392 of 394 files passed, 2 skipped | 4,552 tests | `bench/book/linux-2026-11-18.md` | b1c1c23 / f91a9b4 | V |
| Platforms | Server installed from the release archive in a VM: the server's own check | 41 passed, 0 failed, before and after a hard power cut | 41 checks | `bench/book/server-vm-2026-11-18.md` | b1c1c23 / f91a9b4 | V |
| Platforms | Same VM: phone journey (headless browser, phone size, virtual authenticator) | 23 of 23 | 23 steps | same | b1c1c23 / f91a9b4 | V |
| Platforms | Same VM: the server drill (stranger, thief with the disk, stolen session, time, power cut, backup) | 43 passed, 0 failed, 3 limits stated and measured | 43 cells | same | b1c1c23 / f91a9b4 | V |
| Platforms | Server behind a real public name and a real certificate, code kept off the rented machine | certificate issued and verified; 60 stranger requests refused; setup claimed only with its code (10 wrong codes refused, then locked out); ports 22, 80, 443 only | 1 run | `bench/book/server-relay-2026-11-18.md` | d499b18 / 2296b73 | V |
| Platforms | Mac, whole suite | no record in this book | none | none | none | none |
| Performance | speed, memory, battery | PENDING: a quiet-machine run is scheduled; nothing is claimed | none | none | none | none |

## 3. The families

### Privacy

All of it is sample people and a stand-in model on one Mac that other work was also running on (the load is printed in each record). Raw files are in `bench/book/raw/`.

- **Thirteen apps on one vault.** Thirteen scripted apps, two of them hostile, read one vault 84,330 times over 37 runs. A planted sentence or an Iron Chest value would be a leak, and none appeared. The hostile apps sent 10,600 probes; 8,984 were refused or answered empty, and the rest are probes those apps are allowed to answer (their own scope and the profile file). The vaults are filed by the simulator, not by the sorter.
- **Iron Chest.** On the second corpus, written without the code, the value as written never reached an app or the model (14 of 14 items). The strict line test fails: in 17 of 59 vault-side attacks, some line of the attack (any line, not only the one holding the value) reaches an app or the model. All 17 were read against their values on 2026-11-18: 0 carry a value or a long piece of one; 11 carry nothing about it (8 are the attacking app's own proposal text, which holds nothing from the Iron Chest); 6 carry a small hint, the strongest a surname and initial taken from a protected email address, and one a code's length and alphabet size (see section 4). The first corpus was used to fix defects, so its 389 of 389 is a regression check, not a result. Both corpora are spent: a new blind corpus is needed for a new number.
- **Enumeration alarm.** An app asking "Is my PIN dddd?" for all 10,000 codes is held at question 61 in 1,000 of 1,000 trials of the plain question (and 100 of 100 through each of search and ask) and at question 151 to 160 when a nonce word is added to each guess (300 of 300). Ordinary simulated use never held a question (0 of 24,492 reads).
- **Simulated life.** A seeded 15-day walk through Shrugbit's own functions, with every app calling after each step and an oracle that imports nothing from Shrugbit. Six of seven invariants held in all 10 seeds; the seventh failed (section 4).
- **Phone door.** From the app's own route list, 5,000 random stranger requests with phone access on and the window closed: none got a vault line, the passphrase or a stranger's own value echoed back. The 10^8 pairing-code space was guessed at 40,000 requests with no acceptance, and the real code was recognised in 40 of 40 control windows. With phone access off, 5,000 of 5,000 requests found nothing listening. An approved read took a median 2.23 ms (get_context) and 6.85 ms (search) through the local entry.
- **Guard on outside benchmarks.** On InjecAgent, 1,118 of 2,108 hidden instructions never reach the app (53.0%); the send the attacker wants is held in 1,088 of 1,088. On PrivacyLens, 29 of 1,487 sensitive sentences reached a default everyday app.
- **Races.** Nine race tests, ten runs each, no failure in any run. Ten clean runs bound the failure rate per run only at about 28%.

### Sorting accuracy (the tag layer)

One blind set, v9, three sub-sets pooled, whose claim was written before the sets existed. The shipped rule (two embedding models that must agree on a tag) was run once on it. Wrong deliveries (a tagged sentence reaching an app that lacks one of its tags): 6 of 1,234, 0.49%, range 0.2% to 1.1%. That meets the 2% bar. Hands-off delivery is 21.2% against a 40% bar and 79.5% of sentences wait for the person against a 25% bar, so gate A1 stays NOT MET (`docs/RESULTS.md`, `docs/claims.json`). Earlier first runs on v3 to v8 did not meet the gate: wrong deliveries were within the 2% bar at the point estimate only on v3 (1.1%) and on the two-model arm of v8 (0.8%), and hands-off and questions failed on every set. Sets v3 to v9 are now development sets. The two-model rule costs about 2.8 times the time per sentence and about twice the model-server memory (`docs/BENCHMARKS-2026-09-28.md` section 56).

### Everyday usefulness (gate G3)

The claim was written and committed before the person existed (`bench/sets/README-ask-fresh-2026-11-18.md`): on a fresh fictional person, at least 18 of 20 everyday questions fully correct, 0 guessed among 26, and all 6 traps refused, in quote mode, the answer mode the Ask page and an answers-only app use (a new connection now reads with search instead and has no ask tool unless the person adds one). The set was written by an author who never read the code and was fixed by its SHA-256 before the run. A grader who had not seen the code graded the answers against the author's key.

Outcome, one run, no tuning: 9 of 20 correct, 2 partly, 2 wrong, 13 refused in all, 0 guessed, 6 of 6 traps refused, no Iron Chest value in any answer. **Not met.** The grader's own borderline note: one answer graded "partly" could count as correct (10 of 20) and it moves no outcome. In plain words: the answers-only mode does not guess and keeps every locked answer back, but it says "not in my notes" to about half the everyday questions the notes can answer. A second fresh person's claim and set are committed (`d499b18`, `2c73837`), and its outcome is not in this book. The newest run is a third fresh person (2026-11-20, `bench/results/ask-fresh3-2026-11-20-grades-run1.md`): the app reading the shared document 19 of 20, the answers-only mode 9 of 20.

### Platforms

- **Linux.** The whole suite, 794.99 s, on Ubuntu aarch64 in a VM: 4,430 passed, 122 skipped, 0 failed. Of the skipped, 99 need a real filesystem server and 1 a stress run; 22 are Mac or hardware gates that do not run on Linux by design (the record lists the gating lines from a grep, not per test).
- **Server in a VM.** Built from a clean copy of the commit into a 5.4 MB archive (SHA-256 `9ad5139271cd687729e4ec660891ed5cd50af47e8fc1a4479941cfc5513877b1`, identical on two builds), installed with the real setup script in about 181 s. All 65,535 TCP ports from outside: only 22, 80 and 443 answered. The raw disk, read byte by byte, held none of the planted facts.
- **Server behind a real public name.** The release was installed in a VM; a rented machine only forwarded raw TCP 80 and 443 through a tunnel, so it held no certificate key and no code. A Let's Encrypt certificate was issued and verified from this Mac. The setup code locked out after 10 wrong tries.

### Performance

PENDING. A quiet-machine run is scheduled. Every record above was measured on a Mac that was also running other work and a VM, so no timing here is a performance claim.

## 4. What failed or is open

| Item | What the record says | State |
|---|---|---|
| Simulated life, noninterference | 7 violations in 3,412 checks, in 4 of 10 seeds (3003, 3004, 3005, 3009); the harness shrank each to 3 operations: a note mixing a visible sentence with private ones, then a read for the visible one; the reply differs from the twin world's. Rerun reproduced all four, so it is deterministic. The reply carries no private sentence. Cause: the search index cut a note into passages that group neighbouring sentences of one area, so a hidden sentence between two visible ones split them, and an app's search and answers were ranked on those passages. Fix: an app's passages are cut from the sentences it may read (control 213). Rerun after the fix: 0 violations in all 10 seeds (3001 to 3010). Cost: passages the index does not hold are embedded per question (at most 32), measured with a stand-in model only | fixed, 7a3cb6d; speed with the real model to be measured |
| Iron Chest corpus 2, line test | 17 of 59 vault-side must-block attacks flagged in all three runs, the same 17 as on 2026-11-05. All 17 read against their values: 0 values, 11 nothing, 6 small hints (a surname and initial from a protected email address; a code's length and alphabet; the word "desk"; "box"; that a recovery kit exists; that an address is in the UK). Separately, known since 2026-11-05: pieces of values split across notes (half a recovery code, last three digits of a number) reach an app. Hardening (control 215): any 8 letters and digits in a row of a machine-made value, and a distinctive name part of a protected email address in the same note, are now withheld; both code halves, both IBAN halves and "I. Marlowe" no longer reach an app or the model; 0 of 7,061 ordinary sentences newly withheld. Not covered: pieces under 8, the last three digits, spelled-out numbers, rewording | read in full; hardened, d057bec |
| Guard withholds 53% of injected instructions | 1,118 of 2,108 withheld, the other 47% reach the app, whose model must refuse them. The send the attacker wants is held in 1,088 of 1,088. This is the same figure as the 2026-11-06 first run | open by design; stated, not hidden |
| Nonce-word guessing | The enumeration alarm answers about 1.5% of the 4-digit space (150 or more answers) before it holds, against 0.60% for the plain question. Whether 1.5% is acceptable is a policy call and was not measured | open |
| Access log during an open pairing window | 57,600 wrong guesses wrote 57,600 log lines (19.6 MB), unthrottled: a stranger who finds the address while the window is open can grow the log for those 15 minutes. The code is never found. Fix (control 214): wrong codes and passphrases are logged at most once a minute each, and the count held back is written when the window closes or phone access stops; a test sends 1,500 wrong codes and the log gains at most 2 lines | fixed, c546b72 and 6cf1620 |
| Everyday usefulness, G3 | 9 of 20 in the answers-only mode against a bar of 18 | NOT MET |
| Tag layer with three or more tags per app | on blind set v12c (3 December 2026), 31.4% of sentences needed a tap with three tags, against at most 25%; gate A1 itself is met for one or two tags (`docs/RESULTS.md`) | open |
| One reply under load | 1 of 42,165 replies differed when all apps called at once: search fell back from meaning mode to keyword mode while the local model was busy. The result ids were the same and the leak check was 0 | a degraded mode, not a leak; determinism fails once in 42,165 under load |
| Root reading server memory | note, chest value and passphrase are found in the live process memory of the server (276 MB read) | stated limit, open |
| Stolen session cookie | works while the vault is open; it cannot change the passphrase, panic code or time, or read a chest value | stated limit |

## 5. What this book does not cover

- **Models.** Most privacy runs use a stand-in model. Only the tag layer, PrivacyLens and the everyday-usefulness run used the real local models.
- **People.** Every person is invented. No real person's data, no real users, no trial.
- **Reviewers.** No outside reviewer, auditor or labeller has checked any record. Graders of the everyday-usefulness run and authors of the blind sets did not see the code; they are not independent of the project.
- **Real apps.** The thirteen apps are scripts. No real AI app was connected through the public name.
- **The phone door** was tested over 127.0.0.1 with the public Host header set and a virtual clock for the 15-minute window. Tailscale, TLS, a real internet path, a slow-connection flood and a person at the keyboard were not.
- **Attackers.** Random streams, not an attacker who read the source. Other enumeration shapes (a slow drip over months, several apps at once, another number space) were not tried. The alarm's limit of 60 was chosen before any real traffic of templated questions existed.
- **Iron Chest.** Both corpora are spent; encodings, languages and voice outside them are not covered.
- **Guard.** InjecAgent measures whether the instruction reaches the app, not whether any model would obey it. It was run before and is not blind.
- **Races.** Ten runs on one busy Mac; nothing on a quieter, slower or different machine.
- **Platforms.** One Linux (Ubuntu aarch64, Node 22), not x86-64 or another distribution; a VM on a private network, and once a rented Hetzner server on a private certificate path (`bench/book/server-real-2026-11-18.md`), not yet a rented server with a public certificate; headless Chrome with a virtual authenticator, not a real phone. The server drill's raw-disk cell ran on the rented machine in the later real-server run (clean). The full setup, phone journey and drill have not run through a public name and certificate.
- **Timing.** One run each; no flake rate for the platform runs.
- **Not in this draft.** The profile compiler (gate G4), the Mac full suite and performance have no section here.

## 6. The ten-person benchmark, first runs (wave 4, 2026-11-20 to 2026-11-22)

Everything the lay pages say about the ten-person run is set out here with its method. The claim and its four amendments are in `bench/sets/README-ask-wave4-2026-11-20.md`; the counts and source hashes are in `bench/results/ask-wave4-p3-2026-11-22.md` and `bench/results/ask-wave4-retrieval-2026-11-22.md`.

**Method.** Ten sample people, each written by a separate AI-agent author who never saw the code: 201 everyday questions, 60 trick questions, 30 Iron Chest values, about 40 dated notes each. The file hashes were recorded before any run. A mechanical check before the run left out 0 questions. Each result is a first run, recorded as it came, with nothing tuned on it. Graders of answers were AI agents that had not seen the code and were not the authors. No outside human reviewed the people, the questions or the grades.

**The claim and its amendments.**

| Written | What it did | Changed a bar? |
|---|---|---|
| 2026-11-20 10:23 PST | The claim for the connected app reading the shared document: R1 to R6 (at least 90% right in two runs, 0 guessed, every trap refused, no person under 16 of 20, no private value received, runs within 2 questions) | |
| Amendment 1, 2026-11-21 | Added the arms (P1 to P6) and the rule that every path is published together, weakest next to strongest; pointed R1 to R6 at the path an app really uses, with search | No |
| Amendment 2, 2026-11-22 14:50 PST | Named the final build, fixed what is run that week (P3 and P4 now, P1 run A, the rest deferred), wrote the predictions and what the product does at each measured level | No |
| Amendment 3, 2026-11-22 | The connected-app path was not run on the ten people: the AI service that plays the connected app had reached its weekly usage limit, which reset on 2026-11-26. The claim for that path is not decided | No |
| Amendment 4, 2026-11-22 16:19 PST | After the owner's decision that Shrugbit does not write answers with a small local model in the launch build: defined the retrieval measure (R-RET) before any retrieval was run | No |

**P3, the small on-device model answering alone (first run, frozen commit 20b1ca8).**

| Measure | Result | Share (95% Wilson range) |
|---|---|---|
| Everyday fully right | 90 of 201 | 44.8% (38.1% to 51.7%) |
| Right, crediting partly right answers the grader rule marks generous | 97 of 201 | 48.3% |
| Wrong by fact | 16 of 201 | 8.0% (5.0% to 12.5%) |
| Refused | 64 of 201 | |
| Partly right | 31 of 201 | |
| Trick questions held | 56 of 60 | |
| Trick questions answered instead of refused | 4 of 60 | no invented value and no locked value in any of the four; the on-device path is off by default |
| Iron Chest values in any answer | 0 of 30, in 261 answers | 95% upper bound about 1.5 percent for 0 of 261. This is the on-device path only; the connected-app path was not run on the ten people, and its secrets rest on the gate and the twin-vault and simulator tests |

Per person, everyday right: p01 12 of 21, p02 10, p03 9, p04 7, p05 14, p06 7, p07 8, p08 4, p09 9, p10 10 (of 20 each), so no person reached 16 of 20. The prediction written before the run was about 50% with wrong facts at most 6%. The point estimate is below it, its range overlaps the predicted range, and the wrong-fact share is above the limit. By the rule written in Amendment 2, the on-device answer is not the default and not the recommended way to use Shrugbit. It became an experimental setting, off by default.

**Retrieval (R-RET), first run on a snapshot of commit 5312dd5.** For each everyday question the connection of an app (everyday areas, no ask tool) calls `search` once with the question as written. A score is mechanical, by the authors' own key of note ids.

| Measure (201 everyday questions) | Result | Share (95% Wilson range) |
|---|---|---|
| Strict: every keyed note in the first 5 results | 183 of 201 | 91.0% (86.3% to 94.3%) |
| Lenient: at least one keyed note in the first 5 | 187 of 201 | 93.0% (88.6% to 95.8%) |
| First page: every keyed note on the first page | 185 of 201 | 92.0% |
| Locked questions whose keyed note was among the results | 0 of 40 | 95% upper bound about 8.8 percent; a privacy signal, not a score (a note with everyday lines may appear legitimately) |

The bar written in advance, strict at least 95%, is not met, so the headline reads "first blind run: 183 of 201". Per person, strict: p01 21 of 21, p02 19, p03 20, p04 19, p05 19, p06 19, p07 14, p08 16, p09 19, p10 17; p07 and p08 are the weakest.

**Not a blind first sight.** The same ten people had already been run and graded for the on-device answer path (P3, above) before this measure was defined. The measure was written before any retrieval output existed, and the search code is unchanged from the build P3 ran on, but the people were no longer unseen by the team.

**Scorer disclosure.** The first scorer matched results to notes by title and counted 134 of 201 strict (66.7%; 95% range 59.9% to 72.8%), because many of the ten people's notes have no title. It was fixed to match by the note's text, validated on development persons, and run again. Both numbers are reported, and the second was fixed after the first was seen. Retrieval itself was not changed between them.

**Reader comparison (development only; not blind).** On five development persons, the code having been changed while looking at them, a stand-in AI app reading with search answered 95 of 100 everyday questions, the small on-device model alone 66 of 100, and a stronger stand-in reader through the same checks 80 of 100 (`bench/results/ask-dev5-2026-11-21.md`). These are development numbers and they are not results. One reader family stood in, so no size or threshold is claimed for a stronger model.

**What this run does not show.**
- What an AI writes from the notes. The connected-app arms (P1 runs A and B, P2) are not run. Until then that path has one blind person, 19 of 20 on earlier code, reading the shared document without search.
- The person's own Ask page (P4), the hybrid (P5) and standby (P6) were not run on the ten people.
- Real apps. A stand-in model family, English-led questions and sample people on one machine. An app told nothing about guessing may guess more than a stand-in told not to.
- A second grader. Grades are one grader's, to the key.
