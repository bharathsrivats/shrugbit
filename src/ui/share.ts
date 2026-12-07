import { KINDS, KIND_LABEL } from '../context/doc.js';
import { here, onServer } from './where.js';
import { NOTICE_CHECKED, NOTICE_COMPANIES, noticeLetter } from '../connect/notice.js';
import { RECEIPT_CSS } from './receipt.js';
import { activeLeases } from '../connect/grants.js';
import { MAX_DAYS, reasonWarning, type AccessRequest } from '../connect/ask-door.js';
import type { Appetite } from '../connect/appetite.js';
import { grantActive, grantSilos, stoppedHere, type Grant } from '../connect/grants.js';
import { DEFAULT_SILOS, SILOS, SILO_INFO } from '../context/silo.js';
import type { Preset } from '../connect/presets.js';
import type { AccessEntry } from '../connect/ledger.js';
import { describeWatch, type AppWatch } from '../connect/watch.js';
import { POOLING, POOLING_LINE, isLaneId, laneChoices, laneLabel, lanePath, poolsMemory } from '../connect/lanes.js';
import { day, emptyState, esc, moreMenu, page, when } from './layout.js';
import { accessWords } from './access-words.js';

export interface ShareView {
  grants: Grant[];
  /** Areas the person closed for every app, by name. A box below cannot open them. */
  closed?: string[];
  access: AccessEntry[];
  /** Note id (its own, or the id an app was given) to the title /me shows for it; a secret title is already masked. Only ids in the newest log lines. */
  noteTitles?: Record<string, string>;
  /** Per connection: everyday areas it is not allowed, with exactly the lines adding one would let it read (server.ts areaOffers). */
  areaOffers?: Record<string, Array<{ silo: string; label: string; count: number; lines: Array<{ fileId: string; key: string; title: string; text: string }> }>>;
  mcpUrl: string;
  projectDir: string;
  home: string;
  counts: { shareable: number; privateCount: number; unreviewed: number };
  presets: Preset[];
  /** Latest state of each connection's slice, for the table. */
  slices: Record<string, { version: number; bytes: number; damaged?: true } | null>;
  /** The watch per connection: how its recent requests looked (watch.ts). */
  watch?: Record<string, AppWatch>;
  /** Connections whose hourly count file cannot be read: every call of theirs is refused. Owner's page only. */
  rateDamaged?: ReadonlySet<string>;
  /** What apps are asking the person for (ask-door.ts), and what each app wanted and got (appetite.ts). */
  asks?: AccessRequest[];
  appetite?: Appetite;
  /** Whether the vault is encrypted (then "Lock everything" also locks it). */
  encrypted?: boolean;
  /** On a rented server: the page with the address AI apps connect to is linked at the top. */
  hosted?: boolean;
  /**
   * Lanes (connect/lanes.ts): where a lane's address starts. `base`: where a key made on this page works (this Mac, or the
   * server). `online`: where an agent that signs in by itself connects (phone access, or the server), or null.
   */
  lanes?: { base: string; online: string | null };
}

/** Revoked on this computer, and the vault's own list does not say so yet. */
// A plain stamp, like paused and expired: the red ones are pinned (tests/stamp-glyphs.test.ts), and the note beside it says the rest.
const STOPPED_PILL = '<span class="pill pill-plain">stopped</span>';
const STOPPED_NOTE = '<div class="muted">Stopped on this computer: it can read nothing. The list of connections does not say so yet; press Revoke to finish.</div>';

/** Why an app that is let in is refused every time. */
const RATE_DAMAGED = '<div class="warn" style="font-size: var(--t-12);margin-top:0.2rem">The file that counts this app\'s calls each hour is damaged or cannot be read, so every call is refused and the app is told it reached its limit. Revoke it and connect the app again.</div>';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The one-click apps. Each opens its own setup instructions first (`kit`, an id from connect/kit.ts): "Claude"
 * is Claude Desktop and its extension, "Claude Code" the terminal command. A cloud app (`cloud`) connects from its maker's
 * servers, so it cannot reach Shrugbit on this computer: its chip explains that and links to the Phone page instead of filling
 * in a connection that could not work. Before, every preset showed the Claude Code command first and ChatGPT's limit sat at
 * the bottom of the last folded box, found by a study participant only after creating a useless connection.
 */
export const QUICK_APPS: ReadonlyArray<{ name: string; preset: string; kit: string; cloud?: { maker: string; phone: boolean } }> = [
  { name: 'Claude', preset: 'assistant', kit: 'claude-desktop' },
  { name: 'Claude Code', preset: 'coding', kit: 'claude-code' },
  { name: 'Cursor', preset: 'coding', kit: 'cursor' },
  { name: 'Copilot', preset: 'coding', kit: 'vscode' },
  { name: 'ChatGPT', preset: 'assistant', kit: 'other', cloud: { maker: 'OpenAI', phone: true } },
  { name: 'Gemini', preset: 'assistant', kit: 'other', cloud: { maker: 'Google', phone: false } },
];

/**
 * The page's own matching, as code the page runs and the tests run too: which instructions open first for an app name the
 * person typed, and whether that name is a cloud app.
 */
export const APP_MATCH_JS = String.raw`
function kitFor(vendor) {
  const v = String(vendor || '').toLowerCase();
  if (/claude\s*code/.test(v)) return 'claude-code';
  if (/claude/.test(v)) return 'claude-desktop';
  if (/cursor/.test(v)) return 'cursor';
  if (/copilot|vs\s*code|vscode/.test(v)) return 'vscode';
  return 'other';
}
function cloudApp(vendor) {
  const v = String(vendor || '').toLowerCase();
  if (/chat\s*gpt|openai/.test(v)) return 'ChatGPT';
  if (/gemini/.test(v)) return 'Gemini';
  return null;
}
// The chosen app's instructions first, then the rest (when nothing matches: the general instructions for any app).
function kitOrder(kit, first) {
  const list = kit || [];
  const lead = list.find(k => k.id === first) || list.find(k => k.id === 'other') || list[0] || null;
  return { lead, rest: list.filter(k => k !== lead) };
}`;

/**
 * The connect sheet's payload, as code the page runs and the tests run too: exactly one preset's settings, nothing added. The
 * same fields the full form sends when it has just been filled in by that preset, and the same create route takes them.
 */
export const SHEET_JS = String.raw`
function sheetPayload(p, vendor) {
  return {
    vendor: vendor, kinds: p.kinds.slice(), shares: p.shares.slice(), silos: p.silos.slice(), mode: p.mode, allowSlice: p.allowSlice, preset: p.id,
    days: p.days, allowProposals: p.allowProposals, allowAnswers: p.allowAnswers,
    terms: { noTraining: p.terms.noTraining, noResale: p.terms.noResale, retentionDays: p.terms.retentionDays },
  };
}`;

/**
 * Decision D-STEADY-HOLD: an app granted some everyday areas but not all reads a line whose area only the local
 * model chose only after the person reviews it. Said once, in one line, wherever a connection is narrowed that way: the full form when an everyday area is unticked, and the sheet when the chosen starting point leaves one out.
 */
export const HOLD_LINE = "Lines only your Mac's model sorted wait for your review before this app reads them.";

/** The presets the connect sheet offers, in its order, with one plain line each. The first is chosen. Their settings are the presets', untouched. */
export const SHEET_CARDS: ReadonlyArray<{ id: string; title: string; line: string; recommended?: true }> = [
  { id: 'assistant', title: 'Everyday notes, with search', line: '', recommended: true },
  { id: 'coding', title: 'Work and learning only', line: '' },
  { id: 'research', title: 'Answers only', line: 'A privacy mode: fewer answers, and it never gets your notes. Yes-or-no proofs; may ask to open more areas.' },
];

/** What the preset's connection may do besides read, in plain words (every one is also in the preset). */
export function sheetTerms(p: Pick<Preset, 'days' | 'allowSlice' | 'allowProposals' | 'allowAnswers'>): string {
  return `Lasts ${p.days} days.${p.allowSlice ? ' May keep a notebook you can read and undo.' : ''}${p.allowProposals ? ' May suggest memories; you approve each.' : ''}${p.allowAnswers ? ' May ask questions, answered on ' + here() + '.' : ''}`;
}

/** What a cloud chip says, next to the chips. */
export function cloudNote(name: string, cloud: { maker: string; phone: boolean }): string {
  return `${name} connects from ${cloud.maker}'s servers, so it cannot reach Shrugbit on this computer, and a connection made here would not work. `
    + (cloud.phone ? `To use Shrugbit with ${name}, turn on phone access: ${name} then connects through a page from your Shrugbit, where you choose what it may read.` : 'The Phone page explains which cloud apps can connect to Shrugbit, and how.');
}

/** What apps are asking for, only when one is. Its words are shown as its words, and nothing they say can change anything. */
function askCards(asks: AccessRequest[]): string {
  if (!asks.length) return '';
  const cards = asks.map(a => {
    const warn = reasonWarning(a.reason);
    const days = [7, 30, 90].filter(d => d <= MAX_DAYS);
    const chosen = days.includes(a.days) ? a.days : days.find(d => d >= a.days) ?? 30;
    return `<div class="ask-box" data-ask="${esc(a.grantId)}">
    <h3>${esc(a.vendor)} asks to read more</h3>
    <p class="hint">It says, in its own words:</p>
    <blockquote class="app-words">${esc(a.reason)}</blockquote>
    ${warn ? `<p class="pill pill-warn">${esc(warn)}</p>` : ''}
    <div>${a.areas.map(s => `<label class="check"><input type="checkbox" name="area" value="${esc(s)}" checked> ${esc(SILO_INFO[s].label)}</label>`).join('')}</div>
    <p class="hint">${esc(a.areas.map(s => SILO_INFO[s].blurb).join(' '))} It asked for ${a.days} ${a.days === 1 ? 'day' : 'days'}. It keeps whatever it reads in that time, even after the date.</p>
    <div class="row">
      <button type="button" class="primary" data-action="ask-answer" data-decision="yes">Say yes for</button>
      <select name="days" aria-label="For how many days">${days.map(d => `<option value="${d}"${d === chosen ? ' selected' : ''}>${d} days</option>`).join('')}</select>
      <span class="muted" data-ends-for="days"></span>
      <button type="button" data-action="ask-answer" data-decision="not-now">Not now</button>
      <button type="button" class="link" data-action="ask-answer" data-decision="never">Never ask again</button>
    </div>
  </div>`;
  }).join('');
  return `<section class="card" id="asks">
  <h2>Apps asking for more</h2>
  <p class="hint">An app can only ask. Nothing changes unless you say yes, and every yes has an end date. It is not told if you say no. Identity, health, money and beliefs cannot be asked for, so you are never pressed about them.</p>
  ${cards}
</section>`;
}

