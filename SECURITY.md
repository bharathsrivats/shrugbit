# Security policy

Shrugbit holds the most private things a person writes. Reports of a way to get anything out of it that its owner did not share are the most valuable contribution there is.

## Reporting a vulnerability

- **Privately:** use "Report a vulnerability" on this repository's Security tab (GitHub private vulnerability reporting). Please do not open a public issue, post, or demo before a fix ships.
- **What helps:** the version (`shrugbit --version` or the release name), what you did, what came out that should not have, and the smallest way to repeat it. A test file that fails is ideal.
- **What happens next:** no response time and no fix is promised: Shrugbit is provided as is, with no support offered. A reporter is credited in any published note about the finding unless they ask not to be.

## In scope

Anything that lets text from the vault (or anything derived from it: a title, a count, a yes or no, timing) reach an app, a model, a log or a network address without the owner's grant; ways around the Iron Chest; reading a locked or encrypted vault; signing in as the owner; one app reading another app's data; a backup or restore that leaks or accepts a tampered file; the installer or a release archive that runs something unexpected.

## Out of scope

Attacks that need the owner's unlocked computer and their login (that person can already read their own notes); denial of service against a server the reporter controls; findings in third-party AI apps themselves.

## How Shrugbit is built to hold

The design, every control, how each one is tested, and the findings so far are in [docs/SECURITY.md](docs/SECURITY.md). Measured results are in [docs/BENCHMARKS-2026-09-28.md](docs/BENCHMARKS-2026-09-28.md).

## Supported versions

No version is supported: no maintenance or security fix is promised for any release.
