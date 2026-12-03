# Audit readiness: the zero-knowledge proofs and Verify

Shrugbit's cryptography has **not** had an outside audit. Nothing here replaces one. This file makes one fast and cheap: it says exactly what is in scope, what is claimed and under which assumptions, what we already found ourselves, how to reproduce everything, and what an auditor should try first. It was written on 2026-10-11; the standards section was checked against the standards bodies' own pages that day. The line counts in section 1 were measured again on 2026-11-07.

## 1. Scope

| File | Lines | What it does |
|---|---:|---|
| `src/market/zk.ts` | 347 | Pedersen commitments on ristretto255, a one-of-many proof (Cramer, Damgard, Schoenmakers), a bit-by-bit range proof, at-least and at-most proofs, Schnorr signatures, the Fiat-Shamir hash |
| `src/verify/protocol.ts` | 381 | The request an app signs (Ed25519), the answer the person's Shrugbit returns, and every check the app makes: binding to app, nonce, private name and question; issuer signatures over commitments, each issuer trusted for named facts only; expiry; private names, which are ristretto255 Schnorr keys |
| `src/verify/holder.ts` | 857 | The person's side: the wallet of credentials and their blinding values, single-use credentials, limits on how many questions an app may ask, refusals counted |
| `src/demand/ring.ts`, `blind.ts`, `board.ts`, `checkout.ts` | 133, 139, 576, 44 | Demand signals (ring signatures) and, since 2026-10-28, sellers' reward codes: blind RSA (`blind.ts`), the claim (`board.ts`, `holder.ts`) and the seller's check (`checkout.ts`). A reward code is a discount the seller honours at its own checkout, not money; the simulated coupons and payments removed on 2026-10-27 stay gone. Second priority: described in `docs/history/ZERO-KNOWLEDGE-ROADMAP-2026-09-30.md` and `docs/REWARDS.md` |

Libraries: `@noble/curves` 2.4.0 and `@noble/hashes` 2.4.0 (ristretto255, Ed25519, SHA-512, hash-to-curve), Node's `crypto.randomBytes` (the operating system's random source). No other cryptographic code. Licence: see LICENSE.

## 2. What is claimed

Each claim names the test that checks it. "Proof" below means a non-interactive proof made with Fiat-Shamir.

| # | Claim | Checked by |
|---|---|---|
| C1 | **Sound:** a proof that a committed value is at least, at most or one of a set convinces a verifier only if the prover knows an opening that satisfies it (discrete logarithm assumption on ristretto255, random oracle model) | `tests/zk.test.ts`, `tests/zk-redteam-2026-10-09.test.ts`, vectors R1 to R12 |
| C2 | **Hiding:** a proof reveals nothing about the value beyond the statement, except the width of the range, which is public | `tests/zk.test.ts` |
| C3 | **Bound to one request:** a proof made for one app, nonce, private name and question fails for any other | vectors R1, R2, R12; `tests/verify.test.ts` |
| C4 | **Attested means signed:** an attested fact verifies only with a commitment an issuer signed, unexpired | `tests/verify.test.ts`, `tests/verify-expired-cards.test.ts`, vectors R13 to R15 |
| C5 | **Unlinkable across apps:** two apps see different private names, and each issuer credential is used once, so two answers cannot be matched by a credential | `tests/verify.test.ts` |
| C6 | **Self-asserted is labelled:** a budget or an Iron Chest answer is the person's own statement, marked as such; it proves consistency with what they keep, not truth | `tests/verify-answer.test.ts` |
| C7 | **No reading by repetition:** every question counts against a monthly limit per fact and per Iron Chest item, refusals and false answers included, across all apps | `tests/verify-budget-asks.test.ts`, `tests/verify-month-reset.test.ts`, `tests/verify-same-question.test.ts`, `tests/preaudit-wallet.test.ts` |
| C8 | **The verifier never fails open and never falls over:** malformed or oversized answers are refused without throwing; a request answered wrongly 3 times is closed; an issuer is trusted only for the facts it is listed for; an expiry that cannot be read is expired | `tests/preaudit-verifier.test.ts` |

