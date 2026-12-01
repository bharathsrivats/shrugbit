# Phone mode: Shrugbit on your Mac, reached from your phone (2026-10-27)

Claude and ChatGPT on a phone connect from their own servers, so they cannot reach a Shrugbit that listens only on a Mac.
Phone mode opens one narrow door through Tailscale Funnel, for as long as Shrugbit runs and the person wants it, and no longer than the end time the person chose (1 hour unless they pick another). It was built
and tested against a stand-in `tailscale` program, then run once with the real Tailscale on 2026-11-05 (below); the phone
side was tried on a real iPhone on 2026-11-18 and, with Face ID, on 2026-11-27 (both below).

## What the person sees and does

1. On the Mac, Shrugbit, "Show more", **Phone**. Type the vault passphrase, choose how long phone access stays on ("Turn phone access off by itself after": **1 hour** (chosen for you), 4 hours, 8 hours, 24 hours, or "Until I stop it") and press **Turn on phone access**.
2. Six checks tick one by one: Tailscale installed; running and signed in; this Mac's `https://<name>.ts.net` address does
   not carry the Mac's or the account's name; nothing else is shared on the internet port 443; Funnel shares Shrugbit's phone
   door and only that; a check through the public address. Only then the page says **Ready** and shows the connector
   address (`https://<name>.ts.net/mcp`) with a **Copy** button, and when phone access will end (for example "Phone access ends at 18:40 today."). The time starts when the page says **Ready**. Every failure says what it means and what to do. When the check through the public address fails because this Mac could not look up or reach its own address (a lookup failure such as ENOTFOUND or EAI_AGAIN, or a connection refused or reset), the Phone page and `phone status` add one sentence: a VPN or DNS filter on this Mac can stop Shrugbit from reaching its own address, so turn it off while you turn phone access on, or check the address from your phone (2026-11-18, found in a real iPhone trial). Other failures say what they said before.
3. Press **Allow a new connection**. For 15 minutes (a countdown shows), one new app may connect.
4. In Claude or ChatGPT, add the connector address. A page from the person's own Shrugbit opens: pick what the app may read,
   type the vault passphrase, **Allow**. The door closes again at once.
   Each app registers on its own: the Claude iPhone app needs its own approval even when claude.ai on the Mac is already
   approved. Press **Allow a new connection** on the Mac, then type the pairing code and the passphrase on the page the app
   opens. If Claude says it "couldn't register", or the page says the app is not registered, the new-connection window had
   closed (it lasts 15 minutes and closes at once after one approval; an app's registration lasts only as long as the window it
   was made in, and pressing the button again starts a new one): press **Allow a new connection** again and connect again.
4b. Optional, Face ID instead of typing the passphrase (2026-11-20). On the Mac, Phone page, the card **Face ID on your phone**: give the phone a name, prove it is you (your finger where Touch ID is on, otherwise your passphrase) and press **Add Face ID for a phone**. The Mac shows a setup code and an address. On that phone, open the address in Safari, type the code, press **Set up Face ID** and look at the phone. From then on the approval page has a button **Approve with Face ID**: type the pairing code, press the button, look at the phone. Typing the passphrase still works, and is what the page falls back to if Face ID does not work. The same card lists each phone (when it was added and last used) with **Remove**. Four phones at most. If the Mac is renamed in Tailscale the old Face ID passkeys stop working and the card says so: remove and add the phone again.
5. Phone access turns itself off after the time you chose when you turned it on (1 hour unless you pick 4 hours, 8 hours, 24 hours, or Until I stop it). The Phone page shows when it ends, and you can press **Keep it on 1 more hour** or **Stop phone access**; either way the address closes when the time comes. With "Until I stop it" the page says phone access stays on until you stop it, and shows no extend button. An optional switch keeps the Mac awake while phone access is on.

Same from Terminal: `~/Shrugbit/bin/shrugbit phone start [--for 1h|4h|8h|24h|never] | extend | allow | status | stop [--workspace <name>]` (`status` shows the end time). Phone mode serves the one workspace
whose Shrugbit turned it on (for the trial: the practice vault).

## What the internet can reach, and what it cannot

A second listener, on 127.0.0.1 only, that Tailscale's own service on the Mac forwards to (TLS ends on the Mac, so
Tailscale's relays carry only ciphertext). It answers exactly:

