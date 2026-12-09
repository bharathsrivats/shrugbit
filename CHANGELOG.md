# Changes

What changed for a person using Shrugbit, newest first.

## 0.2.0

- Iron Chest: more written forms of numbers, amounts and dates are recognised, in more languages. The [specification](docs/SPEC.md#the-iron-chest) lists what is and is not recognised.
- Guard: a call going out is read in every field, and a secret or a first-person line from a locked area holds the call. Its limits are stated in the [specification](docs/SPEC.md#guard).
- App registration: nothing is stored until you approve the app.
- The sorting figures in [Results](docs/RESULTS.md) were measured on 0.1.0.

## 0.1.0

The first public release. Alpha, for the Mac. No outside security audit.

- The vault, the Iron Chest and Guard.
- Strict filing is on by default: in a fresh install nothing is filed under an everyday tag without your tap.
- Automatic filing: one switch on the Tags page, off by default, that turns on the measured configuration and needs four local models (`shrugbit models install automatic-filing`).
- On the first day one sweep writes practice sentences for every tag, and a tag whose area Shrugbit proposed files nothing by itself until you confirm or change the area with one tap.
- Taps on Review cards teach everyday tags. Lines with none of your tags are listed under Nothing to file. A line for which the sorter's record holds a locked area is never filed under an everyday tag without your tap.
- The automatic release of held lines is off, experimental, and has no switch on any screen.
- The caretaker, experimental: a model on your Mac suggests a tag for a waiting sentence. With strict filing on, which is the default, the suggestion fills the card and every card takes your tap. For one of your everyday tags you may grant a standing rule that approves its cards for you; it acts only if you turn strict filing off yourself, only in an encrypted vault, only with the model server on your Mac, and only once your own answers certify it. Its wrong rate is unmeasured. You may also connect your own agent as a caretaker that can only make things more private by itself. See [The caretaker](docs/CARETAKER.md).
- Phone access, backup and standby, marked experimental.
- Proofs, the private market, rewards and paid questions, as previews on simulated parties. No money moves.

What was measured is in [Results](docs/RESULTS.md). What it does not do is in [Limits](docs/LIMITS.md).
