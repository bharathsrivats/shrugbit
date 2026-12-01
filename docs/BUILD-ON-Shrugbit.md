# Build on Shrugbit

**Build an AI product that knows its user and holds none of their data.**

Shrugbit is a core that keeps a person's context on their own device and answers apps on the person's terms. It moves no money and runs no marketplace of its own. What it offers builders is a small set of open contracts. An AI app, an agent, a shop, a bank, a password manager or a whole platform can speak them, and the person stays in charge of every answer.

Why build on it:

- **Your product is useful on day one.** On the path your app uses, one search with the question as written put every needed note in its first five results for 158 of 160 answerable questions from eight sample people writing in English, with 0 of 32 locked notes returned, in one run on the build of 26 November 2026 (`bench/results/ask-english2-2026-11-26.md`). This measures which notes come back, not what your app writes from them. In an earlier run, which is development data, a stand-in app answered 19 of 20 everyday questions about one sample person and guessed at none (`bench/results/ask-fresh3-2026-11-20-grades-run1.md`).
- **You hold less.** Iron Chest values, in the forms Shrugbit recognises, and locked areas are held back from you. A proof gives you a yes without the value.
- **A yes is easier to give.** The person sees exactly what you would get before they connect you, and every read is in their log.
- **The contracts are few and open.** Eight of them, in the table below, each with its status.

Status labels below are exact: **built** (code and tests in this repository), **demo** (runs against simulated parties), **design** (written, not built). Nothing here has had an outside audit.

## The contracts

| Layer | What a builder calls or ships | What the person gets | Status | Where |
|---|---|---|---|---|
| Context | MCP over stdio or HTTP: `get_offer`, `search`, `fetch`, `get_context`, a slice of their own to write | Each app reads only the areas of life the person allowed, sentence by sentence, logged | built | [SPEC.md](SPEC.md) sections 1 to 6, [FOR-APP-MAKERS.md](FOR-APP-MAKERS.md) |
| Ask for more | `request_access` with a reason and a duration | One question on their own screen, and the same reply to you whatever they answer | built | [FOR-APP-MAKERS.md](FOR-APP-MAKERS.md) |
| Never | Nothing to call: the person closes areas in their own words, and keeps an Iron Chest of values | No app reads a closed area, and no app receives a chest value in any form the check recognises | built | SPEC.md section 10, control 175 in [SECURITY.md](SECURITY.md) |
| Proofs | `request_proof`, `get_proof`, or a signed request to the person's Verify page; check the answer with the one-file kit | A yes or no with a zero-knowledge proof and a private name for you. Never the value. A question budget across all apps | built, simulated issuers | SPEC.md section 7, [FOR-SHOPS.md](FOR-SHOPS.md), `site/verifier-kit/shrugbit-verify.mjs` |
| Value back | A `thanks` on a proof request: your words and a code for your own service | Shown on their card, kept only on a yes. It never changes the answer or their budget | built | control 176 |
| One order | A proof bound to the hash of one checkout | "This order fits my budget", with the limit hidden and no reuse at another order or shop | built, no real checkout joined | [DESIGN-PRIVATE-AGENT-SHOPPING.md](DESIGN-PRIVATE-AGENT-SHOPPING.md) |
| Intent | A demand board that counts anonymous, capped, ring-signed wishes and carries offers | Sellers see noisy counts and answer a pool; matching runs on the person's device; a reward code signed without reading | demo | SPEC.md section 9, [REWARDS.md](REWARDS.md) |
| Tools | Guard in front of any MCP tool server: `~/Shrugbit/bin/shrugbit guard wrap --app "Claude Desktop"` | What tools send the AI is checked; a send to a new address waits for a yes | built | Guard's controls are listed in [SECURITY.md](SECURITY.md) section 3 (search for Guard) |

## What you could build on it

Each of these uses only the contracts above. None of them needs to hold a person's data.

1. **An AI assistant that remembers the person without keeping it.** Read their profile and allowed areas at the start of each session; write what you learn to your own slice, which they can read and delete.
2. **An age-gated or member-priced store that never stores a birth date.** Ask `adult` or `senior`, verify with the kit, show the price. Offer a thanks: a discount for the yes.
3. **A rental or lending flow with proof of funds and no bank statement.** Ask `funds` with an amount. You learn "at least that much" and who vouched.
4. **A shopping agent that can spend within a limit nobody else sees.** Bind a budget proof to the checkout hash. The merchant learns the order fits, and not the ceiling.
5. **A family safety layer for an older parent's AI.** Wrap their tools with Guard. Approved contacts flow; a new payee waits for a yes.
6. **A health or therapy app that reads only health, and only by the person's grant.** Everything else stays shut, and the person sees each read in their Ledger.
7. **Research and feedback without a panel company holding the answers.** Ask yes-or-no questions with a thanks; count answers you received. (A capped, anonymous feedback channel built on the demand board's signal is design.)
8. **An enterprise gateway that applies each employee's own never-share list to the AI tools they already use.** Guard plus the Iron Chest, on each laptop.

## Being compatible

The open draft specification is [SPEC.md](SPEC.md). Every MUST-level rule maps to a test that has been shown able to fail (`npx tsx scripts/conformance.ts --strict`; [CONFORMANCE.md](CONFORMANCE.md)). An implementation that passes those tests may say it speaks the Shrugbit contracts.

## Let an agent keep it up to date

Life changes daily, so what an app should know about a person changes too. These doors let an agent help keep Shrugbit current, with the person in charge of each one.

- **Suggest a memory.** `propose_memory`, when the connection allows it: your app may suggest something worth remembering. Nothing is saved until the person approves it.
- **A note of your own.** `get_slice`, `update_slice` and `append_slice`, when the connection allows it: each connection keeps one note about the person (markdown, up to 16 KB). It is stored apart from the person's notes, not searched, and not readable by any other connection. Every write is a numbered version the person can read and undo, and it reaches the person's own notes only if they promote lines from it. Pass `base_version` from `get_slice` on `update_slice`, so a stale write fails instead of erasing newer text.
- **Caretaker (experimental, off by default).** The person may point their own private agent at Shrugbit to help sort sentences, through a connection made only from their own page. A change that makes something more private applies at once. A change to area, tags or sharing is kept as a suggestion that waits for the person. See [STEWARD.md](STEWARD.md).
- **Design, not built: a private assistant that keeps the vault current.** A private assistant, run by the person or by a trusted provider in a private environment, could read mail and notes, remove sensitive details and file updates with tags through these doors. That assistant is deliberately outside Shrugbit, for isolation: Shrugbit is the gate layer. Whoever builds or hosts such a caretaker carries the duty of care for it. Commercial use of Shrugbit's interfaces needs a licence (see LICENSE).

## Licence

What you may do with the code is set by the file LICENSE (see LICENSE). Shrugbit is provided as is: there is no support, no service and no consulting. Commercial use needs a separate written licence from the author (see LICENSE).

Shrugbit itself takes no fee, holds no balance and moves no money. Anything of value that passes to a person, such as a discount or a credit, is the builder's own, honoured at the builder's own service.

## What is not done

- No outside security audit; the cryptography is hand-written proof of concept ([AUDIT-READINESS.md](AUDIT-READINESS.md)).
- No real credential issuer, shop, seller or user has used the proofs or the demand board.
- Reading a person's own words into closed areas is good, not perfect: 55 to 68 of 100 on a first blind run ([BENCHMARKS](BENCHMARKS-2026-09-28.md) section 47). The person sees and fixes every tick.
