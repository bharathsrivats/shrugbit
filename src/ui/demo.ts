import { esc, page, PRACTICE_HANDLER } from './layout.js';

export interface DemoView {
  loaded: boolean;
  notes: number;
  memoId: string | null;
  summary: { tokens: number; spans: number; byState: Record<string, number> } | null;
  shopsUrl: string;
  encrypted: boolean;
  /** Set while turning encryption on or off is under way or stopped part-way: then the page never says "encrypted". */
  switching?: string | null;
  /** A practice vault: the only kind of vault the demo writes into (2026-10-11). */
  practice: boolean;
}

export function renderDemo(v: DemoView, nonce: string): string {
  if (!v.practice) return renderDemoOffer(v, nonce);
  const s = v.summary;
  const body = `
<h1>See it work</h1>
<p class="lead basic">Seven steps on Maya, a made-up person.</p>
<p class="lead adv">Seven steps, each running the real thing: a fictional person's notes are sorted sentence by sentence on this computer, four AI apps connect and get only what the rules allow, a shop asks for proofs instead of data, and every word that leaves is accounted for.</p>

<div class="card">
  <h2>1. Load Maya's notes</h2>
  <p class="hint"><span class="adv">A meeting memo with a personal medical aside, a clipped web page that tries to instruct AI readers (once visibly, once in invisible characters), an email full of boilerplate, a wifi password, and sentences about health, money, beliefs and where she lives. </span>Maya is fictional.</p>
  <div class="row"><button class="primary" data-action="load">${v.loaded ? 'Load again' : 'Load her notes'}</button><span id="load-out" class="muted">${v.loaded ? `${v.notes} notes loaded.` : ''}</span></div>
</div>

<div class="card">
  <h2>2. Sort every sentence on this computer</h2>
  <p class="hint adv">Fixed rules run first (passwords, contact details, ID numbers, instructions to AIs, boilerplate). Then the local model sorts each remaining sentence into a topic in an area of life. It can only make things stricter. Until a sentence is sorted, no app sees it.</p>
  <div class="row"><button data-action="sort">Sort now</button><span id="sort-out" class="muted"></span></div>
  <div class="bar" id="sort-bar" hidden><span></span></div>
  <div id="summary" class="hint">${s ? summaryLine(s) : ''}</div>
</div>

<div class="card">
  <h2>3. Look inside one note</h2>
  <p class="hint adv">Every sentence of the meeting memo, colored by area. The chemo aside is locked; the work lines reach only apps allowed to read work, once sorted.</p>
  ${v.memoId ? `<a class="btn" href="/note/${encodeURIComponent(v.memoId)}">Open the memo, sentence by sentence</a>` : '<span class="muted">Load the notes first.</span>'}
</div>

<div class="card">
  <h2>4. Connect four AI apps and let them read</h2>
  <p class="hint adv">Each connects the way a real AI app does, with its own key, and uses only the tools Shrugbit offers it. Watch what each one receives, and what it is refused.</p>
  <div class="row"><button class="primary" data-action="apps">Connect and run the apps</button><span id="apps-out" class="muted"></span></div>
  <div id="apps"></div>
</div>

<div class="card">
  <h2>5. Prove without revealing</h2>
  <p class="hint adv">Maya's wallet holds demo credentials (a birth year, a bank balance, a region) and a budget she stated. A shop asks yes-or-no questions; Maya approves in Shrugbit; the shop gets a zero-knowledge proof and never the numbers. ShopBot asked the same way in step 4: its question is waiting on the Verify tab.</p>
  <div class="row"><a class="btn btn-primary" href="${esc(v.shopsUrl)}" target="_blank" rel="noopener">Open the demo shop</a><a class="btn" href="/verify"><span class="adv">Open Verify</span><span class="basic">Open Proofs</span></a></div>
  <p class="hint adv">The shops start with the demo. A second shop shows that two shops get two different private names for Maya.</p>
</div>

<div class="card">
  <h2>6. Check the ledger</h2>
  <p class="hint adv">Every word: delivered to which app, or held back and why. Each entry in the log of what apps received carries the fingerprint of the one before, so an edit anywhere shows.</p>
  <div class="row"><a class="btn" href="/ledger">Open the ledger</a><button data-action="verify-chain">Check the chains</button><span id="chain-out" class="muted"></span></div>
</div>

<div class="card">
  <h2>7. Look at the disk</h2>
  <p class="hint">${v.switching ? `Not fully encrypted right now: ${esc(v.switching)}.` : v.encrypted ? 'Encryption is on: note text, file names, logs and the index are unreadable on disk.' : 'Encryption is off for this vault. Turn it on in the Vault tab, then check the disk.'}</p>
  <a class="btn" href="/vault"><span class="adv">Open the vault</span><span class="basic">Open Settings</span></a>
</div>
<p class="hint"><button class="link" data-action="reset">Remove Maya's notes and the demo apps</button></p>`;
  const script = `
const $ = (id) => document.getElementById(id);
const STATE_WORDS = { pending: 'waiting', quarantined: 'blocked', dropped: 'left out' };
const summary = (s) => s.spans + ' sentences: ' + Object.entries(s.byState).filter(([, n]) => n).map(([k, n]) => n + ' ' + (STATE_WORDS[k] || k)).join(', ') + '.';
handlers.load = async () => { const r = await api('/api/demo/load', {}); $('load-out').textContent = r.notes + ' notes loaded, wallet filled.'; setTimeout(() => location.reload(), 700); };
handlers.sort = async (el) => {
  el.disabled = true;
  await api('/api/silo/start', {});
  $('sort-bar').hidden = false;
  // No progress for 15 seconds: the local AI is busy elsewhere or loading. Say so, instead of "0 of 38" for minutes (2026-10-09).
  let last = -1, since = Date.now();
  const tick = async () => {
    const s = await api('/api/silo/status', {});
    if (s.done !== last) { last = s.done; since = Date.now(); }
    const pct = s.total ? Math.round(100 * s.done / s.total) : 0;
    $('sort-bar').firstElementChild.style.width = pct + '%';
    $('sort-out').textContent = s.running && s.stage === 'index' ? ('All ' + s.total + ' sentences are sorted. Now updating the search index so the apps can find them.') : s.running ? ('Sorting sentence ' + s.done + ' of ' + s.total + '...' + (Date.now() - since > 15000 ? ' Waiting for the local AI: another app may be using it, or it is still loading.' : '')) : s.error ? s.error : 'Done.';
    if (s.running) return setTimeout(tick, 800);
    el.disabled = false;
    if (!s.error) { const d = await api('/api/demo/summary', {}); $('summary').textContent = summary(d); }
  };
  tick();
};
const clip = (t, n) => t.length > n ? t.slice(0, n) + '...' : t;
// What a connected app is told about its own terms arrives as data ({"offer":{...}}); the person reads it as a sentence, with the same facts.
const listWords = (a) => !a || !a.length ? 'none' : a.join(', ');
function callText(c) {
  const text = c.ok ? c.text : (c.text || c.summary);
  if (c.tool !== 'get_offer' || !c.ok) return text;
  try {
    const j = JSON.parse(c.text), o = j.offer;
    if (!o || typeof o !== 'object') return text;
    const asks = Array.isArray(j.questions) ? j.questions.length : 0;
    return 'The terms of this connection. App: ' + o.app + '. It may ' + (o.mode === 'answers' ? 'get short answers, never notes, drawn from these areas' : (o.mode === 'read' || !o.mode ? 'read' : o.mode) + ' notes in these areas') + ': ' + listWords(o.silos) + '; kinds of note: ' + listWords(o.sections) + '; sharing levels: ' + listWords(o.sharing) + '. '
      + 'It may ' + (o.slice ? '' : 'not ') + 'keep its own notes here, and ' + (o.answers ? 'may' : 'may not') + ' ask questions that Shrugbit answers on this computer. Yes-or-no questions you have opened to it: ' + asks + '. '
      + 'It ends ' + String(o.expires || 'not set').slice(0, 10) + '. Fingerprint of these terms: ' + String(j.offer_sha256 || '').slice(0, 16) + '.';
  } catch (e) { return text; }
}
handlers.apps = async (el) => {
  el.disabled = true; $('apps-out').textContent = 'Connecting...';
  try {
    const runs = await api('/api/demo/apps', {});
    $('apps-out').textContent = '';
    $('apps').innerHTML = runs.map(r => '<div class="card"><h2>' + esc(r.app) + '</h2><p class="hint">' + esc(r.role) + '</p>' +
      r.calls.map(c => '<details' + (c.tool === 'get_context' || c.tool === 'ask' ? ' open' : '') + '><summary><code>' + esc(c.tool) + '</code> ' + (!c.ok ? '<span class="bad">refused</span>' : c.tool === 'ask' && /NOT IN MY NOTES/i.test(c.text) ? '<span class="muted">no answer found</span>' : '<span class="ok">answered</span>') + ' ' + esc(clip(c.ok ? callText(c).replace(/\\s+/g, ' ') : c.summary, 110)) + '</summary><pre class="box">' + esc(clip(callText(c) || c.summary, 4000)) + '</pre></details>').join('') +
      (r.thought ? '<p class="hint">The app\\'s own model, using only what it received: <i>' + esc(r.thought) + '</i></p>' : '') + '</div>').join('');
  } catch (e) { $('apps-out').textContent = e.message; }
  el.disabled = false;
};
handlers['verify-chain'] = async () => { const r = await api('/api/ledger/verify', {}); const cut = (c) => c.unfinished ? ' (its last entry was cut off by a stop mid-write and is not counted)' : ''; $('chain-out').textContent = 'Decisions: ' + r.decisions.entries + ' entries, ' + (r.decisions.ok ? 'intact' : 'BROKEN') + cut(r.decisions) + '. What left this computer: ' + r.egress.entries + ' entries, ' + (r.egress.ok ? 'intact' : 'BROKEN') + cut(r.egress) + '.' + (r.access ? ' What your apps read: ' + r.access.entries + ' entries, ' + (r.access.ok ? 'intact' : 'BROKEN at entry ' + r.access.brokenAt) + cut(r.access) + '.' : ''); };
handlers.reset = async () => { if (!(await askFirst('Remove Maya\\'s notes and the demo apps?', 'Remove'))) return; await api('/api/demo/reset', {}); location.reload(); };`;
  return page({ title: 'See it work', tab: 'demo', body, script, nonce });
}

