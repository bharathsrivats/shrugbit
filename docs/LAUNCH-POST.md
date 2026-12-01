# Launch post

Accuracy and benchmarks of record are English; other languages are experimental. Figures from earlier runs, including those on ten sample people, are development data, not the claim; the full scope is at the end.

## Shrugbit decides what an AI may see and hands it the right notes

Many AI apps keep a memory of you on their own servers. Shrugbit keeps yours on your Mac and decides what each app may see.

You tell it about your life once. Each app you connect gets the right notes for the question it asks and nothing more. Each read is written down where you can see it, and one button pauses all apps. The AI you already use writes the answers.

A small model on your Mac can write them too, but that is an experimental switch in Advanced settings, off by default. There is no account, no cloud service of ours and no tracking. The only copy off your Mac is one you choose to keep on a server you rent yourself.

### What it does that you can check

- *The right notes, handed over.* In the English result of record (eight sample people, one run on the build of 26 November 2026), one search with the question as written returned every needed note in its first five results for 158 of 160 questions and a locked note for 0 of 32; three searches fell back to keyword search, against a bar of zero. On an earlier first run on ten sample people, which is development data, the same measure read 183 of 201 everyday questions (91.0%; 95% range 86.3% to 94.3%). The bar we wrote down beforehand was 95%, and it is not met. AI agents that never saw the code wrote those people, and AI agents that had not seen it either did the grading; no outside person reviewed it. The same ten people had already been used for the on-device answer run, and the measure was written before any retrieval was run. A first scorer that matched by title read 66.7% before we fixed it, and we report both.
- *Secrets stayed out of the on-device answers.* None of the 30 Iron Chest values reached any of 261 answers in a blind run of the on-device answer path, which is off by default, and for 0 of 40 questions on locked topics did a search return the keyed note (a signal, not a score). The same run answered 4 of 60 trick questions instead of refusing. The connected-app path was not run on the ten people; there, secrets are held back by the gate and checked by the twin-vault and simulator tests. A reworded secret is a different sentence and can pass, and we say so on the first page.
- *Sorting that holds back.* On a fresh set, 6 of 1,234 tagged sentences (0.49%) reached an app lacking one of their tags, under the 2% bar. The bars for delivering without a tap and for asking too many questions are not met, and we say so.
- *A refusal you can watch.* Open the practice playground in your browser with nothing installed: a sample app asks for something it may not have, and gets nothing. On your own Mac, "See what it can't get" does the same for an app you just connected.

### New in this build

<!--cap:on-device-answers-off:md-->- Shrugbit writes no answers with a small local model unless you turn that on. "On-device answers (experimental)" is a switch in Advanced settings, off by default and off whenever its setting is unreadable; with it off, no connection is offered an ask tool and the Ask page shows the matching notes, best first. The research preset keeps its yes-or-no proof tools and gets no written answers. (`tests/no-local-answers.test.ts`)<!--/cap-->
<!--cap:see-what-it-cant-get:md-->- After you connect an app, one button on the connect sheet runs four test reads through that app's own connection, on your Mac, and shows what it is refused and why. It is you looking, so each read is logged as your rehearsal and is not counted as the app's reads. A read that could not be tried says "Could not try" with its cause, not a refusal. (`tests/connect-rehearsal.test.ts`)<!--/cap-->
<!--cap:first-run-looks-right:md-->- After your first import, Shrugbit shows each everyday area it filled, with a few of your own lines, and asks "Looks right" or "Let me check". One tap files that area's lines as your own placement and every confirmation can be undone. Locked areas, secrets, lines you kept private and lines the sorter is unsure of are not offered, and a request from an app is refused. (`tests/firstrun-confirm.test.ts`)<!--/cap-->
<!--cap:access-log-chained:md-->- The log of what apps read, downloaded and were refused now carries the fingerprint of the line before each entry, like the log of what left your computer. An edited line, a deleted line and a deleted newest line are named on the Ledger page. An older log is not rewritten: the chain starts at a marked line that seals it. In an unencrypted vault the check catches damage and plain edits, not a careful forger, and the Ledger says so. (`tests/access-chain.test.ts`)<!--/cap-->
<!--cap:search-query-chest:md--><!--/cap-->
<!--cap:privacy-report:md-->- A Privacy Report page counts the week: what apps read, what was refused by reason and by area. It holds counts and area names only, with no sentence, title or value from your notes, and it is for the owner, not for an app's key. (`tests/privacy-report.test.ts`)<!--/cap-->
<!--cap:chest-tested-four-ways:md-->- When you add an Iron Chest value, Shrugbit tests it four ways on the page and says plainly which forms it stops and which it does not. The test is not recorded as if anything had left your computer. (`tests/chest-self-check.test.ts`)<!--/cap-->
<!--cap:command-palette:md-->- Cmd-K (Ctrl-K on other keyboards) opens a search over your notes' titles and pages from any page, on your computer, and jumps to the one you pick. (`tests/palette.test.ts`)<!--/cap-->
<!--cap:undo-toasts:md-->- Removing a note, adding one, changing its sharing, moving it to another section or keeping it private shows an Undo for a moment. Ending a connection has no way back and the page says so instead of offering Undo. (`tests/undo-toast.test.ts`)<!--/cap-->

### What it is not yet

It is an alpha with no outside audit. It was tested on sample people, on one Mac, with the suite run once on Linux and the phone door tried once from one iPhone. Windows and Android are not built. The ten-person test of answers written by connected AI apps has not been run. Guard keeps your secrets and closed areas from leaving; it does not stop an AI from following text it reads. The tag layer and the profile compiler have bars they have not met, and the page that lists them is public.

### Try it

The practice playground and the Guard playground run in your browser and can reach nothing. The source, the code that runs the benchmarks and the benchmark log ship with the repository, and `site/proof/index.html` lists each claim with its record and the command that checks it. Some blind sets and raw run records are kept outside the repository and are named by their SHA-256 there.

<details>
<summary><b>Scope of the figures, 2026-11-26</b>: which runs are results and which are development data</summary>

**Scope, 2026-11-26.** Accuracy and benchmarks of record are English, and other languages are experimental. Figures here from runs on ten sample people, on four more and on earlier single people are development data, not the claim.

The English result of record, from a second set of eight sample people, one run on build 8377a709: every needed note in the first five results for 158 of 160 answerable questions, on the first page for 159 of 160, and a locked note returned for 0 of 32 locked questions ([the record](../bench/results/ask-english2-2026-11-26.md)).

The bars written before the run are not all met. Searches that fell back to keyword search: 3; the bar is zero (build 8799c1a7 had 2 on the same set).

A first set of eight sample people is development data: it read 134 of 160 on build e9ee710, against 158 of 160 on build 8799c1a, and its changes question by question were looked at while that fall was repaired.

Reported beside it: on the same second set, build 77e699b8, where the search model on this Mac saw only words from the notes, read 128 of 160 in the top five and 141 of 160 on the first page, and returned a locked note for 0 of 32 locked questions. Having seen those totals only, the maintainer chose the current rule (security control 255).

</details>

<!--sw:filing-receipt--><!--/sw-->
