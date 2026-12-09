import { page, esc } from './layout.js';
import { here } from './where.js';
import type { Preset } from '../connect/presets.js';
import { cleanClientName } from '../connect/oauth.js';
import { base } from '../chest/match.js';
import { PASSKEY_JS } from './phone.js';
import { POOLING_LINE, laneChoices, poolsMemory, type LaneId } from '../connect/lanes.js';

/**
 * Well-known apps and the web addresses they come back to. A name is the app's own claim; the address is what counts.
 * How a name is read: each reading (as written, with symbols and marks such as the
 * TM sign stripped and NFKC applied, with other alphabets' look-alikes read as Latin, and backwards when a direction mark was used) is
 * folded to a skeleton in which the letters that look alike are one: 1, i, I, l, | and ! as l; 0 as o; 3 as e; 4 and @ as a; 5 and $
 * as s; 7 as t; separators dropped (and digits, in one of two readings). A brand counts when its skeleton appears ANYWHERE in it, so
 * "CLAUDENOTES", "Claudesync", "chatgptnotes", "googledrive" and "ClаudeNotes" warn. Some ordinary words then warn too
 * ("Philanthropic", "Precursor"); a warning is only advice and costs a reading, while a missed spoof costs the vault, so that is the
 * side chosen. `words` (too short to stand inside a word: "FlexAI" holds "xai", "Xala" starts with it) count only as a whole part or
 * as a first part ending at a cut.
 */
const KNOWN: Array<{ brand: string; tokens: string[]; words?: string[]; domains: string[] }> = [
  { brand: 'Claude', tokens: ['claude', 'anthropic'], domains: ['claude.ai', 'claude.com', 'anthropic.com'] },
  { brand: 'ChatGPT', tokens: ['chatgpt', 'openai'], domains: ['chatgpt.com', 'openai.com'] },
  { brand: 'Cursor', tokens: ['cursor'], domains: ['cursor.com', 'cursor.sh'] },
  { brand: 'Google', tokens: ['gemini', 'google'], domains: ['google.com', 'gemini.google.com'] },
  { brand: 'Microsoft', tokens: ['copilot', 'microsoft', 'vscode', 'visualstudio'], domains: ['microsoft.com', 'vscode.dev', 'github.com'] },
  { brand: 'Grok', tokens: ['grok'], words: ['xai'], domains: ['x.ai', 'grok.com', 'x.com'] },
];
/** Look-alikes folded to one letter (lower case already applied, so capital I arrives here as i). */
const SKEL: Record<string, string> = { 1: 'l', i: 'l', '|': 'l', '!': 'l', 0: 'o', 3: 'e', 4: 'a', '@': 'a', 5: 's', $: 's', 7: 't' };
const skel = (t: string) => [...t.toLowerCase()].map(c => SKEL[c] ?? c).join('');
/**
 * A reading as one skeleton string and where its parts begin and end. `digits`: digits are letters (leetspeak, "C1aude"), else
 * a digit only separates parts ("Claude4"). A part begins at a separator, a digit dropped, lower-to-upper case, or the last capital of
 * a run of capitals before a lower-case letter ("GPTBot").
 */
function parts(r: string, digits: boolean): { s: string; cut: Set<number> } {
  let s = '';
  const cut = new Set<number>([0]);
  const ch = [...r];
  for (let i = 0; i < ch.length; i++) {
    const c = ch[i];
    const keep = /[A-Za-z]/.test(c) || (digits && /[0-9@$|!]/.test(c));
    if (!keep) { cut.add(s.length); continue; }
    const prev = ch[i - 1] ?? '', next = ch[i + 1] ?? '';
    const up = /[A-Z]/.test(c);
    if (up && (/[a-z]/.test(prev) || (/[A-Z]/.test(prev) && /[a-z]/.test(next)))) cut.add(s.length);
    s += skel(c);
  }
  cut.add(s.length);
  return { s, cut };
}
function claimsBrand(readings: string[], k: (typeof KNOWN)[number]): boolean {
  const toks = k.tokens.map(skel);
  for (const r of readings) {
    for (const digits of [false, true]) {
      const { s, cut } = parts(r, digits);
      if (toks.some(t => s.includes(t))) return true;
      if (k.words) {
        const cuts = [...cut].sort((a, b) => a - b);
        const ws = k.words.map(skel);
        for (let i = 0; i + 1 < cuts.length; i++) if (ws.includes(s.slice(cuts[i], cuts[i + 1]))) return true;
        if (ws.some(w => s.startsWith(w) && cut.has(w.length))) return true;
        // "xAIsync": the capitals make xAI the first word although case alone puts no cut after the I ("Xala" stays quiet).
        if (ws.includes('xal') && /^x[\W_]*A[Il1|]/.test(r)) return true;
      }
    }
  }
  return false;
}

