# Shrugbit documents

Pick the row that matches why you are here. Each document is listed once.

## If you read three

1. [`../README.md`](../README.md): what Shrugbit is, the three results of record and the limits.
2. [`EVALUATOR.md`](EVALUATOR.md): the evaluator pack. It opens with a ten-minute walk-through, then names the file, test or script behind each claim.
3. [`SPEC.md`](SPEC.md): the open specification: every rule, and Appendix C with the method behind each figure.

Building an app against it: [`FOR-APP-MAKERS.md`](FOR-APP-MAKERS.md) opens with a table of the MCP tools, and [`ARCHITECTURE.md`](ARCHITECTURE.md) is the map of the code.

## What it is

| Document | For |
|---|---|
| [`START-HERE.md`](START-HERE.md) | A first session, step by step, for a person using it |
| [`EXAMPLES.md`](EXAMPLES.md) | Ten worked examples, each from a real test or recorded run |
| [`WHITEPAPER.md`](WHITEPAPER.md) | The executive overview, with the idea, the method and the limits |
| [`ONE-PAGER.md`](ONE-PAGER.md) | The whole idea on one page |
| [`BRIEF-TECHNICAL.md`](BRIEF-TECHNICAL.md) | One page for a technical reader, with every figure and its record |
| [`TECHNICAL.md`](TECHNICAL.md) | In depth: each part, every result with its record, development measurements and install details |

## The core: the gate, the Iron Chest, the caretaker

| Document | For |
|---|---|
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | The map of the code |
| [`STEWARD.md`](STEWARD.md), [`STEWARD-APP.md`](STEWARD-APP.md), [`steward-prompt.md`](steward-prompt.md) | The caretaker: the local model that suggests tags, and how to connect a private model of your own |
| [`QUIET.md`](QUIET.md) | Asking less: the approvals budget |
| [`LANES.md`](LANES.md) | One connection for each thread of an agent |

## Security and evidence

| Document | For |
|---|---|
| [`SECURITY.md`](SECURITY.md) | Every security control, its test and its known gaps (the reference; long) |
| [`RISKS.md`](RISKS.md) | What Shrugbit can and cannot protect you from, in plain words |
| [`NETWORK.md`](NETWORK.md) | Every network destination it can open, and what turns each on |
| [`RESULTS.md`](RESULTS.md) | The current targets and results, met and not met |
| [`claims.json`](claims.json), [`claims-figures.json`](claims-figures.json), [`claims-capabilities.json`](claims-capabilities.json) | The registry tests use to hold every published figure to its record |
| [`BENCHMARKS-2026-09-28.md`](BENCHMARKS-2026-09-28.md), [`BENCHMARKS-log-2026-11-14.md`](BENCHMARKS-log-2026-11-14.md) | The numbered benchmark log of record, every run with its method |
| [`bench/`](bench/README.md) | Raw results behind the log |
| [`BENCHMARK-BOOK.md`](BENCHMARK-BOOK.md), [`BENCHMARK-ALL-PATHS.md`](BENCHMARK-ALL-PATHS.md) | How each benchmark is run, and the table of every answer path |
| [`BENCHMARK-CONNECTORS.md`](BENCHMARK-CONNECTORS.md) | A method anyone can run against any personal-context connector |
| [`AUDIT-READINESS.md`](AUDIT-READINESS.md) | Scope and first moves for an outside audit of the proofs |
| [`CHALLENGE.md`](CHALLENGE.md), [`PILOT-KIT.md`](PILOT-KIT.md) | A public leak challenge (built, not launched) and a method for a first pilot with real people (not yet run) |
| [`DECISIONS.md`](DECISIONS.md) | Every design decision, with its reason |

## Building on it

| Document | For |
|---|---|
| [`FOR-APP-MAKERS.md`](FOR-APP-MAKERS.md) | What an app gets over MCP, and how it asks for more |
| [`BUILD-ON-Shrugbit.md`](BUILD-ON-Shrugbit.md) | What can be built in, part by part |
| [`CONFORMANCE.md`](CONFORMANCE.md), [`conformance.json`](conformance.json) | Every rule in the specification, mapped to the test that enforces it |
| [`ENTERPRISE.md`](ENTERPRISE.md) | The due-diligence pack: controls mapped to SOC 2, ISO 27001 and NIST CSF, each with its evidence and status |

## Running it

