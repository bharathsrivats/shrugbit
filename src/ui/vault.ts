import { advancedSwitch, day, esc, moreMenu, page, when } from './layout.js';
import { here, onServer } from './where.js';
import { encryptForm, RECOVERY_CSS, RECOVERY_JS } from './encrypt.js';
import type { DeviceCheck } from '../secure/device-check.js';
import { protectionWords, type VaultStatus } from '../secure/vault-fs.js';

export interface VaultView {
  status: VaultStatus;
  keychainAvailable: boolean;
  /** The practice vault: it never offers the Keychain, and says why rather than "No Keychain on this computer". */
  practice?: boolean;
  notes: number;
  busy: boolean;
  /** Who holds the keys (secure/custody.ts). */
  custody?: { onServer: boolean; leaseHours: number | null; ends: number | null; passkeys: Array<{ id: string; name: string; created: string }>; panicSet: boolean; touchId?: { offered: boolean; fingerprint: boolean; on: boolean }; closeOnSleep?: boolean; silentOpen?: boolean };
  /** How safe this Mac is (secure/device-check.ts); on a server, none. */
  checks?: DeviceCheck[] | null;
  /** The encryption form leads with Touch ID where this Mac has it. */
  touchIdOffered?: boolean;
  /** Every workspace on this computer, and the one this window serves (null: Personal). */
  workspaces?: Array<{ name: string; color: string; port: number; default?: boolean; link?: string }>;
  current?: string | null;
}

const METHOD_LABEL: Record<string, string> = { keychain: "this Mac's Keychain", passphrase: 'your passphrase', recovery: 'your recovery key', touchid: 'Touch ID', passkey: 'a passkey' };

export function renderUnlock(status: VaultStatus, nonce: string, o: { touchId?: boolean } = {}): string {
  // Encrypted, but vault.json (how to unlock) is missing or damaged: no passphrase can help until it is restored.
  if (!status.methods.length) return page({
    title: 'Locked', tab: 'vault', nonce, sideLock: false,
    body: `
<h1>Shrugbit cannot open this vault</h1>
<p class="lead">Its files are encrypted, but vault.json, the file that says how to unlock them, is ${status.id === 'missing' ? 'missing' : 'damaged'}. Nothing is read, shared or written until it is back.</p>
<div class="card">
  <p>Copy vault.json back into the Shrugbit folder from a backup of that folder, then reload this page and unlock as usual.</p>
  <p class="hint">Connected apps cannot read anything meanwhile. They get "Shrugbit is locked" instead.</p>
</div>`,
  });
  const methods = status.methods.filter(m => m !== 'keychain').map(m => METHOD_LABEL[m]).join(' or ');
  return page({
    title: 'Locked', tab: 'vault', nonce, sideLock: false,
    body: `
<h1>Shrugbit is locked</h1>
<p class="lead">${status.state === 'decrypting' ? 'Turning encryption off was stopped part-way: plain copies of some files are on this Mac. Unlocking undoes it or finishes it before anything is read.' : status.state === 'migrating' ? 'Turning encryption on was stopped part-way: some files are still plain on this Mac. Unlocking finishes it before anything is read.' : 'Everything Shrugbit keeps on this Mac is encrypted.'} Unlock it with ${esc(methods || 'your recovery key')}.</p>
<div class="card">
  ${o.touchId ? '<div class="row mb-3"><button class="primary" type="button" data-action="unlock-touchid" id="unlock-touchid">Open with Touch ID</button><span class="hint m-0">Put your finger on the sensor when your Mac asks.</span></div>' : ''}
  <form id="unlock" class="row" method="post">
    <input class="grow" type="password" name="secret" autocomplete="current-password" placeholder="Passphrase or recovery key (SHRUGBIT-XXXX-...)" aria-label="Passphrase or recovery key" required>
    <button ${o.touchId ? '' : 'class="primary" '}type="submit">Unlock</button>
  </form>
  ${status.methods.includes('keychain') ? '<div class="row"><button type="button" data-action="unlock-keychain">Unlock with this Mac</button><span class="hint">uses the key Shrugbit keeps in this Mac\'s Keychain</span></div>' : ''}
  <p class="hint">Connected apps cannot read anything while Shrugbit is locked. They get "Shrugbit is locked" instead.</p>
</div>`,
    script: `
document.getElementById('unlock').addEventListener('submit', async (e) => {
  e.preventDefault();
  const secret = e.target.secret.value;
  try { await api('/api/vault/unlock', { secret }); location.reload(); }
  catch (err) { toast(err.message, true); e.target.secret.select(); }
});
handlers['unlock-keychain'] = async () => { await api('/api/vault/unlock-keychain', {}); location.reload(); };
handlers['unlock-touchid'] = async (el) => {
  el.disabled = true; el.textContent = 'Waiting for your finger...';
  try { await api('/api/vault/unlock-touchid', {}); location.reload(); }
  catch (err) { el.disabled = false; el.textContent = 'Open with Touch ID'; toast(err.message, true); }
};`,
  });
}

