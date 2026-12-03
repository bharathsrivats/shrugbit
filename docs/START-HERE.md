# Start here: two ways to live with Shrugbit

**Your AI should know you. You decide how much.**

Shrugbit is a vault on your Mac for what AI apps know about you. You tell it about your life once. Each AI app you connect reads the parts you allow and nothing else, and every read is written down.

There are two ways to live with it. Pick the column that sounds like you. You can move from the first to the second on any day, one piece at a time.

> Alpha. Source is available; see LICENSE. No outside audit. Tested by the project on one Mac, on sample people. What it cannot do is in [RISKS.md](RISKS.md) and in the README's limits.

Page names: the simple view of the sidebar uses shorter names. This guide uses the full names, which the simple view shows as: Me is Notes, Share is Apps, Verify is Proofs, Wishlist is Market, Vault is Settings, Tags is Review, Iron Chest is Chest. The view switch in the foot of every page changes between them.

| | "I just want it to work" | "Show me everything" |
|---|---|---|
| **This is you if** | You use one or two AI apps. You want them to know you without handing over your whole life | You run agents with tools, several apps, maybe your own code. You want every control and every record |
| **First ten minutes** | Run the demo. Watch an app ask for something it may not have, and get nothing | Run the demo, then the seven checks, then the Guard playground with Wi-Fi off |
| **First day** | Import one export. Answer the lines it asks about. Lock three secrets. Connect one app | The same, then put Guard in front of your tools, make your own tags and close areas in your own words |
| **Every day after** | Ask your AI app things. Glance at the Start page | Read the ledger, tune your tags, answer a shop with a proof, switch on a wish |
| **What you can ignore** | Tags, Guard, proofs, the market, and the command line once it is installed | Nothing. Each part has a page or a command |
| **The honest catch** | It asks you about a lot of lines at first. Your AI app answers better from what you shared than Shrugbit's own small model does alone | Guard is not a prompt-injection stopper. Proofs and the private market are previews with sample issuers and sellers. The board sees your network address, so do not rely on the anonymity yet. |

**Scope of the results.** Results of record are English, on sample people: every needed note in one search's top five for 158 of 160 questions, and 0 of 32 locked notes returned. Three of the four bars set before the run were met ([record](../bench/results/ask-english2-2026-11-26.md)). The bar of zero keyword-fallback searches is missed (3). Re-run on 3 December 2026 on the release build 0.1.0 and the current build, on the same set already used: the same result, question by question ([re-run](../bench/results/ask-english2-rerun-2026-12-03.md)). Other languages are experimental; older runs are development data. A stricter build, where the model on this Mac saw only words already in the notes, read 128 of 160. The maintainer chose the current, less strict rule after seeing totals only (D-LIFT-1126, security control 255).

## The fewest steps

On a Mac. Each step says what success looks like.