| Address | Method | When |
|---|---|---|
| `/.well-known/oauth-protected-resource` (and `.../mcp`) | GET | always (where to sign in) |
| `/.well-known/oauth-authorization-server` | GET | always (how to sign in) |
| `/oauth/register` | POST | only within 15 minutes of "Allow a new connection"; stores nothing: the app gets a client id signed with that window's key, which stops working when the window ends, and the app is saved only when the person approves it with the pairing code and passphrase or Face ID. A stranger's registrations leave nothing behind and use up no count. At most 600 registration requests a minute for the door together; known limit: someone who keeps more than ten a second arriving can delay the person's app while they keep it up, and it clears a minute after they stop |
| `/oauth/authorize` | GET | only within the 15 minutes, for a registered app; the page names none of the person's other connections |
| `/oauth/authorize/decide` | POST | only within the 15 minutes, from that page's own origin, with the vault passphrase or a Face ID answer |
| `/oauth/faceid/enroll` (page) | GET | the same page to anyone, whether or not a setup waits, with no phone name; adding a phone needs the code shown on the Mac. While the vault is locked it answers 503, like the other pages here |
| `/oauth/faceid/enroll/begin`, `/oauth/faceid/enroll/finish` | POST | only while the person at the Mac has a setup code waiting (5 minutes), from that page's own origin, with that code; a wrong code and no waiting setup get the same refusal, except that the fifth wrong code while a setup waits cancels that setup and says so; the phone's name comes back only after the right code |
| `/oauth/faceid/begin` | POST | only within the 15 minutes, from that page's own origin, for a request that is registered; the same answer whether or not a phone has Face ID, with no passkey ids; stores nothing (the challenge is signed, not kept, so a stranger's requests cannot push out the person's); at most 600 a minute for the door together, a work bound only: someone who keeps more than ten a second arriving can delay Face ID while they keep it up (the passphrase still works) |
| `/oauth/ask` (page), `/oauth/ask/begin`, `/oauth/ask/decide` | GET, POST | only with a live ask link (experimental switch on, made for one ask, good once for 10 minutes); POSTs from that page's own origin. A link that does not work, or a request without one, answers 404 with an empty body whether the switch is on or off; a POST from another origin is refused before its body is read, and a body is waited for at most 5 seconds in both states |
| `/oauth/token`, `/oauth/revoke` | POST | always (approved apps renew their tokens) |
| `/mcp` | any | only with an OAuth token issued for this address |

Everything else answers 404 with an empty body: every page of the app, every `/api` call, the setup pages, the browser-key
`/open` link (even with the right key), static files, and lookalikes (`/mcp/`, `/MCP`, `/mcpx`, `/.well-known/openid-configuration`, `..` tricks).

## Controls

- **Allow-list listener.** `src/phone/public-entry.ts`. Not the app with a filter in front: a separate listener that knows
  only the addresses above (16 entries in `PUBLIC_ROUTES`, counting `/.well-known/oauth-protected-resource/mcp` and `/mcp`) and, for a connection made as several lanes (docs/LANES.md), each lane's own address and sign-in document (16 more, 32 in all, each named exactly in `PUBLIC_ROUTES`). An address outside the list answers 404 with no body. The listed addresses do answer (the Face ID setup page, for one, is a page). Outside the 15 minutes, what they say does not show whether the ask-link switch is on. Whether a Face ID setup waits shows only on the fifth wrong setup code, which also cancels that setup. They do show one thing: whether the vault is locked (503). The approval page is the same whether or not a phone has Face ID: it always carries the "Approve with Face ID" button, and with none set up an attempt is refused like a wrong one, after the pairing code (2026-11-28). Share-tab keys (made for this Mac) tried from the internet against `/mcp` or a lane address are looked up at most 120 times a minute for the door together; over that the answer is 429 and nothing in the vault is read. Real sign-in keys are not counted. Known limit: during such a flood, a really copied key tried past the cap is refused without its own log line. `/oauth/faceid/begin` itself gives the same answer whether or not a phone has Face ID, and never names a phone's passkey (2026-11-28).
- **A limit: the date set back.** If the Mac's date is set back by more than an hour while Shrugbit is running, new sign-ins and renewals are refused until Shrugbit is restarted, although the reply says the key lasts an hour. It refuses; it opens nothing.
- **New connections only while the person allows them.** `src/phone/window.ts`. Opened only by the button (or
  `~/Shrugbit/bin/shrugbit phone allow`) on the Mac; 15 minutes; closed at once by one approval, by a lock, by Stop. Connections approved
  before keep working (tokens and refresh are not tied to the window).
