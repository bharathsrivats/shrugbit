# First real install on a rented server, 2026-11-18 and 19

Made-up data only. The question: does the production server build, installed by the real setup script from a carried-in release, run on a rented machine's own disk and kernel, with the phone journey, verify-server and the drill (power cut included)?

Short answer: yes, with one new finding and one part not run from this network. Journey 23 of 23. verify-server 32 of 39 before and after the power cut; the 7 that fail are the checks the server makes against its own public address, which the owner-only allowlist blocks, and all 7 pass when made from this Mac. Drill 25 passed, 1 failed, 2 stated limits; memory after the restart 7 passed, 0 failed, 1 stated limit. The failure is real and new: Caddy's access log writes `?` in place of every path (see defects). The stranger part of the drill (all-ports scan, guessing, headers) was not run from this network.

The run had two sittings. On 18 November it stopped at the SSH proof, as the brief requires: after my 10,000-port scan from the Mac, this Mac's own network gateway refused every new connection to the server for about an hour. It resumed on 19 November at 07:22 PST, after the PM's go.

## The arrangement

| Part | What it was |
|---|---|
| Server | Hetzner, Ubuntu 24.04 x86-64, 2 vCPU, 3814 MB, no swap, disk `sda` (76 GB), public IPv4 only (no global IPv6 address), sshd OOM score -1000 |
| Before anything | No ufw, no nft tables, `sshd_config.d` empty, `sshd -t` clean, no docker, no relay leftovers. Two CPU benchmark streams were running; their results (21 files) were copied to the Mac first, then the streams were stopped |
| SSH | One multiplexed connection (ControlMaster, ControlPersist 6h, keepalive 15 s), pinned host key, test key only. Copies and the drill's `--ssh` used the same options |
| Allowlist | `/etc/shrugbit-allow.nft`, own table `inet shrugbit_allow` (never `flush ruleset`), chains on `prerouting` priority -150 and `input` priority -150. Final form: TCP 443 and 80 addressed to this host dropped from every IPv4 source except this Mac's address; all IPv6 to 80 and 443 dropped. Loaded by the enabled unit `shrugbit-allow.service` (oneshot, `After=network.target`, `Before=docker.service`, also `RequiredBy=docker.service`, so Docker does not start without it) |
| Revert | `shrugbit-revert.timer` and `.service`, a fixed calendar time, `Persistent=true`, enabled. The service runs `docker compose down` first and, only if that works, disables and deletes the allowlist unit and the table. It does not touch sshd or port 22. First timer: 2026-11-19 12:50 UTC. It ran on time overnight, as designed (journal: "revert: stack down, allowlist removed"). Re-armed for 21:30 UTC before the stack came back up |
| Install path | PRIVATE path (see deviations): `SHRUGBIT_DOMAIN=vault.shrugbit.test`, an `/etc/hosts` line for that name pointing at the server's own public address, Caddy's internal certificate authority. No Let's Encrypt request at all |
| Change control | The change gate printed GO on the pre-mortem's conditions (`pm/premortem-srv-2026-11-18.md`) |

## What ran

| Item | Value |
|---|---|
| Commit | 83db62d |
| Archive | `shrugbit-0.1.0.tar.gz`, 5,897,554 bytes, 1302 entries, built by `sh scripts/package-release.sh` from a clean `git archive 83db62d` copy given a one-commit history dated to the real commit (committer time 1795063323; 1246 tracked files, the same as the commit) |
| SHA-256 | `5989ed4593a48897732c9dd5b485901e7c6fde92c6fab431bca45658313fb5ba` |
| Reproducible here | built twice from the same copy: same SHA-256 both times. The copy on the server hashed to the same value |
| Setup, attempt 1 | 18 Nov 04:51:25 UTC. STOPPED after about 86 s, "Shrugbit did not build": the image build could not reach `deb.debian.org:80`. Cause: my allowlist, not the product (see failures). Docker had been installed; no container had started |
| Setup, attempt 2 | 04:55:08 UTC, exit 0, about 102 s (polled every 20 s, so plus or minus 20 s; Docker was already installed by attempt 1, so this is not a cold-install time) |
| Resumed | 19 Nov: one fresh SSH connection worked at 07:23 PST; allowlist and revert re-armed and proven by a plain reboot; stack up (`docker compose up -d`, volumes and image from the 18th), healthy in under 10 s; journey; verify-server; drill without the stranger part; memory part after the restart; verify-server again; cleanup |
| Drill command | `scripts/server-drill.mts --host vault.shrugbit.test --ip <server> --ssh <the multiplexed ssh> --only disk,memory,session,lease,reboot,backup --secrets <new chmod 600 file of made-up values> --cacert <Caddy's internal root, fetched from the server> --settle 25000`, run from the clean copy of 83db62d |

