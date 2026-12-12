import { createHash } from 'node:crypto';
import { SILOS, SILO_INFO, SUBS } from '../context/silo.js';
import { safeTitle, type FileAnalysis, type SpanView } from '../sentinel/analyze.js';
import { WITHHELD_LABEL, type GrantView } from '../sentinel/policy.js';
import { esc, page, levelClass, SHRUG_HTML } from './layout.js';
import { keptPrivateSince, type AppGroup, type LogProblem } from '../connect/recall.js';
import { COPY_JS, receiverName, seenSection, toolWords } from './recall.js';

/**
 * A mark of how a sentence is filed now: its bucket, its state and the person's own decision on it (with its time). The page
 * sends back the mark it showed; a change made in another tab that keeps the same bucket (a release, a confirmation) still changes the mark,
 * so a stale "Undo my choice" or filing is refused like any other stale change.
 */
export function filingMark(s: Pick<SpanView, 'bucket' | 'state' | 'user'>): string {
  return createHash('sha256').update(JSON.stringify([s.bucket, s.state, s.user ?? null])).digest('hex').slice(0, 16);
}

export interface NoteView {
  analysis: FileAnalysis;
  apps: Array<{ id: string; vendor: string; mode: string; view: GrantView }>;
  /** Who has received anything from this note, from Shrugbit's records (connect/recall.ts). */
  seen?: { apps: AppGroup[]; problems: LogProblem[] };
}

const posture = (s: SpanView) => SILO_INFO[s.silo].posture;
const STATE_LABEL: Record<string, string> = { shareable: 'shared with apps you allow', pending: 'waiting to be sorted', quarantined: 'blocked (an instruction to an AI)', dropped: 'left out (nothing lasting)', secret: 'secret' };

/** The area a sentence is in, as a person reads it: "Interests: topics", not "interests/topics". */
export const areaWords = (s: Pick<SpanView, 'silo' | 'bucket'>) => {
  const sub = s.bucket.includes('/') ? s.bucket.slice(s.bucket.indexOf('/') + 1) : '';
  return `${SILO_INFO[s.silo].label}${sub ? `: ${sub}` : ''}`;
};
/** Why a sentence sits where it is, without the model's internal name ("local AI (embed:embeddinggemma:300m-qat-q8_0)"). */
export const whyWords = (why: string) => why.replace(/\s*\((?:embed|llm|model|ollama)?:?[\w.-]+(?::[\w.-]+)+\)/g, '');
/** Why something was held back from an app, in the words of the pages (the policy's own labels say "silo" and "bucket"). */
const HELD_WORDS: Partial<Record<string, string>> = { silo: 'area of life not allowed for this app', bucket: 'topic not allowed for this app', section: 'kind of note not allowed for this app' };
export const heldWords = (reason: string) => HELD_WORDS[reason] ?? WITHHELD_LABEL[reason as keyof typeof WITHHELD_LABEL] ?? reason;
// A sentence that waits has one of three reasons, and they read differently (the demo said "Done" over a memo whose lines
// all read "waiting to be sorted" while the sorter had filed them and only waited for an OK).
export const waitLabel = (s: Pick<SpanView, 'state' | 'areaUnsure' | 'user'>) => (s.state !== 'pending' ? STATE_LABEL[s.state] : s.user?.hold ? 'kept private by you' : s.areaUnsure ? 'waiting for your OK' : 'waiting to be sorted');

function sentence(s: SpanView): string {
  const cls = `sen ${s.state === 'shareable' ? posture(s) : s.state}`;
  const title = `${areaWords(s)} · ${STATE_LABEL[s.state]} · ${whyWords(s.why)}`;
  const text = s.state === 'secret' ? '•'.repeat(Math.min(24, Math.max(6, s.text.length))) : s.text;
  return `<span class="${cls}" data-action="pick" data-key="${esc(s.key)}" title="${esc(title)}" tabindex="0" role="button" aria-label="${esc(`${text.slice(0, 80)}: ${title}`)}">${esc(text)}</span>`;
}

/** The note with every sentence in place, keeping the original line breaks between them. */
function body(a: FileAnalysis): string {
  let out = '';
  let prev = 0;
  for (const s of a.spans) {
    const gap = a.file.body.slice(prev, s.start);
    out += esc(gap);
    out += sentence(s);
    prev = s.end;
  }
  return out + esc(a.file.body.slice(prev));
}