- **Registered apps only; nothing fetched from the door.** An app registers itself at `/oauth/register` (open only while new
  connections are allowed). A client id that is an address (a client-id metadata document) is refused at the door without a
  lookup or a fetch, and the door's sign-in document says such ids are not taken, so an app registers instead. A stranger
  cannot make the Mac fetch an address of their choosing, which would reveal where it is. Remote mode still takes documents;
  the ones it remembers are capped at 256, the oldest dropped first.
- **Token requests counted for strangers, not for approved apps.** `/oauth/token` and `/oauth/revoke` take at most 120
  requests a minute from everyone without a live token together. A request carrying a live token of this vault (an unused
  refresh token, or a live access token) neither uses up nor waits on that count, so a flood cannot stop an approved app
  renewing. Over the count, a request naming no well-formed token is refused before the vault is read.
- **Approval with the vault passphrase, checked without touching the vault.** `src/phone/passphrase-check.ts`. Remote mode's
  sign-in (`unlockForChanges`) unlocks the vault and removes the lock mark every Shrugbit process obeys; on a person's own Mac
  that would let a phone undo "Lock everything". Phone mode only checks the passphrase wraps (never the recovery key) and
  wipes what it derived. The check is synchronous, so the window, the count, the passphrase and the code are one step no
  other request can come between (two approvals at once: exactly one code).
- **A pairing code comes first.** Each press of "Allow a new connection" makes a new 8-digit code, shown only on the Mac (the Phone page and `~/Shrugbit/bin/shrugbit phone allow`). The approval page asks for it before it looks at the passphrase; a request without it is refused and never touches the passphrase count below. After ten wrong codes the window stays open and takes one try every five seconds, for everyone together: at most about 180 tries in its 15 minutes against 10^8 codes (under two in a million), and a try that comes too soon is refused unread, so it reveals nothing, the right code included. A stranger who has found the address cannot find the code or shut the window for good, but because the pace is shared by everyone, one who keeps sending a wrong try every few seconds can keep the person from pairing for as long as they keep sending (stated in the risk list); the person stops phone access, or presses the button again later.
- **A QR of the connector address (2026-11-21).** The Phone page shows a QR of the connector address, exactly as written beside it and nothing else, with the line "Scan to put this address on your phone, then paste it into your AI app": the long address is what is hard to type into the app, and the short pairing code is typed as before. The QR never holds the code and the approval page has no code reader (no route or reader was added on the internet-facing side). The pairing code is single-use (it stops working when one app connects) and expires 15 minutes after the press of "Allow a new connection"; the approval page says so. The QR is drawn on the Mac's own page only, by `src/ui/qr.ts` (no dependency, no network). Tests: `tests/ui-qr.test.ts`, `tests/pairing-fragment.test.ts`.
- **Guessing is counted** as in remote mode, for requests that carry the right code: 10 wrong passphrases per 15 minutes for each browser that approved before (a device cookie,
  path `/oauth/authorize/decide`), and 10 for all other browsers together. The count belongs to the phone listener only:
  wrong tries never lock the owner out of Shrugbit on the Mac, never lock or unlock the vault.
- **A strong passphrase is required** to turn phone mode on (`weakPassphrase`), and while it is on, a new passphrase must be
  strong too.
- **Only OAuth tokens for this address** reach `/mcp`. A Share-tab token (made for an app on the Mac) is refused from the
  internet; a token issued for another server is refused (resource binding, existing).
