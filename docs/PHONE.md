# Phone access

Experimental. The Claude app and ChatGPT on a phone connect from their own servers, so they cannot reach a Shrugbit that listens only on your Mac. Phone access opens one narrow door to your Mac through Tailscale Funnel, for a set time. The phone is a remote for the Mac: the Mac must be on. You need Tailscale installed and signed in on the Mac; Shrugbit never installs it for you.

## What you do

- On the Mac, open Shrugbit, Phone. Type the vault passphrase, choose how long phone access stays on (one hour unless you pick another, up to "Until I stop it") and press **Turn on phone access**. Or from Terminal: `~/Shrugbit/bin/shrugbit phone start`.
- Shrugbit checks that Tailscale is installed and signed in, that the address does not carry your Mac's or account's name, that nothing else is shared on the internet port, that Funnel shares only Shrugbit's phone door, and that a request through the public address works. Only then does the page say **Ready** and show the connector address with a Copy button and the time access will end.
- Press **Allow a new connection**. For fifteen minutes, one new app may connect. The Mac shows an eight-digit pairing code. It is shown only on the Mac.
- In the AI app, add the connector address (Claude: Settings, Connectors, Add custom connector; ChatGPT: Settings, Apps and Connectors, Advanced settings, Developer mode, then Create, paste the address and choose OAuth). A page from your own Shrugbit opens. Choose what the app may read, type the pairing code, type the vault passphrase (or use Face ID if you set it up), and press **Allow**. The window closes at once.
- Each app registers on its own. If an app says it could not register, the window had closed: press **Allow a new connection** again.
- Phone access turns itself off at the time you chose. You can extend it or stop it from the Phone page, or with `~/Shrugbit/bin/shrugbit phone extend` and `~/Shrugbit/bin/shrugbit phone stop`.

## Face ID instead of the passphrase (experimental)

On the Phone page, add Face ID for a phone: prove it is you, then open the setup address on that phone, type the setup code and look at the phone. After that the approval page has **Approve with Face ID**. The passphrase still works and is the fallback.

An app connected through phone access can also ask to see more. With the experimental ask-approval switch on, it is handed a single-use link that opens a page on your phone where Face ID approves that one ask. Locked areas, secrets and the Iron Chest cannot be granted this way. While the switch is off, those addresses answer 404.

## What the internet can reach

A second listener, on this computer only, that Tailscale forwards to. TLS ends on the Mac, so Tailscale's relays carry only ciphertext. The listener answers exactly these addresses.

| Address | Method | When it answers |
|---|---|---|
| `/.well-known/oauth-protected-resource`, `/.well-known/oauth-protected-resource/mcp` | GET | Always. Says where to sign in. |
| `/.well-known/oauth-authorization-server` | GET | Always. Says how to sign in. |
| `/oauth/register` | POST | Only within 15 minutes of "Allow a new connection". |
| `/oauth/authorize` | GET | Only within the 15 minutes, for a registered app. The page names none of your other connections. |
| `/oauth/authorize/decide` | POST | Only within the 15 minutes, from that page's own origin, with the vault passphrase or a Face ID answer. |
| `/oauth/faceid/enroll` | GET | The same page to anyone, whether or not a setup waits, with no phone name. |
| `/oauth/faceid/enroll/begin`, `/oauth/faceid/enroll/finish` | POST | Only while a setup code shown on the Mac is waiting (5 minutes), from that page's own origin, with that code. |
| `/oauth/faceid/begin` | POST | Only within the 15 minutes, from that page's own origin, for a registered request. |
| `/oauth/ask` (page), `/oauth/ask/begin`, `/oauth/ask/decide` | GET, POST | Only with a live ask link: the experimental switch on, made for one ask, good once, for 10 minutes. |
| `/oauth/token`, `/oauth/revoke` | POST | Always. Approved apps renew their tokens. |
| `/mcp` | any | Only with an OAuth token issued for this address. |

Everything else answers 404 with an empty body: every page of the app, every `/api` call, the setup pages, the browser-key `/open` link (even with the right key), static files, and lookalikes (`/mcp/`, `/MCP`, `/mcpx`, `/.well-known/openid-configuration`, `..` tricks).

The listener (`src/phone/public-entry.ts`) is not the app with a filter in front: it knows only the addresses above and, for a connection made as several lanes, each lane's own address and sign-in document, every one named exactly in its `PUBLIC_ROUTES` list (32 in all, counting the lane addresses).

### What a stranger who finds the address can and cannot do

- **Registering leaves nothing behind.** `/oauth/register` stores nothing: the app gets a client id signed with that window's key, which stops working when the window ends. An app is saved only when you approve it with the pairing code and the passphrase or Face ID. A stranger's registrations use up no count.
- **Face ID gives nothing away.** The approval page is the same whether or not a phone has Face ID: the button is on the page even when no phone has been added (it then fails, and the passphrase still works). `/oauth/faceid/begin` gives the same answer whether or not a phone has Face ID, and never names a phone's passkey. It stores nothing, because the challenge is signed, not kept.
- **Setting up Face ID needs the code on the Mac.** A wrong code and no waiting setup get the same refusal. The one exception: the fifth wrong code while a setup waits cancels that setup and says so. A phone's name comes back only after the right code.
- **A dead ask link looks like nothing.** A link that does not work, or a request without one, answers 404 with an empty body whether the switch is on or off. A POST from another origin is refused before its body is read, and a body is waited for at most 5 seconds.
- **One thing does show.** When the vault is locked it answers 503 on the listed addresses, so a visitor can tell the vault is locked.
- **Known limit: delay.** At most 600 registration requests a minute and at most 600 Face ID begins a minute are let through for the door as a whole. Someone who keeps more than ten a second arriving can delay your app's registration or Face ID while they keep it up. It clears a minute after they stop, and the passphrase still works throughout.

## Controls

- New connections only while you allow them, through a window closed by one approval, a lock or Stop.
- A pairing code first. It is checked before the passphrase. After ten wrong codes the window stays open but takes one try at a time at a slow pace, so a stranger who found the address cannot shut the window or guess the code in practice.
- Registered apps only. The door fetches no address an app names, so a stranger cannot make your Mac fetch a page of their choosing.
- Only OAuth keys issued for this address reach `/mcp`. A key made for an app on the Mac is refused from the internet.
- The passphrase is checked without unlocking the vault, so a phone cannot undo "Pause all apps and lock".
- A strong passphrase is required to turn phone access on.
- The address must not name you. Certificates are published in public logs, so Shrugbit refuses an address that carries your Mac's or account's name.
- Phone access is ready only after a check through the public address.
- Pages served to the internet carry no app navigation, no status line and no workspace name.

## Limits

- The Mac must be on and awake. An option keeps it awake while phone access is on.
- A VPN or DNS filter on the Mac can stop Shrugbit from reaching its own public address. Turn it off while you turn phone access on.
- Not covered by the project's checks: ChatGPT through phone access, a second phone, and approving an app's request for more areas with Face ID on a real phone.
- For reading while the Mac is off, see standby in the [specification](SPEC.md). For everything else Shrugbit does not do, see [Limits](LIMITS.md).
