# Design: private intent for AI agents that shop (AP2), 2026-10-21

Status: design, not built. Read against the AP2 specification pages on 2026-10-21 (sources at the end); field names are the spec's own. Anything not read in the spec is marked INFERRED.

## The gap

AI agents now buy for people. In Google's Agent Payments Protocol (AP2), the person's constraints travel as signed credentials:

- **Open Checkout Mandate** (`mandate.checkout.open.1`): the constraints before a cart exists: `checkout.allowed_merchants` and `checkout.line_items` (acceptable items and quantities). Sent to the merchant.
- **Open Payment Mandate**: constraints on payment "such as a budget or allowed instruments". Sent to the credential provider, the networks and the merchant's payment processor.
- **Closed** mandates bind one finalised checkout (`checkout_jwt`, `checkout_hash`) and one payment.

Privacy in AP2 rests on selective disclosure (SD-JWT, RFC 9901): each party sees only the claims meant for it, with decoy digests allowed. The spec's own security page says open mandates may reveal the person's intent beyond the current checkout. It defines no pairwise identifiers and no zero-knowledge predicates (read 2026-10-21). So a merchant that receives an open mandate learns what the person wants, and a payment party learns the budget, in clear, and the same holder key (`cnf`) can link the person across merchants (INFERRED from the examples: one holder key per mandate, nothing per merchant).

## What Shrugbit adds

AP2 names a role Shrugbit already plays: the **Trusted Surface**, which renders a mandate to the person and captures their approval. Shrugbit's Verify consent card is that surface. On top of it:

1. **A private name per merchant.** The holder key in each mandate is derived per merchant from the wallet secret, as Verify's pairwise names already are (`src/verify/holder.ts`, `pseudonymSecret`). Two merchants comparing mandates cannot link them by key.
2. **A budget proven, not shown.** Instead of a budget figure in the open Payment Mandate, the agent attaches a proof that the budget is at least the cart's `total_price` (Verify's range proof, `atLeast` on `budget_usd`, already built and pre-audited for forgery). The payment party learns "affordable", not the ceiling. This needs an extension constraint type in AP2 (a proposal, not a fork): a constraint whose value is a proof bound to `checkout_hash` and the merchant's nonce.
3. **Region and age as set and range proofs** where a merchant must check them (ships to the US or Canada; 21 or older), from Verify, under the same per-merchant name.
4. **Intent pooled before any merchant sees it.** An open mandate is sent only to merchants who answered a pooled, anonymous demand signal (the demand board, `src/demand`): "five people in Oakland want a chair under $300" goes out first; individual mandates go only to merchants who make an offer. INFERRED value: merchants compete for a pool instead of profiling a person.
5. **The question budget.** Shrugbit's per-fact limits (four different questions a fact a month, all apps together, refusals counted) stop a merchant agent from narrowing a budget by repeated carts.

## Build plan (each step its own tests, nothing sent anywhere)

1. Read the AP2 Payment Mandate page and the specification page field by field; record field names and which are selectively disclosable (not yet done: only the Checkout Mandate and the privacy pages were read).
2. `src/ap2/mandate.ts`: build an Open Checkout Mandate and an Open Payment Mandate as SD-JWTs from a Shrugbit intent, with a per-merchant holder key; verify them with the reference SD-JWT rules (RFC 9901), including salted digests and decoys.
3. The proof extension: a constraint `shrugbit.budget_at_least_total` carrying a Verify proof bound to `checkout_hash`; a verifier function a merchant processor could run (the same verifier as `src/demo/store.ts`).
4. A demo shopping agent and merchant, both local, in the practice vault: the person states a budget once, the agent buys within it, the merchant learns "affordable" and a private name.
5. A short proposal text for the AP2 maintainers (sending it waits for the maintainer's go).

## Limits to state

- AP2 implementations decide whether to accept extension constraints; until one does, this works between Shrugbit and merchants that run Shrugbit's verifier.
- A proof shows the stated budget is at least the price, not that the money exists; payment authorisation stays with the card network.
- The cryptography has not had an outside audit.

## Sources

- AP2 overview: https://ap2-protocol.org/
- Checkout Mandate: https://ap2-protocol.org/ap2/checkout_mandate/
- Security and privacy considerations: https://ap2-protocol.org/ap2/security_and_privacy_considerations/
- SD-JWT: RFC 9901
