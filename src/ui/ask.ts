import { esc, moreMenu, page, PRACTICE_HANDLER } from './layout.js';
import { ON_DEVICE_ANSWERS_LABEL } from '../connect/answers-setting.js';

export interface AskView {
  /** A Shrugbit on a server: the page says "your server" where a Mac install says "this Mac" (referee on 6be7bca). */
  hosted?: boolean;
  reachable: boolean;
  modelError?: string;
  endpointUrl: string;
  endpointLocal: boolean;
  embedModel: string | null;
  notesModel: string | null;
  installed: string[];
  loaded: string[];
  chunks: number;
  noted: number;
  files: number;
  lastRun: { at: string; ms: number; notesFailed: number } | null;
  running: boolean;
  sampleLoaded: boolean;
  /** A practice vault: the only kind of vault the sample notes are added to (2026-10-11). */
  practice: boolean;
  sensitive: Array<{ fileId: string; title: string; share: string; reason: string }>;
  /** Everyday areas with the number of filed lines in each: names and counts only, no text (IMP-FIRSTQ). Empty when the vault is empty or locked. */
  areas?: Array<{ silo: string; count: number }>;
  /** The person turned on-device answers on (connect/answers-setting.ts). Off when absent: the page shows the matching notes and no written answer. */
  answersOn?: boolean;
}

/** One fixed question per everyday area. Locked areas (identity, health, money, beliefs) and "other" have none, by design. */
const STARTERS: Record<string, string> = {
  work: 'What do I do at work?',
  family: 'Who is in my family?',
  shopping: 'What do I plan to buy?',
  learning: 'What am I learning?',
  interests: 'What are my interests?',
  style: 'How do I like answers formatted?',
};

/** The area a suggested question stands for, when the question is exactly one of them; otherwise null. */
export function starterArea(question: string): string | null {
  const q = String(question ?? '').replace(/\s+/g, ' ').trim();
  for (const [area, text] of Object.entries(STARTERS)) if (text === q) return area;
  return null;
}

/** Up to three questions, from the areas that have filed lines, the fullest first. Built from area names and counts only. */
export function suggestedQuestions(areas: AskView['areas']): string[] {
  return (areas ?? [])
    .filter(a => Object.prototype.hasOwnProperty.call(STARTERS, a.silo) && Number.isFinite(a.count) && a.count > 0)
    .sort((x, y) => y.count - x.count || x.silo.localeCompare(y.silo))
    .slice(0, 3)
    .map(a => STARTERS[a.silo]);
}

/** Where the model runs, as the page says it: "on this Mac", or the other machine's address (audit ASK-04). */
function modelHost(v: AskView): string {
  try { return new URL(v.endpointUrl).host || v.endpointUrl; } catch { return v.endpointUrl; }
}