## Preconditions, each with its evidence

| Precondition | Result | Evidence |
|---|---|---|
| Benchmark results kept, streams stopped | GO | 21 files copied; no node, tsx or runner process left; only 22 listened on a non-loopback address |
| Allowlist written and persistent | GO | Reboot 1 (443 only): table present after boot, unit started at boot. After the narrowing, port 80 locked too, then reboot 2: table with both ports present. After the rule fix (see failures), reboot 3 with Docker installed: allowlist unit finished 7.14 s into boot, Docker started at 8.09 s, all six rules present. Reboot 4 (19 Nov, after re-arming): unit finished at 15.2 s, Docker at 16.4 s, six rules |
| Revert timer armed before the install | GO | `systemctl list-timers` after every reboot showed the next run. The first one fired on time at 12:50:01 UTC on the 19th (stack already down, allowlist removed). Re-armed for 21:30 UTC and shown after reboot 4 |
| One multiplexed SSH connection, opened before the install | GO | `ssh -O check` throughout; re-opened after each reboot |
| Fresh, non-multiplexed connection after hardening, before the drill's reboot | STOP on the 18th, GO on the 19th | 18 Nov 21:00:41 PST: refused (details below). Checked every 10 minutes after that: refused at 21:21, 21:31, 21:41 and 21:51, worked at 22:01:45. 19 Nov 07:23 PST: worked |
| After the drill's power cut, before anything else | GO | The server booted at 15:52:40 UTC; at 15:52:59 the allowlist unit was active with all six rules and the revert timer was scheduled (unit finished 14.6 s into boot, Docker started 16.0 s) |

## Checks and counts

