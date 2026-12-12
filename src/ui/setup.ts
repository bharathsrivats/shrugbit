/**
 * The pages of a vault on a rented server before and right after its first passphrase (secure/setup.ts): the setup page,
 * the page shown when setup is closed, and the page that shows the address AI apps connect to.
 */
import { esc, page } from './layout.js';
import { NO_LIABILITY, serverRisksHtml } from './risks.js';

export function renderSetup(nonce: string): string {
  return page({
    title: 'Set up', tab: 'vault', nonce, sideLock: false,
    body: `
<h1>Set up your vault</h1>
<p class="lead">This server is yours. Type the setup code from the server's console, then choose the passphrase you will sign in with.</p>
<div class="notice"><b>This is the convenience tier, not the recommended one.</b> The most private way to run this is on your own computer. On a rented server, whoever controls the machine can read your vault while it is open. Face ID or Touch ID only guards the door here. <a href="#what-a-server-sees">Read every risk below</a> before you go on.</div>
<div class="card" id="setup-card">
  <form id="setup" method="post">
    <p><label>Setup code<br><input type="text" name="code" style="width:100%;max-width:26rem" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX-XXXX-XXXX" aria-label="Setup code" required></label></p>
    <p class="hint">On your server's page at the hosting company, open its Console: the code is printed there. It works once.</p>
    <p><label>Passphrase<br><input type="password" name="passphrase" style="width:100%;max-width:26rem" autocomplete="new-password" aria-label="Passphrase" required></label></p>
    <p><label>Same passphrase again<br><input type="password" name="again" style="width:100%;max-width:26rem" autocomplete="new-password" aria-label="Same passphrase again" required></label></p>
    <p class="hint">At least 12 characters; four or more unrelated words is a good choice. It is checked on this server and never stored.</p>
    <details id="bring"><summary>Bring my vault from my Mac</summary>
      <p class="hint">On your Mac, open Settings and download an encrypted backup. Choose that file here. It is opened on this server with the backup's passphrase, then locked under the passphrase above. App connections are not carried over: you connect each app again.</p>
      <p><label>Backup file<br><input type="file" name="backup" accept=".sbv"></label></p>
      <p><label>The backup's passphrase<br><input type="password" name="backupPassphrase" style="width:100%;max-width:26rem" autocomplete="off" aria-label="The backup's passphrase"></label></p>
    </details>
    <details id="what-a-server-sees"><summary><b>Everything a server can see, and what you give up</b></summary>${serverRisksHtml()}</details>
    <p><label class="check"><input type="checkbox" name="accepted" required> I have read these risks and I choose to run my vault on this server. ${esc(NO_LIABILITY)}</label></p>
    <div class="row"><button class="primary" type="submit">Set the passphrase</button></div>
  </form>
  <p class="hint">After 10 wrong codes, setup pauses for 15 minutes.</p>
</div>
<div class="card" id="recovery" hidden>
  <h2>Your recovery key</h2>
  <p>Write it down now and keep it somewhere that is not this server. It is shown once.</p>
  <pre class="box" id="recovery-key"></pre>
  <p>With your passphrase or this key you can always open the vault. Without both, nobody can: not the hosting company, not us, not you.</p>
  <h2>Your panic code</h2>
  <p>If your phone or laptop is lost, or something looks wrong, open <b>/panic</b> on this vault from any browser and type this code. It stops every app and closes the vault at once. It cannot open anything, so it is safe to keep where you can reach it in a hurry.</p>
  <pre class="box" id="panic-code"></pre>
  <p><label><input type="checkbox" id="wrote"> I wrote both down</label></p>
  <div class="row"><a class="btn btn-primary" id="next" href="/connect" aria-disabled="true">Next: connect your apps</a></div>
</div>`,
    script: `
const form = document.getElementById('setup');
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (form.passphrase.value !== form.again.value) { toast('The two passphrases differ.', true); return; }
  if (!form.accepted.checked) { toast('Read the risks and tick the box first.', true); return; }
  try {
    const file = form.backup.files[0];
    let r;
    if (file) {
      if (!form.backupPassphrase.value) { toast("Type the backup's passphrase.", true); return; }
      const bytes = new Uint8Array(await file.arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
      r = await api('/setup/restore', { accepted: true, passphrase: form.passphrase.value, again: form.again.value, backupPassphrase: form.backupPassphrase.value, backup: btoa(bin) }, { 'X-Setup-Code': form.code.value });
    } else r = await api('/setup', { accepted: true, code: form.code.value, passphrase: form.passphrase.value, again: form.again.value });
    form.reset();
    document.getElementById('setup-card').hidden = true;
    document.getElementById('recovery-key').textContent = r.recoveryKey;
    document.getElementById('panic-code').textContent = r.panicCode;
    document.getElementById('recovery').hidden = false;
  } catch (err) { toast(err.message, true); }
});
const next = document.getElementById('next');
next.addEventListener('click', (e) => { if (!document.getElementById('wrote').checked) { e.preventDefault(); toast('Tick "I wrote both down" first: they are not shown again.', true); } });
document.getElementById('wrote').addEventListener('change', (e) => next.setAttribute('aria-disabled', e.target.checked ? 'false' : 'true'));`,
  });
}

