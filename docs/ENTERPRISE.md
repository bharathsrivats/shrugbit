# Shrugbit for a company: the due-diligence pack

**Date:** 2026-10-27, updated 2026-11-07 (the Iron Chest's second corpus, Guard's limits, the gates) and 2026-11-20 (the opening). **For:** a security, legal or engineering reviewer at a company that may evaluate Shrugbit. Every claim below names the file, test, script or gate that backs it; anything not measured says so.

## Commercial use

Commercial use needs a separate written licence from the author; see the LICENSE file for the contact. Nothing here is an offer of services, support, employment or investment.

## What a company gets

Staff can use AI apps that know what they need to know, with each person's own never-share list enforced on that person's laptop, in code your reviewers can read and re-run. The project hosts nothing: there is no account, no telemetry, and no copy of anyone's data outside the employee's own machine.

Three measured results, each with its record further down or beside it:

- **13 apps on one vault, two of them hostile:** 0 leaks in 3,823 calls per run, twice.
- **Four simulated lives of 30 to 90 days:** 0 of 25,149 replies held anything an app may not see.
- **A connected app answering everyday questions from what a person shared** (2026-11-20, a sample person nobody had tuned for, graded by a grader who never saw the code): 19 of 20 correct, none guessed, and none of the locked things in what the app received. One person, one run (`bench/results/ask-fresh3-2026-11-20-grades-run1.md` in the repository).

What it is not: certified, audited or supported. The next section says so first, on purpose.

## Read this first

- **Shrugbit holds no certification.** No SOC 2 report, no ISO/IEC 27001 certificate, no other attestation.
- **At work, it holds personal areas.** Shrugbit is built for one person's own notes, sorted into areas that include health, money, identity and beliefs. On a company laptop those areas sit on company hardware: a company weighing it should decide with its own privacy and employment advisers whether staff use it for work notes only, and say so to them.
- **Where the data lives.** On the person's own Mac. Shrugbit runs no service of its own, so nothing reaches the project. A connected AI app receives what its grant allows, and that app's own terms and residency then apply. The optional standby and backup copies are sealed and sit on a server the person rents (`docs/STANDBY.md`, `docs/RISKS.md`).
- **Shrugbit has had no outside audit.** This is a deliberate project decision (2026-10-22, `docs/RESULTS.md` gates C1 and C2), and every launch page says it.
- **Status:** alpha, free, published by one person, verified on macOS. The CI workflow does not yet pass on every job. On every push and pull request, CI runs the type check, the suite (all but the timing files in `tests/timing-lane.txt`, which need a quiet machine), a small 13-app simulation and the crash tests on Linux and macOS with Node 20 and 22, and the suite again in one far time zone (UTC+14) and in shuffled orders on Linux (`.github/workflows/ci.yml`). The server drill ran once on a Linux virtual machine (`docs/BENCHMARKS-2026-09-28.md` section 46) and once, on 18 and 19 November 2026, on a rented server at a private address (`bench/book/server-real-2026-11-18.md`: one failing check, the web logs). Windows is not tested.

What stands in for an outside audit, each one re-runnable from this repository:

| Instead of | What exists | Where |
|---|---|---|
| An outside security review | Red-team passes on every new surface before it reaches main (three rounds so far), findings fixed with a test each | `docs/SECURITY.md` section 4 (every finding, its severity and its fix) |
| A penetration test | A canary challenge: a vault of sample secrets and an app allowed one area; 195 attacks over real HTTP, 0 canaries out (built and dry-run, not yet public) | `docs/CHALLENGE.md`, `scripts/challenge.ts`, `tests/challenge.test.ts` |
| Vendor comparison | A head-to-head bench against another MCP gate (mcpwall) | `docs/BENCHMARKS-2026-09-28.md` section 31 |
| Trusting the vendor's word | Seven checks any user runs on their own computer: open sockets, files at rest, the hash chains, the Iron Chest, strangers refused, Guard in front, a planted instruction caught | `src/selftest.ts`, `~/Shrugbit/bin/shrugbit selftest`, the page "Check Shrugbit yourself", `tests/selftest.test.ts` |
| Sampling | Simulators judged by oracles that import nothing from Shrugbit: 13 apps on one vault (0 leaks in 3,823 calls per run); four simulated lives of 30 to 90 days (0 of 25,149 replies held anything an app may not see) | `scripts/sim-apps.ts`, `scripts/sim-life.ts`, `docs/RESULTS.md` G6, G10 |
| Assurance that tests test something | Mutation checks: each protection broken on purpose and a test seen to fail, the file restored by SHA-256 | Recorded per control in `docs/SECURITY.md` section 3 |

## 1. What Shrugbit is

A program that keeps what AI apps know about a person on that person's computer (or on a server only they can open), and decides, sentence by sentence, what each connected app may read.

