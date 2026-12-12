# Rewards for your signal

**Preview.** A proof of concept on simulated sellers and a simulated board. No money moves. The cryptography has not had an outside review. Do not rely on it.

## In plain words

Today, advertisers pay platforms to learn what you want, and you are tracked so that they can guess it. Here the direction is reversed: an inverted economy, where you say what you want yourself and are rewarded for the signal. When you switch on a wish ("an office chair in Oakland, up to a budget"), a seller who sells that may reward you for telling the market you want it. The reward is a discount at that seller's own checkout.

- **What you do.** Nothing, by default. When a wish is switched on and a seller offers a reward for it, Shrugbit claims it for you and keeps the code on your computer. The Market page lists your codes. You press "Copy code" and paste it at the seller's checkout. A switch on the same page turns the automatic claiming off; each offer then has a "Claim reward" button instead.
- **Why a discount, not cash.** Shrugbit moves information, never money. A discount is the seller's own price cut, applied by the seller on the seller's own site. Shrugbit holds no balance, takes no fee, pays nothing out and sees no payment. A code cannot be cashed out; it lowers a price at the one seller who issued it. This describes the design; it is not legal or tax advice.

## The limits

- One reward per signal. A verified person sends only a few signals a week, so at most that many rewards.
- Signals come from verified people, one registration per person, checked by an issuer. Each signal is signed with a ring signature, as one of many registered people, so the board can check that a verified person sent it without learning which one. Today's issuer is simulated, so this holds only once a real issuer signs.
- Each seller sets how many rewards it gives in all. When they are gone, they are gone.
- Each code works once, at the seller that issued it, until its date.

## What the seller learns

- **Posting the reward:** nothing about you.
- **Your claim** (sent to the board you already use): that one signal in a cell it pays for claimed the reward, and a masked number to sign. It cannot learn who you are, your words, details or exact budget, or the code it is signing.
- **Your code at its checkout:** that the code is real, unused and its own, and what you buy, as at any checkout. It cannot learn which claim, signal or week's wish the code came from.

A claim goes only to the board your wish already uses. Every claim, accepted or refused, is written to the log of what left your computer, and so is the first time you copy a code.

## How it works

- A seller attaches a reward to an offer: whole dollars off, or a whole percentage off with a cap, an end date, the cells it pays for, and a cap on how many (`src/demand/board.ts`).
- Each set of terms gets its own signing key. A signer that signs a masked value cannot read what it signs, so the key must fix the value.
- Your Shrugbit picks a fresh random serial, masks the code's message and sends the masked number with the signal's claim secret. The board checks the reward exists, has not ended, that the secret matches a signal from a person on this board that has not claimed anything, and that the seller's cap is not reached. It signs the masked number. Your Shrugbit removes the mask, checks the signature and keeps the code (the signature code in `src/demand/`).
- The claim is saved before it is sent. If no answer comes, the same claim is sent again and the board answers with the same signature.
- The code carries the seller's name, the terms, the serial and the signature. It carries nothing about the claim or the signal.
- At checkout (`src/demand/checkout.ts`), the seller reads the code, refuses another seller's code, finds its key from the terms the code states, checks the signature, the date and its spent list, marks the serial spent and takes the discount off its own order.
- Automatic claiming (`src/demand/holder.ts`) runs when a wish is switched on and then at random times, one claim at a time, only if your switch is on. Which reward is claimed rests only on what is public. A reward few people could claim is not claimed automatically.

## Why a code cannot be linked to its claim

The signer sees a masked value and returns a signature on it. The code carries the unmasked signature. For any claim and any code under the same key, some masking factor fits equally well, so the signer's records do not say which claim produced which code.

## Paid questions (preview)

A separate setting, off by default, lets your Shrugbit keep a local count of simulated credits that askers say they would give you for each yes-or-no question. Nothing is paid or settled, and Shrugbit holds no balance.

With the setting off, a price an asker sends is ignored. A price a connected app gives as `price_credits` is not stored, while a price inside a signed request, a website's or one a connected app passes on, stays in the stored request (it is part of what was signed) and nothing is done with it: no receipt, no count, and no ledger file or key is made. A website's signed price that is not a whole number in the allowed range is refused, on or off.

## Limits

- **Proof of concept.** Textbook full-domain-hash masked (oblivious) signatures. A real launch should use a standard scheme with test vectors and a second implementation.
- **Timing.** A seller that sees a claim at one moment and a code used soon after, with few claims in between, can guess they belong together. A real launch would also send claims through a relay at random times.
- **Small cells.** A reward claimed by one person gives that person no cover at the checkout. Codes are safest once many people hold the same reward.
- **A seller colluding with the board.** In this preview they are one party. Together they know which signal made each claim.
- **Key tagging.** A board that showed each person a different key for the same reward could tell codes apart. Your Shrugbit uses only the key the board lists publicly and refuses weak keys, but it does not yet compare keys with other people.
- **Network address.** The board sees the address a claim comes from.
- **One claim per signal reveals a choice.** The board learns which seller's reward a signal took.
- **Codes are bearer codes.** Anyone holding a code can use it once. Codes are kept in the vault's demand file, sealed when the vault is encrypted, and shown whole only on "Copy code".

For the zero-knowledge proofs a seller can ask for, see [For shops](FOR-SHOPS.md). For the limits of every preview, see [Limits](LIMITS.md).
