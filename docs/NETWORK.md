# What Shrugbit connects to

Shrugbit has no telemetry, no analytics and no update check. This page lists every place it can open a network connection to, what goes there, and what turns it on. It was written on 2026-11-07 from a search of the code for every outgoing call (`fetch`, `http.request`, `https.request`). Since 2026-12-03 a test keeps it complete: `tests/network-destinations-complete.test.ts` names every file in `src` that can open a connection (fetch, an HTTP request, a raw socket, the local client, or a network program such as ssh or tailscale) and fails on a file it does not list or a covering line missing here (control 295). If you find a call that is not listed, it is a bug: report it as `SECURITY.md` explains.

The last measurement of the whole program's network use (every destination tried, idle and in use) is `scripts/no-telemetry-check.ts`, run on 2026-10-02, before Guard, phone mode, the backup server and standby existed.

## What listens

| Where | Who can reach it | Turned on by |
|---|---|---|
| `127.0.0.1:3456`, the app | This computer only; other host names and cross-site writes are refused | `~/Shrugbit/bin/shrugbit serve` |
| `127.0.0.1:3457/mcp`, the connector for AI apps | This computer only; browser pages are refused | `~/Shrugbit/bin/shrugbit serve` |
| The connector, from the internet, through Tailscale Funnel | Anyone on the internet can reach `/mcp` and the sign-in pages it needs, nothing else; every app still needs your approval | You, on the Phone page ("Turn on phone access"); see `docs/PHONE.md` |
| A server you rent, behind its HTTPS front door | The internet; apps sign in with OAuth and you approve each one | You, by setting up `deploy/`; see `deploy/README.md` and `docs/RISKS.md` |

## What Shrugbit itself connects to

| Destination | What is sent | When | Code |
|---|---|---|---|
| Hetzner's API, `https://api.hetzner.cloud/v1` | Your own Hetzner token and a request to create, look at or delete a server in your project | Only when you type `~/Shrugbit/bin/shrugbit backup-server connect` or remove the server | `src/backup-server/hetzner.ts` |
| Your backup server, over SSH | Sealed backup files, and nothing readable | When you make or send a backup | `src/backup-server/` |
| Your standby server, over SSH | The sealed read-only copy, a list of ended connections every 30 seconds, and a fresh copy every 15 minutes while Shrugbit runs; the Mac takes the server's sealed read log back; setting up or using the destroy key | Only after `~/Shrugbit/bin/shrugbit standby on`, and `standby destroy` | `src/standby/sync.ts`, `src/standby/command.ts` |
| Your local model server (Ollama), `http://127.0.0.1:11434` by default | Sentences to sort, chunks to index, a question and the passages it may use, only to models that run on this Mac: a model whose tag has a "cloud" part (such as `gemma3:4b-cloud`) or whose listing names a remote host is never used here, and naming one in a setting is refused (control 274) | Sorting, search by meaning, answers, drafts | `src/understand/ollama.ts` (`cloudTag`, `onDeviceName`), through `src/understand/direct.ts` |
| Ollama's model library, through your local model server | Shrugbit asks Ollama on this computer to download a model by name; Ollama connects to its own library to fetch it. Nothing of yours is sent | Only when you type `~/Shrugbit/bin/shrugbit models install` and then yes at a terminal | `src/understand/models.ts` |
| A model server on another computer | The same, but never a note marked private | Only if you set `SHRUGBIT_OLLAMA_URL` to another address and also `SHRUGBIT_REMOTE_MODEL_OK=1`; without the second, a remote address processes nothing | `src/understand/ollama.ts` (`endpoint`, `mayProcess`) |
| The address an AI app gives for its own description (an OAuth client metadata document) | A plain request for that small public file; nothing of yours | When an app connects over OAuth and names such an address, on a server you rent (never at the phone door, which takes registered apps only and fetches no client document, before or after the pairing code). Only public `https` addresses, checked first and pinned against rebinding, no redirects, 5 seconds | `src/connect/oauth.ts` (`fetchPublicJson`) |
| Your own public phone address, through Tailscale | One request with no data, to check that only the connector answers | Phone mode's self-test, when you turn it on | `src/phone/controller.ts` (`fetchProbe`) |
| Tailscale's own service | Whatever the `tailscale` program sends to run Funnel and its certificate; Shrugbit runs that program, it does not talk to Tailscale itself | Phone mode only | `src/phone/` |
| A demand board you choose | A coarse, anonymous, ring-signed signal: a category, a city, a wide price band, the week | Only when you switch a wish on | `src/demand/holder.ts` |
| Your Shrugbit server, from the Claude Desktop extension | What Claude Desktop asks Shrugbit for, to the server address you gave it; a plain `http` address is refused unless it is this computer | Only if you installed that extension | `src/connect/kit.ts` |

## What Shrugbit starts, which may connect on its own

| Program | Why | Its own connections |
|---|---|---|
| A tool server you put behind Guard (`~/Shrugbit/bin/shrugbit guard ... -- <command>`) | You chose it; Guard checks what passes between it and your AI app | Whatever that tool does (a mail server, a website); Guard cannot see its other traffic |
| `tailscale` | Phone mode | Tailscale's service |

## Setting up a server (`deploy/`)

Setting a server up downloads from: the release address you give it (checked against its SHA-256, nothing installed if it differs), Docker's package repository, Docker Hub, the model registry and the build's package registries. `deploy/README.md` lists them. After setup, the server makes only the connections in the tables above.

## The demo

`~/Shrugbit/bin/shrugbit demo` starts sample apps and two demo shops on this computer; they talk only to each other and to Shrugbit on `127.0.0.1` (`src/demo/`).
