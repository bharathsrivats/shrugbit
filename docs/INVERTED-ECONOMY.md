# The inverted economy (experimental, simulated)

Today, the apps and platforms that learn about you are the ones that profit from it, and you see none of that value. In Shrugbit, an AI app that wants to know something about you puts a price on each question; you set the least you will answer for, and you keep the signed receipts. A refusal is recorded at the same price as an answer, so probing is priced like asking. Today the prices are simulated credits and nobody is billed.

**Status.** Experimental, simulated and off by default. Nothing is paid or settled. Credits are a record kept on your computer, not money, and the asker does not countersign them. The section "What is real today and what is not" below says exactly where the line is.

![The Verify page card for agent-priced requests, on a sample vault with simulated receipts: 6 requests with a receipt, 4 answered, 2 refused and still charged, 95 credits (simulated), the pricing rules with a shopping floor of 20, and the statement buttons.](launch/screens/14-rewards.png)

*The Verify page, Advanced settings, on a sample practice vault with simulated receipts (scripts/showcase/capture.ts, shot 14). Nothing here is real money.*

## Who pays and who earns

The left column describes the common pattern in general terms; it is not a measurement. The right column is what the code in this repository does with the experiment switched on.

| | Common today | With Shrugbit's priced requests (experimental, simulated) |
|---|---|---|
| The AI app or agent that wants a fact about you | Usually reads what it can reach, at no cost per fact | Puts a price on each yes-or-no question, in credits (simulated) |
| Who sets the price | The platform, the data broker or the API service | You: a floor per area of life, a discount for yes-or-no proofs, and an optional rule that raises the floor for an asker who keeps asking new questions |
| Who receives the value | Platforms, advertisers, data brokers, custodians and API services | You: each receipt credits you with the asker's price |
| What a refusal costs the asker | Nothing; a refusal is often itself useful information | The full offered price, the same as an answer |
| Who keeps the record | The company, in its own systems | You: a signed, hash-chained ledger in your vault, with a statement you can check offline |
| What the record holds | Often your data itself | The request's hash, who asked, the price, the decision and the time, and, when one of your rules changed the price, which rule did. Never your answer, a value, or the question's words |

## Who pays whom, as a picture

Today (the common pattern, described in general terms):

```mermaid
flowchart LR
  P[You] -->|your data, often for free| A[Apps and platforms]
  A -->|access, for a fee| D[Data brokers, API services, advertisers]
  D -->|payment| A
```

With Shrugbit's priced requests (experimental, simulated; nothing is paid or settled today):

```mermaid
flowchart LR
  A[An AI app asks a yes-or-no question, with a price] --> S[Shrugbit on your computer]
  S -->|your floor and rules, then your Allow or Deny| Y[You]
  S -->|a yes-or-no proof, or a refusal; never the value| A
  S -->|a signed receipt at the offered price, answered or refused| L[Your ledger and statement]
```

## How it works

**The switch.** "Agent-priced requests (experimental, simulated)" is a card on the Verify page. It is off by default, and off whenever its setting file is missing, unreadable, damaged or a link: only an exact `{"on": true}` that Shrugbit wrote turns it on (`src/demand/rewards-setting.ts`, saved through `/api/rewards/setting` in `src/server.ts`). While it is off, a price an asker sends is ignored, and no receipt, ledger file or key is made.

**The price.** A connected app or AI agent adds `price_credits` to its `request_proof` call. The tool only offers that field while the switch is on, and `get_offer` then says the price is "charged per request, answered or refused" (`src/connect/mcp.ts`, the `request_proof` case). A website puts `priceCredits` inside the request it signs; a price that is not a whole number from 0 to 10000 is refused whether the switch is on or off (`checkRequest` in `src/verify/protocol.ts`).

**Your rules.** With the switch on, the Verify page shows "Pricing rules (experimental, simulated)" (`src/ui/verify.ts`, `src/demand/rewards-pricing.ts`):

