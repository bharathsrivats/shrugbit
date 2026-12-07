# Security policy

Shrugbit holds the most private things a person writes. A report of a way to get anything out of it that its owner did not share is the most useful thing you can send.

## Reporting a vulnerability

- Report privately, using "Report a vulnerability" on this repository's Security tab (private vulnerability reporting). Please do not open a public issue, post or demo before a fix ships.
- Helpful: the version (`shrugbit --version`), what you did, what came out that should not have, and the smallest way to repeat it. A failing test is ideal.
- No response time and no fix is promised. Shrugbit is provided as is, with no support offered. A reporter is credited in any published note about the finding unless they ask not to be.

## In scope

Anything that lets text from the vault, or anything derived from it (a title, a count, a yes or no, timing), reach an app, a model, a log or a network address without the owner's grant. Ways around the Iron Chest. Reading a locked or encrypted vault. Signing in as the owner. One app reading another app's data. A backup or restore that leaks or accepts a tampered file. The installer.

## Out of scope

Attacks that need the owner's unlocked computer and their login, denial of service against a server the reporter controls, and findings in third-party AI apps themselves.

## How Shrugbit is built to hold

The security model, the controls and what Shrugbit does not protect are in [docs/SECURITY.md](docs/SECURITY.md). Shrugbit is alpha software for the Mac. There has been no outside security audit.

## Supported versions

No version is supported: no maintenance or security fix is promised for any release.