113 tests covered these files on 2026-10-11: 94 before that day, 4 for the vectors, and 15 from the pre-audit below.

## 3. Assumptions

- The discrete logarithm problem is hard in ristretto255; nobody knows the logarithm of H to the base G (H comes from hash-to-curve of a fixed string).
- SHA-512 behaves as a random oracle for Fiat-Shamir.
- The operating system's random source works. Section 5 says what happens if it does not.
- An issuer is honest about what it signs. A self-asserted fact is only as true as the person says.
- The person's computer is not compromised. Shrugbit protects the person from apps, not from malware on their own machine.

## 4. Who might attack, and what they can do

| Actor | Can | Must not be able to |
|---|---|---|
| An app (the verifier) | Ask questions, within limits and with the person's approval; keep every answer; compare notes with other apps | Learn a value; reuse a proof elsewhere; link the person across apps; learn a value by asking near-identical questions |
| An issuer | Sign commitments it is asked to; see each commitment it signs | Learn where or when a credential is used, unless an app shares what it saw (section 5, L2) |
| The network | See and change traffic between an app and Shrugbit | Change a question or an answer without detection; replay one |
| Another person on the same computer | Nothing beyond the operating system's protection | |

## 5. Known limits and findings

### 5.1 The independent AI pre-audit (2026-10-11)

An agent read the code cold, separately from its authors, and attacked it with scripts (kept with the run notes). It found **no way to make a false proof verify**: bad encodings and out-of-range scalars were refused, and proofs moved to another app, nonce, private name, threshold or set order failed 6 of 6 times. It found 16 other things, each demonstrated except where marked. Each fix below has a test seen failing on the code before it.

| # | Finding | Severity | Status |
|---|---|---|---|
| P1 | Iron Chest questions refused or not true were not counted across apps: eight sites asking three questions each read a $213,750 salary to within $1,000, with 3 of the 24 counted | Medium | Fixed: every question counts, refusals included (`tests/preaudit-wallet.test.ts`) |
| P2 | An issuer was trusted for every fact: a telco's key signed a $9,000,000 balance that verified | Medium | Fixed: each trusted issuer names its facts (`tests/preaudit-verifier.test.ts`) |
| P3 | Malformed input (`"presentations": [null]`) threw in the verifier; two posts ended a demo shop and the Shrugbit process it shares | Medium | Fixed: shape and size checked first, the verifier never throws, the shop guards it too |
| P4 | A failing answer could be posted again and again, 2.46 s of processor time each; a 1.9 MB answer cost 0.86 s before any proof was checked | Medium | Fixed: 256 KB at most, as many answers as questions, a request closed after 3 wrong answers. Verifying off the main thread: open |
| P5 | Credentials are bearer tokens: a credential and its opening, handed to someone else, work for them (an adult could hand an age credential to a minor) | Medium | Open, by design of this scheme: see L7 |
| P6 | L2 was understated: the app sees the issuer-signed commitment beside its private name for the person, so an issuer and an app that compare can name the person behind every later sign-in at that app | Medium | Open: L2 corrected below |
| P7 | The wallet presented expired credentials, and a reissued value kept the old ones first | Low | Fixed: unexpired only, newest first |
| P8 | An expiry that could not be read never expired ("never", "2027-13-01") | Low | Fixed: refused as expired |
| P9 | The identity point worked as a private name with no key: two strangers signed in as one account | Low | Fixed: refused as a key |
| P10 | Small-order Ed25519 app keys passed the library's lenient default | Low | Fixed: strict checks |
| P11 | Plain http was accepted for any site | Low | Fixed: https except on this computer |
| P12 | Two questions about one fact with one credential left: the card said both could be proven, then allowing failed halfway | Low | Fixed: the card says so; nothing breaks |
| P13 | Proving time followed the number of zero bits (287 against 309 ms, 24 bits), from a shortcut for zero | Informational | Fixed: the same work for zero |
| P14 | L1 was still open in the code | Informational | Fixed: hedged randomness, and a source that repeats itself makes nothing (section 5.3) |
| P15 | Each proof's type tag came after the caller's context in its hash | Informational | Fixed: the tag comes first (a format change: the test vectors are made on the new format) |
| P16 | This file called the private names Ed25519; they are ristretto255 Schnorr keys | Informational | Fixed |

