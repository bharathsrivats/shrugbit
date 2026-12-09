# A server you rent: the convenience tier

**The recommended way to run Shrugbit is on your own Mac.** There the key stays on your Mac, in the login Keychain or, with Touch ID set up, in the Mac's security chip. A rented server keeps working with your computer off, and that costs you real protection: whoever controls the machine, the hosting company included, can read your vault while it is open, and a fingerprint guards only the door. The app's Risks page (`/risks`) lists every risk; setup makes you tick that you read them. Shrugbit comes with no warranty and its creator accepts no liability. You operate this server, and it is your responsibility.

You rent one small Linux server and pay the hosting company directly. It runs three things: Shrugbit (your vault), Caddy (the HTTPS front door, with a free certificate) and Ollama (the small local models that sort your notes). Only Caddy faces the internet. Claude, ChatGPT, Cursor and your phone connect to `https://<your server>/mcp`, and you approve each one on a page served by your own vault.

The Shrugbit project runs no service for this and holds none of your data: there is no account with us, and nothing of yours passes through us.

## A backup copy on a server you rent (command line, no page)

If all you want from a server is a copy of your sealed backups that survives your Mac, you do not need the full server above. This route rents the smallest Hetzner server in **your own Hetzner project, with your own token**, and puts nothing on it but a folder of sealed files. Shrugbit has no account with you and sees no money: the only places it talks to are Hetzner's API and your server. It runs only when you type a command; nothing happens in the background, unless you turn on standby (below): then your Mac sends a fresh copy every 15 minutes while it runs.

What the server is: SSH with keys only (the key is made on your Mac and stays there), rate-limited, one user with no password, no other port open, and no Shrugbit on it unless you turn on standby. It cannot show your vault to anyone, and it cannot run it: **phone mode needs your Mac on, and so do questions to the on-device model.** What it holds is the sealed backup file. The passphrase that opens it never leaves your Mac, so Hetzner holds ciphertext only. What it does not do: it does not keep you safe from losing the Hetzner account or the token (anyone with the token can delete the server), so keep your own backup files too.

**Standby (optional): your apps can still read while your Mac is off.** After the backup server exists, `shrugbit standby on` also keeps a sealed, read-only copy of what each app you add may read, and a small read-only service on the server serves it. The copy opens only when you type a separate standby passphrase on the server's page, for 1 to 12 hours, and then the server forgets the key; it holds no Iron Chest value, no line you keep private and no password-like line. Questions to the on-device model are refused there, because the model runs on your Mac. While the copy is open, whoever controls the server could read it from memory. Written and tested against stand-ins; the real server and the deploy files have not been run. The rules are in the [specification](../docs/SPEC.md#backup-and-standby-experimental).

1. In the Hetzner Cloud Console, open your project, then Security, API tokens, and make a token with **Read & Write**. Keep the page open; you will paste it once.
2. Make a backup on your Mac, as always: `shrugbit backup`.
3. Rent the server:

   ```
   $ shrugbit backup-server connect
   Hetzner Cloud API token (Read & Write; paste it, nothing is shown):
   Hetzner's price list (from its API; per month, with tax, in EUR):
     server cx22: 2 cores, 4 GB memory, 40 GB disk, in nbg1   3.79
     public IPv4 address                                      0.50
     total                                                    4.29
   It would be called shrugbit-vault-ab12. Only SSH (keys only, rate-limited) is open; nothing of Shrugbit runs there.
   Type the server name (shrugbit-vault-ab12) to create it, or press Enter to stop:
   ```

   Nothing is created until you type the name. The token is never taken as an argument or from an environment variable, and is cleared from memory when the command ends. The prices are what Hetzner's API reported at that moment (the numbers above are an example, not Hetzner's current prices).
4. Send a backup: `shrugbit backup-server push shrugbit-backup-2026-11-20T09-00-00Z.sbv`. Shrugbit refuses any file that is not a sealed backup, sends it, and checks the server's SHA-256 of the copy against its own before it says "Sent". A copy that does not match is removed from the server and nothing is recorded.
5. See what it holds: `shrugbit backup-server list`.
6. Bring one back: `shrugbit backup-server restore <name> --to <new folder>`. The copy is checked by its hash first; the passphrase is asked on your Mac and used only there. Add `--out <file>` to keep the sealed file too.
7. Stop paying: `shrugbit backup-server forget` (token again, then the server name typed back). It deletes the server and its key at Hetzner and the key on your Mac. Your own backup files are never touched.

