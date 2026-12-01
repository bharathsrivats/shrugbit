/**
 * "Who has seen this" on a note's page, and the Recall page reached from the Ledger (2026-10-21). Both show Shrugbit's own
 * records of what left; neither sends anything. The request to delete is text in a box with a copy button that uses the
 * clipboard only: the person sends it themselves.
 */
import { SILO_INFO } from '../context/silo.js';
import { laneLabel } from '../connect/lanes.js';
import type { AppGroup, Delivery, LogProblem, RecallReason, RecallView } from '../connect/recall.js';
import { day, esc, page, when } from './layout.js';

const TOOL_WORDS: Record<string, string> = {
  search: 'found it in a search and saw its title',
  fetch: 'opened the note',
  get_context: 'read it in the context Shrugbit prepares for it',
  ask: 'used it to answer a question',
  'resources/read': 'read it as a resource',
  'resources/list': 'saw its title in the list of your notes',
  export: 'it was in a file you downloaded',
};
export const toolWords = (tool: string) => TOOL_WORDS[tool] ?? 'read it';

/**
 * What a search showed the app, by the count its record keeps (2026-11-26): a search that listed nothing is said to have found
 * nothing. "found it in a search and saw its title" (toolWords) stays for a delivery of one note, which by its record listed that
 * note. An older record keeps no count, and then no number and no title is claimed.
 */
export function searchWords(results: number | undefined): { how: string; got: string } {
  if (typeof results !== 'number') return { how: 'searched your notes', got: 'the results of a search of your notes (this older record does not say how many)' };
  if (results === 0) return { how: 'searched your notes and found nothing', got: 'nothing: it searched your notes and no note matched' };
  return { how: `searched your notes and saw ${results === 1 ? 'one title' : `${results} titles`}`, got: `${results === 1 ? 'one title' : `${results} titles`} from a search of your notes, no text` };
}

const date = (iso: string | null) => (iso ? day(iso) : 'a date Shrugbit did not record');

function statusWords(c: { status: string; at: string | null }): string {
  switch (c.status) {
    case 'active': return 'still connected';
    case 'paused': return `paused since ${date(c.at)}`;
    case 'expired': return `expired on ${date(c.at)}`;
    case 'revoked': return `disconnected on ${date(c.at)}`;
    case 'damaged': return 'its connection is damaged, so Shrugbit refuses it';
    case 'refused': return "refused: this computer's list of ended connections cannot be read";
    case 'download': return 'a file you downloaded';
    default: return 'no longer in your list of connections';
  }
}

/** How a person would name the receiver: the app, or what the download was for. */
export function receiverName(g: { app: string; download: boolean }): string {
  if (!g.download) return g.app;
  const m = /^download for (.+)$/.exec(g.app);
  if (m) return `A file you downloaded for ${m[1]}`;
  if (g.app.startsWith('file:')) return `A file you saved (${g.app.slice(5)})`;
  if (g.app === 'stdout') return 'Text printed in a terminal';
  return g.app;
}

export function problemsHtml(problems: LogProblem[]): string {
  if (!problems.length) return '';
  const name = (l: LogProblem['log']) => (l === 'access' ? 'the access log' : 'the log of what left this computer');
  const items = problems.map(p => {
    if (p.whole) return `<li>${esc(name(p.log))} could not be read at all.</li>`;
    const parts: string[] = [];
    if (p.unreadable) parts.push(`${p.unreadable} ${p.unreadable === 1 ? 'line' : 'lines'} of ${esc(name(p.log))} could not be read`);
    if (p.broken) parts.push(`${esc(name(p.log))} was changed after it was written (${esc(p.broken)})`);
    return `<li>${parts.join('; ')}.</li>`;
  }).join('');
  return `<div class="card recall-problems" role="note"><p class="bad"><b>This list may be incomplete.</b> Any record Shrugbit could not read may have been a delivery:</p><ul class="hint" style="margin-left:1rem">${items}</ul></div>`;
}

