# For AI app makers

**Your app can know its user from the first message, without holding their life.**

A person who uses Shrugbit has written down who they are, had it sorted on their own computer, and decided what an app like yours may read. Your app connects over MCP with a key or OAuth. It reads what the person allowed, and nothing else.

Status: alpha, for the Mac. No outside security audit. Tested by the project, on simulated people. The zero-knowledge proofs are a preview with simulated issuers, and their cryptography has not had an outside review.

## What you get

- Context on day one. `get_context` returns one document: the profile files the person approved, then the sentences your connection may read, within a budget.
- A clear contract. `get_offer` says what you may read, from which areas and tags, until when, and on what terms, with a hash you can keep.
- A way to ask for more that the person answers on their own screen.
- A yes or no when that is enough, as a zero-knowledge proof, never the value.
- Less to protect. Iron Chest values and locked areas are held back from you, in the forms Shrugbit recognises, so they are not yours to lose.

## The tools

The endpoint is `/mcp` on the person's Mac (`http://127.0.0.1:3457/mcp` by default) with a key per connection, or on their phone address or server through OAuth. Which tools you are offered depends on your grant. The definitions are in `src/connect/mcp.ts`.

- `get_offer`: always.
- `get_context`, `search`, `fetch`: when the connection reads notes. `search` finds shared notes and profile files and returns ids for `fetch`. An empty query lists what is shared, a page at a time.
- `get_slice`, `update_slice`, `append_slice`: when the grant allows a notebook of your own. One markdown notebook about the person, up to 16 KB, versioned and visible to them. Pass `base_version` from `get_slice` to `update_slice`, so a stale write fails instead of erasing newer text.
- `request_access`: when the person left the door open for you.
- `request_proof`, `get_proof`: yes-or-no questions answered with proofs. Preview. Each waits for the person's yes.
- `propose_memory`: when the grant allows suggestions. Nothing is saved until the person approves it.
- `ask`: only when the person has switched on-device answers on, which is off by default. A short answer written by a small model on their Mac from what you may read.

Anything the grant does not cover is withheld, and the reply does not depend on what it holds. Responses carry no counts of what was held back.

## Connect

- On the person's Mac: they pick a starting point on the Apps page and connect. Cursor and Claude Desktop connect with one command or link. Any other MCP client takes the endpoint and a bearer key shown once.
- Through OAuth, from your own servers: discovery metadata, dynamic client registration, authorization code with PKCE. The person confirms on their vault's own approval page with their passphrase. Over phone access a pairing code is needed too. See [Phone](PHONE.md).
- A research or survey app reads no note. It keeps the proof tools.

## When you want more

Call `request_access` with the areas, a short reason and, optionally, a number of days. The person sees your reason, labelled as your words, and answers on their own screen.

- You are told the same thing whatever they answer. If they said yes, `get_offer` shows the new areas and when they end.
- One question waits at a time, and you cannot rewrite it. "Not now" quiets those areas for a while. "Never" closes the door for your connection.
- Identity, health, money and beliefs cannot be asked for. Ask a yes-or-no question instead.
- Do not raise it in your own conversation. A reason that reads like an instruction is shown to the person with a warning.

## When a yes or no is enough

Call `request_proof` with a deal (adult, senior, region, funds, budget, sign-in) or your own statements. You receive a proof, never the value. See [For shops](FOR-SHOPS.md).

## When the Mac is off

If the person turned on standby, they can add the standby server as a second, read-only connection. It answers `get_context`, `search` (by words) and `fetch` from a sealed copy of what your Mac connection may read, says when the copy was made, and refuses every tool that saves and `ask`. Experimental.

## What you will not get

Passwords, keys, card numbers and the person's Iron Chest items, in the forms Shrugbit recognises, whatever you ask. A value written in a form it does not recognise can still reach you; the [limits](LIMITS.md) say which. Lines the person keeps private, or that wait for their answer. What you already read stays with you: Shrugbit cannot make you forget it, so the person's terms (no training, no resale, how long you keep it) bind you by agreement, recorded on your connection, not by code.

## Keep it current

- `propose_memory` suggests something worth remembering. The person approves it.
- A notebook of your own, above, for what you learn that only you and the person should see. Every write is a numbered version the person can read and undo.
- The person may point their own private agent at Shrugbit as a caretaker, which can only make things stricter or offer cards.

## Licence

Commercial use of Shrugbit needs a separate written licence: see [LICENSE](../LICENSE) and [NOTICE](../NOTICE). The rules behind every tool are in the [specification](SPEC.md); what the gate protects, and what it does not, is in [Security](SECURITY.md) and [Limits](LIMITS.md).