export function renderAsk(v: AskView, nonce: string): string {
  const host = modelHost(v);
  // Where Shrugbit itself runs, as the page says it: this Mac, or the person's server for a hosted Shrugbit.
  const HERE = v.hosted ? 'your server' : 'this Mac';
  // A string for the page's script: JSON, with "<" written so that no address can close the script element.
  const js = (t: string) => JSON.stringify(t).replace(/</g, '\\u003c');
  const ago = (iso: string) => {
    const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
  };
  const status = v.reachable
    ? `<p><span class="pill pill-ok">running</span> ${v.endpointLocal ? 'on ' + HERE : '<b>on another machine</b>'} <span class="muted">(${esc(v.endpointUrl)})</span></p>
       <p>Analyst: <b>${esc(v.notesModel ?? 'none installed')}</b>${v.notesModel && v.loaded.includes(v.notesModel) ? ' <span class="muted">(already in memory, shared with other apps on ' + HERE + ')</span>' : ''} · Meaning search: <b>${esc(v.embedModel ?? 'none installed')}</b></p>`
    : `<p><span class="pill pill-warn">not running</span> ${esc(v.modelError ?? '')}. ${v.hosted ? 'Start the model server on your server' : 'Open the Ollama app on this Mac'}, then reload this page.</p>`;
  const understood = v.chunks
    ? `<p>Understood: <b>${v.chunks}</b> pieces from ${v.files} notes, <b>${v.noted}</b> with analyst notes${v.lastRun ? ` · last run ${ago(v.lastRun.at)}, took ${Math.round(v.lastRun.ms / 1000)} s${v.lastRun.notesFailed ? `, ${v.lastRun.notesFailed} notes failed` : ''}` : ''}.</p>`
    : '<p class="muted"><span class="adv">Not run yet. Your notes are only searched by keyword until you press the button.</span><span class="basic">Ask finds your notes by their words now. Press the button once and it finds them by meaning too. ' + (v.endpointLocal ? 'It runs on ' + HERE + '.' : 'It uses ' + esc(host) + ', a machine you allowed; your shareable notes are sent there.') + '</span></p>';

  const sensitive = v.sensitive.length
    ? `<p class="hint">These are shared with connected apps, but your local analyst thinks they are sensitive. Nothing changes unless you press the button.</p>
       ${v.sensitive.map(s => `<div class="sens"><div><b>${esc(s.title)}</b> <span class="pill share-${esc(s.share)}">${esc(s.share)}</span><div class="muted">${esc(s.reason || 'sensitive')}</div></div>
         <button type="button" data-action="make-private" data-id="${esc(s.fileId)}">Make private</button></div>`).join('')}`
    : `<p class="muted">${v.noted ? 'Nothing shareable looks sensitive.' : 'Runs after your notes are understood.'}</p>`;

  // The model is not running, or the notes were never understood: the person has something to do, so the card stays in the simple view.
  const aiNeedsYou = !v.reachable || !v.chunks;
  const body = `
<style>
.sens { display: flex; justify-content: space-between; align-items: center; gap: 0.8rem; padding: 0.55rem 0; border-top: 1px solid var(--border); }
.answer { font-size: var(--t-16); line-height: var(--lh-16); margin: 0.8rem 0 0.4rem; white-space: pre-wrap; }
.src { border-top: 1px solid var(--border); padding: 0.55rem 0; font-size: var(--t-14); line-height: var(--lh-14); }
.src .excerpt { color: var(--fg2); white-space: pre-wrap; margin: 0.2rem 0; }
.note { font-size: var(--t-13); line-height: var(--lh-13); color: var(--fg3); }
dialog.ask-first { max-height: calc(100vh - 2rem); overflow: auto; }
dialog.ask-first p { white-space: pre-line; overflow-wrap: anywhere; }
.bar { height: 6px; background: var(--card2); border-radius: 3px; overflow: hidden; margin-top: 0.5rem; }
.bar > span { display: block; height: 100%; background: var(--accent); width: 0; transition: width 0.3s; }
mark.chosen { background: var(--accent-soft); color: var(--fg); border-radius: 3px; padding: 0 2px; box-shadow: inset 0 -2px 0 var(--accent); }
input.big { font-size: var(--t-16); line-height: var(--lh-16); padding: 0.6rem 0.75rem; }
/* The simple view: the question comes first; what it needs from you (a model that is not running, notes not yet understood) stays in sight. */
html:not(.adv) .ask-flow { display: flex; flex-direction: column; }
html:not(.adv) .ask-flow > #ask-card { order: -2; }
html:not(.adv) .ask-flow > .actions { order: -1; }
html:not(.adv) #ask input.big { padding: 0.75rem 0.9rem; }
html:not(.adv) #ask button { padding: 0.75rem 1.4rem; font-size: var(--t-16); line-height: var(--lh-16); }
</style>
<h1>Ask your notes</h1>
${!v.answersOn
  ? (v.endpointLocal
    ? '<p class="lead">Finds the notes and passages that match your question, best first. Nothing leaves ' + HERE + '. Shrugbit does not write an answer for you unless you turn on-device answers on, in the Advanced settings.</p>'
    : `<p class="lead">Finds the notes and passages that match your question, best first, using ${esc(host)} (a machine you allowed). Your question and the shareable passages it reads are sent there. Shrugbit does not write an answer for you unless you turn on-device answers on, in the Advanced settings.</p>`)
  : v.endpointLocal
  ? `<p class="lead basic">Your own AI answers from your notes. Nothing leaves ${HERE}.</p>
<p class="lead adv">Your own AI, on ${HERE}. It finds the passages of your notes that fit your question and answers from them, with sources. Nothing leaves ${HERE}. It can miss: when it does not find an answer, the closest notes are shown anyway.</p>`
  : `<p class="lead">Your AI runs on another machine you allowed (${esc(host)}). It finds the passages of your notes that fit your question and answers from them, with sources. Your question and the shareable passages it reads are sent there.</p>`}

<div class="ask-flow">
<div class="actions basic">${moreMenu([
    { label: 'Try it with sample notes', reveal: '#sample-card' },
    ...(aiNeedsYou ? [] : [{ label: 'Local AI and understanding', reveal: '#ai-card' }]),
    ...(v.sensitive.length ? [] : [{ label: 'Privacy check', reveal: '#sens-card' }]),
  ])}</div>
<section class="card adv" id="sample-card">
  <h2>Try it with sample notes</h2>
  ${!v.practice && !v.sampleLoaded
    ? '<p class="hint">Maya, a made-up person, has 22 notes to try questions on, including an investment memo and meeting notes. They live in a practice vault with its own folder, so nothing made up joins your notes.</p><div class="row"><button class="primary" type="button" data-action="practice" data-path="/ask">Try it in the practice vault</button></div>'
    : v.sampleLoaded
    ? `<p class="hint">Sample notes for Maya (a made-up person) are in ${v.practice ? 'this practice vault' : 'your vault, put there by an earlier version'}, including an investment memo and meeting notes. They are marked "sample".</p><div class="row"><button type="button" data-action="sample-remove">Remove sample notes</button></div>`
    : '<p class="hint">Adds 22 notes about Maya, a made-up person, including an investment memo and meeting notes. Two are private and two are sensitive on purpose. You can remove them all with one click.</p><div class="row"><button class="primary" type="button" data-action="sample-load">Load sample notes</button></div>'}
</section>

<section class="card${aiNeedsYou ? '' : ' adv'}" id="ai-card">
  <h2><span class="adv">Local AI</span><span class="basic">Find notes by meaning too</span></h2>
  ${v.reachable ? `<div class="adv">${status}</div>` : status}
  ${understood}
  <div class="row"><button class="primary adv" type="button" data-action="understand"${v.reachable && v.embedModel ? '' : ' disabled'}>${v.chunks ? 'Update understanding' : 'Understand my notes'}</button>${/* The simple view's one main action is Ask (UX walk 2026-11-26, F6): the same button, quiet, in plain words. */ ''}<button class="basic" type="button" data-action="understand"${v.reachable && v.embedModel ? '' : ' disabled'}>${v.chunks ? 'Update' : 'Turn this on'}</button>
    <span id="progress" class="muted" aria-live="polite"></span></div>
  <div class="bar" id="bar" hidden><span></span></div>
  <p class="hint adv" style="margin-top:0.6rem">The first run takes 5 to 7 seconds per piece on ${v.hosted ? 'a Mac' : 'this Mac'} (measured); after that only new or changed notes are processed.</p>
</section>

<section class="card adv" data-setting="on-device-answers">
  <h2>On-device answers</h2>
  <p class="hint">Off by default. Shrugbit's own small model can write a short answer from your notes, but it was right on about 45 percent of questions in a first blind run (90 of 201), so it is not recommended. Off, you get the matching notes and apps get the same passages through search. On, apps you gave an ask tool may ask questions, and this page writes answers too. Before it turns on, you see which connections get that tool.</p>
  <div class="row"><span id="answers-state"><b>${esc(v.hosted ? ON_DEVICE_ANSWERS_LABEL.replace('on this Mac', 'on your server') : ON_DEVICE_ANSWERS_LABEL)}:</b> ${v.answersOn ? 'on' : 'off'}</span>
    <button type="button" id="answers-toggle" data-action="answers-setting" data-on="${v.answersOn ? '0' : '1'}">${v.answersOn ? 'Turn off' : 'Turn on'}</button></div>
</section>

<section class="card" id="ask-card">
  <h2 class="adv">Ask</h2>
  <form id="ask" class="row">
    <input class="grow big" id="ask-q" type="text" name="q" maxlength="500" placeholder="e.g. How do I like answers formatted?" aria-label="Question">
    <button class="primary" type="submit">Ask</button>
  </form>
  ${(() => { const qs = suggestedQuestions(v.areas); return qs.length ? `<div class="row" id="starters" aria-label="Questions to try">${qs.map(q => `<button type="button" class="link" data-action="starter" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>` : ''; })()}
  <div id="answer" aria-live="polite"></div>
