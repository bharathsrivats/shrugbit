/**
 * Turning encryption on, and saving the recovery key (2026-10-27). The same form serves the Vault page and the Iron Chest,
 * which used to show a greyed-out form and send people to the Vault page with no way back. The choice is unchanged: the
 * Keychain box is ticked by default where a Keychain exists, and a passphrase is optional beside it (required without it).
 * The recovery key now has Copy and Print, and the person says "I have saved it" before going on; the key is then removed
 * from the page.
 */
export function encryptForm(o: { keychainAvailable: boolean; busy: boolean; touchId?: boolean; practice?: boolean }): string {
  // Where this Mac has a security chip, a fingerprint leads and silent opening is the choice someone has to make on purpose (2026-10-31).
  // Ticking this box is a trade, and the sentence beside it says so (2026-11-18, D9): with the key in the Keychain, Shrugbit opens
  // for anyone who can use this Mac while you are signed in, with no passphrase and no fingerprint.
  const kcLabel = o.touchId
    ? 'Also open silently whenever I am signed in to this Mac. Anyone who can use this Mac while you are signed in can then open the vault without the passphrase.'
    : 'Keep the key in this Mac\'s Keychain, so Shrugbit opens without a password. Anyone who can use this Mac while you are signed in can then open the vault without the passphrase.';
  return `<div id="enc-form">
  ${o.touchId ? '<label class="check"><input type="checkbox" id="tid" checked> Open with Touch ID: the key goes inside this Mac\'s security chip and cannot be copied off it (recommended)</label>' : ''}
  ${o.keychainAvailable ? `<label class="check"><input type="checkbox" id="kc"${o.touchId ? '' : ' checked'}> ${kcLabel}</label>` : o.practice ? '<p class="hint">This is the practice vault, so it does not use this Mac\'s Keychain: you type your passphrase to unlock it. Your recovery key is the way back if you forget it.</p>' : '<p class="hint">No Keychain on this computer: you type your passphrase to unlock Shrugbit. Your recovery key is the way back if you forget it.</p>'}
  <label class="field" for="pass" style="margin-top:0.5rem"><span>Passphrase <em>${o.touchId ? '12 characters or more. It opens the vault if this Mac is lost or your fingerprints change.' : o.keychainAvailable ? 'optional if the Keychain box is ticked, needed if it is not. 12 characters or more. Four random words in a row work well. It opens the vault if this Mac\'s Keychain is lost.' : '12 characters or more. Four random words in a row work well. You type it to unlock Shrugbit.'}</em></span></label>
  <div class="row">
    <input class="grow" type="password" id="pass" autocomplete="new-password" aria-label="Passphrase${o.keychainAvailable && !o.touchId ? ' (optional)' : ''}">
  </div>
  <label class="field" for="pass2" style="margin-top:0.5rem"><span>The same passphrase again <em>So a typing slip cannot lock you out.</em></span></label>
  <div class="row">
    <input class="grow" type="password" id="pass2" autocomplete="new-password" aria-label="The same passphrase again">
    <button class="primary" type="button" data-action="encrypt" id="encrypt" ${o.busy ? 'disabled title="Wait for the running job to finish"' : ''}>Turn on encryption</button>
  </div>
</div>
<div id="rk" hidden></div>`;
}