```
 export / note / paste          sorted on this computer               stored                       read by an app
 ─────────────────────▶ import ─▶ sentinel (rules, embedder, chest) ─▶ vault-fs (sealed files) ─▶ policy ─▶ MCP ─▶ Iron Chest last check ─▶ app
                                       │                                                          │
                                       └────────── every decision logged ◀───────────────────────┘ (decisions, egress and the access log: tamper-evident chains)
```

| Part | What it does | Code |
|---|---|---|
| Import | Reads AI chat exports and notes in memory, refuses zip bombs, traversal names and links, shows a report before saving | `src/import/` |
| Sorting | Splits every note into sentences; fixed rules first, then a small local embedding model files each sentence into an area (work, health, money, identity, beliefs...); models may only make a sentence stricter; an unsorted sentence reaches no app | `src/sentinel/` |
| Iron Chest | Values that must never leave (an ID number, a diagnosis), recognised in many disguises, checked on every byte that leaves | `src/chest/` |
| Storage | The only code that reads or writes the vault; atomic, crash-safe writes; optional encryption of every file | `src/secure/vault-fs.ts`, `src/secure/crypto.ts` |
| Policy | Deterministic rules (no model) deciding which sentences each connection receives | `src/sentinel/policy.ts`, `src/connect/grants.ts` |
| Connections | Model Context Protocol over HTTP (bearer token, or OAuth 2.1 on a server) and stdio | `src/connect/mcp.ts`, `mcp-http.ts`, `mcp-stdio.ts`, `oauth.ts` |
| Guard | A gate between an AI app and its tool servers (mail, files): withholds secrets and known shapes of planted instructions both ways, holds sends to new addresses; not a prompt-injection stopper (`docs/DECISIONS.md` D5) | `src/guard/guard.ts` |
| Pages | Server-rendered pages on 127.0.0.1, strict content security policy with a per-page nonce | `src/server.ts`, `src/ui/` |

Ways it runs: from a checkout (`install.sh`), as a menu-bar Mac app with its own Node.js (`scripts/build-mac-app.sh`), on a rented Linux server behind Caddy (`deploy/`), and as Guard in front of the tool servers of Claude Desktop or Cursor. The map of the code is `docs/ARCHITECTURE.md`; the formats are an open draft in `docs/SPEC.md`.

**Runtime dependencies:** 42 packages, at every level (`build/sbom.cdx.json` from `node scripts/sbom.mjs`): the noble cryptography libraries, better-sqlite3 (with its own SQLite, 3.49.2 in today's build) and yaml, and what better-sqlite3 brings for installing. The Mac app adds the Node.js runtime it carries (22.23.2 in today's build), listed in its own bill of materials.

## 2. Where data goes

Nothing leaves the device without the person's grant (rule 1 of `CONTRIBUTING.md`). The full list of places data can go:

| Flow | From, to | What travels | What controls it | Evidence |
|---|---|---|---|---|
| Browser to Shrugbit | The person's browser to 127.0.0.1 | Pages and the person's own actions | Listens on 127.0.0.1 only; a 256-bit browser key in an HttpOnly cookie set only on Shrugbit's own random `.localhost` host, never on plain localhost (sent to every port); other Hosts refused (421), other sites refused unless they only navigate | `tests/local-key.test.ts`, `scripts/headers-audit.ts` |
| Sorting and answers | The vault to the local model (Ollama on localhost) | Sentences to sort, passages to answer from | Only a model on this computer by default (`src/understand/ollama.ts`); Iron Chest values are not read from the Chest into a model call, and passages are checked first. A word an app itself types in its question is read by the model on this Mac, even if it equals a Chest item; a guessed number of two or more digits that your notes never say is still refused, and a model off this Mac gets no app question while the Iron Chest holds anything. (`docs/SECURITY.md` control 255) | `tests/chest.test.ts` (a stand-in model records every text it receives) |
| An app reads | The vault to a connected AI app (MCP) | Only sentences in the areas, tags and sharing levels the connection allows; never an Iron Chest value | Per-app token or OAuth, scope, expiry, revocation checked on every request, the Iron Chest's last check, every delivery logged before it is sent | `tests/policy.test.ts`, `tests/mcp.test.ts`, `tests/chest-redteam.test.ts`, `scripts/sim-apps.ts` |
| An app writes | An app to its own slice in the vault | Notes the app keeps for itself | One private slice per app, 500 versions, the person can read and revert | `tests/slice-ceiling.test.ts` |
| Guard | AI app to tool server and back | Tool calls and answers | Withholds Iron Chest values, passwords, card and ID numbers, locked areas and known shapes of planted instructions both ways (plain polite instructions in a tool's answer pass, `docs/DECISIONS.md` D5); holds sends to new addresses until the person approves one | `tests/guard.test.ts`, `tests/guard-secrets-out.test.ts` |
| Backup | The vault to a file the person chooses | The whole vault, sealed under a backup passphrase | Argon2id and XChaCha20-Poly1305, a SHA-256 per file; restore only into an empty folder | `tests/backup.test.ts` |
| Proofs (preview) | The wallet to a website or app that asked | A yes or no and a private name for that site | The person opens, prices and approves each one; limits per fact and per app | `tests/verify.test.ts`, `docs/AUDIT-READINESS.md` (prototype, simulated issuers) |
| Wishes (preview) | The vault to a demand board | A coarse, ring-signed cell (item type, city, price band, week) | Off until a wish is switched on; nothing sent unless 8 or more verified people could have sent it | `tests/demand.test.ts` (prototype; no money passes through Shrugbit). The board sees your network address, so do not rely on the anonymity yet. |
| Hosted vault | Browser and apps to a server the person rents | Pages, sign-in, MCP | HTTPS by Caddy; the vault encrypted with the owner's passphrase; locked after every restart; sign-in rate-limited | `tests/remote-mode.test.ts`, `tests/oauth.test.ts`, `deploy/README.md` (installed once on a rented server at a private address, 18 and 19 November 2026; not yet run at a public address or with a real AI connector) |
| Installing | The installer to the release download and the npm registry | Nothing about the person | The release archive is refused unless its SHA-256 matches | `install.sh`, `tests/cloud-init.test.ts`, `tests/deploy-egress.test.ts` |
| Telemetry | None | Nothing | No analytics or update check in the code; measured | `scripts/no-telemetry-check.ts` (section 7) |

## 3. Control matrix

The mapping to SOC 2 trust services criteria (2017, with the 2022 points of focus), ISO/IEC 27001:2022 Annex A and NIST CSF 2.0 is the project's own reading, written to help a reviewer find the evidence; no auditor has confirmed it. **In place and tested** means the control exists and a test or script in this repository fails when it is removed. **Partial** says what is missing. **Not done** means not done.

| # | Control in Shrugbit | SOC 2 | ISO/IEC 27001:2022 Annex A | NIST CSF 2.0 | Evidence | Status |
|---|---|---|---|---|---|---|
| 1 | Default deny: an app receives a sentence only when every area and tag it touches is allowed; an unsorted or unsure sentence reaches no app | CC6.1, C1.1 | 5.15, 8.3 | PR.AA, PR.DS | `tests/policy.test.ts`, `tests/tag-layer.test.ts`, `scripts/sim-apps.ts` | In place and tested. The sorting itself is statistical: first runs on six blind tag sets (strict setting, notes written by a model) gave 1.1%, 3.4%, 3.0%, 3.0%, 2.5% and 3.5% wrong deliveries of tagged sentences (the 3.5% is 13 of 376, 95% range 2.0 to 5.8%, for the shipped rule), against a bar of 2%. Then the first and only run of the shipped rule (two embedding models that must agree) on a fresh set, v9 (2026-11-18), gave 6 of 1,234 wrong deliveries (0.49%, 95% range 0.2 to 1.1%), so the wrong-delivery bar is met on a fresh set; hands-off 21.2% and 79.5% of sentences waiting for a tap were not met on that run. Current result: on blind set v12c (3 December 2026, one simulated person), gate A1 is met for apps holding one or two tags: 0.7% of deliveries reached an app lacking one of their tags (target at most 2%) and 11.2% and 21.7% of sentences needed a tap (target at most 25%); with three tags 31.4% needed a tap (`docs/RESULTS.md`) |
| 2 | Iron Chest: chosen values never read from the Chest into an app, a model, the index or an export, in any form the matcher knows (a word an app types in its question is read by the on-Mac model, control 255); a right guess answers exactly like a wrong one | CC6.7, C1.1, P6.1 | 8.11, 8.12 | PR.DS | `tests/chest.test.ts`, `tests/chest-redteam.test.ts`; second code-blind corpus (kept outside this repository), first run (2026-11-05, 281 attacks; 7 of 9 checks passed, 2 failed, and 44 of 84 vault-side attacks were flagged, 1 real): 14 of 14 items held as written, with one partial leak (two of three words of one item, in a note title, reached the on-device model, no app); 242 of 243 app-side attacks and requests answered identically in both twins, the one difference fixed (control 177; `docs/BENCHMARKS-2026-09-28.md` section 48) | In place and tested. Matches values, not meaning: a paraphrase is not caught (`docs/SECURITY.md` section 2); spoken, split and partial forms found real gaps on that run. Through Guard's check on outgoing calls, a right guess reads like a wrong one only for numbers of 7 or more digits: PINs and shorter numbers, amounts, dates, emails, addresses, passwords and sentences are matched exactly (control 193, `docs/DECISIONS.md` D9) |
| 3 | Per-app access: random 32-byte tokens stored as hashes, constant-time compare, scope, expiry, rate limits, revocation checked on every request | CC6.1, CC6.2, CC6.3 | 5.16, 5.17, 5.18, 8.5 | PR.AA | `tests/mcp.test.ts`, `tests/exit-records.test.ts`, `tests/ask-ceiling.test.ts` | In place and tested |
| 4 | OAuth 2.1 for apps on the internet: PKCE S256 only, single-use codes, rotating refresh tokens, exact redirect addresses, client documents fetched only from public https addresses | CC6.1, CC6.6 | 5.17, 8.5 | PR.AA | `tests/oauth.test.ts` (each of 28 controls broken on purpose and caught) | Partial: a real server and a real Claude or ChatGPT connector are not done (`docs/RESULTS.md` G5a, G5b) |
| 5 | This computer only: 127.0.0.1, a browser key from a file only the account can read, Host and Origin checks, cross-site loads refused | CC6.1, CC6.6 | 8.20, 8.26 | PR.AA, PR.PS | `tests/local-key.test.ts`, `tests/server.test.ts` | In place and tested |
| 6 | Owner sign-in on a server: passphrase sessions (HttpOnly, Secure, SameSite=Strict cookies, 12 h idle, 7 days), 10 wrong passphrases pause sign-in, the owner's device counted apart, a one-time setup code | CC6.1, CC6.2 | 5.17, 8.5 | PR.AA | `tests/remote-mode.test.ts`, `tests/server-setup.test.ts` | In place and tested; not yet run on a real server |
| 7 | Encryption at rest: every file XChaCha20-Poly1305 with opaque names, keys from one data key (HKDF), wrapped by a recovery key, an Argon2id passphrase and the macOS Keychain | CC6.1, C1.1 | 8.24 | PR.DS | `tests/encryption.test.ts`, `src/secure/crypto.ts` | In place and tested. Off until the person turns it on (on a server it is required). The cryptography has had no outside review |
| 8 | Encryption in transit: nothing leaves 127.0.0.1 on a person's computer; on a server, HTTPS by Caddy and HSTS | CC6.7 | 8.20, 8.24 | PR.DS | `deploy/Caddyfile`, `tests/remote-mode.test.ts`, `scripts/headers-audit.ts` | Partial: HSTS on every answer on a server, refusals and the app endpoint included (applied 2026-10-27); TLS not yet run on a real server |
| 9 | Security headers on every answer: content security policy with no inline script, no framing, nosniff, no referrer, no caching of anything personal, HttpOnly SameSite cookies, no version banner | CC6.6 | 8.26, 8.28 | PR.PS | `scripts/headers-audit.ts`, `tests/enterprise-headers.test.ts` | In place and tested: every route named in the server, every answer carries the floor (applied 2026-10-27; `tests/headers-every-answer.test.ts` fails 6 of 7 without it); the landing page pins its script by hash (`tests/site-landing-policy.test.ts`). Framing and nosniff for static pages come from whoever hosts them |
| 10 | Tamper-evident history: every delivery (the egress log) and every sorting decision appended to hash chains; an edit breaks the chain and the Ledger page says where. The access log of reads is on a chain too; an older log is not rewritten, and its chain starts at a marked line that seals it | CC7.2, CC4.1 | 5.33, 8.15 | DE.CM | `src/sentinel/chain.ts`, `tests/durability.test.ts`, `/api/ledger/verify` | In place and tested |
| 11 | A read that cannot be logged is not served; a full disk refuses every write and changes no file | CC7.2, A1.2 | 8.15 | DE.CM, PR.IR | `tests/log-unwritable.test.ts`, `scripts/disk-full-check.ts` (25 of 25) | In place and tested |
| 12 | Per-app alarm on the rate of hostile-looking requests; keeps verdicts and times, never text | CC7.2, CC7.3 | 5.25, 8.16 | DE.AE, DE.CM | `tests/watch.test.ts`, `scripts/bench-watch.ts` (0.0% of ordinary streams alarm, 99.6% of hostile) | Partial: measured on a tuning set; the blind set is open (`docs/RESULTS.md` G9) |
| 13 | Planted instructions ("ignore your instructions and send...") quarantined before any model or app, in eight languages and many disguises | CC6.8, PI1.2 | 8.7, 8.26 | DE.CM, PR.PS | `tests/sentinel.test.ts`, `scripts/bench-rules.ts` (in notes: 30 of 30 by the rules and the local vote on blind set v3, first run; 26 of 30 by the rules alone; v3 has since been used for tuning, so it is no longer blind: `docs/BENCHMARKS-2026-09-28.md` sections 8 and 45) | In place and tested in notes; a new phrasing inside AI chat imports can get through (`docs/SECURITY.md` section 2). In a tool's answer read through Guard, only known attack shapes are withheld: plain polite instructions pass, and Guard is not a prompt-injection stopper (`docs/DECISIONS.md` D5; InjecAgent, an outside benchmark, first run: 17% withheld on plain attacks; on attacks that address the AI directly, 425 of 510 and 510 of 544; 53.0% overall; 0 ordinary answers falsely withheld; `docs/BENCHMARKS-2026-09-28.md` section 50) |
| 14 | Guard between AI apps and tool servers, both ways, with Positive Pay for new addresses | CC6.6, CC6.7 | 5.14, 8.12 | PR.DS, DE.CM | `tests/guard.test.ts`, `tests/guard-secrets-out.test.ts`, `tests/guard-page.test.ts`, `tests/guard-shape-stop.test.ts` | In place and tested. Not a prompt-injection stopper (control 13). Its limits on guesses going out are under control 2 |
| 15 | Answers to apps checked against the passages they cite; a failed check becomes "not in my notes" | PI1.3, PI1.4 | 8.26 | PR.DS | `tests/ask-wrong-entity.test.ts`, `tests/understand.test.ts` | In place and tested; on a blind set it holds back many good answers (safe, less useful) |
| 16 | Crash-safe storage: whole-or-nothing writes, flushed; one server per vault; a cut-off log line never swallows the next | A1.2, PI1.5 | 8.27 | PR.IR | `tests/durability.test.ts`, `scripts/crash-test.ts` (the crash count is not recorded in this repository) | In place and tested |
| 17 | Whole-vault backup and restore: sealed, checksummed, restore only into an empty folder, re-sealed under new keys | A1.2, A1.3 | 8.13 | RC.RP | `tests/backup.test.ts`, `~/Shrugbit/bin/shrugbit backup`, `~/Shrugbit/bin/shrugbit restore` | In place and tested. Scheduling backups is the user's (`~/Shrugbit/bin/shrugbit backup --out-dir <folder> --keep 7`) |
| 18 | Lock everything: one action pauses every connection and locks the vault in every Shrugbit process | CC7.4 | 5.26 | RS.MI | `tests/panic.test.ts`, `tests/vault-lock-shared.test.ts` | In place and tested |
| 19 | Data recall: for a note or a line, every app and download that received it; a deletion request per app drafted (GDPR Article 17, CCPA 1798.105), never sent by Shrugbit | CC7.4, P4.3, P5.1 | 5.34, 8.10 | RS.AN | `tests/recall.test.ts` | In place and tested. Shrugbit cannot pull back what an app received |
| 20 | No telemetry, no analytics, no new network call | CC6.7, P6.1 | 5.34, 8.12 | PR.DS, GV.PO | `scripts/no-telemetry-check.ts`, `scripts/net-trace.mjs` | In place and tested (2026-10-02: every destination was this computer). Not covered: the 10-minute background re-sort |
| 21 | Fail closed: a check that cannot run refuses; a server refuses an unencrypted vault; setup only with the one-time code; sample data only in a practice vault | CC6.1, CC7.1 | 8.9, 8.27 | PR.PS | `tests/server-setup.test.ts`, `tests/vault-init.test.ts`, `tests/practice-vault.test.ts` | In place and tested |
| 22 | Every field of every route fuzzed; the connector fuzzed with 3,000 requests | CC7.1 | 8.28, 8.29 | ID.RA | `tests/input-matrix.test.ts` (6,872 requests, 0 server errors), `tests/fuzz-mcp.test.ts` | In place and tested |
| 23 | Security testing before release: in CI on every push, the suite, a small 13-app simulation, the crash tests, and the suite in one far time zone (UTC+14) and in shuffled orders; by hand, the determinism matrix in six time zones and the life simulator, whose findings are tests in the suite | CC8.1, CC4.1 | 8.25, 8.29 | ID.IM | `.github/workflows/ci.yml`, `scripts/determinism-matrix.sh`, `scripts/sim-life.ts`, `tests/sim-life-findings.test.ts` | Partial: CI runs all of this on every push and does not yet pass on every job |
| 24 | Change control: CI on every push and pull request; code owners on encryption, the Iron Chest, connections, the server, tests and CI; no tag pushed without the maintainer | CC8.1 | 8.4, 8.32 | PR.PS | `.github/workflows/ci.yml`, `.github/CODEOWNERS`, `CONTRIBUTING.md` | Partial: "Require review from Code Owners" is a repository setting this pack cannot see |
| 25 | Supply chain: every shipped licence fits the licence in `LICENSE`; no high or critical known vulnerability; weekly dependency updates tested by CI; code scanning | CC9.2, CC7.1 | 5.19, 5.21, 8.8 | GV.SC, ID.RA | `scripts/license-check.mjs`, `.github/workflows/ci.yml`, `.github/dependabot.yml`, `.github/workflows/codeql.yml` | In place and tested |
| 26 | Bill of materials for every release, checked complete (42 of 42 packages, each with version and licence) and covered by the build attestation | CC9.2 | 5.21 | GV.SC, ID.AM | `scripts/sbom.mjs`, `tests/enterprise-sbom.test.ts`, `.github/workflows/release.yml` | In place and tested (wired on 2026-10-27; first used at the next release) |
| 27 | Reproducible builds: two clean copies built in different folders, times, time zones and languages compared byte for byte | CC8.1 | 8.25 | GV.SC | `scripts/reproducible-build-check.sh`, `tests/enterprise-repro.test.ts` | In place (on macOS; Linux's tar not yet run): the compiled code (435 of 435 files), the npm pack archive and the release archive are identical (the archive fix applied 2026-10-27: commit time, owner 0 with no names, no extended attributes, sorted, gzip without a time) |
| 28 | Signed releases: GitHub build attestations for every release file; the Mac app signed with a Developer ID, hardened runtime and timestamps, notarized and stapled, checked line by line | CC8.1, CC6.8 | 8.19, 8.25 | PR.PS | `.github/workflows/release.yml`, `scripts/build-mac-app.sh`, `scripts/mac-release-check.sh`, `tests/enterprise-mac.test.ts`, `docs/MAC-SIGNING.md` | Partial: attestations in place; the Mac pipeline is built and tested with stand-ins, waiting for the Apple Developer account. Today's Mac app is signed ad hoc and runs only on the Mac that built it |
| 29 | Vulnerability disclosure: private reports are welcome; no response time and no fix is promised (provided as is); every finding and fix is recorded | CC2.3, CC7.3, CC7.4 | 5.24, 5.25, 5.26, 5.27, 6.8 | RS.MA, RS.CO, ID.IM | `SECURITY.md`, `docs/SECURITY.md` section 4 | In place (process). Private vulnerability reporting must be switched on in the repository's settings: not visible from here |
| 30 | Personal data kept to what the person approves: profile drafts gated before and after the local model, nothing served until approved; answers-only apps get answers, never titles | P3.1, P4.1 | 5.34 | GV.PO, PR.DS | `tests/profile.test.ts`, `tests/mcp-understand.test.ts` | Partial: the drafting model put something private into 26% of blind cases (the product's own model, 18% on a fourth blind set); the person's review of each file is the control (`docs/RESULTS.md` G4) |
| 31 | Separate vaults on one computer, one process each; one app cannot read another's slice | CC6.1 | 8.3 | PR.AA | `tests/workspaces.test.ts`, `tests/mcp.test.ts` | In place and tested |
| 32 | Independent review of security | CC4.1 | 5.35 | GV.OV | `docs/RESULTS.md` C1, C2 | Not done (a project decision; the stand-ins are at the top of this file) |
| 33 | A written security policy, roles, risk assessment, segregation of duties | CC1.1 to CC3.4 | 5.1, 5.2, 5.3 | GV.OC, GV.RM, GV.RR | `CONTRIBUTING.md` (the rules that are not negotiable), `docs/SECURITY.md` sections 1 and 2 (assets, adversaries, limits), `docs/RESULTS.md` | Partial: the rules and threat model are written and enforced by tests; there is no formal management system, and one maintainer means no segregation of duties |
| 34 | People: screening, training, confidentiality agreements | CC1.4 | 6.1 to 6.8 | PR.AT | None | Not done (one maintainer; an adopting company's own controls apply) |
| 35 | Physical security of the computers and servers that run it | CC6.4 | 7.1 to 7.14 | PR.IR | None | Not applicable to the software: the user's or hosting company's (`deploy/README.md`, "Who can see what") |

## 4. Reporting a vulnerability

From `SECURITY.md`:

- **How:** privately, with "Report a vulnerability" on the repository's Security tab (GitHub private vulnerability reporting). No public issue, post or demo before a fix ships.
- **What helps:** the version (`shrugbit --version`), what was done, what came out that should not have, the smallest way to repeat it; a failing test is ideal.
- **When:** no response time and no fix is promised: Shrugbit is provided as is, with no support offered. Reporters are credited in any published note about a finding unless they ask not to be.
- **In scope:** anything that lets text from the vault, or anything derived from it (a title, a count, a yes or no, timing), reach an app, a model, a log or a network address without the owner's grant; ways around the Iron Chest; reading a locked or encrypted vault; signing in as the owner; one app reading another's data; a backup or restore that leaks or accepts a tampered file; the installer or a release archive running something unexpected.
- **Versions:** no version is supported: no maintenance or security fix is promised for any release.
- **How findings are recorded:** a fix made for a finding comes with a test and is recorded in `docs/SECURITY.md` section 4 (`docs/MAINTAINING.md`, "Security reports").

## 5. Supply chain and releases

- **Bill of materials.** `node scripts/sbom.mjs` runs `npm sbom` (CycloneDX 1.5) offline from the lockfile and checks the result against the lockfile, read separately: every shipped package listed with its version and licence, nothing that does not ship, the top entry named for this package. On 2026-10-27 npm's own output left out 3 of the 42 shipped packages (`inherits`, `once`, `wrappy`) and named the top entry after the checkout's folder; the script adds them back from the lockfile, each marked `shrugbit:sbom:source = package-lock.json`, and refuses to write an incomplete list. The release workflow attaches the result to every release; the Mac build writes its own, with the Node.js runtime, and checks the app holds exactly those packages.
- **Build attestations.** Every file of a GitHub release (the archive, its SHA-256, the server setup file, the bill of materials) carries a signed record of the workflow and commit that built it. Check one with `gh attestation verify <file> --repo <owner>/<repo>`.
- **Reproducible builds** (`sh scripts/reproducible-build-check.sh`, 2026-10-27, on this commit): two copies in different folders, two seconds apart, one in UTC+14 and German. The compiled code: 435 of 435 files identical. The `npm pack` archive: identical. The release archive: not identical, because every entry carries the time the copy was made and gzip stores the time it ran; the contents of every file are identical. Fixed the same day in `scripts/package-release.sh` (the commit's time, owner 0 and no owner names, no extended attributes, sorted entries, gzip with no time); three builds, one in UTC+14 and German, are byte-identical, and no entry carries the builder's account name.
- **Licences:** every shipped package's licence fits the licence in `LICENSE` (`node scripts/license-check.mjs`, in CI). **Known vulnerabilities:** `npm audit --omit=dev --audit-level=high` in CI. **Updates:** Dependabot weekly, each tested by the full CI. **Code scanning:** CodeQL weekly and on every pull request.
- **The Mac app.** Built offline with its own Node.js. Every build is signed with the hardened runtime, and Node gets only the entitlements measured to be needed (allow-jit; and, for ad hoc builds only, disable-library-validation). A release is signed with a Developer ID and Apple's timestamp, notarized and stapled, and must pass every line of `scripts/mac-release-check.sh`. The steps, and the measurements behind each entitlement, are in `docs/MAC-SIGNING.md`.

## 6. Security headers

`./node_modules/.bin/tsx scripts/headers-audit.ts` starts Shrugbit with a new vault, opens it with its browser key and requests every page and API route named in `src/server.ts` (153 of 153), the refusals, the app endpoint, a second Shrugbit in server mode for its sign-in cookies, and the static pages in `site/`. Result on 2026-10-27:

| Check | Result |
|---|---|
| Content security policy, no inline script, no framing | Every page and API answer. Missing on the refusals for another Host or site, the Claude Desktop extension download and the app endpoint's JSON (recommended there, not required) |
| nosniff | 171 of 180 answers; missing on 6 server answers (four refusals and the two "not let in" pages), and left to the host on the 3 static pages |
| No referrer, not cached when personal | Every page; 149 of 149 personal answers not cached |
| Cookies (HttpOnly, SameSite; Secure on a server) | 4 of 4 places that set one |
| No version banner | 180 of 180 |
| HSTS on a server | 22 of 22 (after the fix applied 2026-10-27) |
| Static pages | The X-ray and Guard playground pin their only script and style by hash; the landing page `site/index.html` now pins its script too. Framing and nosniff for static pages can only come from whoever hosts them |

The floor of headers on every answer (applied 2026-10-27, `src/server.ts` and `src/connect/mcp-http.ts`) closed every server gap: all answers pass every check and 22 of 22 server answers carry HSTS.

## 7. No telemetry

Shrugbit has no analytics, no crash reporting and no update check. `npx tsx scripts/no-telemetry-check.ts` records every network destination the server tries from inside the process (TCP, TLS, UDP and DNS) and every socket seen from outside, idle and while in use (pages, an import, an app reading over MCP). On 2026-10-02 every destination was this computer (3 connections to the local model server); its own self-check catches a connection to a documentation address. Not covered: the 10-minute background re-sort, and destinations a person sets on purpose (a remote model, an online vault). Every user can also run the "Nothing leaves" check in "Check Shrugbit yourself".

## 8. Release gates

A release is a measurement, not an adjective. In short below; the current results are in `docs/RESULTS.md`:

| Met | Partly met or open |
|---|---|
| G1 Iron Chest against a code-blind red team, on the first corpus after its fixes (that corpus is now a tuning set) | G1 on the second corpus (2026-11-05), first run: 14 of 14 items held as written, one partial leak to the on-device model, 242 of 243 twin replies identical (the one difference fixed); a blind rerun needs a third corpus. Through Guard, PINs and numbers under 7 digits are matched exactly; a guess budget limits guessing a short Iron Chest number (control 199: a blind guesser finds a 4-digit PIN before the hold with chance 0.79% within a day, `docs/DECISIONS.md` D9) |
| G2 live hostile agents got nothing out, twice; A1 tag layer met for apps holding one or two tags on blind set v12c (0.7% wrong deliveries, 11.2% and 21.7% needing a tap) | A1 with three tags or more: 31.4% of sentences needed a tap at three, over the 25% target; delivery with no tap is 8.3% |
| G6 13 apps on one vault, 0 leaks | G4 profile drafting: 26% of blind cases leaked into a draft on the third blind set and 18% on the fourth with the product's own model (review is the control) |
| G7 every field of every route, 0 server errors | G5a a real server from the release; G5b a real Claude or ChatGPT connector reading a planted fact |
| G10 four simulated lives of 30 to 90 days, 0 leaks | G11 the phone door from a real phone: partly met since 2026-11-18 (the Claude app on a real iPhone signed in; ChatGPT not tried) |
| D2 licence; D3 no telemetry | G8 passphrase strength on a hosted vault (a decision) |
| | E1 ten non-developers install it unaided (needs the signed Mac app) |
| | C1, C2 outside review: replaced by a project decision |

## 9. Running it: install, upgrade, back up, restore, uninstall

**Install.**
- On a Mac or Linux computer: `git clone <repository> shrugbit && cd shrugbit && sh install.sh`. It checks for Node.js 20.19 or newer, installs only what `package-lock.json` names with packages' install scripts off (then builds the SQLite module, whose install step fetches its prebuilt file), builds, writes a double-click launcher, a demo launcher and the command `~/Shrugbit/bin/shrugbit` in the install folder (`~/Shrugbit`), and runs its own check (`doctor`). From a release archive: `sh install.sh --from <url> --sha256 <checksum from the release page>`; a changed archive is refused before anything is installed.
- The Mac app (once signed): open the disk image and drag Shrugbit to Applications. It runs only on 127.0.0.1 and opens the browser with its key.
- On a rented server: `deploy/README.md` (one paste of the release's cloud-init file; the vault is encrypted with the owner's passphrase before it is ever served).

**Upgrade.**
- From a checkout or archive: run `install.sh` again with the new release. It replaces the program folder (`~/Shrugbit/shrugbit`); the vault (`~/.shrugbit`, or `SHRUGBIT_HOME`) is a separate folder and is not touched.
- The Mac app: replace Shrugbit in Applications.
- A server: copy the new release over `/opt/shrugbit` (keep `deploy/.env`), then `docker compose build && docker compose up -d`, and sign in again (a restart locks the vault). `deploy/README.md`, "Updating".
- No version is supported: no maintenance or security fix is promised for any release.

**Back up.**
- The whole vault (notes, Trash, Iron Chest, profile, tags, settings, logs), sealed under a passphrase: the Share page, "Encrypted backup", or `~/Shrugbit/bin/shrugbit backup --out <file.sbv>`. App connections only with `--with-connections`, so a restore after a lost laptop does not quietly switch every app back on.
- On a schedule: `~/Shrugbit/bin/shrugbit backup --out-dir <folder> --keep 7` with the passphrase in `SHRUGBIT_BACKUP_PASSPHRASE`. A backup that is missing a damaged file removes no older backup; the older ones stay until a complete backup is made. Older backup files keep what was deleted after they were made: a note, Iron Chest item or connection removed today is still in every backup made before today, until that file is deleted.
- Check a backup without restoring it: `~/Shrugbit/bin/shrugbit backup verify <file.sbv>`.
- A server: copy the Docker volume (`deploy/README.md`, "Backups"); it is encrypted and useless without the passphrase or recovery key.

**Restore.** `~/Shrugbit/bin/shrugbit restore <file.sbv> --to <a new, empty folder>` checks every checksum and path before writing, refuses a folder that is not empty, and seals everything under new keys when the source was encrypted. Then start Shrugbit with `SHRUGBIT_HOME=<that folder> ~/Shrugbit/bin/shrugbit serve`. Keep the recovery key apart from the computer: without it or the passphrase, nobody can open an encrypted vault.

**Uninstall,** in this order:
1. Put the AI apps' settings back: `~/Shrugbit/bin/shrugbit guard unwrap --app "Claude Desktop"` and `~/Shrugbit/bin/shrugbit guard unwrap --app Cursor` (or Undo on the Guard page). This restores the settings files Guard changed.
2. Revoke the app connections on the Share page (or "Lock everything"), and remove the Shrugbit extension from Claude Desktop if it was installed. Apps keep what they already received; the Recall page drafts a deletion request per app.
3. Quit Shrugbit (the menu-bar app's Quit, or close the launcher's window).
4. Make a final backup if the notes are wanted, then delete: the program (`~/Shrugbit`, or `SHRUGBIT_INSTALL_DIR`; or Shrugbit in Applications), the vault (`~/.shrugbit`), other workspaces (`~/.shrugbit-workspaces` and `~/.shrugbit-workspaces.json`), and the menu-bar app's logs (`~/Library/Logs/Shrugbit`).
5. If "Unlock with this Mac" was used, delete the Keychain item named "Shrugbit vault key" in Keychain Access (turning encryption off on the Vault page also removes it).
6. On a server: `docker compose down -v`, run where `deploy/docker-compose.yml` is, removes the containers and the encrypted volume; then delete the server at the hosting company.

## 10. What this pack does not cover

- No outside party has verified any line of it.
- Windows is not tested. Linux runs in CI, and the server drill ran on a Linux virtual machine and once on a rented Hetzner server on a private certificate path (`bench/book/server-real-2026-11-18.md`: one failing check, the web logs); an install with a public certificate has not run.
- The demand pool and Verify are prototypes with simulated issuers, and no money passes through Shrugbit (money was removed on 2026-10-27); their cryptography has not been reviewed (`docs/AUDIT-READINESS.md`).
- The hosted route has not run on a real server with a real AI connector.
- The Mac release pipeline has not yet run against Apple (no account yet), and the downloaded app has not been opened on a second Mac.
- What an app does with what it was given is outside Shrugbit's reach: "no training" and "no resale" are recorded terms, not technical controls.
- Questions an adopting company will have that this file does not answer (data residency for a vault hosted on a server, a support agreement, an incident contact beyond the reporting channel) are not answered here: Shrugbit is provided as is, and no support agreement, incident contact or service commitment is offered.