| Check | Result |
|---|---|
| No public certificate authority asked | Caddy log: the only certificate was for `vault.shrugbit.test` from issuer `local`; 0 lines naming acme, Let's Encrypt or ZeroSSL; the certificate store holds only `certificates/local` |
| Phone journey (headless Chrome, 390 by 844, touch, a virtual authenticator with PRF, against the server's public address over HTTPS with the internal certificate pinned by SPKI) | **23 of 23**. Closing and coming back locked: 2525 ms; after panic: 2548 ms. As in the VM run, the panic cell passed on the done panel while its toast still showed the earlier "That is not the panic code." |
| verify-server, before the drill | **32 passed, 7 failed.** The 7: https answers, HSTS header, plain http redirect, `/mcp` without a token answers 401, the 401 names the sign-in metadata, protected-resource metadata, authorization-server metadata. All 7 are the server asking itself over its own public name; the allowlist drops that (curl `000`). Made from this Mac instead, all 7 pass: `/` 303, HSTS present, http 308, `/mcp` 401 with `WWW-Authenticate: Bearer resource_metadata=...`, both metadata documents present. Recorded as not applicable behind an owner-only allowlist. Section 4 has 3 checks here against 6 in the VM, because this server has one global address. "Freed memory is zeroed by the kernel" already passes: the earlier plain reboots booted with `init_on_free=1` |
| Drill: a thief with the disk | files while open: nothing found (15 s); the raw disk, **`/dev/sda1`** (asked of the server, commit e539491), every byte, deleted files included: nothing found; 14 files listed; settings hold only a hash of the setup code; **web logs: FAIL** (1,083,382 bytes of logs, 0 lines with a header word, 0 request lines; see defects) |
| Drill: root reading memory | LIMIT OPEN, as stated by design: note, chest value and passphrase found in the live process (251 MB). Closing ends the process; a new one in 548 ms; no debugger on a signal; close watcher active; the new process holds nothing (208 MB); 33 processes, 1900 MB: nothing; all machine memory, 4244 MB, freed pages included: nothing, kernel zeroing on |
| Drill: stolen session and app token | the app cannot get the chest item (200, no value); LIMIT: a stolen cookie works while open; it cannot change passphrase, panic code, time or add a passkey (401 400 400 400) and cannot reveal a chest value (400); the panic code from any browser closes and pauses; the cookie is dead (303); the app is told it is locked (503) and stays stopped after reopening (401) |
| Drill: time runs out | opened for 29 s, closed by itself 42 s after opening (checked every 15 s); session dead (303) |
| Drill: power cut | `reboot -f`: back by itself in 135 s; old session gone (303); the passphrase opens it and the note is there (200) |
| Drill: stolen backup | 10,524 bytes, 0 hits |
| Drill total | **25 passed, 1 failed, 2 stated limits, 0 gaps** |
| Memory part after the restart (`--only memory`) | **7 passed, 0 failed, 1 stated limit** (the same live-process limit: 245 MB; new process in 534 ms; 193 MB, 33 processes 1900 MB, 4244 MB machine memory: nothing found) |
| verify-server, after the power cut and the memory part | **32 passed, 7 failed**, the same 7, line for line |
| Server to its own public address (18 Nov) | 80 and 443 timed out (curl exit 28); the prerouting drop counters rose (443 from 13 to 20, 80 from 0 to 6) |
| Drops from other sources | between the reboot at 15:23 UTC and 15:39 UTC on the 19th, 41 packets to 443 and 9 to 80 were dropped by the prerouting chain, from sources other than this Mac. That count includes the server's own requests to itself, so it does not separate strangers from self-tests |
| `docker ps` | three containers, no published ports |
| `ss -ltnp` (with the stack up) | 22 on all addresses; 80 and 443 on all addresses (Caddy, behind the allowlist); 3456, 3457, 11434, 2019 on 127.0.0.1 only; DNS stub on 127.0.0.53 and 127.0.0.54 |
| Port scan from this Mac, 1 to 10,000 (18 Nov, once) | 22, 80, 443 only, 30 s |
| Outside vantage | NOT obtained. One web fetch of the server's address returned a TLS alert and did not move the drop counters, so it came from this Mac's own address. No other network was available |

## Not run

- The drill's **stranger** part: the all-ports scan cannot be separated from it with `--only` (it is the first block of `stranger`). The PM ruled out any further scan from this network, so every stranger cell was left out: the 65,535-port scan, 38 addresses with no session, guessing pauses, TLS versions, headers, the 8 MB sign-in, the burst of fake apps. Not run from this network.
- An outside vantage for 80 and 443.
- A cold install time (Docker was installed by the failed first attempt).

## Every failure, in full

1. **My allowlist blocked the image build (attempt 1).** The first rule set dropped any packet with destination port 80 or 443 in the prerouting hook. Packets from the build container to the internet are forwarded through the host, so they pass prerouting too, and apt inside the build timed out on `deb.debian.org:80`. Setup stopped with "Shrugbit did not build" (it failed closed, nothing started). Fix: each drop now also requires `fib daddr type local`, so it matches only packets addressed to this host (the original destination, before any Docker address translation, so the pre-mortem's point about published ports still holds). Proved by reboot 3 and by the self-test. Before the rerun I removed `/opt/shrugbit`, so my watcher could not place the Caddy override into the old tree. `/tmp` had been cleared by the reboot, so the archive and scripts were copied in again.
2. **The certificate step hung for about two minutes.** The test-only certificate step asks Caddy for `/healthz` over 127.0.0.1:443 to make it issue its internal certificate. The allowlist drops that too (loopback to a local address, source not this Mac). Caddy had already issued the certificate at start, so the request simply timed out. No change made.
3. **The fresh SSH connection was refused on the 18th; the run stopped.** About 45 s after my 10,000-port scan from the Mac, one fresh SSH connection was refused. A tcpdump on the server's `eth0` saw no packet from this Mac during the next attempt. The refusal arrived in 5.1 ms; the Mac's gateway answers ping in about 4 ms. So it came from the Mac's own network gateway, not from the server, Hetzner or this Mac. Ping and TCP 80 and 443 to the server were refused the same way; other hosts still connected. ufw's limit table held one entry for this Mac with one packet, and no "UFW LIMIT BLOCK" line was logged, so ufw's SSH limit was not the cause. Through the one open connection, at 05:04:22 UTC, I took the stack down (volumes kept), kept the allowlist and the timer, and restarted the benchmark streams in a form that skips finished steps. The block lifted between 21:51 and 22:01 PST, about an hour after the scan.
4. **The brief's literal stop command ended my own session.** `pkill -f run-a.sh`, sent as part of a remote shell command, matched that remote shell's own command line and killed it (exit 255). The rest were stopped with patterns that cannot match themselves (`pkill -f "[r]un-b.sh"` and so on). The results had already been copied.
5. **The drill's web-log cell failed** (a product finding, below).
6. **The master SSH connection dropped once during the drill** (07:39:41 PST, during the memory part, before the power cut). The server had not rebooted (`uptime -s` unchanged). The drill's next call opened a new master by itself and no cell failed from it. Cause not found; I suspect keepalive replies were delayed while the memory scan read 4 GB, but I did not check.

## Deviations from the brief

- **Nothing public, PM narrowing during the run: "nothing public before the owner says so."** After the first reboot the PM said that no port of the app may be open to the internet at any moment, not even port 80 for a certificate. I locked port 80 to this Mac as well and switched to the private path (`vault.shrugbit.test`, Caddy's internal CA, as in `vps/sb-vm-provision-private.sh` and `vps/sb-vm-tls.sh`). No Let's Encrypt request was made. Port 80 had been open in the allowlist to every IPv4 source from about 04:47:55 to 04:49:35 UTC on the 18th (under two minutes, and before that the server had no firewall at all). Nothing listened on 80 or 443 at any point in that window (`ss`), so nothing answered, and no certificate was requested.
- **The Caddy override was placed earlier than the VM run placed it.** A watcher wrote the same two files `sb-vm-tls.sh` writes (`/opt/Caddyfile.vm`, `deploy/docker-compose.override.yml`) the second the release was unpacked, before any container started, so Caddy never had a configuration that might ask a public authority.
- **The allowlist rules were narrowed to traffic addressed to this host** (failure 1), and the allowlist unit is also `RequiredBy=docker.service`.
- **Four plain reboots instead of one**, because the rule file changed twice and the allowlist was re-armed after the overnight revert.
- **Stopped on the 18th, resumed on the 19th** on the PM's go, with a new revert timer (6 hours) and a reboot proof first.
- **The drill ran without its stranger part** (see Not run), on the PM's ruling.
- **verify-server's sections 2 and 3** are recorded as not applicable behind an owner-only allowlist, with the same 7 checks shown passing from this Mac.
- **Let's Encrypt:** one certificate was issued for the server's sslip.io name on the 18th (the relay test). This run requested none.

## Defects found in the install path

- **`deploy/Caddyfile` line 30, `request>uri regexp "\\?.*" "?"`: the access log loses every path.** All 310 access-log lines on the server had `"uri":"?"`. The intent in the comment is to keep paths and drop only query strings. The drill's cell "web logs hold addresses and paths" therefore failed (0 request lines naming `/login`). Privacy is not weakened: the log holds less, not more. But the log cannot show what was requested, and the cell's claim about paths is false today. The VM run of 18 November passed this cell with "1 request lines". I cannot tell from its record which line matched, so that pass was weak and should be re-read. (UNVERIFIED: whether the Caddyfile string reaches the filter as a pattern that matches the whole URI; the effect on the server is measured.)
- `deploy/harden-host.sh` line 22, `ufw limit 22/tcp`: rejects a source after six new SSH connections in 30 seconds. `scripts/server-drill.mts` line 67 starts a new `ssh` process for every call, so the drill against a hardened real server would trip it. Worked around here with one multiplexed connection; the limit was not hit.
- `deploy/harden-host.sh` lines 24 to 26: writes `sshd_config.d/10-shrugbit.conf` and reloads ssh without `sshd -t` first. A bad file would pass the reload and fail only at the next sshd restart.
- `deploy/verify-server.sh` line 28 and the rest of sections 2 and 3 test HTTPS from the server to its own public name. Any host allowlist that admits only the owner makes those 7 checks fail for a reason unrelated to the product (measured here: 7 of 7, twice).

## Defect found in the test tooling

- A full port scan from a home connection can get the server's address blocked at the home gateway; here it lasted about an hour. My 10,000-port scan (300 at a time) was enough. `scripts/server-drill.mts` lines 258 to 260 scan all 65,535 ports, 400 at a time, inside the `stranger` part, so `--only` cannot separate them. From a home connection the scan should be slower, run from elsewhere, or be separable from the other stranger cells.

## Cleanup and the server's final state

- Stack down with volumes, every image, the build cache and all Docker volumes removed (`docker system df`: 0 of everything; `docker ps -a` empty; Docker itself left installed).
- Removed: `/opt/shrugbit`, `/opt/Caddyfile.vm`, `/etc/shrugbit`, `/root/shrugbit-*` (archive, setup script, setup code), `/root/Shrugbit-SETUP.txt`, the setup log, the console notice, the release and script copies in `/tmp`. Also the internal CA from the server's trust store, the `/etc/hosts` line, the setup's line in `/root/.profile`, and the close-watch unit (its script was gone). Caddy's data (the internal CA key and certificate) went with the volumes. Then `apt-get clean`, the journal rotated and vacuumed, root's shell history emptied, `fstrim` (72.7 GiB trimmed). A search of the disk outside `/proc`, `/sys`, the benchmark folder and the journal found no file holding `SHRUGBIT_SETUP_CODE_SHA256` except the cleanup script itself, which was then removed.
- Kept, as briefed: the allowlist (unit enabled and active, six drop rules), SSH as the setup left it (`10-shrugbit.conf`: keys only), ufw active (22 limited; 80 and 443 allowed, but nothing listens on them).
- Revert timer disabled and its files removed, after the stack was gone.
- `ss -ltnp` at the end: 22 (sshd, IPv4 and IPv6) and the DNS stub on 127.0.0.53 and 127.0.0.54. Nothing else.
- Benchmark streams: restarted with nohup at 16:00 UTC in their resumable form. Both ended at once with "stream done", because every step had already finished: 1 crash self-check, 6 app simulations, 40 fifteen-day and 8 forty-five-day life simulations and the crash-points test, 56 steps, all exit 0. The results were copied to the Mac a second time.

## What this proves and what it does not

Proves: the release archive is reproducible here. The real setup script, carried in and checked by its SHA-256, installs on a rented x86-64 Ubuntu server, and its failure stops cleanly. On that server's own disk (`sda`) and kernel:
- the phone journey passes 23 of 23;
- verify-server passes every check that does not need the server to reach itself;
- the drill finds no fact or key on the disk, raw blocks included, in any closed process, or in freed memory;
- the server comes back by itself, locked, after a hard power cut.

The live-process memory and stolen-cookie limits are exactly as stated. A persistent allowlist and a calendar revert survive reboots, load before Docker, and the revert fires on time.

Does not prove:
- what a stranger can reach: the stranger part was not run, and no outside vantage was obtained;
- a public certificate on the real path (this run was private by the owner's rule);
- a cold install time;
- load from many visitors.

No real AI app was connected. One machine. Reachable from one address. One pass, so no flake rate.
