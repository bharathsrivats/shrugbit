# Standby: your apps can read while your Mac is off

Status, 2026-11-21: `tests/standby.test.ts` 31 of 31 that day (the file holds 41 tests today, see Tests below) and `tests/standby-chest-second-line.test.ts` 1 of 1 (run once on the combined build; the first 17 were run four times each before that); each of 20 controls shown able to fail (below). The test that guarded "nothing runs in the background" (`tests/backup-server.test.ts`) was narrowed by a decision of the maintainer (D-STANDBY-8); it passes, and three ways of breaking the new rule each make it fail. Not yet run: the VM journey (its script is kept outside this repository). On a real server, only the one drill of 2026-11-26 listed under "Not covered yet" has run: over SSH, with no public address, certificate or real phone.

## What it is, in one paragraph

Your Mac stays the original. When you turn standby on, your Mac keeps a read-only copy of what your chosen apps may read on your own backup server (the small server you rent from Hetzner with your own token, `shrugbit backup-server connect`). When your Mac is off, an app you put on standby (an AI app on your phone, for example) reads that copy instead: `get_context`, `search`, `fetch`, the terms of its connection, and proofs you already decided. The copy is sealed on the server's disk. It opens only after you type your standby passphrase on its page, for as long as you choose (up to 12 hours), and then the server forgets the key. Questions (`ask`) are not answered there: the answering model runs on your Mac, and the copy says so plainly.

## What every page that mentions standby must say next to it

Short form used on the other pages: your apps can still read your notes when your Mac is off, from a sealed, read-only copy on your own backup server that you open with its own passphrase and that closes by itself; questions wait for your Mac. The following must stand beside it, from the risks of the server tier (`docs/RISKS.md`):

- While the copy is open, whoever controls the server (the hosting company included) could read the copy from its memory. It holds only what your standby apps may read; never the Iron Chest, never a line you keep private, never a password-like line, and never an area you opened only until a date (such an area is left out of the copy altogether, because the server could still serve it after that date). That is about notes filed under an area: your approved profile and your own instructions for an app are not gated by area, on your Mac or in the copy, so what you wrote there travels as before.
- Each new copy replaces the one before it on the server. If removing the old one fails, your Mac tries again at the next tick. After you update Shrugbit, the server keeps serving the copy it already has until your Mac sends the next one (within 15 minutes while Shrugbit runs and the vault is open; not at all while the Mac is off).
- The copy can be up to 15 minutes behind your Mac while the Mac runs, and older when the Mac is off. Every answer from it carries the time it was made, and a copy more than a day old says so.
- Ending a connection on your Mac reaches the server within about 30 seconds when the server can be reached. When it cannot, the server keeps serving the last copy to that app until the copy closes (your choice of hours, at most 12). You can close it at once from your phone (the Close button on its page, with your standby passphrase). "Pause all apps and lock" on your Mac tells the server first (waiting at most two seconds) and says plainly when the server was not told, or when no answer came in time (it may or may not have the pause then); this Mac tells it the next time Shrugbit runs with the vault open.
- It is a convenience, not a second Mac: nothing can be saved or changed there.

Words not to use: "cloud sync", "always available", "backup of your vault" (it is not a backup of the vault: it is a gated copy for apps), "secure cloud" without the memory limit next to it, "works offline".

## What the person types and sees

On the Mac, once (the backup server must exist: `shrugbit backup-server connect`):

```
$ shrugbit standby on
Standby keeps a read-only copy of what your standby apps may read on your own server, so they can read it while this Mac is off.
The server holds it sealed. It opens only when you type the standby passphrase (on your phone or anywhere), for up to 12 hours, and then forgets the key.
While it is open, whoever controls that server (Hetzner included) could read the copy from its memory. Questions (ask) stay on this Mac.
Choose a standby passphrase (12+ characters; not your vault passphrase):
Same passphrase again:
Standby is on. Copy 1 is on shrugbit-vault-ab12. Next: shrugbit standby add <connection id> "<name>" for each app that should read it while this Mac is off.

$ shrugbit standby add g_3f9a0c1b22de "My AI app on my phone"
Copy 2 sent.
Added "My AI app on my phone" (sb_...). It reads exactly what its Mac connection reads, as of the last copy, and nothing it could save.
On your phone, add the standby server's address in that app as a second connection, and approve it with the standby passphrase.
```