If the server ever shows a different host key from the one made on your Mac, every command refuses before sending anything and tells you so; it deletes nothing.

Untested against the real Hetzner API and a real server (2026-11-20): the commands were tested against a fake of both.

## One paste (about 15 minutes, almost all of it waiting)

1. **Rent a server**: Ubuntu 24.04, 2 vCPU, 2 to 4 GB of memory (provider steps below). Where the provider asks for "user data", "cloud config" or "initialization script", paste the whole file `shrugbit-<version>-server-cloud-init.yaml` from the Shrugbit release page. It already holds the release's address and checksum: there is nothing to fill in.
2. **Wait 10 to 15 minutes**, then open the server's console on the provider's web page (a black screen with text). It shows your vault's address and a one-time setup code:

   ```
   Shrugbit setup code: K7QM-3XRP-W9TD-HV4C (works once)
   Ready: open https://49-12-34-56.sslip.io/setup and type the code.
   ```

   If the console shows a login prompt instead, press Enter: the code is printed above the prompt.
3. **Open that address** in your browser, type the code, and choose your passphrase (four or more unrelated words). The next screen shows your **recovery key once**: write it down and keep it somewhere that is not this server.
4. **Connect your apps.** The next page shows the address for apps, with copy buttons and one line each for Claude, ChatGPT and Cursor. Each app sends you back to your vault to sign in and choose what it may read.

No domain name, no terminal, no SSH. The setup page is gone for good once the passphrase is set, and within a minute the server removes the used code from its files and its console's login text, clears the console and shows "Shrugbit setup is complete" (no code).

### Where to click, per provider

Untested: written from each provider's pages as read on 2026-10-21. Menu names change; what matters is the user-data box and the console.

| Provider | Plan (2 vCPU) | Price per month (list, before tax, 2026-10-21) | Where to paste | Where the code shows |
|---|---|---|---|---|
| Hetzner Cloud | CX23 (x86, 4 GB) or CAX11 (Arm, 4 GB) | €5.99 or €6.49 (the page said "currently unavailable" that day) | Create server, the "Cloud config" box | The server's "Console" button |
| OVHcloud | VPS-1 (2 vCores, 4 GB) | from $4.54 | UNVERIFIED that the VPS order takes user data; OVH Public Cloud instances take a "post-installation script" | The KVM console in the Control Panel |
| DigitalOcean | Basic, 2 vCPU with 2 GB or 4 GB | $18 or $24 | Advanced options, "Add initialization scripts" | Access, "Recovery Console" (the screen); the "Droplet Console" prints it when it opens |

Any provider whose servers take cloud-init user data and have their public address on the server itself works the same way. A server behind the provider's address translation (no public address of its own) stops with a message on the console: set a domain instead (below).

### What it costs

| Server | Roughly | What runs |
|---|---|---|
| 2 cores, 2 GB | $4 to $7 a month | Everything that protects you: the rules, the Iron Chest, the sorter, search, the gate. No language model. |
| 2 cores, 4 GB | $4.50 to $7 at OVH or Hetzner; $24 at DigitalOcean | The above, plus a small language model (qwen3:1.7b) for answers-only apps and drafting your profile. |
| 4 cores, 8 GB | about $8.50 to $11 | A larger model (granite4:tiny-h). |

The setup picks the model from the server's memory by itself. No domain to buy; Shrugbit is free for personal and other noncommercial use (see LICENSE); traffic is included in these plans. Speeds and sizes: [the hosting notes](../docs/history/HOSTING-2026-09-29.md#local-models-on-a-cheap-cloud-server-no-gpu). The setup adds no swap file on purpose: swap would write the open vault's memory, key included, to disk.

## Who can see what