/**
 * A name is a claim, including one no list knows: when a connection already goes by this name and comes back to another
 * address, this may be someone else using that name. Read the way the spoof check reads names.
 */
export function sameNameWarning(rawName: string, redirectHost: string, others: ReadonlyArray<{ agent?: string; vendor: string; agentHost?: string }>): string | null {
  const host = redirectHost.toLowerCase();
  if (LOOPBACK_HOST.test(host)) return null;
  const key = (s: string) => base(cleanClientName(s)).replace(/[^a-z0-9]+/g, '');
  const name = key(rawName);
  const other = others.find(o => o.agentHost && o.agentHost !== host && key(o.agent ?? o.vendor) === name);
  return other ? `You already have a connection called "${cleanClientName(rawName)}" that comes back to ${other.agentHost}. This one comes back to ${host}. It may be someone else using that name.` : null;
}
const LOOPBACK_HOST = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/;

/** A warning when an app's name claims a well-known app but it goes back to another address, or null. */
export function spoofWarning(rawName: string, redirectHost: string, nameMarks = false): string | null {
  if (LOOPBACK_HOST.test(redirectHost)) return null;
  // Checked as the person reads it: a name stored before names were cleaned may still hold invisible marks. A name written
  // with a direction override was made to read backwards ("edualc" shown as "claude"): its letters are checked both ways.
  const clientName = cleanClientName(rawName);
  // The name is cleaned when the app registers, so the record says whether marks were removed (nameMarks).
  const marked = nameMarks || /\p{Cf}/u.test(rawName);
  // Also as it looks: letters of other alphabets that look like Latin ones ("Сlaude" with a Cyrillic С) read as the Latin
  // letters, by the Iron Chest's own table (three such names passed with no warning).
  const looks = base(clientName);
  const lookalike = looks !== clientName.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  const plain = marked ? [clientName, [...clientName].reverse().join('')] : [clientName];
  // NFKC (full-width, circled and styled letters as plain ones), split into letters and accents (NFD), then symbols and marks
  // stripped (the TM and (R) signs, accents, combining marks).
  const folded = plain.map(r => r.normalize('NFKC').normalize('NFD').replace(/[\p{S}\p{M}]/gu, ''));
  const readings = [...plain, ...folded, ...plain.map(base), ...folded.map(base)];
  const host = redirectHost.replace(/:\d+$/, '').toLowerCase();
  for (const k of KNOWN) {
    const { brand, domains } = k;
    if (claimsBrand(readings, k) && !domains.some(d => host === d || host.endsWith(`.${d}`))) return `This app calls itself "${clientName}"${lookalike ? ', written with letters from another alphabet that look like ordinary ones,' : ''} but after you approve it goes to ${redirectHost}, which is not a ${brand} address. Deny unless you set this app up yourself and know that address.`;
  }
  return null;
}

/**
 * The page where the person decides whether an app that signs in over the internet may connect, and what it may read.
 * Phone mode (`phone`): the page is served to the internet, so it stands alone (no app navigation) and approving takes the
 * vault passphrase on this same page, checked on the Mac without unlocking anything.
 */
