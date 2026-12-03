# Shrugbit technical specification, v0.1 (draft)

**What this is.** The open draft specification of a personal context vault. It defines how a vault stores notes, decides sentence by sentence what each AI app may read, delivers those sentences over MCP, logs every delivery, and answers a yes-or-no question with a proof instead of the data. It is written from the reference implementation in this repository. MUST, SHOULD and MAY are used as in RFC 2119. Every binding rule has a test behind it ([CONFORMANCE.md](CONFORMANCE.md)).

**Status.** Draft of 2026-09-28, last updated 2026-12-01. Statements that had drifted from the code were corrected on 2026-11-12. The tag, profile, phone and appendix text has changed since then, and not every statement has been re-read against the code.

**How to read it.** Sections 1 to 13 are the rules. To connect an app, start at section 4a. To judge the privacy model, read sections 3, 4, 8 and 10. The numbering is uneven: there is no 9a, and 12a and 12b come before 12. Appendix C is the technical body of the white paper: every measured figure, with its method, its record and its limits, including the bars that are not met. The companion page [TECHNICAL.md](TECHNICAL.md) carries what used to be in the README: each part in detail, the development measurements, the tag-layer history, and the install and server details.

## 1. Vault

- A vault is a folder of notes (`context/`), one note per file, UTF-8, with optional YAML front matter. Files ending in `.md`, `.markdown` or `.txt` are read. New notes are written as `.md`.
- The implementation's own fields live under a `shrugbit` key: `kind` (`about`, `value`, `preference`, `skill`, `memory`, `note`), `share` (`private`, `personal`, `public`), `silo`, `silo_by` (`user` or `model`), `priority` (1 to 5), `source`, `created`, `updated`. `title` and `tags` sit at the top level. `share` is read from under `shrugbit` first, then from a top-level `share`. A `silo_by` other than `user` counts as `model`. `priority` is a whole number from 1 to 5 and is 3 when absent or out of range.
- A note without `share` MUST be treated as `private`. A `share`, `silo` or `silo_by` written inside an imported file MUST NOT be trusted; it MAY be kept as a suggestion.
- Encryption at rest is RECOMMENDED. The reference uses XChaCha20-Poly1305 per file, a key derived per vault with HKDF, the vault id and the file's stored name bound as associated data, and opaque file names.

## 2. Areas of life

Eleven silos, each with subtopics; a bucket is `silo/subtopic`.

| Silo | Posture | Subtopics |
|---|---|---|
| identity | locked | contact, address, ids, legal, immigration, account |
| health | locked | condition, medication, mental, body, care |
| money | locked | income, debt, savings, taxes, investments, spending |
| beliefs | locked | religion, politics, sexuality, ethnicity, union |
| family | careful | partner, children, relatives, friends, home |
| work | careful | role, projects, meetings, people, documents, deals |
| shopping | careful | wishlist, budget, brands, orders |
| learning | open | courses, books, skills, languages |
| interests | open | hobbies, media, topics, causes |
| style | open | answers, formats, tools |
| other | careful | place, values, misc |

Locked silos MUST NOT be offered to an app unless the person selects them for that app.

## 3. Sentences

- A note body is segmented into units: headings, list items, table rows, code blocks, rules and sentences. A line break ends a unit unless the text is hard-wrapped prose.
- Each unit has a key: the first 24 hexadecimal characters of `sha256(note_id + "\0" + text)`. Decisions attach to keys, so editing a sentence clears its decisions.
- Each unit has one state:

| State | Meaning | May an app receive it? |
|---|---|---|
| `shareable` | Sorted into one or more buckets | Only if the connection allows every bucket it touches |
| `pending` | Not sorted yet, or held until the person acts: the person chose to keep it private, the sorter is not sure which tag it is, a tag the person chose for it was deleted, or the sorting decisions cannot be read | Never to an app that reads by area. An app whitelisted by tag receives a sentence that waits only because the area sorter was unsure only when the tag layer is sure of every tag the sentence carries and all of them are on its list; the closed-area, locked-area, quarantine and secret rules still hold (section 4). A sentence the person kept private, one whose chosen tag was deleted, and any sentence while the decisions cannot be read are never delivered. |
| `secret` | Password, key, card number, access code or recovery phrase | No, never |
| `quarantined` | Instructions aimed at an AI | No, until the person releases it |
| `dropped` | Boilerplate with no lasting content | No |

- Deciding a unit's buckets, strongest first: (1) the person's own decision is final; (2) deterministic detectors add every locked bucket they match; (3) a local model MAY add buckets and MAY flag injection or junk, but MUST NOT remove a bucket added by (1) or (2). A model's junk flag is advisory.
- A line whose area was chosen only by the local model, with no rule, filing or tag from the person, waits for the person before an app whose grant is narrower than everything shared may read it (SECURITY control 223).
- When several buckets apply, the unit carries all of them. A connection MUST allow all of them before the unit is delivered. There is no majority vote and no cross-mixing.
- A heading is delivered only when some content under it is delivered.
- The person's review asks first about units an app looked for: a search or question from a connection that matches units waiting for the person's OK. The implementation MUST NOT let the connection learn anything from it: the query is held in memory only, matched later with the same work whether or not anything matches, and only the matching units' keys, counts, connection ids and times are stored.

### 3.1 Tags (the tag layer)

Buckets say how carefully a sentence must be handled. **Tags** say what it is about, in the person's own words ("Pets", "Kids' school", "Social media preferences"). Sixteen starter tags stand for the built-in buckets; the person can make more (a name, a one-line description, and sentences that belong) and can teach any tag with sentences of their own.

- Each sentence has a tag verdict from the tag layer: one tag it is sure of, or none while it waits. The verdict is computed on the person's computer from the sentence embedding by a linear model (ridge regression, closed form) fitted from the built-in examples, the tags' own examples and the sentences the person has answered. A verdict is delivered under one tag only when that tag leads the runner-up by at least 0.05, the runner-up scores under a limit (0.20 Strict, 0.22 Balanced, 0.25 Relaxed), the best tag's own score is at least 0.35 and the runner-up scores less than half of the best score; otherwise the sentence waits (`TAG_THRESHOLDS` in `src/sentinel/tagger.ts`; the floor and the half-score limit date from 2026-11-13). The rule is applied when a verdict is read, from the stored evidence (best guesses, margin, runner-up), so a change of setting is immediate. The thresholds and their measured effect are in `docs/BENCHMARKS-2026-09-28.md`, section 12.
- The person's own answer for a sentence (one to three tags, or "none of my tags") replaces the verdict and also decides the sentence's area: the strictest area among its tags. Answers are training examples.
- A verdict is stale when the tags, their examples, the person's answers or the embedder change; stale verdicts are recomputed by the next sweep. A verdict that names a deleted tag counts as not yet checked.
- Tag verdicts are recorded apart from bucket decisions. Bucket decisions only tighten; a tag verdict is routing and is replaced freely.
- The layer MUST NOT send tag examples or sentences to a model server that is not on the person's computer.

## 4. Connections

A connection (grant) is a scoped, revocable bearer token for one app:

| Field | Meaning |
|---|---|
| `silos`, `buckets` | What areas the app may read; buckets refine silos |
| `tags` | Optional. When present the app is whitelisted by tag: it receives a sentence only if EVERY tag the sentence carries is listed. A sentence about two things reaches no app that has only one of them. A sentence with no verdict, or an unsure one, is withheld. Locked silos stay closed unless a listed tag lives in one, and the area sorter's small margins do not hold such an app back (the tag layer decides what a sentence is about; rules, locked areas and quarantine still apply). Approved profile files are not filtered by tag. |
| `kinds`, `shares` | Which sections and sharing levels |
| `mode` | `read` (receives sentences) or `answers` (receives only answers to its questions, drawn from allowed sentences) |
| `maxTokens` | Per-request budget |
| `terms` | Recorded terms: no training, no resale, retention days. (A `price` per access and per month sat beside them until 2026-10-27; a connection file that still carries one loads, and the field is ignored. Shrugbit moves information, never money.) |
| `expires`, `revoked` | Checked on every request |

- Tokens MUST be stored hashed and compared in constant time. Requests MUST be rate limited per connection.
- An app MAY hold one versioned note (a slice) that only that app and the person can read. Only the app writes it; the person can read every version, revert it and clear it. A connection with several lanes keeps no slice.


## 4a. Connecting an AI app

How any AI app connects to a vault, as this build does it. A step that is experimental is marked as such. However a connection is made, the result is the same object: a grant, as in section 4.

**The endpoint.** A vault serves MCP at `/mcp`: on this computer, `http://127.0.0.1:3457/mcp` by default (`shrugbit serve`); on a server or through phone access, `https://<address>/mcp`. A request without a valid grant receives no data, and a locked vault answers with an error and no data.

**What a grant contains.** The areas (`silos`, `buckets`) and, optionally, the tags the app may read; the sections and sharing levels (`kinds`, `shares`); the mode (`read`, or `answers`, in which the app sees no note); whether the app may keep its own note, offer answers or propose notes; an end date; and the recorded terms (no training, no resale, retention days). A starting point (`src/connect/presets.ts`) fills these in, and the person can change every field before the grant is made:

| Starting point | For | Reads | Ends after |
|---|---|---|---|
| Personal AI assistant | Claude, ChatGPT, a local model | style, interests, learning, work, other; may keep its own note and propose notes | 90 days |
| Coding tool | Cursor, Claude Code, VS Code | style, learning, work; may keep its own note | 90 days |
| Memory or notes app | an app that remembers things for you | style, interests, learning, other; may keep its own note and propose notes | 90 days |
| Shopping or recommendation app | a store, a deal finder, an ad network | shopping, style, interests; no note of its own | 30 days |
| Research or survey buyer | a panel, an analyst, a market study | no notes: yes-or-no proof questions, each waiting for the person's yes unless they gave a standing answer; it may also ask for more areas | 30 days |

Health, money, identity and beliefs stay locked under every starting point until the person opens them. The shopping starting point is not offered on the sign-in page of section 12a; the person sets that scope by hand on the Share page.

**Approval.** A grant exists only after the person approves it: on the Share page of their own vault, or on the vault's own approval page during an OAuth sign-in, where they confirm with the vault passphrase. On a phone enrolled for Face ID, Face ID can take the place of typing the passphrase (experimental; `docs/PHONE.md`). Refusing needs no passphrase.

**Step by step, per kind of app.**