- **The hosting company** can, with deliberate effort, read the server's memory while it runs. That memory holds the vault's key while the vault is open, and whatever is being sorted or answered. On disk your notes, Iron Chest and connections are encrypted with a key made from your passphrase, and app tokens are stored only as hashes. The Iron Chest page says this when the vault runs on a server. The design that keeps the Iron Chest out of a hosted vault altogether (checked and held on your own device, never uploaded readable) is in [the hosting notes](../docs/history/HOSTING-2026-09-29.md#the-iron-chest-when-the-vault-is-hosted); it is not built yet. Until it is, keep what must be safe even from the hosting company in a vault on your own computer. The setup code is on the hosting company's console too; it works once, and only until you set the passphrase. Then the server removes it and clears its console, but a provider that records the console's text may keep its own copy.
- **sslip.io**, when you use no domain of your own: a public name service that answers "49-12-34-56.sslip.io is 49.12.34.56" to anyone who asks. It sees that someone looked up your server's name (your browser's and the AI companies' name lookups); it never sees what you send, which is encrypted from your browser or app to your own server. The trade-off: whoever runs sslip.io could point your server's name elsewhere and get a certificate for it, which a domain of your own rules out (then you trust your domain's provider instead). Every certificate is public in Certificate Transparency logs, so one made for your name by someone else would be visible. sslip.io is not on the Public Suffix List (checked 2026-10-21), so all its users share one Let's Encrypt allowance, which its operator says Let's Encrypt raised to 250,000; if a certificate is refused, nip.io is the same service under another name, or use your own domain.
- **The AI apps you connect** get what you let them read, under their own rules. Turn off training in your AI apps.
- **The Shrugbit project**: nothing.

## What the server contacts

Checked by reading the setup files in `tests/deploy-egress.test.ts`; any other host makes that test fail.

| Host | When | Why |
|---|---|---|
| The release address (GitHub, and its download host) | Once, at setup (not when you install from a copy you carried, below) | The Shrugbit archive, refused unless its SHA-256 matches |
| download.docker.com | At setup | Docker's packages and its signing key (no installer script piped to a shell) |
| Your provider's Ubuntu mirror | At setup, then for Ubuntu's security updates | Packages Docker needs |
| Docker Hub | At setup | The images node:22.23.4-bookworm-slim, caddy:2.11.7 and ollama/ollama:0.40.8, pinned by digest (2026-10-22); a newer version is a reviewed change to these three lines |
| deb.debian.org, registry.npmjs.org, nodejs.org | While building Shrugbit's image | Compilers; Shrugbit's packages, pinned with checksums by package-lock.json; Node's header files, used to build the SQLite module from its source (no prebuilt module is downloaded; this build does not check the header files against a checksum of its own) |
| registry.ollama.ai | At setup | The sorting model and, on 4 GB or more, the answer model |
| Let's Encrypt | At setup, then about every two months | The HTTPS certificate (Caddy) |

The server finds its own name from its own network settings; it asks no outside service for its address. Once running, Shrugbit itself contacts only the hosts listed in the Privacy page (`docs/PRIVACY.md`, "What Shrugbit connects to"); the setup's own hosts are checked by `tests/deploy-egress.test.ts`.

## Installing from a copy you carried

Use this when the release is not public yet, or you would rather not have the server download it: you copy the archive onto the server yourself and the setup uses that file. Everything else is the same (Docker, the images and the models still come from the hosts listed above; only the release download is skipped). The SHA-256 is still required and is still checked before anything is unpacked.

The setup takes the file only if all of this holds, and says in plain words which part failed: the setting is its full path (not `file://`, not `http://`, nothing relative); the file sits directly in `/root` or `/opt/shrugbit-release` (never `/tmp`), and that folder belongs to root and cannot be written by group or others; the file is a plain file (not a link, a folder or a device), belongs to root, and cannot be written by group or others; the path uses only letters, digits and `. _ + - /`. It copies the file into a new folder it makes under `/root` (a random name, readable by root only) and takes the checksum of that copy, then unpacks from that same copy, so a change to your file after the copy does not reach the install. The copy folder is removed when the setup ends or stops; your original stays where it is. A checksum must be exactly 64 hexadecimal characters on one line, and a path longer than 200 characters is refused.

1. **On your Mac**, print the checksum of the archive and copy it to the server (replace `SERVER` with the server's address and the file name with yours):

   ```bash
   shasum -a 256 build/release/shrugbit-0.1.0.tar.gz
   scp build/release/shrugbit-0.1.0.tar.gz root@SERVER:/root/shrugbit-release.tar.gz
   ```

2. **On the server** (`ssh root@SERVER`), make the file root's alone and check that its checksum is the one your Mac printed:

   ```bash
   chown root:root /root/shrugbit-release.tar.gz
   chmod 600 /root/shrugbit-release.tar.gz
   sha256sum /root/shrugbit-release.tar.gz
   ```

3. **Write the setting file** (paste the 64 characters from step 1 in place of `PASTE_THE_CHECKSUM_HERE`; add your domain after `SHRUGBIT_DOMAIN=` if you have one):

   ```bash
   mkdir -p /etc/shrugbit
   cat > /etc/shrugbit/release.env <<'EOF'
   SHRUGBIT_RELEASE='/root/shrugbit-release.tar.gz'
   SHRUGBIT_RELEASE_SHA256=PASTE_THE_CHECKSUM_HERE
   SHRUGBIT_DOMAIN=
   EOF
   chown root:root /etc/shrugbit/release.env
   chmod 600 /etc/shrugbit/release.env
   ```

4. **Take the setup script out of that same archive and run it** (it takes 10 to 15 minutes and prints nothing here; the log is `/var/log/shrugbit-setup.log`):

   ```bash
   tar -xzf /root/shrugbit-release.tar.gz -C /root --strip-components=2 shrugbit-0.1.0/deploy/setup-server.sh
   umask 077
   sh /root/setup-server.sh >> /var/log/shrugbit-setup.log 2>&1
   ```

5. **Read the address and the one-time setup code** and finish in your browser as in the one-paste route:

   ```bash
   cat /root/Shrugbit-SETUP.txt
   ```

If the setup stops, the last lines of `/var/log/shrugbit-setup.log` start with `STOPPED:` and say what to fix; nothing was installed. When it succeeds you may delete `/root/shrugbit-release.tar.gz`; the setup never removes your copy.

## A domain of your own (optional)

Put the name, say `vault.yourname.com`, after `SHRUGBIT_DOMAIN=` near the top of the pasted file, and as soon as the provider shows the server's address, point a DNS **A record** for that name at it (Caddy keeps retrying the certificate until the name points at the server). Everything else is the same.

## If something goes wrong

- **The console says "Shrugbit setup stopped"** with the reason. "Checksum does not match": the file or the download was changed; copy the file again from the release page. "No public address": set a domain (above).
- **The browser warns about the certificate, or cannot connect**, right after "Ready": Caddy is still getting the certificate. Wait a minute and reload.
- **The page says "Setup is closed"**: the server was not given a setup code (the manual route below), or the page was opened without HTTPS.
- **"Too many wrong setup codes"**: wait 15 minutes. The code is case-insensitive and the dashes are optional.
- **Lost the code**: it is on the console's login screen (press Enter) and in `/root/Shrugbit-SETUP.txt`, until setup is done. The server waits for that for 30 days; a restart before then ends the wait, and the code then stays in those two places (delete them by hand once setup is done).
- **After a restart** the vault is locked until you sign in at your address: apps get "Shrugbit is locked" until then. The key is never stored on the server.

## What was tested, and what was not (2026-10-21)

Tested on a Mac, with no server and no Docker:

- The setup page (`tests/server-setup.test.ts`, 11 tests): no code, no page; plain HTTP refused; nothing else served before setup (no vault page, no sign-in, no app registration, no MCP even with a valid token); 10 wrong codes pause one address and 100 pause everyone; a weak passphrase uses nothing up; two attempts at once set exactly one passphrase; the code works once; the page stays gone after a restart, with a setup marker, for a vault given its passphrase over SSH, and even if encryption is later turned off; the connect page, opened in a browser with every copy button clicked.
- Each of 27 guards was removed on purpose and a test failed every time; each file was restored and its SHA-256 compared.
- The cloud-init file and its script (`tests/cloud-init.test.ts`, 38 tests): rendered with a release address and checksum, refusing bad ones; the script extracted from the rendered file and run in a temporary folder under sh and dash, with only `ip`, `curl`, `apt-get`, `docker` and `dpkg` faked: the checksum refusal, the placeholder refusal before any download, server names from IPv4 and IPv6 and refusals of private addresses, the setup code in root-only files and on the console and never in the log, the model per memory size, and the order of the steps; installing from a copy you carried (a root-owned plain file in `/root` or `/opt/shrugbit-release` with the right checksum installs; a wrong checksum, a link, a folder, a pipe, a file in `/tmp` or a sub-folder, a path with `..`, a file group or others can write, a file or folder root does not own, `file://`, `http://` and relative paths are each refused with the fix; a file changed after it was copied still installs the checked bytes; the copy lives in a fresh root-only folder that is removed afterwards; a checksum with a second line is refused before anything runs); then the code shown on the console opened the setup page of a Shrugbit given only the hash the script wrote.
- After setup (`tests/setup-done-cleanup.test.ts`, 4 tests): the script, extracted the same way, ends at "Ready" and waits in the background; once Shrugbit's setup marker appears, the code file, `/root/Shrugbit-SETUP.txt` and the login text are gone and every console says setup is complete with no code, under sh and dash; with no marker (or an empty answer) the code stays and the wait ends at its limit; a script that stopped never waits.
- The host list above (`tests/deploy-egress.test.ts`).

**Not tested:** a real boot under cloud-init on any provider; Docker's install from its repository; building the image; Caddy getting a certificate for an sslip.io name; Caddy's forwarded headers as the setup page relies on them; the console text on each provider's web console; Ubuntu's own awk (mawk; the scripts ran with macOS's awk, under sh and dash); Arm servers; a real Claude, ChatGPT or Cursor connecting over the internet. The route has been installed once on a rented server at a private address; a run at a public address with a public certificate, and a real Claude, ChatGPT or Cursor connecting, have not been done. A first public deployment should walk the four steps above, run `sh /opt/shrugbit/deploy/verify-server.sh`, then connect Claude and ask it something only your vault knows.

## Open questions

**Dropping sslip.io: a certificate for the server's bare address** (read on 2026-10-21; nothing here was tried on a server).

- Let's Encrypt has issued certificates for bare IPv4 and IPv6 addresses since 15 January 2026 [1]. Each must use the "shortlived" profile: valid 160 hours, just over six days, so it is renewed every few days. An address can only be proved over http-01 or tls-alpn-01 [2], the two Caddy answers on ports 80 and 443 by default.
- Caddy can ask for them, but not by itself. By default it gives an IP address a certificate from its own local authority, which browsers and AI apps do not trust [3]. The Caddyfile would name the address as the site and add `tls { issuer acme { profile shortlived } }`; profiles exist since Caddy 2.10.0 [4]. In Caddy's issue on this, IPv4 worked once the reporter upgraded to 2.10.2; IPv6 was fixed on Caddy's main branch in April 2026 [5]. That fix is most likely the CertMagic upgrade of 24 April 2026, first released in v2.11.3 (compared on GitHub), so 2.11.3 or later is the probable minimum (inferred, not tested). Making short-lived certificates Caddy's default is still being discussed [6].
- What it would change: no outside name service, so sslip.io could no longer see lookups of the server's name or point it elsewhere. The cost: a Let's Encrypt outage longer than about six days leaves the server without a valid certificate. Unchanged either way: if the provider changes the server's address, its name changes and apps must connect again, since an sslip.io name is the address too.
- Not known: whether Claude, ChatGPT and Cursor accept `https://<address>/mcp` and a sign-in page at a bare address; the rate limits for address certificates; the setup page and the connect page with an address instead of a name.

Sources: [1] [letsencrypt.org, 2026-01-15](https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability); [2] [letsencrypt.org, 2025-07-01, with its 2026-01-15 update](https://letsencrypt.org/2025/07/01/issuing-our-first-ip-address-certificate.html); [3] [Caddy, Automatic HTTPS](https://caddyserver.com/docs/automatic-https); [4] [Caddy v2.10.0 release notes](https://github.com/caddyserver/caddy/releases/tag/v2.10.0); [5] [caddyserver/caddy issue 7399](https://github.com/caddyserver/caddy/issues/7399); [6] [caddyserver/caddy issue 7441](https://github.com/caddyserver/caddy/issues/7441).

## The advanced route: by hand over SSH

For a server you already have, or a setup you want to see step by step. You need a domain or subdomain you control with a DNS **A record** pointing at the server, and Docker on the server (Docker's own instructions: install from its apt repository, as `deploy/setup-server.sh` does).

1. On your Mac: `sh scripts/package-release.sh`. It prints the archive's path and its SHA-256.
2. Copy it to the server and unpack it as `/opt/shrugbit`: `scp build/release/shrugbit-0.1.0.tar.gz root@SERVER:/root/`, then on the server `mkdir -p /opt/shrugbit && tar -xzf /root/shrugbit-0.1.0.tar.gz -C /opt/shrugbit --strip-components=1`.

Then, on the server:

```bash
cd /opt/shrugbit/deploy
cp .env.example .env
nano .env
```

Set `SHRUGBIT_DOMAIN` to your domain (no `https://`). On a 4 GB server, set `SHRUGBIT_NOTES_MODEL=qwen3:1.7b`.

```bash
docker compose build
```

```bash
docker compose up -d ollama
```

```bash
docker compose exec ollama ollama pull embeddinggemma:300m-qat-q8_0
```

On a 4 GB server, also:

```bash
docker compose exec ollama ollama pull qwen3:1.7b
```

Now encrypt the vault. You type a passphrase twice (at least 12 characters; four or more unrelated words is a good choice). It is how you sign in. The command prints a **recovery key once**: write it down and keep it somewhere that is not this server.

```bash
docker compose run --rm shrugbit node dist/index.js vault-init
```

Start everything:

```bash
docker compose up -d
```

Open `https://your-domain` and sign in with the passphrase. Add notes or import your ChatGPT or Claude export; sorting runs in the background.

### Check it is closed to the internet

```bash
sh /opt/shrugbit/deploy/verify-server.sh your-domain
```

Every line should say PASS. By hand: `ss -ltnp` should show ports 80 and 443 open to everyone (Caddy), and 3456, 3457 and 11434 only on `127.0.0.1`. If 11434 shows `0.0.0.0` or `*`, stop (`docker compose down`) and check `OLLAMA_HOST` in `docker-compose.yml`: the model server must never face the internet.

### Connect your AI apps

After signing in, the Share page has a button for the connect page, which shows the address and one line per app:

- **Claude (web, desktop, mobile):** Settings, Connectors, add a custom connector with the address `https://your-domain/mcp`. Claude sends you to your vault's sign-in page, then to a page where you choose what it may read.
- **ChatGPT:** turn on developer mode, then create a connector with the same address and OAuth sign-in.
- **Claude Code:** `claude mcp add --transport http shrugbit https://your-domain/mcp`, then run `/mcp` in Claude Code to sign in.
- **Anything else that speaks MCP with OAuth:** the same address. Apps that only take a fixed token can use one from the Share tab.

Every connection shows up on the Share tab, where you can narrow or revoke it. Revoking ends its tokens at once.

### Signing out is not locking

Signing out ends your session in that browser; the vault stays open, so your connected apps keep working. To close it for everyone (you think the server or an app is compromised), use Lock on the Vault page, or restart the server: nothing can read it until you sign in again. To cut off one app, revoke it on the Share tab.

### Backups

Everything is in the Docker volume `deploy_shrugbit-data` (encrypted). Copy it anywhere; it is useless without your passphrase or recovery key.

```bash
docker run --rm -v deploy_shrugbit-data:/data -v "$PWD":/backup alpine tar czf /backup/shrugbit-backup.tgz /data
```

### Updating

Copy the new release over `/opt/shrugbit` (keep `deploy/.env`), then:

```bash
docker compose build && docker compose up -d
```

Sign in again afterwards (the restart locks the vault).

### What was tested on this route (2026-09-29)

On a Mac, not on a server: the production build (the compiled code and production packages the Dockerfile builds), `vault-init` on a folder that did not exist yet, the server starting in online mode and listening only on 127.0.0.1, and the whole Claude-style sign-in against that build (discovery, registration, consent, token, MCP calls, refresh with rotation) in 0.6 s. The OAuth rules are covered by `tests/oauth.test.ts`.
