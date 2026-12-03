# Contributing to Shrugbit

Shrugbit is released as is, and code contributions are not accepted: the licence (see LICENSE) does not allow changes. Reports of faults are welcome through Issues, and security reports as SECURITY.md says; no answer is promised. The rest of this page records the rules the code was built by. Shrugbit keeps what AI apps know about a person on that person's own computer: every sentence sorted there, every read by an app gated and logged, secrets never sent anywhere.

## The rules that are not negotiable

1. **Nothing leaves without a grant.** No new path may send a note, a sentence, a title or a count about the vault to an app, a model or a network address unless the person granted it. If unsure, the answer is no.
2. **Fail closed.** A check that cannot run, a file that cannot be read, a setting that is missing: refuse or hold back. Never fall through to sharing.
3. **Only the person loosens.** Code, detectors and models may make a sentence stricter. Only the person makes it less strict.
4. **Never weaken a test to make it pass.** If a privacy or security test fails, the code is wrong until shown otherwise. Changing what a test expects needs the maintainer's written agreement.
5. **Every fix comes with a test that fails without the fix.** It was checked by putting the old code back, running the test and seeing it fail.
6. **Plain words in anything a person reads.** The app is for people who do not code: "Nothing has left this device today", not "0 egress events".

## Run it

```
npm ci
npx tsc --noEmit -p .        # types
npx vitest run               # the whole suite: allow 16 to 41 minutes or more (see below)
npx tsx scripts/sim-apps.ts --sentences 20 --out sim.json   # 13 apps against one vault; leaks must be 0
npx tsx scripts/crash-test.ts --self-check                  # the crash test's own check
npx tsx scripts/crash-test.ts --points --depth 15           # crashes at exact points inside writes
```

How long the suite takes: in the release rounds of 26 to 28 November 2026, on one Mac that was also doing other work, a passing suite step took 948 to 2,467 seconds with 2 to 8 workers. A plain run includes the timing files in `tests/timing-lane.txt`, which release rounds run alone (`SHRUGBIT_TIMING_LANE=exclude npx vitest run`, then `sh scripts/timing-lane.sh <folder>`) because a loaded machine can fail them.

Optional, slower: `sh scripts/determinism-matrix.sh` runs the suite in six time zones (CI runs one of them, UTC+14, on every push), a German locale, three shuffled orders and one worker. A test that passes only in one of them is a bug.

## What the automated checks cover

CI runs on Linux and macOS with Node 20 and 22: types, the suite without the timing files in `tests/timing-lane.txt` (they need a quiet machine; run them alone with `sh scripts/timing-lane.sh`), the connection simulator (0 leaks, identical reruns and twin vaults), the crash test (at a shallower depth, 3), a dependency audit and the license check.

## Reporting a security problem

Not in a public issue. Use "Report a vulnerability" on the repository's Security tab; see [SECURITY.md](SECURITY.md).
