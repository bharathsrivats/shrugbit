/**
 * The Phone page (behind "Advanced"), and the two plain pages the internet side shows (2026-10-27). The page turns phone
 * mode on and off (src/phone/controller.ts), shows each check as it runs, the connector address with a copy button once
 * everything passed, the "Allow a new connection" button with its 15-minute countdown, and the keep-awake switch.
 */
import { day, esc, page, when } from './layout.js';
import { here, onServer } from './where.js';
import type { PhoneView } from '../phone/controller.js';
import { endsText } from '../phone/end-time.js';
import { qrSvg } from './qr.js';

export interface PhonePageView {
  /** Null when this Shrugbit cannot offer phone access, with the reason in words. */
  phone: PhoneView | null;
  unavailable?: string;
  workspace: string | null;
  practice: boolean;
  /** Touch ID is on for this Mac: adding or removing a phone's Face ID asks for a finger; otherwise for the passphrase. */
  fingerOnMac?: boolean;
}

const PILL: Record<PhoneView['state'], [string, string]> = {
  off: ['Off', 'pill-plain'],
  starting: ['Starting', 'pill-warn'],
  ready: ['Ready', 'pill-ok'],
  'not-ready': ['Not ready', 'pill-bad'],
};

function steps(v: PhoneView): string {
  const mark = (ok: boolean | null) => (ok === true ? '<span class="pill pill-ok">ok</span>' : ok === false ? '<span class="pill pill-bad">no</span>' : '<span class="pill pill-plain">...</span>');
  return `<ul class="phone-steps" id="steps">${v.steps.map(s => `<li data-step="${esc(s.id)}" data-ok="${s.ok === null ? '' : String(s.ok)}">${mark(s.ok)} <span>${esc(s.label)}${s.detail ? `<br><span class="hint">${esc(s.detail)}</span>` : ''}</span></li>`).join('')}</ul>`;
}

/** The Mac's half of Face ID on the phone: add a phone (the person proves it is them here), see and remove the phones added. */
function faceIdCard(v: PhonePageView, p: PhoneView): string {
  const f = p.faceid;
  if (p.state !== 'ready' && !f.passkeys.length) return '';
  const proof = v.fingerOnMac ? '<p class="hint">Touch ID will ask for your finger.</p>' : '<label class="field" for="faceid-secret"><span>Your vault passphrase <em>to prove it is you on this Mac</em></span><input type="password" id="faceid-secret" autocomplete="current-password"></label>';
  const list = f.passkeys.map(k => `<div class="row" data-faceid="${esc(k.id)}"><b>${esc(k.name)}</b><span class="hint" style="margin:0">added ${day(k.created)}${k.lastUsed ? `, last used ${day(k.lastUsed)}` : ', not used yet'}${k.stale ? '. Made for an earlier address of this Mac: it cannot be used now. Remove it and add the phone again.' : ''}</span><button type="button" class="link" data-action="faceid-remove" data-id="${esc(k.id)}">Remove</button></div>`).join('');
  const action = !f.readable
    ? '<p class="notice" role="alert">Shrugbit cannot read its list of phones with Face ID (the file beside the vault is damaged), so none can be used or added. Restore that file from a backup or remove it.</p>'
    : f.enrolling
      ? `<div id="faceid-code" data-until="${esc(f.enrolling.until)}"><p>Setting up <b>${esc(f.enrolling.name)}</b>. On that phone, open Safari at <code class="token">${esc((p.url ?? '') + '/oauth/faceid/enroll')}</code> and type this setup code: <code class="token" id="faceid-until" data-until="${esc(f.enrolling.until)}">${esc(f.enrolling.code)}</code></p><p class="hint">Good for 5 minutes, for one phone.</p><div class="row"><button type="button" data-action="faceid-cancel">Cancel</button></div></div>`
      : p.state !== 'ready' ? '<p class="hint">Turn phone access on to add a phone.</p>' : `<form id="faceid-add" class="stack-form"><label class="field" for="faceid-name"><span>Name for this phone</span><input type="text" id="faceid-name" maxlength="40" value="My iPhone"></label><div class="row"><button class="primary" type="submit" id="faceid-go">Add Face ID for a phone</button></div></form>`;
  const needProof = f.readable && !f.enrolling && (p.state === 'ready' || f.passkeys.length > 0);
  return `<div class="card" id="faceid-card">
  <h2>Face ID on your phone</h2>
  <p class="hint adv">Approve a new app with Face ID instead of typing your passphrase. You still type the pairing code. The passkey is made on your phone for this Mac's address only, and only you, here, can add or remove one.</p>
  ${list || '<p class="muted">No phone has Face ID yet.</p>'}
  ${needProof ? proof : ''}
  ${action}
</div>`;
}