- a yes-or-no proof costs a percentage of the offer (100 by default, which changes nothing; this rule can only lower a price);
- a floor per area of life, plus one for Iron Chest questions: the least offer you answer for;
- the fair-asker rule (off by default): each further different question from the same asker in 30 days adds a quarter of your floor, up to three times the floor.

One rule sits above the others: a receipt never charges more than the asker offered. An offer below your floor is not answered when you press Allow, and the app sees the same "denied" it would see if you had refused. While a floor covers an area, a standing yes answers nothing there: those questions wait for you.

**The receipts.** At the moment you decide, every priced question gets a receipt: answered, or refused (by you, by your floor, by a limit, by your privacy budget, or because the value did not meet the condition). The asker is charged the same either way: its offer after the proof percentage, raised to your floor when the offer covers the floor, and never above the offer. Each receipt is signed with your vault's own receipt key (Ed25519, made with the first receipt, kept apart from your other keys and used only for receipts and the statement built from them) and appended to a hash-chained log, `agent-rewards.jsonl`, separate from the access and egress logs and sealed with the vault key when the vault is encrypted (`src/demand/rewards-ledger.ts`, called from `decide` in `src/verify/holder.ts`). A receipt holds only the request's hash, the asker, the price, the decision and the time, plus a short record of how the price was set when one of your rules changed it.

**Fail closed.** If the ledger, its anchor or the key is a link, cannot be read, does not chain, or holds a receipt whose signature does not check, the experiment stops: no receipt is written and a connected app's priced request is refused before anything is asked of you (a website's request is asked as usual, and no receipt is written for it). If the pricing rules file cannot be trusted, no priced question is answered until you save the rules again.

**The statement.** The Verify page counts requests, answers, refusals and total credits, and offers "Show statement", "Save statement file" and "Save ledger export". A saved file is checked offline, with no vault and no network, by `shrugbit rewards verify <file>` (`src/demand/rewards-statement.ts`).

## Four worked scenarios

Run on 2026-11-28, on one sample vault in a fresh temporary folder, with no network and no port. The script is [`scripts/examples/inverted-economy-demo.ts`](../scripts/examples/inverted-economy-demo.ts); run it yourself with:

```
CI=1 npx tsx scripts/examples/inverted-economy-demo.ts
```

The sample person has a bank balance of 5273 from a simulated issuer and a shopping budget of 400 that they stated themselves (no issuer vouches for a stated budget). Two sample AI apps are connected: "Sample shopping app" and "Sample probing app". Every question goes through the real MCP handler (`handleMcp`) and the real decision code (`decide`). The lines below are copied from that run; the script cuts hashes and signatures to 12 characters, and hashes and keys change on every run.

**Before anything: off by default.** The shopping app sends a price of 30. The price is dropped, and after the decision no ledger file exists.

```
pricing: off
shopping app sends a price of 30; reply carries a price? false
receipt files after a decision: 0
```

The person then turns the experiment on and sets one rule: a floor of 20 credits for shopping questions.

```
pricing: on
```

### (a) A shopping app pays for a yes-or-no about a budget

> **Callout.** The app learns one yes-or-no and the person is credited 30. Experimental, simulated: no money moves today.

The app asks whether the budget is at least 250 and offers 30 credits. The person presses Allow; the app gets a proof of "yes" and never sees the budget. It then asks about 350 at the same price, and the person presses Deny. The refusal is charged 30, the same as the answer.

```
asks: budget at least 250? offer 30 credits (simulated)
person presses Allow -> allowed | app sees: allowed
receipt: {"decision":"answered","price":30}
asks: budget at least 350? offer 30
person presses Deny -> denied | app sees: denied
receipt: {"decision":"refused","price":30}
```

### (b) An app walks a ladder of thresholds: every refusal is charged, and the probe stops

> **Callout.** Probing costs the same as asking: each refused rung is charged in full, and the privacy budget ends the ladder. Experimental, simulated: no money moves today.

