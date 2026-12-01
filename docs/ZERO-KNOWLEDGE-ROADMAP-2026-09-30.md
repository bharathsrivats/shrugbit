# Zero-knowledge in Shrugbit: the pieces today and what replaces them (2026-09-30)

**Decision, 2026-09-30 (confirmed 2026-10-27: Shrugbit joins no chain program and stays chain-neutral):** borrow Dusk's *ideas* (issue a credential once, prove membership, one use per service), not its code, chain or token. Replace Shrugbit's four hand-written proof pieces with maintained, standard ones, one at a time, each behind its existing tests. Sources: two research briefs written on 2026-09-28 and 2026-09-30 (45 sources), kept outside this repository. Claims about Shrugbit's own code below were checked against the code today; sizes were measured, not recalled.

## How Shrugbit uses zero-knowledge today (all proof of concept, none audited)

| Use | Where | What it proves | Measured today (Apple M4) |
|---|---|---|---|
| 1. Ranges ("at least 21", "budget at most $250") | `src/market/zk.ts`, `src/verify/` | A committed number is inside a range, without the number | 3,200 / 5,120 / 6,400 bytes at 20 / 32 / 40 bits; verify 0.25 to 0.79 s |
| 2. "One of these people" (demand signals) | `src/demand/ring.ts` | The sender is one of 64 verified people, and the same person cannot signal twice in a slot | 2,112 bytes; sign and verify about 0.85 s each |
| 3. Coupons (cashback without a trail) | `src/demand/blind.ts` | The board signed a coupon it never saw, so redeeming it cannot be linked to the signal that earned it. Removed with all simulated money on 2026-10-27; back on 2026-10-28 as sellers' reward codes, a discount at the seller's own checkout (`docs/REWARDS.md`) | RSA-2048 |
| 4. Joining a board | `src/demand/board.ts:99` | An issuer vouches that a key belongs to one real person | one signature per board |

## What to change, in order of value

| # | Change | Why | Effort (estimate) |
|---|---|---|---|
| 0 | **Done today:** the board's coupon signer now runs in OpenSSL (constant time, with blinding) instead of a JavaScript loop that branched on every bit of the private key | The board signs numbers anyone can send it, so the old loop's timing leaked the key (a textbook timing attack). Keys saved before today still work: their factors are recovered once, from no outside input. Test: the new signer matches the textbook formula for new and old keys, and a wrong result fails it (mutation-checked) | done |
| 1 | Ring of 64 becomes **Semaphore v4** (one group, scope = board + week + slot) | Anonymity set grows from 64 to everyone registered; proofs shrink from 2,112 to 256 bytes; per-scope "one signal per slot" is built in | about 2 weeks |
| 2 | Registration signs **one board-neutral identity, once** | Today the issuer's signature names the board (`board.ts:101`), so a real issuer would learn every board a person joins. In the demo the stand-in issuer runs on the person's own computer, so nothing leaks today | inside #1 |
| 3 | Coupons move to **RFC 9474** (standard blind RSA) or **Privacy Pass** | Same unlinkability, with a standard encoding, test vectors and other implementations to check against | about 3 days |
| 4 | Ranges move to **Bulletproofs** (on the same commitments) | 8.4x to 9.5x smaller proofs (608 bytes for 32 bits); much faster to verify natively | about 1 week, WASM speed unmeasured |
| 5 | Issuer-attested facts ("over 21" from an ID) move to **BBS credentials** | One credential, unlimited unlinkable presentations; today each presentation needs a new signed commitment | about 3 weeks, drafts not yet standards |

**Two traps to plan for.** Semaphore downloads its circuit files at proof time unless they are shipped with the app (a network call that breaks local-first and tells a CDN when you prove): bundle and pin them (about 5.7 MB). Its proving library (snarkjs) is GPL-3.0: decide the licence before shipping it.

**A reason beyond size.** A future quantum computer that recovers a ring member's secret key could link every past demand signal made with bLSAG; Semaphore's hashed nullifiers keep past signals unlinkable (inference from the constructions, see the brief).

## Why not Dusk's chain or token

| Question | Finding (from the briefs) |
|---|---|
| Can we reuse its cryptography? | Rust only; no general JavaScript package; not a fit for Shrugbit's code |
| Private payments? | Its private transactions (Phoenix) are paused on mainnet since 2026-06-10; the open path (Moonlight) shows sender, recipient and amount |
| Local-first? | Every check or payout needs a live node; the identity protocol keeps its tree on chain |
| Law (facts, not advice) | Moving money for others is money transmission; since 2026-07-01 California requires a licence to exchange, store or transfer digital assets for residents; a token adds securities questions. For a small project, each of these is a reason to stay off chains entirely |
| What would change the answer | Phoenix reopens with an outside audit, Citadel ships an audited release with a JavaScript SDK, and a paying partner requires Dusk settlement |

## What stays true either way

The four proof pieces protect *metadata* (who signalled, what budget, which coupon). The person's notes and the Iron Chest are protected by fixed rules that never depend on proofs: the connection simulator (`scripts/sim-apps.ts`) checks those, and it found and closed a leak in the Iron Chest check today (SECURITY.md, section 4).