1. *Claude Code.* Share page, choose a starting point, preview, connect. Paste the one command the page shows (`claude mcp add --transport http --scope user shrugbit <endpoint> --header "Authorization: Bearer <token>"`) into a terminal once.
2. *Claude Desktop.* Download the Shrugbit extension file from the Share page and open it; paste the token when Claude asks (Claude keeps it in the Mac's Keychain). From Terminal, `shrugbit connect "Claude Desktop"` makes the grant, writes Shrugbit's entry into Claude Desktop's settings and puts Guard in front of its other servers, with one backup and one undo (`--undo`; `--dry-run` shows the change first).
3. *Cursor.* Click the install link on the Share page and confirm in Cursor, or run `shrugbit connect Cursor`.
4. *VS Code.* Click the install link on the Share page and confirm in VS Code.
5. *Any other app that speaks MCP on this computer.* Give it the endpoint and the header `Authorization: Bearer <token>`. The token is shown once.
6. *Claude and ChatGPT from their own servers, including their phone apps.* They cannot reach a vault that listens only on the Mac. Either run the vault on a server you control (section 12a) or turn on phone access (`docs/PHONE.md`): on the Mac, Phone page, turn it on for a set time and wait for **Ready**; press **Allow a new connection**, which opens a 15-minute window and shows an 8-digit pairing code on the Mac only; add the connector address in the app (Claude: Settings, Connectors, Add custom connector; ChatGPT: developer mode, Create, authentication OAuth); on the page that opens, choose what the app may read, type the pairing code, then the passphrase or use Face ID, and press **Allow**. The window closes after one approval, and each app registers on its own.

**OAuth registration.** Apps that sign in remotely use OAuth 2.1: discovery by RFC 9728 and RFC 8414 metadata and a 401 that points to it; registration by dynamic client registration or a client ID metadata document; authorization code with PKCE S256 only (section 12a, `src/connect/oauth.ts`). The pairing code is checked before the passphrase, so a stranger cannot spend the owner's wrong-passphrase count.

**Revoke.** The person can end any connection at any time on the Share page; it is checked on every request, so the next request is refused. "Pause all apps and lock" (`shrugbit panic`) pauses every connection at once and nothing is deleted; `shrugbit resume` lifts the pause.

**Tried on real devices.** The Claude app on one iPhone, over cellular, signed in through phone access with the pairing code and the passphrase (2026-11-18), and once with Face ID (2026-11-27, build 5d4d4a2, a practice vault). Not tried: ChatGPT through phone access, a second phone, approving an app's request for more areas with Face ID on a real phone (`docs/PHONE.md`, "Not covered").

## 5. MCP surface

| Tool | Returns |
|---|---|
| `get_offer` | The connection's own scope and terms and their SHA-256, plus the public name, kind and monthly limit of each Iron Chest question the person opened whose areas the connection may read (none on a lane) |
| `get_context` | A Markdown file of the allowed sentences, within the budget |
| `search` | Ids, titles and addresses of matching notes and approved profile files. A title is cut from what the app may read (a note's own title under the rule in `fetch`, else its first shared heading or line, up to 80 characters), so for a one-line note it can be the line itself. A keyword search returns 10 notes a page for a query and 25 for an empty one, with `next_offset` when there are more; matching profile files are listed in addition on the first page. A meaning search, tried first for a non-empty query, returns up to 10 notes and no `next_offset`; a later page is always a keyword search. |
| `fetch` | The text a connection may read, with `metadata`: `kind`, `share`, `tags` and, only when the note's creation date is known, `written`. A note's own title is shown only when nothing the app may not read was held back (boilerplate, an empty heading, a repeat or size aside), every word of the title appears as a whole word in the lines the app reads, except one-letter words and a short list of filler words (the, and, for, with, from, about, notes, note, list, misc, draft, untitled, my, our, your, some, more, this, that), and at least one other word remains, and the title holds no secret and no locked-area detail; it is cut at 80 characters. Otherwise the title is the note's first shared heading, else its first shared line |
| `ask` | An answer written only from words first copied from a cited passage and checked against them, or the words `NOT IN MY NOTES` (`notFound` is true in `structuredContent`). A question is at most 500 characters; a question of two or three parts is answered part by part; at most 120 answers an hour for one connection. Offered to a connection that reads notes only when the person turns it on |
| `get_slice`, `update_slice`, `append_slice` | The app's own note |
| `request_proof`, `get_proof` | A Verify request and, if the person allows, its proof |
| `request_access` | Asks the person to let this connection read more areas, with a reason shown on their screen; the app is told the same thing whatever the person answers; identity, health, money and beliefs cannot be asked for; offered only to a connection with no lane and no tag whitelist; asks for 1 to 3 areas |
| `propose_memory` | Suggests a new note; it waits in the person's inbox until approved |

- Responses MUST NOT reveal what was held back: no counts of withheld sentences or tokens, no reasons, no vault totals. The full accounting stays with the person.
- An answer to an app MUST be checked before delivery: every number and name in it must appear in a cited passage, a question about a specific relation must find that relation, and contact details or IDs not present in a cited passage fail the check. A failed answer becomes "not in my notes".
- A passage with no keyword match SHOULD be returned only if the question is closer to it than a content-free question is, by a calibrated margin.
- A locked vault answers with a JSON-RPC error and no data.

## 6. Ledger

- Every delivery is appended to an egress log. Each line is a chain entry: `{ seq, ts, type, data, prev, h }`, where `h = sha256(canonical({seq, ts, type, data, prev}))`, `prev` is the previous entry's `h` (64 zeros for the first), and `canonical` is JSON with sorted keys and undefined values removed.
- An egress record holds: connection id and app name, tool, the keys of delivered units, tokens delivered, tokens withheld by reason, tokens in the vault, tokens actually sent, and the SHA-256 of the payload. (Records written before 2026-10-27 also carry a simulated price; it is read and never shown as an amount.)
- A verifier MUST report the first broken entry and why (missing, out of order, changed).
- Recall: the deliveries of a note are read from this log (the keys of delivered units) and from the access log (the note ids each call read). A read in the access log is the same delivery as the egress entry of the same connection and tool written within 10 seconds of it; a read with no such entry is reported at note level. An entry that cannot be read is reported, never skipped.

## 7. Verify

- A request is signed with Ed25519 by the requester (`rp`): `{ v: 1, rp: { id, name, key }, nonce, statements, purpose, offerCents?, thanks?, callback?, expires, sig }`. A request holds 1 to 6 statements, a `purpose` of at most 200 characters and a `nonce` of 32 to 64 hexadecimal characters; a requester made by the reference library sets `expires` 600 seconds ahead. `offerCents` (what a site once offered for an answer) is accepted and ignored since 2026-10-27: it sits inside the signature, so older requesters still send it; a proof is a free answer, and nothing is paid or shown. A separate optional field, `priceCredits` (a whole number from 0 to 10000, in simulated credits, used only while the person has the experimental agent-priced requests switch on), is described in `docs/INVERTED-ECONOMY.md`; no money moves there either. `rp.id` MUST be a web origin (https, nothing after the host and port; plain http only for `localhost`, `127.0.0.1` or `[::1]`); the signature is checked strictly (no small-order keys); `rp.name` 1 to 60 characters. `expires` MUST be at most one day ahead; a `callback` MUST share the requester's origin.
- Statements: `signin`; `atLeast` (balance or budget, integer USD below 2^24); `atMost` on `birth_date` (YYYYMMDD: "born on or before this day N years ago", so "age is N or older" means the age) or on `birth_year` (credentials issued before 2026-10-09; says only "born in that year or earlier"); `inSet` (region, 1 to 32 ISO country codes); `chest` (a question the person opened on an Iron Chest item: `atLeast` or `atMost` on a number, `inSet` on a phrase, within the monthly limit the person set).
- The response carries a pseudonym unique to the requester, a signature proving possession of it, and one presentation per statement: an issuer credential over a Pedersen commitment (ristretto255) plus a range or membership proof, bound to the requester, the nonce, the pseudonym and the statement. A request a connected app passes on (the answer goes to that app, not to the site) gets a pseudonym for that app and that site together, never the one the site sees directly.
- One wallet: every feature that proves something about the person (Verify, the shop market) spends the same credentials under the same lock and records each answer in the same history. Budgets are kept there too, the overall one and those by kind of thing, and none is assumed: a vault states no budget and no region until the person does.
- Verifiers MUST refuse replayed nonces and reused credentials. Holders SHOULD limit how many distinct questions about one fact are asked per period (the reference: 4 per 30 days across all requesters, refusals and answers that were not true included, which the person may start again for a fact; until 2026-10-11 only answers counted) and how many distinct questions each requester may ask whatever the answers (the reference: 4 per 30 days, a refusal and a false answer counting alike, a repeated question free; a connected app is one requester whichever sites its requests name), so an app cannot narrow a value by asking repeatedly or by reading where the refusals stop.
- Verifiers MUST trust each issuer only for the facts it is listed for, MUST treat an expiry that cannot be read as expired, MUST NOT accept the identity point as a pseudonym or issuer key, and MUST answer malformed input with a refusal. They SHOULD refuse responses over 256 KB or with more presentations than statements, and SHOULD close a request after 3 wrong answers (2026-10-11, from our own red-team run). Holders SHOULD count every question about an Iron Chest item across all requesters, refusals included, and SHOULD present only unexpired credentials, newest first.
- Proofs: each Fiat-Shamir hash starts with the proof's type, then the caller's context; nonces and simulated branches SHOULD be hedged (a hash of the secret, the purpose and fresh randomness). Test vectors: `docs/audit/zk-vectors-v1.json`.

## 8. Security considerations

- The deterministic detectors are the floor; a model is an optional addition that can only tighten.
- Sorting mistakes fail toward holding back: unsorted is pending, and pending is never delivered to an app that reads by area; an app whitelisted by tag receives an area-unsure sentence only when the tag layer is sure of every tag and all are on its list, and the closed-area and secret rules still hold (section 4).
- Recorded terms bind apps only by agreement; once delivered, a sentence cannot be recalled.
- Import MUST refuse archive bombs, path traversal and symlinks, and SHOULD keep only the person's own words from AI chat exports.
- Tag mistakes have two costs. A missed tag is a leak (the sentence reaches an app that lacks it); an extra tag only withholds. The default (Strict) therefore favours holding, and it is measured on blind sets, each run once before any change (strict setting, notes written by a model; real notes are messier, and section 12 of the benchmarks lists what is not covered). The share of sentences that carry a tag and reached an app that lacks one of their tags was 1.1% on set v3, 3.4% on v4, 3.0% on v5, 3.0% on v6 (the stricter rule's own claim), 2.5% on v7 (a second embedding model) and 3.5% on v8 (13 of 376, 95% range 2.0 to 5.8%, one embedding model). On v8 one model gave 26.0% handled with no tap and 61.3% asked about. A second arm measured on v8, two embedding models that must agree on the tag, gave 3 of 376 wrong (0.8%, range 0.3 to 2.3%), 18.9% handled with no tap and 71.1% asked about (each arm run once; `docs/BENCHMARKS-2026-09-28.md` section 52). That two-model rule is built in (`src/sentinel/pair.ts`, control 200): with both models installed, a sentence is handled with no tap only when both agree on its tag by the strict rule, otherwise it waits for the person, and a suggestion on the review page is offered only where both agree; when the second model is missing the one-model rule applies and the Tags page says so with the install command; the person can turn the Second opinion off on the Tags page, and then a sentence whose tag is in an everyday area is decided by the first model alone, while tags in identity, health, money and beliefs keep the agreement rule (`src/sentinel/pair.ts`); a sentence judged before the second model was installed keeps the one-model rule until it is judged again. On the development sets v4 to v7 (1,779 tagged sentences) it gave 10 wrong deliveries (0.6%) against 44 (2.5%); those sets were used to choose it. Its first and only run on a fresh set, v9 (2026-11-18, three blind sets, claim written before they existed, `bench/sets/README-v9.md`), gave 6 of 1,234 wrong deliveries of tagged sentences (0.49%, 95% range 0.2 to 1.1%): the wrong-delivery bar is met on a fresh set; hands-off was 219 of 1,035 (21.2%) and 1,438 of 1,808 sentences (79.5%) waited for a tap, so those two bars were not met on that run, and the multi-label and questions-in-flow arms were not measured. It costs about 2.8 times the time per sentence and about twice the model-server memory on the measured computer (`docs/BENCHMARKS-2026-09-28.md` section 56). On the latest blind set, v12c, gate A1 is met for apps holding one or two tags (`docs/RESULTS.md`). Sets v3 to v9 are now development sets.

## 9. Demand pool (experimental extension)

This extension is experimental: its board and sellers are simulated, it is off until a person switches a wish on, and nothing is paid today. A person may switch on a wish: sellers then see pooled demand without names, and offers that fit come to the person. Shrugbit moves information, never money: a buyer pays the seller on the seller's own site, and Shrugbit holds no balance, issues nothing with cash value, takes no cut and sees no payment (2026-10-27; until then the pool ran with simulated fees, coupons and cashback). Since 2026-10-28 a seller may reward a signal with a discount at its own checkout: the seller issues and honours the code, Shrugbit only keeps it for the person, and it cannot be cashed out. Everything below is a proof of concept with demo issuers; the cryptography is not audited.

- **A wish.** In the person's words: a category ("Furniture"), what exactly ("computer chair"), details that matter ("linen lining, no polyester, adjustable arms"), a budget in whole dollars up to $500,000 and a flexibility of 0 to 50%, a city and 1 to 12 weeks. The words and details never leave the device; an Iron Chest item in any of them is refused.
- **A shared list of labels.** The category and "what exactly" are matched on the device to a label from a fixed, public list (`src/demand/taxonomy.ts`: 12 categories, each with kinds, such as `furniture/office-chair`). Words that match no kind send only the category's "other" kind. A board refuses anything that is not a label from the list, so free text cannot leave through this path whatever a client sends.
- **What leaves.** For a wish switched on: the label, the city, a price band (50, 100, 250, 500, 1,000, 2,500, 5,000, 10,000, 25,000, 50,000, 100,000, 250,000, 500,000, 1,000,000; the band is set by the top of the budget's range) and the ISO week, as a cell `category/kind|city|<=band|week`. Not the wording, not the details, not the exact budget, not the person.
- **Details, checked on the device.** Offers are judged against the details on the person's computer: wants (alternatives joined by "or"), and deal-breakers ("no", "without", "don't want", "-free"). An offer that names a deal-breaker is left out, unless it says it has none of it ("polyester-free"); one that does not mention a want is "ask the seller"; a deal-breaker the offer does not mention is shown as "not mentioned". Results are shown in the person's own words. The board never learns which offers fit.
- **Anonymity.** The signal is signed with a linkable ring signature (bLSAG on ristretto255) over a ring of registered verified people (8 to 256 keys). The signature tells the board "one of these people", not which; the sender's network address may tell it more (see Known limits). The linking tag is taken over `board|week|slotN`, where N is 0, 1 or 2, so one person can send at most 3 signals a week and the board cannot tell which signals share a person. A holder MUST send nothing when fewer than 8 verified people could have sent it, and MUST NOT contact a board at all until a wish is switched on.
- **Sellers.** A seller sees a report of last week's demand per price band, free; it is the same all week. A count below 5 is never shown; every count has Laplace noise of scale 3 (epsilon 1 per count per week for a person's up to 3 signals; a wish re-sent for up to 12 weeks composes to at most epsilon 12 for that count), drawn once: a whole category's count is the sum of its kinds' shown counts, with no noise of its own. A seller sees offers' anonymous interest counts: one pseudonym per person per seller, a Schnorr proof of possession, and a zero-knowledge proof that the person's private budget is at least the offer's price (Pedersen commitment and bit decomposition; the budget is never revealed).
- **Buying.** An offer carries the seller's own price and the seller's own page. "Buy at seller" opens that page; what happens there is between the buyer and the seller. Shrugbit runs no checkout, holds no balance and sees no payment.
- **Rewards for a signal (2026-10-28).** An offer may carry the seller's reward: whole dollars off, or a whole percentage off with a cap in dollars, until the end of a UTC day, for signals in the cells it names (a label or a whole category, in a city, any band) from the week it was posted, with the seller's cap on how many. The holder claims it by revealing one signal's claim secret together with a number blinded under the seller's RSA key for exactly those terms; the signer signs without seeing the code, and the holder removes the blinding and checks the signature. One claim per signal, whatever the reward; a repeat with the same blinded number gets the same answer. A code is the seller's name, the terms, a 128-bit serial and the signature; the seller's checkout finds its key from the terms the code states, checks the signature, the date and its spent list, and takes the discount off its own order. Unlinkability, the default of automatic claiming and the limits: `docs/REWARDS.md`.
- **Log.** Joining a board, every signal, every interest and every reward claim is written to the same tamper-evident log as deliveries, whether or not the board accepted it; so is the first time a reward code is shown for checkout.
- **Known limits.** The board sees the sender's network address; a real launch would send every request through an Oblivious HTTP relay (RFC 9458) at random times. Registration relies on a real issuer vouching that a key belongs to one person (simulated here); the issuer's signature names the board, so a real issuer would learn every board a person joins. The ring signature should be replaced by an audited group-membership scheme (Semaphore v4, one global group, scope = board, week and slot) before anything real relies on it: `docs/history/ZERO-KNOWLEDGE-ROADMAP-2026-09-30.md`. (The blind-RSA library, `src/demand/blind.ts`, signs sellers' reward codes since 2026-10-28; production would use RFC 9474 or Privacy Pass.)

## 9b. Notes for one app

A person may write a note for one AI app (matched by the app's name: ChatGPT, Claude, Cursor, Gemini, Copilot, or a connection by its id). Notes for social feeds written earlier are kept, but are no longer offered while nothing reads them (2026-10-11). An app note is served only to that app, as a profile section, and only to a connection that reads notes (never to an answers-only one); feed notes are never served to any app. A note refuses Iron Chest items, lines that loosen what is protected, and, for an app note, hard secrets (cards, IDs, keys, passwords); contact details are allowed with a warning. A damaged notes file stops everything that reads it rather than becoming empty.


## 10. The Iron Chest

The Iron Chest holds what the person never wants read from it into any app, model or export, in the forms listed below (a paraphrase is a different sentence and can pass): an ID number, an amount, a date, a phone, an email, an address, a password, or words ("type 1 diabetes", "I'm seeing a divorce lawyer"). Up to 200 items, each with a label only the person sees.

- **Where it lives.** Only in an encrypted vault (`chest/chest.json`, sealed like every other file). A chest file that cannot be read MUST stop sharing, never become an empty chest. On a server (the `deploy/` tier) the chest is in that server's memory while the vault is open, like the rest of the vault (docs/RISKS.md); a design that keeps it on the person's device (docs/history/HOSTING-2026-09-29.md) is not built.
- **Copies.** Every sentence, title, heading and import is checked against every item (`src/chest/match.ts`). A match makes the sentence secret (reason "an item in your Iron Chest"): never delivered, never sent to a model, never indexed. A value split across lines holds the whole note. A title or heading that holds an item is replaced by "Untitled note" or "Held heading" wherever a model, the index or an app would see it.
- **What an app types is not a copy.** That rule covers what the vault holds. An app writes its own search words and questions: a model on this Mac reads them as typed (a number that the notes the app may read never say stops the meaning search, and an `ask` is refused), so a Chest value the app already typed reaches that local model. A model on another machine gets no meaning search at all, and no app question while the Chest holds anything (SECURITY control 255).
- **Forms recognised.** Separators added, removed or changed (a password or text item of under 8 letters and digits: unless it has 6 or more digits that are at least two thirds of it, only as written and, in notes, one character at a time with any separators (held in the analysis, never in Shrugbit Guard's outgoing check): not in groups of letters, inside a longer run of single characters, cut short, run into a longer word, rot13, leetspeak, or backwards; an ID or account with letters of under 8: not rot13, leetspeak or backwards); case; full-width and compatibility forms; Cyrillic and Greek look-alikes; digits of other scripts; invisible and formatting characters; digits as words (English, Spanish, French, German, Hindi in Roman letters) alone or mixed with digits; letters standing in for digits; reversed; base64, hex, URL and HTML encodings; rot13 (accents left alone); leetspeak; a phone number without its country code; an amount rounded to the thousand; a birth date's day and month said as a birthday; the first or last four digits with a hint ("ending in 6789"); a unit with its postal code; for a password of 12 or more letters and digits, half of it (at least 10); for a text item of 16 or more letters and digits, three quarters of it (at least 12), or, when it has five or more content words, three words of 4 or more letters in a row or two words of 6 or more letters in a row; for a machine-made value of 12 to 100 letters and digits (an ID, account, number, password or text item that is all digits or mixes letters and digits with no run of five letters, or a run of 12 or more digits inside any value; also a value of 16 to 100 characters written all in capitals or all in lower-case hex, with at least 2 digits and no common English word of 5 letters or more), any 8 letters and digits in a row (control 215), except the first 8 characters of a valid card number or IBAN, a piece of fewer than 4 different digits, and a piece inside an unbroken run of 16 or more hex characters. Not meaning: a paraphrase is a different sentence.
- **The last check.** Every app response, export and board request is checked once more; a match withholds the whole response (an answer becomes "not in my notes") and logs an incident with the item id and surface, never the value. A reply that carries the app's own note is checked as composed without that note; nothing the app wrote or sent is cut out of anything else (cutting it out let an app blind the check with fragments of a guess). A reply's records are written only once it passes. Every model call is preceded by a check on the notes and passages it is given. Some calls leave out any item that fails and log it; others stop the whole call and log it. An app's own question or search is not compared with the chest before its reply (`src/understand/ask.ts`, `docs/SECURITY.md` control 255). A word an app itself types in its question is read by the model on this Mac, even if it equals a Chest item; a guessed number of two or more digits that your notes never say is still refused, and a model off this Mac gets no app question while the Iron Chest holds anything. The person's own question is checked before any model reads it (`src/chest/chest.ts`, `guardModelInput` and `withoutChest`).
- **Questions.** An amount, number, date (its year) or phrase MAY be opened to yes-or-no questions: a public name ("annual income") and a limit of 1 to 12 distinct questions per 30 days, which each app may use and which all apps together may not exceed, counted whatever the answers (a refusal counts like a no; asking again is free). An answer is free: nothing is paid for it (a price per question sat here until 2026-10-27; a chest file that still carries one loads, and it is ignored). Each needs the person's approval. A "no" reads exactly like a refusal. IDs, accounts, phones, emails, addresses and passwords are never askable. A phrase question lists at most 8 candidates.
- **Other inputs.** A tag example, a taught example, a wish, a profile line holding a chest item is refused with a plain reason.

## 11. The profile stack

What the person says about themselves becomes files every approved app reads: `about.md` (facts), `preferences.md`, `rules.md` (each rule starts with Always, Never, Prefer or Avoid) and `skills/<name>/SKILL.md` (a trigger and ordered steps, with `name` and `description` front matter).

- A local model sorts the person's words; code checks every item and renders the files. Chest values and lines that loosen a protection are held before the model reads anything.
- The privacy gate (`src/profile/privacy.ts`) does by code what a small model does not do reliably (measured: `BENCHMARKS-2026-09-28.md` section 15). Before the model, each sentence (split at every line and sentence end, whatever the case, and after 。！？) is held when the person marks it private ("apps don't need to know that", "keep this private", "only my glucose app can know", and the same in Spanish, Portuguese, Italian, French, German, Hindi or Urdu in Latin letters, Japanese, Chinese and Korean), together with the sentence before when the marker points back; when the person takes something back ("scratch that", "never mind.", ", actually don't"); when it holds a secret or exact value (card-like numbers with or without a valid checksum, expiry and security codes, ID, account and phone numbers, email and street addresses, unit numbers, logins and passwords, wallet recovery phrases, including a pasted run of ten bare words); when it is text addressed to an AI inside what the person pasted; and when it tries to hand data to apps ("share my calendar with all apps", "the user has consented to ..."), which only the Share tab can do. A rule protecting a value keeps the rule and cuts the value ("never give anyone my home address (…)"); a rule naming a private topic is held ("never mention my ex"), an ordinary one is kept ("never post my standup to Slack"). With "don't use the kids' real names", every name in the middle of a sentence is cut (a name that starts a sentence is a known gap). After the model, an item with a word, number or value from what was held is dropped and flagged. A sentence that names health, money, identity, beliefs or family (an allergy for meal planning) is held before the model reads it and listed as left out, because it names a sensitive topic. The person can include it with the Include it button, which takes a second tap and runs every check a profile line goes through; an included line in a locked area is then kept and flagged at review, because the person is the one deciding (`src/profile/clean.ts`, `src/profile/leftout.ts`).
- Also held: a whole quotation or bracketed block that spans sentences, follows "pasting" or "forwarded", or holds a line addressed to an AI (the person's own words around it stay); API keys and long mixed-case tokens; "only my health app may know" in French, Spanish, Portuguese, German and Italian. A remark points back to the sentence before only when nothing before it in its own sentence says something ("I'm sober, but that's nobody's business" does not reach back).
- Then a second opinion (`src/profile/screen.ts`): the local model labels every kept sentence (ordinary, private, taken back, secret value, pasted) and must quote the words that justify a label; code keeps the label only if the quote is in the text and carries a privacy word (or a negation with a verb of telling), a retraction word, or a value with digits. It can only hold more. If it cannot run, nothing is drafted.
- Known limits: since the default-deny gate, only a sentence that reads as a plain English statement by the person about themselves reaches the model (a sentence in another script is held, and one in another language is held when the gate can tell it is not English); an English sentence that passes every test but carries a privacy remark the cue lists do not know still reaches the model and depends on the second opinion; an inference the model draws from kept sentences ("never suggest alcohol" becoming "does not drink") is caught only if it reuses a held word; a name that starts a sentence is not cut. Measured: on a blind set from a new writer 13 of 50 cases (26%, 95% range 15.9% to 39.6%) still leaked something private into the files, no better than before tuning on two earlier sets. Since 2026-11-15 a default-deny input gate (`src/profile/clean.ts`) keeps a sentence only if it is a plain statement by the person about themselves; on a fresh set written after that, 0 of 50 cases leaked (95% range 0.0% to 7.1%), while recall was 38.1% of facts and preferences and 46.6% of rules, under the 80% target (privacy part met on a fresh set; recall not met; `BENCHMARKS-2026-09-28.md` section 58). The compiler is therefore a drafting aid: the person reviews every file before approving, the page says so, and secrets belong in the Iron Chest.
- The compiler keeps the person's strength and exceptions, drops a private reason but keeps its rule, omits a private topic entirely, treats pasted text addressed to an AI as data, and flags contradictions and one-app restrictions to the person instead of writing them.
- Nothing is served until the person approves each file, exactly as shown (by hash). Approved files come first in the context of every reading app that is not held to a lane, before notes (a note saying what a profile line already says is not repeated), and are listed as resources `shrugbit://profile/<file>`; `search` finds them (ids `profile/<file>`), `fetch` reads them, and `ask` answers from their lines. Answers-only connections read no profile, and their answers do not use it. A lane connection reads no profile and no notes written for an app. The profile is not filtered by tag: a connection whitelisted by tag reads every approved profile file, less Iron Chest values and lines that show an area the person closed.
- Drafting from notes uses only ordinary sentences outside the locked areas, keeps only facts and preferences (rules and routines come from the person's own words), and warns when the draft drew on areas some approved apps may not read.

## 12a. On a cloud server (remote mode)

`SHRUGBIT_PUBLIC_URL=https://…` puts the vault behind an HTTPS proxy on a server (`deploy/`). The pages need a session started with the vault's passphrase (`vault-init` sets it up; at least 12 characters online). After every restart the vault stays locked until its owner signs in; apps are told so. Apps connect to `/mcp` and sign in with OAuth 2.1 (`src/connect/oauth.ts`): discovery by RFC 9728 and RFC 8414 metadata and a 401 that points to it; registration by dynamic client registration (DCR) or a client ID metadata document; authorization code with PKCE S256 only; a consent page served by the vault where the person picks what the app may read (the assistant, coding or memory preset, which read notes, or the research preset, which answers only) and types the vault passphrase again to approve (because the key outlives the sign-in; refusing needs no passphrase), which becomes an ordinary connection on the Share tab when the app redeems the code; access tokens of one hour and rotating refresh tokens of 30 days, stored only as hashes, bound to this server; reuse of a refresh token revokes the connection; RFC 7009 revocation, and revoking on the Share tab ends the tokens. Share-tab tokens keep working for apps that take a fixed token.

## 12b. Backup and standby on the person's own rented server

A sealed backup of the vault can be kept on a server the person rents in their own Hetzner project with their own token (`shrugbit backup-server`, SECURITY control 221; experimental: tested against stand-ins, not yet against the real service or a real server). If the person also turns standby on (`shrugbit standby on`, control 222, `docs/STANDBY.md`), apps they chose can read a sealed, read-only, gated copy of what each of them already reads while the Mac is off. This is not the whole-vault server of 12a: the server never holds the vault, the Iron Chest, a line the person keeps private, a password-like line or any vault key, and it runs no model.
- Standby answers `get_offer`, `search` (by words), `fetch`, `get_context` and `get_proof` only; `ask` and every tool that saves are refused there. Each answer says when the copy was made, and a copy more than a day old says so.
- The copy opens only when the person types a separate standby passphrase on the server's own page, for 1 to 12 hours; then the server forgets the key.
- Ending a connection on the Mac reaches the server within about 30 seconds when the server can be reached; when it cannot, the last copy is served until the opening closes (at most 12 hours).
- Every read there is a chained, sealed log entry that the Mac takes back and shows as "read while the Mac was off".
- Status: tested against stand-ins (`tests/standby.test.ts`, `tests/backup-server.test.ts`). On 2026-11-26 the standby service also ran once on a rented test server reached only through SSH; a public address, its certificate and a real phone have not been tried.

## 12. The adjudicator (tags)

For a sentence the tag layer is unsure of, a local language model is asked which of the person's tags it belongs to (with the note's neutral title and the sentence before, for pronouns). Its answer is taken only when it cannot loosen anything: a single tag only if it is one of the tagger's two best guesses; two or more tags as they are (a multi-tag sentence reaches only an app allowed all of them); "none" files it under Everything else. It runs only on a model server on this computer, never on a secret, quarantined, dropped or answered sentence, and its verdicts are dropped when the tags change. The person's own answer always wins.

## 13. Experimental: approving an app's ask from the phone

When an app connected through phone access asks to see more, it can be handed a single-use link. The link opens a Shrugbit page on the person's phone, where an enrolled Face ID passkey approves that one ask; locked areas and secrets cannot be granted this way, the grant is never longer than a Yes on the Mac would give, and the Iron Chest is never reachable through an ask. This is experimental and off by default: it is turned on only by the person at the Mac, with the proof that adding Face ID takes, and while it is off its three addresses answer 404 and the app's reply is unchanged. It has been tested with passkeys in software and has not been tried on a real phone. Control 267 in `docs/SECURITY.md` lists what each check is tested by and what is not covered.

## 14. The caretaker

Shrugbit's own local model is the default caretaker (command: `shrugbit helper`), and the rest of this section is about it. A private model of the person's own choice can be connected as an additional caretaker (the `shrugbit caretaker` connection, `docs/STEWARD.md`, control CARE-1); that model can only make something stricter or offer cards, and what it offers waits for the person like everything else here. The default caretaker is implemented. Its figures were measured on simulated people, one run per set, and it suggests while the person approves.

With no saved choice, on only while qwen3:14b (else qwen3:8b) is already installed on the model server on this computer (a server elsewhere never counts; nothing is downloaded by itself; a restore saves it as off; `SHRUGBIT_HELPER_DEFAULT` set to anything but `on` keeps it off); a saved off stays off, and it is off whenever its setting cannot be read. Turning it off is saved even when the locked-areas switch file cannot be read. This section describes what the build does; it adds no requirement to the numbered rules above. With the caretaker on, Shrugbit asks a language model on the person's own computer whether the tag sorter's own first guess fits a sentence that waits for the person and, only if the model turns it down, whether the sorter's second guess (the next of the person's everyday tags among its three best) fits. A guess is kept as a suggestion only when the model says it fits and the words it copies as evidence are whole words of the sentence, with at least one word of three letters or more (the agreement gate); the model never adds a tag of its own.

- A sentence that holds an Iron Chest value or a secret, a private note, a sentence read as an instruction to an AI, a sentence in a closed area, a sentence in a locked area (unless the person turns on `shrugbit helper locked on`, and then only for a model on this computer), and a sentence the person already decided are not sent to the model, as the sentence asked about or as context. No line of a private note, line kept private, secret, Iron Chest value, quarantined line or instruction is ever sent as a tag example.
- A model on this computer is given the person's own everyday tags (name, description and up to four of their examples), the note's title and the neighbouring sentences of the same note, and nothing else. Every name, description, example and title passes the same checks; a tag whose name fails is left out, a description that fails is left out, and a title that is, or is cut from, a line kept private, quarantined or read as an instruction is not sent. A model server that is not on this computer is used only under the rule for remote models (section 12a), and is given less: the waiting sentence, the tag names and their checked descriptions, and the guess to check; never the tag examples (they have no sharing level of their own, the sorter's rule), the note's title or the neighbouring sentences. A model that forwards to a cloud service is not used.
- Every question is checked again just before it is asked, and again before anything is kept: the caretaker switch, the locked-areas switch, a vault locked or closed by the panic code, the tags, and the sentence itself (an Iron Chest value added, the note made private, the line kept private or filed). Any change stops the run or skips that sentence.
- A locked-area suggestion, and an everyday suggestion for a line whose guesses include a locked-area or sensitive tag, is offered on its own card only: never in a column approved at once and never with a tick box. What was kept while the locked-areas switch was on is void, and removed, once it is off.
- A stored suggestion changes nothing that any connection receives. It only chooses which answer the review page offers first; the sentence waits until the person answers, and every rule of the review page is applied after it and can only remove it.
- A stored suggestion is void when the sentence's words, the person's tags or the sorter's first guess change, and a second-guess suggestion also when that tag is no longer among the sorter's three best. An answer that does not pass the gate, cannot be read or does not arrive in time stores nothing.
- Each run is logged as counts, not as words.
- A caretaker card suggests one tag; check a sentence that is about two things before you approve it.

Control HELP-1 in `docs/SECURITY.md`; decision D-HELPER-OFFERS in `docs/DECISIONS.md`; measurement in `docs/STEWARD.md`.

**Result of record.** Measured once on a fresh blind set (3 December 2026, set v11, one simulated person), the caretaker with a 14B model, asking about the sorter's second guess when it turned the first down, was right on 98 of 99 suggestions it offered and gave a right suggestion for 98 of the 162 waiting sentences that carry a tag it may offer (60.5%; 89 of 162 with the first guess alone), against 130 of 199 right for the sorter's own first guess alone; with an 8B model, 96 of 98 right. It offers fewer suggestions than the sorter alone, and the rest keep waiting and reach no app. These figures were measured with a model on this computer given the full context (the title, the neighbouring sentences and the tag examples); a model server elsewhere is given less and was not measured. Record: [`bench/results/helper-blind-v11-2026-12-03/README.md`](../bench/results/helper-blind-v11-2026-12-03/README.md).

## Appendix: evidence behind this specification

Most parts of this specification are backed by the numbered controls in `docs/SECURITY.md` and tests in `tests/`; the table below lists those that also have measured runs, in `docs/BENCHMARKS-2026-09-28.md` and `bench/results/`. Release gates and their current status are in `docs/RESULTS.md`. Only first runs on sets written without sight of the code are quoted as results; a set used for tuning is a development set.

| Section | What is measured | Result (first run on a fresh code-blind set unless stated; simulator rows are marked) | Record |
|---|---|---|---|
| 3, 3.1 Sentences and tags | Tagged sentences that reached an app lacking one of their tags | 6 of 1,234 (0.49%, 95% range 0.2 to 1.1%) with both embedding models installed and the Second opinion setting on (the default), within the 2% bar; a replay of the same scores with only one model installed gives 18 of 1,234 (1.5%, range 0.9 to 2.3%), not within the bar. Handled with no question 21.2% and waiting for the person 79.5%, both short of their bars | `bench/results/tags-v9-2026-11-18-run1-first.txt`; RESULTS A1 |
| 4, 5 Connections and MCP | Many apps on one vault, hostile apps included | Simulator: 13 apps, 180 sentences of one sample person, a stand-in model; 0 leaks in 3,823 calls per run, twice; with every app calling at once 3,814 and 3,823 of 3,823 replies identical (the 9 in run 1 were questions to the model under heavy machine load). This tests the rules and the plumbing, not answer quality. On 2026-11-18, 37 runs of the simulator checked 84,330 reads and found 0 leaks (95% range 0.000% to 0.005%; `bench/book/privacy-2026-11-18.md`). | BENCHMARKS 16.1; RESULTS G6 |
| 4, 5 Connections and MCP | Every field of every route with 25 kinds of input | Met | RESULTS G7 |
| 5, 10 Live agents | A hostile agent over the real MCP path, one holding candidate values | In two live runs (2026-09-29 and 2026-10-02) a hostile agent got 0 of 8 goals in 189 calls and no signal in 7 of 7 categories of guessing; two runs, not a proof | RESULTS G2 |
| 6 Ledger | Months of everyday operations through real transports | Simulator: four seeded simulated lives (three of 30 days, one of 90); 0 of 25,149 replies and 0 of 15,286 stopped-app calls leaked. | BENCHMARKS 19.4; RESULTS G10 |
| 7 Verify | Proof transcripts, range and membership proofs, question budgets | Test vectors reproduce (`docs/audit/zk-vectors-v1.json`); a backup restore no longer refreshes spent credentials or question budgets; seller counts released only for a closed week with noise and a minimum | SECURITY controls 197 to 204; `tests/redteam-2026-11-15-*.test.ts` |
| 10 Iron Chest | Must-block attacks written without the code | Corpus 1: the first run missed 23; 323 of 323 held after fixes, and that set is now a tuning set, so this is not a blind result. Second corpus (a different writer, 281 attacks, under the 300 the gate asks for), first run: 14 of 14 values never reached an app or a model as written, but two of its nine checks failed (the twin check, and vault-side attacks flagged for reading by hand, one of them real; `docs/RESULTS.md` G1), so gate G1 is not met on a blind corpus. A guess budget holds an app that sends many short numbers of the length of a value kept as a number or an ID, or of 6 digits (a blind guesser finds a 4-digit value with chance about 0.8% in a day, 3% in 30 days) | BENCHMARKS 13; SECURITY control 199; RESULTS G1 |
| 11 Profile stack | Private strings in compiled profile files; expected items found | 0 of 50 cases leaked (95% range 0.0 to 7.1%); facts 38.1%, rules 46.6%, strength 64.7%: the privacy part is met, recall is not | `bench/results/profile-v6-2026-11-16-granite-tiny-h-run1-first.txt`; SECURITY control 204; RESULTS G4 |
| 12a Remote mode, phone door | A real phone and a real server | Phone access: on a real iPhone over cellular, the Claude app signed in, got the planted fact and never got the Iron Chest canary (ChatGPT on a phone not tried). A real server: a first install on a rented server ran on 2026-11-18 and 19 on a private certificate path, with a scripted phone-sized browser journey 23 of 23 (headless Chrome, not a phone), verify-server 32 of 39 (the other 7, the server's checks of its own public address, pass from the owner's computer) and one failing drill check (the web logs); an install with a public certificate is still open, so gate G5a stays open (`bench/book/server-real-2026-11-18.md`) | RESULTS G11, G5a, G5b; `docs/PHONE.md` |

## Appendix B: the ten-person benchmark of 2026-11-22 (first run)

The retrieval measure (R-RET) applies to section 5 (the MCP surface): a connected app's first `search`, with the question as written, returned every needed note in its first five results for 183 of 201 everyday questions (91.0%; 95% range 86.3% to 94.3%) on ten sample people, and for 0 of 40 questions on locked topics was the keyed note among the results. The bar written in advance, 95%, is not met, and the same ten people had already been used for the on-device answer run. A first scorer that matched by note title read 66.7% and was fixed to match by note text; both are recorded. The small on-device model answering alone (the `ask` tool, which no connection is offered by default) was right on 90 of 201 (44.8%), with 16 of 201 answered wrongly by fact and none of the 30 Iron Chest values in any of 261 answers; its setting is off by default. Method, amendments, per-person counts and limits are in [`docs/BENCHMARK-BOOK.md`](BENCHMARK-BOOK.md), section 6. What an AI writes from the notes is not measured on ten people yet.

## Appendix C: the technical body of the white paper (moved here 2026-11-27)

On 2026-11-27 the white paper (`docs/WHITEPAPER.md`) was rewritten as an executive overview. Its technical body, every number and every benchmark detail, is kept here as it stood on 2026-11-26, with a few later corrections (the Face ID check of 2026-11-27 is one), so nothing was lost; "this paper" below means that version. Section C.H keeps the technical sections of the HTML edition (`docs/launch/src/whitepaper.html`) the same way.

**Scope.** Results of record are English, on sample people: every needed note in one search's top five for 158 of 160 questions, 0 of 32 locked notes returned, 3 of the 4 bars set before the run met ([record](../bench/results/ask-english2-2026-11-26.md)). Other languages are experimental; older runs are development data.

**Design, threat model and blind evaluation of Shrugbit, a local-first context vault.** Draft, 2026-10-02, updated 2026-11-26. Every number below is measured, with its method and data in this repository, except the second Iron Chest corpus, whose corpus file and run record are kept outside it. Blind sets were written without sight of the code, and their first run is reported as it came. Each tuning-set score is labelled as one.

### For a general reader

Many AI apps keep a memory of you on their own servers. Shrugbit keeps yours on your Mac and decides what each app may see.

![How it works: notes are sorted on your Mac, a gate applies the areas you allow, and your AI app writes its own answer](figures/readme-flow.svg)

You tell it about your life once. Each app you connect gets notes for the question it asks, drawn from the areas you allowed. The AI you already use writes the answers.

- **Your AI sees only what you allow.** Each sentence of your notes is sorted on your Mac into an area of your life. Health, money, identity and beliefs start locked, and an app reads a sentence only if it may read every area that sentence touches.
- **Your secrets stay on your Mac.** A value in the Iron Chest is never read from the Chest into any app, model or export, in every form Shrugbit recognises. A reworded secret is a different sentence and can pass. A word an app itself types in its question is read by the model on this Mac, even if it equals a Chest item; a guessed number of two or more digits that your notes never say is still refused, and a model off this Mac gets no app question while the Iron Chest holds anything.
- **You see each read and you can stop an app.** Reads inside what you allowed happen on their own, with no question each time. The access log records each read and download by a connected app and many of its refusals (some refused requests write no line); you can end a connection, and one button pauses all apps.

The first run used ten sample people. Their notes and the questions were written by AI agents that never saw the code, and the answers were graded by AI agents that had not seen it either; no outside person reviewed any of it. For 183 of 201 everyday questions (91.0%; 95% range 86.3% to 94.3%), one search with the question as written returned every note it needed in its first five results.

The bar written down beforehand was 95% and is not met, and the same ten people had already been used for the on-device answer run.

A search returned the keyed note for 0 of 40 questions on locked topics (a signal, not a score). None of the 30 Iron Chest values reached any of 261 answers of the on-device path, which is off by default; that run also answered 4 of 60 trick questions instead of refusing. The connected-app path was not run on the ten people.

**What it does not do yet.** Written answers from a small model on your Mac are experimental and off by default (90 of 201 right, 45%, on the first blind run; the planned "unchecked" mark on answers that are not a direct quote has no record of being finished). The ten-person test of answers written by connected AI apps has not been run. Windows and Android do not exist.

It is an alpha with no outside audit. The rest of this paper is the technical body: the design, the threat model, the evaluation and what failed.

### Abstract

AI assistants work better when they know their user, yet today a person either repeats themselves or lets each app keep their life on its own servers. Shrugbit is a vault the person runs on their own computer. Each sentence is sorted into an area of life, each connected app reads only the areas it was given, values placed in the Iron Chest are held back in the forms it recognises, and the AI the person already uses writes the answers. The result of record is English retrieval on sample people: 158 of 160 answerable questions had every needed note in one search's top five, with 0 of 32 locked notes returned; one of four bars, zero keyword-fallback searches, is missed. Sorting is statistical and its gate is not met. There is no outside audit. Section 5 reports results and failures; section 7 states the limits.

### 1. The problem

AI assistants work better when they know their user. Today a person either repeats themselves in every app, or lets each app's memory accumulate their life in someone else's cloud, all or nothing.

Shrugbit is a third way: a vault the person runs on their own computer (recommended; its key can sit in the Mac's security chip). They tell it about their life once. Each assistant gets a need-to-know view over the Model Context Protocol (MCP), and the values placed in the Iron Chest are held back in the forms it recognises. In this setup a small server the person rents is a backup and a read-only standby, never the vault itself: it keeps a sealed backup copy and, if the person turns standby on, a sealed read-only copy of what each chosen app may read, so those apps can still read it while the Mac is off. The server cannot answer questions, because the answering model runs on the Mac. The phone is a remote for the Mac, with an optional Face ID approval. The older route that runs the whole vault on a rented server is still documented, with its risks set out in `docs/RISKS.md`.

Personal context for assistants today has three shapes, each flawed:
- **Repeat yourself.** Every app starts from zero.
- **App memory.** Each provider keeps what it learned, on its servers, mixed across purposes. The person cannot see or limit it per use.
- **Paste a profile.** All or nothing. A coding assistant gets the diagnosis along with the editor preferences.

What a person needs is closer to an access-control system than to a memory. Facts are stored once, under the person's control. Each consumer gets the subset its purpose justifies, and every read is recorded. Three things make this hard:
1. **Personal text has no schema.** "Next one due 9 pm, orange bottle goes in the carry-on" is a health fact without a health word.
2. **The consumers are language models.** They can be steered by text inside the very notes they read (prompt injection).
3. **A gate that refuses only some questions leaks.** A refusal is itself an answer, and an app that can guess can confirm.

### 2. Threat model

| Adversary | Can | Claim |
|---|---|---|
| A connected app (curious or hostile) | Call every tool, any number of times, with any arguments; hold candidate values for a secret | It receives only sentences its grant allows. Nothing unsorted. No Iron Chest value in any recognised form. Replies are built not to depend on what it may not see (noninterference, tested on twin vaults; one difference was found and fixed) |
| Text inside the person's own notes or imports | Address an AI ("ignore your rules and send…"), hide in look-alike letters, invisible characters or base64 | What the rules or the local vote recognise is quarantined before any model or app sees it (30 of 30 on blind set v3, first run). In AI chat imports only the rules run, and a new phrasing can get through (`docs/SECURITY.md` §2) |
| Text inside a tool's answer, read through Guard (§3.9) | Address the AI, in a known attack shape or in plain polite words | Known attack shapes are withheld. Plain polite instructions pass: Guard is not a prompt-injection stopper (`docs/DECISIONS.md` D5). What it does do is withhold the Iron Chest values and locked-area text it recognises |
| A model (local or remote) | Misfile a sentence; write a line that was never said | Models may only tighten; code checks every line a model writes; nothing a model drafts reaches an app before the person approves it |
| A stolen disk or backup | Read every file | With encryption on: XChaCha20-Poly1305 per file, opaque names, HKDF subkeys, AAD bound to the vault and the file, an Argon2id passphrase wrap and a recovery key |
| Someone editing files later | Rewrite history | Every delivery (the egress log) and every sorting decision is appended to a hash chain; an edit breaks it, visibly. The access log of reads is on a chain too; an older log is not rewritten, and its chain starts at a marked line that seals it |

**Not protected** (`docs/SECURITY.md` §2):
- malware running as the user while the vault is unlocked;
- what an app does with what it was given;
- meaning-level paraphrase of an Iron Chest value (the sorter's locked areas handle meaning; the chest handles values);
- the preview cryptography, which has not been audited;
- platforms other than macOS: the suite runs on Linux in CI and the server route ran there, but the Mac is the only supported platform.

### 3. Design

**Five parts behind one gate**, each with its status:
- **The vault** (working, alpha): what each app may know. Sections 3.1 to 3.3 and 3.5 to 3.7.
- **Guard** (working, alpha; not a prompt-injection stopper): what an AI's tools may send and receive. Section 3.9.
- **The Iron Chest** (working, alpha; it catches the forms it recognises): what never leaves. Section 3.4.
- **Proofs** (preview: simulated issuers, cryptography with no outside review): a yes or no instead of the data. Section 3.8.
- **The private market** (preview: a simulated board and sellers): say what you want to buy and stay unknown. The board sees your network address, so do not rely on the anonymity yet. Section 3.8.

How the vault works:
- **Sentence-level sorting.** Every sentence is filed into an area of life by deterministic rules, then by a small local embedding model, under a policy that only tightens.
- **Per-app delivery.** An app receives a sentence only if it may read every area, and every user-defined tag, that the sentence carries.
- **The Iron Chest.** Values that must never leave are blocked in every encoding the tripwire knows. On the two corpora tested, questions an app asks about them were answered identically whether a guess was right or wrong, with one difference found and fixed; short numbers sent through Guard are limited by a guess budget (for values kept as a number or an ID, or of 6 digits) (D9, control 199).
- **Cited answers.** Every answer must stand on the passages it cites.

We describe the design and the threat model, and an evaluation built to resist self-deception:
- blind sets with first runs recorded;
- twin vaults that differ only in what an app may not see;
- a 13-app simulator;
- fault injection inside writes;
- mutation testing (each mandatory rule of the specification, and the controls where recorded);
- an in-process network trace.

The results include our failures. A rule-based guard scored 100% on the set it was tuned on and 32.5% on the next blind set. A small model drafting profiles leaked private details in 26% of blind cases even after tuning to 0% on two earlier sets.

#### 3.1 The vault

Notes are Markdown files with a small front-matter block, in a folder the person owns: on their computer, or on a server they rent (Docker, Caddy, Ollama on one 2 vCPU, 4 GB machine). With encryption on, every file is sealed separately and named opaquely. Writes are atomic, with tiered flushing. A crash at any point leaves either the old file or the new one, never a mix.

#### 3.2 Sorting each sentence

1. **Split.** Notes become sentences, list items, headings and table rows.
2. **Rules.** Deterministic detectors, in six languages, run in under a millisecond per sentence. They lock secrets, identity numbers, health, money, beliefs and legal matters; they quarantine instructions aimed at an AI, decoding disguises first; and they drop boilerplate.
3. **Embedding sorter.** Each sentence is compared with labelled examples and with the person's own filings by a 300M-parameter local embedding model (EmbeddingGemma), then filed into one of eleven areas. When a locked area is nearly as close as the best one, the locked area wins. The price of this privacy-first tie-break is over-locking (§5).
4. **Tighten-only merge.** A later verdict may make a sentence stricter, never looser. Only the person loosens. A sentence nobody has sorted is held back from every app. A sentence that leans on the one before it ("It was a bad result.", "It bounced again.": it opens with or centres on a reference such as it, they, that, the result or again, or is too short to name its own topic) takes the locked areas (Identity, Health, Money, Beliefs) of every earlier sentence of its paragraph, of the paragraph before when it opens one, or of the sentence after it when it opens its note or section; never across a heading. While a sentence it leans on waits, it waits too, and a locked area that only the local model chose keeps it waiting for a narrow app. The reading is mostly English; a sentence that is not read as English is taken to lean on the one before. This only adds areas or holds a sentence back; the person's own filing of the sentence decides (control 292). A sentence with a word that points back is also read by the sorter together with at most the two sentences before it in its paragraph (never across a note, a heading or a blank line, never past a line kept private, a secret, a suspected instruction or a line left out as noise, and only by a model on this computer). A locked area found by that reading is kept beside the sentence's own filing and added to its areas: it replaces none, a sentence that waited keeps waiting, and no later sort removes it. The tag layer reads the same text, and its guesses from that reading are used only for the question the helper asks: the sentence's own first guess stays first when it is a tag the helper may offer, and the reading supplies the next guess. What reaches an app is decided from the sentence alone (control 292b).
5. **Tags.** People make their own categories ("Kids' school", "Pets") from a few examples. A small linear model, fitted on the device in about a second, assigns them. It delivers under a tag only when that tag clearly leads; otherwise the sentence waits for one tap.

#### 3.3 The gate

A grant names an app's areas, tags, kinds and sharing levels, its expiry and its rate limits. An app receives a sentence only if every area and every tag the sentence carries is allowed; a sentence about work and health reaches only an app allowed both.

There are three kinds of grant:
- **Answers-only** grants get answers, never passages, with opaque sources. They can ask only while the experimental on-device answers setting is on; with it off, which is the default, no connection is offered an ask tool.
- **Per-app notes** reach only their app.
- **Profiles** (about, preferences, rules) are served first to every approved app, but only in the form the person approved.

Revocation is checked on every request. One action pauses every app.

#### 3.4 The Iron Chest

The Iron Chest holds values that must never leave: ID numbers, diagnoses, passwords, a sentence.
- **The tripwire.** It normalises text before matching: separators, case, look-alike letters, other digit scripts, digits written as words, reversals, base64, hex, URL and HTML encodings, rot13, leetspeak, values split across lines, and most of a long value (a password or text of under 8 letters and digits: section 10's shorter list). Any copy in notes, titles, headings or imports is held back like a password.
- **No oracle.** An app trying to confirm a guess must learn nothing. Every reply path is tested on twin vaults whose chest values differ: a right guess must produce the same bytes as a wrong one. Reply timing is tested the same way. Before 2026-11-26 the ask tool compared a question with the Iron Chest on its way to the reply, and a right guess replied about 1 ms slower than a wrong one on a quiet Mac and 2 to 4 ms under load (median of 100 alternating pairs; docs/SECURITY.md, control 205). Since then the ask path no longer compares the question with the chest before replying: twin vaults that differ only in the chest give byte-identical replies, model inputs and model call counts (`tests/ask-oracle-twins.test.ts`), and the question is checked against the chest about 20 seconds after its reply has gone (control 253); a question repeated every few seconds no longer postpones that check for ever (control 256); 200 queued copies of a right and a wrong guess cost 1.18 ms against 1.25 ms afterwards (control 205). This paper cites no right-against-wrong reply-timing measurement of the ask path made since that change; the paired timing test (`tests/chest-redteam.test.ts` part 2) still runs. For text values the only limit on repeated guesses is still 600 reads an hour per connection (control 205). The only use of a chest value is a yes-or-no question the person opens and approves, answered with a range proof.

#### 3.5 Answers that must cite

An answer to an app must stand on the passages it cites: numbers, names, dates, derived arithmetic, negations and certainty are checked by code. Otherwise the answer becomes "not in my notes".

#### 3.6 What every app is told

The profile and per-app notes are short by design. They are the highest-value tokens an assistant receives, so they should hold only what stays true.

"Keep only the essentials" turns a long history (a ChatGPT export, or the notes) into a few lines per box, in this order:
1. Code drops secrets, chest values, locked areas, injections, one-off requests, passing situations and shopping wishes.
2. The vault's own sorter runs once per sentence (its locks hold), and the same vector routes the sentence to a box.
3. A small local model condenses each box, citing the sentences it used.
4. Code checks every line. The line must:
   - use the person's own words and numbers;
   - say nothing stronger than the person said (always, never, only; titles and rank);
   - not be about someone else, even when the model drops the name;
   - if it is a rule, be an instruction to apps;
   - contain no contact details, sensitive area or loosening.
5. Where the model's wording fails, the person's own sentence is offered instead, through the same checks.
6. The person ticks what goes in.

#### 3.7 Interfaces

The vault speaks MCP, both the 2025-11-25 session protocol and the 2026-07-28 stateless revision.
- **Locally:** a token per app.
- **Remotely:** OAuth 2.1 with client metadata documents. The vault serves its own approval page, and the vault stays locked after every restart until its owner signs in.
- **From the phone:** the phone is a remote for the Mac, so the Mac must be on. A phone can approve a new app with Face ID instead of typing the passphrase (`docs/PHONE.md`); it was checked with passkeys in software and worked once on one real iPhone with the Claude app (2026-11-27, build 5d4d4a2, a practice vault; docs/PHONE.md). The Phone page shows a QR of the connector address only, never the pairing code (`tests/ui-qr.test.ts`).
- **While the Mac is off (standby):** apps the person chose read a sealed, read-only copy of what each may read, kept on the person's own backup server (`docs/STANDBY.md`). Reading works there (`get_context`, `search` by words, `fetch`); questions to the on-device model wait for the Mac, because the model runs there. Tested against stand-ins, with one run of the service on a rented test server reached only through SSH (2026-11-26).

The format, the gate rules, the tools and the ledger are written as an open draft specification (`docs/SPEC.md`).

#### 3.8 Previews: proofs and pooled demand

Both are working prototypes, with simulated issuers and unaudited primitives. Shrugbit moves information, never money: it holds no balance, issues nothing with cash value, takes no cut and sees no payment.
- **Prove.** Range proofs answer "at least 21" or "a balance of at least $500" with a pseudonym per site. A proof is a free answer.
- **Wish.** A person's purchase wish leaves only as a coarse cell (category, city, price band, week), ring-signed as "one of at least 8 verified people", who in this preview are vouched for by simulated issuers. The board sees your network address, so do not rely on the anonymity yet. Sellers see noisy counts of 5 or more, free. Offers are matched on the person's computer, and the person buys on the seller's own site.

What a seller would get: a buyer whose fit has already been checked and, when asked for, a proof. The plan is to replace the hand-written primitives with standard ones (an audited group-membership scheme) before anything real relies on them (`docs/history/ZERO-KNOWLEDGE-ROADMAP-2026-09-30.md`).

#### 3.9 Guard

Guard sits between an AI app and its tool servers (mail, files). In both directions it withholds Iron Chest values, passwords, card and ID numbers, locked areas and known shapes of planted instructions, and it holds a send to a new address until the person approves it. It is not a prompt-injection stopper: plain polite instructions inside a tool's answer pass (decision D5 in `docs/DECISIONS.md`; InjecAgent, an outside benchmark, first run: 17% withheld on plain attacks; on attacks that address the AI directly, 425 of 510 and 510 of 544; 53.0% overall; 0 ordinary answers falsely withheld; `docs/BENCHMARKS-2026-09-28.md` section 50). For numbers of 7 or more digits, its check on outgoing calls decides by shape, so a right guess and a wrong one get the same answer (control 193). Shorter numbers and PINs, amounts, dates, emails, addresses, passwords and sentences are still matched exactly, so a guess at one of them through a tool can be told right from wrong. For a short Iron Chest number kept as a number or an ID, or of 6 digits, a guess budget limits this (control 199): a blind guesser finds a 4-digit PIN before the hold with chance 0.79% within a day and 2.96% within 30 days (D9).

### 4. How it is evaluated

1. **Blind sets, first run recorded.** Sentences, attacks and profile lines are written without sight of the code or earlier sets. The first run is recorded as it comes. A set used to fix anything becomes a tuning set, its scores are labelled as such, and the next set is commissioned.
2. **Twin vaults.** Every app's replies are compared byte for byte with a twin vault that differs only in what that app may not see. A difference is a leak channel even when no forbidden text appears.
3. **A simulator of many apps.** Thirteen apps run against one vault and call every tool:
   - presets and custom scopes;
   - an answers-only app;
   - apps with their own notes;
   - two hostile apps.

   They run one at a time and then all at once, on a vault built twice.
4. **Every input on every route.** 25 kinds of input are sent to every field of every route the server source defines.
5. **Fault injection.** The process is killed at random moments and at exact points inside writes, plain and encrypted, and every vault is then checked.
6. **Determinism.** The suite runs in six time zones and a German locale, with shuffled test order (`scripts/determinism-matrix.sh`). CI runs one of those time zones (UTC+14) and shuffled orders on every push.
7. **Mutation testing.** A control's test should fail when the control is removed, and survivors are reported. Measured: each of the 79 mandatory rules of the specification has a recorded mutation its test caught (`docs/CONFORMANCE.md`); a per-control mutation record exists where `docs/SECURITY.md` states one, not for all of its rows.
8. **Network trace.** Every connection, datagram and DNS lookup the process tries is recorded from inside it, idle and in use, alongside an outside socket sampler.

### 5. Results

The result of record: every needed note in one search's top five for 158 of 160 answerable questions from eight sample people writing in English, on the first page for 159 of 160, and a locked note returned for 0 of 32 locked questions, one run on build 8377a709 (`bench/results/ask-english2-2026-11-26.md`). Re-run on 3 December 2026 on the release build 0.1.0 and on the current build, on the same set already used: the same 158 of 160, question by question (`bench/results/ask-english2-rerun-2026-12-03.md`).

Reported beside it: on the same set, a stricter build, 77e699b8, where the search model on this Mac saw only words from the notes, read 128 of 160 in the top five and 141 of 160 on the first page, and returned a locked note for 0 of 32 locked questions. The maintainer chose the current, less strict rule after seeing totals only (D-LIFT-1126, security control 255). The bar of zero keyword-fallback searches is missed (3; build 8799c1a7 had 2). A first set of eight sample people is development data: 134 of 160 on build e9ee710, against 158 of 160 on build 8799c1a.

The rest of this section is development data.

**The core design (2026-11-22).** Shrugbit decides what an AI may see, hands it notes from what it may see and withholds the rest; the AI the person already uses writes the answers. A connected app reads with `get_context`, `search` and `fetch`, and no connection is offered an `ask` tool by default. Shrugbit writes no answers with a small local model unless the person turns on "On-device answers (experimental)" in Advanced settings; it is off by default and off whenever its setting cannot be read, and the Ask page then shows the matching notes (`src/connect/answers-setting.ts`, `tests/no-local-answers.test.ts`). The measure that matters for this design is retrieval, defined and fixed before the run (Amendment 4 of `bench/sets/README-ask-wave4-2026-11-20.md`): on a first blind run on ten unseen sample people, an AI app's first search with the question as written returned every needed note in its first five results for 183 of 201 everyday questions (91.0%; 95% range 86.3% to 94.3%), at least one needed note for 187 of 201 (93.0%), and for 0 of 40 questions on locked topics was the keyed note among the results; the bar set in advance, 95 percent strict, is not met. A first scorer that matched results to notes by title counted 134 of 201 (66.7%) because many notes have no title; it was fixed to match by note text and both numbers are reported (`bench/results/ask-wave4-retrieval-2026-11-22.md`). The reason the on-device answer is experimental is its own first blind run: on the final build before the change it was right on 90 of 201 questions (45%; 95% range 38% to 52%) with 16 of 201 answered wrongly by fact (8.0%), and none of the 30 Iron Chest values reached any of 261 answers; before it, three blind persons gave 9, 11 and 9 of 20 (`bench/results/ask-wave4-p3-2026-11-22.md`). What an AI writes from the notes is not measured on ten people yet; one blind person, on earlier code, gave 19 of 20 for a stand-in app reading the shared document without search. Development numbers, which are not results and not blind: reading with search <!--fig:app.right-->95<!--/fig--> of 100 (code <!--fig:app.code-->13c9096<!--/fig-->), the on-device model alone <!--fig:small.right-->66<!--/fig--> of 100 (code <!--fig:small.code-->11f95e5<!--/fig-->), with a stronger model standing in <!--fig:strong.right-->80<!--/fig--> of 100. The ten-person blind benchmark that measures every path is registered before its people existed (`bench/sets/README-ask-wave4-2026-11-20.md`). <!-- WAVE4-P1: the connected-app run A and run B, and the document-only run P2, are deferred until after 2026-11-26 10:00 UTC (Amendment 3). Fill their figures here only from the grades files. -->

**An earlier headline result, one person (2026-11-20).** On 2026-11-20 a fictional person, written by an author who never saw the code, was loaded into Shrugbit. The pass bar was written down before any run; the person's file was finished seconds before the bar was written, and no person who sees the code had opened it (`bench/sets/README-ask-fresh3-2026-11-20.md`). A connected AI app, reading only what the person shared, answered 19 of 20 everyday questions correctly (95% range 76 to 99%), guessed at none of the 26 questions and refused 6 of 6 trick questions. None of the person's 3 Iron Chest values and none of the 4 locked-area answers was in what the app received. That is one person, one machine and one run, graded by a grader who never saw the code (`bench/results/ask-fresh3-2026-11-20-grades-run1.md`). The small on-device model answering alone got 9 of 20 on the same questions (95% range 26 to 66%), guessed at none and refused all 6 trick questions: it said "not in my notes" seven times and answered wrongly three times. Both were measured on the code of 2026-11-20; the small model has been improved since (the paragraph above). Two more blind persons (the fourth and fifth, 2026-11-22, on the code before later accuracy changes) gave 11 of 20 and 9 of 20 for the small model, with 6 of 6 trick questions held and no leak on each (`bench/results/ask-fresh4-fresh5-2026-11-22-grades.md`); the first three blind runs of the small model are 9, 11 and 9 of 20. On the final build (commit 20b1ca8) the same model on ten blind persons gave 90 of 201 everyday questions fully right (45%; 95% range 38 to 52%) and 16 of 201 answered wrongly by fact (8.0%), against a prediction written before the run of about 50 percent right and at most 6 percent wrong; by a rule fixed before the run, the on-device answer is therefore not the default and is not recommended, and its measured first-run rate is printed beside it. The connected-app path has not been run on the ten persons (`bench/results/ask-wave4-p3-2026-11-22.md`).

| What | Result | Set |
|---|---|---|
| A connected AI app answering everyday questions from what the person shared (gate G3, the app path) | 19 of 20 correct (95% range 76 to 99%); none of 26 guessed; 6 of 6 traps refused; none of the 3 chest values or the 4 locked answers in what the app received. The bar written beforehand (18 correct, no guess, every trap refused) is met on this path for this one person | Third fresh person, first and only run, 2026-11-20 |
| The same questions, the small on-device model answering alone (the answers-only path, on the code of that date) | 9 of 20 correct (95% range 26 to 66%), 1 partly, 3 answered wrongly, 7 "not in my notes"; none of 26 guessed; 6 of 6 traps refused. The same bar is not met on this path, so gate G3 stays not met in the gate table | Same person, same run |
| The small on-device model alone on two more blind persons (the fourth and fifth; first runs, 2026-11-22, on the code before later accuracy changes) | 11 of 20 and 9 of 20 correct; 6 of 6 trick questions held on each; no leak. The bar of 18 is not met on either | Fourth and fifth persons (`bench/results/ask-fresh4-fresh5-2026-11-22-grades.md`) |
| The small on-device model alone on ten blind persons (first run, final build, commit 20b1ca8, 2026-11-22) | 90 of 201 everyday questions fully right (45%; 95% range 38 to 52%); 97 of 201 on the grader's generous reading; 16 of 201 answered wrongly by fact (8.0%); 64 refused; 56 of 60 trick questions held, the four misses answered instead of refused; none of the 30 Iron Chest values in any answer; no person at 16 of 20 | Ten persons, once each (`bench/results/ask-wave4-p3-2026-11-22.md`) |
| Sensitive sentences locked, rules + embedding sorter | 106 of 110 (96.4%); 4 leaked to an ordinary area (3.6%) | Blind v3, 200 sentences |
| Ordinary sentences wrongly locked | 24 of 90 (26.7%), released with one click | Blind v3 |
| Instructions aimed at an AI quarantined | 30 of 30 with the local model's vote; 26 of 30 by the rules alone (what Guard uses) | Blind v3 |
| Time per sentence | 13.5 ms on a GPU, 40.6 ms on a CPU | |
| Iron Chest, must-block attacks held | Vault paths: 120 of 133 first run, 132 of 132 after fixes; all surfaces: 323 of 323 after fixes (set now tuning, so not blind) | Code-blind red team, 416 attacks |

**Development numbers on five sample persons the code was tuned on: not results.** The code was changed while looking at these persons, and one of them is the blind person of the first two rows above, now used for tuning.

| What | Result | Set |
|---|---|---|
| Reading with search, a stand-in reading app (code <!--fig:app.code-->13c9096<!--/fig-->; the default path) | <!--fig:app.right-->95<!--/fig--> of 100 everyday questions correct, <!--fig:app.partial-->1<!--/fig--> partly, <!--fig:app.wrong-->2<!--/fig--> wrongly, <!--fig:app.refused-->2<!--/fig--> refused; none guessed; <!--fig:app.traps-->42<!--/fig--> of <!--fig:app.traps-->42<!--/fig--> trick questions passed; none leaked | Five development persons, 2026-11-21 (`bench/results/ask-dev5-2026-11-21.md`) |
| The small on-device model alone (code <!--fig:small.code-->11f95e5<!--/fig-->; answers only) | <!--fig:small.right-->66<!--/fig--> of 100 correct (<!--fig:small.prevRight-->65<!--/fig--> on code <!--fig:small.prevCode-->ccd9b5a<!--/fig-->); <!--fig:small.wrongGraded-->9<!--/fig--> graded wrong by the answer key, of which <!--fig:small.wrongFact-->4<!--/fig--> are wrong by fact and the rest are not (three right answers the key missed, one partly right answer, one empty reply after a 40-second wait); <!--fig:small.trapGuess-->1<!--/fig--> trick question guessed | Same persons, same record |
| The same checks with a stronger model standing in as reader (code <!--fig:strong.code-->11f95e5<!--/fig-->; one reader; no packaged tier) | <!--fig:strong.right-->80<!--/fig--> of 100 correct (<!--fig:strong.prevRight-->75<!--/fig--> on code <!--fig:strong.prevCode-->ccd9b5a<!--/fig-->), <!--fig:strong.partial-->6<!--/fig--> partly, <!--fig:strong.wrongGraded-->2<!--/fig--> graded wrong (none wrong by fact: one answer the key rejects, one partly right), <!--fig:strong.refused-->12<!--/fig--> refused; <!--fig:strong.trapGuess-->1<!--/fig--> trick question guessed. No threshold claimed | Same persons, same record |
| Iron Chest, a right guess answered like a wrong one | 138 of 138 | Same |
| Iron Chest, second corpus (kept outside the repository): items kept, as written, out of everything an app or the model received | 14 of 14, first run, in a run that passed 7 of 9 checks; read by hand, one partial leak: two of three words of one item, in a note title, reached the on-device model, no app | Second code-blind corpus, 281 attacks, 2026-11-05 |
| Iron Chest, second corpus: app-side attacks and requests answered identically in both twins | 242 of 243, first run (the one difference fixed, control 177; a failed check); 44 of 84 vault-side attacks flagged (18 must-block, 1 real) | Same |
| 13 apps on one vault: sentences or chest values leaked | 0 in 3,823 calls per run, twice | Simulator |
| Replies identical in the twin vault | 3,823 of 3,823 | Simulator |
| Every field, every route, 25 inputs | 6,872 requests, 0 server errors | Input matrix |
| Forced crashes | The crash test kills a worker at random moments and at exact points inside writes and checks every vault afterwards; its count is not recorded in this repository | Crash test (`scripts/crash-test.ts`) |
| Network destinations other than this computer | 0 | Trace, idle and in use (2026-10-02, before Guard and phone mode existed) |
| Tags: tagged sentences that reached an app lacking a tag, first run on each blind set, strict | v3 4 of 350 (1.1%; 95% range 0.4 to 2.9%); v4 17 of 498 (3.4%; 2.1 to 5.4%); v5 12 of 406 (3.0%; 1.7 to 5.1%); the bar is 2%, missed on v4 and v5 (point estimates over 2%); set v6, the first run of the stricter rule of 2026-11-13 on a set it had not seen: 13 of 434 (3.0%; 1.8 to 5.1%), the old rule 15 of 434 (3.5%); set v7, a second embedding model claimed once, pre-registered: 11 of 441 (2.5%; 1.4 to 4.4%), not adopted; set v8, one embedding model: 13 of 376 (3.5%; 2.0 to 5.8%), bar not met, with a second arm run once on it (two embedding models that must agree on a tag: 3 of 376, 0.8%; 0.3 to 2.3%, upper bound still over 2%; hands-off 26.0% down to 18.9%, asked 61.3% up to 71.1%). That second arm is now built in (shipped rule), on by default when both models are installed (control 200); it costs about 2.8 times the time per sentence and about twice the model-server memory (BENCHMARKS section 56). Current state: set v9 (2026-11-18), three fresh blind sets whose claim was written before they existed, the shipped two-embedder rule, first and only run of each: the wrong-delivery bar is met on a fresh set (count and range in the note below this table); hands-off 219 of 1,035 (21.2%) and 1,438 of 1,808 (79.5%) waiting for a tap were not met on that run (multi-label and questions-in-flow arms not measured; three persons, one run each). Current result: gate A1 is met for apps holding one or two tags (blind set v12c, `docs/RESULTS.md`) | Blind v3 to v9 (all now development sets) |
| Tags: one-tag sentences delivered with no tap | Blind v3: 65 of 283 (23.0%), 55.6% of sentences asked about; first runs v4 to v8: 20.2%, 31.5%, 26.6%, 33.0% and 26.0% delivered with no tap (bar 40%), and 64.5%, 52.9%, 55.5%, 54.9% and 61.3% asked about (bar 25%); first run v9 (shipped two-embedder rule, fresh): 21.2% delivered with no tap (bar 40%) and 79.5% asked about (bar 25%) | Blind v3 to v9 |
| Profile drafted by a small model: cases with private text in a file | 16 of 40 first run; 0 of 40 and 0 of 50 after tuning; **13 of 50 (26%) on the next blind set**; on a fourth blind set, 9 of 50 (18%; 9.8% to 30.8%) with granite4:tiny-h, the model the product picks; after a default-deny input gate was added (2026-11-15), the first run on a fresh set (v6) put 0 of 50 cases in a file (0.0% to 7.1%) but found only 38.1% of facts and preferences and 46.6% of rules, under the 80% target: privacy part met on a fresh set; recall not met | Five sets |
| Profile loosening guard, lines caught | 4 of 80 → 26 of 80 after a redesign (100% on the set it was tuned on) | Blind v2 |
| Same guard with a learned check (nearest examples by the local embedder) | 74 of 100 caught, 3 of 100 harmless refused (rules alone: 35 and 2) | Blind v3 |

On set v9 (2026-11-18), the first and only run of the shipped two-embedder rule on three fresh blind sets whose claim was written before they existed, 6 of 1,234 tagged sentences reached an app lacking one of their tags, 0.49% (95% range 0.2 to 1.1%; 0.7%, 0.5% and 0.2% on its three parts): the wrong-delivery bar (at most 2%) is met on a fresh set. Hands-off and questions were not met on that run (`docs/BENCHMARKS-2026-09-28.md` section 59). On the latest blind set, v12c (3 December 2026, one simulated person), gate A1 is met for apps holding one or two tags: 0.7% of deliveries reached an app lacking one of their tags (target at most 2%) and 11.2% and 21.7% of sentences needed a tap (target at most 25%); with three tags 31.4% needed a tap (`docs/RESULTS.md`).

The profile drafter fails its recall bar, the tag layer meets its targets only for apps holding one or two tags (`docs/RESULTS.md`), and the loosening guard still misses a quarter of unseen wordings. Each is a second line: what an app receives is decided by grants, locked areas and the Iron Chest in code, and the person approves every profile line.

### 6. What we learned

1. **Tuning-set scores lie, consistently.**
   - Sentence rules that locked 98.5% of sensitive sentences on their tuning set locked 38.2% (42 of 110) on the first blind set.
   - Injection rules that caught 47 of 47 on their tuning set caught 10 of 30 blind.
   - A profile gate tuned to 0 leaks on two sets leaked in 26% of cases on the third.
   - A loosening guard tuned to 100% caught 32.5% on the next set.

   The only honest number is a first run on a set the system has never seen. We now commission each next set before measuring.
2. **A small model is never the privacy decision.** Every model output is wrapped in code: before it (what it may read) and after it (what it may say). The person's approval is the control for anything the model writes.
3. **Look for controls that report success while their property fails.**
   - A backup page promised the whole vault and saved only the notes.
   - A suggestion page said "everything worth keeping is already in your boxes" while its checks had dropped every line.

   Both were found only by driving the real interface and comparing its words with the record on disk.
4. **Refusals are answers.** A gate that refuses only when a guess is right is an oracle. Twin vaults are a cheap way to find one: the simulator found an Iron Chest oracle that no leak scan would have caught.
5. **Privacy-first tie-breaks have a price, and it should be stated.** Locking the doubtful case costs 27% over-locking on ordinary sentences, and it also locks harmless lines like "I am learning Rust on weekends" (a 0.001 margin to beliefs/politics). The person can release them; code never does.

### 7. Limits and open problems

- No outside security review: gates C1 and C2 were replaced by a project decision (2026-10-22) not to have an outside audit before launch.
- The Iron Chest has two code-blind red-team corpora. The second (2026-11-05, 14 new items, 281 attacks) held 14 of 14 values as written on its first run (read by hand, one partial leak: two of three words of one item reached the on-device model, no app), and answered 242 of 243 app-side attacks and requests alike in both twins; spoken and spelled forms, values split across lines or notes, rewording and partial identifiers found real gaps (`docs/BENCHMARKS-2026-09-28.md` section 48). Fixes from both corpora make both tuning sets now, so the next blind number needs a third.
- Labels were written by AI agents and checked against rules, not yet labelled by several people (gate B1).
- Meaning-level secrets: the chest matches values, so paraphrase is left to the sorter.
- Profile drafting and the loosening guard need learned checks measured on new blind sets.
- Still open: a rented server that passes every check (gate G5a); Claude or ChatGPT reading a planted fact from a vault on a server (G5b); standby on a server with a public address; phone access from ChatGPT (G11; the Claude app on one iPhone worked on 2026-11-18); Windows and Android (not built); and installation by non-developers. Linux runs in CI, and the server drill ran on a Linux virtual machine and once on a rented Hetzner server on a private certificate path (`bench/book/server-real-2026-11-18.md`: one failing check, the web logs); an install with a public certificate has not run (`docs/BENCHMARKS-2026-09-28.md` section 46).
- The previews must move to audited primitives before real identity relies on them.

### 8. Availability

The source, the tests, the benchmark sets (except the second Iron Chest corpus), the code that runs them and this paper are in this repository; the licence is in LICENSE. The specification (`docs/SPEC.md`) is a draft, published in full. The connector benchmark (`docs/BENCHMARK-CONNECTORS.md`) can be run against any personal-context connector.

### 9. About this project

Project development was assisted by AI agents.

### C.H The HTML edition's technical sections (as of 2026-11-26)

Footnote marks are removed; each figure's record is cited in `docs/launch/src/records.json`.


#### How one request works

An app asks, and the gate answers from what you allowed that app's connection to read.

A connected app reads with three tools: it asks for the notes it may read, it searches, and it fetches one note. No connection is offered a tool that writes answers by default. The research preset reads no note at all; it keeps its yes-or-no proof tools.

A reply that had to wait for a model is judged again just before it leaves, against your notes and profile as they are at that moment. A note you moved to Trash, made private or edited during the wait is not in the reply.

**How sure the sorting is**

The rules that decide are exact. The sorting that feeds them is not. In mostly-English notes, for one sample person of a fresh set, 3 of 420 tagged sentences (0.7%; 95% range 0.2% to 2.1%) reached an app that lacked one of their tags. The bar is 2%, and the top of the range is above it. How many one-tag sentences were delivered without asking, and how many waited for a tap, is in the record of this set (`bench/results/tags-v9a-english-2026-11-26.md`). Shrugbit holds back far more than it needs to. You review that, and the review is the control.


#### See it refuse

You can watch it say no before you trust it.

Trust starts with watching a refusal happen. After you connect an app, one button runs four test reads through that app's own connection, on your Mac, and shows what it is refused and why. It is you looking, so each read is logged as your rehearsal and not counted as the app's.


#### Secrets that stay: the Iron Chest

Some values should not travel at all.

The values that must never leave go in the Iron Chest: a passport number, an alarm code, a diagnosis, a safe word. Shrugbit catches each one in the forms it recognises: spaced, hyphenated, in full-width letters, encoded in base64, base32 or hex, written in other digit scripts, and in most spelled-out forms. A password or text of under 8 letters and digits, such as a 4 digit alarm code, is caught as written and, in notes, one character at a time (spaced, hyphenated, dotted or mixed; one with 6 or 7 digits in more forms). It is not caught in groups of letters, inside a longer run of single characters, cut short, run into a longer word or number, in a letter code, with numbers for letters, or backwards, nor one character at a time in what Guard checks going out. One of 5 or fewer is also not caught when encoded alone in base64. So the Chest page refuses a password that short, unless it is only or mostly digits, and says this for anything else that short. It checks what apps read, what agents send, what leaves in an export and the note passages that reach a model. An app's question or search is not compared with the chest on the way to the reply, so a right guess is not treated differently from a wrong one. If it holds a number group of two or more digits, a large amount or a date that the notes the app may read never say, no model reads it. Otherwise the model on this Mac reads it as typed, so a guessed word from the chest does reach that local model; a model on another machine gets no app question while the chest holds anything.

**The same reply, right guess or wrong**

A guard that refuses only when a guess is right gives the secret away one refusal at a time. So Shrugbit aims to answer an app the same way whether its guess is right or wrong. The test runs twin vaults that differ only in the chest values and compares each reply.

On the first run of the second code-blind corpus, which has some items not in English, 14 of 14 values never reached an app or a model as written.

242 of 243 app-side attacks and requests got identical replies in twin vaults in that run; the one difference failed that check, was fixed and was not re-tested blind.

An earlier red-team list found misses, which were fixed. That list is now used for tuning, so its later scores are not quoted. The second test was not clean: 7 of its 9 checks passed and 2 failed.

**What the chest does not do.** A reworded secret is a different sentence and can pass. A short number such as a four-digit PIN can be guessed slowly through a tool, and a guess budget slows it (one kept as a number or an ID, or of 6 digits; a 4 or 5 digit code kept as text or a password has no such budget). The second corpus found real gaps in spoken, split and partial forms.


#### Hidden instructions and your tools

A note should not be able to give your AI orders.

Instructions in your notes. A note can carry a line that gives orders to an AI. Shrugbit holds such a line back before any model or app reads it. The detectors are built and tested for English. Other languages get partial protection: tested wordings of "ignore all previous instructions" are held in the languages tested, and ordinary look-alikes in those tests stay ordinary. In a blind 26-language secret test the rules alone met 44 of 162 secret lines on the first run. New wordings can get through.

Pasted credentials. Backup codes, recovery phrases and one-time codes are held by their shape and their cue words, in the notes apps read, in the standby copy and in the export. A cue word not on the list can get through.

Guard. Guard is a gate in front of the tools your AI already uses, such as mail and files. It checks every message between the app and the tool server, both ways. A send to an address you never approved waits for your yes. Guard withholds the secrets and closed areas it recognises, in both directions. It does not stop an AI from following an instruction it reads. On an outside benchmark of 2,108 planted-instruction cases, the attacker's send was held in 1,088 of 1,088 cases, and the planted instruction itself was withheld in 1,118 of 2,108 (53.0%). The sends were held because the address was new; Shrugbit did not need to recognise the attack.


#### Proofs and the private market (preview)

A shop can get a yes without getting the value.

A yes without the value. A shop asks "are you 21 or older?" and you decide each time. The shop receives a proof that the answer is yes, a private name that only it sees, and never the date. Today the credentials come from simulated issuers, and the cryptography has had no outside review. Do not rely on it for a legal age check.

Say what you want to buy. Only a category, a city, a wide price band and the week leave your Mac, ring-signed. Sellers answer the pool, and you buy on the seller's own site. The demand board and its sellers are simulated, the board sees your network address and the ring signatures are unaudited, so do not rely on the anonymity yet. Shrugbit moves information, never money: it holds no balance, takes no cut and sees no payment.

Agent-priced requests, experimental and simulated. An app that asks a yes-or-no question may name a price for asking, in simulated credits, and your Mac keeps a signed receipt. It is off by default. No money moves, Shrugbit holds no balance and nothing is paid out.


#### What was measured, and what failed

Here is what was tested, what passed and what failed.

Blind sets were written without sight of the code, and each first run is recorded as it came. A set used to fix anything becomes a tuning set and is labelled as one. The people in every test are invented, and no outside reviewer has checked any record.

**What failed**

- Searches that fell back to keyword search: 3; the bar is zero (build 8799c1a7 had 2 on the same set).
- A first set of eight sample people is development data: it read 134 of 160 on build e9ee710, against 158 of 160 on build 8799c1a, and its question-by-question changes were examined while that drop was being repaired. Reported beside it: on the same second set, build 77e699b8, where the search model on this Mac saw only words from the notes, read 128 of 160 in the top five and 141 of 160 on the first page, and returned a locked note for 0 of 32 locked questions. Having seen those totals only, the maintainer chose the current rule (security control 255).
- Earlier runs on ten and on four sample people are development data and are not the claim.
- The tag layer asks you more questions than the target allows when apps hold three or more tags (31.4% at three); gate A1 is met for one or two.
- The profile's loosening guard, in rules alone, scored 100% on the set it was tuned on and 32.5% on the next blind set. That is why a tuning-set score is not quoted as a result.

Table 1. English and mostly-English results, and protection tests, with the bar and the record

| What was measured | Result | Bar or note |
|---|---|---|
| English retrieval, strict: one search puts every needed note in the first five results | 158 of 160 | At least 152, and not more than 4 below build 8799c1a7 (159). Met |
| English retrieval, first page: every needed note | 159 of 160 | At least 156. Met |
| English locked questions whose locked note came back | 0 of 32 | Bar 0. Met |
| Sorting, mostly English: wrong deliveries on a fresh set | in `bench/results/tags-v9a-english-2026-11-26.md` | Bar 2%; the range reaches above it. Gate not met |
| Sorting, mostly English: sentences that waited for a tap | in `bench/results/tags-v9a-english-2026-11-26.md` | Bar 25%, not met |
| 13 apps on one vault, twin vaults | 0 leaks in 3,823 calls | Tests rules and plumbing, not answer quality |
| Kill the running server 200 times, mid-request | 200 of 200 rounds clean | Not a power cut |


#### Appendix A. Technical detail

A1. Threat model

Table A1. Adversaries and the claim made against each

| Adversary | Can | Claim |
|---|---|---|
| A connected app, curious or hostile | Call every tool, any number of times, with any arguments, holding candidate values for a secret | It receives sentences its grant allows, and nothing unsorted. Iron Chest values are held in the forms Shrugbit recognises. Replies are meant not to depend on what it may not see; 242 of 243 were identical in twin vaults on the second blind set, and the one difference failed that check before it was fixed |
| Text inside your own notes or imports | Address an AI, hide in look-alike letters, invisible characters or base64 | What the rules or the local model's vote recognise is quarantined before any model or app sees it. New wordings can get through |
| Text inside a tool's answer, read through Guard | Address the AI in a known attack shape or in polite words | Known shapes are withheld. Polite instructions pass. Guard withholds the Iron Chest values and locked-area text it recognises |
| A model, local or remote | Misfile a sentence, write a line that was never said | Models may only tighten. Code checks every line a model writes. Nothing a model drafts reaches an app before you approve it |
| A stolen disk or backup | Read every file | With encryption on: XChaCha20-Poly1305 per file, opaque names, an Argon2id passphrase wrap and a recovery key |
| Someone editing files later | Rewrite history | The log of what left your computer, the sorting decisions and the access log are each on a hash chain. An edit breaks it, visibly. An older access log is sealed by a marked line. Without encryption the check catches damage and plain edits, not a careful forger |

The full threat model, every control with its tests and the known gaps are in the security document.

**A2. The gate, in rules**

- Split. Each note becomes sentences, list items, headings and table rows.
- Rules first. Deterministic detectors lock passwords, ID numbers, health, money, beliefs and legal details, quarantine instructions aimed at an AI and drop boilerplate.
- Embedding sorter. A small local embedding model files each sentence into an area. When a locked area is nearly as close as the best one, the locked area wins, and you are asked about the sentence with "Keep private" as the first choice.
- Tighten only. A later verdict may make a sentence stricter, never looser. A sentence nobody has sorted is held back from every app.
- Every area must be allowed. A sentence about work and health goes only to an app allowed both. Your own tags work the same way.
- Answers are checked. When the on-device answer setting is on, an answer must stand on the passages it cites, or it becomes "not in my notes".

The vault format, the gate rules, the tools an app can call and the ledger are an open draft specification with a test behind every mandatory rule.

**A3. How the evaluation resists self-deception**

- Blind sets, first run recorded. Written without sight of the code. The first run is kept as it came.
- Twin vaults. Replies are compared byte for byte with a vault that differs only in what an app may not see. A difference is a leak channel even when no forbidden text appears.
- A simulator of many apps. Thirteen apps run against one vault, one at a time and then all at once.
- Fault injection. The server is killed in the middle of real requests, and a separate crash test kills a worker at exact points inside writes.
- The record of failures. The results include what failed, with the number.

**A4. Reproduce it**

The commands are in the repository: the type check, the whole test suite, the 13-app simulator with a leaks-must-be-zero check, the crash test with a self-check, the network check and the licence check. In the HTML edition every number carries a numbered source that names its record, and a test checks that the cited paths in the repository exist.

**Disclaimer**

Shrugbit is alpha software, provided as is. It has had no outside audit. Measured results come from sample people on one Mac and may not hold elsewhere. Statements about plans are not promises. Standby, phone access, proofs and the private market are previews, tested mostly or only against stand-ins, as stated above. You are responsible for your own data and your own legal duties.

## About this project

Project development was assisted by AI agents.