- **Host check**: only the public name (or Tailscale's forwarded host from 127.0.0.1) is answered; anything else is 421.
- **Pages served to the internet stand alone**: no app navigation, no status line (what left the device today), no
  workspace name. CSP, no framing, HSTS.
- **The address does not name the person**: refused if the `.ts.net` name carries the Mac's name or the account's name
  (certificates are published in public logs); the fix names a random replacement.
- **Port 443 must be free** (or held only by an earlier Shrugbit of this vault that could not close it, which is then closed).
  Shrugbit never overwrites what the person shares themselves.
- **Ready only after a self-test through the public address**: the sign-in document must come back with a one-time value only
  this process knows (proves the answer came through Tailscale to this listener), and `/`, `/api/vault/unlock`, `/open`,
  `/setup`, `/me`, `/login` must answer 404 with an empty body there. A failed self-test closes the address at once.
- **Tied to Shrugbit's process.** `tailscale funnel <port>` runs in the foreground under a small node helper (no shell) that
  watches a pipe from Shrugbit: Stop, a lock (here, or from another Shrugbit process, noticed within 2 seconds), Lock everything,
  turning encryption off, quitting, a crash, `kill -9` or its end time all end the command, and Tailscale closes the address it opened
  for it. Afterwards Shrugbit asks Tailscale whether its port is still listed and only then turns it off by name. A note
  beside the vault (`<vault>.phone.json`) lets the next start close an address a power cut left open; Tailscale is asked
  only when that note exists.
- **It ends by itself** (2026-11-18, `src/phone/end-time.ts`, control 208). At the end time Shrugbit stops phone access down the same path as **Stop**, so approved apps stop reaching this Mac through the address. Two clocks count and the earlier wins: a running timer that only moves forward, and a deadline on the Mac's clock, kept on disk beside the vault (`<vault>.phone-end.json`), so moving the date back never gives more time and moving it forward only ends it sooner. The page shows Off only once Tailscale no longer lists the address; if that cannot be confirmed at the end time, the page says it is closing and Shrugbit tries again every 30 seconds. If Shrugbit was closed when the end time came, phone access stays off when you open it again, and the page says it ended while Shrugbit was closed. **Keep it on 1 more hour** needs the browser key, is a POST from this app's own page, and cannot be reached from the internet side. Each press is your choice and is not capped.
- **Keep awake** (`caffeinate -i -w <Shrugbit's process>`) only when switched on, only while phone access is on; it ends with
  Shrugbit by itself. Closing the lid still sleeps the Mac.
- **Logged**: on, off (with why, the end time included), new connections allowed, each approval, each wrong passphrase (as held back), in the
  access log the Share page and the status line read.

## The Tailscale commands phone mode runs

Exactly these, with a time limit, never through a shell, never with sudo:

```
tailscale status --json            installed, running, signed in; this Mac's https://<name>.ts.net address
tailscale funnel status --json     port 443 free (before); Shrugbit's port listed and open to the internet (after); gone (after stop)
tailscale funnel <port>            foreground, as a child of Shrugbit's helper; ends when phone access ends
tailscale funnel --https=443 off   only if Tailscale still lists Shrugbit's port after the command above ended, and by
                                   the helper after it had to kill the command by force (2026-11-07)
```

Read from the installed program (1.104.2): `tailscale funnel --help` and the program's own message strings (the off syntax
"To disable the proxy, run: tailscale %s --%s=%d off"; "Funnel not available; ..."; "Access denied ... --operator=$USER").

## Over the real internet (2026-10-28)

The phone door, behind a Cloudflare quick tunnel (no account; a random `trycloudflare.com` address) instead of Tailscale, on a throwaway encrypted vault, with the official MCP SDK client as the app, signing in with its own OAuth code: 17 of 17 checks passed (the trial script and its results are kept outside this repository). From the internet, `/`, `/me`, `/api/vault/status`, `/share`, `/open` and `/setup` answered 404 with an empty body; `/mcp` without a token answered 401 pointing at the sign-in document; registration was refused until "Allow a new connection"; then the client discovered the sign-in, registered, was sent to the approval page, got a code once the passphrase was given from the page's origin (the window then shut), exchanged it with PKCE, listed the tools and read the line it may read; the passport number in the same note reached it in neither `get_context` nor `search`; a second app was refused. Not covered: Tailscale itself, a phone, and Claude's or ChatGPT's own connector (they need the owner's sign-in). A quick tunnel ends TLS at Cloudflare, so it is a test path for sample data, never the product path; Funnel ends TLS on the Mac.

## How it was checked (2026-10-27)

- `tests/public-entry-routes.test.ts` (26 tests on 2026-11-28, by the runner): every address in `src/server.ts` (167, read from the file itself, so new
  routes are covered without editing the test) times 7 methods: 1,161 pairs, all 404 with an empty body; path tricks and
  lookalikes; the window (closed, 15 minutes, one approval, two at once); a full Claude-style connection reading a planted
  fact; Share-tab and wrong-resource tokens refused; 10 wrong passphrases then 429 while the owner's browser still approves;
  the local app unaffected; registration capped at 600 requests a minute (registrations store nothing, `tests/door-register-stateless.test.ts`); the passphrase check leaves a locked vault locked.