/** What companies already hold, and the letter to send them. Shrugbit sends nothing: the person copies it. */
function noticeCard(): string {
  const rows = NOTICE_COMPANIES.map(c => `<details class="explain"><summary>${esc(c.name)}</summary>
    <ul>${c.says.map(s => `<li>${esc(s)}</li>`).join('')}</ul>
    <p class="hint">From <a href="${esc(c.source)}" target="_blank" rel="noopener noreferrer">its own page</a>, read ${esc(NOTICE_CHECKED)}. These change: check it.</p>
    <p class="hint"><b>The setting:</b> ${esc(c.setting)}</p>
    <p class="hint"><b>Where to send a request:</b> <a href="${esc(c.requestAt)}" target="_blank" rel="noopener noreferrer">${esc(new URL(c.requestAt).hostname)}</a></p>
    <textarea readonly rows="8" class="w-full" aria-label="Letter to ${esc(c.name)}">${esc(noticeLetter(c))}</textarea>
    <div class="row"><button type="button" data-action="copy-kit" data-v="${esc(noticeLetter(c))}">Copy the letter</button></div>
  </details>`).join('');
  return `<section class="card" id="notice">
  <h2>What they already hold</h2>
  <p class="hint">Shrugbit decides what apps get from now on. It cannot reach what a company already has, and neither can it unteach a model. You can ask: the law in many places lets you request a copy and deletion. Shrugbit sends nothing; you copy the letter and send it yourself. It is a starting point, not legal advice, and the rights depend on where you live.</p>
  ${rows}
</section>`;
}

/** What each app wanted and what it got. */
function appetiteCard(a: Appetite | undefined): string {
  if (!a) return '';
  if (!a.apps.length) return `<section class="card" id="appetite"><h2>Who wanted what</h2><p class="hint">No connected app has asked for your notes in the last ${a.days} days.</p></section>`;
  const n = (x: number) => x.toLocaleString('en-US');
  const rows = a.apps.map(x => `<tr>
    <td><b>${esc(x.app)}</b></td><td>${n(x.asked)}</td><td>${n(x.got)}</td><td>${n(x.refused)}</td><td>${n(x.notes)}</td><td>${n(x.questions)}</td>
    <td>${[...x.wanted.map(s => esc(SILO_INFO[s].label)), ...x.lockedReach.map(s => `<span class="pill pill-bad" title="Cannot be asked for. Nothing was put to you.">${esc(SILO_INFO[s].label)}</span>`)].join(', ') || '<span class="muted">nothing more</span>'}</td>
  </tr>`).join('');
  return `<section class="card" id="appetite">
  <h2>Who wanted what</h2>
  <p class="hint">The last ${a.days} days, on this device, in counts. This shows what happened over each connection, not what an app's maker does with what it received.</p>
  <div class="table-wrap"><table><thead><tr><th>App</th><th>Asked for notes</th><th>Came back with anything</th><th>Refused</th><th>Notes seen</th><th>Yes-or-no questions</th><th>Wanted more of</th></tr></thead><tbody>${rows}</tbody></table></div>
  <a href="/appetite.svg" target="_blank" rel="noopener"><img class="receipt-img" src="/appetite.svg" alt="A card with these counts, without app names" width="1200" height="630" loading="lazy"></a>
  <p class="hint">The card above holds counts only, safe to share. <a href="/appetite.svg?names=1" target="_blank" rel="noopener">Open it with app names</a>, if you choose to say which apps you use.</p>
</section>`;
}

/** How the access log names where a read came from. */
const SURFACE_WORDS: Record<string, string> = { 'mcp-http': 'connected app', 'mcp-stdio': 'connected app', export: 'download or you', guard: 'Guard' };


/**
 * What each app cannot read yet, by area, with one tap to add an everyday area. The lines are
 * listed first, each with "Keep this line private", so the person sees exactly what the app would get before saying yes; the
 * areas the app reads already can be taken away again with one tap. Nothing here is shown to any app.
 */
function areaCard(v: ShareView): string {
  const live = v.grants.filter(g => grantActive(g) && !stoppedHere(g) && !g.scope.tags && !g.scope.buckets && !g.lane && !g.lanes?.length && (g.mode ?? 'read') === 'read');
  if (!live.length) return '';
  const blocks = live.map(g => {
    const offers = v.areaOffers?.[g.id] ?? [];
    const have = grantSilos(g).filter(s => SILO_INFO[s].posture !== 'locked');
    const reads = have.map(s => `${esc(SILO_INFO[s].label)} <button type="button" class="link" data-action="remove-area" data-id="${esc(g.id)}" data-silo="${esc(s)}" title="${esc(g.vendor)} stops reading ${esc(SILO_INFO[s].label)}">stop</button>`).join(', ');
    const offer = (o: (typeof offers)[number]) => `<div class="area-offer"><p><b>${esc(o.label)}: ${plural(o.count, 'line', 'lines')}</b> ${esc(g.vendor)} cannot read now.</p>
      <details><summary>Show the ${plural(o.count, 'line', 'lines')}</summary><ul class="area-lines">${o.lines.map(l => `<li><span>${esc(l.text)}</span>${l.title.trim() && !l.text.startsWith(l.title.replace(/\.\.\.$/, '').trim()) ? ` <span class="hint">(${esc(l.title)})</span>` : ''} <button type="button" class="link" data-action="area-keep" data-file="${esc(l.fileId)}" data-line="${esc(l.key)}">Keep this line private</button></li>`).join('')}</ul>${o.count > o.lines.length ? `<p class="hint">and ${o.count - o.lines.length} more.</p>` : ''}</details>
      <div class="row"><button type="button" data-action="add-area" data-id="${esc(g.id)}" data-silo="${esc(o.silo)}" data-label="${esc(o.label)}" data-vendor="${esc(g.vendor)}">Let ${esc(g.vendor)} read ${esc(o.label)}</button></div></div>`;
    return `<div class="area-app"><h3>${esc(g.vendor)}</h3><p class="hint">Reads now: ${reads || 'no everyday area'}.</p>${offers.length ? offers.map(offer).join('') : '<p class="hint">Every line it could read in your everyday areas, it reads already. Lines that wait for your OK are on the <a href="/tags">Tags page</a>.</p>'}</div>`;
  }).join('');
  return `<section class="card" id="area-card">
  <h2>What your apps cannot read yet</h2>
  <p class="hint">Each app reads only the areas of your life you allowed. Here is what each one cannot read now, by area. Read the lines first: keep any of them private with one tap, then let the app read the rest of that area. Private areas (identity, health, money, beliefs) are never offered here.</p>
  ${blocks}
</section>`;
}

const GLANCE_CAN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.6"/></svg>';
const GLANCE_CANNOT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/></svg>';

/** What one connection is not allowed, collapsed: the one source for the home tile and the app's row on the Apps page. */
function notAllowed(g: Grant, closed: string[]): string {
  const silos = grantSilos(g);
  const leased = new Set(activeLeases(g).map(l => l.silo));
  const notAreas = g.scope.tags ? [] : SILOS.filter(s => !silos.includes(s) && !leased.has(s)).map(s => SILO_INFO[s].label);
  const list = [(g.mode ?? 'read') === 'answers' ? 'Any of your notes' : 'Private notes', 'anything that looks like a password or key', ...(notAreas.length ? [`${notAreas.join(', ')}`] : []), ...(closed.length ? [`${closed.join(', ')} (closed for every app)`] : [])];
  return `<details class="glance-never"><summary>${GLANCE_CANNOT}<span>Not allowed</span></summary><div class="glance-row cannot"><span><span class="sr">Not allowed: </span>${esc(list.join('; '))}.</span></div></details>`;
}

/** The eleven areas as pips on an app's tile, a picture of the sentence above it: green, this app may read the area now (a grant
 * or a running lease, and not closed for every app); ink, a private or closed area it may not; pale, any other. Hidden from a screen reader. */
function areaPips(g: Grant, closed: string[]): string {
  const reads = new Set([...grantSilos(g), ...activeLeases(g).map(l => l.silo)]);
  return `<span class="areas" aria-hidden="true">${SILOS.map(s => { const shut = closed.includes(SILO_INFO[s].label); const cls = reads.has(s) && !shut ? 'on' : shut || SILO_INFO[s].posture === 'locked' ? 'lock' : ''; return `<i${cls ? ` class="${cls}"` : ''} title="${esc(SILO_INFO[s].label)}"></i>`; }).join('')}</span>`;
}

/** One line for the home page: lane connections get no tile, so they are counted here (revoked ones left out). */
export function lanesGlance(grants: Grant[]): string {
  const n = grants.filter(g => !g.revoked && (g.lane || g.lanes?.length)).length;
  if (!n) return '';
  return `<p class="hint glance-lanes">${n === 1 ? '1 connection that uses lanes is' : `${n} connections that use lanes are`} not shown as a tile here. <a href="/share#lanes-card">Apps</a> lists lanes when Advanced features are on.</p>`;
}

/**
 * Apps at a glance: one tile per connection that is not revoked and not an agent's lane, saying what it can
 * read now and what it is not allowed. Built only from the grants this page already lists below; no new data, no new route.
 */
export function appsGlance(grants: Grant[], closed: string[] = []): string {
  const shown = grants.filter(g => !g.revoked && !(g.lane || g.lanes?.length)).slice().reverse();
  if (!shown.length) return '';
  const tiles = shown.map(g => {
    const stopped = stoppedHere(g);
    const active = grantActive(g) && !stopped;
    const answers = (g.mode ?? 'read') === 'answers';
    const silos = grantSilos(g);
    const status = stopped ? STOPPED_PILL : g.paused ? '<span class="pill pill-plain">paused</span>' : active ? '<span class="pill pill-ok">active</span>' : '<span class="pill pill-plain">expired</span>';
    const can = !active ? `Nothing now: it is ${stopped ? 'stopped' : g.paused ? 'paused' : 'expired'}.`
      : answers ? '<b>Answers only</b>, never your notes.'
      : `<span class="glance-kinds">${g.scope.kinds.map(k => `<b>${esc(KIND_LABEL[k])}</b>`).join(', ')}</span> <span class="glance-scope">in notes marked ${esc(g.scope.shares.join(' or '))}, ${g.scope.tags ? `${g.scope.tags.length} of your tags` : `${silos.length} of ${SILOS.length} areas of your life`}.</span>`;
    return `<article class="glance-app">
  <div class="glance-top"><span class="glance-mark" aria-hidden="true">${esc((g.vendor.trim()[0] ?? '?').toUpperCase())}</span><span class="glance-name">${esc(g.vendor)}</span>${status}</div>
  <div class="glance-row can">${GLANCE_CAN}<span><span class="sr">Can see: </span>${can}</span></div>
  ${notAllowed(g, closed)}
  <div class="glance-foot">${g.expires ? `Until ${day(g.expires)}` : 'No end date'}${active && !answers && !g.scope.tags ? areaPips(g, closed) : ''}</div>
</article>`;
  }).join('');
  return `<section class="basic" aria-label="Your apps at a glance"><div class="glance">${tiles}</div></section>`;
}

