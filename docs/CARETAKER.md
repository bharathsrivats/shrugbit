# The caretaker: suggestions today, fewer taps as the experiment

**Experimental.** Nothing on this page has an accuracy figure. Shrugbit has not measured how often a large model's suggestions are right, and no figure in [Results](RESULTS.md) comes from the setups described here.

**As shipped, the caretaker only suggests.** In the app it is labelled Helper (experimental), on the Review page and the Ledger page. With strict filing on, which is the default, its suggestion fills the card on the Review page, and filing the line still takes your tap. The standing rule (**Approve the helper's cards for this tag for me**) acts only if you turn strict filing off yourself. That path is experimental, its wrong rate is unmeasured, and [turning strict filing off changes more than the rule](#what-turning-strict-filing-off-changes).

## The answer to "too many taps"

With the small models that run on an ordinary Mac, most lines still need your tap. That is what this project measured, once, on an earlier build and its own simulated person: with automatic filing on, Shrugbit filed 30.3% (63 of 208) of one-tag lines with no tap, and about 70% waited. The checks around the small local models hold back anything they are unsure of. That caution is the design, and it is why no protected line reached an everyday app in that run. It is also why you tap.

The caretaker does not remove a tap today. It is meant to make the suggested tag right more often, so that your tap is a confirmation. A much larger model may suggest the right tag more often than a small one; that is a hypothesis, and Shrugbit has not measured it. The caretaker is how such a model is put to work without giving it the final word. The model only proposes. The code that decides every delivery stays the same, and every rule in the [specification](SPEC.md) still applies to whatever the model suggests.

Fewer taps is the experiment. It has three steps, and each is yours to take:

1. **A larger model checks the sorter's guesses** and offers cards you approve.
2. **Your own answers to those cards are counted**, across all your tags, by how sure each suggestion was.
3. **When your answers show the helper's cards are right often enough**, you may let Shrugbit approve one tag's cards for you. The rule is granted per tag, but the evidence is your answers to every helper card, and it can be lost the same way. It acts only with strict filing off.

That larger model has to be one you host yourself, privately.

## What the caretaker does

### Suggestions (the helper)

For a sentence that waits for your tap, a model checks the sorter's first guess: does this tag fit, and which words of the sentence show it? Shrugbit keeps the suggestion only when the model agrees and the words it points at are in the sentence. Only if the model turns the first guess down is it asked about the sorter's second guess. A kept suggestion must also pass a second question: asked what the sentence mentions, the same model must list that tag and nothing else. A sentence about two things gets no suggestion from it.

- A suggestion is a card on the Review page. Nothing reaches an app until you answer it.
- The helper never looks at an Iron Chest value, a secret, a private note, a line read as an instruction to an AI, a closed area, or a line you already decided. It looks at a locked area only if you allowed that yourself with a typed yes at a terminal.
- With no saved choice, the helper is on only while a supported model, `qwen3:14b` or else `qwen3:8b`, is already installed on the model server on this Mac. You may name any other model: `shrugbit caretaker model <name>`, or the setting `SHRUGBIT_HELPER_MODEL`.
- Each question may take up to 120 seconds by default. A large model may need longer: set `SHRUGBIT_HELPER_TIMEOUT_MS` (milliseconds). A question that times out keeps nothing.
- On the model server on this Mac, a model whose name or listing marks it as a cloud model is refused.
- Shrugbit downloads a model only when you say yes (`shrugbit models install <name>`), never by itself.

### The standing rule, per tag

On the Review page, for one of your everyday tags, you can turn on **Approve the helper's cards for this tag for me**. While it is on, and only while strict filing is off, a card for that tag is approved as your tap would approve it, and listed with an Undo.

- **It approves nothing while strict filing is on.** Strict filing is on in a fresh install, and turning automatic filing on turns it on. A rule acts only after you turn strict filing off on the Review page.
- **Only you can grant it**: on the Review page of the app (with Touch ID, where you turned it on), or by typing yes at a terminal (`shrugbit caretaker rule on <tag>`). No connected app, model or tool can.
- **Only for everyday tags you made.** Never a tag in a locked area, never a built-in tag.
- **Only in an encrypted vault.** Without encryption the counts could be edited by any program of your account, so the rule cannot be granted.
- **You choose a bound:** at most 0.5%, 1% (the default) or 2% of its approvals wrong.
- **It is certified on your own answers.** Every answer you give to a helper card is counted, whatever its tag: a card approved as suggested is right; any other answer, and any of the rule's approvals you undo or change, is wrong. The rule approves a kind of card only when the exact upper limit (Clopper-Pearson, 95% confidence across its five confidence levels together) of that kind's wrong rate is within your bound. With none of your answers wrong, that takes about 460 answers at one confidence level for the 1% bound and about 230 for the 2% bound. With too few answers it approves nothing. Cards for a sentence whose area the sorter was unsure of are counted in a separate record that starts empty, so those cards need answers of their own.
- **It ends by itself after 30 days**, and when you turn the helper off.
- **It pauses itself** when you take back or change 2 of a tag's last 20 approvals.
- **A sentence you took back is never approved by the rule again.**
- **It works only with the model server on this Mac** (`127.0.0.1`, `localhost` or `::1`).

A wrong approval reaches the apps you gave that tag before you see it. That is the cost of the rule, and why it is bounded, earned and undoable. Its wrong rate in use was not measured.

### What turning strict filing off changes

Strict filing is one switch on the Review page, and it is wider than the standing rule.

- **Turning it off asks you first.** The page asks for your confirmation, and for Touch ID where you turned that on, and the change is written to the Ledger. If the change cannot be recorded, strict filing stays on.
- **Shrugbit then files everyday lines it is sure about by itself**, and the apps you connected can read them without your tap. That covers every everyday line its sorting is sure about, whether or not the helper made a card for it.
- **A standing rule can then act**, on the cards your answers certify.
- **Locked areas work the same either way**: health, money, identity and beliefs.
- **Automatic filing is no longer as measured.** If automatic filing is on, the Review page shows it as on but not with the measured settings, with one tap back that turns strict filing on again. Every figure in [Results](RESULTS.md) was measured with strict filing on.
- **Turning it back on asks nothing.** Every such line waits for your tap again, and an approval a rule made while it was off stops counting. What an app has already read cannot be taken back.

### Your own agent as caretaker

You may also connect your own AI agent as a caretaker (`shrugbit caretaker on`, then `shrugbit caretaker add`). It is an answers-only connection: it cannot search, fetch or read notes like an app. It gets four tools of its own (`caretaker_list_unsorted`, `caretaker_preferences`, `caretaker_set_decision`, `caretaker_health`).

- It sees only sentences that pass every check an ordinary read makes, except that they are still waiting to be sorted. Never a locked area, an area you did not tick for it, a secret, an Iron Chest value or a private note.
- It can make things stricter directly: keep a sentence private, or make a note private. Each change is kept with what it replaced, so you can undo it.
- Everything else it proposes (another area, tags, sharing after all) waits for you.
- If the agent runs on a cloud AI company's service, everything it reads is sent to that company. Use an agent that runs on hardware you control.

## Why a large model, and why you host it

The gate is the same whichever model you use: the every-area rule, the locked areas, the holds and the matching refusal do not depend on the model. What the model changes is how many of its suggestions are right, and so how soon your answers can certify the helper's cards. With none of your answers wrong, a rule needs about 460 answers at one confidence level for the 1% bound and about 230 for the 2% bound. How long any model takes to get there was not measured.

It must be private because it reads the words of your waiting sentences and your tags. On this Mac, nothing it reads leaves the machine.

## Setups to plan for (arithmetic, not measured)

**Memory rule of thumb.** A model stored at 4-bit precision needs about 0.6 GB of memory per billion parameters for its weights, plus headroom for its working memory and for the rest of your Mac. By that rule a 30-billion-parameter model needs about 18 GB for weights, a 70-billion one about 42 GB, and a 120-billion one about 72 GB.

| Mac unified memory | Model class the rule of thumb allows | Notes |
|---|---|---|
| 64 GB | about 30B and smaller | The next size above the default 14B helper |
| 128 GB | about 70B | A 70B model's weights alone are about 42 GB |
| 192 GB or more | about 100B and larger, including large mixture-of-experts models | A 120B model's weights alone are about 72 GB |

These rows follow from the rule of thumb above. Shrugbit has not run these models on these Macs.

**One machine is the only setup in which a standing rule can act.** The rule works only with the model server on this Mac. A Mac with large unified memory, running the model and Shrugbit together, is the only setup in which a large model can suggest and, with strict filing off and your answers certifying it, approve.

**A model server elsewhere gives suggestions only.** You may point Shrugbit at a server you control on another computer (`SHRUGBIT_OLLAMA_URL` and `SHRUGBIT_REMOTE_MODEL_OK=1`). Then the helper may suggest, but the standing rule does not work, and the server sees only the waiting sentence and your tag names and descriptions: never a private note, and never your tag examples, the note's title or the sentences around it.

## Models to evaluate

Examples of open-weight model families to try, by size. They are named so you have a place to start. No number backs any of them.

- gpt-oss-20b and gpt-oss-120b
- Llama 3.3 70B
- Gemma 3 27B

**Shrugbit has not measured accuracy with any of them.** Model names, tags and availability change; check the model server's own listing for the exact name, and pick a variant that runs on your Mac, not one marked as a cloud model (on this Mac, Shrugbit refuses those). Before you rely on one, run `shrugbit caretaker run --limit 20` and read its cards.

## Good practice

1. **Start with suggestions only.** A fresh install already works this way: strict filing is on, and every card takes your tap.
2. **Answer at least a few hundred helper cards before you grant a rule.** The rule approves nothing until your answers certify it anyway; answering honestly is what makes the certificate mean something.
3. **Choose the 0.5% or 1% bound.** The 2% bound certifies sooner and lets more wrong approvals through.
4. **Weigh strict filing before you turn it off.** A rule cannot act without that step, and the same step lets Shrugbit file other everyday lines it is sure about without your tap.
5. **Watch the Undo list.** Each approval is listed. Two take-backs in a tag's last 20 pause its rule.
6. **Keep the model server bound to this Mac.** Leave Ollama on its default address, `127.0.0.1`. Do not expose it on your network.
7. **Never tunnel a remote server to `localhost`.** Shrugbit decides "this Mac" by the server's address. A remote server reached through a tunnel on `localhost` would be treated as this Mac, and given what only this Mac should see.
8. **Encrypt the vault.** The standing rule requires it, and it protects your notes at rest.
9. **Turn off cloud models in your model server** if it offers them. Shrugbit refuses a model whose name marks it as a cloud model on this Mac, but turning them off at the source is one less thing to trust.

## What this page does not claim

- No accuracy figure for any caretaker setup. None was measured.
- That the caretaker reduces taps today. As shipped it only suggests, and every card takes your tap.
- That a large model suggests better than a small one, or removes the need to tap. Neither was measured.
- That a certified rule is never wrong. The bound limits how often it is wrong, at 95% confidence, on the cards you answered. Its wrong rate in use was not measured.

The rules the caretaker keeps are in the [specification](SPEC.md#the-caretaker). What Shrugbit does not do is in [Limits](LIMITS.md).