function summaryLine(s: NonNullable<DemoView['summary']>): string {
  const words: Record<string, string> = { pending: 'waiting', quarantined: 'blocked', dropped: 'left out' };
  return `${s.spans} sentences: ${Object.entries(s.byState).filter(([, n]) => n).map(([k, n]) => `${n} ${esc(words[k] ?? k)}`).join(', ')}.`;
}

/** In a person's own vault: the demo runs in the practice vault, never here. */
function renderDemoOffer(v: DemoView, nonce: string): string {
  const body = `
<h1>See it work</h1>
<p class="lead basic">Seven steps on Maya, a made-up person, in a practice vault.</p>
<p class="lead adv">Seven steps, each running the real thing, on Maya: a made-up person with her own notes, apps and wallet. They run in a practice vault, a vault with its own folder, so nothing made up ever joins your notes.</p>
<div class="card">
  <h2>Open the practice vault</h2>
  <p class="hint">It starts on this computer in a few seconds and opens in this window. Every page there says it is the practice vault and links back here. Your notes, your Iron Chest and your connections stay in your own vault.</p>
  <div class="row"><button class="primary" data-action="practice" data-path="/demo">Open the practice vault</button></div>
</div>
${v.loaded ? `<div class="card">
  <h2>Maya's notes are in your vault</h2>
  <p class="hint">An earlier version put the demo in the vault you use: ${v.notes} of Maya's notes. Remove them and the demo apps; the notes go to the Trash.</p>
  <div class="row"><button data-action="reset">Remove Maya's notes and the demo apps</button></div>
</div>` : ''}`;
  const script = `${PRACTICE_HANDLER}
handlers.reset = async () => { if (!(await askFirst('Remove Maya\\'s notes and the demo apps from your vault?', 'Remove'))) return; await api('/api/demo/reset', {}); location.reload(); };`;
  return page({ title: 'See it work', tab: 'demo', body, script, nonce });
}