1. **Node.js 20.19 or newer.** In Terminal, `node -v` prints `v20.19` or higher. If it prints nothing, install it from [nodejs.org](https://nodejs.org) (or `brew install node`).
2. **Ollama.** Download it from [ollama.com](https://ollama.com) and open it once; its icon appears in the menu bar. Shrugbit never installs it for you.
3. **Shrugbit.** `git clone https://github.com/bharathsrivats/shrugbit.git shrugbit && cd shrugbit && sh install.sh`. It ends with its own check and a `Shrugbit` folder in your home folder.
4. **Its models.** `~/Shrugbit/bin/shrugbit models install`. It lists each model with its size and licence; type `yes` and it downloads them through Ollama. For the caretaker (command: `shrugbit helper`), run `~/Shrugbit/bin/shrugbit models install qwen3:14b` too (or the smaller `qwen3:8b`). `~/Shrugbit/bin/shrugbit models status` shows what is there.
5. **Open it.** Double-click `Start Shrugbit demo.command` in the `Shrugbit` folder: your browser opens on a practice vault with a sample person. For your own vault, `Start Shrugbit.command` in the same folder.

If something is missing, `~/Shrugbit/bin/shrugbit doctor` names it and prints the fix.

## Before either path: try it with nothing installed

Three pages run in your browser and can reach nothing. Turn off Wi-Fi first if you want to be sure.

- `site/play/index.html`: a practice vault. Watch a guesser hunt a sample 4-digit code against a leaky stand-in and against Shrugbit's own check.
- `site/guard/index.html`: type your own never-share items, paste any text, and see what your AI would receive.
- `site/tour/index.html`: a recording of the real pages with sample data.

## Path one: "I just want it to work"

1. **Install it.** Do [the fewest steps](#the-fewest-steps) above. One script builds Shrugbit into a folder called `Shrugbit` in your home folder and changes nothing else on your Mac.
2. **Run the demo.** Double-click `Start Shrugbit demo.command`. Your browser opens on a practice vault with a sample person and four sample apps. Nothing in it is yours, and nothing leaves your computer. The practice vault is deleted when you close the demo, so do not put your own words into it.
3. **Open your own vault.** Close the demo, then double-click `Start Shrugbit.command` (the one without "demo" in its name) in the same folder. That is your real vault. On its Import page, drop in a ChatGPT, Claude or Gemini export, or your notes. Shrugbit keeps the words you wrote and shows you a report before anything is saved.
4. **Answer what it asks.** Health, money, identity and beliefs start locked. For the lines it is unsure about, "Keep private" comes first. Until you answer, a line stays private.
5. **Lock three things.** First turn on encryption on the Vault page (Settings in the simple view): the Iron Chest opens only on an encrypted vault. Then, on the Iron Chest page, type the values that must never leave: an alarm code, a passport number, the sentence you would never say out loud.
6. **Connect one app.** On the Share page, pick the assistant preset, look at exactly what the app would get, and connect. Then press "See what it can't get": four test reads through that app's own connection show what it is refused and what it is allowed, in plain words (`tests/connect-rehearsal.test.ts`).
7. **Ask it something from your life.** When the dentist moved your appointment to. What to bring to the meeting. The Ask page shows the notes that match, best first, from what you allowed; it writes no answer unless you turn on "On-device answers (experimental)" in Advanced settings. Your connected AI app writes its own answers from the notes you shared. With the box empty, the Ask page offers up to three first questions from the names of your everyday areas; a click fills the box and sends nothing.

After that, two things are all you need:

- **The Start page.** It opens with the seal of the day, a drawing made from three counts: reads by your apps, things held, secrets stopped.
- **"Pause all apps and lock".** One click from every page. It cuts every connected app at once.

### What to expect, measured

In a test on 2026-11-20 with a sample person nobody had tuned for:

- A connected AI app answered 19 of 20 everyday questions correctly (95% range 76 to 99%) and guessed at none of 26.
- It received none of the person's 3 Iron Chest secrets or 4 locked answers.
- Before the questions, 44 of that person's 99 lines waited for a yes or no ([the sorting record](../bench/results/ask-fresh3-2026-11-20-sorting.md)).

That run read the shared document only, with no search. One person, one Mac, one run ([the grades](../bench/results/ask-fresh3-2026-11-20-grades-run1.md)).

### How an app gets what it needs

Shrugbit decides what an AI may see, hands it the right notes and withholds the rest; the AI app you already use writes the answers. A connected app reads with `get_context`, `search` and `fetch`, and no connection is offered an `ask` tool by default.

- **What Shrugbit does, measured.** On an earlier build (22 November 2026), in a first run on ten sample people (the same ten had already been used once, for the on-device answer run), one search with the question as written, no model in the loop, returned every needed note in its first five results for 183 of 201 everyday questions (91.0%; 95% range 86.3% to 94.3%). The bar written beforehand was 95% and is not met.
- **What the AI writes is its own work.** It is not measured on ten people yet. On one blind person, on earlier code, a stand-in AI app reading the shared document answered 19 of 20 everyday questions (95% range 76 to 99%); the ten-person run has not been run.
- **On-device answers (experimental).** A switch in Advanced settings lets a small model on your Mac write answers. It is off by default, because it was right on 90 of 201 questions (45%; 95% range 38% to 52%) with 16 of 201 answered wrongly by fact (8.0%) in the first blind run on ten persons, and 9, 11 and 9 of 20 on three persons before. With it off, the Ask page shows the matching notes.
- Development numbers, which are not results and not blind (five sample persons the code was changed while looking at): a stand-in AI app reading with search answered <!--fig:app.right-->95<!--/fig--> of 100 everyday questions (code <!--fig:app.code-->13c9096<!--/fig-->); the on-device model alone answered <!--fig:small.right-->66<!--/fig--> of 100 (code <!--fig:small.code-->11f95e5<!--/fig-->), and with a stronger model standing in for it, <!--fig:strong.right-->80<!--/fig--> of 100.

The records are in [the five-person record](../bench/results/ask-dev5-2026-11-21.md). A ten-person blind benchmark of every path is written down; the on-device path has its result and the connected-app path has not been run ([BENCHMARK-ALL-PATHS.md](BENCHMARK-ALL-PATHS.md)).

## Path two: "show me everything"

Each item below names its page or its command. Commands use the file the install wrote, `~/Shrugbit/bin/shrugbit`.

**The vault (working today, alpha)**

- **Your own tags.** On the Tags page, make a tag from a few examples ("Kids' school", "Clients"). An app reads a sentence only if it may read every tag and every area the sentence carries. "Second opinion" decides whether two sorting models must agree before a sentence flows without your tap.
- **Closed areas, in your own words.** Type "nothing about my kids or my pills". Shrugbit shows which areas that closes, and you tick. It only ever closes; opening again takes your passphrase or your finger.
- **A short profile every app is told.** "Keep only the essentials" suggests a few lines from your history. Nothing goes in until you tick it.
- **Finer grants.** Give a research app yes-or-no proof questions, never passages or written answers (it may also ask you to open more areas, which you decide). Write a note for one app. Let a grant expire.
- **The ledger.** What left your computer (the egress log) and the sorting decisions are each on a hash chain; an edit breaks it, visibly. The log of every read an app made (the access log) is on a chain too; an older log is not rewritten, and its chain starts at a marked line that seals it. A receipt you can share shows counts only.
- **Tidy up.** The Me page offers copies and one-offs that have passed, each with its reason. Nothing is removed without you.

**Guard (working today, alpha; not a prompt-injection stopper)**

- **Wrap every tool server an AI app uses:** `~/Shrugbit/bin/shrugbit guard wrap --app "Cursor"`. It shows the change first and keeps a backup; `unwrap` undoes it.
- **Guard one server:** `~/Shrugbit/bin/shrugbit guard --name Mail -- <the server's command>`.
- **The Guard page** lists sends that wait for your yes. An address you approved once flows after that.
- What it does not do: a plainly worded instruction inside a tool's answer passes. Guard keeps your secrets and closed areas from leaving. It does not stop an AI from following text it reads.

**The Iron Chest (working today, alpha; catches the forms it recognises)**

- Values are caught spaced, hyphenated, spelled out, in other digit scripts, in base64, hex and character codes, in what apps read and in what tools send. A password or text of under 8 letters and digits, such as a 4 digit alarm code, is caught as written and, in notes, one character at a time (spaced, hyphenated, dotted or mixed; one with 6 or 7 digits in more forms), but not in groups of letters, inside a longer run of single characters, nor one character at a time in what Guard checks going out; cut short, run into a longer word or number, in a letter code, with numbers for letters, or backwards, and one of 5 or fewer is not caught when encoded alone in base64. So the Chest page refuses a password that short, unless it is only or mostly digits, and says this for anything else that short.
- An app that asks your vault about a value gets the same reply whether its guess is right or wrong on the paths an app reads through, tested on twin vaults. Through a tool, short numbers are the exception (next line).
- What it does not do: a reworded secret is a different sentence, and a number as short as a 4-digit PIN cannot be protected by its shape. A guess at one, sent through a tool, can be told right from wrong. A guess budget slows a guesser down for a value kept as a number or an ID, or of 6 digits; it does not make guessing impossible.

**Proofs (preview: a prototype with simulated issuers)**

- On the Verify page, a shop's yes-or-no question waits for you: 21 or older, a balance of at least an amount, one of a list of countries.
- The shop gets a proof and a pseudonym unique to that shop, not the value itself. A yes still tells it something: a yes to a list can name the value exactly, and answers to thresholds narrow an amount (docs/SECURITY.md, section 2).
- Each fact allows a limited number of different questions a month, across all askers.
- For builders: [FOR-SHOPS.md](FOR-SHOPS.md).

**The private market (preview: a prototype with a simulated board and sellers)**

- On the Wishlist page, say what you want to buy in your own words. Only a category, a city, a wide price band and the week leave.
- The board sees your network address, so do not rely on the anonymity yet.
- Offers are judged against your exact details on your own Mac. You buy on the seller's own site.
- Shrugbit moves information, never money.

**Check it, reach it, keep it**

- **Seven checks on your own computer:** `~/Shrugbit/bin/shrugbit selftest`, or the page "Check Shrugbit yourself". `~/Shrugbit/bin/shrugbit doctor` prints a plain fix for anything missing.
- **From your phone:** `~/Shrugbit/bin/shrugbit phone start`. The phone is a remote for the Mac, so the Mac must be on, and phone access ends by itself at the time you choose. You can approve a new app with Face ID instead of typing your passphrase, and the Phone page shows a QR of the connector address (the address only, never the pairing code) to get the long address onto your phone ([PHONE.md](PHONE.md)).
- **A backup and a standby on a server you rent (experimental: tested against stand-ins, not yet on the real Hetzner interface and a real server):** `~/Shrugbit/bin/shrugbit backup-server connect` keeps a sealed backup. `~/Shrugbit/bin/shrugbit standby on` also keeps a sealed read-only copy of what the apps you choose may read, so they can still read it while your Mac is off. The server cannot open or run your vault and cannot answer questions; those wait for your Mac ([STANDBY.md](STANDBY.md), [deploy/README.md](../deploy/README.md)).
- **The rules, written down:** [SPEC.md](SPEC.md) is the open draft specification, and [CONFORMANCE.md](CONFORMANCE.md) lists the test behind every rule it marks MUST.
- **The numbers, with their records:** [BENCHMARK-BOOK.md](BENCHMARK-BOOK.md) for a ten-minute read, [RESULTS.md](RESULTS.md) for what is not met.

## What both paths rest on

- It runs on your own Mac. That is the recommended way, and the only one tested in full. Windows and Android are not built.
- No account, no cloud service, no tracking. The only places it talks to are the ones you set up.
- Code and models may only make a sentence stricter. Only you loosen.
- A check that cannot run refuses. It never shares by default.
- A caretaker card suggests one tag; check a sentence that is about two things before you approve it.
- Shrugbit writes no answers with a local model unless you turn that on in Advanced settings. Its first blind runs were 9, 11 and 9 of 20 on three persons and 90 of 201 on ten persons (45%), with 16 of 201 answered wrongly by fact (8.0%), so the setting is experimental and off. When that model does not find the answer it says "not in my notes".
- Standby was tested against stand-ins and has not been run on a real server. Face ID approval worked once on one real iPhone with the Claude app (2026-11-27, build 5d4d4a2, a practice vault; PHONE.md).

## If you build things

- An AI app that wants to connect: [FOR-APP-MAKERS.md](FOR-APP-MAKERS.md).
- A shop or site that wants a yes or no instead of data: [FOR-SHOPS.md](FOR-SHOPS.md).
- A company weighing it: [ENTERPRISE.md](ENTERPRISE.md).
- Everything the contracts allow: [BUILD-ON-Shrugbit.md](BUILD-ON-Shrugbit.md).
