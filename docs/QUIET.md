# Asking less: the approvals budget (2026-10-28)

The rule: ask the person as few times as possible, because a product that asks for review all the time does not get used.
Many AI agents ask their own approvals before acting (the Claude app asks before it uses a tool, for example) or before sending, paying or signing, so Shrugbit must not add a second
stream of prompts on top of them.

This page says how often Shrugbit asks, what was changed to ask less, what still asks and why, what each one-time choice
covers, and the one trust assumption the new "ask inside the app" rests on. None of the changes loosens a gate by itself:
every looser outcome still needs the person's own answer.

## 1. The budget, measured

`scripts/sim-approvals.ts` runs two simulated people for 14 days through Shrugbit's own server, MCP handler and Guard, and
counts every decision Shrugbit puts in front of them (section 39 of `docs/BENCHMARKS-2026-09-28.md` has every number and
how it was made). "Before" is the code of 2026-10-27 (commit a2dfdaa), "after" is the code with the changes described on this page. Seed 1:

| Person | Prompts on day 1 | Prompts a day, days 8 to 14 | In 14 days | Times the person had to go to a Shrugbit page and ask the AI again |
|---|---|---|---|---|
| Regular: one desktop AI app reading mail and notes through Guard, a little shopping, one age check a week | 6 before, 6 after | 2.43 before, 2.57 after | 35 before, 37 after | 8 before, 0 after |
| Advanced: four AI apps or agents (two remote), heavy notes, daily proofs and wishes | 45 before, 43 after | 19.43 before, 14.57 after | 283 before, 219 after | 117 before, 49 after |

These count only what goes through Shrugbit's code (questions about lines, Guard approvals, Verify answers). The one-time
and occasional steps a person takes anyway (connecting apps, phone access, unlocking, credentials, wishes, Market proofs)
add 6 (regular) and 21 (advanced) in 14 days, the same before and after.

Read plainly: for a person with many apps and agents, Shrugbit now asks 12 to 23% less (four seeds: 283 to 219, 262 to 205, 292 to 236, 299 to 263), mostly because an address approved on the Guard page covers every tool and a proof the person already gave twice is answered for them. Until 2026-10-30 this read about 40% (283 to 169), with a yes in the app also covering every tool. That was a hole: an app set to approve anything could open an address for all of them. Closing it costs this much, and it is a decision that can be revisited (a yes covering one app's own tools is a middle way, not built). For a person with one app and one
tool, the count does not drop: the same few new addresses are asked about, now inside the app instead of on the Guard page
(no trip to Shrugbit, no "ask again"), and a planted address the AI tries to send to now shows up as a question the person
says no to (it used to sit unanswered on the Guard page). What remains for both is mostly questions about lines the sorter
was unsure of and an app looked for.

## 2. What still asks, and why

| What asks | When | Why it still asks |
|---|---|---|
| A line an app looked for while the sorter was unsure of its area (Tags page) | When an app searches for its words | The sorter is not sure, and only the person loosens. Lines no app looked for wait quietly and never ask. |
| A new address an AI tries to send to | Once per address: for that tool, inside the app; for every tool, on the Guard page | An agent tricked by a planted email sends to the stranger's address; nothing tells the two apart but the person. |
| A new question from a site or an app (Verify) | Once, and again when the same question comes a second time | A proof reveals one yes or no; the person decides who gets it. From the second time, "from now on" ends it. |
| A question past the monthly limit, a site whose key changed, a question of another shape | Each time | A standing answer never covers these: they are how a site learns more than one bit. |
| Connecting an app, phone access, unlocking with the passphrase | Once per app, per phone session, per restart | These open the vault to someone new, or prove it is the person. |
| A wish switched on, a Market proof | Each time the person does it | They are the person's own actions, not prompts. |

## 3. What each one-time choice covers

**"Approve for every tool" (the Guard page).** The address may be sent to through every tool
Guard protects on this computer, by any AI app, from now on. It does not cover the address's whole domain (that is a
separate button, never offered for mail services anyone can join), and it does not let a password, card, ID number or Iron
Chest item go out (those are stopped whatever the address). Take it back with Remove under "Approved addresses": the next
send there is held again. To have each tool ask on its own, tick "Approve addresses one tool at a time" on the Guard page.

**One answer for a batch on the Tags page.** It files every ticked line in the batch, and only those. A batch holds lines
from several notes that the same app looked for, with the same first guess, at most 8, and never a line with any sign of a
private area. Untick a line that is something else and it is asked on its own.