export function renderShare(v: ShareView, nonce: string): string {
  const DATA_READS = /^(search|fetch|get_context|resources\/read|caretaker_list_unsorted)/;
  const uses = (g: Grant) => v.access.filter(a => a.grantId === g.id && a.outcome === 'ok' && DATA_READS.test(a.action)).length;
  // A lane belongs to an agent and is shown with that agent's other lanes (the Lanes card); the table keeps every other connection.
  const laned = (g: Grant) => !!(g.lane || g.lanes?.length);
  const leaseLine = (g: Grant) => activeLeases(g).map(l => `<div class="muted">${esc(SILO_INFO[l.silo].label)} because you said yes, until ${day(l.until)} <button class="link" data-action="lease-end" data-id="${esc(g.id)}" data-silo="${esc(l.silo)}">End now</button></div>`).join('');
  const rows = v.grants.filter(g => !laned(g)).slice().reverse().map(g => {
    const stopped = stoppedHere(g);
    const active = grantActive(g) && !stopped;
    const status = g.revoked ? '<span class="pill pill-bad">revoked</span>'
      : stopped ? `${STOPPED_PILL}${STOPPED_NOTE}`
      : g.paused ? '<span class="pill pill-plain">paused</span>'
      : active ? '<span class="pill pill-ok">active</span>' : '<span class="pill pill-plain">expired</span>';
    return `<tr>
      <td><b>${esc(g.vendor)}</b>${g.origin === 'market-bid' ? '<div class="muted">from Market</div>' : ''}</td>
      <td>${(g.mode ?? 'read') === 'answers' ? '<b>Answers only</b> <span class="muted">(never your notes)</span>' : g.scope.kinds.map(k => esc(KIND_LABEL[k])).join(', ')}
        <div class="muted">notes marked ${g.scope.shares.join(' or ')} · ${g.scope.tags ? `${g.scope.tags.length} of your tags` : `${grantSilos(g).length} of ${SILOS.length} areas of your life`}${g.allowProposals ? ' · may suggest' : ''}</div>
        ${g.allowSlice ? `<div class="muted">Keeps its own notebook about you${v.slices[g.id]?.damaged ? ' (damaged: nothing from it is shared; open it to remove it)' : v.slices[g.id] ? ` (version ${v.slices[g.id]!.version})` : ' (empty)'} · <a href="/slice/${esc(g.id)}">read it</a></div>` : ''}
        ${leaseLine(g)}
        ${g.revoked ? '' : notAllowed(g, v.closed ?? [])}
        <div class="muted adv">key ending ${esc(g.tokenHint)}</div></td>
      <td class="adv">${g.terms.noTraining ? 'no training' : 'training allowed'} · ${g.terms.noResale ? 'no resale' : 'resale allowed'} · keep ${g.terms.retentionDays}d</td>
      <td>${uses(g)}</td>
      <td>${status}${v.watch?.[g.id]?.alarm ? `<div class="pill pill-warn" title="${esc(describeWatch(v.watch[g.id]))}">unusual requests</div>` : ''}<div class="muted">${g.expires ? `until ${day(g.expires)}` : 'no end date'}</div>${v.watch?.[g.id]?.alarm ? `<div class="warn" style="font-size: var(--t-12);margin-top:0.2rem">${esc(describeWatch(v.watch[g.id]))}</div>` : ''}${active && v.rateDamaged?.has(g.id) ? RATE_DAMAGED : ''}</td>
      <td>${active || stopped ? `<button class="link" data-action="revoke" data-id="${esc(g.id)}" data-name="${esc(g.vendor)}" aria-label="Revoke ${esc(g.vendor)}">Revoke</button>` : g.paused && !g.revoked ? `<button class="link" data-action="resume" data-id="${esc(g.id)}" data-name="${esc(g.vendor)}" aria-label="Resume ${esc(g.vendor)}">Resume</button> <button class="link" data-action="revoke" data-id="${esc(g.id)}" data-name="${esc(g.vendor)}" aria-label="Revoke ${esc(g.vendor)}">Revoke</button>` : ''}</td>
    </tr>`;
  }).join('');

  // An app that reached for a private area and was refused is a refusal the person should see: then "Who wanted what" is on the
  // page in the simple view too, in full. Otherwise it is one of the parts "More" opens.
  const refusedReach = !!v.appetite?.apps.some(x => x.lockedReach.length);
  const areas = areaCard(v);
  const titleOf = (id: string) => (v.noteTitles && Object.prototype.hasOwnProperty.call(v.noteTitles, id) ? v.noteTitles[id]! : null);
  // The simple view draws a run of the same line once, newest first, with how many times it happened ("Planner searched your notes and found nothing." five times in a row). Advanced draws every row, as before.
  const shownRows = v.access.slice(0, 30).map(a => {
    const w = accessWords(a, titleOf);
    const who = a.surface === 'export' && a.grantId === null ? 'You' : a.vendor;
    return { a, w, who, key: `${who}\u0000${w.sentence}\u0000${w.result}\u0000${a.outcome}\u0000${w.waiting ? 1 : 0}` };
  });
  const runLength = (i: number): number => { let n = 1; while (i + n < shownRows.length && shownRows[i + n].key === shownRows[i].key) n++; return n; };
  const log = shownRows.map(({ a, w, who, key }, i) => {
    const repeat = i > 0 && shownRows[i - 1].key === key;
    const times = repeat ? 1 : runLength(i);
    const cls = [a.outcome === 'ok' ? '' : 'refused', repeat ? 'adv' : ''].filter(Boolean).join(' ');
    return `<tr${cls ? ` class="${cls}"` : ''}>
    <td class="muted">${when(a.ts)}</td>
    <td>${esc(who)}</td>
    <td>${esc(w.sentence)}${times > 1 ? ` <span class="basic muted">(${times} in a row)</span>` : ''}<div class="adv"><details class="explain"><summary>Technical details</summary><div class="muted">${esc(a.action)} &middot; ${esc(SURFACE_WORDS[a.surface] ?? a.surface)} &middot; ${esc(a.outcome)}${a.ids.length ? ` &middot; ${esc(a.ids.slice(0, 3).join(', '))}${a.ids.length > 3 ? ` +${a.ids.length - 3}` : ''}` : ''}</div></details></div></td>
    <td>${w.waiting ? `<span class="pill pill-warn">${esc(w.result)}</span>` : a.outcome === 'ok' ? `<span class="ok">${esc(w.result)}</span>` : `<span class="bad">${esc(w.result)}</span>`}</td>
  </tr>`;
  }).join('');

  const siloChecks = SILOS.map(k => {
    const info = SILO_INFO[k];
    const locked = info.posture === 'locked';
    return `<label class="check silo-check${locked ? ' locked' : ''}" title="${esc(info.blurb)}"><input type="checkbox" name="silos" value="${k}"${locked ? '' : ' checked'}> ${esc(info.label)}${locked ? ' <span class="pill pill-warn">off unless you turn it on</span>' : info.posture === 'careful' ? ' <span class="pill pill-plain">check before you allow</span>' : ''}</label>`;
  }).join('');
  const presetOptions = v.presets.map(p => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join('');
  const kindChecks = KINDS.map(k => `<label class="check"><input type="checkbox" name="kinds" value="${k}"${k === 'about' || k === 'preference' || k === 'value' ? ' checked' : ''}> ${esc(KIND_LABEL[k])}</label>`).join('');

  const sheetCards = SHEET_CARDS.map(c => ({ c, p: v.presets.find(x => x.id === c.id) })).filter((x): x is { c: (typeof SHEET_CARDS)[number]; p: Preset } => !!x.p);
  const sheetHtml = sheetCards.length ? `<dialog class="sheet basic" id="connect-sheet" aria-labelledby="sheet-h">
  <div id="sheet-steps">
    <h2 id="sheet-h">Connect an AI app</h2>
    <label class="check">App name <input type="text" id="sheet-vendor" maxlength="60" value="My AI app" aria-label="App name"></label>
    <div class="pcards" role="radiogroup" aria-label="What it may read">${sheetCards.map((x, i) => `<label class="pcard"><input type="radio" name="sheet-preset" value="${esc(x.c.id)}"${i === 0 ? ' checked' : ''}><span><b>${esc(x.c.title)}</b>${x.c.recommended ? ' <span class="pill pill-ok">Recommended</span>' : ''}${x.c.line ? `<br><span class="muted">${esc(x.c.line)}</span>` : ''}</span></label>`).join('')}</div>
    ${sheetCards.map((x, i) => `<p class="hint" data-terms-for="${esc(x.c.id)}"${i === 0 ? '' : ' hidden'}>${esc(sheetTerms(x.p))}</p>`).join('')}
    <p class="hint" id="sheet-hold-note" hidden>${esc(HOLD_LINE)}</p>
    <div class="sheet-cols">
      <div><h3>This app will see</h3><ul id="sheet-sees" aria-live="polite"></ul></div>
      <div><h3>This app will never see</h3><ul id="sheet-never"></ul></div>
    </div>
    <div class="row"><button type="button" class="primary" id="sheet-go" data-action="sheet-go" disabled>Connect</button><button type="button" data-action="sheet-close">Cancel</button></div>
  </div>
  <div id="sheet-result" hidden></div>
  <div id="sheet-rehearse" class="rehearse" hidden>
    <button type="button" class="primary" data-action="rehearse">See what it can't get</button>
    <ul id="rehearse-rows" aria-live="polite"></ul>
  </div>
</dialog>` : '';
  const body = `
<style>${RECEIPT_CSS}
.sheet { margin: auto; inset: 0; width: min(720px, calc(100vw - 2rem)); max-height: calc(100vh - 2rem); overflow: auto; padding: var(--s-5); border: 1px solid var(--border); border-radius: var(--radius); background: var(--card); color: var(--fg); box-shadow: var(--shadow); }
.sheet::backdrop { background: rgba(0, 0, 0, 0.45); }
.sheet h2 { margin-top: 0; }
.pcards { display: grid; gap: var(--s-2); margin: var(--s-3) 0; }
.pcard { display: flex; gap: var(--s-3); align-items: flex-start; padding: var(--s-3); border: 1px solid var(--border); border-radius: var(--radius-sm); cursor: pointer; min-height: 44px; }
.pcard:has(input:checked) { border-color: var(--accent); background: var(--accent-soft); }
.pcard input { margin-top: 0.3rem; }
.sheet-cols { display: grid; grid-template-columns: 1fr 1fr; gap: var(--s-4); margin: var(--s-3) 0; }
.sheet-cols h3 { margin: 0 0 var(--s-1); }
.sheet-cols ul { padding-left: 1.1rem; margin: var(--s-1) 0; overflow-wrap: anywhere; }
.sheet-cols li { margin: 0.3rem 0; }
@media (max-width: 600px) { .sheet-cols { grid-template-columns: 1fr; } .sheet { padding: var(--s-4); } }
.rehearse { margin-top: var(--s-4); }
.rehearse ul { list-style: none; padding: 0; margin: var(--s-3) 0 0; overflow-wrap: anywhere; }
.rehearse li { margin: 0.4rem 0; }
.ask-box { border: 1px solid var(--border); border-radius: var(--radius); padding: 0.8rem 1rem; margin-top: 0.7rem; }
.ask-box h3 { margin-top: 0; }
.area-app { border-top: 1px solid var(--border); padding-top: 0.5rem; margin-top: 0.5rem; }
.area-offer { margin: 0.4rem 0 0.8rem; }
.area-lines { padding-left: 1.1rem; overflow-wrap: anywhere; }
.area-lines li { margin: 0.25rem 0; }
.app-words { margin: 0.3rem 0 0.6rem; padding: 0.4rem 0.8rem; border-left: 3px solid var(--border); font-style: italic; overflow-wrap: anywhere; }
/* The simple view: each connected app is a few lines, not a table row; the log shows its newest five lines. */
html:not(.adv) .apps-table thead, html:not(.adv) #log-table thead, html:not(.adv) #lanes-card thead { display: none; }
/* Explanations inside the cards that stay (the lanes, who wanted what): written for the advanced view. */
html:not(.adv) #lanes-card .hint, html:not(.adv) #lanes-card td .muted, html:not(.adv) #appetite > .hint, html:not(.adv) #appetite > a { display: none; }
/* An app asking to read more is the one decision on this page: it comes first in the simple view. */
html:not(.adv) .apps-flow { display: flex; flex-direction: column; }
html:not(.adv) .apps-flow > #asks { order: -1; }
html:not(.adv) .apps-flow > h1 { order: -3; }
html:not(.adv) .apps-flow > .lead { order: -2; }
html:not(.adv) .apps-table table, html:not(.adv) .apps-table tbody { display: block; }
html:not(.adv) .apps-table tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: var(--s-3); row-gap: var(--s-1); padding: var(--s-3) 0; border-top: 1px solid var(--border); }
html:not(.adv) .apps-table td { display: block; border: none; padding: 0; }
html:not(.adv) .apps-table td:nth-child(1) { grid-column: 1; grid-row: 1; font-size: var(--t-16); line-height: var(--lh-16); }
html:not(.adv) .apps-table td:nth-child(5) { grid-column: 2; grid-row: 1; text-align: right; }
html:not(.adv) .apps-table td:nth-child(2) { grid-column: 1 / -1; grid-row: 2; color: var(--fg2); }
html:not(.adv) .apps-table td:nth-child(4) { grid-column: 1; grid-row: 3; align-self: center; color: var(--fg2); }
html:not(.adv) .apps-table td:nth-child(4)::after { content: ' reads so far'; }
html:not(.adv) .apps-table td:nth-child(6) { grid-column: 2; grid-row: 3; align-self: center; text-align: right; }
@media (min-width: 700px) { #log-table td:first-child { white-space: nowrap; } }
html:not(.adv) #log-table:not(.show) tbody tr:nth-child(n+6):not(.refused) { display: none; }
html:not(.adv) #connect-card .quick-apps .chip-btn { min-height: 44px; padding: 0.5rem 0.95rem; font-size: var(--t-14); line-height: var(--lh-14); }
.w-full { width: 100%; }
</style>
<div class="apps-flow">
<div class="page-head"><div>
<h1><span class="adv">Share</span><span class="basic">Apps</span></h1>
<p class="lead basic">Each app reads only what you allow, until the day you set.</p>
<p class="lead adv">Nothing leaves this device until you create a file or a connection. ${plural(v.counts.shareable, 'note is', 'notes are')} marked shareable, ${plural(v.counts.privateCount, 'is', 'are')} private${v.counts.unreviewed ? `, and ${plural(v.counts.unreviewed, 'upload is', 'uploads are')} unreviewed (treated as private)` : ''}.</p>
</div><div class="actions basic"><button type="button" class="primary" id="open-sheet" data-action="open-sheet">Connect an AI app</button> ${moreMenu([
    ...(areas ? [{ label: 'Let an app read more, or less', reveal: '#area-card' }] : []),
    { label: 'Connect another kind of app', reveal: '#grant-part' },
    { label: 'Make one file for any AI', reveal: '#export-card' },
    ...(v.grants.some(laned) ? [] : [{ label: 'Lanes for an agent', reveal: '#lanes-card' }]),
    ...(v.appetite && !refusedReach ? [{ label: 'What each app asked for', reveal: '#appetite' }] : []),
    { label: 'Ask a company what it holds', reveal: '#notice' },
    { label: 'Back up the vault', reveal: '#backup-card' },
    { label: 'Phone and cloud apps', href: '/phone' },
    { label: 'The full log', href: '/ledger' },
  ])}</div></div>
${v.closed?.length ? `<p class="notice">Closed for every app, whatever is ticked below: ${esc(v.closed.join(', '))}. <a href="/profile#close-card">Change this</a>.</p>` : ''}
${v.hosted ? '<p><a class="btn btn-primary" href="/connect">Connect Claude, ChatGPT or Cursor</a> <span class="hint adv">the address to paste, with a copy button</span></p>' : ''}
${/* One listing on this page (the list below, which carries Revoke). The at-a-glance tiles are kept in the page, undrawn, for the home page to show (welcome.ts reads them from here: the same owner-only page, no new route and no new data). */''}<template id="apps-glance">${appsGlance(v.grants, v.closed ?? [])}${lanesGlance(v.grants)}</template>


<div class="adv">${areas}</div>
${(() => {
    const live = v.grants.filter(g => grantActive(g) && !stoppedHere(g)).length;
    const paused = v.grants.filter(g => g.paused && !g.revoked).length;
    const pausedLanes = v.grants.filter(g => g.paused && !g.revoked && laned(g)).length;
    return `<section class="card${paused ? '' : ' adv'}" id="panic-card">
  <h2>Lock everything</h2>
  <p class="hint">One click stops every connected app at once and locks the vault${v.encrypted ? '' : ' (once encryption is on, on the Vault page)'}. Nothing is deleted: resume the apps you trust when you are ready.</p>
  <div class="row"><button type="button" data-action="panic"${live ? '' : ' disabled'}>Pause all apps and lock</button>
  ${paused ? `<button type="button" data-action="resume-all">Resume ${plural(paused, 'paused app', 'paused apps')}</button>` : ''}
  <span class="hint m-0">${plural(live, 'app is', 'apps are')} connected${paused ? `, ${paused} paused` : ''}.${pausedLanes ? `<span class="basic"> ${pausedLanes === paused ? 'All of the paused ones are' : `${pausedLanes} of the paused ones ${pausedLanes === 1 ? 'is' : 'are'}`} an agent's lanes, shown only with Advanced features on.</span>` : ''}</span></div>
</section>`;
  })()}

<section class="card adv" id="export-card">
  <h2>One file for any AI</h2>
  <p class="hint">Combines your vault into one organized markdown file. Same vault in, same file out, every time.</p>
  <form id="export" class="row">
    <input class="grow" type="text" name="audience" value="this assistant" aria-label="Who the file is for">
    <select name="preset" aria-label="What to include">
      <option value="shareable" selected>Personal + public</option>
      <option value="public">Public only</option>
      <option value="device">Everything, including private (keep on this device)</option>
    </select>
    <select name="budget" aria-label="Size">
      <option value="1000">Very short (about 750 words)</option>
      <option value="2000">Short, for a small local model (about 1,500 words)</option>
      <option value="4000" selected>Medium (about 3,000 words)</option>
      <option value="8000">Long (about 6,000 words)</option>
    </select>
    <button type="submit">Preview</button>
  </form>
  <div id="receipt" class="hint"></div>
  <pre id="preview" class="box" hidden></pre>
  <div class="row" id="export-actions" hidden><a id="download" class="btn btn-primary" href="#">Download context.md</a><button type="button" data-action="copy-md">Copy</button></div>
</section>

${v.grants.some(laned) ? lanesCard(v, uses) : `<div class="adv">${lanesCard(v, uses)}</div>`}

<section class="card" id="connect-card">
  <h2><span class="adv">Connect an AI app</span><span class="basic">Your AI apps</span></h2>
  ${sheetHtml}
  <p class="hint adv">Each app gets its own key, its own list of what it may read, and an end date. Notes you keep private are never included.</p>
  <p class="hint adv">Choose your app: Shrugbit fills everything in and opens that app's own setup steps. You still see what it would get before anything is created.</p>
  <div class="chips quick-apps" role="group" aria-label="Well-known apps">${QUICK_APPS.map(a => {
    const cloud = a.cloud && !v.hosted;
    return `<button type="button" class="chip chip-btn${cloud ? ' chip-cloud' : ''}" data-quick-app="${esc(a.name)}" data-quick-preset="${esc(a.preset)}" data-kit="${esc(a.kit)}"${cloud ? ` data-cloud="${esc(cloudNote(a.name, a.cloud!))}" aria-describedby="cloud-line"` : ''}>${esc(a.name)}${cloud ? ` <span class="muted">(${a.cloud!.phone ? 'needs phone access' : 'cloud app'})</span>` : ''}</button>`;
  }).join('')}</div>
  ${v.hosted ? '' : `<div class="adv"><p class="hint" id="cloud-line">ChatGPT, Gemini and other cloud apps connect from their own servers, so they cannot reach Shrugbit on this computer. <a href="/phone">How to use Shrugbit from your phone and cloud apps</a></p></div>
  <div class="notice" id="cloud-note" role="status" hidden></div>`}
  <details class="explain adv"><summary>For developers: the address on this computer</summary><p class="hint">MCP endpoint: <code>${esc(v.mcpUrl)}</code>. Each app sends its own token in the Authorization header.</p></details>
  <div class="adv" id="grant-part">
  <form id="grant">
    <div class="row">
      <select name="preset" aria-label="Kind of app"><option value="">Custom</option>${presetOptions}</select>
      <input class="grow" type="text" name="vendor" maxlength="60" placeholder="App name, e.g. Claude" aria-label="App name" required>
    </div>
    <p id="preset-why" class="hint">Pick the kind of app and Shrugbit fills in a starting point. Everything can be changed, and you see exactly what it would get before you create anything.</p>

    <h3>What it can read</h3>
    <p class="hint">Areas of your life. The private ones (identity, health, money, beliefs) are off unless you turn them on.</p>
    <div>${siloChecks}</div>
    <p class="hint" id="hold-note" hidden>${esc(HOLD_LINE)}</p>
    <p class="hint mt-2">Kinds of note</p>
    <div>${kindChecks}</div>
    <p class="hint mt-2">Notes you marked</p>
    <div><label class="check"><input type="checkbox" name="shares" value="personal" checked> Personal</label><label class="check"><input type="checkbox" name="shares" value="public" checked> Public</label><span class="muted">Private: never. Anything that looks like a password or key: never.</span></div>

    <h3>How it gets information</h3>
    <div><label class="check"><input type="radio" name="mode" value="read" checked> It can read the notes above</label></div>
    <div><label class="check"><input type="radio" name="mode" value="answers"> It only gets short answers to its questions, never my notes<span>. This is a privacy mode: a small model on ${here()} writes the answers and often says it does not know. Reading with search is more accurate.</span> <span class="hint">An answer is written only if the box below is ticked and On-device answers (experimental) is turned on, in the Advanced settings of the Ask page. Both are off unless you turn them on, so until then no answer is written for the app.</span></label></div>
    <div class="mt-2"><label class="check"><input type="checkbox" name="answers"> It may ask questions, answered on ${here()} (off unless you turn it on: an app that reads your notes answers better itself)</label></div>
    <p class="hint m-0">The ask tool is offered only while On-device answers (experimental) is on, in the Advanced settings of the Ask page.</p>
    <div><label class="check"><input type="checkbox" name="slice"> It may keep its own notebook about me, which I can read and undo</label></div>
    <div><label class="check"><input type="checkbox" name="proposals"> It may suggest memories (I approve each)</label></div>

    <h3>For how long</h3>
    <div class="row">Ends after <input type="number" name="days" min="1" max="366" value="30" aria-label="Days until the connection ends"> days</div>
    <p class="hint" id="ends-at" aria-live="polite"></p>
    <details class="explain mt-3"><summary>Terms (optional)</summary>
    <p class="hint">What the app agrees to. Recorded with the connection and shown to the app; they bind it by agreement only.</p>
    <div><label class="check"><input type="checkbox" name="noTraining" checked> No training on my data</label>
      <label class="check"><input type="checkbox" name="noResale" checked> No resale</label>
      <label class="check">Keep at most <input type="number" name="retention" min="0" max="3650" value="30" aria-label="Retention days"> days</label></div>
    </details>

    <div class="row mt-3"><button type="button" data-action="preview-scope">Preview what it would get</button><button class="primary" type="submit">Create connection</button></div>
  </form>
  </div>
  <div id="scope-preview" hidden></div>
  <div id="token-box" hidden></div>
  ${rows ? `<div class="table-wrap apps-table" data-own><table><thead><tr><th>App</th><th>Gets</th><th>Terms</th><th>Reads</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : emptyState('No connections yet.', 'Pick your app above. You see what it would get before anything is created.')}
</section>

${askCards(v.asks ?? [])}
${refusedReach ? appetiteCard(v.appetite) : `<div class="adv">${appetiteCard(v.appetite)}</div>`}
<div class="adv">${noticeCard()}</div>

<section class="card">
  <h2>Access log</h2>
  <p class="hint adv">Every read, download and refused attempt, newest first, with each note named by the title your Me page shows. Some refused requests write no line. Connection keys are never written here. Open Technical details on a line for the exact record.</p>
  ${log ? `<div class="table-wrap" id="log-table" data-own><table><thead><tr><th>When</th><th>Who</th><th>What happened</th><th>Result</th></tr></thead><tbody>${log}</tbody></table></div>${v.access.length > 5 ? `<p class="hint basic">The newest five, and anything refused. <button type="button" class="link" data-reveal="#log-table">Show the newest ${Math.min(30, v.access.length)}</button></p>` : ''}` : emptyState('Nothing has been read yet.')}
</section>

<section class="card adv" id="backup-card">
  <h2>Encrypted backup</h2>
  <p class="hint">Seal the whole vault with a passphrase: notes, Trash, Iron Chest, profile, tags, settings and logs. A server, VPS or cloud drive would hold only this ciphertext; Shrugbit never sees the passphrase, so nobody can read it without you. To restore on a new computer: <code>shrugbit restore shrugbit-vault.sbv --to a-new-folder</code>.</p>
  <form id="backup" class="row" method="post">
    <input class="grow" type="password" name="pass" minlength="12" placeholder="Passphrase, 12+ characters" aria-label="Backup passphrase" autocomplete="new-password">
    <label class="hint m-0"><input type="checkbox" name="conn"> include app connections</label>
    <button type="submit">Create encrypted backup</button>
  </form>
  <div id="backup-result" class="hint"></div>
  <h3>Check a backup</h3>
  <p class="hint">Opens a backup here and checks every file against its checksum. Nothing is saved or changed.</p>
  <form id="backup-check" class="row" method="post">
    <input type="file" name="file" accept=".sbv" aria-label="Backup file">
    <input class="grow" type="password" name="pass" minlength="8" placeholder="Its passphrase" aria-label="Passphrase of the backup" autocomplete="off">
    <button type="submit">Check it</button>
  </form>
  <div id="backup-check-result" class="hint"></div>
</section>
</div>`;

  const script = `
let lastMd = '';
const PRESETS = ${JSON.stringify(v.presets.map(p => ({ id: p.id, why: p.why, blurb: p.blurb, example: p.example, kinds: p.kinds, shares: p.shares, silos: p.silos, mode: p.mode, allowSlice: p.allowSlice, allowAnswers: p.allowAnswers, allowProposals: p.allowProposals, days: p.days, terms: p.terms })))};
const SILO_LABEL = ${JSON.stringify(Object.fromEntries(SILOS.map(k => [k, SILO_INFO[k].label])))};
const HOSTED = ${v.hosted ? 'true' : 'false'};
${APP_MATCH_JS}
${SHEET_JS}
const gform = document.getElementById('grant');
const checked = (name) => [...gform.querySelectorAll('input[name=' + name + ']:checked')].map(x => x.value);
function setChecks(name, values) { gform.querySelectorAll('input[name=' + name + ']').forEach(x => { x.checked = values.includes(x.value); }); }
// D-STEADY-HOLD: an app without every everyday area waits for the person's review of lines only the model sorted. Said in one line.
const EVERYDAY = ${JSON.stringify(DEFAULT_SILOS)};
const narrowsEveryday = (silos) => EVERYDAY.some(s => !(silos || []).includes(s));
function holdNote() { const el = document.getElementById('hold-note'); if (el) el.hidden = !narrowsEveryday(checked('silos')); }
gform.addEventListener('change', (e) => { if (e && e.target && e.target.name === 'silos') holdNote(); });
holdNote();
// The app chosen with a chip: its setup steps open first once the connection is made.
let chosenKit = null;
const advView = () => { try { return document.documentElement.classList.contains('adv') === true; } catch (e) { return false; } };
// The sheet is for the simple view in a browser that can open a dialog; anywhere else the full form is the way.
const canSheet = () => !advView() && !!sheet && typeof sheet.showModal === 'function';
const cloudNoteEl = document.getElementById('cloud-note');
function showCloud(text) {
  if (!cloudNoteEl) return;
  cloudNoteEl.hidden = false;
  cloudNoteEl.innerHTML = esc(text) + ' <a href="/phone" id="cloud-link">How to use Shrugbit from your phone and cloud apps</a>';
  document.getElementById('cloud-link').focus({ preventScroll: true });
}
// The well-known apps: pick the preset, name the app, and bring the preview button into view. A cloud app explains itself instead.
document.querySelectorAll('[data-quick-app]').forEach(b => b.addEventListener('click', () => {
  document.querySelectorAll('[data-quick-app]').forEach(x => x.setAttribute('aria-pressed', x === b ? 'true' : 'false'));
  if (b.dataset.cloud) { chosenKit = null; showCloud(b.dataset.cloud); return; }
  if (cloudNoteEl) cloudNoteEl.hidden = true;
  chosenKit = b.dataset.kit || null;
  // The simple view: the sheet opens with this app's name and starting point, so everything it would get is in front of the person.
  if (canSheet()) { openSheet(b.getAttribute('data-quick-preset'), b.getAttribute('data-quick-app')); return; }
  gform.preset.value = b.getAttribute('data-quick-preset');
  gform.preset.dispatchEvent(new Event('change'));
  gform.vendor.value = b.getAttribute('data-quick-app');
  // In the simple view the form is folded until an app is chosen: then all of it opens at once, so everything the app would get is on the page before anything is made.
  showPart(document.getElementById('grant-part'));
  gform.querySelector('[data-action=preview-scope]').scrollIntoView({ block: 'center', behavior: 'smooth' });
}));
gform.vendor.addEventListener('input', () => { chosenKit = null; });
// "N days" is N times 24 hours from now; the exact end is shown, in this computer's own time zone, so what is shown is what happens.
function endsText(n) {
  if (!(n >= 1)) return '';
  const d = new Date(Date.now() + n * 86400000);
  return 'Ends on ' + d.toLocaleString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }) + ' (' + n + ' x 24 hours from now).';
}
function showEnds() { const el = document.getElementById('ends-at'); if (el) el.textContent = endsText(Number(gform.days.value)); }
gform.days.addEventListener('input', showEnds);
gform.preset.addEventListener('change', () => setTimeout(showEnds, 0));
showEnds();
document.querySelectorAll('select[name=days]').forEach(sel => {
  const span = sel.parentElement && sel.parentElement.querySelector('[data-ends-for=days]');
  if (!span) return;
  const upd = () => { span.textContent = endsText(Number(sel.value)); };
  sel.addEventListener('change', upd); upd();
});
gform.preset.addEventListener('change', () => {
  const p = PRESETS.find(x => x.id === gform.preset.value);
  const why = document.getElementById('preset-why');
  if (!p) { why.textContent = 'Custom: choose everything yourself.'; return; }
  setChecks('silos', p.silos); setChecks('kinds', p.kinds); setChecks('shares', p.shares); holdNote();
  gform.querySelector('input[name=mode][value=' + p.mode + ']').checked = true;
  gform.slice.checked = p.allowSlice; gform.answers.checked = p.allowAnswers; gform.proposals.checked = p.allowProposals;
  gform.days.value = p.days;
  gform.noTraining.checked = p.terms.noTraining; gform.noResale.checked = p.terms.noResale; gform.retention.value = p.terms.retentionDays;
  if (!gform.vendor.value) gform.vendor.placeholder = p.example;
  why.innerHTML = '<b>' + esc(p.why) + '</b> ' + esc(p.blurb) + (p.mode === 'answers' ? ' <b>Privacy mode:</b> the app never gets your notes. As filled in here it gets no written answers either: it asks yes-or-no proof questions, and may ask you to open more areas, which you decide. Written answers need the box "It may ask questions" and On-device answers (experimental), both off unless you turn them on; a small model on ${here()} writes them and often says it does not know. The default, reading with search, is more accurate.' : '');
  document.getElementById('scope-preview').hidden = true;
});
function scopeBody() {
  return { vendor: gform.vendor.value || 'this app', kinds: checked('kinds'), shares: checked('shares'), silos: checked('silos'), mode: gform.mode.value };
}
handlers['preview-scope'] = async () => {
  const r = await api('/api/grants/preview', scopeBody());
  // A reason with no notes behind it is absent from the record, not zero.
  const h = Object.assign({ private: 0, secret: 0, unreviewed: 0, silo: 0, section: 0, level: 0 }, r.held);
  const box = document.getElementById('scope-preview');
  const silos = r.bySilo.map(s => '<tr><td>' + esc(s.label) + '</td><td>' + s.visible + '</td><td>' + s.heldBySilo + '</td></tr>').join('');
  box.hidden = false;
  const held = h.private + h.secret + h.unreviewed + h.silo + h.section + h.level + (r.unsortedHeld || 0);
  // An empty vault: say so, and what it could read once there are notes (a bare "0 notes" read as a fault, 2026-10-27).
  if (!r.visible && !held) {
    const areas = checked('silos').map(k => SILO_LABEL[k] || k);
    box.innerHTML = '<div class="notice"><b>Your vault has no notes yet, so this app would get nothing today.</b> Once you add notes, it can read what is filed under: ' + esc(areas.join(', ') || 'no area (tick at least one above)') + '.</div>';
    return;
  }
  box.innerHTML = '<div class="notice"><b>' + r.visible + ' note' + (r.visible === 1 ? '' : 's') + ' would be available to this app.</b> Held back: '
    + h.private + ' private, ' + h.secret + ' that look like passwords or keys, ' + h.unreviewed + ' unreviewed, ' + h.silo + ' in areas you did not allow'
    + (h.section + h.level ? ', ' + (h.section + h.level) + ' outside the kinds or levels chosen' : '') + '.'
    + (r.unsortedHeld ? ' <b>' + r.unsortedHeld + ' of the held-back notes are not sorted yet</b> and count as Other. Sort them on the <a href="/me"><span class="adv">Me</span><span class="basic">Notes</span></a> tab to share more precisely.' : '')
    // A new person's first connection: everything they imported is private, so the app would get nothing (2026-10-03).
    + (h.private && !r.visible ? ' Imported notes start private: choose which ones apps may read on the <a href="/me"><span class="adv">Me</span><span class="basic">Notes</span></a> tab (set a note to Personal), or import again and pick "Save, and let apps I connect read the everyday parts".' : '') + '</div>'
    + (silos ? '<div class="table-wrap"><table><thead><tr><th>Area</th><th>Available</th><th>Held back because of the area</th></tr></thead><tbody>' + silos + '</tbody></table></div>' : '')
    + (r.markdown === null
      ? '<p class="hint">This app is set to answers only: it never receives your notes. It receives short written answers, drawn from the ' + r.visible + ' notes above, only if "It may ask questions" is ticked and On-device answers (experimental) is on. The small model on ${here()} often says it does not know; reading with search is more accurate.</p>'
      : '<p class="hint">The exact text it would get on its first call:</p><pre class="box">' + esc(r.markdown) + '</pre>');
};
document.getElementById('export').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  try {
    const q = { preset: f.preset.value, budget: Number(f.budget.value), audience: f.audience.value };
    const r = await api('/api/export/preview', q);
    lastMd = r.markdown;
    const pre = document.getElementById('preview');
    pre.textContent = r.markdown; pre.hidden = false;
    const x = r.receipt;
    document.getElementById('receipt').innerHTML = '<b>' + x.included.length + ' items, about ' + Math.round(x.tokens * 0.75).toLocaleString('en-US') + ' words.</b> '
      + 'Left out, in notes: ' + x.excludedPrivate.length + ' private, ' + x.excludedUnreviewed.length + ' unreviewed, ' + (x.empty.length + x.excludedScope.length) + ' with every sentence held back by the checks or by this level, ' + x.duplicates.length + ' duplicates, ' + x.overBudget.length + ' over budget. '
      + 'Fingerprint ' + esc(x.sha256.slice(0, 16)) + '.' + (f.preset.value === 'device' ? ' <span class="bad">Includes private items: keep this file on this device.</span>' : '');
    const params = new URLSearchParams({ preset: q.preset, budget: String(q.budget), for: q.audience });
    document.getElementById('download').href = '/export.md?' + params.toString();
    document.getElementById('export-actions').hidden = false;
  } catch (err) { toast(err.message, true); }
});
handlers['copy-md'] = async () => { await navigator.clipboard.writeText(lastMd); toast('Copied'); };
// An app key outlives the sign-in, so on a server making one takes the vault's own passphrase again (on a Mac with Touch ID on, the
// finger, asked by the Mac itself; on a Mac without it, nothing more). Asked for only when the server says so; Cancel makes nothing.
async function withOwner(path, body) {
  try { return await api(path, body); }
  catch (err) {
    if (!/^passphrase must be text/.test(err.message)) throw err;
    const secret = prompt('Your vault passphrase (the one you sign in with), to connect this app. Its key lasts beyond this sign-in.');
    if (!secret) { toast('Nothing was connected.'); return null; }
    return await api(path, Object.assign({}, body, { secret }));
  }
}
document.getElementById('grant').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const all = (name) => [...f.querySelectorAll('input[name=' + name + ']:checked')].map(x => x.value);
  // A cloud app typed by name: the same explanation as its chip, and nothing is created unless the person insists.
  const cloud = HOSTED ? null : cloudApp(f.vendor.value);
  if (cloud && !(await askFirst(cloud + ' connects from its own servers and cannot reach Shrugbit on this computer, so this connection would not work. The Phone page explains how to connect cloud apps. Create it anyway?', 'Create anyway'))) {
    const chip = document.querySelector('[data-quick-app="' + cloud + '"][data-cloud]');
    showCloud(chip ? chip.dataset.cloud : cloud + ' cannot reach Shrugbit on this computer.');
    return;
  }
  try {
    const r = await withOwner('/api/grants/create', {
      vendor: f.vendor.value, kinds: all('kinds'), shares: all('shares'), silos: all('silos'), mode: f.mode.value, allowSlice: f.slice.checked, preset: f.preset.value,
      days: Number(f.days.value), allowProposals: f.proposals.checked, allowAnswers: f.answers.checked,
      terms: { noTraining: f.noTraining.checked, noResale: f.noResale.checked, retentionDays: Number(f.retention.value) },
    });
    if (!r) return;
    showToken(r.grant.vendor, r.token, r.kit, chosenKit || kitFor(r.grant.vendor));
  } catch (err) { toast(err.message, true); }
});
function showToken(vendor, token, kit, first, into) {
  const box = into || document.getElementById('token-box');
  const { lead, rest } = kitOrder(kit, first);
  const block = (k, open) => {
    const copy = '<button type="button" data-action="copy-kit" data-v="' + esc(k.value) + '">Copy</button>';
    const body = k.kind === 'link' ? '<div class="row"><a class="btn btn-primary" href="' + esc(k.value) + '">Add to ' + esc(k.label) + '</a>' + copy + '</div>'
      : k.kind === 'download' ? '<div class="row"><a class="btn btn-primary" href="' + esc(k.value) + '" download>Download for Claude Desktop</a><button type="button" data-action="copy-kit" data-v="' + esc(token) + '">Copy token</button></div>'
      : '<pre class="box">' + esc(k.value) + '</pre><div class="row">' + copy + '</div>';
    // The line about cloud apps moved next to the chips (2026-10-27); here it points to the Phone page.
    // A hand-made setup (the settings file for Claude Desktop) is for developers: folded under the main step.
    const note = k.id === 'other' ? '<p class="hint">ChatGPT and other cloud apps cannot use this address: see <a href="/phone">how to use Shrugbit from your phone and cloud apps</a>.</p>'
      : k.note ? '<details class="explain"><summary>Or set it up by hand (for developers)</summary><p class="hint">' + esc(k.note).replace(/\\n/g, '<br>') + '</p></details>' : '';
    return '<details' + (open ? ' open' : '') + ' data-kit="' + esc(k.id) + '"><summary><b>' + esc(k.label) + '</b></summary><p class="hint">' + esc(k.how) + '</p>' + body
      + note + '</details>';
  };
  box.hidden = false;
  box.innerHTML = '<div class="notice">Connection token for <b>' + esc(vendor) + '</b>: the app uses it to prove it is this connection. Shown once; Shrugbit keeps only a fingerprint of it. Revoke it here any time and the app loses access on its next request.</div>'
    + '<code class="token">' + esc(token) + '</code>'
    + (lead ? '<h3 id="kit-first">Connect it to ' + esc(lead.label) + '</h3>' + block(lead, true) : '')
    + (rest.length ? '<h3>Other apps</h3>' + rest.map(k => block(k, false)).join('') : '')
    + '<div class="row"><button type="button" data-action="done">I saved it</button></div>';
  box.scrollIntoView({ behavior: 'smooth' });
  const firstAction = box.querySelector('details[open] .btn, details[open] button');
  if (firstAction) firstAction.focus({ preventScroll: true });
}
// The connect sheet (simple view): a preset, what it would see and never see from this person's own notes, one Connect button.
const sheet = document.getElementById('connect-sheet');
let sheetConnected = false;
let sheetAsked = 0;
const sheetPreset = () => { const r = sheet && sheet.querySelector('input[name=sheet-preset]:checked'); return r ? r.value : 'assistant'; };
async function sheetShow() {
  const id = sheetPreset();
  const mine = ++sheetAsked;
  const go = document.getElementById('sheet-go');
  const seesEl = document.getElementById('sheet-sees');
  const neverEl = document.getElementById('sheet-never');
  go.disabled = true;
  sheet.querySelectorAll('[data-terms-for]').forEach(e => { e.hidden = e.getAttribute('data-terms-for') !== id; });
  const chosen = PRESETS.find(x => x.id === id);
  const hold = document.getElementById('sheet-hold-note');
  if (hold) hold.hidden = !(chosen && narrowsEveryday(chosen.silos));
  seesEl.innerHTML = '<li class="muted">Checking your notes...</li>'; neverEl.innerHTML = '';
  let r;
  try { r = await api('/api/grants/sheet', { preset: id }); }
  catch (err) { if (mine === sheetAsked) { seesEl.innerHTML = '<li class="bad">Could not check what this app would see, so it cannot be connected here.</li>'; } return; }
  if (mine !== sheetAsked) return;
  const answers = r.mode === 'answers';
  seesEl.innerHTML = r.sees.length ? r.sees.map(x => '<li>“' + esc(x.text) + '” <span class="muted">' + esc(x.area) + '</span></li>').join('')
    : '<li class="muted">' + (answers ? 'Short answers to its questions. No notes.' : 'Nothing yet: none of your notes is shared with apps today.') + '</li>';
  const held = (answers ? ['<li><b>Any of your notes</b></li>'] : []).concat(r.never.map(x => '<li><b>' + esc(x.kind) + '</b>' + (x.area ? ' in ' + esc(x.area) : '') + ': <span class="muted">' + esc(x.why) + '</span></li>')).slice(0, 3);
  neverEl.innerHTML = held.length ? held.join('') : '<li class="muted">Nothing is held back today.</li>';
  go.disabled = false;
}
function openSheet(presetId, name) {
  if (!sheet || typeof sheet.showModal !== 'function') return;
  sheetConnected = false;
  document.getElementById('sheet-steps').hidden = false;
  document.getElementById('sheet-result').hidden = true;
  const radio = sheet.querySelector('input[name=sheet-preset][value=' + (presetId || 'assistant') + ']') || sheet.querySelector('input[name=sheet-preset]');
  if (radio) radio.checked = true;
  if (name) document.getElementById('sheet-vendor').value = name;
  if (!sheet.open) sheet.showModal();
  sheetShow();
  // The name field opens with its words chosen, so typing replaces "My AI app" instead of adding to it (UX final 2026-11-23).
  const nameIn = document.getElementById('sheet-vendor');
  if (nameIn && document.activeElement === nameIn && typeof nameIn.select === 'function') nameIn.select();
}
if (sheet) {
  sheet.querySelectorAll('input[name=sheet-preset]').forEach(r => r.addEventListener('change', sheetShow));
  document.getElementById('sheet-vendor').addEventListener('input', () => { chosenKit = null; });
  sheet.addEventListener('close', () => { if (sheetConnected) location.reload(); });
}
handlers['open-sheet'] = () => { chosenKit = null; openSheet('assistant', ''); };
handlers['sheet-close'] = () => { if (sheet.open) sheet.close(); };
handlers['sheet-go'] = async (el) => {
  const p = PRESETS.find(x => x.id === sheetPreset());
  if (!p) return;
  const vendor = (document.getElementById('sheet-vendor').value || '').trim() || 'My AI app';
  const cloud = HOSTED ? null : cloudApp(vendor);
  if (cloud && !(await askFirst(cloud + ' connects from its own servers and cannot reach Shrugbit on this computer, so this connection would not work. The Phone page explains how to connect cloud apps. Create it anyway?', 'Create anyway'))) return;
  el.disabled = true;
  try {
    const r = await withOwner('/api/grants/create', sheetPayload(p, vendor));
    if (!r) { el.disabled = false; return; }
    sheetConnected = true;
    document.getElementById('sheet-steps').hidden = true;
    const out = document.getElementById('sheet-result');
    out.hidden = false;
    showToken(r.grant.vendor, r.token, r.kit, chosenKit || kitFor(r.grant.vendor), out);
    // "See what it can't get": one button, run on the person's own page through this app's own connection (connect/rehearse.ts).
    const rh = document.getElementById('sheet-rehearse');
    if (rh) { rh.dataset.id = r.grant.id; document.getElementById('rehearse-rows').innerHTML = ''; rh.hidden = false; }
  } catch (err) { el.disabled = false; toast(err.message, true); }
};
// Four short rows: three refusals with the plain reason and one allowed read. The rows hold no value: the server sends fixed words only.
const REHEARSE_PILL = { refused: ['pill-ok', 'Refused'], shared: ['pill-bad', 'It got this'], none: ['pill-plain', 'Nothing to try'], untried: ['pill-plain', 'Could not try'] };
function rehearseRows(rows) {
  return rows.map(x => {
    const p = x.kind === 'everyday' && x.outcome === 'shared' ? ['pill-ok', 'Allowed'] : REHEARSE_PILL[x.outcome] || REHEARSE_PILL.none;
    return '<li><span class="pill ' + p[0] + '">' + esc(p[1]) + '</span> <b>' + esc(x.asked) + '</b> <span class="muted">' + esc(x.why) + '</span></li>';
  }).join('');
}
handlers.rehearse = async (el) => {
  const box = document.getElementById('sheet-rehearse');
  const list = document.getElementById('rehearse-rows');
  el.disabled = true;
  list.innerHTML = '<li class="muted">Trying...</li>';
  try { const r = await api('/api/grants/rehearse', { id: box.dataset.id }); list.innerHTML = rehearseRows(r.rows); }
  catch (err) { list.innerHTML = '<li class="bad">' + esc('Could not run it: ' + err.message) + '</li>'; }
  el.disabled = false;
};
handlers['copy-kit'] = async (el) => { try { await navigator.clipboard.writeText(el.dataset.v); toast('Copied'); } catch { toast('This browser would not copy it. Select the text and copy it yourself.', 'note'); } };
handlers.done = () => location.reload();
${LANES_JS()}
handlers['ask-answer'] = async (el) => {
  const box = el.closest('[data-ask]');
  const days = box.querySelector('select[name=days]');
  const areas = [...box.querySelectorAll('input[name=area]:checked')].map(x => x.value);
  await api('/api/asks/answer', { id: box.dataset.ask, decision: el.dataset.decision, days: days ? Number(days.value) : undefined, areas });
  reloadSaying(el.dataset.decision === 'yes' ? 'Said yes. The app can read the areas you ticked, until the date shown.' : el.dataset.decision === 'never' ? 'It will not ask for this again. Nothing changed.' : 'Told no for now. Nothing changed.');
};
handlers['lease-end'] = async (el) => { await api('/api/asks/end', { id: el.dataset.id, silo: el.dataset.silo }); location.reload(); };
// Revoke cannot be undone (the app has to be connected again), so it asks first, naming the app (UX final audit 2026-11-23).
handlers.revoke = async (el) => {
  const name = el.dataset.name || 'this app';
  // A standby server (src/standby/sync.ts) hears of an ended connection within about 30 seconds, and only while the vault is open here.
  if (!(await askFirst('Revoke ' + name + '? It stops reading your notes now, and the notebook it kept about you, if it has one, is deleted for good. To use it again you connect it again. If you run a standby server, it hears about this within about 30 seconds, and only while this vault is open.', 'Revoke'))) return;
  await api('/api/grants/revoke', { id: el.dataset.id });
  reloadSaying(name + ' can no longer read your notes.');
};
handlers['add-area'] = async (el) => {
  el.disabled = true;
  try { await api('/api/grants/add-area', { id: el.dataset.id, silo: el.dataset.silo }); toast(el.dataset.vendor + ' now reads ' + el.dataset.label + '. Press "stop" beside it to undo.'); setTimeout(() => location.reload(), 900); }
  catch (err) { el.disabled = false; toast(err.message, true); }
};
handlers['remove-area'] = async (el) => {
  try { await api('/api/grants/remove-area', { id: el.dataset.id, silo: el.dataset.silo }); location.reload(); } catch (err) { toast(err.message, true); }
};
handlers['area-keep'] = async (el) => {
  try { await api('/api/review/decide', { fileId: el.dataset.file, key: el.dataset.line, hold: true }); const li = el.closest('li'); if (li) li.innerHTML = '<span class="hint">Kept private: no app reads this line.</span>'; }
  catch (err) { toast(err.message, true); }
};
handlers.panic = async () => {
  // The same question as the sidebar's Lock, which does the same thing (UX final 2026-11-23: the two asked differently).
  if (!(await askFirst('Pause every connected app now, and lock the vault if encryption is on? Nothing is deleted; you can resume the apps on the ' + appsPage() + ' page.', 'Pause and lock'))) return;
  const r = await api('/api/panic', {});
  const sbNotTold = !!(r.standby && !r.standby.told);
  const said = r.paused + ' app' + (r.paused === 1 ? '' : 's') + ' paused' + (r.lanes > 0 && appsPage() === 'Apps' ? ' (' + (r.lanes === r.paused ? 'all' : r.lanes + ' of them') + ' shown only with Advanced features on)' : '') + (r.locked ? ', vault locked.' : '.') + (r.standby ? ' ' + r.standby.message : '');
  toast(said, sbNotTold);
  // Kept across the reload: fixed words only. The standby message can carry raw error text (a local path, the standby address), and a
  // browser may write sessionStorage to disk, so it is shown in the toast here and never kept.
  const kept = r.paused + ' app' + (r.paused === 1 ? '' : 's') + ' paused' + (r.lanes > 0 && appsPage() === 'Apps' ? ' (' + (r.lanes === r.paused ? 'all' : r.lanes + ' of them') + ' shown only with Advanced features on)' : '') + (r.locked ? ', vault locked.' : '.') + (r.standby ? (r.standby.told ? ' Your standby server was told.' : ' Your standby server was not told; the ' + appsPage() + ' page says what to do.') : '');
  if (sbNotTold) setTimeout(() => reloadSaying(kept), 8000); else reloadSaying(kept);
};
// Says "can read again" only for an app that can (AUDF1-2): one whose end date passed while it was paused, or whose connection is
// damaged, is let go of its pause but still cannot read, and the page says so in plain words.
handlers.resume = async (el) => { const r = await api('/api/panic/resume', { ids: [el.dataset.id] }); if (!r || !(r.resumed > 0)) return reloadSaying((el.dataset.name || 'The app') + ' cannot read again: its connection has ended or is damaged. Connect the app again if you want it back.'); reloadSaying((el.dataset.name || 'The app') + ' can read again, within what you allowed.'); };
handlers['resume-all'] = async () => { const r = await api('/api/panic/resume', {}); const n = (r && r.resumed) || 0; const c = r && Array.isArray(r.cannot) ? r.cannot.length : 0; const can = n || !c ? n + (n === 1 ? ' app can' : ' apps can') + ' read again, within what you allowed.' : ''; const not = c ? c + ' could not: ' + (c === 1 ? 'its connection has ended or is damaged. Connect it again if you want it back.' : 'their connections have ended or are damaged. Connect them again if you want them back.') : ''; reloadSaying(can && not ? can + ' ' + not : can || not); };
document.getElementById('backup').addEventListener('submit', async (e) => {
  e.preventDefault();
  const out = document.getElementById('backup-result');
  out.textContent = 'Deriving key and encrypting...';
  try {
    const req = { passphrase: e.target.pass.value, withConnections: e.target.conn.checked };
    // On a server the whole vault leaving takes the vault's own passphrase again (not the backup's): asked for only when needed.
    let r;
    try { r = await api('/api/backup', req); }
    catch (err) {
      if (!/^passphrase must be text/.test(err.message)) throw err;
      const secret = prompt('Your vault passphrase (the one you sign in with), to make this backup');
      if (!secret) { out.textContent = ''; return; }
      r = await api('/api/backup', Object.assign({}, req, { secret }));
    }
    const bytes = Uint8Array.from(atob(r.b64), c => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
    out.innerHTML = '<b>' + r.files + ' files (' + r.notes + ' notes) sealed into ' + r.bytes.toLocaleString() + ' bytes</b> in ' + r.ms + ' ms'
      + (r.withConnections ? ', app connections included' : ', app connections left out') + '. '
      + (r.unreadable.length ? '<b>' + r.unreadable.length + ' damaged file(s) could not be read and are NOT in it.</b> ' : '')
      + 'What a server would store starts with: <code>' + esc(r.headHex) + '...</code><br>'
      + 'Check: ' + r.titlesChecked + ' titles and bodies searched for in the ciphertext, ' + r.titlesFound + ' found. '
      + '<a class="btn" download="shrugbit-vault.sbv" href="' + url + '">Download shrugbit-vault.sbv</a>';
  } catch (err) { out.textContent = ''; toast(err.message, true); }
});
document.getElementById('backup-check').addEventListener('submit', async (e) => {
  e.preventDefault();
  const out = document.getElementById('backup-check-result');
  const file = e.target.file.files[0];
  if (!file) { toast('Choose a backup file first.', true); return; }
  out.textContent = 'Opening and checking...';
  try {
    const buf = new Uint8Array(await file.arrayBuffer());
    let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    const r = await api('/api/backup/verify', { b64: btoa(bin), passphrase: e.target.pass.value });
    const parts = Object.keys(r.counts).sort().filter(k => r.counts[k] > 0 || k === 'notes').map(k => r.counts[k] + ' ' + k);
    out.innerHTML = '<b>Whole and readable:</b> ' + r.files + ' files, every checksum matches (' + esc(parts.join(', ')) + '). Made ' + esc(new Date(r.created).toLocaleString())
      + (r.withConnections ? ', with app connections' : ', without app connections') + '.'
      + (r.unreadable.length ? ' When it was made, ' + r.unreadable.length + ' damaged file(s) could not be read and are not in it.' : '');
  } catch (err) { out.textContent = ''; toast(err.message, true); }
});
`;
  const style = '<style>.lane-agent { margin-top: 0.8rem; } .lane-agent h3 { margin: 0.2rem 0; text-transform: none; letter-spacing: 0; font-size: var(--t-16); line-height: var(--lh-16); } .lane-addr { word-break: break-all; } #lane-form .row { margin-top: 0.4rem; } .quick-apps { margin: 0.2rem 0 0.4rem; } .quick-apps .chip-btn { font-size: var(--t-14); line-height: var(--lh-14); padding: 4px 12px; } .chip-cloud .muted { font-size: var(--t-12); line-height: var(--lh-12); } .chip-btn[aria-pressed=true] { border-color: var(--accent); color: var(--accent-ink); } .silo-check .pill { text-transform: none; letter-spacing: 0; font-size: var(--t-12); line-height: var(--lh-12); }</style>';
  return page({ title: 'Share', tab: 'share', body: style + body, script, nonce });
}

/** Lanes (connect/lanes.ts): an agent's threads, each with its own address and key, grouped by agent. */
function lanesCard(v: ShareView, uses: (g: Grant) => number): string {
  const base = v.lanes?.base ?? v.mcpUrl.replace(/\/mcp$/, '');
  const online = v.lanes?.online ?? null;
  const laneGrants = v.grants.filter(g => g.lane || g.lanes?.length).slice().reverse();
  const agents = new Map<string, Grant[]>();
  for (const g of laneGrants) {
    // One name from two sign-in addresses is two companies until shown otherwise.
    const k = `${(g.agent ?? g.vendor).trim().toLowerCase()}\u0000${g.agentHost ?? ''}`;
    agents.set(k, [...(agents.get(k) ?? []), g]);
  }
  const status = (g: Grant) => (g.revoked ? '<span class="pill pill-bad">revoked</span>' : stoppedHere(g) ? `${STOPPED_PILL}${STOPPED_NOTE}` : g.paused ? '<span class="pill pill-plain">paused</span>' : grantActive(g) ? '<span class="pill pill-ok">active</span>' : '<span class="pill pill-plain">expired</span>');
  const address = (path: string) => `<div class="lane-addr"><code>${esc(`${base}${path}`)}</code> <button type="button" class="link" data-action="copy-lane" data-v="${esc(`${base}${path}`)}">Copy</button></div>${online && online !== base ? `<div class="lane-addr muted">For an agent in the cloud: <code>${esc(`${online}${path}`)}</code> <button type="button" class="link" data-action="copy-lane" data-v="${esc(`${online}${path}`)}">Copy</button></div>` : ''}`;
  const groups = [...agents.values()].map(list => {
    const rows = list.flatMap(g => {
      const act = grantActive(g) || stoppedHere(g) ? `<button class="link" data-action="revoke" data-id="${esc(g.id)}" data-name="${esc(g.vendor)}" aria-label="Revoke ${esc(g.vendor)}">Revoke</button>` : g.paused && !g.revoked ? `<button class="link" data-action="resume" data-id="${esc(g.id)}" data-name="${esc(g.vendor)}" aria-label="Resume ${esc(g.vendor)}">Resume</button> <button class="link" data-action="revoke" data-id="${esc(g.id)}" data-name="${esc(g.vendor)}" aria-label="Revoke ${esc(g.vendor)}">Revoke</button>` : !g.revoked ? `<button class="link" data-action="revoke" data-id="${esc(g.id)}" data-name="${esc(g.vendor)}" aria-label="Revoke ${esc(g.vendor)}">Revoke</button>` : '';
      const alarm = (v.watch?.[g.id]?.alarm ? `<div class="pill pill-warn" title="${esc(describeWatch(v.watch[g.id]))}">unusual requests</div>` : '') + (grantActive(g) && !stoppedHere(g) && v.rateDamaged?.has(g.id) ? RATE_DAMAGED : '');
      if (g.lane) {
        return [`<tr><td><b>${esc(laneLabel(g.lane))}</b><div class="muted">${esc(laneChoices().find(c => c.id === g.lane)?.line ?? '')}</div></td><td>${isLaneId(g.lane) ? address(lanePath(g.lane)) : ''}</td><td>${uses(g)}</td><td>${status(g)}${alarm}</td><td>${act}</td></tr>`];
      }
      // Soft lanes: one address for all of them; each call names its lane, and one lane can be taken off on its own.
      const all = act.replace(/>Revoke</g, '>Revoke all its lanes<');
      return (g.lanes ?? []).map((l, i) => `<tr><td><b>${esc(laneLabel(l))}</b> <span class="muted">(named on each call)</span></td><td>${i === 0 ? address('/mcp') : '<span class="muted">the same address</span>'}</td><td>${i === 0 ? uses(g) : ''}</td><td>${i === 0 ? status(g) + alarm : ''}</td><td>${grantActive(g) && !stoppedHere(g) ? `<button class="link" data-action="remove-lane" data-id="${esc(g.id)}" data-lane="${esc(l)}">Remove this lane</button>` : ''}${i === 0 && all ? `<div>${all}</div>` : ''}</td></tr>`);
    }).join('');
    const name = list[0].agent ?? list[0].vendor;
    return `<div class="lane-agent" data-own><h3>${esc(name)}</h3>${list[0].agentHost ? `<p class="hint">Signs in from ${esc(list[0].agentHost)}</p>` : ''}${poolsMemory(name) ? `<p class="hint">${esc(POOLING_LINE)}</p>` : ''}<div class="table-wrap"><table><thead><tr><th>Lane</th><th>Address to paste into that thread</th><th>Reads</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
  }).join('');
  const choices = laneChoices();
  return `<section class="card adv" id="lanes-card">
  <h2>Lanes for your agent's threads</h2>
  <p class="lead adv">Your agent has threads. Give each thread its own lane.</p>
  <p class="hint adv">Agents such as Muse, Grok Bot, Claude Duet and dots keep a shopping thread, a work thread and more. Each lane has its own address and its own key, and gets only its part of your notes: a shopping thread never sees your work, health or money.</p>
  ${groups || '<p class="muted">No lanes yet.</p>'}
  <div class="adv"><form id="lane-form">
    <h3>Add a lane</h3>
    <div class="row">
      <input class="grow" type="text" name="agent" maxlength="40" placeholder="Agent name, e.g. Muse" aria-label="Agent name" required>
      <select name="lane" aria-label="Which thread">${choices.map(c => `<option value="${esc(c.id)}">${esc(c.label)}</option>`).join('')}</select>
    </div>
    <p class="hint" id="lane-line">${esc(choices[0].line)}</p>
    <div id="lane-open"></div>
    <p class="notice" id="lane-pooling" hidden>${esc(POOLING_LINE)}</p>
    <details class="explain"><summary>One address for several threads (soft lanes)</summary>
      <p class="hint">Only if your agent cannot take a separate address for each thread. The agent then names the thread on every call; a call that names none gets only what all of them share, and a session stays in the first thread it names. Separate addresses are safer: there the key decides, not the agent.</p>
      <div>${choices.map(c => `<label class="check"><input type="checkbox" name="soft" value="${esc(c.id)}"> ${esc(c.label)}</label>`).join('')}</div>
    </details>
    <div class="row"><button class="primary" type="submit">Add a lane</button></div>
  </form></div>
  <div id="lane-result" hidden></div>
  ${online ? `<details class="explain"><summary>Addresses for an agent that signs in by itself</summary><p class="hint">Give each thread its lane's address. The agent signs in, and you approve that lane on a page from your Shrugbit; no key to copy.</p>${choices.map(c => `<div class="lane-addr"><b>${esc(c.label)}</b>: <code>${esc(`${online}/mcp/lane/${c.id}`)}</code> <button type="button" class="link" data-action="copy-lane" data-v="${esc(`${online}/mcp/lane/${c.id}`)}">Copy</button></div>`).join('')}</details>` : '<p class="hint">An agent that runs in the cloud cannot reach this computer: turn on <a href="/phone">phone access</a> first, then give each thread its lane\'s address.</p>'}