| Document | For |
|---|---|
| [`PHONE.md`](PHONE.md) | Reaching the vault on your Mac from a phone (experimental) |
| [`STANDBY.md`](STANDBY.md) | Apps reading while your Mac is off (experimental, a rented server) |
| [`MAC-SIGNING.md`](MAC-SIGNING.md) | Signing the Mac app for other Macs (pipeline built, not yet run against Apple) |
| [`MAINTAINING.md`](MAINTAINING.md) | How the maintainer releases it |
| [`NOTICE-SOURCES.md`](NOTICE-SOURCES.md) | Sources for the "What they already hold" card |

## Previews: built, run only on simulated parties

Proofs and the private market are part of the design and are built, but have run only with simulated issuers, sellers and buyers. No money moves. Their cryptography is a proof of concept with no outside review.

| Document | For |
|---|---|
| [`FOR-SHOPS.md`](FOR-SHOPS.md) | Asking for a proof instead of the data |
| [`INVERTED-ECONOMY.md`](INVERTED-ECONOMY.md) | The private market: askers name a price for each question |
| [`REWARDS.md`](REWARDS.md) | Seller rewards for a buyer's signal |
| [`DESIGN-CROWD-WATCH.md`](DESIGN-CROWD-WATCH.md) | An anonymous conduct record for AI apps (design and simulation) |
| [`DESIGN-PRIVATE-AGENT-SHOPPING.md`](DESIGN-PRIVATE-AGENT-SHOPPING.md) | Private intent for agents that shop (design) |

## Elsewhere

- [`launch/`](launch/): the white paper and one-pager as HTML and PDF, built from `launch/src/`, and the launch post.
- [`figures/`](figures/): the figures used in the documents.
- [`audit/`](audit/): test vectors for the proofs.
- [`history/`](history/): two dated design notes still cited by current pages: hosting with keys only the owner holds, and the zero-knowledge roadmap.

## The words used

| Word | Meaning |
|---|---|
| Area (silo in the code) | One part of a person's life a sentence is sorted into: work, family, health, money, identity, beliefs and others. Health, money, identity and beliefs start locked for every app |
| Bucket | A finer rule inside a grant that narrows an area further |
| Tag | A finer label of the person's own, inside an area. An app may be granted tags instead of areas |
| Grant | What one connected app may read: areas or tags, sharing levels and an end date |
| The gate, the every-area rule | An app receives a sentence only if its grant holds every area and tag the sentence carries (`spanGate`, `src/sentinel/policy.ts`) |
| The shrug, the matching refusal | The one reply an app gets for anything it may not read, built to be the same whether its guess was right or wrong |
| Sorter | The rules and embedding models on the Mac that file each sentence into areas and tags; a sentence they are unsure of waits |
| Waiting | A sentence held until the person answers a question about it; it reaches no app meanwhile |
| Caretaker | The model on the Mac that suggests a tag for a waiting sentence (`shrugbit helper`; called the helper in the command line); a private model of the person's own can be added (`shrugbit caretaker`; called the steward in older file names such as `STEWARD.md`). Both only suggest or make stricter |
| Iron Chest | Up to 200 values that must never leave, held back from every app, model and export in the forms Shrugbit recognises |
| Guard | Shrugbit's check in front of the local tool servers an AI app uses; a send to a new address waits for the person (also called Positive Pay in the benchmark log) |
| Vault | The folder on the Mac that holds the notes, grants and logs (`~/.shrugbit`) |
| Ledger | The page that shows the chained logs of what was read and what left |
| Standby | A sealed, read-only copy of what chosen apps may read, on a server the person rents, for when the Mac is off |
| Proofs, private market, wishes, demand board | The previews: built, and run only with simulated parties |
| Release gate (A1, G1 and so on) | A target for a measurement, listed as met or not met in [`RESULTS.md`](RESULTS.md) |
| Test set v9, v11 and so on | A numbered set written by an AI agent that had not seen the code, fixed by its SHA-256 before its first run |
| Control 255 and similar | A numbered security control in [`SECURITY.md`](SECURITY.md), each with its test |
| D5, D-STEADY-HOLD and similar | A numbered design decision in [`DECISIONS.md`](DECISIONS.md) |
| Simple view page names | The app's simple view shortens page names: Me is Notes, Share is Apps, Verify is Proofs, Wishlist is Market, Vault is Settings, Tags is Review, Iron Chest is Chest |