/** One app's card: who, whether still connected, every delivery, and the request to delete. */
export function appCard(g: AppGroup, i: number, what: (d: Delivery) => string, limit = 25): string {
  const name = receiverName(g);
  const active = g.connections.some(c => c.status === 'active');
  const pill = g.download ? '<span class="pill pill-plain">download</span>' : active ? '<span class="pill pill-ok">still connected</span>' : `<span class="pill pill-plain">${statusWords(g.connections[0] ?? { status: 'unknown', at: null })}</span>`;
  const conns = g.connections.length > 1 ? `<p class="hint adv">Connections: ${g.connections.map(c => `${esc(c.grantId)} (${statusWords(c)})`).join(', ')}.</p>` : '';
  const shown = g.deliveries.slice(0, limit);
  // A lane's delivery says which of the agent's threads it went to (lanes.ts).
  const rows = shown.map(d => `<tr><td>${when(d.ts, false)}</td><td>${esc(toolWords(d.tool))} <span class="muted adv">(${esc(d.tool)})</span>${d.lane ? ` <span class="pill pill-plain lane-pill">${esc(laneLabel(d.lane))} lane</span>` : ''}</td><td>${what(d)}</td></tr>`).join('');
  const more = g.deliveries.length > shown.length ? `<p class="hint">And ${g.deliveries.length - shown.length} earlier.</p>` : '';
  const draft = g.draft.text !== null
    ? `<details class="explain draft"><summary>Request to delete it</summary>
      <textarea id="draft-${i}" readonly rows="18" aria-label="${esc(`Request to delete, for ${name}`)}">${esc(g.draft.text)}</textarea>
      <div class="row"><button type="button" class="primary" data-action="copy-draft" data-target="draft-${i}">Copy the request</button></div>
      <p class="hint">Shrugbit never sends this. Paste it into an email to ${esc(g.download ? 'the app you gave the file to' : name)} (its privacy contact), or into its privacy request form, and fill in your name and your account's email address.</p>
    </details>`
    : `<p class="bad">${esc(g.draft.withheld ?? '')}</p>`;
  return `<div class="card seen-app">
    <h3>${esc(name)} ${pill}</h3>
    <p class="hint">${g.deliveries.length} ${g.deliveries.length === 1 ? 'delivery' : 'deliveries'}, the latest ${when(g.deliveries[0].ts, false)}.</p>
    ${conns}
    <div class="table-wrap"><table><thead><tr><th>When</th><th>How</th><th>What it received</th></tr></thead><tbody>${rows}</tbody></table></div>
    ${more}
    ${draft}
  </div>`;
}

const NOTE_ONLY = (d: Delivery) => (d.tool === 'search' || d.tool === 'resources/list'
  ? 'the note\'s title; Shrugbit\'s record of this call does not say which line the title was'
  : 'the note; Shrugbit\'s record of this call says only that the note was read, not which lines (they may also have been edited since)');

/** The section on a note's page. `lineText` gives each line as the page shows it (a secret as a placeholder). */
export function seenSection(v: { apps: AppGroup[]; problems: LogProblem[] }, lineText: Map<string, string>): string {
  const what = (d: Delivery) => {
    if (d.precision === 'note') return esc(NOTE_ONLY(d));
    const lines = d.keys.map(k => lineText.get(k) ?? '(a line)');
    const quoted = lines.slice(0, 3).map(t => `&ldquo;${esc(t.length > 70 ? `${t.slice(0, 67)}...` : t)}&rdquo;`).join(', ');
    return `${lines.length} ${lines.length === 1 ? 'line' : 'lines'}: ${quoted}${lines.length > 3 ? `, and ${lines.length - 3} more` : ''}`;
  };
  const body = v.apps.length
    ? v.apps.map((g, i) => appCard(g, i, what)).join('')
    : '<p class="hint seen-none">No app has received anything from this note, according to Shrugbit\'s records.</p>';
  return `<h2 id="seen">Who has already read this</h2>
<p class="hint adv">From Shrugbit's own records of what left this computer: which app, when, how, and which lines where the record names them. Shrugbit cannot take anything back and sends nothing; for each app there is a request to delete what it received, which you copy and send yourself.</p>
${problemsHtml(v.problems)}
${body}`;
}

/** The copy button: the clipboard only, never the network. */
export const COPY_JS = `
handlers['copy-draft'] = async (el) => {
  const box = document.getElementById(el.dataset.target);
  if (!box) return;
  try {
    if (!navigator.clipboard || !navigator.clipboard.writeText) throw new Error('no clipboard');
    await navigator.clipboard.writeText(box.value);
    el.textContent = 'Copied';
    setTimeout(() => { el.textContent = 'Copy the request'; }, 2500);
    toast("Copied. Paste it into an email or the app's privacy form and send it yourself: Shrugbit sends nothing.");
  } catch (err) {
    box.focus();
    box.select();
    toast('This browser did not let Shrugbit copy. The request is selected: press Command+C (Ctrl+C on Windows) to copy it.', 'note');
  }
};`;

const REASON_WORDS: Record<RecallReason, string> = {
  chest: 'holds an Iron Chest item',
  secret: 'looks like a password, key or card number',
  held: 'you keep it private',
  locked: 'now in a locked area',
  private: 'the note is now private',
};