</section>

<section class="card${v.sensitive.length ? '' : ' adv'}" id="sens-card">
  <h2>Privacy check by your analyst</h2>
  ${sensitive}
</section>
</div>`;

  const script = `
const THINKING = ${js(v.answersOn ? (v.endpointLocal ? 'Thinking on ' + HERE + '...' : `Thinking on ${host}...`) : (v.endpointLocal ? 'Searching your notes on ' + HERE + '...' : `Searching on ${host}...`))};
const SENT = ${js(v.endpointLocal ? 'Nothing left ' + HERE + '.' : `Sent to ${host} to answer.`)};
async function poll() {
  const s = await api('/api/understand/status', {});
  const p = document.getElementById('progress');
  const bar = document.getElementById('bar');
  if (s.running) {
    const pct = s.total ? Math.round(100 * s.done / s.total) : 0;
    const label = { chunking: 'Reading notes', notes: 'Writing analyst notes', embedding: 'Learning meaning' }[s.phase] || 'Working';
    p.textContent = label + (s.total > 1 ? ' ' + s.done + ' of ' + s.total : '') + '...';
    bar.hidden = false; bar.firstElementChild.style.width = pct + '%';
    setTimeout(poll, 1000);
  } else if (s.error) {
    p.textContent = ''; bar.hidden = true; toast(s.error, true);
  } else if (s.finished) {
    location.reload();
  }
}
${PRACTICE_HANDLER}
handlers['sample-load'] = async () => { const r = await api('/api/sample/load', {}); reloadSaying('Added ' + r.added + ' sample notes. Now turn on finding them by meaning.'); };
handlers['sample-remove'] = async () => { const r = await api('/api/sample/remove', {}); toast('Removed ' + r.removed + ' sample notes'); setTimeout(() => location.reload(), 700); };
// Turning on first lists the connections that would get the ask tool, and waits for a yes (R5-AN-2). Turning off asks nothing.
let answersAsking = false;
const askList = (apps) => {
  if (!apps.length) return 'No connection gets the ask tool when this turns on. This page will write answers.';
  return 'Turning this on gives the ask tool to ' + (apps.length === 1 ? 'this connection' : 'these ' + apps.length + ' connections') + ' at once, and this page will write answers:\\n\\n'
    + apps.map(a => '- ' + (a.name || 'Unnamed app') + ' (' + [a.host ? 'signs in from ' + a.host : '', a.lanes.length ? 'threads: ' + a.lanes.join(', ') : '', a.made ? 'made ' + a.made : '', a.paused ? 'paused now, gets it when you let it back in' : ''].filter(Boolean).join('; ') + ')').join('\\n')
    + '\\n\\nRevoked and ended connections get nothing.';
};
handlers['answers-setting'] = async (el) => {
  if (answersAsking) return;
  answersAsking = true;
  try {
    const body = { on: el.dataset.on === '1' };
    if (body.on) {
      const r = await api('/api/answers/preview', {});
      if (!Array.isArray(r.apps)) throw new Error('The list of connections could not be read. Nothing was turned on.');
      if (!(await askFirst(askList(r.apps), 'Turn on'))) return;
      body.confirmed = r.apps.map(a => a.id);
    }
    el.disabled = true;
    await api('/api/answers/setting', body);
    location.reload();
  } catch (err) { el.disabled = false; toast(err.message, true); } finally { answersAsking = false; }
};
handlers.starter = (el) => { const box = document.getElementById('ask-q'); box.value = el.dataset.q; box.focus(); };
handlers.understand = async (el) => { el.disabled = true; await api('/api/understand/start', {}); poll(); };
handlers['make-private'] = async (el) => { await api('/api/me/share', { id: el.dataset.id, share: 'private' }); toast('Made private'); setTimeout(() => location.reload(), 500); };
document.getElementById('ask').addEventListener('submit', async (e) => {
  e.preventDefault();
  const out = document.getElementById('answer');
  const q = e.target.q.value;
  if (!String(q).trim()) { out.innerHTML = '<p class="muted">Type a question first, for example: What do I like?</p>'; return; }
  out.innerHTML = '<p class="muted">' + esc(THINKING) + '</p>';
  try {
    const r = await api('/api/ask', { question: q });
    // The closest notes come first (2026-11-21, POS-2): whatever the model did, the person sees the passages the search found, best
    // first, at most five, and the line the model chose is marked. For 96 of 98 answerable questions on the development persons the
    // right note is among the first five, also when the model fails. The same passages as before: nothing new is read or asked.
    // The model numbers the passages as it was shown them; the page lists them best first and renumbers. The answer's [n] is renumbered
    // with them, so [2] in the answer is the passage drawn as [2] (and cited ones are always drawn, top five or not).
    const all = (r.hits || []).map((h, i) => ({ h, was: i + 1 }));
    const citedIds = new Set((r.citations || []).map(c => c.chunkId));
    const best = all.slice().sort((x, y) => (y.h.score || 0) - (x.h.score || 0));
    const top = best.slice(0, 5);
    const shown = [...top, ...best.slice(5).filter(x => citedIds.has(x.h.chunk.id))];
    const hits = shown.map(x => x.h);
    const now = new Map(shown.map((x, i) => [x.was, i + 1]));
    const cited = citedIds;
    const chosen = (r.used || []).map(u => String(u.text || '').trim()).filter(t => t.length > 1);
    // The text of a passage with the chosen line marked (found word for word in it); a long passage is cut around the mark.
    const excerpt = (text) => {
      let at = -1, len = 0;
      for (const t of chosen) { const i = text.indexOf(t); if (i >= 0 && (at < 0 || i < at)) { at = i; len = t.length; } }
      if (at < 0) return esc(text.slice(0, 400)) + (text.length > 400 ? '...' : '');
      const from = Math.max(0, at - 120), to = Math.min(text.length, Math.max(at + len + 120, from + 400));
      return (from > 0 ? '...' : '') + esc(text.slice(from, at)) + '<mark class="chosen">' + esc(text.slice(at, at + len)) + '</mark>' + esc(text.slice(at + len, to)) + (to < text.length ? '...' : '');
    };
    // A held question or a model that could not be reached says why; a refusal with passages found says where to look instead.
    const heldWhy = r.notFound && r.withheld && r.answer && r.answer !== 'NOT IN MY NOTES' ? r.answer : '';
    const nothing = r.notFound && !heldWhy;
    out.innerHTML = '<div class="answer">' + (heldWhy ? esc(heldWhy) : nothing ? (r.passagesOnly ? (hits.length ? 'These notes match your question. On-device answers are off, so no answer was written.' : 'No note matched this question.') : hits.length ? 'The on-device answer did not find it. The closest notes are below.' : 'No note matched this question.') : esc(r.answer).replace(/\\[(\\d+)\\]/g, (m, n) => (now.has(Number(n)) ? '[' + now.get(Number(n)) + ']' : m))) + '</div>'
      // An answer that failed the check against the notes is shown to you, and marked (audit ASK-05).
      + (!r.notFound && ((r.verification && !r.verification.ok) || r.withheld) ? '<p class="hint"><span class="pill pill-warn">not checked</span> Shrugbit could not check this answer against your notes. Read the passages below before you rely on it.</p>' : '')
      // A sentence that may answer this is held for invisible characters (decision D-ASK-A): said plainly, never read by a model.
      + (r.notFound && r.heldHidden ? '<p class="hint">' + (r.heldHidden === 1 ? 'One sentence in your notes that shares words with this question is' : r.heldHidden + ' sentences in your notes that share words with this question are') + ' held back: ' + (r.heldHidden === 1 ? 'it holds' : 'they hold') + ' invisible characters (a right-to-left keyboard adds some), which can hide instructions to an AI, so no AI reads ' + (r.heldHidden === 1 ? 'it' : 'them') + ' until you open ' + (r.heldHidden === 1 ? 'its note' : 'their notes') + ' on the Me page and release ' + (r.heldHidden === 1 ? 'it' : 'them') + '.</p>' : '')
      + (hits.length ? '<h3 id="closest">The closest notes</h3>' + hits.map((h, i) => '<div class="src"><b>[' + (i + 1) + ']</b> ' + (cited.has(h.chunk.id) ? '<span class="pill pill-ok">cited</span> ' : '') + esc(h.chunk.heading)
        + (h.chunk.state !== 'secret' && String(h.chunk.text || '').trim() === String(h.chunk.heading || '').trim() ? '' : '<div class="excerpt">' + (h.chunk.state === 'secret' ? '<span class="pill pill-bad" title="Looks like a password, key or card number. It is never shared through any connection.">secret: never shared</span> ' + '•'.repeat(8) : excerpt(h.chunk.text)) + '</div>')
        + (h.note ? '<div class="note adv">Analyst note: ' + esc(h.note.summary) + (h.note.topics.length ? ' · ' + h.note.topics.map(esc).join(', ') : '') + '</div>' : '')
        + '<div class="note adv">Found by ' + [h.keywordRank ? 'words #' + h.keywordRank : '', h.meaningRank ? 'meaning #' + h.meaningRank : ''].filter(Boolean).join(' and ') + '</div></div>').join('') : '')
      + '<p class="hint">' + (r.fallback ? esc(r.fallback) + '. ' : '') + (r.model ? '<span class="adv">Answered by ' + esc(r.model) + ' in ' + (r.ms / 1000).toFixed(1) + ' s. </span><span class="basic">Answered by your local assistant in ' + (r.ms / 1000).toFixed(1) + ' s. </span>' : '') + esc(SENT) + '</p>';
  } catch (err) { out.innerHTML = ''; toast(err.message, true); }
});
${v.running ? 'poll();' : ''}
`;
  return page({ title: 'Ask', tab: 'ask', body, script, nonce });
}
