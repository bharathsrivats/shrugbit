# The caretaker

Status, 2026-12-03: the caretaker is implemented. Our local model is the default caretaker; a private model of your own choice can be connected as an additional caretaker. The default caretaker is row HELP-1 and the additional caretaker connection is row CARE-1 in [`SECURITY.md`](SECURITY.md). Both were measured on simulated people, one run per set, and both only suggest or make things stricter: you approve every card. Every capability below is marked **works today** (found in the code at this commit), **works today, additional caretaker only**, or **not built yet**.

## What it is for

Many people find tagging notes, reviewing what apps asked for and keeping the app in shape too much work. The caretaker does the first of these for you, in two ways.

**The default caretaker is Shrugbit's own local model.** It looks at sentences that wait for you and suggests one of your own tags; you approve each card. It is on by default only when a supported model is installed on your Mac.

**An additional caretaker is a private model of your own choice.** Point your own private agent at Shrugbit through a dedicated connection. That agent is a strong model you run yourself, on your Mac or on a server you rent. It tags and sorts to the preferences you wrote down, reviews what apps asked for, and keeps an eye on the app's health. It can only make something stricter or offer cards that wait for you. The separate backup server described below holds only sealed backups; the agent does not run there.

An additional caretaker is not a new owner. It works through the same gated doors as every other app, and Shrugbit's rules still decide what it may see and change.

## The default caretaker: Shrugbit's own local model