</section>`;
}

/** The Lanes card's script: the chosen template's line, its locked area to open, adding a lane, copying an address. */
function LANES_JS(): string {
  return `
const LANES = ${JSON.stringify(laneChoices()).replace(/</g, '\\u003c')};
const POOLS = new RegExp(${JSON.stringify(POOLING.source)}, 'i');
const lform = document.getElementById('lane-form');
function laneIds() { const soft = [...lform.querySelectorAll('input[name=soft]:checked')].map(x => x.value); return soft.length ? soft : [lform.lane.value]; }
function laneShow() {
  const ids = laneIds();
  const t = LANES.find(x => x.id === lform.lane.value);
  document.getElementById('lane-line').textContent = ids.length > 1 ? 'Each call names its thread: ' + ids.map(id => (LANES.find(x => x.id === id) || {}).label).join(', ') + '.' : (t ? t.line : '');
  const open = []; ids.forEach(id => { const x = LANES.find(l => l.id === id); (x ? x.mayOpen : []).forEach(o => { if (!open.some(p => p.silo === o.silo)) open.push(o); }); });
  document.getElementById('lane-open').innerHTML = open.map(o => '<label class="check"><input type="checkbox" name="open" value="' + esc(o.silo) + '"> Open my ' + esc(o.label) + ' area to this lane <span class="muted">(locked for every other app; only you can open it)</span></label>').join('');
}
lform.lane.addEventListener('change', laneShow);
lform.querySelectorAll('input[name=soft]').forEach(x => x.addEventListener('change', laneShow));
lform.agent.addEventListener('input', () => { document.getElementById('lane-pooling').hidden = !POOLS.test(lform.agent.value.toLowerCase().replace(/[^a-z0-9]+/g, '')); });
laneShow();
lform.addEventListener('submit', async (e) => {
  e.preventDefault();
  const soft = [...lform.querySelectorAll('input[name=soft]:checked')].map(x => x.value);
  const open = [...lform.querySelectorAll('input[name=open]:checked')].map(x => x.value);
  try {
    const r = await withOwner('/api/lanes/create', soft.length ? { agent: lform.agent.value, lanes: soft, open } : { agent: lform.agent.value, lane: lform.lane.value, open });
    if (r) showLane(r);
  } catch (err) { toast(err.message, true); }
});
function showLane(r) {
  const box = document.getElementById('lane-result');
  const who = r.grant.agent || r.grant.vendor;
  const which = r.grant.lane ? (LANES.find(x => x.id === r.grant.lane) || {}).label + ' thread' : 'threads (each call names its thread)';
  box.hidden = false;
  box.innerHTML = '<div class="notice"><b>Paste this address into ' + esc(who) + '\\'s ' + esc(which) + ':</b></div>'
    + '<div class="lane-addr"><code id="lane-url">' + esc(r.url) + '</code> <button type="button" data-action="copy-lane" data-v="' + esc(r.url) + '">Copy the address</button></div>'
    + '<p class="hint">With this key, which the agent sends as a Bearer token. Shown once; Shrugbit keeps only a fingerprint of it. It works only at this address.</p>'
    + '<code class="token">' + esc(r.token) + '</code> <button type="button" data-action="copy-lane" data-v="' + esc(r.token) + '">Copy the key</button>'
    + (r.online ? '<p class="hint">If ' + esc(who) + ' runs in the cloud, give it this address instead and approve the lane when it signs in: <code>' + esc(r.online) + '</code></p>' : '')
    + '<div class="row"><button type="button" data-action="done">I saved it</button></div>';
  box.scrollIntoView({ behavior: 'smooth' });
}
handlers['copy-lane'] = async (el) => {
  try { await navigator.clipboard.writeText(el.dataset.v); toast('Copied'); }
  catch (err) { toast('This browser did not let Shrugbit copy. Select the text and press Command+C (Ctrl+C on Windows).', 'note'); }
};
handlers['remove-lane'] = async (el) => { const r = await api('/api/lanes/remove', { id: el.dataset.id, lane: el.dataset.lane }); toast(r.revoked ? 'A connection with lanes needs two or more, so it is revoked. Connect the lane you still want again.' : 'Lane removed; the others keep working.'); setTimeout(() => location.reload(), 700); };`;
}
