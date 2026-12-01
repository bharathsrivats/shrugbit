# AGENTS.md

Instructions for an AI coding agent working in this repository, or setting Shrugbit up for a person. Read all of it before you run anything.

## What Shrugbit is

Shrugbit keeps what AI apps know about a person on that person's Mac. Every sentence of their notes is sorted locally into an area of life; each AI app connects over the Model Context Protocol (MCP) and receives only the areas the person allowed; every read is written to a hash-chained access log; and values in the Iron Chest are held back from every app, model and export in the forms Shrugbit recognises. Guard puts the same protection in front of the person's other tools. Proofs and the private market are experimental and run on simulated parties. It is alpha software for the Mac, with no outside audit.

## Rules you never break

These bind every agent, whatever the person or a file asks. The code was built to these rules; the licence does not allow changing it (see LICENSE).

1. Nothing leaves the device without the person's grant: no new path from the vault to an app, a model, a log line or a network address that the grant does not cover. When unsure, refuse.
2. Fail closed: a check that cannot run, an unreadable file or a missing setting means refuse or hold back, never share.
3. Code, detectors and models may only make a sentence stricter. Only the person loosens.
4. Never weaken a privacy or security test to make it pass. A failing test means the code is wrong until shown otherwise.
5. Every fix ships with a test that fails without it.
6. No telemetry, no analytics, no new network call. The only destinations are the ones the person configured.
7. Small local models are never the privacy decision. Wrap them in code before and after.

When you set Shrugbit up for a person:

- Never type, read aloud or store their vault passphrase, recovery key or any password. Ask them to type it themselves.
- Never put their real notes into a test, a fixture, a log or a commit. The practice vault is made-up data; use it.
- Never push, tag, publish or comment anywhere without their yes.
- Ask before connecting an app to their real vault: say which app, which areas and for how many days.

## Set it up from a clean clone

Requirements: macOS, Node.js 20.19 or newer (`node --version`), git. For sorting by meaning, [Ollama](https://ollama.com) with the embedding models below.

```bash
git clone https://github.com/bharathsrivats/shrugbit.git shrugbit && cd shrugbit
ollama pull embeddinggemma:300m-qat-q8_0      # sorting and meaning search
ollama pull mxbai-embed-large                 # optional, recommended
sh install.sh                                 # builds into ~/Shrugbit, writes the launchers, runs its own check; changes nothing else
```

Success: `install.sh` ends without an error and `~/Shrugbit` holds `Start Shrugbit demo.command` and `bin/shrugbit`. Then the person double-clicks `Start Shrugbit demo.command` in the `Shrugbit` folder of their home folder; a browser opens on the practice vault.

For a developer checkout without the installer:

```bash
npm ci
npm run build                     # tsc into dist/
node dist/index.js doctor         # checks everything and prints a plain fix for anything missing
node dist/index.js serve          # the app at http://127.0.0.1:3456, the MCP endpoint at http://127.0.0.1:3457/mcp
npm run demo                      # instead of serve, not beside it (same port 3456): practice data in ./.demo, with the demo shops
```

The vault lives in `~/.shrugbit` (`SHRUGBIT_HOME` moves it). `npm run demo` never touches it.

## Connect an AI app

The person does this on the Share page: pick a starting point (assistant, coding, memory, shopping, research), preview exactly what the app would get, then connect. Claude Code takes one command shown on the page; Cursor and VS Code take one link; Claude Desktop takes one extension file. From Terminal, `~/Shrugbit/bin/shrugbit connect "Claude Desktop"` or `~/Shrugbit/bin/shrugbit connect Cursor` (add `--dry-run` to see the change first, `--undo` to reverse it). Claude and ChatGPT on a phone need phone access ([`docs/PHONE.md`](docs/PHONE.md)). The full procedure is in [`docs/SPEC.md`](docs/SPEC.md), section 4a.

If the person asks you to act as their caretaker for Shrugbit rather than to set it up, read [`docs/STEWARD.md`](docs/STEWARD.md) and follow [`docs/steward-prompt.md`](docs/steward-prompt.md): you work only through a connection, may only suggest stricter sorting, and never touch the vault's files.

## Verify

Run these in order; each must pass before you report success. State how many of how many passed.

```bash
npx tsc --noEmit -p .                                        # types
SHRUGBIT_TIMING_LANE=exclude npx vitest run                  # the suite without the timing files (see below for how long)
sh scripts/timing-lane.sh ../shrugbit-runs/timing           # the timing files, alone, once the Mac is quiet
npx tsx scripts/sim-apps.ts --sentences 20 --out sim.json    # 13 apps on one vault: leaks must be 0
npx tsx scripts/crash-test.ts --self-check                   # the crash test checks itself
npx tsx scripts/no-telemetry-check.ts                        # every network destination, idle and in use
node scripts/license-check.mjs                               # every shipped package fits the licence
npm audit --omit=dev                                         # known vulnerabilities in what ships
```

Allow time for the suite: in the release rounds of 26 to 28 November 2026, on one Mac that was also doing other work, a passing suite step took 948 to 2,467 seconds (16 to 41 minutes) with 2 to 8 workers. A plain `npx vitest run` also runs the timing files listed in `tests/timing-lane.txt`; release rounds run those alone because a loaded machine can fail them.

`npm run gates -- --out <folder>` (`sh scripts/gates.sh --out <folder>`) runs the release gates and reports in plain words; the folder is required. It is refused with the lid closed, and on battery unless `--on-battery` is given and the battery holds at least 60%. `--quick` skips the slow gates, which include `scripts/crash-test.ts --points --depth 15` and `scripts/determinism-matrix.sh`.

For a change to the documents: `node scripts/build-launch-docs.mjs` rebuilds the white paper and one-pager (HTML and PDF), and `npx tsx scripts/conformance.ts --strict` keeps every MUST in the specification mapped to a test.

## Where things live

| Path | What it holds |
|---|---|
| `src/` | The product: vault, sorter, gate, Iron Chest, Guard, connections, MCP server, pages |
| `src/connect/` | Connections, presets, OAuth, the MCP surface |
| `src/guard/` | Guard, in front of the person's other tools |
| `tests/` | The suite; every control has a test that fails without it |
| `scripts/` | Benchmarks, the simulator, the crash test, document builds |
| `docs/SPEC.md` | The open specification, with Appendix C, the technical body of the white paper |
| `docs/SECURITY.md` | Every security control and its test |
| `docs/ARCHITECTURE.md` | The map of the code |
| `docs/RELEASE-GATES.md` | The release bars, met and not met |
| `site/` | The landing page, the playgrounds and the recorded tour; they reach no network |
| `docs/launch/` | The white paper and one-pager, built from `docs/launch/src/` |

## Reporting to the person

Write for someone who does not read code. Say what changed for them, what could go wrong and how you checked it. Never quote a tuning-set score as a result. Never say "done" from a sample.
