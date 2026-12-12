# Contributing

Shrugbit is released as is. Bug reports are welcome. Code contributions are not accepted: see [NOTICE](NOTICE) and [LICENSE](LICENSE).

## Reporting a bug

Open an issue on [this repository's Issues tab](https://github.com/bharathsrivats/shrugbit/issues). Say what you did, what you expected and what happened, and include the output of `~/Shrugbit/bin/shrugbit doctor`. Never paste your real notes or any value from your Iron Chest; reproduce the problem in the practice vault, which holds only a simulated person. No answer is promised.

Report a security problem privately, not in an issue: see [Security policy](SECURITY.md).

## Running the tests

Requires Node.js 20.19 or newer.

```
npm ci
npx tsc --noEmit
npx vitest run
```

## The rules the code is built by

The full set is in the [specification](docs/SPEC.md). The ones that decide every change:

- Nothing leaves without the person's grant. When unsure, refuse.
- Fail closed: a check that cannot run, an unreadable file or a missing setting means refuse or hold back, never share.
- Code, detectors and models may only make a sentence stricter. Only the person loosens.
- A failing privacy or security test means the code is wrong until shown otherwise.
- No telemetry, no analytics, no new network destination the person did not configure.