On the phone, once: in the AI app, add a custom connector with the standby address (`https://<your server's name>/mcp`). The app sends you to the standby page: type the standby passphrase, Continue, pick "My AI app on my phone", Allow.

On the phone, when the Mac is off: open `https://<your server's name>/open`, type the standby passphrase, pick how long (1, 2, 4, 8 or 12 hours). The app can now read. The page shows when it closes, and a Close now button that works for the person who just opened it; anyone else needs the standby passphrase to close it.

Back on the Mac: `shrugbit standby pull-log` (or wait: Shrugbit takes it back every 15 minutes while it runs) puts every read made while the Mac was off into the Ledger, labelled "read while the Mac was off".

To stop: `shrugbit standby remove <sb_...>` for one app; `shrugbit standby off` for all of it (the copies and the sealed key are removed from the server).

## The design, and why

The decisions, with their reasons and costs, are D-STANDBY-1 to D-STANDBY-7 in `docs/DECISIONS.md`. In short:

1. **A gated copy, not the vault.** For each standby connection the Mac computes exactly what that connection would receive at that moment, through its own gate (`src/standby/pack.ts`), runs every piece through the Iron Chest's last check, and seals the result. The server never gets the notes, the sorter's decisions, the Iron Chest, the logs or the vault's keys. It needs no gate and no model, and it cannot hand out what it was never given.
2. **The key, in memory only, on a lease.** Copies are sealed under a pack key made on the Mac. The server's disk holds that key only sealed under the standby passphrase (Argon2id, 64 MiB). Typing the passphrase opens it into the server process's memory for the hours chosen (1 to 12); then the key is wiped and the copy dropped, by a timer, with nothing asked of the server (a server clock set back does not make the opening longer; after a server that slept past the end, within a minute of waking) (the copy's text in memory is not wiped on demand: see the limits below). A restart forgets both. The pack key is never in a Shrugbit backup.
3. **The same grants, ended from the Mac.** A standby connection follows one Mac connection: it reads what that one reads. Revoking or ending the Mac connection, or removing the standby connection, puts it on the list of ended ones; pausing it puts it on a list of paused ones, which the server refuses until a resume on the Mac lifts it (2026-11-21, AUD21-1: a pause used to end it for ever). The Mac sends both lists within 30 seconds (and before every copy), and keeps a mark inside the vault until the server has them, so a send that failed is retried by the next tick and after the next opening. "Pause all apps and lock" sends them before the vault locks. The server reads the list before every answer and only ever adds to it, and remembers every ended id across restarts, so an old list or an old copy put back cannot bring one back.
4. **Reads are logged there and come back.** Every answer and refusal is one chained entry on the server, sealed under the pack key, with a sealed anchor. The Mac checks the whole chain and that it continues from the last entry taken back, then copies the new entries into its own chained log `standby/reads.jsonl` as a stretch labelled "read while the Mac was off", and into the Ledger. A chain that does not check is recorded as broken and nothing from it is imported; a log with entries and no anchor does not check (2026-11-21, AUD21-8: removing the anchor with the last lines used to hide the cut). A read the server cannot log is not sent.
5. **One more connection, not a hidden failover.** The app gets the standby address as a second connection with its own approval. When both answer, the app may read either; the standby one always says when its copy was made.
6. **Read-only.** Every tool that saves is refused with one plain sentence, and nothing on the server changes.
7. **`ask` refused, honestly.** "Questions are answered by the model on your Mac, which is not reachable now." No guess, no keyword answer dressed as one.

## Files

| File | What it does |
|---|---|
| `src/standby/pack.ts` | Builds the gated copy on the Mac; checks a copy's shape on the server |
| `src/standby/seal.ts` | Pack key, key wrap under the passphrase, sealed copies, sealed log lines |
| `src/standby/sync.ts` | The Mac's state, standby connections, pushes over SSH, ended list, taking the log back, the 15-minute and 30-second timers |
| `src/standby/core.ts` | The server: lease, loading copies, the ended list, the read-only MCP answers |
| `src/standby/log.ts` | The server's sealed chained log; the Mac's check and merge |
| `src/standby/http.ts` | The server's door: `/open`, OAuth for apps, `/mcp`, `/healthz` |
| `src/standby/command.ts` | `shrugbit standby ...` on the Mac |
| `src/standby/destroy.ts` | The destroy-only key: its server script, putting it there, using it |
| `deploy/standby/` | Docker Compose and Caddy for the server |
| `tests/standby.test.ts` | The tests listed below |

## Tests (run four times each on 2026-11-21: see the status line at the top)

`tests/standby.test.ts`, 41 tests (17 written first, the others added later, among them those for the audit findings AUD21-1, -2, -6, -7, -8, -11 (part) and -14: closing needs the passphrase or the close token, "Pause all apps and lock" reaches the server, renumbering after a restore, removals the server did not hear about, a log whose anchor was removed, titles of notes read while the Mac was off, a limit on app registration), and `tests/standby-chest-second-line.test.ts`, 1 test. The table below describes the first 17. Sample vault: one planted fact ("My dentist is Dr Quillfeather on Larch Street"), one line kept private, one password line, one Iron Chest value and a note carrying it. Fake time, and an in-memory stand-in for SSH that writes into the server's folders.

| Cell | What passes |
|---|---|
| Copy contents | The fact is in the plain copy; the held line, the password, the chest value (two spellings) and the passphrase are not; the ordinary line next to the password is (control: the gate is not empty) |
| Server disk | No fact, no held line, no secret, no chest value, no passphrase, no pack key (raw, hex, base64, base64url) in any file under the server's folders |
| Reading | Locked first; a wrong passphrase refused; then the fact comes back through get_context, search and fetch; nothing forbidden in any reply, the listing and the terms included |
| ask | Refused with the plain sentence; the fact is not in the refusal |
| Read-only | Four saving tools refused; the pushed folder byte for byte unchanged |
| Stale | Over a day old: labelled stale in the data and the banner; over 30 days: not served |
| Lease | One hour after opening: closed by itself, apps told it is locked |
| Guessing | Ten wrong passphrases from one address pause that address, the right passphrase included, for 15 minutes; another address is not paused (100 from all addresses together pause everyone) |
| Ended (revoke) | Revoked on the Mac, only the ended list sent: refused at once though the copy still lists it; the old list put back: still refused; a new server process with old copies put back: still refused; the other connection unaffected |
| Ended (remove) | Removing the standby connection on the Mac ends it on the server |
| Rollback | With the newest copy removed, a new process refuses to open on an older one |
| Log merge | Reads come back as a labelled stretch; the Mac's chain checks; the Ledger shows the label; a second take-back imports nothing |
| Log tamper | An entry removed from the server's log: nothing imported, broken recorded, the Mac's own chain still checks. The whole log removed after reads were taken back: reported as gone, not as "nothing new" |
| The real door | OAuth as the phone uses it (registration, approval in two steps: the passphrase, then the choice with a one-time ticket; PKCE; token), get_context brings the fact back; no page shows the standby connections' names before the passphrase; a post from another site refused (403); after the Mac ends the connection, the next read is 401 and the refresh token is dead; the ticket works once; the door's file holds token hashes only |

Two more rows: after every opening, read, the door and the log, the server's disk still holds no fact, forbidden text, passphrase or key; a Shrugbit backup of the Mac never carries the pack key (with the control that the standby settings are in it). The second-line file makes the gate fail on purpose and shows the Iron Chest check keeps the value out.

Failing-first proofs (rule 5), 2026-11-21: each control removed one at a time from the code, the tests run, the file restored and its SHA-256 compared (all 20 restored byte for byte). Every removal makes at least one test fail:

| Control removed | Tests that failed (of 17, or of 1 for M2) |
|---|---|
| M1 the gate on the Mac (copy built from whole notes) | 2 |
| M2 the Iron Chest check behind the gate | 1 of 1 (second-line file; the main file cannot show it, since the real gate already holds the value) |
| M3 the ended list read before each answer | 2 |
| M4 the ended list only ever added to | 1 |
| M5 no copy older than the newest seen | 1 |
| M6 the lease ends | 1 |
| M7 saving tools refused as read-only | 1 |
| M8 ask refused | 1 |
| M9 the Mac imports only a chain that checks | 2 |
| M10 a missing log after a take-back is reported | 1 |
| M11 a copy over a day old labelled stale | 1 |
| M12 a copy over 30 days old not served | 1 |
| M13 the pause counted per address | 1 |
| M14 the approval ticket used once | 1 |
| M15 the door checks ended connections | 1 |
| M16 the key never written to the server's disk | 1 (the scan after everything) |
| M17 the pack key left out of backups | 1 |
| M18 a wrong passphrase refused | 1 |
| M19 approval needs the passphrase | 1 |
| M20 no standby connection names before the passphrase | 1 |

The harness and its record (kept outside this repository): `vps/standby-proofs/mutate.py` and `proofs*.json` (M16, M19 and M20 were first shown to pass under removal, so their tests were made sharper and the removal run again).

## The destroy key (2026-11-26)

At `shrugbit standby on` your Mac also puts a second SSH key on your server, on one line of the backup user's `authorized_keys`, and keeps its private half in the vault, so a backup made from then on carries it. The server runs one fixed script for that key, whatever the connection asks: it makes the standby server refuse every app, then removes the copies and the sealed key. Asked only to check, it answers that it is ready and does nothing. The line also turns off terminals and forwarding (`restrict`).

To use it, in a restored vault for example: `shrugbit standby destroy`, then type destroy.

What a backup now carries: the destroy key's private half, your server's address, its user name, its public host key and its name. It carries neither the standby key nor your Mac's key to the server.

What someone who opens such a backup can do with it: run that one script whenever they like until your next `standby on`. The copies and the sealed key are then removed and standby serves nothing. Your Mac sends new copies and lists, but sends the sealed key only at `standby on`, so standby stays dead until you run it again, and Shrugbit does not tell you by itself. They cannot read, replace or extend anything with this key, and cannot touch your backups.

How it behaves:

- Each `standby on` replaces the key, so one in an earlier backup is no longer accepted. A restore made beside the vault in use brings the newer one. `standby off` takes it away.
- Shrugbit says the key is on the server only after the server accepted it and ran the script's check.
- It changes your `authorized_keys` only by removing lines in exactly its own form and adding its own line first; every other byte stays as it was. It refuses a file that is a link or not a plain file, refuses if the file changed while it worked, and takes a lock against two runs of Shrugbit. A program that ignores that lock and writes in the instant between the last check and the move can still lose its line.
- If no other key line would remain, nothing is written.
- It does not stop a computer that still holds the setup from sending a new copy: turn standby off there, or delete the server.
- What an open standby server already holds in memory is served to nobody from then on, and is wiped when the opening ends at the latest.
- Standby turned on before this change has no destroy key: run `shrugbit standby on` again to get one. A backup made before then carries none.
- A server that reports another host key is said as that, and nothing is sent to it.
- Checked with a stand-in that treats keys as an SSH server does, and against a real OpenSSH server run for the test on this computer (`tests/standby-destroy-sshd.test.ts`). Not yet tried on the rented server itself.

## Stated limits of this design

- Closing needs the standby passphrase, or the close token the page hands to whoever just opened it (2026-11-21, AUD21-2: until then anyone could close it, over and over, with one request carrying a sample Origin header). Wrong tries count toward the same 15 minute pause as wrong passphrases, so a stranger can still pause the passphrase form for their own address, and with 100 tries from many addresses, for everyone; the copy stays open and apps keep reading meanwhile.
- A paused list is "newest wins": the server takes the paused list from the newest file it has seen (by its time stamp) and ignores an older one put back. The Mac's clock sets that time stamp.
- App registration on the standby page is limited to 10 per address per hour and 60 in all (AUD21-11, part). App names and return addresses are still kept in plain text in the server's sign-in files.
- "The key is wiped" holds for the key itself. The opened copy lives in the server process's memory as ordinary JavaScript text, which cannot be wiped on demand: it is dropped when the opening ends and its memory is reused later. A restart clears it. The host setup adds no swap and turns off core dumps, so it is not written to disk by the system.
- A broken server log stops every opening until the person runs `shrugbit standby reset-log` on the Mac (the broken log is moved aside on the server, never deleted, and the reset is recorded on the Mac).
- Refusals while the copy is locked are not logged on the server (nothing is read; there is no key to seal the line with).
- After a restore, the restored Shrugbit holds neither the standby key nor the server's SSH key (a backup never carries them). It cannot send, replace or pause anything: the copy on the server stays as it was last sent, and apps can read it whenever it is opened, for up to 30 days from when it was made. With the destroy key in the backup (see "The destroy key" above) it can remove and stop that copy. Without one, run `shrugbit standby off` in the Shrugbit that sent it, or delete the server in your provider's console.

- A server put back to an older state (a provider snapshot from before a removal, cov2 F1, control 285) is repaired by the Mac at its next copy tick: the ended list and a fresh copy go again. While the Mac is off, nothing can tell the restored server, so a connection removed after that snapshot reads again until the Mac next runs with the vault open (a copy older than 30 days is never served).
- The server's log is taken back only in the shape the server writes and only up to 32 MB (cov2 F2, control 286): an entry of another shape is left out and counted; a larger log is not taken back at all, and `shrugbit standby reset-log` starts a new one.
- The server's user and address come only from `backup-server/state.json` and must be a plain user name and an IP address literal (cov2 F3, control 284); anything else stops every send before ssh runs.

## Not covered yet, by name

- The VM journey has not run. On 2026-11-26 the standby service ran on a rented test server, reached through SSH only: no public address, certificate or real phone.
- The background timers in `shrugbit serve` (15 minutes, 30 seconds) are not tested with fake time; only the functions they call are.
- The real SSH wire (`sshWire`) ran against the rented test server in the 2026-11-26 drill (kept outside this repository); the automated tests use a fake, and so do those of the backup-server tier's own wire.
- Of the deploy files (`deploy/standby/`), the standby service was built and started on the test server (as a test, with user id 0); the HTTPS front (Caddy) has not been started. The folder for the log must be made by the backup user before the first start (Docker would make it as root).
- Real apps: AI apps on a phone connecting to a second, read-only connector have not been tried. Whether an app picks the standby connector by itself when the Mac's does not answer is up to the app.
- Lanes, app slices (notes an app keeps), Iron Chest yes-or-no questions and meaning search are not on standby (`search` there matches words) in this version.
- The memory of the server while open (the stated limit of the server tier) is not changed by this design; it only limits what is there.
- Latency per tool on a 2-core, 4 GB machine: not measured. Argon2id at 64 MiB in the pure-JavaScript library on that machine: not measured; if it takes more than a few seconds the opening is slow, never weaker.