/**
 * The QR of the connector address, exactly as the page shows it in text and nothing else (2026-11-21, IMP-QR; the PM's decision: the
 * long address is what is hard to type into the AI app, the short pairing code is easy). No code, no new destination. The address is
 * written under it. Empty when there is no address or it does not fit.
 */
export function pairingQr(connector: string | null | undefined): string {
  const svg = connector ? qrSvg(connector, { px: 200, label: 'QR code of the connector address shown above' }) : null;
  if (!connector || !svg) return '';
  return `<div class="row qr-row mt-3" id="addr-qr"><div class="qr-tile">${svg}</div><div class="grow"><b>Scan to put this address on your phone, then paste it into your AI app</b></div></div>`;
}

export function renderPhone(v: PhonePageView, nonce: string, nowMs: number = Date.now()): string {
  const intro = `
<div class="page-head"><div>
<h1><span class="adv">Use Shrugbit from your phone</span><span class="basic">Phone</span></h1>
<p class="lead basic">Reach this Shrugbit from your phone. It gets a public address; apps read only what you approve.</p>
${onServer()
  ? '<p class="lead adv">This Shrugbit runs on your server, which phone apps already reach at its own address; phone access through Tailscale is for a Shrugbit on a Mac. An app reads only what you approve, through the same gate as every other app.</p>'
  : '<p class="lead adv">Reach this Shrugbit from Claude or ChatGPT on your phone, with no server to rent. Tailscale Funnel gives this Mac a public address and carries the traffic still locked: it is unlocked only here, on this Mac. An app reads only what you approve, through the same gate as every other app.</p>'}
</div></div>`;
  if (!v.phone) {
    return page({ title: 'Phone', tab: 'phone', nonce, body: `${intro}<div class="card"><h2>Not available here</h2><p>${esc(v.unavailable ?? 'Phone access is not available in this Shrugbit.')}</p></div>` });
  }
  const p = v.phone;
  const [label, cls] = PILL[p.state];
  const ws = v.workspace ?? 'Personal';
  const problem = p.problem ? `
  <div class="notice" id="problem" role="alert"><b>${esc(p.problem.message)}</b>${p.problem.fix ? `<br>What to do: ${esc(p.problem.fix)}` : ''}${p.problem.link ? `<br><a href="${esc(p.problem.link)}" target="_blank" rel="noopener noreferrer">${esc(p.problem.link)}</a>` : ''}</div>` : '';
  const note = p.note ? `<p class="hint" id="note">${esc(p.note)}</p>` : '';
  const startForm = `
  <form id="start-form" class="stack-form">
    ${p.passphraseNeeded ? `<label class="field" for="pass"><span>Your vault passphrase <em>it is what you will type on your phone to approve an app; Shrugbit checks it is strong enough for the internet</em></span>
      <input type="password" id="pass" autocomplete="current-password" required></label>` : ''}
    <label class="field" for="duration"><span>Turn phone access off by itself after <em>it stops at that time even if you forget; you can keep it on longer from this page</em></span>
      <select id="duration" name="duration">
        <option value="1h" selected>1 hour</option>
        <option value="4h">4 hours</option>
        <option value="8h">8 hours</option>
        <option value="24h">24 hours</option>
        <option value="never">Until I stop it (it stays on until you press Stop)</option>
      </select></label>
    <div class="row"><button class="primary" type="submit" id="start">${p.state === 'not-ready' ? 'Try again' : 'Turn on phone access'}</button>${p.state === 'not-ready' ? '<button type="button" data-action="stop">Stop</button>' : ''}</div>
  </form>`;
  let body = '';
  if (p.closing) body = `<p id="closing">The end time came. Shrugbit is closing the address and checking with Tailscale that it is closed. This page shows Off only when that is confirmed.</p>`;
  else if (p.state === 'off' || p.state === 'not-ready') body = startForm;
  else if (p.state === 'starting') body = `<p id="progress">Turning on. The first time takes up to a few minutes while Tailscale gets this Mac's certificate.</p><div class="row"><button type="button" data-action="stop">Stop</button></div>`;
  else {
    const w = p.window;
    body = `
  <p class="m-0">Connector address, for Claude or ChatGPT:</p>
  <div class="row"><code class="token grow" id="addr">${esc(p.connector)}</code><button type="button" data-action="copy" id="copy">Copy</button></div>
  ${pairingQr(p.connector)}
  <div class="row mt-4" id="window" data-open="${w.open ? '1' : '0'}"${w.until ? ` data-until="${esc(w.until)}"` : ''}>
    <b>New connections:</b>
    ${w.open
    ? `<span id="win-text">open for <span id="countdown">15:00</span> more, until one app connects. Pairing code to type on your phone: <code class="token" id="pair-code">${esc(w.code ?? '')}</code></span><button type="button" data-action="close-window">Close now</button>`
    : `<span id="win-text">closed${w.closedBecause === 'used' ? ' (an app just connected)' : w.closedBecause === 'expired' ? ' (15 minutes passed)' : ''}</span><button type="button" data-action="allow" id="allow">Allow a new connection</button>`}
  </div>
  ${p.ends ? `<div class="row mt-4" id="ends"${p.ends.at ? ` data-until="${esc(p.ends.at)}"` : ' data-never="1"'}>${p.ends.at
    ? `<b id="ends-text">Phone access ends at ${esc(endsText(Date.parse(p.ends.at), nowMs))}.</b><button type="button" data-action="extend" id="extend">Keep it on 1 more hour</button>`
    : '<b id="ends-text">Phone access stays on until you stop it.</b>'}</div>` : ''}
  <p class="hint">Connections you approved keep working. A new one can start only within 15 minutes of pressing the button, and the door closes again after one app connects.</p>
  ${p.keepAwake.available ? `<label class="switch mt-2"><input type="checkbox" id="awake"${p.keepAwake.on ? ' checked' : ''}><span></span><span class="sw-text">Keep this Mac awake while phone access is on. Closing the lid still puts it to sleep.</span></label>` : ''}
  <div class="row mt-4"><button type="button" class="primary" data-action="stop" id="stop">Stop phone access</button>${p.since ? `<span class="hint">On since ${when(p.since, false)}</span>` : ''}</div>`;
  }
  const html = `${intro}
<div class="card" id="phone-card" data-state="${esc(p.state)}"${p.closing ? ' data-closing="1"' : ''}>
  <h2>Phone access: <span class="pill ${cls}" id="state">${label}</span></h2>
  ${note}${problem}
  ${body}
  <details class="explain"${p.state === 'off' ? '' : ' open'}><summary>The checks before "Ready"</summary>${steps(p)}</details>
</div>

${faceIdCard(v, p)}

<div class="card adv" id="connect-how">
  <h2>Connect Claude or ChatGPT</h2>
  <ol class="phone-how">
    <li>Turn phone access on above, then press <b>Allow a new connection</b>.</li>
    <li><b>Claude</b> (the app or claude.ai): Settings, Connectors, Add custom connector. Paste the connector address and press Add, then Connect.</li>
    <li><b>ChatGPT</b>: Settings, Apps and Connectors, Advanced settings, turn on Developer mode. Then Create, paste the connector address, and choose OAuth.</li>
    <li>A page from your Shrugbit opens. Choose what the app may read, type your vault passphrase, and press Allow. The connection then shows on the Share page, where you can narrow or revoke it.</li>
    <li>When you ask the Claude app about yourself, name Shrugbit in the question, and allow the tool when it asks.</li>
  </ol>
</div>

<div class="card">
  <h2>What the internet can reach</h2>
  <ul class="phone-how">
    <li>Only Shrugbit's phone door: the two sign-in documents, the approval page (only while you allow a new connection), the calls that register an app, hand an approved app its tokens and sign it out, the Face ID set-up page (it looks the same to anyone; adding a phone needs the code shown on this Mac), the page for approving one app's ask on the phone (only with a link this Mac made for that ask, and only if you turned it on here), and the addresses approved apps use (one shared address, and one for each lane).</li>
    <li>Through those addresses an app reads, and can also write what its connection allows: its own notebook about you, notes it suggests (they wait for your review), and requests for more access or for a proof.</li>
    <li>Every other page of Shrugbit, every setting and your notes answer "not found" there. Shrugbit checks this through the public address before it says Ready.</li>
    <li>Tailscale carries the traffic locked: it sees when this Mac is online and how much passes, not what. Claude or ChatGPT read what you approve, under their own rules.</li>
    <li>Approving takes your vault passphrase, or Face ID if you added it above (the pairing code is still needed). After 10 wrong tries, approving pauses for 15 minutes; wrong tries never lock you out of Shrugbit on this Mac.</li>
    <li>Stop, locking Shrugbit, Lock everything and quitting Shrugbit close the address at once, and so does the end time you chose when you turned it on (1 hour unless you picked another). It works only while this Mac is awake and online.</li>
    <li>This serves one workspace: <b>${esc(ws)}</b>${v.practice ? ' (made-up notes, for trying this out)' : ''}. Your other workspaces stay on this Mac only.</li>
  </ul>
</div>`;
  const script = `
const card = document.getElementById('phone-card');
const form = document.getElementById('start-form');
if (form) form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const pass = document.getElementById('pass');
  const btn = document.getElementById('start');
  btn.disabled = true; btn.textContent = 'Turning on...';
  const dur = document.getElementById('duration');
  try { await api('/api/phone/start', Object.assign(pass ? { passphrase: pass.value } : {}, dur ? { duration: dur.value } : {})); location.reload(); }
  catch (err) { toast(err.message, true); btn.disabled = false; btn.textContent = 'Turn on phone access'; if (pass) pass.select(); }
});
handlers.stop = async (el) => { el.disabled = true; await api('/api/phone/stop', {}); location.reload(); };
handlers.extend = async (el) => {
  el.disabled = true;
  try { await api('/api/phone/extend', {}); location.reload(); }
  catch (err) { toast(err.message, true); el.disabled = false; }
};
handlers.allow = async (el) => { el.disabled = true; await api('/api/phone/allow', {}); location.reload(); };
handlers['close-window'] = async (el) => { el.disabled = true; await api('/api/phone/close', {}); location.reload(); };
handlers.copy = async (el) => {
  const addr = document.getElementById('addr').textContent;
  try {
    if (!navigator.clipboard || !navigator.clipboard.writeText) throw new Error('no clipboard');
    await navigator.clipboard.writeText(addr);
    el.textContent = 'Copied'; setTimeout(() => { el.textContent = 'Copy'; }, 2500);
    toast('Copied the connector address. Paste it in Claude or ChatGPT.');
  } catch (err) {
    const r = document.createRange(); r.selectNodeContents(document.getElementById('addr'));
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    toast('This browser did not let Shrugbit copy. The address is selected: press Command+C to copy it.', 'note');
  }
};
const fid = document.getElementById('faceid-add');
if (fid) fid.addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('faceid-go');
  const sec = document.getElementById('faceid-secret');
  btn.disabled = true;
  try { await api('/api/phone/faceid/enroll', Object.assign({ name: document.getElementById('faceid-name').value }, sec ? { secret: sec.value } : {})); location.reload(); }
  catch (err) { toast(err.message, true); btn.disabled = false; if (sec) sec.select(); }
});
handlers['faceid-cancel'] = async (el) => { el.disabled = true; await api('/api/phone/faceid/cancel', {}); location.reload(); };
handlers['faceid-remove'] = async (el) => {
  const sec = document.getElementById('faceid-secret');
  el.disabled = true;
  try { await api('/api/phone/faceid/remove', Object.assign({ id: el.dataset.id }, sec ? { secret: sec.value } : {})); location.reload(); }
  catch (err) { toast(err.message, true); el.disabled = false; }
};
const fidEnd = document.getElementById('faceid-until');
if (fidEnd) { const endAt = Date.parse(fidEnd.dataset.until); const w = setInterval(() => { if (Date.now() >= endAt) { clearInterval(w); location.reload(); } }, 2000); }
const awake = document.getElementById('awake');
if (awake) awake.addEventListener('change', async () => {
  try { await api('/api/phone/keep-awake', { on: awake.checked }); toast(awake.checked ? 'This Mac stays awake while phone access is on.' : 'This Mac may sleep again.'); }
  catch (err) { awake.checked = !awake.checked; toast(err.message, true); }
});
const win = document.getElementById('window');
if (win && win.dataset.until) {
  const end = Date.parse(win.dataset.until);
  const tick = () => {
    const left = Math.max(0, Math.round((end - Date.now()) / 1000));
    const c = document.getElementById('countdown');
    if (c) c.textContent = Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0');
    if (left <= 0) location.reload();
  };
  tick(); setInterval(tick, 1000);
}
// At the end time the page reloads to show what happened; while Shrugbit closes the address it asks again until Tailscale is confirmed closed.
const ends = document.getElementById('ends');
if (ends && ends.dataset.until) {
  const endAt = Date.parse(ends.dataset.until);
  const watch = setInterval(() => { if (Date.now() >= endAt) { clearInterval(watch); location.reload(); } }, 5000);
}
if (card.dataset.closing === '1') {
  const again = async () => {
    try { const v = await api('/api/phone/status', {}); if (!v.closing) { location.reload(); return; } } catch (err) { /* ask again */ }
    setTimeout(again, 2000);
  };
  setTimeout(again, 1500);
}
// While it turns on, the checks tick as they pass; the page reloads once it is Ready or not.
if (card.dataset.state === 'starting') {
  const poll = async () => {
    try {
      const v = await api('/api/phone/status', {});
      if (v.state !== 'starting') { location.reload(); return; }
      const list = document.getElementById('steps');
      for (const s of v.steps) {
        const li = list.querySelector('[data-step="' + s.id + '"]');
        if (!li) continue;
        li.dataset.ok = s.ok === null ? '' : String(s.ok);
        li.querySelector('.pill').className = 'pill ' + (s.ok === true ? 'pill-ok' : s.ok === false ? 'pill-bad' : 'pill-plain');
        li.querySelector('.pill').textContent = s.ok === true ? 'ok' : s.ok === false ? 'no' : '...';
        const d = s.detail ? '<br><span class="hint">' + esc(s.detail) + '</span>' : '';
        li.querySelector('span:not(.pill)').innerHTML = esc(s.label) + d;
      }
    } catch (err) { /* the next poll tries again */ }
    setTimeout(poll, 1000);
  };
  setTimeout(poll, 800);
}`;
  return page({ title: 'Phone', tab: 'phone', nonce, body: `<style>.phone-steps{list-style:none;display:grid;gap:0.45rem;margin-top:0.6rem}.phone-steps li{display:flex;gap:0.5rem;align-items:flex-start;font-size: var(--t-14); line-height: var(--lh-14)}.phone-how{padding-left:1.2rem;display:grid;gap:0.35rem;font-size: var(--t-14); line-height: var(--lh-14)}#addr{font-size: var(--t-14); line-height: var(--lh-14)}.qr-row{align-items:flex-start}.qr-tile{background:var(--card2);border-radius:var(--r-lg);padding:var(--s-3)}#phone-card .explain{margin-top:var(--s-4)}</style>${html}`, script });
}