export function renderNote(v: NoteView, nonce: string): string {
  const a = v.analysis;
  const f = a.file;
  // A sorted sentence in a private area reads "locked", as the Notes page counts it, not "shareable" (the chemo aside of the demo's
  // memo was counted as one of "2 shareable" while shown in red).
  const word = (s: SpanView) => (s.state === 'shareable' && posture(s) === 'locked' ? 'locked' : waitLabel(s));
  const counts = [STATE_LABEL.shareable, 'locked', 'waiting for your OK', 'kept private by you', 'waiting to be sorted', STATE_LABEL.quarantined, STATE_LABEL.dropped, 'secret'].map(l => [l, a.spans.filter(s => word(s) === l).length] as const).filter(([, n]) => n);
  const rows = a.spans.map((s, i) => `<tr data-key="${esc(s.key)}">
    <td>${i + 1}</td>
    <td class="v-body">${esc(s.state === 'secret' ? '(hidden: looks like a secret)' : s.text.length > 90 ? `${s.text.slice(0, 87)}...` : s.text)}</td>
    <td><span class="pill ${levelClass(posture(s))}">${esc(areaWords(s))}</span></td>
    <td>${esc(word(s))}</td>
    <td class="muted">${esc(whyWords(s.why))}</td>
  </tr>`).join('');
  // What each connected app would get if it asked now, in sentences (the note's own unit), not tokens.
  const sentences = (n: number) => `${n} ${n === 1 ? 'sentence' : 'sentences'}`;
  const apps = v.apps.length ? v.apps.map(x => {
    const got = x.view.delivered.length;
    const reasons = new Map<string, number>();
    for (const w of x.view.withheld) reasons.set(w.reason, (reasons.get(w.reason) ?? 0) + 1);
    const gets = !got ? `would get nothing from this note ${SHRUG_HTML}` : got >= a.spans.length && !x.view.withheld.length ? 'would get the whole note' : `would get ${got} of ${sentences(a.spans.length)}`;
    return `<div class="card could-read">
      <h3 style="margin-top:0">${esc(x.vendor)} <span class="muted" style="font-weight: 400;text-transform:none;letter-spacing:0">${gets}</span></h3>
      ${x.view.text ? `<pre class="box">${esc(x.view.text)}</pre>` : ''}
      ${reasons.size ? `<p class="hint">Held back: ${[...reasons.entries()].map(([r, n]) => `${sentences(n)} (${esc(heldWords(r))})`).join(', ')}</p>` : ''}
    </div>`;
  }).join('') : '<p class="hint">No app is connected yet.</p>';
  const opts = SILOS.map(k => `<optgroup label="${esc(SILO_INFO[k].label)}">${SUBS[k].map(sub => `<option value="${k}/${sub}">${esc(SILO_INFO[k].label)}: ${esc(sub)}</option>`).join('')}</optgroup>`).join('');
  const html = `
<p><a href="/me">&larr; Notes</a></p>
<h1>${esc(safeTitle(a))}</h1>
<p class="lead basic">Press a sentence to see where it is filed, or to move it.</p>
<p class="lead adv">Every sentence is judged on its own. Automation can only make a sentence stricter; only you can loosen it. Click a sentence to see why it is where it is, or to overrule it.</p>
<div class="legend" role="list" aria-label="What the colours mean">
  <span role="listitem" class="pill pill-ok">open</span> <span role="listitem" class="pill share-public">check before you allow</span> <span role="listitem" class="pill pill-bad">private</span>
  <span role="listitem" class="pill pill-plain" style="outline:1px dashed var(--fg3)">waiting for your OK, or to be sorted</span> <span role="listitem" class="pill" style="background:var(--warn-bg);color:var(--warn)">blocked: an instruction to an AI</span> <span role="listitem" class="pill pill-plain" style="opacity:.6">left out</span> <span role="listitem" class="pill" style="background:var(--fg);color:var(--bg)">secret</span>
</div>
<div class="card"><div class="note-text">${body(a)}</div>
  <p class="hint">${sentences(a.spans.length)}: ${counts.map(([l, n]) => `${n} ${esc(l)}`).join(', ')}.${v.seen ? ' <a href="#seen">Who has already read this</a>' : ''}</p></div>
<div class="card" id="panel" hidden>
  <h2>This sentence</h2>
  <div id="p-text" class="v-body"></div>
  <p id="p-why" class="hint"></p>
  ${v.seen ? '<p id="p-seen" class="hint"></p>' : ''}
  <div class="row">
    <select id="p-bucket" aria-label="Area of life">${opts}</select>
    <button data-action="set-bucket">Put it here</button>
    <button data-action="release" id="p-release" hidden>Release it</button>
    <button class="link" data-action="clear">Undo my choice</button>
  </div>
</div>
${v.seen ? seenSection(v.seen, new Map(a.spans.map(s => [s.key, s.state === 'secret' ? '(hidden: looks like a secret)' : s.text]))) : ''}
<h2 id="could">Who could read this now</h2>
<p class="hint adv">What each connected app would get from this note if it asked now. This is a preview by Shrugbit's rules, not a record: what apps already received is above.</p>
${apps}
<div class="adv">
<h2>Every sentence</h2>
<div class="table-wrap"><table><thead><tr><th>#</th><th>Text</th><th>Area</th><th>State</th><th>Why</th></tr></thead><tbody>${rows}</tbody></table></div>
</div>`;
  // Who received each line, for the panel: by line where the egress log names it, and the reads recorded only as a whole note.
  const bySpan: Record<string, Array<[string, string, string]>> = {};
  const noteOnly: Array<[string, string, string]> = [];
  for (const g of v.seen?.apps ?? []) for (const d of g.deliveries) {
    const row: [string, string, string] = [receiverName(g), toolWords(d.tool), d.ts];
    if (d.precision === 'note') noteOnly.push(row);
    else for (const k of d.keys) (bySpan[k] ??= []).push(row);
  }
  const spans = Object.fromEntries(a.spans.map(s => [s.key, { text: s.state === 'secret' ? '(hidden: looks like a secret)' : s.text, bucket: s.bucket, area: areaWords(s), state: STATE_LABEL[s.state] ?? s.state, why: whyWords(s.why), user: !!s.user, mark: filingMark(s), ...(keptPrivateSince(s) ? { heldSince: keptPrivateSince(s) } : {}) }]));
  const script = `
const FILE = ${JSON.stringify(f.id).replace(/</g, '\\u003c')};
const SPANS = ${JSON.stringify(spans).replace(/</g, '\\u003c')};
const SEEN = ${JSON.stringify(bySpan).replace(/</g, '\\u003c')};
const SEEN_NOTE = ${JSON.stringify(noteOnly).replace(/</g, '\\u003c')};
const seenLine = (key) => {
  const rows = SEEN[key] || [];
  // A whole-note read after you chose to keep this line private could not have carried it.
  const since = SPANS[key] && SPANS[key].heldSince;
  const whole = SEEN_NOTE.filter(r => !since || r[2] < since);
  const say = (r) => r[0] + ' (' + r[1] + ', ' + localTime(r[2], false) + ')';
  const parts = [];
  parts.push(rows.length ? 'Apps that received this line: ' + rows.slice(0, 5).map(say).join('; ') + (rows.length > 5 ? '; and ' + (rows.length - 5) + ' more' : '') + '.' : whole.length ? 'No record names this line as received.' : "No app has received this line, according to Shrugbit's records.");
  if (whole.length) parts.push('Read as a whole note, so it may have been included: ' + whole.slice(0, 3).map(say).join('; ') + (whole.length > 3 ? '; and ' + (whole.length - 3) + ' more' : '') + '.');
  return parts.join(' ');
};
let current = null;
handlers.pick = (el) => {
  document.querySelectorAll('.sen.sel').forEach(x => x.classList.remove('sel'));
  el.classList.add('sel');
  current = el.dataset.key;
  const s = SPANS[current];
  document.getElementById('panel').hidden = false;
  document.getElementById('p-text').textContent = s.text;
  document.getElementById('p-why').textContent = s.area + ' · ' + s.state + ' · ' + s.why;
  document.getElementById('p-bucket').value = s.bucket;
  document.getElementById('p-release').hidden = !(s.state === 'quarantined' || s.state === 'dropped');
  const seen = document.getElementById('p-seen');
  if (seen) seen.textContent = seenLine(current);
};
// "was" is the filing this page showed for the sentence: the server refuses the change when it is no longer that (another tab or window
// changed it). Undo my choice answers only that it was done, with no new filing to name (it read r.bucket and threw).
const send = async (body) => { const r = await api('/api/span/set', Object.assign({ fileId: FILE, key: current, was: SPANS[current] ? SPANS[current].bucket : undefined, mark: SPANS[current] ? SPANS[current].mark : undefined }, body));
  toast(r && r.bucket ? 'Now: ' + r.bucket.replace('/', ': ') + ', ' + (r.state === 'shareable' ? 'shared with apps you allow' : r.state) : 'Your choice is undone. Shrugbit files this sentence by its own rules again.');
  setTimeout(() => location.reload(), 600);
};
handlers['set-bucket'] = () => { const [silo, sub] = document.getElementById('p-bucket').value.split('/'); return send({ silo, sub }); };
handlers.release = () => { const [silo, sub] = document.getElementById('p-bucket').value.split('/'); return send({ release: true, silo, sub }); };
handlers.clear = () => send({ clear: true });${v.seen ? COPY_JS : ''}`;
  // A browser keeps page titles in its history: the note's own title appears only on the page.
  return page({ title: 'Note', tab: 'me', body: html, script, nonce });
}