export function renderConsent(v: { known?: ReadonlyArray<{ agent?: string; vendor: string; agentHost?: string }>; clientName: string; redirectHost: string; kind: 'dcr' | 'cimd'; clientId: string; params: Record<string, string>; presets: Preset[]; phone?: boolean; nameMarks?: boolean; lane?: LaneId | null; /** Phone door only: a Face ID passkey made for this address exists. */ faceid?: boolean }, nonce: string): string {
  // A lane's own address (lanes.ts): the lane is chosen by the address the app connected to, so it is the one option, already
  // picked. A locked area the lane is for stays closed unless the person ticks it here.
  const lane = v.lane ? laneChoices().find(l => l.id === v.lane) ?? null : null;
  const options = lane
    ? `
    <label class="check consent-option"><input type="radio" name="preset" value="lane:${esc(lane.id)}" checked> <b>${esc(lane.label)} lane</b>: ${esc(lane.line)}</label>${lane.mayOpen.map(o => `
    <label class="check consent-option"><input type="checkbox" name="open" value="${esc(o.silo)}"> Also open my ${esc(o.label)} area to this lane <span class="muted">(locked for every other app; only you can open it)</span></label>`).join('')}`
    : v.presets.filter(p => p.remote).map((p, i) => `
    <label class="check consent-option"><input type="radio" name="preset" value="${esc(p.id)}"${i === 0 ? ' checked' : ''}> <b>${esc(p.label)}</b>: ${esc(p.blurb)}${p.mode === 'answers' ? ' Privacy mode: no answer is written by a small model on ' + here() + ' for this app; it asks yes-or-no proof questions and may ask you to open more areas, which you decide. The first option, reading with search, is more accurate.' : ''}</label>`).join('');
  const body = `
<h1>${lane ? `Connect an agent's ${esc(lane.label)} thread to your vault?` : 'Connect an app to your vault?'}</h1>
<div class="card">
  <p class="lead"><b>${esc(v.clientName)}</b> wants to connect${lane ? `, through your <b>${esc(lane.label)} lane</b>. Your agent has threads: this one gets only the ${esc(lane.label)} lane's part` : ''}.</p>
  ${lane && poolsMemory(v.clientName) ? `<p class="notice" id="pooling">${esc(POOLING_LINE)}</p>` : ''}
  <p>After you approve, it is sent back to <b>${esc(v.redirectHost)}</b>${LOOPBACK_HOST.test(v.redirectHost) ? ' (a program on the computer you are signing in from)' : ''}. ${v.kind === 'cimd' ? `It identifies itself as <code>${esc(v.clientId)}</code>.` : 'It registered itself a moment ago; check the address above is the app you are connecting.'}</p>
  ${(() => { const w = spoofWarning(v.clientName, v.redirectHost, v.nameMarks) ?? sameNameWarning(v.clientName, v.redirectHost, v.known ?? []); return w ? `<p class="notice" id="spoof">${esc(w)}</p>` : ''; })()}
  <form id="consent" class="stack-form" method="post">
    <p><b>What may it read?</b> ${lane
      ? 'Set by the address it connected to. Revoke it any time in Apps (Share in Advanced). Iron Chest, secrets and every other locked area stay closed.'
      : 'Change it any time in Apps (Share in Advanced). Iron Chest, secrets and locked areas stay closed whatever you pick.'}</p>
    ${options}
    ${v.phone ? `<label class="field" for="pair"><span>Pairing code <em>(shown on your Mac, on the Phone page; it changes every time you press Allow, works once, and expires 15 minutes after you press Allow)</em></span>
    <input type="text" id="pair" name="pair" inputmode="numeric" autocomplete="one-time-code" maxlength="9" required></label>
    <label class="field" for="secret"><span>Your vault passphrase, to approve <em>(checked on your Mac; 10 wrong tries pause approving for 15 minutes)</em></span>
    <input type="password" id="secret" name="secret" autocomplete="current-password" required></label>` : `<label class="field" for="secret"><span>Vault passphrase. <em>Asked again because this app's key outlives this sign-in. 10 wrong tries pause approving for 15 minutes.</em></span>
    <input type="password" id="secret" name="secret" autocomplete="current-password" required></label>`}
    ${v.phone && v.faceid ? `<div class="row" id="faceid-row" hidden><button class="primary" type="button" id="faceid" data-action="faceid">Approve with Face ID</button></div><p class="hint" id="faceid-hint" hidden>Type the pairing code above, then press Approve with Face ID. Or type your passphrase and press Allow.</p>` : ''}
    <div class="row"><button class="primary" type="submit" name="decision" value="allow">Allow</button> <button type="button" data-action="deny">Deny</button></div>
  </form>
</div>${v.phone ? '<p class="hint">You opened this page through your Shrugbit\'s phone address. Only this approval, and the connection you approve, can be reached here; your notes and the rest of Shrugbit stay on your Mac.</p>' : ''}`;
  const script = `
const params = ${JSON.stringify(v.params).replace(/</g, '\\u003c')};
let sameName = false;
async function decide(allow, faceid) {
  const preset = (document.querySelector('input[name=preset]:checked') || {}).value;
  const open = [...document.querySelectorAll('input[name=open]:checked')].map(x => x.value);
  const box = document.getElementById('secret');
  const pairBox = document.getElementById('pair');
  const r = await api('/oauth/authorize/decide', Object.assign({}, params, { allow, preset }, open.length ? { open } : {}, allow && faceid ? { faceid, pair: pairBox ? pairBox.value : '' } : allow && box ? { secret: box.value, pair: pairBox ? pairBox.value : '' } : {}, allow && sameName ? { sameName: true } : {}));
  if (r.confirm) { sameName = true; toast(r.confirm, true); return; }
  location.href = r.redirect;
}
${v.phone && v.faceid ? `${PASSKEY_JS}
if (window.PublicKeyCredential) { document.getElementById('faceid-row').hidden = false; document.getElementById('faceid-hint').hidden = false; }
handlers.faceid = async (el) => {
  const pair = document.getElementById('pair');
  if (!pair.value.trim()) { toast('Type the pairing code from your Mac first.', true); pair.focus(); return; }
  el.disabled = true;
  try {
    const o = await api('/oauth/faceid/begin', params);
    const a = await navigator.credentials.get({ publicKey: { challenge: unb64u(o.challenge), rpId: o.rpId, userVerification: 'required', timeout: 60000, allowCredentials: o.allow.map(id => ({ type: 'public-key', id: unb64u(id) })) } });
    await decide(true, { id: b64u(a.rawId), challenge: o.challenge, authenticatorData: b64u(a.response.authenticatorData), clientDataJSON: b64u(a.response.clientDataJSON), signature: b64u(a.response.signature) });
    el.disabled = false;
  } catch (err) { toast(err.message + ' You can type your passphrase instead.', true); el.disabled = false; }
};` : ''}
document.getElementById('consent').addEventListener('submit', (e) => { e.preventDefault(); decide(true).catch(err => toast(err.message, true)); });
handlers.deny = () => decide(false);`;
  return page({ title: 'Connect an app', tab: 'share', nonce, body: '<style>.card p,.card b,.card code{overflow-wrap:anywhere}label.check.consent-option{display:block;margin:0.4rem 0}.stack-form{display:grid;gap:0.4rem;margin-top:0.8rem}.stack-form input[type=text],.stack-form input[type=password]{font-size:var(--t-16)}.stack-form button{min-height:44px}</style>' + body, script, bare: v.phone });
}

/** An authorization request that cannot be sent back to the app safely: shown here instead of redirecting anywhere. */
export function renderOAuthError(message: string, nonce: string, o: { bare?: boolean } = {}): string {
  return page({ title: 'Cannot connect', tab: 'share', nonce, body: `<h1>This app cannot connect</h1><div class="card"><p>${esc(message)}</p><p class="hint">Nothing was shared. You can close this page.</p></div>`, bare: o.bare });
}