/** The internet side, when no approval can start: new connections are closed, or the vault is locked on its Mac. */
export function renderPublicClosed(why: 'closed' | 'locked', nonce: string): string {
  const body = why === 'locked'
    ? '<h1>Shrugbit is locked</h1><div class="card"><p>This Shrugbit is locked on its Mac, so no app can connect or read anything here. Its owner opens it there.</p></div>'
    : `<h1>New connections are closed</h1><div class="card"><p>To connect an app, open Shrugbit on your Mac, go to <b>Phone</b>, and press <b>Allow a new connection</b>. Then start connecting again within 15 minutes.</p><p class="hint">Apps you approved before keep working. Nothing was shared.</p></div>`;
  return page({ title: why === 'locked' ? 'Locked' : 'Closed', tab: 'phone', nonce, body, bare: true });
}

/** Browser-side helpers for passkeys (the same two the Vault page uses), kept in one place for the phone's two Face ID pages. */
export const PASSKEY_JS = `
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));`;

/**
 * The page on the phone where Face ID is set up (phone mode, 2026-11-20). Reached at the public address with the setup code the Mac shows
 * while the person is at it; with no setup waiting it only says where to start.
 */
/**
 * `name: null` (the phone door, night audit A-2/A-4 2026-11-27): one page for every stranger, whether or not a setup waits, with no
 * phone name; the name the person typed on the Mac is shown only after the setup code is accepted (the begin step returns it).
 */