export interface RecallPage extends RecallView { refs: Map<string, string> }

export function renderRecall(v: RecallPage, nonce: string): string {
  const who = (d: Delivery) => `${esc(receiverName({ app: d.app, download: d.grantId === null }))}${d.lane ? `, ${esc(laneLabel(d.lane))} lane` : ''}${d.grantId === null ? '' : ` <span class="muted">(${statusWords({ status: d.status, at: d.statusAt })})</span>`}: ${esc(toolWords(d.tool))}, ${when(d.ts, false)}`;
  const notes = v.notes.map(n => {
    const lines = n.lines.map(l => {
      const reason = l.reason === 'locked' ? `now in ${l.silos.filter(s => SILO_INFO[s].posture === 'locked').map(s => SILO_INFO[s].label).join(' and ')}, a locked area` : REASON_WORDS[l.reason];
      return `<li><span class="v-body">&ldquo;${esc(l.text)}&rdquo;</span> <span class="pill pill-bad">${esc(reason)}</span>
        <ul class="hint" style="margin-left:1rem">${l.deliveries.map(d => `<li>${who(d)}</li>`).join('')}</ul></li>`;
    }).join('');
    const possible = n.possible.length ? `<p class="hint">Also read as a whole note, so it may have included these lines (Shrugbit's record of these calls does not say which lines):</p>
      <ul class="hint" style="margin-left:1rem">${n.possible.map(d => `<li>${who(d)}</li>`).join('')}</ul>` : '';
    // A note in the Trash has no page to link to, and its title is a placeholder (AUDF2-6).
    const ref = n.gone ? undefined : v.refs.get(n.noteId);
    return `<div class="card recall-note"><h3>${ref ? `<a href="/note/${esc(encodeURIComponent(ref))}#seen">${esc(n.title)}</a>` : esc(n.title)}</h3>
      ${lines ? `<ul style="margin-left:1rem;display:grid;gap:0.5rem">${lines}</ul>` : ''}${possible}</div>`;
  }).join('');
  // Which note, by the title the person's own pages show (a title holding a secret reads "Untitled note").
  const titles = new Map(v.notes.map(n => [n.noteId, n.title]));
  const of = (d: Delivery) => `&ldquo;${esc(titles.get(d.noteId) ?? 'a note')}&rdquo;`;
  const what = (d: Delivery) => (d.precision === 'note' ? `${of(d)}: ${esc(NOTE_ONLY(d))}` : `${d.keys.length} ${d.keys.length === 1 ? 'line' : 'lines'} of ${of(d)} that ${d.keys.length === 1 ? 'is' : 'are'} private now`);
  const apps = v.apps.map((g, i) => appCard(g, i, what)).join('');
  // Lines no note holds any more (AUDF2-6): how many, to whom and when; their words are gone from Shrugbit too.
  const removed = v.removed.length ? `<h2>No longer in your notes</h2>
<p class="hint">These apps received lines that no note holds now, the Trash included, in the words they left in: changed or edited out, or in a note whose file was emptied from the Trash in Finder (Shrugbit only moves notes to the Trash; only you empty it). Shrugbit no longer has the words, so it cannot say whether they were private; the app still has what it received.</p>
<ul style="margin-left:1rem;display:grid;gap:0.4rem">${v.removed.map(r => `<li class="recall-removed"><b>${esc(r.app)}</b> <span class="muted">(${statusWords(r.connections[0] ?? { status: 'unknown', at: null })})</span>: ${r.lines} ${r.lines === 1 ? 'line' : 'lines'} in ${r.deliveries} ${r.deliveries === 1 ? 'reply' : 'replies'}, ${r.deliveries === 1 ? when(r.last, false) : `from ${when(r.first, false)} to ${when(r.last, false)}`}.</li>`).join('')}</ul>` : '';
  const body = `
<p><a href="/ledger">&larr; Ledger</a></p>
<h1>Recall</h1>
<p class="lead basic">Private now, but these apps got it first.</p>
<p class="lead adv">Lines that are private now (locked, kept private by you, a password, or holding an Iron Chest item) which apps received before they were. Shrugbit cannot take them back, and it sends nothing: for each app there is a request to delete what it received, which you copy and send yourself.</p>
${problemsHtml(v.problems)}
${v.notes.length ? `<h2>What left before it was private</h2>${notes}<h2>Requests to delete, one per app</h2>${apps}` : v.removed.length ? '' : '<p class="hint recall-none">Nothing to recall: no app received a line before you made it private, according to Shrugbit\'s records.</p>'}${removed}`;
  return page({ title: 'Recall', tab: 'ledger', body, script: COPY_JS, nonce });
}
