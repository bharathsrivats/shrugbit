# Server through a real public name, code kept off the rented machine, 2026-11-18

Made-up data only. The question: does the production server build, installed by the real setup script, work behind a real public name with a real certificate, before any of its code is placed on a third-party machine?

## The arrangement

| Part | What it was |
|---|---|
| Where the code ran | A Lima VM on this Mac (Ubuntu 24.04 aarch64, 2 CPUs, 4 GiB), freshly recreated |
| What ran | The release archive of commit d499b18, carried in by file copy and checked by its SHA-256, installed by the real `deploy/setup-server.sh` (setup about 182 s, exit 0) |
| The rented machine | A plain Ubuntu server that only forwarded raw TCP 80 and 443 to the VM through an SSH tunnel. TLS ended inside the VM, so the rented machine never held the certificate key, the code or any page |
| Who could reach it | A firewall table on the rented machine dropped 80 and 443 from every address except this Mac's (IPv6 dropped entirely). An automatic revert was armed on the rented machine before the first change (2 hours), and a 90-minute kill on the Mac side |
| The VM's own outbound rule | The VM could not reach this Mac or any private address, only DNS and the public internet (proved: a request to the Mac timed out, a request to the certificate authority answered) |
| Change control | Gate SRV-RELAY printed GO before the change (way back, fallback, revert armed first, known failures, proof, pre-mortem in `pm/premortem-relay-2026-11-18.md`) |

## What was measured

| Check | Result |
|---|---|
| Certificate | Issued by Let's Encrypt to the server inside the VM; verified from the Mac with the system trust store; issuer YE1, valid 19 Nov 2026 to 17 Feb 2027 |
| `/healthz` | 200 over HTTPS |
| Headers | HSTS one year, `Content-Security-Policy: default-src 'none'` base, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` |
| A visitor with no session, 30 addresses by GET and POST (60 requests), including `/.git/config`, `/../../etc/passwd`, `/admin`, the export and Iron Chest routes | Every GET returns only the "Set up" page (51,799 bytes, no vault content, because no vault exists yet); every POST is refused with 503 "not set up", `POST /setup` without the right origin 403, `GET /mcp` 405 |
| Claiming the unset server without its setup code | 10 wrong codes refused with 401, then locked out with 429 for 15 minutes (14 tries, 10 then 4). The code is 16 characters, root-only on the server, and only its hash is in the server's settings |
| Open ports on the rented machine, 1 to 10,000, probed from the Mac | 22, 80, 443 only |
| The allowlist holds | From the rented machine itself, a request to its own public address on 443 timed out (exit 124); the drop counter for 443 rose from 17 to 49 packets, for 80 from 0 to 75, during the run. Those are other internet visitors and the self-test, all dropped |
| Teardown | Tunnel stopped, firewall table and SSH drop-in removed, revert timer gone, nothing listening on 80 or 443, the public name no longer answers from the Mac (curl exit 7), VM stopped |

## What this proves and what it does not

Proves: the production build, installed by the real script from a carried-in release, serves the real public name with a publicly trusted certificate, sends its security headers, refuses a stranger everywhere before setup, and cannot be claimed without its one-time code. The rented machine forwarded bytes only.

Does not prove: the full setup, the phone journey and the drill through this public path (those ran in the VM without a public name, `server-vm-2026-11-18.md`, 41 of 41, 23 of 23, 43 passed); behaviour on the rented machine's own disk and kernel (`sda`, not the VM's `vda`: the drill's raw-disk cell names `/dev/vda1` and must be fixed before that run); load from many visitors; a real AI app connected through the public name. Those wait for the real install, which happens only after the filing.