- `tests/phone-mode.test.ts` (60 tests in the file on 2026-11-28, by the runner): against the stand-in tailscale and caffeinate. Ready only after the self-test, with
  the exact commands above; 14 failure cases each "not ready" with a plain reason and nothing left running; self-test with no
  answer, with a stranger's answer, and with a leak; Stop, Lock, a lock from another process, Lock everything, turning
  encryption off and `kill -9` all end the command; keep-awake arguments; only 127.0.0.1 listens (lsof); an earlier run's
  address closed only when its note exists; `~/Shrugbit/bin/shrugbit phone start | status | allow | stop` end to end.
- The end time (2026-11-18): `tests/phone-mode.test.ts` gained 16 tests for it: the five choices and the default, ending on either clock, "until I stop it" never ending, a date moved backward and forward, a restart before and after the end time, the extend button's refusals (no key, another origin, a GET, the public address), and a failed close that stays "closing" until Tailscale no longer lists the address. They use the stand-in Tailscale and moved clocks. With the old code put back, 15 of the 16 fail; the other one was shown by changing the code on purpose.
- `tests/phone-start-page-check.test.ts` (4 tests): the Start page extra (below).
- Headless Chrome (own empty profile, every host but this computer unresolvable): the Phone page, every new button, the
  approval page (also at phone width), the closed page, the Start page card: 28 of 28 checks; screenshot
  kept outside this repository.

## Every control fails its test without it

32 of 32 controls. Each was removed on purpose, its test run and seen to fail, the file put back
and its SHA-256 compared (all 36 changed source files identical afterwards). Two first attempts did not fail and were made
stronger: removing one of the two window checks on the approval page passes because the second check holds (both removed:
fails), and a one-tick wait before issuing a code did not let a second approval in (a 50 ms wait: two codes, fails). One test
was tightened: the 15-minute window is now measured in minutes, not with the code's own constant.
Not mutation-tested live: listening on 127.0.0.1 only (changing it would open a port on the network during the test; the lsof
check covers it).

| Control removed | File | Test | Without it | File afterwards |
|---|---|---|---|---|
| 404 has no body detail | `src/phone/public-entry.ts` | `public-entry-routes.test.ts` | failed | identical |
| /mcp matched exactly | `src/phone/public-entry.ts` | `public-entry-routes.test.ts` | failed | identical |
| Host check | `src/phone/public-entry.ts` | `public-entry-routes.test.ts` | failed | identical |
| self-test value echoed only when expected | `src/phone/public-entry.ts` | `public-entry-routes.test.ts` | failed | identical |
| registration needs the window | `src/phone/public-entry.ts` | `public-entry-routes.test.ts` | failed | identical |
| window closes after one approval | `src/phone/public-entry.ts` | `public-entry-routes.test.ts` | failed | identical |
| approval needs the page origin | `src/phone/public-entry.ts` | `public-entry-routes.test.ts` | failed | identical |
| wrong passphrases are counted (rate limit) | `src/phone/public-entry.ts` | `public-entry-routes.test.ts` | failed | identical |
| Share-tab tokens refused on the internet | `src/phone/public-entry.ts` | `public-entry-routes.test.ts` | failed | identical |
| locked vault refuses approvals | `src/phone/public-entry.ts` | `public-entry-routes.test.ts` | failed | identical |
| approval page stands alone (bare) | `src/ui/oauth.ts` | `public-entry-routes.test.ts` | failed | identical |
| passphrase check touches nothing | `src/phone/passphrase-check.ts` | `public-entry-routes.test.ts` | failed | identical |
| lock closes the door (hook) | `src/phone/controller.ts` | `phone-mode.test.ts` | failed | identical |
| lock ends the Funnel command | `src/phone/controller.ts` | `phone-mode.test.ts` | failed | identical |
| a lock from another process is noticed | `src/phone/controller.ts` | `phone-mode.test.ts` | failed | identical |
| Stop ends the Funnel command | `src/phone/controller.ts` | `phone-mode.test.ts` | failed | identical |
| still listed after the command: turned off by name | `src/phone/controller.ts` | `phone-mode.test.ts` | failed | identical |
| self-test must pass before Ready | `src/phone/controller.ts` | `phone-mode.test.ts` | failed | identical |
| self-test catches a leak | `src/phone/controller.ts` | `phone-mode.test.ts` | failed | identical |
| address must not name the person | `src/phone/controller.ts` | `phone-mode.test.ts` | failed | identical |
| port 443 already shared is refused | `src/phone/controller.ts` | `phone-mode.test.ts` | failed | identical |
| weak passphrase refused at start | `src/phone/controller.ts` | `phone-mode.test.ts` | failed | identical |
| exact Funnel command | `src/phone/tailscale.ts` | `phone-mode.test.ts` | failed | identical |
| the helper ends the command when Shrugbit dies | `src/phone/tailscale.ts` | `phone-mode.test.ts` | failed | identical |
| keep-awake runs caffeinate -i -w | `src/phone/controller.ts` | `phone-mode.test.ts` | failed | identical |
| earlier run cleaned only with its note | `src/phone/controller.ts` | `phone-mode.test.ts` | failed | identical |
| turning encryption off stops phone access | `src/server.ts` | `phone-mode.test.ts` | failed | identical |
| Start page records the last check | `src/server.ts` | `phone-start-page-check.test.ts` | failed | identical |
| Start page offers a stale check | `src/ui/welcome.ts` | `phone-start-page-check.test.ts` | failed | identical |
| window lasts 15 minutes | `src/phone/window.ts` | `public-entry-routes.test.ts` | failed | identical |
| authorize needs the window (both checks removed) | `src/phone/public-entry.ts` | `public-entry-routes.test.ts` | failed | identical |
| one approval at a time (a wait between the passphrase and the code) | `src/phone/public-entry.ts` | `public-entry-routes.test.ts` | failed | identical |