export function renderFaceIdEnroll(waiting: { name: string | null } | null | false, nonce: string): string {
  const body = waiting
    ? `<h1>Set up Face ID for this phone</h1>
<div class="card">
  <p class="lead">${waiting.name === null ? 'To add Face ID for this phone, press <b>Add Face ID for a phone</b> on the Phone page of Shrugbit on your Mac. Type the setup code it shows, then press the button and look at your phone.' : `Your Mac is waiting to add Face ID for <b>${esc(waiting.name)}</b>. Type the setup code from the Phone page on your Mac, then press the button and look at your phone.`}</p>
  <form id="enroll" class="stack-form">
    <label class="field" for="code"><span>Setup code <em>(shown on your Mac; good for 5 minutes)</em></span>
    <input type="text" id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="9" required></label>
    <div class="row"><button class="primary" type="submit" id="go">Set up Face ID</button></div>
  </form>
  <p class="hint" id="for" hidden></p>
  <p class="hint" id="done" hidden>Face ID is set up. You can close this page. When you approve an app here, press <b>Approve with Face ID</b>; typing your passphrase still works.</p>
</div>
<p class="hint">This makes a passkey on this phone that only works for this Mac's address. It replaces typing your passphrase when you approve an app; the pairing code is still needed.</p>`
    : `<h1>Nothing to set up</h1><div class="card"><p>To add Face ID for this phone, open Shrugbit on your Mac, go to <b>Phone</b>, and press <b>Add Face ID for a phone</b>. Then open this page again within 5 minutes.</p><p class="hint">Nothing was changed.</p></div>`;
  const script = waiting ? `${PASSKEY_JS}
document.getElementById('enroll').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('go');
  btn.disabled = true;
  try {
    if (!window.PublicKeyCredential) throw new Error('This browser has no passkeys. Use Safari on your iPhone.');
    const code = document.getElementById('code').value;
    const o = await api('/oauth/faceid/enroll/begin', { code });
    const f = document.getElementById('for'); f.textContent = 'Adding Face ID for ' + o.name + '.'; f.hidden = false;
    const made = await navigator.credentials.create({ publicKey: { challenge: unb64u(o.challenge), rp: { id: o.rpId, name: o.rpName }, user: { id: unb64u(o.userId), name: o.name, displayName: o.name }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -8 }], authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' }, excludeCredentials: o.exclude.map(id => ({ type: 'public-key', id: unb64u(id) })), attestation: 'none', timeout: 60000 } });
    await api('/oauth/faceid/enroll/finish', { code, challenge: o.challenge, attestationObject: b64u(made.response.attestationObject), clientDataJSON: b64u(made.response.clientDataJSON) });
    document.getElementById('enroll').hidden = true;
    document.getElementById('done').hidden = false;
  } catch (err) { toast(err.message, true); btn.disabled = false; }
});` : undefined;
  return page({ title: 'Face ID', tab: 'phone', nonce, body: `<style>.stack-form{display:grid;gap:0.4rem;margin-top:0.8rem}.stack-form input[type=text]{font-size:var(--t-16)}.stack-form button{min-height:44px}</style>${body}`, script, bare: true });
}