The probing app tries to narrow down the balance, one threshold at a time, at 10 credits a rung. The person presses Allow every time, so only the value and Shrugbit's limits decide. Three rungs are answered, the fourth fails on the value, and the fifth is refused because this fact has had four different questions in 30 days (the privacy budget, `BUDGET_LIMIT` in `src/verify/holder.ts`). Both refusals are charged 10, the same as an answer. The app sees "denied" for both and cannot tell the value refusal from the budget refusal.

```
balance at least 1000: app sees allowed; receipt answered 10
balance at least 2000: app sees allowed; receipt answered 10
balance at least 4000: app sees allowed; receipt answered 10
balance at least 8000: app sees denied; receipt refused 10 | Bank balance is at least $8,000: your credential does not meet this condition, so it cannot be proven
balance at least 6000: app sees denied; receipt refused 10 | privacy budget reached for balance_usd: too many different questions about it in 30 days
```

Be clear about what this does and does not stop. The app still learned something from the ladder: a balance of at least 4000 and, from the refusal on the fourth rung, probably under 8000. The price makes that knowledge cost 50 credits (simulated) instead of nothing, and the budget caps how far the ladder can go. Neither hides what the answers already say. (There is no salary fact in Shrugbit's proofs today, so the ladder uses the bank balance, the closest one.)

### (c) The person's floor refuses a low offer

> **Callout.** The person sets the least they answer for; a lower offer gets a refusal, still charged. Experimental, simulated: no money moves today.

The shopping app offers 5 credits for a shopping question. The person presses Allow, but 5 is below their floor of 20, so nothing is proven and the app sees "denied", exactly as for a refusal. The receipt charges the app's own offer of 5: a receipt never charges more than was offered, so a low offer buys a refusal at that low price.

```
person presses Allow -> failed | the price offered does not meet your pricing rules, so nothing was proven (the app sees the same as a refusal)
app sees: denied | receipt: {"decision":"refused","price":5}
```

### (d) Month end: the receipts, the statement and the check

> **Callout.** The person keeps a signed record of every question asked and what each asker owes under the experiment, and anyone can check the file offline. Experimental, simulated: credits are a record, not a payment.

Eight receipts, one per decided question, in one chain. The Verify page counts them; the statement adds them up by app; the verifier checks the saved file with nothing else.

```
{"asker":"Sample shopping app","decision":"answered","price":30,"unit":"credits (simulated)","requestHash":"ac597fda9036...","sig":"346707abded0..."}
{"asker":"Sample shopping app","decision":"refused","price":30,"unit":"credits (simulated)","requestHash":"40ccfa78c5b2...","sig":"641f19ea187a..."}
{"asker":"Sample probing app","decision":"answered","price":10,"unit":"credits (simulated)","requestHash":"6d24c0d4cde8...","sig":"d3c23b3adcfc..."}
{"asker":"Sample probing app","decision":"answered","price":10,"unit":"credits (simulated)","requestHash":"813fc173abc6...","sig":"647a76f5f8c0..."}
{"asker":"Sample probing app","decision":"answered","price":10,"unit":"credits (simulated)","requestHash":"c0eb014dec73...","sig":"22bdbfcd845a..."}
{"asker":"Sample probing app","decision":"refused","price":10,"unit":"credits (simulated)","requestHash":"6d4b1dfba048...","sig":"2749e9840a71..."}
{"asker":"Sample probing app","decision":"refused","price":10,"unit":"credits (simulated)","requestHash":"fdb565d9ca9e...","sig":"1254fedeb52c..."}
{"asker":"Sample shopping app","decision":"refused","price":5,"unit":"credits (simulated)","requestHash":"d8427f2c70c7...","sig":"8a6fb47f63c8..."}
ledger check: {"ok":true,"receipts":8}
counts on the Verify page: {"requests":8,"answered":4,"refused":4,"credits":115} | Simulated: no money moves, Shrugbit holds no balance, nothing is paid out.
statement 2026-11: Sample shopping app: 3 requests, 1 answered, 2 refused, 65 credits (simulated)
statement 2026-11: Sample probing app: 5 requests, 3 answered, 2 refused, 50 credits (simulated)
```

The script prints the app's name in place of its connection id; the receipt itself records the id (`app:g_...`). A receipt has no field for the balance, the budget or the amount asked about, only the hash of each request (the allowed fields are `RECEIPT_KEYS` in `src/demand/rewards-ledger.ts`, and `tests/agent-rewards.test.ts` reads receipts for the sample balance).

The verifier's verdict on the saved statement says what it proves and, just as plainly, what it does not:

```
PASSED: data-dividend statement (experimental). Simulated: no money moves, Shrugbit holds no balance, nothing is paid out.
Receipts: 8. Total: 115 credits (simulated).
  2026-11: 8 requests, 4 answered, 4 refused, 115 credits (simulated)
Signing key: 23094f20...  (cut here; the full key is printed)

This proves:
  - the receipts in the file are in one unbroken chain, from the first one;
  - each receipt is signed by the key above, and none was changed since;
  - no receipt appears twice;
  - each price that records its pricing rules follows from them and is not above the offer the receipt records;
  - the same key signed the statement, and its sums match its receipts.
It does not prove:
  - whose key that is: anyone can make a key and a file that passes. Compare the key with one you already know to be yours;
  - that nothing was left out: receipts cut from the end, or a whole second ledger, do not show in one file;
  - that a question was really asked, that a time is true, or that anyone agreed to a price or owes anything;
  - app names in a statement, which are labels the computer that made it chose.
```

Then one price in the ledger export is raised to 250, and the check fails:

```
FAILED: Chain: receipt 1 was changed after it was written.
```

The same behaviour is held by the test suite: `tests/agent-rewards.test.ts` (prices end to end, signatures, off by default, fail closed), `tests/rewards-economy.test.ts` (floors, the fair-asker rule, the statement and the offline check) and `tests/rewards-never-over-offer.test.ts`.

## What is real today and what is not

Real in this code, behind the switch:

- an asker can attach a price to a yes-or-no question, and the price reaches the request and its hash;
- your floors and proof discount decide whether a priced question is answered, and never raise a charge above the offer;
- every decided priced question gets a signed, hash-chained receipt at the offered price, answered or refused;
- the counts, the statement and the ledger export, and an offline check that catches a changed, reordered or duplicated receipt.

Not real, and not claimed:

- **Credits are simulated.** They are a number in a record, not a currency. Shrugbit holds no balance, takes no fee and pays nothing out. No money moves.
- **Off by default.** Nothing here runs until you turn it on, and it turns itself off when its setting cannot be read.
- **No settlement.** Nothing collects credits from an asker or delivers them to you. A receipt says what the asker would owe under this experiment; nobody is billed.
- **No countersignature.** Receipts are signed only by your vault's key. A website's price sits inside the request it signed, so its offer is signed; a connected app's price is an unsigned field of its tool call; and no asker signs the receipt. A receipt therefore proves what your vault recorded, not that the asker agreed it owes anything. The verifier says so in its own output.
- **One file cannot show what was left out.** Receipts cut from the end, or a second ledger, do not show in a single file.
- **Not audited.** There has been no outside audit of this code or its cryptography.

What real payment would need, stated as future work and not a promise: a signature from the asker accepting each receipt (or a signed price list it agrees to in advance); a party or payment rail that settles credits, with the licensing, tax and fraud questions that come with moving money, which Shrugbit avoids today by design (it moves information, never money: see [`REWARDS.md`](REWARDS.md)); a way to tie your receipt key to you that others can check, such as a public key list; and an outside review of the receipt and statement formats.

## Why it matters

Privacy is usually defended by saying no. This experiment lets you also say "yes, at my price", and puts a recorded price on every question, refusals included (simulated credits today; nobody is billed). The person whose data it is sets the terms, keeps the record, and can prove what was asked of them without revealing what they answered.
