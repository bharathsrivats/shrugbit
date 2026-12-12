# For shops and apps: asking for zero-knowledge proofs instead of data

**Learn that a customer is of age, can cover the order, or lives where you ship. Never hold the birth date, the balance or the address.**

Data you never receive is data you never have to store, secure or explain after a breach. Shrugbit lets a person answer your question with a zero-knowledge proof instead: a proof that a fact is true, such as being 21 or older, that does not carry the fact itself.

> **Preview.** Part of Shrugbit, an alpha for the Mac. The cryptography has not had an outside review, and today's issuers are simulated. Do not rely on this for a legal age check, a credit decision or anything that needs a real credential.

## What you get

You ask a yes-or-no question. The person answers on their own computer. You receive a proof that the answer is yes, and a private name (a pseudonym) that only you see. You never receive the value.

- A yes you can check yourself, with no network call.
- A private name for each customer, the same on each visit to you and different at every other shop.
- A proof tied to one order, for an AI agent buying for someone.
- A way to say thanks: your own words and a code for your own service, shown to the person and kept only on a yes.

The verification code is in `src/verify/` (the request format in `src/verify/protocol.ts`, the deals in `src/verify/deals.ts`).

## How a zero-knowledge proof works here

The value stays on the person's computer, sealed inside a commitment: a number that fixes the value without showing it. Where a fact needs vouching, an issuer signs the commitment. The proof then shows that the sealed value meets your question (at least 21, at least an amount, one of the countries you listed) without opening it. You check the proof and the issuer's signature yourself.

The constructions are published ones, Sigma protocols and range proofs, written for this project in `src/market/zk.ts`. They have not had an outside review.

## Questions you can ask

- **Adult:** you learn the person is 21 or older, a fixed age you cannot change; never the birth date or name. An issuer vouches.
- **Senior:** the same, for a senior price, at a fixed 65 or older.
- **Region:** the person is in one of the countries you listed; never which, never the address. An issuer vouches.
- **Funds:** at least the amount you asked; never the balance, account or transactions. An issuer vouches.
- **Budget:** the person says their budget reaches your amount. It is their own word, and the result says so.
- **Sign-in:** a pseudonym unique to your shop. No one needs to vouch.

You also learn which issuer vouched, which narrows who the person may be if an issuer is small. A yes still tells you something: a yes to a list can name the value exactly, and answers to thresholds narrow an amount.

## Rules for requesters

- A request is signed with your key. Your identity is a web origin. A callback must share your origin.
- Keep a record of nonces and commitments you have seen, so a proof cannot be used twice.
- Trust each issuer only for the facts it is listed for. A bank can vouch for a balance, not an age. The choice of issuers is yours.
- Bind a sign-in to the browser that started it. A stranger can start a sign-in on your site, forward the link, and wait for the other person's answer to arrive at your callback. Before you send the person to Shrugbit, set a cookie naming the request's nonce, and accept the answer only when it is there and matches.

## A proof tied to one order

For an AI agent buying for someone, a request can carry a nonce derived from the order. A proof for any other order, for a total it does not cover, or a second time is refused. You learn the order fits; you do not learn how much more there is to spend. A proof shows an amount is covered, not that money will move. Payment stays with you and your card network. Shrugbit holds no money and sees no payment.

## What a person can do to you

Refuse, with no reason. Answer differently on another day. Set a standing answer, which answers at most once a minute for a given asker.

Each person allows a limited number of different questions per fact per month, across all askers, and a limited number per asker, so a ladder of questions cannot narrow a value quickly. It slows narrowing; it does not make it impossible, and the person sees every question.

For the tools an app calls to ask, see [For app makers](FOR-APP-MAKERS.md). For what the previews do not cover, see [Limits](LIMITS.md).