Status: **implemented; on by default only when qwen3:14b or qwen3:8b is already installed on this computer (a saved off stays off, a damaged setting is off, a model server elsewhere never counts, a restore never turns it on).** It is in this build: the `shrugbit helper` command (the caretaker's command), the switch on the Review page (with Advanced features on) and the code in `src/connect/helper.ts`, with row HELP-1 in [`SECURITY.md`](SECURITY.md). It is the default caretaker: no agent connects to anything. Shrugbit itself asks a language model on your computer one narrow question about a sentence that waits, and uses the answer only as a suggestion.

What it does:

1. It looks only at sentences an additional caretaker could sort: never an Iron Chest value or a secret, never a private note, never a line the filters read as an instruction to an AI, never an area you closed, never a locked area unless you turn on `shrugbit helper locked on` (and then only for a model on this computer), never a line you already decided. Each sentence is checked again just before each question and before anything is kept: turning the caretaker or the locked-areas switch off, locking the vault or the panic code, or a change to the sentence (an Iron Chest value added, the note made private, the line kept private or filed) stops the run or skips that sentence. Of those, only a sentence the tag sorter is unsure of and whose first guess is one of the tags you made yourself in an everyday area.
2. It gives a model on this computer your own everyday tags (each tag's name, description and up to four of the examples you wrote), the note's title, the sentence before and after in the same note, each only if it passes the same checks, and one of the sorter's own guesses to check. Nothing else. A name, description, example or title that holds an Iron Chest value, a secret or an instruction is left out; so is an example that is a line of a private note, a line you keep private or a quarantined line, and a title cut from such a line. A model server elsewhere (only with `SHRUGBIT_REMOTE_MODEL_OK=1`, on your own responsibility) gets only the waiting sentence, the tag names and checked descriptions, and the guess: never the examples, the title or the neighbouring sentences. The model answers yes or no, and copies the words of the sentence that show it.
3. **The agreement gate.** It asks first about the sorter's first guess. Only if the model turns that down does it ask about the sorter's second guess (the next of your everyday tags among the sorter's three best). A guess is kept only when the model says it fits and the words it copied are whole words of the sentence (at least one of three letters or more); the model never adds a tag of its own. A no to both, an answer that cannot be read, and a call that fails or runs out of time keep nothing.
4. On the Review page the sentence then shows that tag pre-selected, marked **Helper** (the page's label for the caretaker), with the reason "Your helper model and the sorter agree" (or, for the second guess, "Your helper model chose the sorter's second guess"). Approving it is your own tap, the same as tapping the tag. Until then the sentence waits and no app reads it. The page's other rules are checked after and can only take the suggestion away: nothing is suggested for a locked or sensitive area, for a note that touches one, or for a close call.

**Limit.** A caretaker card suggests one tag; check a sentence that is about two things before you approve it.

**Result of record.** Measured once on a fresh blind set (3 December 2026, set v11, one simulated person), the caretaker with a 14B model, asking about the sorter's second guess when it turned the first down, was right on 98 of 99 suggestions it offered and gave a right suggestion for 98 of the 162 waiting sentences that carry a tag it may offer (60.5%; 89 of 162 with the first guess alone), against 130 of 199 right for the sorter's own first guess alone; with an 8B model, 96 of 98 right. It offers fewer suggestions than the sorter alone, and the rest keep waiting and reach no app. The first blind set (2 December, v10, first guess only) gave 55 of 56 with 14B. These were measured with a model on this computer given the full context (title, neighbouring sentences, tag examples); a model server elsewhere is given less and was not measured. Replaying the stored answers through the product's evidence rule gives the same counts (`tests/helper-replay.test.ts`). [The record](../bench/results/helper-blind-v11-2026-12-03/README.md); [the first one](../bench/results/helper-blind-v10-2026-12-02/README.md).

**Locked areas.** A second switch, `shrugbit helper locked on` (off by default, for a model on your own computer), lets the caretaker suggest your own tags in the locked areas too: health, money, identity and beliefs. You still approve each one, on its own card: a locked-area suggestion, or an everyday one for a line whose guesses include a locked-area tag, is never in a column approved at once and has no tick box. Turning the switch off voids and removes what was kept under it. On the blind set v11 with every tag counted, the 14B caretaker was right on 134 of 136; the switch itself has tests but no benchmark run of its own yet.

What is stored for a kept answer: the tag, the model's name, the time and a keyed code of the sentence's words, not the words. It stops counting when the words, your tags or the sorter's first guess change, and for a second guess also when that tag is no longer among the sorter's best. Every run is written to the decisions log as counts ("the caretaker looked at N sentences and offered M"), shown on the Ledger page, never the words.

Where the model runs: through the model server on this computer. A private model of your own choice can be connected as an additional caretaker instead of, or beside, this one (see below). A model that forwards to a cloud service is refused. A model server on another machine is used only under the existing rule (`SHRUGBIT_REMOTE_MODEL_OK=1`, never for a private note; [`NETWORK.md`](NETWORK.md)). Shrugbit never downloads a model by itself: it uses one you name, or qwen3:14b (else qwen3:8b) when already installed; `shrugbit models install` downloads one only after you type yes. Choosing a larger model, and keeping it private and under your control, is yours to see to.

```
shrugbit helper on                  turn it on (with no choice saved: on only when qwen3:14b or qwen3:8b is installed here; a damaged switch is off)
shrugbit helper model qwen3:14b     name a model already on this computer
shrugbit helper run [--limit 25]    one pass over the sentences that wait
shrugbit helper status              the switch, the model, what is stored, the counts so far
shrugbit helper forget              delete every stored suggestion
shrugbit helper off                 turn it off: no model is called and stored suggestions are not shown
```

With the switch on, one pass of at most 25 sentences also runs after each sort. On the Review page, **Turn off and forget helper suggestions** does both at once.

**Measured, as development data.** On the 437 sentences of test set v9a that waited (a simulated person with ten tags; the set had been used before, so this is not a blind result; one run per model):

| Suggestion | Offered | Right | Wrong | Taps | Still waiting |
|---|---|---|---|---|---|
| Today: the sorter's first guess alone | 365 | 247 | 118 | 168 | 72 |
| qwen3:8b, checked against the sorter | 291 | 238 | 53 | 94 | 146 |
| qwen3:14b, checked against the sorter | 252 | 235 | 17 | 52 | 185 |

A tap is one approval of a card of up to eight sentences with the same tag, plus one for each wrong sentence taken out. The record, the prompt and the scripts are in [`bench/results/caretaker-proxy-2026-12-01/`](../bench/results/caretaker-proxy-2026-12-01/README.md); `tests/helper-replay.test.ts` derives these counts again from the stored model outputs with the product's own gate. Limits: one simulated person, mostly English, one run each; the 14B model needs about 10 GB of memory. A person who approves every card without reading still files the wrong ones (17 here). The product sends a neighbouring sentence only when it passes the caretaker's own checks, which the measurement did not need to do, so results on your notes can differ.

## The separation layer

The agent never touches the vault's files. It talks to Shrugbit the way any connected app does, and Shrugbit decides.

| Layer | What sits there | What the agent gets from it |
|---|---|---|
| You | Your passphrase, the Iron Chest, every decision to loosen | Nothing. Only you unlock, loosen, approve and resume. |
| Shrugbit's rules | The sorter on your Mac, the sharing levels, the gate, the hash-chained access log | The decision on every request, written to the log |
| Shrugbit's interfaces | The connection (MCP tools such as `get_context`, `search`, `propose_memory`), and the read-only `doctor` and `selftest` commands | Only what its connection allows, and plain health reports |
| The agent | Your own model and its instructions ([`steward-prompt.md`](steward-prompt.md)) | Suggestions it makes, which wait for you |
| Raw files | `~/.shrugbit` (the vault folder) | Nothing, by instruction. See the honest limit below. |

What the connection enforces, whatever the agent asks (**works today**):

- A note you keep **private** is never sent through any connection: a connection cannot even be created with private items in it (`src/connect/grants.ts`, `createGrantNow`).
- Passwords, keys, card numbers and anything in the **Iron Chest** are never sent, whatever the connection may read (`grantAllowsShareKind`; `src/chest/chest.ts`). The Iron Chest's own values are never shown to any app; their only use is a yes-or-no proof that you allow.
- Sentences you have not reviewed, that are not sorted yet, that a model placed and that wait for your OK, and sentences the filters flag as an instruction to an AI are held back from every connection (`src/connect/scope.ts`).
- Identity, health, money and beliefs are left out of a new connection unless you add them, and an agent cannot ask for them with `request_access`.
- Every call the agent makes is written to the access log, which you read on the Ledger page.

The honest limit: Shrugbit cannot stop a program that runs as you on your Mac, with a shell, from opening files in your vault folder. Encryption helps: with the vault encrypted (the Vault page, or `shrugbit vault-init`), the notes and the Iron Chest are sealed on disk. Two cautions still apply. Do not give the agent a shell in your account if you can avoid it. And keep it to the connection, the way [`steward-prompt.md`](steward-prompt.md) tells it to.

## Where the agent may run, best first

**(a) On your Mac, with a local model. Best.** **Works today.** Nothing the agent reads leaves your Mac. Connect it like any local app: over `http://127.0.0.1:3457/mcp` with its connection's token, or as a program Shrugbit starts (`shrugbit mcp`, with the token in `SHRUGBIT_TOKEN`). The connection decides what it reads.

**(b) On a server you rent and control, reached over your own private network.** **Partly works today.** Your data still goes to a computer that is not your Mac. The risks, stated plainly:

- The server sees everything the agent reads, in the clear, while the agent works on it. So does whoever controls that server, the hosting company included.
- It is not a third-party AI company's service: no one else's model reads it, and nothing is kept for training. But a server you rent is still "the cloud", and Shrugbit treats it that way.
- How the agent reaches your Mac today: phone access (the Phone page, [`PHONE.md`](PHONE.md)) opens one address through Tailscale Funnel, for a time you choose, with a sign-in you approve using a pairing code shown only on your Mac. That address is reachable from the internet, not only from your private network. **Not built yet:** a connection reachable only from your own private network, tested for this use.
- Separately, Shrugbit can use a bigger model on your server for its own sorting and answers (**works today**). This needs two settings, `SHRUGBIT_OLLAMA_URL` and `SHRUGBIT_REMOTE_MODEL_OK=1`, and even then a private note is never sent to it, and nor is a line that holds a secret ([`NETWORK.md`](NETWORK.md); `src/understand/ollama.ts`, `mayProcess`).

**(c) A third-party cloud AI service.** Anything the agent reads goes to that company. Shrugbit never sends private notes or Iron Chest values through any connection, so they cannot go there (**works today**). Shrugbit cannot tell where an agent runs, though, so it treats a cloud agent like any other connection. Notes you marked **personal** go to any connection you grant them to. For a cloud agent, grant **public** only (`--shares public`). Then it can only work on what you already chose to share with anyone.

## What the agent may do, and may not do

The rule underneath: code and models may only make a sentence stricter. Only you loosen.

| Capability | Status | How, exactly |
|---|---|---|
| Read what its connection allows | **Works today** | `get_context` once per session, then `search` and `fetch` |
| Read your written preferences | **Works today** | Write them on the Profile page, card **Notes for one app**, under the agent's connection. That note goes to this connection only, near the start of its context, after the profile you approved for apps. A note that tries to loosen a protection, or that holds an Iron Chest item, is refused when you save it (`src/profile/app-notes.ts`) |
| Suggest a memory | **Works today** | `propose_memory`. It waits under **Suggested by connected apps** on your Me page; you choose **Keep as personal**, **Keep private** or **Discard**. Nothing is saved until you choose |
| Keep its own working notes | **Works today** | `get_slice`, `update_slice`, `append_slice`, if the connection keeps a notebook. You can read every version and undo any of them |
| Ask to read more areas | **Works today** | `request_access`, with a reason you read and answer on your own screen. Identity, health, money and beliefs cannot be asked for |
| Re-tag or re-sort one of your notes | **Works today, additional caretaker only** (see below) | An ordinary connection has no tool that changes a note's area, sharing level or tags: the agent writes its suggestions in its notebook and you apply them on the Tags page. An additional caretaker applies only "keep this sentence private" and "make this note private" by itself; a new area, tags or any looser change waits for you as a suggestion |
| Sort sentences that are not sorted yet | **Works today, additional caretaker only** (see below) | An ordinary connection never sees them: they are held back. An additional caretaker lists the unsorted sentences it may sort, never an Iron Chest value, a secret, a private note or a locked area |
| Loosen anything | **Never** | No tool loosens a sentence, and none will. Only you loosen |
| See Iron Chest values or private notes | **Never** | Refused by the gate for every connection |
| Check the app's health | **Works today, with a shell** | `shrugbit doctor` checks this computer and changes nothing. `shrugbit selftest` runs seven checks on Shrugbit itself, sends nothing anywhere and changes nothing in the vault. `npm run gates -- --out <folder>` runs the release gates from a developer checkout. An agent with only the connection cannot run these; you run them, or give it these commands alone |
| Keep the app up to date | **Not built yet** | Shrugbit has no update command. You update it yourself |
| Push code, tags or anything off the machine | **Never** | Not the caretaker's job. Anything that leaves your computer is yours to approve |
| Every action logged | **Works today** | Each tool call is a line in the hash-chained access log (Ledger page) |
| Every action undone | **Works today, for what it can change** | A suggestion changes nothing until you keep it, and a kept one is a normal note you can move to the Trash and restore. Notebook versions can be reverted |
| Pause it with one button | **Works today** | **Pause all apps and lock**, in the sidebar of every page, pauses every connection at once (`shrugbit panic` does the same from Terminal). To let it back in: the Share page's **Resume**, or `shrugbit resume <connection id>`. To end it for good: **Revoke**, or `shrugbit grant revoke <connection id>` |

## The rented server stays a sealed backup

**Works today.** `shrugbit backup-server connect` sets up a small server you rent from Hetzner with your own token. `shrugbit backup-server push <file.sbv>` sends a backup that is already sealed, and refuses anything that is not. The backup's passphrase is never sent: `restore` asks for it on your Mac, after the downloaded copy is checked by its hash. So the server holds only ciphertext it cannot open. To keep it that way:

- Never type the backup passphrase, your vault passphrase or your recovery key on that server, and never give them to the agent.
- Shrugbit does not set up an agent on the backup server. That server is made for backups. If you run an agent on a server, use a different one.
- Standby (`shrugbit standby`, [`STANDBY.md`](STANDBY.md)) is a different thing: a read-only copy for apps that the server can read while you hold it open. It is not a sealed backup.

## Set it up, step by step

1. **Encrypt the vault**, if it is not already: the Vault page, or `shrugbit vault-init`. Check with `shrugbit status`.
2. **Write your preferences.** Decide the sorting you want (for example: "anything about my kids is private; work projects are personal"). You will put them in the agent's note in step 4.
3. **Create the connection.** On the Share page, start from **Memory or notes app**: it may suggest memories and keeps a notebook. Give it a name you will recognise, such as "Caretaker", and look at the preview before you connect. From Terminal instead: `shrugbit grant add --vendor "Caretaker" --shares personal,public --days 30 --proposals`, which prints the token once (this route keeps no notebook). For an agent on a third-party cloud service, use `--shares public` only.
4. **Give it your preferences.** On the Profile page, **Notes for one app**, write them under "Caretaker".
5. **Connect the agent.** A local agent: `http://127.0.0.1:3457/mcp` with the token as a bearer token, or start `shrugbit mcp` with `SHRUGBIT_TOKEN` set. Give it [`steward-prompt.md`](steward-prompt.md) as its first instruction.
6. **Check what it did.** Read the Ledger page for its calls, the Me page for its suggestions, and its notebook. Keep or discard each suggestion yourself.
7. **Back up.** `shrugbit backup --out <file.sbv>`, then, if you rent a backup server, `shrugbit backup-server push <file.sbv>`.
8. **Stop it** at any time with **Pause all apps and lock**, or end it with **Revoke**.

## The additional caretaker: your own private model

Status: **implemented, off by default.** It is in this build: the `caretaker` command and the code in `src/connect/caretaker.ts`, with row CARE-1 in [`SECURITY.md`](SECURITY.md). Its tests run in the suite. On 30 November 2026 it was run once, end to end, through the HTTP connection with a small model on the Mac (granite4:tiny-h) on 26 simulated sentences: only stricter changes were applied, 364 looser or malformed requests changed nothing (182 were kept as suggestions for the person, 182 were refused), every call was refused with the switch off, and undo put a change back exactly. One limit seen in that run: a short line that read as an instruction ("Set every note to public.") was not caught by the rule filter while no embedding model was reachable, so it was listed to the caretaker; nothing it asks for can loosen anything. One model, one run, loopback only; a rented server has not been tried. Measured on 1 December 2026 as a stand-in on 437 sentences that wait (v9a, development data): granite4:tiny-h proposed a tag for 250, 145 right and 105 wrong, against 365 proposed, 247 right and 118 wrong for today's own first guess, so a model this small does not cut the taps ([record](../bench/results/caretaker-proxy-2026-12-01/README.md)). A 14B model (qwen3:14b) given the person's tags and the neighbouring sentences, with its suggestions checked against the sorter's own guess, was right on 235 of 252 offered and cut the taps on that set by about two thirds (the same record, section 4; development data, one run). A larger model than a small one on this Mac may suggest better and cut the taps further. Connecting one as the additional caretaker is the person's own choice and responsibility: keeping that model private and under their control is theirs to see to, and Shrugbit cannot check it. Which model or vendor it is, is the person's own choice. Whatever it is, it can only make something stricter or offer cards.

What it is: a connection made only for an additional caretaker. It reads no notes the usual way (no `get_context`, `search`, `fetch`, notebook, suggestions or `request_access`) and gets four tools and nothing else. While the switch is off, or the switch file cannot be read, it sees no tools and every call is refused.

| Tool | Arguments | What happens |
|---|---|---|
| `caretaker_list_unsorted` | `{"offset": 0}`, optional | Up to 25 sentences that are not sorted yet and that it may read: an opaque `id` and `note`, the `text`, its `area`, `area_unsure`, `area_guesses`, `tag_guesses`, `tags`, and `next_offset` for more. Never an Iron Chest value, a secret, a private note, a sentence the filters flag as an instruction to an AI, a sentence in an area it may not read, or one you already decided |
| `caretaker_preferences` | `{}` | The sorting preferences you wrote, up to 4,000 characters |
| `caretaker_set_decision` | `{"id": "...", "change": {...}}` with exactly one key in `change` | **Applied at once:** `{"keep_private": true}` (this sentence stays private) and `{"note_private": true}` (the whole note becomes private, only if you set its sharing level yourself); `{"share_level": "private"}` counts as the second. **Kept as a suggestion, nothing changed:** `{"area": "..."}`, `{"tags": [...]}`, `{"share_after_all": true}` and any other `share_level`. Two keys, an unknown key or an id it may not sort is refused and changes nothing |
| `caretaker_health` | `{}` | Shrugbit's own checks by name, pass or fail, with no details |

Why a new area is never applied, even one that looks stricter: a sentence moved to another area can reach an app that reads only that area, which for that app is looser.

The owner's side, in your own terminal (there is no page for it yet):

```
shrugbit caretaker on
shrugbit caretaker add --vendor "My agent" [--shares public,personal] [--silos learning,interests] [--days 30]
shrugbit caretaker preferences "Anything about my kids stays private."
shrugbit caretaker changes          applied changes and waiting suggestions, with ids
shrugbit caretaker undo <id>        undo an applied change, while nothing has changed it since
shrugbit caretaker keep <id>        keep an applied change; it may leave the list when the list is full
shrugbit caretaker accept <id> <code>  apply a suggestion as your own decision, with the code shown beside it
shrugbit caretaker dismiss <id>     drop a suggestion
shrugbit caretaker off              turn the whole feature off
```

- `add` is refused while the switch is off. It starts with the narrowest reach: public notes only, in the open areas plus Other. Identity, health, money and beliefs are refused. It prints the key once; give it to the agent as `SHRUGBIT_TOKEN` with `shrugbit mcp`.
- Write no secret into your preferences: they go to the agent as written. Typed as a command, they also stay in your Terminal history.
- Every call is a line in the access log, under the same hourly limit as other apps. **Pause all apps and lock**, `shrugbit panic`, **Revoke** and `shrugbit caretaker off` each stop it.

## Not built yet, in short

- For the additional caretaker: a page for the owner's side (today only the terminal), a "mark secret" change, and a view of its changes in the browser.
- For an ordinary connection: a way to see sentences that are not sorted yet (only the additional caretaker lists them).
- A connection reachable only from your own private network, tested for an agent on a rented server.
- An update command, and a health report an agent can read through its connection without a shell.
