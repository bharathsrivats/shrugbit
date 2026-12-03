# For AI app makers: what connecting to Shrugbit gets you, and how to ask for more

**Your app can know its user from the first message, without holding their life.**

A person who uses Shrugbit has already written down who they are, sorted it, and decided what an app like yours may read. Shrugbit keeps all of that on the person's own computer. Your app connects over MCP, with a key or OAuth. It reads what the person allowed, and nothing else.

What you get:

- **Context on day one.** `get_context` returns one document: the profile files the person approved, then the sentences your connection may read, within a budget.
- **A clear contract.** `get_offer` says exactly what you may read, from which areas, until when, and on what terms.
- **A way to ask for more** that the person answers on their own screen.
- **A yes or no when that is enough**, as a proof, never the value.
- **Less to protect.** Iron Chest values, in the forms Shrugbit recognises, and locked areas are held back from you, so they are not yours to lose.

Status: alpha. No outside audit. The proofs are a preview with simulated issuers.

## The tools, at a glance

The MCP endpoint is `http://127.0.0.1:3457/mcp` on the person's Mac, with a bearer token per connection. Which tools a connection is offered depends on its grant; the definitions are in `src/connect/mcp.ts`.

| Tool | Offered when | What it does |
|---|---|---|
| `get_offer` | Always | What this connection may read, from which areas, until when and on what terms, with a hash you can keep |
| `get_context` | The connection reads notes | One markdown document with everything shared with this app, within a token budget; call it once at the start |
| `search` | The connection reads notes | Finds shared notes and profile files; returns ids for `fetch`. An empty query lists everything shared, 25 at a time |
| `fetch` | The connection reads notes | Reads one shared item by the id `search` returned |
| `get_slice`, `update_slice`, `append_slice` | The grant allows a note of the app's own | The one note this app keeps about the person (markdown, up to 16 KB), versioned and visible to the person |
| `request_access` | The person left the door open for this app | Asks for more areas, with one sentence of reason; the person answers on their own screen, and the reply is the same whatever they answer |
| `request_proof`, `get_proof` | Always (preview, simulated issuers) | Asks yes-or-no questions and receives proofs instead of values; each waits for the person's yes |
| `propose_memory` | The grant allows suggestions | Suggests something to remember; nothing is saved until the person approves it |
| `ask` | The person turned on on-device answers (off by default) | A short answer written by a model on the person's Mac from what this app may read |

Anything the grant does not cover is withheld with the same reply whatever it holds.

## What that is worth, measured

Results of record are English, on sample people; other languages are experimental and older runs are development data.

On the path your app uses, one search with the question as written put every needed note in its first five results for 158 of 160 answerable questions from eight sample people writing in English, with 0 of 32 locked notes returned, on the release build 0.1.0 ([the record](../bench/results/ask-english2-rerun-2026-12-03.md)). Three of the four bars set before the run were met. This measures which notes come back, not what your app writes from them.

Reported beside it: on the same set, a stricter build, 77e699b8, where the search model on this Mac saw only words from the notes, read 128 of 160 in the top five and 141 of 160 on the first page, and returned a locked note for 0 of 32 locked questions. The maintainer chose the current, less strict rule after seeing totals only (D-LIFT-1126, security control 255). The bar of zero keyword-fallback searches is missed (3; build 8799c1a7 had 2). A first set of eight sample people is development data: 134 of 160 on build e9ee710, against 158 of 160 on build 8799c1a.

## You read, and you write your own answers

- **You read with `get_context`, `search` and `fetch`.** Shrugbit decides what you may see, returns the right notes first and withholds the rest. On a first blind run on ten sample people, a first search with the question as written returned every needed note in the first five results for 183 of 201 everyday questions (91.0%; 95% range 86.3% to 94.3%; the bar of 95% written beforehand is not met). What you write from the notes is your work and is not measured on the ten people yet. On one blind person, on earlier code, a stand-in app reading the shared document answered 19 of 20 (95% range 76 to 99%). An app that is told nothing about guessing may guess more than the stand-in did.
- **You are not offered an `ask` tool by default.** No preset sets one. A person can turn on "On-device answers (experimental)" in Advanced settings, which lets a small model on their Mac write answers and gives a connection that was granted answers the tool again; it is off by default and off whenever its setting cannot be read. Its first blind run was 90 of 201 right (45%) with 16 of 201 answered wrongly by fact (8.0%), which is why it is off.
- **A research or survey app reads no note.** It keeps the yes-or-no proof tools, each of which waits for the person's yes, and it gets no written answers.
- Development numbers, which are not results and not blind (five sample people whose results were looked at while the code was changed): a stand-in AI app reading with search answered <!--fig:app.right-->95<!--/fig--> of 100 everyday questions (code <!--fig:app.code-->13c9096<!--/fig-->); the on-device model alone answered <!--fig:small.right-->66<!--/fig--> of 100 (code <!--fig:small.code-->11f95e5<!--/fig-->), and with a stronger model standing in for it, <!--fig:strong.right-->80<!--/fig--> of 100.