/**
 * The phone page for one app's ask (EXPERIMENTAL, src/phone/ask-link.ts; not tried on a real phone). It says in plain words what would
 * open, for how long, and the app's reason as its own words, and offers Face ID only. No passphrase is ever asked for here.
 */
export function renderAskLink(v: { vendor: string; areaWords: string; days: number; reason: string; warning?: string | null; until: string } | null, nonce: string): string {
  const body = v
    ? `<h1>An app asks to see more</h1>
<div class="card">
  <p class="lead"><b>${esc(v.vendor)}</b> asks to read your <b>${esc(v.areaWords)}</b> notes for <b>${v.days} day${v.days === 1 ? '' : 's'}</b>. If you approve, it can read them until the end date Shrugbit sets, then it stops.</p>
  ${v.reason ? `<p>What the app says: <i>${esc(v.reason)}</i></p>` : ''}
  ${v.warning ? `<p class="warn" role="alert"><b>Careful:</b> ${esc(v.warning)}</p>` : ''}
  <p class="hint">Nothing else opens: not your locked areas, not your secrets, not your Iron Chest. This link works once and ends at ${esc(v.until)}. To say no, close this page; you can answer on your Mac too.</p>
  <div class="row"><button class="primary" type="button" id="go">Approve with Face ID</button></div>
  <p class="hint" id="done" hidden></p>
</div>`
    : `<h1>This link does not work</h1><div class="card"><p>It was used, it is older than 10 minutes, or phone access was stopped. Nothing was opened. Open Shrugbit on your Mac to see what is waiting.</p></div>`;
  const script = v ? `${PASSKEY_JS}
const t = new URLSearchParams(location.search).get('t') || '';
document.getElementById('go').addEventListener('click', async (e) => {
  const btn = e.currentTarget; btn.disabled = true;
  try {
    if (!window.PublicKeyCredential) throw new Error('This browser has no passkeys. Use Safari on your iPhone.');
    const o = await api('/oauth/ask/begin', { t });
    const a = await navigator.credentials.get({ publicKey: { challenge: unb64u(o.challenge), rpId: o.rpId, userVerification: 'required', timeout: 60000, allowCredentials: o.allow.map(id => ({ type: 'public-key', id: unb64u(id) })) } });
    const r = await api('/oauth/ask/decide', { t, faceid: { id: b64u(a.rawId), challenge: o.challenge, authenticatorData: b64u(a.response.authenticatorData), clientDataJSON: b64u(a.response.clientDataJSON), signature: b64u(a.response.signature) } });
    btn.hidden = true; const d = document.getElementById('done'); d.textContent = r.message; d.hidden = false;
  } catch (err) { toast(err.message, true); }
});` : undefined;
  return page({ title: 'Approve an ask', tab: 'phone', nonce, body: `<style>.card p,.card b{overflow-wrap:anywhere}.row button{min-height:44px}</style>${body}`, script, bare: true });
}