Also fixed on the way: the shop market's second credential check did not look at expiry; it does now.

### 5.2 Known limits

| # | Limit | Severity | Status |
|---|---|---|---|
| L2 | An issuer sees each commitment it signs, and an app sees that same commitment beside the private name it knows the person by. If the two compare, the app learns who the person is, for every later sign-in there, not only for that answer. Single-use credentials stop apps linking answers to each other, not this. | Medium, by design of a simple scheme | Open: BBS or blind-signature credentials remove it (section 9) |
| L3 | BigInt arithmetic in JavaScript is not constant-time. The prover runs on the person's own computer and an app sees only the finished proof, so a timing attack needs local access; the verifier handles only public data. | Low | Open, documented (P13 fixed the one measured leak) |
| L4 | Range proofs grow with their width: 3,200 to 6,400 bytes for 20 to 40 bits. | Informational | Open: Bulletproofs (section 9) |
| L5 | No revocation: a credential is valid until it expires (the first of a month, months ahead). | Low for the demo | Open: needs real issuers |
| L6 | Every issuer in the demo is simulated, from a public key seed. | Not a defect of the code; the reason nothing launches | Open (section 9) |
| L7 | Credentials are not bound to the device that holds them. Holder binding (a key in the credential that signs each answer) stops a stolen credential, not one handed over with its key; only keys kept in secure hardware, as mobile driving licences do, stop that. | Medium | Open: the standards path (section 9) |

### 5.3 Randomness

Every nonce and every simulated branch is now drawn from a hash of the secret it protects, what it is for, and fresh randomness. If the system's random source were weak or predictable, a signature's nonce would still be unknown without the key, and a proof's simulated branches unknown without the blinding value. A source that returns the same bytes twice in a row stops everything that needs randomness, instead of producing weak proofs.

## 6. Test vectors

`docs/audit/zk-vectors-v1.json`, made by `scripts/zk-vectors.ts` and checked by `tests/zk-vectors.test.ts`:

- the group's constants (G, H, the order L);
- 4 commitments to known values with known blinding values;
- 4 attribute scalars, which pin the Fiat-Shamir hashing byte for byte;
- 5 proofs and signatures a verifier must accept (one-of, range, at-least, at-most, Schnorr);
- 15 altered ones it must refuse, each with its reason: replayed under another nonce, another set order, swapped challenges, a response not reduced below L, another commitment, too wide, a bit commitment altered, a raised or lowered threshold, another statement, another message, s plus one, an invalid point.

A second implementation that accepts the 5 and refuses the 15 agrees with this one on the formats. Any change to the constants, the hashing or the formats fails the test, so it can only happen on purpose, with a new set.

## 7. Reproduce

```
npm ci
npx tsc --noEmit -p .
npx vitest run tests/zk.test.ts tests/zk-redteam-2026-10-09.test.ts tests/zk-vectors.test.ts tests/verify*.test.ts
npx tsx scripts/zk-vectors.ts /tmp/vectors.json     # makes a fresh set and checks it before writing
```

## 8. What an auditor should try first

1. The Fiat-Shamir transcripts (`challenge` and every caller): is every public value of each statement in the hash, in an unambiguous encoding, after its type tag? Can two different statements hash alike?
2. The range proof's bit decomposition: can a prover put a value at or above 2^n, or a negative value, through the sum check?
3. The one-of proof with sets of 1 and 32 members, repeated members, and the identity point as a commitment.
4. `protocol.ts`: is everything an app checks bound to the request it signed? Expiry, the private name's proof of possession, the issuer's key, a credential used twice.
5. `holder.ts`: blinding values at rest, single use under crash and concurrency, the question limits.
6. Randomness: every call of `randomScalar` and `randomBytes`, and what each leaks if the source repeats.
7. Denial of service: the largest inputs a verifier accepts, and their cost.

