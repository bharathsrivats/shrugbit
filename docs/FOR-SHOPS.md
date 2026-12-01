# For shops and apps: asking for proofs instead of data

**Learn that a customer is over 21, can cover the order, or lives where you ship. Never hold the birth date, the balance or the address.**

Data you never receive is data you never have to store, secure, or explain after a breach. Shrugbit lets a person answer your question with a proof instead.

> **Status: a preview.** Proof of concept. The cryptography has not had an outside audit, and today's issuers are simulated. Do not rely on this for a legal age check, a credit decision or anything that needs a real credential until both have changed.

## What you get

You ask a yes-or-no question. The person answers on their own computer. You receive a proof that the answer is yes, and a private name that only you see. You never receive the value: not the birth date, not the balance, not the budget.

- **A yes you can check yourself**, with one file and no network call.
- **A private name for each customer** that only you see, so you recognise a returning customer and nobody else can.
- **A proof tied to one order**, for an AI agent buying for someone.
- **A way to say thanks**: your own words and a code for your own service, shown to the person and kept only on a yes.

## The kit

`site/verifier-kit/shrugbit-verify.mjs` is one file. It needs Node 20 or later and nothing else, and it makes no network call. Build it again from source with `tsx scripts/build-verifier-kit.ts`.

```js
import { newAppKey, createRequest, verifyResponse, dealById, cartRequest, checkCart } from './shrugbit-verify.mjs';

// Once, and keep it: the person's Shrugbit remembers your key.
const key = newAppKey();

// Ask: is this person 21 or older?
const request = createRequest({
  rpId: 'https://shop.example', rpName: 'Your Shop', secretKeyHex: key.secretKeyHex,
  statements: dealById('adult').statements({}), purpose: 'Age check for this item',
  callback: 'https://shop.example/callback',
});
// Send the person to <their Shrugbit>/verify?req=<the request as base64url JSON>. The answer comes back to your callback.

// Check. Keep `seen` between calls: it stops a proof being used twice.
const seen = { nonces: new Set(), commitments: new Set() };
const result = verifyResponse(answer, request, { trustedIssuers: yourIssuers, seen });
// result.ok, result.pseudonym, result.results[0].issuer
```

**Bind a sign-in to the browser that started it.** A stranger can start a sign-in on your site, forward the link to someone, and wait for that person's answer to arrive at your callback carrying the stranger's session. Before you send the person to Shrugbit, set a cookie in their browser that names this request's nonce (`SameSite=None; Secure; HttpOnly`, since the answer comes back as a cross-site POST that a Lax cookie does not ride on), and at the callback accept the answer only when that cookie is there and names the same nonce. Shrugbit's side (since 2026-11-27): a card the person did not open from your site says so, and a sign-in from elsewhere needs a second confirm. That helps; it does not replace your check.

`yourIssuers` is your own decision: who you believe, and for which fact. A bank for a balance, not for an age. The kit holds no list of issuers.

## Questions you can ask

| Deal | You learn | You never learn | Who vouches |
|---|---|---|---|
| `adult` | 21 or older | Birth date, name | An issuer |
| `senior` | 65 or older | Birth date, name | An issuer |
| `region` | One of the countries you listed | Which one, the address | An issuer |
| `funds` | At least the amount you asked | Balance, account, transactions | An issuer |
| `budget` | They say their budget reaches it | The budget | Their own word, and the result says so |
| `sign-in` | A pseudonym unique to that shop | Who they are | No one is needed |

You also learn which issuer vouched, which narrows who the person may be if an issuer is small.

Student, veteran, one-city and checked-income deals need an issuer that does not exist here yet. They are not offered.

## A proof tied to one order

For an AI agent buying for someone: `cartRequest` makes a question whose nonce comes from a hash of the order, and `checkCart` refuses a proof for any other order, for a total it does not cover, or a second time. You learn the order fits. You do not learn how much more there is to spend.

A proof shows the amount is covered, not that the money will move. Payment stays with you and your card network. Shrugbit holds no money and sees no payment.

## What a person can do to you

Refuse, with no reason. Answer differently on another day. Set a standing answer, which answers only when they came from your own site, at most once a minute.

Each person allows a limited number of different questions per fact per month, across all askers, so a ladder of questions cannot narrow down a value quickly. It slows narrowing; it does not make it impossible, and the person sees every question.