/** The recovery key box, drawn by the page's script: the key, Copy, Print, and "I have saved it". */
export const RECOVERY_JS = `
const rkPlural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
/** The page says what happens once encryption is on (encrypted) and once the key is saved (saved). */
const encHooks = { encrypted: null, saved: null };
let rkAfter = null;
/** While the key is on the page, leaving it asks first: the key is shown once and is not kept anywhere (outside review 2026-11-27). */
function rkLeave(e) { if (e && e.preventDefault) e.preventDefault(); if (e) e.returnValue = ''; return ''; }
function showKey(key, after) {
  rkAfter = after || null;
  window.onbeforeunload = rkLeave;
  const el = document.getElementById('rk');
  el.hidden = false;
  el.innerHTML = '<div class="notice rk-box" id="rk-box" role="alert"><b>Save your recovery key now.</b> It is the only way back in if you forget your passphrase or lose the computer it runs on. Shrugbit will not show it again.'
    + '<code class="token" id="rk-key">' + esc(key) + '</code>'
    + '<div class="row" style="margin-top:0.5rem"><button type="button" data-action="rk-copy" id="rk-copy">Copy</button><button type="button" data-action="rk-print">Print</button>'
    + '<button type="button" class="primary" data-action="rk-done" id="rk-done">I have saved it</button></div></div>';
  document.getElementById('rk-copy').focus({ preventScroll: true });
  el.scrollIntoView({ block: 'center' });
}
handlers['rk-copy'] = async (el) => {
  const key = document.getElementById('rk-key');
  try {
    if (!navigator.clipboard || !navigator.clipboard.writeText) throw new Error('no clipboard');
    await navigator.clipboard.writeText(key.textContent);
    el.textContent = 'Copied'; setTimeout(() => { el.textContent = 'Copy'; }, 2500);
    toast('Copied. Paste it into your password manager, or print it, then press I have saved it.');
  } catch (err) {
    const r = document.createRange(); r.selectNodeContents(key);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    toast('This browser did not let Shrugbit copy. The key is selected: press Command+C to copy it.', 'note');
  }
};
handlers['rk-print'] = () => { document.documentElement.classList.add('print-key'); window.print(); setTimeout(() => document.documentElement.classList.remove('print-key'), 500); };
handlers['rk-done'] = () => {
  window.onbeforeunload = null;
  const el = document.getElementById('rk');
  el.innerHTML = ''; el.hidden = true;
  const after = rkAfter; rkAfter = null;
  if (after) Promise.resolve().then(after).catch(err => toast(err.message, true));
};
handlers.encrypt = async (el) => {
  el.disabled = true; el.textContent = 'Encrypting...';
  try {
    const kc = document.getElementById('kc');
    const tid = document.getElementById('tid');
    const pass = document.getElementById('pass').value;
    const again = document.getElementById('pass2').value;
    if (pass !== again) throw new Error('The two passphrases are not the same. Type it again in the second box. Nothing changed.');
    if (tid && tid.checked && pass.length < 12) throw new Error('Choose a passphrase of 12 characters or more: it opens the vault if your Mac is lost or your fingerprints change.');
    const r = await api('/api/vault/encrypt', { keychain: kc ? kc.checked : false, passphrase: pass || undefined, again: pass ? again : undefined });
    document.getElementById('enc-form').hidden = true;
    toast('Encrypted ' + rkPlural(r.files, 'file', 'files') + ' and ' + rkPlural(r.databases, 'database', 'databases') + '.');
    if (encHooks.encrypted) encHooks.encrypted(r);
    showKey(r.recoveryKey, encHooks.saved);
    if (tid && tid.checked) { try { await api('/api/touchid/add', { secret: pass }); toast('Touch ID is on.'); } catch (err) { toast('Encryption is on. Touch ID was not: ' + err.message + ' Turn it on from the Vault page.', true); } }
  } catch (e) {
    el.disabled = false; el.textContent = 'Turn on encryption';
    // The person is taken to the field to fix (UX final audit 2026-11-23: focus fell to the page): the empty passphrase, else the second box.
    try { const p1 = document.getElementById('pass'), p2 = document.getElementById('pass2'); const f = p1 && !p1.value ? p1 : p2 && p1 && p1.value !== p2.value ? p2 : p1; if (f && f.focus) f.focus(); } catch (err) { /* the message still shows */ }
    throw e;
  }
};`;

/** Print only the recovery key box. */
export const RECOVERY_CSS = `@media print { html.print-key body * { visibility: hidden !important; } html.print-key #rk-box, html.print-key #rk-box * { visibility: visible !important; } html.print-key #rk-box { position: absolute; left: 0; top: 0; } html.print-key #rk-box .row { display: none; } }`;