## 9. Real issuers, and the standards to meet them

Proofs stay experimental, with simulated parties, until a real issuer (a government wallet, a bank, a mobile carrier) signs credentials and an outside audit is done. The path, by piece, with each standard's status checked on 2026-10-11:

| Shrugbit piece today | Standard to adopt | Status (source) |
|---|---|---|
| Credential format (a signed commitment) | W3C Verifiable Credentials Data Model 2.0 | W3C Recommendation, 15 May 2025 ([w3.org](https://www.w3.org/TR/vc-data-model-2.0/)) |
| Selective disclosure of a field | SD-JWT, and SD-JWT VC on top of it | RFC 9901, November 2025 ([rfc-editor.org](https://www.rfc-editor.org/rfc/rfc9901)) |
| A credential from a government ID | ISO/IEC 18013-5 mobile driving licence; 18013-7 to present it online | 18013-7 second edition, May 2025 ([iso.org](https://www.iso.org/standard/91154.html)) |
| How an app asks and the person answers | OpenID for Verifiable Presentations 1.0 | Final, approved by the OpenID Foundation's members in July 2025 ([openid.net](https://openid.net/tag/openid4vc/)) |
| How a wallet receives a credential | OpenID for Verifiable Credential Issuance 1.0 | Final ([openid.net](https://openid.net/tag/digital-credentials-protocols/)); approval date not confirmed here |
| Unlinkable presentations from one credential (fixes L2) | BBS signatures | IRTF draft, version 12, September 2026; not yet an RFC ([ietf.org](https://www.ietf.org/archive/id/draft-irtf-cfrg-bbs-signatures-12.html)) |
| Age proofs over an existing ID credential | Zero-knowledge proofs over mdoc (Google's Longfellow ZK, experimental) | Pre-1.0 ([github.com/google/longfellow-zk](https://github.com/google/longfellow-zk)) |
| Who the issuers are | The EU age verification blueprint: zero-knowledge proofs are the mandatory presentation mechanism, with a standard mdoc presentation as the fallback | August 2026 update ([ageverification.dev](https://ageverification.dev/)); the Commission's factpage ([ec.europa.eu](https://digital-strategy.ec.europa.eu/en/factpages/blueprint-age-verification-solution-help-protect-minors-online)) |

The order that pays first: present over OpenID4VP with SD-JWT VC and mdoc credentials, so a real wallet can answer Shrugbit's questions; keep Shrugbit's own proofs for facts no issuer covers (a budget, an Iron Chest answer), labelled self-asserted; move issuer-attested facts to BBS once it is an RFC, which also closes L2. Replacing the hand-written range proof with Bulletproofs and the demand board's ring with Semaphore is planned in `docs/history/ZERO-KNOWLEDGE-ROADMAP-2026-09-30.md`.

## 10. What this file does not cover

- An outside audit. It is required, and not done.
- Formal proofs of the combined protocol (several proofs under one Fiat-Shamir hash, simulation soundness), and a second implementation checked against the test vectors.
- The curve library's internals (constant-time paths, hash-to-ristretto conformance) and the loose version ranges in `package.json`.
- A statistical check that a proof does not show which branch is real (reasoned, not sampled).
- `server.ts` and the connection paths around Verify: cross-site requests to the decide page, who may call `request_proof` and `get_proof`, the browser form that posts an answer back.
- The wallet on disk: a crash or a restored backup that marks used credentials unused again; the verifier's record of used requests across restarts.
- The demand board's ring signatures, the sellers' reward codes (blind RSA, 2026-10-28; `docs/REWARDS.md` lists their limits) and the shop market's proofs, in the same depth (the simulated money of before 2026-10-27 stays gone).
- Real issuance: who chooses the blinding value, proof of opening, key custody, revocation (L5).
- Age checks use the day in UTC, not the buyer's own day.
- Side channels beyond the one measured, and secrets left in memory.