/** The browser's half of a passkey: its PRF result becomes the key that opens the vault's copy. Never stored; never leaves but to this vault, over HTTPS. */
const PASSKEY_JS = `
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
async function passkeyKek(prf, salt) {
  const k = await crypto.subtle.importKey('raw', prf, 'HKDF', false, ['deriveBits']);
  return b64u(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: unb64u(salt), info: new TextEncoder().encode('shrugbit-passkey-kek-v1') }, k, 256));
}
async function passkeyGet(challenge, rpId, salt, id) {
  const a = await navigator.credentials.get({ publicKey: { challenge: unb64u(challenge), rpId, userVerification: 'required', timeout: 60000, ...(id ? { allowCredentials: [{ type: 'public-key', id }] } : {}), extensions: { prf: { eval: { first: unb64u(salt) } } } } });
  const prf = a.getClientExtensionResults().prf;
  if (!prf || !prf.results || !prf.results.first) throw new Error('This passkey cannot make a key on this device. Use your passphrase.');
  return { a, kek: await passkeyKek(prf.results.first, salt) };
}`;

/** The page where a panic code stops everything. No sign-in, and nothing about the vault on it. */
export function renderPanic(nonce: string): string {
  return page({
    title: 'Stop everything', tab: 'vault', nonce, sideLock: false,
    body: `
<h1>Stop everything</h1>
<p class="lead">Type your panic code. Every app stops at once and the vault closes. Opening it again takes your passphrase, your passkey or your recovery key.</p>
<div class="card">
  <form id="panic" class="row" method="post">
    <input class="grow" type="text" name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX-XXXX-XXXX" aria-label="Panic code" required>
    <button class="danger" type="submit">Stop everything</button>
  </form>
  <p class="hint" id="panic-done" hidden>Done. Every app is stopped and the vault is closed.</p>
</div>`,
    script: `
document.getElementById('panic').addEventListener('submit', async (e) => {
  e.preventDefault();
  // Success replaces any earlier error message, and a failure hides an earlier "Done." (2026-12-10: the red "not the panic code"
  // from a first try stayed on screen beside "Done.").
  try { const r = await api('/panic', { code: e.target.code.value }); e.target.reset(); document.getElementById('panic-done').hidden = false; if (r && r.warning) toast(r.warning, true); else toast('Done. Every app is stopped and the vault is closed.'); }
  catch (err) { document.getElementById('panic-done').hidden = true; toast(err.message, true); }
});`,
  });
}

