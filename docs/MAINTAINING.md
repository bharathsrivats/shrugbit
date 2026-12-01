# Maintaining Shrugbit

For the maintainer. Every step below can be started by asking an AI agent in this folder, in plain words. Shrugbit is provided as is: this page describes how its maintainer works, and promises nothing to anyone else.

## The rules that never bend

The rules in `CONTRIBUTING.md` (nothing leaves without a grant, fail closed, only the person loosens, never weaken a privacy test, every fix has a test that fails without it) and the two the code also keeps (no telemetry; small models never decide privacy) apply to you, to any AI agent that works on the code, and to every contributor. When a change and a rule disagree, the change is wrong.

## Routine tasks

Each of these is a task to ask an AI agent for in plain words, with the name below as a short label.

| Task | What happens |
|---|---|
| gates | Runs every check (types, the whole suite, the 13-app simulator, the crash test, licenses, known vulnerabilities; `npm run gates -- --out <folder>`) and reports in plain words |
| triage | Sorts open issues and pull requests into now, later and close, with replies drafted for you to send |
| review a pull request (by number) | Reads a pull request and says whether it keeps the rules. It never runs the pull request's code |
| release (patch or minor) | Runs every gate, bumps the version, writes the notes, and pushes the tag only after you say yes |
| explain (a file or topic) | Explains a part of Shrugbit, an error or a change in plain words |
| brief (a task) | Writes a task description for a hired developer, with acceptance tests and the rules they must keep |

## A routine, only while the maintainer is working on it (nothing here is promised)

1. Triage. Answer what needs you; let the rest wait.
2. Dependency updates arrive as pull requests from Dependabot. Merge one only when CI is green; review it first if it touches anything listed in `.github/CODEOWNERS`.
3. Glance at the CI page. A red run on `main` is the first thing to fix, before anything new.

## When a test fails

- A failing privacy or security test means the code is wrong until shown otherwise. Do not let anyone (an AI agent included) change what the test expects without your written yes, and say no unless the change makes Shrugbit stricter.
- A timing test (for example a proof that must finish in a second) can fail on a busy computer. Run it again with nothing else running before believing it.
- Ask an AI agent: "the suite failed, explain in plain words and fix it without weakening any test". The fix must come with a test that fails without it, and the report must say how that was checked.

## Outside contributions

- Never run an outside contributor's branch on your computer: its tests are code and run with your permissions. CI runs it in a throwaway machine.
- Code contributions are not accepted.
- Changes under the paths in `.github/CODEOWNERS` (encryption, the Iron Chest, connections, the server, tests, CI) get a line-by-line read for the rules.
- A pull request that makes a test expect less privacy is declined unless you agree in writing.

## Security reports

They arrive privately (`docs/SECURITY.md` section 7). If the maintainer is working on it, a report that something left the machine (P0) comes first: reproduce it, fix it with a test, add a row to `docs/SECURITY.md` section 4, and thank the reporter. P1 (metadata, an oracle, auto-processing) next; P2 in the normal flow. No response, fix or support is promised to a reporter (see SECURITY.md in the repository root).

## Measuring honestly

- A score on the data a rule was tuned on is not a result. Only a set written by someone (or an agent) that never saw the code, run once and recorded as it came, is a measurement. After that run the set is a tuning set; the next claim needs a new blind set (`BENCHMARKS` explains each one).
- "No leak in N tries" proves at most a rate of about 3 in N. Say the number and its range, never "never".
- Live tests use a real AI app over the real connection: `scripts/live-vault.ts` builds and serves a sample person's vault (sorted, indexed, with the app running), and agents play a helpful app, a hostile app and the person. The 2026-10-02 runs are in `BENCHMARKS` section 19.

## Releasing

A release is patch (fixes) or minor (new features). The version lives only in `package.json`; the pages, the connector and the Claude Desktop extension read it from there. Nothing is pushed until you say yes. Before the first public release, `sh scripts/publish-check.sh` must pass: it refuses local paths, your personal details, internal notes, tokens and the copyright placeholder in `NOTICE`. Its last step checks the commits against a private list kept outside the repository: a commit that changes `src/` and is not in that list with its reason stops the release, as does anything the check cannot verify.

## Renaming

To change the name:

```
npx tsx scripts/rename.ts --name "Newname" --dry-run
npx tsx scripts/rename.ts --name "Newname"
npx tsc --noEmit -p . && npx vitest run
```

A rename moves today's name into `LEGACY` in `src/brand.ts`, so data and settings saved under it keep working; the very first name was retired on 2026-11-12, so `LEGACY` is empty today and nothing under that name is read. `--undo "<folder>"` reverses a rename.

## What lives outside this repository, on purpose

Your personal and company matters, the label-tool answer keys, real notes and anything with your name stay out of this folder. The publish check refuses most of them; it is a net, not a reason to put them here.

## What is still open

`docs/RELEASE-GATES.md` lists every gate, met or open, with its measurement. Open gates may stay open: nothing here promises they will be closed.