**An earlier run, development data.** In a test on 2026-11-20, an app that read only what a sample person shared answered 19 of 20 everyday questions about that person's life correctly (95% range 76 to 99%), and guessed at none. The person was written by an author who never saw the code, and the answers were graded by a grader who never saw it either. One person, one Mac, one run ([the grades](../bench/results/ask-fresh3-2026-11-20-grades-run1.md)).

## Start here

Call `get_offer`. It says exactly what this connection may read, from which areas of the person's life, until when, and on what terms, with a hash you can keep. Build for that, not for what you hoped for. Every call you make is in the person's log, and they can see what each app asked for and what it got.

## When you want more

Call `request_access`:

```json
{ "areas": ["work"], "reason": "I could plan your meetings around your work calendar if I could read your work notes.", "days": 30 }
```

- The person sees your reason, labelled as your words, and answers on their own screen.
- You are told the same thing whatever they answer. If they said yes, `get_offer` shows the new areas and the date they end.
- One question waits at a time, and you cannot rewrite it. "Not now" quiets those areas for 30 days. "Never" closes the door for this connection.
- Identity, health, money and beliefs cannot be asked for. Ask a yes-or-no question instead.
- Do not raise it in your own conversation. A reason that reads like an instruction is shown to the person with a warning.

Write the reason a person would say yes to: what you could do for them that you cannot do now.

## When a yes or no is enough

Call `request_proof` with a deal (`adult`, `senior`, `region`, `funds`, `budget`, `sign-in`) or your own statements. You receive a proof, never the value. See [FOR-SHOPS.md](FOR-SHOPS.md).

## When the person's Mac is off

If the person turned on standby, they can add the standby server's address in your app as a second, read-only connection. It answers `get_context`, `search` (by words) and `fetch` from a sealed copy of what your Mac connection may read, says when the copy was made (it can be up to 15 minutes behind while their Mac runs), and refuses every tool that saves and `ask` (the answering model is on their Mac). The person opens it with their own passphrase, for 1 to 12 hours. Ending your connection on their Mac ends it there within about 30 seconds when their server can be reached; if it cannot, the copy keeps answering until it closes, at most 12 hours later. Written and tested against stand-ins, not yet on a real server or with a real app ([STANDBY.md](STANDBY.md)).

## Let an agent keep it up to date

Life changes daily, so what an app should know about a person changes too. These doors let an agent help keep Shrugbit current, with the person in charge of each one.

- **Suggest a memory.** `propose_memory`, when the connection allows it: your app may suggest something worth remembering. Nothing is saved until the person approves it.
- **A note of your own.** `get_slice`, `update_slice` and `append_slice`, when the connection allows it: each connection keeps one note about the person (markdown, up to 16 KB). It is stored apart from the person's notes, not searched, and not readable by any other connection. Every write is a numbered version the person can read and undo, and it reaches the person's own notes only if they promote lines from it. Pass `base_version` from `get_slice` on `update_slice`, so a stale write fails instead of erasing newer text.
- **Caretaker (experimental, off by default).** The person may point their own private agent at Shrugbit to help sort sentences, through a connection made only from their own page. A change that makes something more private applies at once. A change to area, tags or sharing is kept as a suggestion that waits for the person. See [STEWARD.md](STEWARD.md).
- **Design, not built: a private assistant that keeps the vault current.** A private assistant, run by the person or by a trusted provider in a private environment, could read mail and notes, remove sensitive details and file updates with tags through these doors. That assistant is deliberately outside Shrugbit, for isolation: Shrugbit is the gate layer. Whoever builds or hosts such a caretaker carries the duty of care for it. Commercial use of Shrugbit's interfaces needs a licence (see LICENSE).

## What you will not get

Passwords, keys, card numbers and anything in the person's Iron Chest, whatever you ask. Lines the person keeps private, or that wait for their answer. A reply that was being made when they said "keep private" or revoked you. What you already read stays with you: Shrugbit cannot make you forget it, so the person's terms (no training, no resale, how long you keep it) bind you by agreement, recorded on your connection, not by code.

## Checking your app

Each published rule is a test in `tests/conformance`. [CONFORMANCE.md](CONFORMANCE.md) lists them.