/** Who holds the keys, and for how long the vault stays open. */
function custodyCard(v: NonNullable<VaultView['custody']>): string {
  const label = (h: number | null) => (h === null ? 'Until I close it' : h === 1 ? '1 hour' : h === 168 ? '7 days' : `${h} hours`);
  // Markup, not text: when writes a <time> element (and escapes its own input), so the words around it are escaped here and the
  // whole line is never passed through esc again (it was, and the page showed the tag itself as text).
  const left = v.ends ? `Open until ${when(new Date(v.ends).toISOString(), false)}. ${esc('Then it closes by itself, apps get "Shrugbit is locked", and you open it again.')}` : esc(v.leaseHours === null ? 'It stays open until you close it.' : 'It closes by itself after the time you choose.');
  const keys = v.passkeys.map(k => `<div class="row"><b>${esc(k.name)}</b><span class="hint m-0">added ${day(k.created)}</span><button type="button" class="link" data-action="passkey-remove" data-id="${esc(k.id)}">Remove</button></div>`).join('');
  const secretRow = `<div class="row"><input class="grow" type="password" id="custody-secret" autocomplete="current-password" placeholder="Your passphrase or recovery key, to change these" aria-label="Your passphrase or recovery key"></div>`;
  const timeRow = `<div class="row"><label class="hint m-0">Keep it open for <select id="lease-hours" aria-label="How long the vault stays open">${[1, 8, 24, 168, null].map(h => `<option value="${h === null ? 'null' : h}"${h === v.leaseHours ? ' selected' : ''}>${label(h)}</option>`).join('')}</select></label><button type="button" data-action="lease-set">Save the time</button></div>`;
  if (!v.onServer) {
    const t = v.touchId;
    return `<div class="card${v.silentOpen ? '' : ' adv'}" id="custody">
  <h2>Who holds the keys</h2>
  <p>You do, on this Mac. Nothing that opens this vault exists anywhere else. ${v.closeOnSleep ? esc('It closes when this Mac locks or sleeps.') : left}</p>
  ${secretRow}
  ${t?.offered ? `<h3>${t.fingerprint ? 'Touch ID' : 'This Mac\'s password, held by its security chip'}</h3>
  ${t.on
    ? `<p class="hint"><span class="pill pill-ok">on</span> The key sits inside this Mac's security chip, and the chip uses it only after your ${t.fingerprint ? 'fingerprint' : 'password'}. It cannot be copied off this Mac. Keep your passphrase and recovery key: they open the vault if this Mac is lost, and if you change your fingerprints.</p>
  <div class="row"><button type="button" data-action="touchid-remove">Turn off Touch ID</button></div>`
    : `<p class="hint">Recommended. The key goes inside this Mac's security chip, and the chip uses it only after your ${t.fingerprint ? 'fingerprint' : 'password'}. A copied disk, a copied folder or another program running as you gets nothing. It takes your passphrase once, then your finger.</p>
  ${v.silentOpen ? `<label class="check"><input type="checkbox" id="touchid-silent-off" checked> Also turn off silent opening, so the vault never opens without your ${t.fingerprint ? 'finger' : 'password'} or passphrase (recommended)</label>` : ''}
  <div class="row"><button class="primary" type="button" data-action="touchid-add">Turn on Touch ID</button></div>`}` : '<p class="hint">This computer has no security chip Shrugbit can use, so your passphrase opens the vault.</p>'}
  <h3>When it closes</h3>
  <label class="check"><input type="checkbox" id="close-on-sleep"${v.closeOnSleep ? ' checked' : ''}> Close the vault when this Mac locks or sleeps</label>
  <p class="hint">Closed, apps get "Shrugbit is locked", and Shrugbit's own process ends, so what it held in memory goes with it. An agent working while your Mac is locked needs this off.</p>
  ${timeRow}
  ${v.silentOpen ? `<h3>Silent opening</h3><p class="hint">Right now the key is also in this Mac's Keychain, so the vault opens with no finger and no passphrase whenever you are logged in. Anyone at your unlocked Mac can do the same.</p><div class="row"><button type="button" data-action="keychain-off">Turn off silent opening</button></div>` : ''}
</div>`;
  }
  return `<div class="card" id="custody">
  <h2>Who holds the keys</h2>
  <p class="notice"><b>You chose the convenience tier.</b> This server keeps a locked vault and nothing that opens it. But while it is open, whoever controls this machine, the hosting company included, can read its memory. A fingerprint opens the door here; it does not guard what is behind it. <a href="/risks">Everything a server can see</a></p>
  <p>${left}</p>
  ${secretRow}
  ${timeRow}
  <h3>Face ID or Touch ID at the door</h3>
  <p class="hint">A passkey opens the vault with a key made on your phone or Mac, which is never stored on this server. It reaches this server when you open the vault. Keep your passphrase and recovery key: they are what you fall back on if you lose the device.</p>
  ${keys || '<p class="muted">No passkeys yet.</p>'}
  <div class="row"><button type="button" data-action="passkey-add">Add this device</button></div>
  <h3>Panic code</h3>
  <p class="hint">${v.panicSet ? 'You have one. From any browser, /panic on this vault with that code stops every app and closes the vault. It opens nothing.' : 'You have none yet.'}</p>
  <div class="row"><button type="button" data-action="panic-new">${v.panicSet ? 'Replace it' : 'Make one'}</button></div>
  <pre class="box" id="panic-new-code" hidden></pre>
</div>`;
}

/** Each device check named as the task that turns it on, for the simple view (src/secure/device-check.ts ids). */
const CHECK_TASK: Record<string, string> = {
  filevault: 'Encrypt this Mac\'s disk',
  vault: 'Encrypt your vault',
  touchid: 'Open it with your fingerprint',
  silent: 'Turn off silent opening',
  closes: 'Close it by itself',
  debugger: 'Start Shrugbit from its app',
  synced: 'Move it out of the synced folder',
  local: 'Turn off phone access when not in use',
};

/** How safe this Mac is for this vault, with the fix beside each thing that needs one. */
function checksCard(rows: DeviceCheck[]): string {
  const good = rows.filter(r => r.state === 'ok').length;
  const pill = (s: DeviceCheck['state']) => (s === 'ok' ? '<span class="pill pill-ok">yes</span>' : s === 'fix' ? '<span class="pill pill-warn">not yet</span>' : '<span class="pill pill-plain">unknown</span>');
  // The simple view: the heading says how much protection is on, not "how safe", so a Mac with a few
  // optional things left does not read as unsafe. The things not on yet stay drawn (no warning is ever folded in the simple view:
  // tests/ui-simple-advanced.test.ts, block 5). Advanced draws the card as before, in the same words and order.
  return `<div class="card" id="device-check">
  <h2><span class="adv">How safe is this Mac: ${good} of ${rows.length}</span><span class="basic">Protection on this Mac: ${good} of ${rows.length} on</span></h2>
  ${rows.map(r => {
    // The simple view names a protection that is not on as the task to do, with its state and the fix in full: "not yet · Your vault is encrypted" read as if it were on. Advanced keeps the card's own words.
    const task = r.state !== 'ok' ? CHECK_TASK[r.id] : undefined;
    const name = task ? `<span class="adv">${esc(r.title)}.</span><span class="basic">${esc(task)}.</span>` : `${esc(r.title)}.`;
    return `<div class="row${r.state === 'ok' ? ' adv' : ''}" data-check="${esc(r.id)}" data-state="${r.state}">${pill(r.state)}<span><b>${name}</b> <span class="hint${task ? '' : ' adv'} m-0">${esc(r.detail)}</span></span></div>`;
  }).join('')}
  <p class="hint adv">Checked on this Mac just now. Nothing was sent anywhere. <a href="/risks">What this cannot protect you from</a></p>
</div>`;
}

/** Sign-in for a vault served from a cloud server: the vault's passphrase opens both the vault and a session. */
export function renderLogin(nonce: string): string {
  return page({
    title: 'Sign in', tab: 'vault', nonce, sideLock: false,
    body: `
<h1>Sign in to your vault</h1>
<p class="lead">This vault runs on a server. Your passphrase opens it: it is checked on the server against the encrypted vault, and never stored.</p>
<div class="card">
  <form id="login" class="row" method="post">
    <input class="grow" type="password" name="secret" autocomplete="current-password" placeholder="Your vault passphrase" aria-label="Vault passphrase" required>
    <button class="primary" type="submit">Sign in</button>
  </form>
  <div class="row mt-3" id="passkey-row" hidden><button type="button" data-action="passkey-login">Use Face ID, fingerprint or a passkey</button></div>
  <p class="hint">After 10 wrong tries, signing in pauses for 15 minutes.</p>
</div>`,
    script: `${PASSKEY_JS}
if (window.PublicKeyCredential) document.getElementById('passkey-row').hidden = false;
handlers['passkey-login'] = async () => {
  const o = await api('/login/passkey/options', {});
  const { a, kek } = await passkeyGet(o.challenge, o.rpId, o.salt);
  await api('/login/passkey', { id: b64u(a.rawId), challenge: o.challenge, authenticatorData: b64u(a.response.authenticatorData), clientDataJSON: b64u(a.response.clientDataJSON), signature: b64u(a.response.signature), kek });
  const next = new URLSearchParams(location.search).get('next') || '';
  location.href = /^\\/oauth\\/authorize\\?[^\\\\]*$/.test(next) ? next : '/';
};
document.getElementById('login').addEventListener('submit', async (e) => {
  e.preventDefault();
  // Back to an app's pending sign-in, and only there: anything else goes home (no open redirect).
  const next = new URLSearchParams(location.search).get('next') || '';
  try { await api('/login', { secret: e.target.secret.value }); location.href = /^\\/oauth\\/authorize\\?[^\\\\]*$/.test(next) ? next : '/'; }
  catch (err) { toast(err.message, true); e.target.secret.select(); }
});`,
  });
}

export function renderVault(v: VaultView, nonce: string): string {
  const s = v.status;
  // While a switch is under way or stopped part-way, plain copies may be on disk: the page never says "on" or "encrypted" then.
  // A vault record that is missing, unreadable or failed its check: "damaged, locked", never "on" or "off".
  const damaged = !!s.damaged;
  const switching = !damaged && s.encrypted && (s.state === 'decrypting' || s.state === 'migrating');
  const on = s.encrypted && !switching && !damaged;
  const methods = s.methods.map(m => METHOD_LABEL[m]).join(' or ');
  // The text about the Keychain is shown only when this vault really keeps its key there.
  const keychain = s.methods.includes('keychain');
  const body = `
<div class="page-head"><div>
<h1>Settings</h1>
<p class="lead adv">Where your notes live on ${here()}, and how they are protected.</p>
</div></div>

${v.checks ? checksCard(v.checks) : ''}
<div class="card">
  <h2>Encryption of your files: <span id="enc-state">${damaged ? '<span class="pill pill-warn">damaged, locked</span>' : on ? '<span class="pill pill-ok">on</span>' : switching ? '<span class="pill pill-warn">changing</span>' : '<span class="pill pill-warn">off</span>'}</span></h2>
  ${damaged ? `<p id="enc-text">${esc(protectionWords(s))}.</p>` : switching ? `<p>Not fully encrypted right now: ${esc(protectionWords(s))}.</p>` : on
    ? `<p class="adv">Every note, log, connection and index file is encrypted with a key only you hold. File names are scrambled too, so a note's title does not show on disk. Unlocks with ${esc(methods)}.</p><p class="basic">Your files are encrypted. Unlocks with ${esc(methods)}.</p>`
    : `<p class="adv" id="enc-text">Your ${v.notes} notes are plain files on this Mac, protected by your Mac's login and FileVault. Turn encryption on so backups, sync folders, and other apps reading your disk see only scrambled bytes.</p><p class="basic">Your notes are plain files on this Mac. Turn encryption on just below.</p>`}
  <div id="proof" class="hint"></div>
  <div class="row">
    <button class="adv" data-action="proof">Check the disk for my text</button>
    ${on ? '<button data-action="lock">Lock the vault</button><span class="hint m-0">Apps stay connected but get nothing until you unlock.</span>' : ''}
    ${moreMenu([
      { label: 'Check the disk for my text', action: 'proof' },
      ...(on && v.custody && !v.custody.onServer && !v.custody.silentOpen ? [{ label: 'Touch ID and when it closes', reveal: '#custody' }] : []),
      ...(on ? [{ label: 'Passphrase, recovery key, or turning encryption off', reveal: '#keys-part' }] : []),
      ...(v.workspaces ? [{ label: 'Workspaces', reveal: '#ws-card' }] : []),
      { label: 'What this protects, and what it does not', reveal: '#protects-card' },
      { label: 'Back up the vault', href: '/share#backup-card' },
    ])}
  </div>
</div>

${on && v.custody ? custodyCard(v.custody) : ''}
${on ? `
<div class="adv" id="keys-part">
<div class="card">
  <h2>Unlock methods</h2>
  <p class="hint">Changing how this vault opens, or turning encryption off, needs what opens it today, so someone at your unlocked computer cannot do it alone.</p>
  <div class="row">
    <input class="grow" type="password" id="curpass" autocomplete="current-password" placeholder="Current passphrase or recovery key" aria-label="Current passphrase or recovery key">
  </div>
  <div class="row">
    <input class="grow" type="password" id="newpass" autocomplete="new-password" placeholder="New passphrase (12 characters or more)" aria-label="New passphrase">
  </div>
  <div class="row">
    <input class="grow" type="password" id="newpass2" autocomplete="new-password" placeholder="The same new passphrase again" aria-label="The same new passphrase again">
    <button data-action="passphrase">Set passphrase</button>
  </div>
  <p class="hint">Four random words in a row work well. A common password or a keyboard run is refused, and so is a passphrase typed differently the second time.</p>
  <p class="hint">A new recovery key replaces the old one on ${here()}. The files keep the same key underneath, so a copy of the whole vault folder made before the change still opens with the old one: delete old copies you no longer need. Write it down and keep it somewhere safe: it is the only way back in ${keychain ? 'if this Mac\'s Keychain is lost' : 'if you forget your passphrase'}.</p>
  <button data-action="recovery">Make a new recovery key</button>
  <div id="rk" hidden></div>
</div>
<div class="card">
  <h2>Turn encryption off</h2>
  <p class="hint">Writes every file back in plain form${keychain ? ' and removes the key from the Keychain' : ''}. Your notes stay; only the protection goes. While it is off, your Iron Chest values are written to disk in plain text. Type the current passphrase or recovery key above first.</p>
  <button data-action="decrypt">Turn off encryption</button>
</div>
</div>` : `
<div class="card" id="enc-card">
  <h2 id="enc-title">Turn on encryption</h2>
  ${encryptForm({ keychainAvailable: v.keychainAvailable, busy: v.busy, touchId: !!v.touchIdOffered, practice: v.practice })}
</div>`}

<div class="card" id="display-card">
  <h2>Simple or advanced</h2>
  <div class="row">${advancedSwitch()}</div>
  <p class="hint basic">Off keeps every page short. Light or dark: the sun and moon buttons on every page.</p>
  <p class="hint adv">On, every page also shows its explanations, tables, counters and rarely used buttons. It changes what is drawn, never what is shared, checked or logged.</p>
</div>

${v.workspaces ? `<div class="card adv" id="ws-card">
  <h2>Workspaces</h2>
  <p class="hint">Separate vaults on this computer, each with its own notes, Iron Chest, connections and encryption: home and work, or one per client. Each opens in its own window.</p>
  <ul class="ws-list">${v.workspaces.map(w => `<li><span class="ws-dot" style="--ws:${esc(w.color)};background:${esc(w.color)}"></span><b>${esc(w.name)}</b>${(v.current ?? 'Personal') === w.name ? ' <span class="pill pill-plain">this window</span>' : ` <a href="${esc(w.link ?? `http://localhost:${w.port}/`)}">open</a>`}</li>`).join('')}</ul>
  <p class="hint">A workspace opens when it is running: choose it in the Shrugbit menu (the Mac app), or run <code>shrugbit serve --workspace "Name"</code>.</p>
  <form id="ws-new" class="row"><input type="text" name="name" maxlength="40" placeholder="New workspace, e.g. Work" aria-label="New workspace name" required><button type="submit">Create</button></form>
  <p class="hint">Workspace names are stored in plain text on this computer, like folder names. Use a neutral name if a client's name is confidential.</p>
</div>` : ''}

<div class="card" id="elsewhere-card">
  <h2>Other settings live on their own pages</h2>
  <p class="hint">Nothing else is set on this page. Each of these opens the page where it is set.</p>
  <ul class="ml-4">
    <li><a href="/share">Apps</a>: which apps may read what, and pausing them all.</li>
    <li><a href="/profile#close-card">Profile</a>: topics closed for every app.</li>
    <li><a href="/phone">Phone</a>: using Shrugbit from your phone.</li>
    <li><a href="/chest">Chest</a>: what must never leave.</li>
  </ul>
</div>

<div class="card adv" id="protects-card">
  <h2>What this protects, and what it does not</h2>
  <ul class="hint ml-4">
    <li>Protects: a lost or stolen Mac without your login, Time Machine and other backups, cloud sync folders, and apps that read files on your disk.</li>
    <li>Does not protect: someone using your Mac while you are logged in and Shrugbit is unlocked, or malware running as you.</li>
    <li>Plain copies made before you turned encryption on can stay in older backups until those expire.</li>
    <li>Exporting a plain copy of your notes is always free.</li>
  </ul>
</div>`;
  const script = `${PASSKEY_JS}
const custodySecret = () => { const s = document.getElementById('custody-secret'); if (!s || !s.value) throw new Error('Type your passphrase first.'); return s.value; };
handlers['lease-set'] = async () => { const raw = document.getElementById('lease-hours').value; await api('/api/custody/lease', { hours: raw === 'null' ? null : Number(raw), secret: custodySecret() }); toast('Saved.'); setTimeout(() => location.reload(), 500); };
handlers['panic-new'] = async () => { const r = await api('/api/custody/panic-new', { secret: custodySecret() }); const b = document.getElementById('panic-new-code'); b.textContent = r.code + '  (write it down: it is not shown again)'; b.hidden = false; };
handlers['passkey-remove'] = async (el) => { await api('/api/passkey/remove', { id: el.dataset.id, secret: custodySecret() }); location.reload(); };
handlers['passkey-add'] = async () => {
  const secret = custodySecret();
  if (!window.PublicKeyCredential) throw new Error('This browser has no passkeys.');
  const o = await api('/api/passkey/begin', {});
  const made = await navigator.credentials.create({ publicKey: { challenge: unb64u(o.challenge), rp: { id: o.rpId, name: o.rpName }, user: { id: unb64u(o.userId), name: 'vault', displayName: 'My Shrugbit vault' }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -8 }], authenticatorSelection: { residentKey: 'required', userVerification: 'required' }, excludeCredentials: o.exclude.map(id => ({ type: 'public-key', id: unb64u(id) })), attestation: 'none', extensions: { prf: { eval: { first: unb64u(o.salt) } } } } });
  // Some devices make the key only when the passkey is first used, so it is used once right here: a passkey that cannot make a key is refused now, not on the day it is needed.
  let prf = made.getClientExtensionResults().prf;
  let kek;
  if (prf && prf.results && prf.results.first) kek = await passkeyKek(prf.results.first, o.salt);
  else { const g = await api('/api/passkey/begin', {}); kek = (await passkeyGet(g.challenge, g.rpId, g.salt, made.rawId)).kek; }
  await api('/api/passkey/add', { secret, name: navigator.platform || 'This device', challenge: o.challenge, attestationObject: b64u(made.response.attestationObject), clientDataJSON: b64u(made.response.clientDataJSON), kek });
  toast('Added. Next time, sign in with it.'); setTimeout(() => location.reload(), 700);
};
${RECOVERY_JS}
handlers.proof = async () => {
  const r = await api('/api/vault/proof', {});
  document.getElementById('proof').innerHTML = 'Scanned ' + r.filesScanned + ' files on disk for ' + r.probes + ' pieces of your text: <b>' + (r.found === 0 ? 'none found' : r.found + ' found in plain form') + '</b>.' + (r.sample ? ' Example file: <code>' + esc(r.sample.name) + '</code> starts with <code>' + esc(r.sample.head) + '</code>' : '');
};
handlers.lock = async () => { const r = await api('/api/vault/lock', {}); await afterClose(r); };
handlers['touchid-add'] = async (el) => {
  const secret = custodySecret();
  el.disabled = true; el.textContent = 'Put your finger on the sensor...';
  const box = document.getElementById('touchid-silent-off');
  try { const r = await api('/api/touchid/add', { secret, keepSilent: box ? !box.checked : false }); toast(r && r.silentOff ? 'Touch ID is on. Silent opening is off.' : r && r.silentStillOn ? 'Touch ID is on. Silent opening is still on: turn it off below.' : 'Touch ID is on.'); setTimeout(() => location.reload(), 900); }
  catch (err) { el.disabled = false; el.textContent = 'Turn on Touch ID'; throw err; }
};
handlers['touchid-remove'] = async () => { await api('/api/touchid/remove', { secret: custodySecret() }); location.reload(); };
handlers['keychain-off'] = async () => { await api('/api/vault/keychain-off', { secret: custodySecret() }); toast('Silent opening is off.'); setTimeout(() => location.reload(), 600); };
// On change, not through the page's click handler: that one cancels the click, which would put the box back after the save.
document.getElementById('close-on-sleep')?.addEventListener('change', async (e) => {
  const el = e.target;
  const on = el.checked;
  try { await api('/api/custody/close-on-sleep', on ? { on } : { on, secret: custodySecret() }); toast(on ? 'It closes when your Mac locks or sleeps.' : 'It stays open when your Mac locks or sleeps.'); }
  catch (err) { el.checked = !on; toast(err.message, true); }
});
// The status above said "off" next to the recovery key until a reload (seen in the walk-through, 2026-10-02); the card kept
// its "Turn on encryption" title and a stale Keychain box after it was done (2026-10-27).
encHooks.encrypted = () => {
  refreshChecks();
  document.getElementById('enc-state').innerHTML = '<span class="pill pill-ok">on</span>';
  document.getElementById('enc-title').textContent = 'Encryption is on';
  const t = document.getElementById('enc-text');
  if (t) { t.className = ''; t.textContent = 'Encryption is on. Save your recovery key below before you go on.'; }
};
// The checks card at the top is drawn by the server, so it is fetched again (2026-11-27: it still said the notes were plain
// files until a reload, while the recovery key showed). If it cannot be fetched it is hidden, never left saying that.
const refreshChecks = async () => {
  const card = document.getElementById('device-check');
  if (!card) return;
  try {
    const res = await fetch('/vault');
    if (!res.ok) throw new Error('no page');
    const fresh = new DOMParser().parseFromString(await res.text(), 'text/html').getElementById('device-check');
    if (!fresh) throw new Error('no card');
    card.replaceWith(fresh);
  } catch (err) { card.hidden = true; }
};
// Saved: the page as it is now, with Lock the vault and the unlock methods.
encHooks.saved = () => { toast('Encryption is on.'); setTimeout(() => location.reload(), 600); };
const wsForm = document.getElementById('ws-new');
if (wsForm) wsForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  try { const r = await api('/api/workspaces/create', { name: wsForm.name.value }); toast('Created "' + r.name + '". Start it from the Shrugbit menu.'); setTimeout(() => location.reload(), 900); }
  catch (err) { toast(err.message, true); }
});
const current = () => document.getElementById('curpass').value;
handlers.passphrase = async () => {
  const next = document.getElementById('newpass').value, again = document.getElementById('newpass2').value;
  if (next !== again) throw new Error('The two passphrases are not the same. Type it again in the second box. Nothing changed.');
  await api('/api/vault/passphrase', { passphrase: next, again, current: current() });
  document.getElementById('newpass').value = ''; document.getElementById('newpass2').value = '';
  toast('Passphrase set.');
};
handlers.recovery = async () => { const r = await api('/api/vault/recovery', { current: current() }); showKey(r.recoveryKey, () => toast('The new recovery key is the one that works now.')); };
handlers.decrypt = async () => {
  if (!(await askFirst('Turn off encryption? Every file will be written back in plain form. Your Iron Chest values will be written to disk in plain text while encryption is off.', 'Turn off encryption'))) return;
  await api('/api/vault/decrypt', { confirm: 'turn off', current: current() }); location.reload();
};`;
  return page({ title: 'Settings', tab: 'vault', body: `<style>${RECOVERY_CSS}
.mb-3 { margin-bottom: var(--s-3); } .ml-4 { margin-left: var(--s-4); }
.row[data-check] { align-items: baseline; flex-wrap: nowrap; }</style>${body}`, script, nonce });
}