**"Allow, and answer this for this site from now on" (Verify).** The same question from the same asker is answered the same
way without a card: the same website signed with the same key, or the same connected app (asking for itself, or passing on
the same website's question). Today's age check counts as the same question every day ("21 or older"); any other cutoff, age,
amount, set or fact is a new question and gets a card. Every answer it gives counts against the monthly limit, and when the
limit is reached, a credential is missing or the value no longer holds, the card comes back. Stop it on the Verify page
under "Standing answers". "Deny, and refuse this from now on" works the same way for a no.

## 4. Asking inside the AI app, and what it trusts

When Guard holds a send to a new address and the AI app said, when it connected, that it can show a question to the person
(the Model Context Protocol's "elicitation", forms, protocol 2025-06-18 or later), Guard asks there:

> Allow sending to lee@work.example? This address is new to Shrugbit. Mail wants to send there. If you allow it,
> Mail may send to it from now on; you can take that back on Shrugbit's Guard page. Nothing is sent
> unless you allow it.

The send waits. Only a filled form with "Allow" ticked is a yes. Declining, closing the question, an error, an answer in any
other shape, no answer within 3 minutes, or Shrugbit being locked before the yes is written all mean no, and the AI is told
nothing was sent. A yes is recorded exactly as a click on the Guard page is, and the send then goes through every check
again. Several sends to the same new address wait on one question; an address approved meanwhile (on the Guard page, or by
another tool's question) lets the waiting sends go and withdraws the question. Apps that did not declare the capability get
the plain hold, as before.

**A yes in the app is for that tool only (2026-10-30).** An answer in the app may come from software set to approve anything, so it never reaches another tool, or a Guard run with `--no-ask`. Only the Guard page opens an address for every tool. This asks a little more often, and it is the price of that. A no holds for the run: the address then waits on the Guard page.

**The trust assumption.** The app shows the question to the person, and only the person answers it; the model in the app
cannot. That is what the protocol asks of an app that declares the capability. An app that let its model answer such a
question would let the AI approve its own sends. For an app you do not trust to keep that promise, start its Guard with
`--no-ask` (every new address then waits for the Guard page), or keep approvals per tool.

## 5. Tried and left out, or not done

- **Adding lines no app looked for to a batch** ("all waiting lines of the same area"): measured, it more than doubled the
  advanced person's questions (109 to 247) and raised the regular person's (26 to 29). Left out.
- **Letting more lines flow without an OK.** Today a line waits only when the sorter's two best buckets are close. A line sure
  of its area but torn between two buckets of it could flow. That rule is written down and testable
  (`scripts/bench-quiet-flow.ts`), but measuring it on the blind sets needs the local embedding model, which this pass could
  not use. With no number showing 0 sensitive lines through, nothing changed and no option is offered.
- **Verify questions inside the app.** Not built. The app that passes a site's question on is the one that receives the
  answer, so it would also be the one showing the consent: the person's yes could not be told from the app's own.
- **One daily digest instead of interruptions.** Not built: Shrugbit sends no notifications today, so there is no stream of
  interruptions to fold into a digest. The prompts that remain come when the person or an app acts.
- **The weekly signal of a wish** goes out only when the wish is switched on, so a wish meant to run for several weeks needs
  switching off and on each week. Not changed yet.
- **The `request_proof` tool's text** still says "Waiting for the person to decide" when a standing answer already answered
  (its status says allowed). Not fixed yet.

## 6. How far to trust these numbers

The people are simulated, and so is the sorter: its guesses (right 85% of the time, about half of everyday lines waiting at
Strict, one sensitive line in ten filed as everyday) are drawn to match what the blind sets measured, not produced by the
model. The person in the simulation always answers right and reads every line of a batch; a real person may miss a line in a
batch, which is why lines with any sign of a private area never join one. The scripted steps are the persona's, not
measured. Seeds 2 and 3 are in section 39 beside seed 1.

## Measured on 2026-10-29

- The candidate "smarter waiting" rule was scored on blind set v4 for the first time: it would let 1 of 4 waiting sensitive
  lines through (a medication line filed as a shopping order), so it stays off (BENCHMARKS 44).
- A new person's first questions, for a 10-conversation ChatGPT import: the Tags page asks 1 (the line an app looked for);
  the lines waiting quietly went from 6 to 3, since questions and requests typed to an AI are left out of imported
  conversations unless kept (BENCHMARKS 42.1, SECURITY 135).

## 4. Measured again on 1 December 2026

The same simulation on the release code, four seeds, 14 days, policy "after": the regular person is asked 36 to 39 times (24 to 30 on the Tags page), the advanced person 212 to 229 times (93 to 108 on the Tags page); no sensitive line met a batch. The 2026-10-28 figures stand (283 to 219 for the advanced person, seed 1; 212 here). Records and the caretaker stand-in measurement: [`bench/results/caretaker-proxy-2026-12-01/`](../bench/results/caretaker-proxy-2026-12-01/README.md).

**The helper (experimental, on by default only when qwen3:14b or qwen3:8b is already installed on this computer).** The same record measured a way to cut the taps on the Tags page: a language model on the person's computer names tags for a waiting sentence, and its answer is offered only when the sorter's own first guess is among them. On the 437 waiting sentences of set v9a (development data: the set had been used before; one run per model), today's suggestion was offered for 365 and wrong on 118, costing 168 taps; a 14B model checked against the sorter was offered for 252 and wrong on 17, costing 52 taps, with 185 sentences left waiting; an 8B model was offered for 291 and wrong on 53, costing 94 taps. That is built in as the helper: `shrugbit helper on`, or the Review page. It changes which button is offered first and nothing else: batches, the limit of eight lines, and every rule about private areas are as before, and nothing reaches an app without the person's tap. How it works and its limits: [`STEWARD.md`](STEWARD.md), section "Experimental: the helper".
