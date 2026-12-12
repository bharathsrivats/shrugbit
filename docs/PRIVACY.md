# Privacy

Shrugbit has no account, no cloud service run by this project, no telemetry, no analytics and no update check. Your notes stay on your Mac. A sentence leaves only to an app you connected, and only if you allowed it for that app.

This page lists what stays on your Mac, what can leave and only how, what is logged, and every place Shrugbit can open a network connection. If you find a connection that is not listed, it is a bug: report it as the [security policy](../SECURITY.md) explains.

Alpha software for the Mac. There has been no outside security audit.

## What stays on your Mac

- Your notes, the sorting decisions, your tags and answers, the Iron Chest, the profile files, the connections list and every log live in the data folder, `~/.shrugbit` by default. Nothing in it is sent anywhere by Shrugbit on its own.
- Encryption at rest is a switch you turn on. Until then these are plain files readable by your Mac account. With it on, they are sealed (see [Security](SECURITY.md)).
- Sorting, search by meaning, drafts and caretaker questions use models on this computer, unless you set up a model server on another computer (see below). On the model server on this computer, a model whose name has a cloud part, or whose listing names a remote host, is never used.
- The Iron Chest never leaves, in the forms it recognises: not to an app, a model, an export, a log or a board.

## What can leave, and only how

- **To an AI app you connected.** Sentences you allowed for that app, nothing else. Reads happen over the connector, which listens on this computer only. What an app has received stays with that app; Shrugbit cannot call it back.
- **Through Guard.** What an AI app sends to a tool server you put behind Guard, after Guard's checks. That server's own traffic is its own.
- **To a model server on another computer.** Only if you set its address and also an explicit permission. Without the permission it processes nothing. It never receives a note marked private. The caretaker's suggestions may then use it, and it sees only the waiting sentence and your tag names and descriptions; the caretaker's standing rule works only with the model server on this computer, and acts only with strict filing off.
- **To your own agent, if you connect one as a caretaker.** It reads the waiting sentences it is allowed to sort, their area and tag guesses, and the preferences you write for it. If that agent runs on a cloud AI company's service, what it reads is sent to that company. See [The caretaker](CARETAKER.md).
- **To a backup or standby server you rent.** Sealed files only. See below.
- **To a board you choose (the private market, a preview).** Only when you switch a wish on: a coarse category, a city, a price band and the week, signed as one of many registered people (today's issuer is simulated). Not your words.
- **Through phone access.** Only while you have it on, and only the connector and the sign-in pages it needs.

Nothing else leaves without your grant.

## What is logged

All logs are on this computer, and sealed when the vault is encrypted.

- **Egress log.** Every delivery to an app: connection, app name, tool, the keys of delivered sentences, counts of tokens delivered and withheld by reason, and a hash of the payload. Never the text. Hash-chained.
- **Access log.** Each read and download by a connected app, and many of its refusals. Note ids are built from titles, so the log keeps title-like ids of notes an app read. Hash-chained.
- **Sorting decisions.** Hash-chained.
- **Incidents.** When the Iron Chest check withholds a response, the item id and where, never the value.
- **Guard.** Every call as counts of what was withheld, never the text.
- **Caretaker runs.** Counts, not words.

A backup contains the logs. A sealed backup kept on a server you rent carries them, sealed under the backup passphrase.

## What listens

- `127.0.0.1`, port 3456: the app. This computer only. Other host names and cross-site writes are refused.
- `127.0.0.1`, port 3457, path `/mcp`: the connector for AI apps. This computer only. Browser pages are refused.
- The connector from the internet through Tailscale Funnel: only when you turn on phone access. It answers a short list of addresses. Every app still needs your approval.
- A server you rent, behind its HTTPS front door: only if you set up `deploy/`.

## What Shrugbit connects to

- **Your local model server** (Ollama), `http://127.0.0.1:11434` by default. Sentences to sort, chunks to index, a question and the passages it may use. Only to models that run on this computer (`src/understand/ollama.ts`, `src/understand/direct.ts`).
- **Ollama's model library, through your local model server.** Only when you run `shrugbit models install` and type yes. Ollama fetches the model by name. Nothing of yours is sent (`src/understand/models.ts`).
- **Hetzner's API.** Only when you run `shrugbit backup-server connect` or remove the server. Your own token and a request to create, look at or delete a server in your project (`src/backup-server/hetzner.ts`).
- **Your backup server, over SSH.** Sealed backup files, nothing readable (`src/backup-server/`).
- **Your standby server, over SSH.** Only after `shrugbit standby on`. The sealed read-only copy, a list of ended connections, and the server's sealed read log taken back (`src/standby/sync.ts`, `src/standby/command.ts`).
- **An app's public description.** On a server you rent, when an app signs in over OAuth and names an address for its own description. A plain request for that public file, public HTTPS addresses only, no redirects, with a time limit. Never at the phone door (`src/connect/oauth.ts` (`fetchPublicJson`)).
- **Your own public phone address.** One request with no data, to check that only the connector answers (`src/phone/controller.ts` (`fetchProbe`)).
- **Tailscale.** Shrugbit runs the `tailscale` program for phone mode. It does not talk to Tailscale itself (`src/phone/`).
- **A board you choose (the private market, a preview).** The coarse signal above (`src/demand/holder.ts`).
- **Your Shrugbit server, from the desktop-app extension.** Only if you installed that extension (an extension file for a desktop AI app). A plain `http` address is refused unless it is this computer (`src/connect/kit.ts`).

## What Shrugbit starts, which may connect on its own

- A tool server you put behind Guard. Whatever that tool does is its own.
- `tailscale`, for phone mode.

## Setting up a server

Setting up a server under `deploy/` downloads from the release address you give it (checked against a hash, nothing installed if it differs), Docker's package repository, Docker Hub, the model registry and the build's package registries. After setup the server makes only the connections above.

## The practice vault

`shrugbit demo` starts the practice vault with sample apps and demo shops on this computer. They talk only to each other and to Shrugbit on `127.0.0.1` (`src/demo/`).