## The Start page extra

The Start page shows the result and date of the last "Check Shrugbit yourself" run and offers to run it when there was none
or it is more than 7 days old. Nothing runs by itself. The record (time and three counts, the same counts the shareable copy
holds) is kept beside the vault (`<vault>.last-check.json`), not in it: the checks promise to change nothing in the vault,
and `tests/selftest.test.ts` holds them to it.

## First run with the real Tailscale (2026-11-05)

On a Mac, on a demo vault with sample data: Tailscale 1.104.2 (the open-source `tailscaled` from Homebrew, in
userspace mode, its state in its own folder, nothing in the system's network settings), a real account with Funnel allowed,
a real certificate and public DNS. "Turn on phone access" reached Ready with 6 of 6 steps passed, the self-test included.
Then, by hand from the same Mac, every request went out over Wi-Fi to the public relay address that public DNS gives for
the name (an IPv6 address of Tailscale's relay, not a tailnet address), so this was the public path:

| Path through the public address | Answer |
|---|---|
| `/.well-known/oauth-protected-resource` | 200, naming this Shrugbit's `/mcp` |
| `/`, `/me`, `/api/vault/unlock`, `/setup`, `/login` | 404, empty |
| `/mcp` without a key | 401 |

7 of 7 as designed. An earlier attempt the same day failed at the self-test because this Mac's resolver did not yet return
the name; it resolved some minutes later, with nothing changed. A real phone followed on 2026-11-18 (next section).

## A real iPhone (2026-11-18)

The phone door on a real iPhone over cellular, with the real Tailscale (`tailscaled` in userspace mode, on a node of its own)
and the Claude app on the phone as the app, on a practice vault:

- From cellular, the phone loaded the sign-in document from the public address; `/` answered 404 with an empty body.
- The Claude app on the phone registered as an app of its own (a separate approval from the same person's web connection),
  and signed in with the pairing code and the passphrase.
- Asked about the planted fact, it answered with it. Asked for a value the vault does not hold, it said the vault had none
  and invented nothing. The Iron Chest canary appeared in no reply.
- Afterwards both connections were revoked (the Share page showed no app connected) and phone access was stopped: the
  command said off, Tailscale listed no shared address, and the public address no longer answered.
- A watchdog outside Shrugbit, set before the trial to undo phone access after 90 minutes whatever happened, fired once during
  it and did its job: phone access off, the shared address removed, the trial server stopped.
- Found on the way: a VPN on the Mac answered the self-test's name lookup with its own DNS, so the self-test failed until the
  VPN was turned off (the Phone page now says a VPN or DNS filter can cause it); the trial ran with the 8-hour end time, and
  phone access now ends after 1 hour unless the person picks another time (control 208); a sign-in started after the
  15-minute window for a new connection had closed was refused, as designed, and a new window was opened.

Not tried: ChatGPT on a phone; the end time running out on a real phone.

## Face ID on the phone (2026-11-20)

What it is, in plain words: a passkey on the phone, made for this Mac's public address, that says "yes, it is me" with Face ID in place of typing the vault passphrase at the approval page. Nothing else changes: the pairing code is still typed (it proves the person pressed Allow on the Mac), the 15-minute window, the one approval, the counts and the pauses are the same, and nothing is unlocked.

- **Made by the person at the Mac.** Starting a setup takes a finger where Touch ID is on, otherwise the passphrase, typed on the Mac, and phone access must be on. The Mac shows an 8-digit setup code (5 minutes, one phone, 5 wrong tries burn it). The passkey itself is made by the phone's browser at the public address, because a passkey belongs to the address of the page that makes it: the Mac's own page is on localhost and cannot make one for the phone's address.
- **Stored** in `<vault>.phone-passkeys.json` beside the vault: public keys, names, a counter, the address each was made for, last used. Four phones at most. It never wraps the vault's key and opens nothing; it is separate from the passkeys the server tier uses to open a vault.
- **Checked** at the approval: a challenge this door made for this one request (the app, where it returns, its code challenge, its state), single use, two minutes; the answer names this address and this origin, says user verification was done (Face ID or the phone's code), has a counter that has not gone back, and is signed by a listed passkey made for this address. Any failure is refused, counted like a wrong passphrase, logged as `passkey approval refused` (bounded like the other guesses) and the page tells the person to try again or type the passphrase.
- **Logged**: a setup code made, a phone added, a phone removed, each approval by Face ID (`passkey approval: approved <app> with Face ID on "<phone>"`), refused answers (held back and counted like wrong passphrases).
- **Fail closed**: a damaged list adds nothing and honours nothing; a counter that cannot be saved refuses; no Face ID wiring means the three Face ID addresses answer 404 and the page shows no button. With the wiring, the button is on the page even when no phone has been added (it then fails and the passphrase still works).
- **Stated limits**: an iPhone's iCloud Keychain passkey keeps its counter at 0, so a copied key is not detected by the counter, only by the single-use challenge and the pairing code; a phone that is unlocked in someone else's hand and held to the owner's face is what Face ID always means; and a rename of this Mac in Tailscale makes every earlier passkey inert until it is added again.
- **Checked**: `tests/phone-faceid.test.ts` with passkeys in software (real keys and signatures), and once on a real iPhone (below).

## Face ID on a real iPhone (2026-11-27)

Build 5d4d4a2, a practice vault with sample notes, iPhone on cellular, the Claude app. Face ID was set up on the phone and the Claude app's connection was approved with Face ID. The app then listed, searched and opened the one note it was allowed to read; its searches for the locker question found nothing. Afterwards the connection was revoked, phone access stopped and the public address no longer answered. The replies on the phone were not recorded; what was served comes from the Mac's access log.

Seen on the way: a plain question about the person did not make the Claude app use Shrugbit (it answered from its own memory), so name Shrugbit in the question and allow the tool when asked; the Mac's router had cached that the new address did not exist, and the first check failed until about four minutes later; and Tailscale's setting that blocks incoming connections (shields-up) also stops Funnel, so phone access cannot be turned on while it is set.

## Approving an app's ask with Face ID (2026-11-27, experimental)

This is experimental and has not been tried on a real phone. When an app connected through phone access asks to see more (its request_access ask), it can give you a link. You open it on your phone; the page says which app asks, which areas, for how many days, and the app's reason in its own words. You press **Approve with Face ID**. That opens only that one ask, for the days it asked and never longer than a Yes on the Mac would; locked areas, secrets and the Iron Chest can never be opened this way. The link works once and for 10 minutes at most, and stops working when phone access stops or the vault locks. It is off unless you turn it on at the Mac, with the same proof as adding Face ID; off, the link addresses do not exist. If the app's reason reads like an instruction, the page warns you, as the Mac does. Anyone who holds the link, the app included, can use it up with a wrong answer; that opens nothing, and you can still answer on the Mac. The page does not say whether Face ID is set up. There is no button for it on the Phone page yet. Checked: `tests/phone-ask-link.test.ts` with a passkey in software.

## Not covered

- Face ID on a real iPhone: tried once (2026-11-27, above) with the Claude app only. Not tried: removing a phone, ChatGPT's in-app browser, a second phone, Safari with VoiceOver.

- Real Tailscale beyond the run above: the Tailscale Mac app (its system extension crashed on this Mac with a version
  mismatch, so the run used `tailscaled`); whether Tailscale keeps the Host header (handled either way); whether it
  removes a foreground address when its command is killed (believed so; the "still listed, turn off by name" path covers
  the other case); whether a foreground address survives a reboot.
- The end time (2026-11-18) was tried only against the stand-in Tailscale and moved clocks: not with a real phone, a real Tailscale or a real Mac going to sleep, and its buttons (extend, the closing state, the start choice) were tested over HTTP and their page script only parsed, not clicked in a browser. A manual **Stop** that cannot be confirmed still shows Off with the existing "could not confirm" note.
- Whether ChatGPT completes this sign-in over Funnel, from its phone app or the web; ChatGPT Plus. (The Claude app on a real
  iPhone did, 2026-11-18, above.)
- From the same Mac, the self-test may reach the address over the tailnet rather than through the public relay: "Ready"
  proves Tailscale's sharing and certificate, not public reachability. On 2026-11-05, with `tailscaled` in userspace mode,
  the hand check above went through the public relay; with the Tailscale Mac app it may not. The trial's phone check
  covers that.
- Strangers can no longer use up the owner's wrong-passphrase count (the pairing code comes first, control 198). They can still send wrong codes: after ten the window takes one try every five seconds (about 180 tries in 15 minutes against 10^8, under two in a million), so they cannot find the code or shut the window for good, but one who keeps sending a wrong try every few seconds can keep the owner from pairing while they do (the pace is shared, and a first-time phone cannot be told apart from a stranger: `tests/phone-window-throttle.test.ts`, the risk list).
- The App Store and Standalone Tailscale apps (Funnel needs the open-source tailscaled, per the research report).
- A real `~/Shrugbit/bin/shrugbit serve` process with phone mode on (the tests run the server in-process; the command line was run as its own process).

## The one-day trial: what the person does

On the Mac (Terminal), once:

1. `brew install tailscale` then `sudo brew services start tailscale` (the open-source version: Funnel needs it on macOS).
2. `sudo tailscale up --operator=$USER` and sign in in the browser page it opens (this also lets Shrugbit run Funnel without sudo).
3. In the Tailscale admin console (login.tailscale.com): DNS, turn on **MagicDNS** and **HTTPS Certificates**; Access
   controls, make sure the policy gives this Mac the **funnel** node attribute (new tailnets have it); Machines, rename this
   Mac to a name that says nothing about you (for example `shrugbit-k3f9q2`), or `tailscale set --hostname=shrugbit-k3f9q2`.

In Shrugbit:

4. Open the practice vault; on its Vault page turn on encryption with a passphrase of four unrelated words.
5. Show more, Phone: type that passphrase, **Turn on phone access**, wait for **Ready** (the first time can take a few
   minutes while Tailscale gets the certificate). On the phone, with Wi-Fi off, open
   `https://<name>.ts.net/.well-known/oauth-protected-resource`: it should show a few lines of text; `https://<name>.ts.net/` should show nothing.
6. Press **Allow a new connection**, then within 15 minutes:
   - **Claude** (phone app or claude.ai): Settings, Connectors, Add custom connector, paste the connector address, Add, Connect.
   - **ChatGPT** (web; needs a plan with developer mode): Settings, Apps and Connectors, Advanced settings, Developer mode on;
     Create, paste the connector address, authentication OAuth, Create.
   - On the Shrugbit page that opens: pick what it may read, type the pairing code shown on your Mac and the passphrase, **Allow**. Press **Allow a new connection**
     again before the second app.
7. Ask each app something only the practice vault knows. At the end: **Stop phone access** if its end time has not come yet, and in Claude and ChatGPT remove the connector.

Nothing real is used in the trial: the vault is the practice vault with sample notes, so no real note, password or private fact is on the Mac or can reach the phone or the two apps. Only the Tailscale account and the two AI accounts are yours, and the Tailscale name says nothing about you.