/** Setup cannot run: why, in words, and what to do instead. No form. */
export function renderSetupClosed(reason: 'no-code' | 'not-https', host: string, nonce: string): string {
  const text = reason === 'not-https'
    ? `<p class="lead">Open <b>https://${esc(host)}/setup</b> instead. The setup page answers only over HTTPS, so your passphrase never travels unencrypted.</p>`
    : `<p class="lead">This server was not given a setup code, so the setup page stays closed.</p>
<div class="card"><p>If you installed Shrugbit by hand, set the passphrase over SSH with <code>vault-init</code> (the advanced route in the deploy guide). If you used the one-paste setup, its log on the server says what went wrong: <code>/var/log/shrugbit-setup.log</code>.</p></div>`;
  return page({ title: 'Setup closed', tab: 'vault', nonce, body: `<h1>Setup is closed</h1>\n${text}` });
}

/** Where AI apps connect, with a copy button for each line and one sentence per app. */
export function renderConnect(o: { origin: string }, nonce: string): string {
  const mcp = `${o.origin}/mcp`;
  const cursorConfig = Buffer.from(JSON.stringify({ url: mcp }), 'utf8').toString('base64');
  const cursorLink = `cursor://anysphere.cursor-deeplink/mcp/install?name=shrugbit&config=${encodeURIComponent(cursorConfig)}`;
  const claudeCode = `claude mcp add --transport http shrugbit ${mcp}`;
  const copy = (v: string, label = 'Copy') => `<button type="button" data-action="copy" data-v="${esc(v)}">${esc(label)}</button>`;
  return page({
    title: 'Connect apps', tab: 'share', nonce,
    body: `
<h1>Connect your AI apps</h1>
<p class="lead">Give each app this address. The app sends you to this vault to sign in, and you choose what it may read.</p>
<div class="card">
  <h2>Your vault's address for apps</h2>
  <pre class="box" id="mcp-url">${esc(mcp)}</pre>
  <div class="row">${copy(mcp, 'Copy the address')}</div>
</div>
<div class="card">
  <h2>Claude (web, desktop and phone)</h2>
  <p>Settings, Connectors, Add custom connector: paste the address, then sign in here and choose what Claude may read. A connector added on the web also works in the phone app.</p>
  <h2>ChatGPT</h2>
  <p>Turn on developer mode (Settings, Apps and Connectors, Advanced), then create a connector with the address and OAuth sign-in.</p>
  <h2>Cursor</h2>
  <p>Click to add Shrugbit; Cursor asks you to confirm and then sends you here to sign in.</p>
  <div class="row"><a class="btn btn-primary" href="${esc(cursorLink)}">Add to Cursor</a>${copy(JSON.stringify({ mcpServers: { shrugbit: { url: mcp } } }), 'Copy the Cursor settings')}</div>
  <h2>Claude Code</h2>
  <pre class="box">${esc(claudeCode)}</pre>
  <div class="row">${copy(claudeCode)}</div>
  <p class="hint">Menu names change from time to time; the address is what matters.</p>
</div>
<p>Every app you approve appears on the <a href="/share">Apps</a> page, where you can narrow what it reads or cut it off.</p>`,
    script: `
// The clipboard API first; where a browser refuses it (some embedded browsers do), the older copy command.
async function copyText(v) {
  try { await navigator.clipboard.writeText(v); return true; } catch (e) { /* try the older way */ }
  const t = document.createElement('textarea');
  t.value = v; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
  document.body.appendChild(t); t.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
  t.remove();
  return ok;
}
handlers['copy'] = async (el) => {
  if (await copyText(el.dataset.v)) toast('Copied'); else toast('This browser did not allow copying: select the text and copy it.', true);
};`,
  });
}
