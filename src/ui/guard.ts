/**
 * The Guard page (2026-10-22): the everyday parts of Shrugbit Guard without Terminal. It lists the sends Guard held (newest
 * first) with a button per address to approve it, the approved addresses per tool server with a button to remove each, and
 * "Protect my desktop AI": the preview of what wrapping an AI app's settings would do, a Protect button and an Undo button.
 *
 * Tool names and addresses in a hold come from AI agents and tool servers, so they are untrusted: every value is shown
 * escaped, with control, invisible and direction-changing characters replaced by a visible mark, and cut to a fixed length.
 * An address longer than a real one, or not shaped like one Guard writes, is shown but never offered for approval.
 * Nothing on this page approves anything by itself: each approval is one click on one address, sent as a POST.
 */
import fs from 'node:fs';
import { approvalsFor, approvedForSend, cleanHold, everywhereList, guardPerTool, heldKind, keptBlocked, listHolds, MAX_DESTINATION, ONCE_MS, openPasses, type OpenPass, sharedMailDomain, approvedLists, type ApprovedList } from '../guard/destinations.js';
import { CUT_WORDS, mayBeCut } from '../guard/destination-rules.js';
import { ALL_APPS, guessingServers, recentResets, RESET_SHOWN_DAYS } from '../guard/guesses.js';
import { probeHolds, PROBE_K } from '../connect/probe.js';
import { loadGrants } from '../connect/grants.js';
import { planWrap, wrapState, type WrapPlan } from '../guard/wrap.js';
import { emptyState, esc, moreMenu, page, when, type MoreItem } from './layout.js';
import { accessSince } from '../connect/access-since.js';
import { CHART_DAYS, chartSentence, guardChart, type GuardChart } from '../guard/guard-chart.js';

/** How many holds and addresses per hold the page shows; the rest are counted, not drawn. */
export const MAX_HOLDS = 50;
export const MAX_DESTS_PER_HOLD = 20;
const MAX_SERVER = 80;
const MAX_TOOL = 120;

// Characters that change how text around them reads or hide themselves: controls, zero-width marks, direction overrides and
// isolates, invisible tag letters, variation selectors. Each becomes U+FFFD, so a tool named to read backwards is seen as odd.
// Written as code points (not escapes in the source) so no editor or tool can turn them into the characters themselves.
const UNSAFE_RANGES: Array<[number, number]> = [
  [0x0000, 0x001f], [0x007f, 0x009f], [0x00ad, 0x00ad], [0x061c, 0x061c], [0x115f, 0x1160], [0x17b4, 0x17b5], [0x180e, 0x180e],
  [0x200b, 0x200f], [0x2028, 0x202e], [0x2060, 0x206f], [0x3164, 0x3164], [0xfe00, 0xfe0f], [0xfeff, 0xfeff], [0xffa0, 0xffa0],
  [0xfff9, 0xfffb], [0xe0000, 0xe007f],
];
const hex = (n: number) => `\\u{${n.toString(16)}}`;
const UNSAFE = new RegExp(`[${UNSAFE_RANGES.map(([a, b]) => (a === b ? hex(a) : `${hex(a)}-${hex(b)}`)).join('')}]`, 'gu');
const MARK = String.fromCodePoint(0xfffd);

/** Untrusted text as the page shows it: marks for unsafe characters, at most `max` characters, then escaped. */
export function shown(v: unknown, max: number): string {
  const chars = [...String(v ?? '').replace(UNSAFE, MARK)];
  return esc(chars.length > max ? `${chars.slice(0, max).join('')}...` : chars.join(''));
}

/** A value carried in a button for the page's script: percent-encoded (plain ASCII), or null if it cannot be. */
function carry(v: string): string | null {
  try { return esc(encodeURIComponent(v)); } catch { return null; }
}

export interface GuardDest { value: string; kind: 'email' | 'phone' | 'web' | 'other' | null; approved: boolean; domain: string | null }
export interface GuardHold { at: string; server: string; tool: string; dests: GuardDest[]; more: number; listDamaged: boolean }
export interface GuardApp { name: string; path: string; plan: WrapPlan | null; error: string | null; wrapped: boolean; backup: string | null }
/** One address waiting for the person's OK, across every hold of it (2026-10-28): one click approves it for every hold. */
export interface GuardWaiting { value: string; kind: 'email' | 'phone' | 'web'; domain: string | null; tries: number; last: string; by: Array<{ server: string; tool: string }> }
export interface GuardView {
  /** Areas the person closed, held back here too. */
  closed?: string[]; holds: GuardHold[]; lists: ApprovedList[]; apps: GuardApp[]; hosted: boolean; everywhere?: ApprovedList; perTool?: boolean; waiting?: GuardWaiting[]; passes?: OpenPass[]; chart?: GuardChart; guessing?: Array<{ server: string; since: string; lengths: number[] }>; resets?: Array<{ server: string; at: string; by: string }>;
  /** Questions held for an app that asked the same thing with many different numbers (connect/probe.ts). */
  probes?: Array<{ app: string; grant: string; code: string; shown: string; since: string; fillings: number; all?: boolean; kind?: 'secret' | 'damaged' | 'grant' }> }

/** The newest holds as the page shows them, and every address still waiting for an OK, once. Read only. */
function heldAndWaiting(root: string | undefined): { holds: GuardHold[]; waiting: GuardWaiting[] } {
  // A tool's own list and the list for every tool (2026-10-28): an address approved for every tool shows as approved in every hold.
  const lists = new Map<string, ReturnType<typeof approvalsFor>>();
  const listOf = (server: string) => {
    if (!lists.has(server)) lists.set(server, approvalsFor(root, server));
    return lists.get(server)!;
  };
  const holds = listHolds(root, MAX_HOLDS).map(raw => {
    const h = cleanHold(raw);
    const list = listOf(h.server);
    const dests = h.destinations.slice(0, MAX_DESTS_PER_HOLD).map(value => {
      const kind = heldKind(value);
      const dom = kind === 'email' ? value.split('@')[1] : null;
      return { value, kind, approved: !!(kind && approvedForSend(list, { kind, value })), domain: dom && !sharedMailDomain(dom) ? dom : null };
    });
    return { at: h.at, server: h.server, tool: h.tool, dests, more: Math.max(0, h.destinations.length - MAX_DESTS_PER_HOLD), listDamaged: list.own === null };
  });
  // Every address still waiting, once, with every tool that tried it: the newest holds first, so the newest try leads.
  const waitingBy = new Map<string, GuardWaiting>();
  for (const h of holds) {
    if (h.listDamaged) continue;
    for (const d of h.dests) {
      if (d.approved || !d.kind || d.kind === 'other' || [...d.value].length > MAX_DESTINATION) continue;
      const w = waitingBy.get(d.value) ?? { value: d.value, kind: d.kind, domain: d.domain, tries: 0, last: h.at, by: [] };
      w.tries++;
      if (!w.by.some(b => b.server === h.server && b.tool === h.tool) && w.by.length < 6) w.by.push({ server: h.server, tool: h.tool });
      waitingBy.set(d.value, w);
    }
  }
  // An address the person answered "Keep blocked" is not asked about again until a send to it is held after that answer (2026-11-21).
  const kept = keptBlocked(root);
  return { holds, waiting: [...waitingBy.values()].filter(w => { const at = kept.get(w.value); return !at || Date.parse(w.last) > Date.parse(at); }) };
}

/**
 * For the mark beside Guard in the simple view's navigation (2026-11-20): how many addresses wait for the person's OK, and how
 * many AI apps on this computer Guard stands in front of. The same records the page below reads; nothing is changed.
 */
export function guardWaiting(root: string | undefined, configs: Record<string, string>): { waiting: number; protecting: number } {
  let protecting = 0;
  for (const file of Object.values(configs)) { try { if (fs.existsSync(file) && wrapState(file).wrapped) protecting++; } catch { /* a settings file that cannot be read is not counted as protected */ } }
  return { waiting: heldAndWaiting(root).waiting.length, protecting };
}

/** What the page shows, read from the vault and the AI apps' settings files (read only: nothing is changed here). */
export function guardView(root: string, configs: Record<string, string>, hosted: boolean): GuardView {
  const { holds, waiting } = heldAndWaiting(root);
  const apps: GuardApp[] = [];
  if (!hosted) {
    for (const [name, file] of Object.entries(configs)) {
      if (!fs.existsSync(file)) continue;
      const st = wrapState(file);
      try { apps.push({ name, path: file, plan: planWrap(file), error: null, ...st }); }
      catch (e) { apps.push({ name, path: file, plan: null, error: (e as Error).message, ...st }); }
    }
  }
  let approved: ApprovedList[] = [];
  try { approved = approvedLists(root); } catch { approved = []; }
  // The control chart (guard/guard-chart.ts): counts from the access log Guard already writes, the last four weeks and a day.
  let chart: GuardChart | undefined;
  try { chart = guardChart(accessSince(root, Date.now() - (CHART_DAYS + 1) * 86_400_000)); } catch { chart = undefined; }
  let guessing: GuardView['guessing'] = [];
  try { guessing = guessingServers(root); } catch { guessing = []; }
  // Every reset of the last 7 days, from the chained log (guard/guesses.ts): an app that found a way to refill its own budget is seen here.
  let resets: GuardView['resets'] = [];
  try { resets = recentResets(root); } catch { resets = []; }
  // Questions an app was held for (connect/probe.ts), each with the app's name as the person gave it.
  let probes: GuardView['probes'] = [];
  try {
    const names = new Map(loadGrants(root).map(g => [g.id, g.vendor]));
    probes = probeHolds(root).map(h => ({ app: h.grant === '*' ? 'Every app' : names.get(h.grant) ?? 'an app that was removed', grant: h.grant, code: h.code, shown: h.shown, since: h.since, fillings: h.fillings, ...(h.all ? { all: true } : {}), ...(h.kind ? { kind: h.kind } : {}) }));
  } catch { probes = []; }
  return { holds, lists: approved, apps, hosted, everywhere: everywhereList(root), perTool: guardPerTool(root), waiting, passes: openPasses(root), chart, guessing, resets, probes };
}

const KIND_WORD = { email: 'email address', phone: 'phone number', web: 'web address', other: 'written as is: approve it only if you know exactly where this goes' } as const;

function destRow(h: GuardHold, d: GuardDest): string {
  const long = [...d.value].length > MAX_DESTINATION;
  // Every address that could be approved here is shown in full (2026-11-26). One longer than any real address is shortened, never
  // offered, and says how to see all of it; one Guard could not keep whole says so.
  const value = long
    ? `${shown(d.value, 60)} <span class="muted">(${[...d.value].length} characters: too long to be a real address)</span> <span class="muted">Only the first 60 are shown here: run <code>shrugbit guard holds</code> in Terminal to see all of it.</span>`
    : `<code>${shown(d.value, MAX_DESTINATION)}</code>${!d.kind && mayBeCut(d.value) ? ` <span class="muted">${CUT_WORDS}</span>` : ''}`;
  if (d.approved) return `<li>${value} <span class="pill pill-ok">approved</span></li>`;
  const server = carry(h.server);
  const v = carry(d.value);
  if (!d.kind || !server || !v) return `<li>${value} <span class="muted">${long ? '' : 'not an address Shrugbit can approve'}</span></li>`;
  if (h.listDamaged) return `<li>${value} <span class="muted">the approved list for this tool could not be read, so every send through it is held</span></li>`;
  const domain = d.domain ? ` <button type="button" data-action="guard-approve" data-server="${server}" data-value="${v}" data-domain="1">Approve all of ${shown(d.domain, MAX_DESTINATION)}</button>` : '';
  return `<li>${value} <span class="muted">${KIND_WORD[d.kind]}</span><div class="row guard-btns"><button type="button" data-action="guard-approve" data-server="${server}" data-value="${v}">Approve this address</button>${domain}</div></li>`;
}

/**
 * A name a tool server gave itself (or its tool), shown on the waiting card only when it is plain: letters, digits and a few marks,
 * no spaces, short, and drawn in code style so it reads as a name and not as part of the page. The card is where the person
 * decides, so a name built to look like the page ("Approved by you", markup, odd characters) is not repeated there: it is
 * described, and shown in full, escaped, in the history below.
 */
const PLAIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
const plainName = (n: string, what: string, both = false): string => (PLAIN_NAME.test(n) ? (both ? `<b>${esc(n)}</b>` : `<span class="basic">${what}</span><code class="adv">${esc(n)}</code>`) : `<span class="muted">${what} with an unusual name (shown under Sends Guard held)</span>`);
/** The words for "one send, by this tool, through this tool server", with the names only when plain. */
const byWords = (server: string, tool: string): string => (PLAIN_NAME.test(server) && PLAIN_NAME.test(tool) ? `<span class="basic">by the same tool</span><span class="adv">by the tool <code>${esc(tool)}</code> through <code>${esc(server)}</code></span>` : 'by the newest tool that tried, through the same tool server');
const passUntil = (until: number): string => when(new Date(until).toISOString(), false);

/** One open one-time pass, with the button that cancels it (cancelling only tightens). */
function passLine(p: OpenPass): string {
  const v = carry(p.value);
  return `<p class="notice guard-pass" role="status">A one-time pass is open: one send ${byWords(p.server, p.tool)} to <code>${shown(p.value, MAX_DESTINATION)}</code>, until ${passUntil(p.until)}.${v ? ` <button type="button" data-action="guard-cancel-once" data-value="${v}">Cancel the pass</button>` : ''}</p>`;
}

/**
 * Addresses waiting for an OK, each once (2026-10-28), as an interception card (2026-11-21, quality-gap review, gap 5): which
 * tool tried, through which tool server, to which address, and what Shrugbit can say about what it would have sent. The safe
 * answer is the filled default: "Keep blocked" approves nothing and cancels any open pass. "Allow once" (control 224) lets one
 * send by the newest tool that tried go, and "Always allow this address" (the quiet third choice) approves it for every tool Guard
 * protects. Approving stays possible, never the default. An open pass is shown with a way to cancel it.
 */
function waitingCard(waiting: GuardWaiting[], perTool: boolean, passes: OpenPass[] = []): string {
  const listed = new Set(waiting.map(w => w.value));
  const loose = passes.filter(p => !listed.has(p.value));
  const looseCard = loose.length ? `<div class="card" id="passes"><h2>One-time passes</h2>${loose.map(passLine).join('')}</div>` : '';
  if (!waiting.length) return looseCard;
  const mins = Math.round(ONCE_MS / 60_000);
  const row = (w: GuardWaiting) => {
    const v = carry(w.value);
    const first = w.by[0];
    const server = first ? carry(first.server) : null;
    // A tool name longer than the page ever draws is not carried in a button: Allow once is not offered for it (Keep blocked is).
    const tool = first && [...first.tool].length <= MAX_TOOL ? carry(first.tool) : null;
    if (!v || !server || !first) return '';
    const tools = new Set(w.by.map(b => b.server)).size;
    const who = w.by.map(b => `<li>${plainName(b.tool, 'A tool')} through ${plainName(b.server, 'a tool server', true)}</li>`).join('');
    const always = perTool
      ? '<p class="muted guard-choice">You keep approvals per tool: to allow it for good, approve it below for each tool that should send there.</p>'
      : `<div class="guard-choice"><button type="button" class="link" data-action="guard-approve-everywhere" data-value="${v}" data-server="${server}">Always allow this address</button> <span class="muted adv">Every tool Guard protects may send here from now on, until you remove it under Approved addresses.</span></div>`;
    // The simple view (UX audit 2026-11-21, defect 4): one sentence of facts, then the buttons in one row, the explanations folded
    // under "What each choice does". Advanced draws the same card as before, in the same order.
    const by = PLAIN_NAME.test(first.server) ? `<b>${esc(first.server)}</b>` : 'An AI tool';
    const explain = `<details class="explain basic guard-explain"><summary>What each choice does</summary><ul>
<li><b>Keep blocked:</b> nothing is sent. Guard asks again only if an AI tries again.</li>
${tool ? `<li><b>Allow once:</b> one send, by the tool that tried, may go to this address in the next ${mins} minutes. Iron Chest items, passwords, keys and card numbers are still stopped.</li>` : ''}
${perTool ? '' : '<li><b>Always allow:</b> every tool Guard protects may send here from now on, until you remove it.</li>'}
</ul></details>`;
    return `<li class="guard-wait">
<p class="guard-fact basic">${by} tried to send to <code>${shown(w.value, MAX_DESTINATION)}</code>. Nothing was sent.</p>
<div class="adv"><code>${shown(w.value, MAX_DESTINATION)}</code> <span class="muted">${KIND_WORD[w.kind]}; tried ${w.tries === 1 ? 'once' : `${w.tries} times`}${tools > 1 ? ` through ${tools} tools` : ''}</span></div>
<dl class="guard-facts adv">
<dt>Who tried</dt><dd><ul class="guard-who">${who}</ul></dd>
<dt>Where to</dt><dd><code>${shown(w.value, MAX_DESTINATION)}</code></dd>
<dt>What it would send</dt><dd>Nothing was sent. Shrugbit does not keep a copy of what the AI tried to send, so it cannot show it here. If you are not sure what it was, keep it blocked.</dd>
</dl>
${passes.filter(p => p.value === w.value).map(passLine).join('')}
<div class="guard-choices"><div class="guard-choice"><button type="button" class="primary" data-action="guard-keep-blocked" data-value="${v}" data-server="${server}">Keep blocked</button> <span class="muted adv">Nothing is sent. Every send to this address stays held, any one-time pass for it is cancelled, and Guard asks again only if an AI tries it again.</span></div>
${tool ? `<div class="guard-choice"><button type="button" data-action="guard-allow-once" data-value="${v}" data-server="${server}" data-tool="${tool}">Allow once</button> <span class="muted adv">Lets one send go, ${byWords(first.server, first.tool)}, to this address, if the AI tries again in the next ${mins} minutes. It may carry any content that passes Shrugbit's checks: Iron Chest items, passwords, keys and card numbers are still stopped. Later sends are held again.</span></div>` : '<p class="muted guard-choice">Allow once is not offered here: the tool that tried has a name too long to show.</p>'}
${always}</div>
${explain}
</li>`;
  };
  return `<div class="card" id="waiting">
<h2>Waiting for your OK</h2>
<p class="hint basic">${waiting.length === 1 ? 'One address' : `${waiting.length} addresses`} an AI tried to send to. Nothing was sent. Keep blocked is the safe choice. ${perTool ? 'Each tool asks on its own.' : 'Approving the address for good lets every tool Guard protects send there.'} Approve only what you know is right.</p>
<p class="hint adv">${waiting.length === 1 ? 'One address' : `${waiting.length} addresses`} an AI tried to send to. Nothing was sent. Keep blocked is the safe choice: an AI tricked by a planted email asks to send to the stranger's address. ${perTool ? 'You keep approvals per tool, so each tool asks on its own.' : 'Always allow approves an address for every tool Guard protects: every send held to it can go when the AI asks again.'} Approve only what you know is right.</p>
<ul class="guard-dests">${waiting.map(row).join('')}</ul>
</div>${looseCard}`;
}

/** A chart whose sentence does not warn (usual, or still learning): the whole card is for the advanced view. Any other sentence is a warning and stays. */
const chartIsCalm = (c: GuardChart): boolean => c.status === 'usual' || c.status === 'learning';

/** Four weeks of Guard's protections as bars, with the person's usual range drawn once it is known. Counts only. */
function chartCard(c: GuardChart): string {
  // The drawing and the counts are for the advanced view; the sentence above them stays when it warns (see chartIsCalm).
  const W = 560, H = 120, pad = 18, n = c.days.length;
  const top = Math.max(4, ...c.days.map(d => d.total), Math.ceil(c.upper ?? 0));
  const y = (v: number) => H - pad - (v / top) * (H - 2 * pad);
  const bw = (W - 2 * pad) / n;
  const bars = c.days.map((d, i) => {
    const over = c.upper !== null && d.total > c.upper;
    const h = H - pad - y(d.total);
    return `<rect x="${(pad + i * bw + 1).toFixed(1)}" y="${y(d.total).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${Math.max(h, d.total ? 1 : 0).toFixed(1)}" class="${over ? 'gc-over' : 'gc-bar'}"><title>${esc(d.date)}: ${d.withheld} withheld, ${d.held} held, ${d.stopped} stopped</title></rect>`;
  }).join('');
  const line = (v: number | null, cls: string) => (v === null ? '' : `<line x1="${pad}" x2="${W - pad}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="${cls}"/>`);
  const week = c.days.slice(-7).reduce((a, d) => ({ withheld: a.withheld + d.withheld, held: a.held + d.held, stopped: a.stopped + d.stopped }), { withheld: 0, held: 0, stopped: 0 });
  return `<div class="card" id="chart" data-status="${c.status}">
<h2>Guard, day by day</h2>
<p${c.status === 'usual' || c.status === 'learning' ? '' : ' class="notice"'}>${esc(chartSentence(c))}</p>
<div class="gc-wrap adv"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Times Guard protected you each day, the last ${n} days">${line(c.mean, 'gc-mean')}${line(c.upper, 'gc-limit')}${bars}</svg></div>
<div class="adv"><p class="hint">Last 7 days: ${week.withheld} answer${week.withheld === 1 ? '' : 's'} with lines withheld, ${week.held} send${week.held === 1 ? '' : 's'} held for a new address, ${week.stopped} call${week.stopped === 1 ? '' : 's'} stopped.${c.mean !== null ? ' The dashed line is your usual day; the solid one, the most a usual day reaches.' : ''}</p></div>
</div>`;
}

/** The label of the one control that lets an app held for guessing continue: the held-call message quotes it (guard/guard-checks.ts). */
export const LET_IT_CONTINUE = 'Let it continue';

/** An app held for sending many different short numbers: what it means, and the one button that lets it continue (only the person's click clears it). */
function guessingCard(apps: NonNullable<GuardView['guessing']>, resets: NonNullable<GuardView['resets']> = []): string {
  if (!apps.length && !resets.length) return '';
  const resetRows = resets.map(r => `<li>guess budget reset for <b>${shown(r.server, 80)}</b> at ${when(r.at, false)} <span class="muted">(${r.by === 'command' ? 'from the command' : 'from this page'})</span></li>`).join('');
  const resetPart = resets.length ? `<p class="hint">Resets in the last ${RESET_SHOWN_DAYS} days. If you did not do one of these, something on this computer let an app guess again: find out what before you reset anything.</p><ul class="guess-resets">${resetRows}</ul>` : '';
  if (!apps.length) return `<div class="card" id="guess-resets"><h2>Guess budget resets</h2>${resetPart}</div>`;
  const rows = apps.map(a => `<li><b>${shown(a.server, 80)}</b> <span class="muted">${a.server === ALL_APPS ? 'every app\'s numbers counted together, so every app is held; ' : ''}held since ${when(a.since, false)}, numbers of ${esc(a.lengths.sort().join(', '))} digits</span> <button type="button" data-action="guard-reset-guesses" data-server="${encodeURIComponent(a.server)}">${LET_IT_CONTINUE}</button></li>`).join('');
  return `<div class="card" id="guessing"><h2><span class="pill pill-warn">Looks like guessing</span></h2>
<p class="basic">These apps sent many different short numbers, like guessing a PIN. Their calls are held and nothing was sent. Let it continue only if you know why: it then gets a fresh count.</p>
<p class="adv">These tool servers' apps have sent many different short numbers, the length of a number you keep in the Iron Chest. That is what guessing a PIN or a short code looks like, so Guard holds every call that carries such a number and tells the app a person must let it continue. Nothing was sent. Let it continue only if you know why it was sending numbers: letting it continue gives it a fresh count from that moment (the numbers it sent before are not counted again), and a guesser gets its first few guesses again.</p>
<ul>${rows}</ul>${resetPart}</div>`;
}

/** The label of the control that lets an app ask a held question again. */
export const LET_IT_ASK_AGAIN = 'Let it ask again';
/** The label of the control that lets one question carry many numbers for good. */
export const ALLOW_MANY_NUMBERS = 'Allow this question to carry many numbers';

/** Apps held for asking the same question with many different numbers: what it means, and the one button per question (only the person's click clears it). */
function probesCard(items: NonNullable<GuardView['probes']>): string {
  if (!items.length) return '';
  const rows = items.map(p => {
    const grant = carry(p.grant); const code = carry(p.code);
    const what = p.kind === 'secret'
      ? "Shrugbit's secret for these counts was lost or replaced since they were made, so it cannot trust them: every question that carries a number is held for every app until you let it start again"
      : p.kind === 'damaged'
        ? 'a count file is damaged, so the questions of one app that carry a number are held until you remove it and let that app start again'
        : p.kind === 'grant'
          ? `this app has sent ${p.fillings} different numbers in 30 days across its questions, so every question of it that carries a number is held (other questions are not)`
          : p.all
      ? 'so many different questions with numbers that every question of this app that carries a number is held'
      : `the question <code>${shown(p.shown.replace(/#/g, '(number)'), 80)}</code>, with ${p.fillings} different numbers`;
    const button = grant && code ? ` <button type="button" data-action="guard-release-probe" data-grant="${grant}" data-code="${code}">${LET_IT_ASK_AGAIN}</button>` : '';
    // A question that is expected to carry many numbers (an hourly question with the time in it, a calendar app): allowed for good, by the person.
    const allow = grant && code && !p.kind && !p.all ? ` <button type="button" data-action="guard-allow-probe" data-grant="${grant}" data-code="${code}">${ALLOW_MANY_NUMBERS}</button>` : '';
    return `<li><b>${shown(p.app, 80)}</b> <span class="muted">held since ${when(p.since, false)}: ${what}</span>${button}${allow}</li>`;
  }).join('');
  return `<div class="card" id="probing"><h2><span class="pill pill-warn">Asked the same thing with many numbers</span></h2>
<p class="basic">These apps asked one question again and again with a different number each time, like trying every PIN. That question is refused for them. Let it ask again only if you know why: it then gets a fresh count.</p>
<p class="adv">These apps asked the same question over and over with a different number each time (more than ${PROBE_K} in 30 days). That is what trying every PIN or code in turn looks like. Shrugbit now refuses that question for that app, and the app is told nothing more than it is told when anything is withheld, so it cannot learn whether a guess was close. Other questions and other apps are not affected. Let it ask again only if you know why the app needs those numbers: it then gets a fresh count.</p>
<ul>${rows}</ul></div>`;
}

function holdsCard(holds: GuardHold[], perTool = false, fold = false): string {
  const body = holds.length
    ? holds.map(h => `<div class="guard-hold"><div class="guard-hold-top">${h.at ? when(h.at, false) : '<span class="muted">time not recorded</span>'} <b>${shown(h.server || 'a tool server', MAX_SERVER)}</b> tried <code>${shown(h.tool || 'a tool', MAX_TOOL)}</code>, sending to:</div>
<ul class="guard-dests">${h.dests.map(d => destRow(h, d)).join('')}${h.more ? `<li class="muted">and ${h.more} more not shown here: run <code>shrugbit guard holds</code> in Terminal to see every address</li>` : ''}</ul></div>`).join('')
    : '<p class="muted">Nothing has been held. When Guard stops an AI from sending to a new address, it shows up here.</p>';
  return `<div class="card${fold ? ' adv' : ''}" id="held"${perTool ? '' : ' data-scope="everywhere"'}>
<h2>Sends Guard held</h2>
<p class="hint">Newest first. Nothing in these was sent. Approve an address only if you know it is right: an AI tricked by a planted email asks to send to the stranger's address, and approving it lets every later send there through. ${perTool ? 'An approval here covers the tool named above it.' : 'An approval here covers every tool Guard protects.'}</p>
${body}
</div>`;
}

function entryWords(e: string): string {
  if (e.startsWith('domain:')) return `anyone at <code>${shown(e.slice(7), Number.MAX_SAFE_INTEGER)}</code>`;
  const i = e.indexOf(':');
  const kind = e.slice(0, i) as keyof typeof KIND_WORD;
  return `<code>${shown(e.slice(i + 1), Number.MAX_SAFE_INTEGER)}</code>${KIND_WORD[kind] ? ` <span class="muted">${KIND_WORD[kind]}</span>` : ''}`;
}

function approvedCard(lists: ApprovedList[], everywhere?: ApprovedList, perTool = false, fold = false): string {
  const filled = lists.filter(l => l.damaged || l.destinations.length || l.domains.length);
  const entriesOf = (l: ApprovedList) => `<ul class="guard-dests">${[...l.destinations, ...l.domains.map(d => `domain:${d}`)].map(e => {
    const c = carry(e);
    return `<li>${entryWords(e)}${c ? ` <button type="button" class="link" data-action="guard-remove" data-list="${esc(l.id)}" data-entry="${c}">Remove</button>` : ''}</li>`;
  }).join('')}</ul>`;
  const all = everywhere && (everywhere.damaged || everywhere.destinations.length || everywhere.domains.length)
    ? `<h3>Every tool Guard protects</h3>${everywhere.damaged ? '<p class="bad">This list could not be read, so it approves nothing: each tool sends only to what its own list holds.</p>' : entriesOf(everywhere)}`
    : '';
  const body = filled.length || all ? all + filled.map(l => {
    if (l.damaged) return `<h3>${shown(l.name, MAX_SERVER)}</h3><p class="bad">This list could not be read, so every send through this tool is held.</p>`;
    return `<h3>${shown(l.name, MAX_SERVER)} only</h3>${entriesOf(l)}`;
  }).join('') : '<p class="muted">Nothing approved yet. A tool may send only to addresses you approve here.</p>';
  return `<div class="card${fold ? ' adv' : ''}" id="approved">
<h2>Approved addresses</h2>
<p class="hint">Removing one is always safe: the next send there is held again for you to look at.</p>
${body}
<label class="check guard-scope"><input type="checkbox" data-guard-per-tool${perTool ? ' checked' : ''}> Approve addresses one tool at a time. Off: an address you approve may be sent to through every tool Guard protects, so you are asked once.</label>
</div>`;
}

const names = (xs: string[]) => xs.map(x => `<code>${shown(x, MAX_SERVER)}</code>`).join(', ');

function planList(p: WrapPlan): string {
  const li: string[] = [];
  li.push(`<li data-plan="wrap">${p.wrap.length ? `Will be protected: ${names(p.wrap)}` : 'Nothing new to protect.'}</li>`);
  if (p.already.length) li.push(`<li data-plan="already">Already protected: ${names(p.already)}</li>`);
  if (p.remote.length) li.push(`<li data-plan="remote">Reached over the internet, so Guard cannot stand in front of them: ${names(p.remote)}</li>`);
  if (p.skipped.length) li.push(`<li data-plan="skipped">Left as they are (Shrugbit itself, or entries Guard does not recognise): ${names(p.skipped)}</li>`);
  return `<ul class="guard-plan">${li.join('')}</ul>`;
}

function appBlock(a: GuardApp, i: number): string {
  const app = carry(a.name) ?? '';
  const status = a.wrapped
    ? `Guard stands in front of this app's tools.${a.backup ? ` The copy from before is at <code>${shown(a.backup, 400)}</code>.` : ''}`
    : '';
  const body = a.error
    ? `<p class="bad">Shrugbit could not read this settings file (${shown(a.error, 200)}). Nothing will be changed.</p>`
    : planList(a.plan!);
  const canProtect = !a.error && !a.wrapped && a.plan!.wrap.length > 0;
  return `<div class="guard-app" id="app-${i}">
<h3>${shown(a.name, MAX_SERVER)}</h3>
<p class="hint adv">Settings file: <code>${shown(a.path, 400)}</code></p>
${body}
<div class="row"><button type="button" class="primary" data-action="guard-protect" data-app="${app}"${canProtect ? '' : ' disabled'}>Protect</button><button type="button" data-action="guard-undo" data-app="${app}"${a.wrapped ? '' : ' hidden'}>Undo</button></div>
<p class="guard-result" role="status">${status}</p>
</div>`;
}

function protectCard(v: GuardView): string {
  if (v.hosted) return `<div class="card" id="protect"><h2>Protect my desktop AI</h2><p class="muted">This Shrugbit runs on a server, so it cannot change the AI apps on your computer. Use the Shrugbit on that computer.</p></div>`;
  const body = v.apps.length ? v.apps.map(appBlock).join('') : '<p class="muted">Shrugbit did not find the settings of Claude Desktop or Cursor on this computer. Install one of them, open it once, then come back here to protect it.</p>';
  return `<div class="card" id="protect">
<h2>Protect my desktop AI</h2>
<p class="hint basic">Puts Guard in front of your AI app's tools. Undo puts the settings back. Then quit and reopen the app.</p>
<p class="hint adv">Puts Guard in front of every tool your AI app starts on this computer (mail, files, chat). Shrugbit keeps a copy of the settings file before changing it; Undo puts it back exactly. After either, quit and reopen the app so it starts its tools again.</p>
${body}
</div>`;
}

const STYLE = `<style>
.guard-hold { border-top: 1px solid var(--border); padding: 0.7rem 0; overflow-wrap: anywhere; }
.gc-wrap { overflow-x: auto; } .gc-wrap svg { width: 100%; max-width: 560px; height: auto; display: block; }
.gc-bar { fill: var(--accent); opacity: 0.75; } .gc-over { fill: var(--bad); }
.gc-mean { stroke: var(--fg3); stroke-dasharray: 4 3; stroke-width: 1; } .gc-limit { stroke: var(--fg3); stroke-width: 1; }
.guard-hold:first-of-type { border-top: none; }
.guard-dests { list-style: none; display: grid; gap: 0.45rem; margin: 0.4rem 0 0 0.2rem; overflow-wrap: anywhere; }
.guard-btns { margin-top: 0.3rem; }
.guard-wait { border-top: 1px solid var(--border); padding-top: 0.6rem; }
.guard-wait:first-child { border-top: none; padding-top: 0; }
.guard-facts { display: grid; grid-template-columns: max-content 1fr; gap: 0.25rem 0.8rem; margin: 0.5rem 0; font-size: var(--t-14); line-height: var(--lh-14); }
.guard-facts dt { color: var(--fg3); } .guard-facts dd { margin: 0; }
.guard-who { list-style: none; margin: 0; padding: 0; }
.guard-pass button { margin-left: 0.4rem; }
.guard-choice { margin-top: 0.45rem; font-size: var(--t-14); line-height: var(--lh-14); }
/* The simple view: the three choices in one row, the safe one first and filled, Allow once quiet, Always allow a text link. */
html:not(.adv) .guard-choices { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); margin-top: var(--s-3); }
html:not(.adv) .guard-choices > .guard-choice { display: contents; }
html:not(.adv) .guard-choices > p.guard-choice { display: block; flex-basis: 100%; }
.guard-choices button:not(.primary):not(.link) { border-color: var(--field-border); }
.guard-fact { margin: 0; overflow-wrap: anywhere; }
.guard-explain { margin-top: var(--s-3); }
@media (max-width: 520px) { .guard-facts { grid-template-columns: 1fr; } }
.guard-app { border-top: 1px solid var(--border); padding-top: 0.6rem; margin-top: 0.6rem; overflow-wrap: anywhere; }
.guard-app:first-of-type { border-top: none; }
.guard-plan { padding-left: 1.2rem; font-size: var(--t-14); line-height: var(--lh-14); margin: 0.3rem 0 0.6rem; }
.guard-result { font-size: var(--t-14); line-height: var(--lh-14); margin-top: 0.5rem; }
.guard-scope { display: block; margin-top: 0.8rem; font-size: var(--t-14); line-height: var(--lh-14); }
</style>`;

const SCRIPT = `
const dec = (s) => decodeURIComponent(s || '');
// The loosening buttons take the owner (control 282): with Touch ID on, the Mac asks for the finger itself; otherwise the server asks for the
// vault passphrase and this asks for it once, sends it with this one call, and keeps nothing (no storage, no variable outlives the call).
async function ownerApi(path, body) {
  try { return await api(path, body); }
  catch (err) {
    if (!/^passphrase must be text/.test(err.message)) throw err;
    let secret = prompt('Your vault passphrase (the one that opens Shrugbit), to confirm this is you.');
    if (!secret) throw new Error('Nothing was changed.');
    try { return await api(path, Object.assign({}, body, { secret })); } finally { secret = ''; }
  }
}
handlers['guard-approve'] = async (el) => {
  el.disabled = true;
  // For every tool, unless the person keeps approvals per tool (the card says which: data-scope).
  try { await ownerApi('/api/guard/approve', { server: dec(el.dataset.server), value: dec(el.dataset.value), domain: el.dataset.domain === '1', everywhere: !!el.closest('[data-scope="everywhere"]') }); location.reload(); }
  catch (err) { el.disabled = false; throw err; }
};
handlers['guard-reset-guesses'] = async (el) => {
  el.disabled = true;
  try { await ownerApi('/api/guard/reset-guesses', { server: dec(el.dataset.server) }); location.reload(); }
  catch (err) { el.disabled = false; throw err; }
};
handlers['guard-release-probe'] = async (el) => {
  el.disabled = true;
  try { await ownerApi('/api/guard/release-probe', { grant: dec(el.dataset.grant), code: dec(el.dataset.code) }); location.reload(); }
  catch (err) { el.disabled = false; throw err; }
};
handlers['guard-allow-probe'] = async (el) => {
  el.disabled = true;
  try { await ownerApi('/api/guard/allow-probe', { grant: dec(el.dataset.grant), code: dec(el.dataset.code) }); location.reload(); }
  catch (err) { el.disabled = false; throw err; }
};
handlers['guard-keep-blocked'] = async (el) => {
  el.disabled = true;
  try { await api('/api/guard/keep-blocked', { server: dec(el.dataset.server), value: dec(el.dataset.value) }); reloadSaying('Kept blocked. Nothing was sent.'); }
  catch (err) { el.disabled = false; throw err; }
};
handlers['guard-allow-once'] = async (el) => {
  el.disabled = true;
  try { const r = await ownerApi('/api/guard/allow-once', { server: dec(el.dataset.server), tool: dec(el.dataset.tool), value: dec(el.dataset.value) }); reloadSaying('Allowed once, for the next ' + r.minutes + ' minutes. Ask your AI to try again.'); }
  catch (err) { el.disabled = false; throw err; }
};
handlers['guard-cancel-once'] = async (el) => {
  el.disabled = true;
  try { await api('/api/guard/cancel-once', { value: dec(el.dataset.value) }); reloadSaying('The pass is cancelled. Sends there are held again.'); }
  catch (err) { el.disabled = false; throw err; }
};
handlers['guard-approve-everywhere'] = async (el) => {
  el.disabled = true;
  try { await ownerApi('/api/guard/approve', { server: dec(el.dataset.server), value: dec(el.dataset.value), everywhere: true }); location.reload(); }
  catch (err) { el.disabled = false; throw err; }
};
const perTool = document.querySelector('[data-guard-per-tool]');
if (perTool) perTool.addEventListener('change', async () => {
  try { await ownerApi('/api/guard/settings', { perTool: perTool.checked }); toast(perTool.checked ? 'Approvals now cover one tool at a time.' : 'Approvals now cover every tool Guard protects.'); setTimeout(() => location.reload(), 600); }
  catch (err) { perTool.checked = !perTool.checked; toast(err.message, true); }
});
handlers['guard-remove'] = async (el) => {
  el.disabled = true;
  try { await api('/api/guard/remove', { list: el.dataset.list, entry: dec(el.dataset.entry) }); location.reload(); }
  catch (err) { el.disabled = false; throw err; }
};
function planText(box, plan) {
  const ul = box.querySelector('.guard-plan');
  if (!ul || !plan) return;
  ul.textContent = '';
  const add = (label, xs) => { if (!xs.length) return; const li = document.createElement('li'); li.textContent = label + xs.join(', '); ul.appendChild(li); };
  if (!plan.wrap.length) { const li = document.createElement('li'); li.textContent = 'Nothing new to protect.'; ul.appendChild(li); } else add('Will be protected: ', plan.wrap);
  add('Already protected: ', plan.already);
  add('Reached over the internet, so Guard cannot stand in front of them: ', plan.remote);
  add('Left as they are (Shrugbit itself, or entries Guard does not recognise): ', plan.skipped);
}
handlers['guard-protect'] = async (el) => {
  const box = el.closest('.guard-app');
  const undo = box.querySelector('[data-action="guard-undo"]');
  const out = box.querySelector('.guard-result');
  el.disabled = true;
  try {
    const r = await api('/api/guard/protect', { app: dec(el.dataset.app) });
    out.textContent = r.message;
    planText(box, r.plan);
    undo.hidden = false;
  } catch (err) { el.disabled = false; out.textContent = err.message; throw err; }
};
handlers['guard-undo'] = async (el) => {
  const box = el.closest('.guard-app');
  const protect = box.querySelector('[data-action="guard-protect"]');
  const out = box.querySelector('.guard-result');
  el.disabled = true;
  try {
    const r = await api('/api/guard/undo', { app: dec(el.dataset.app) });
    out.textContent = r.message;
    planText(box, r.plan);
    el.hidden = true; el.disabled = false;
    protect.disabled = !(r.plan && r.plan.wrap.length);
  } catch (err) { el.disabled = false; out.textContent = err.message; throw err; }
};
`;

export function renderGuard(v: GuardView, nonce: string): string {
  // The simple view folds the history of holds and the approved lists behind "More". They stay drawn when they carry a warning
  // or the only way to act: a list that could not be read (everything is held), or, when approvals are kept per tool, the
  // addresses waiting, whose buttons are in the holds below (the waiting card sends the person there).
  const heldDamaged = v.holds.some(h => h.listDamaged);
  const foldHeld = !heldDamaged && !(v.perTool && (v.waiting ?? []).length > 0);
  const foldApproved = !(v.everywhere?.damaged) && !v.lists.some(l => l.damaged);
  const more: MoreItem[] = [];
  if (foldHeld) more.push({ label: 'Sends Guard held', reveal: '#held' });
  if (foldApproved) more.push({ label: 'Approved addresses and settings', reveal: '#approved' });
  const body = `${STYLE}
<h1>Guard</h1>
<p class="lead basic">Guard holds an AI's sends to new addresses until you approve.</p>
<p class="lead adv">Shrugbit Guard sits between your AI app and the tools it uses. When the AI tries to send something to an address you have not approved, Guard holds it and nothing is sent. Here you see what was held, approve only what is right, and put Guard in front of your desktop AI.</p>
${v.closed?.length ? `<p class="notice">Also held back in what tools send your AI, because you closed them: ${esc(v.closed.join(', '))}. Guard finds these by their words, so it can miss a line that names none. <a href="/profile#close-card">Change this</a>.</p>` : ''}
${guessingCard(v.guessing ?? [], v.resets ?? [])}
${probesCard(v.probes ?? [])}
${v.chart ? (chartIsCalm(v.chart) ? `<div class="adv" id="chart-part">${chartCard(v.chart)}</div>` : chartCard(v.chart)) : ''}
${(v.waiting ?? []).length + (v.guessing ?? []).length + (v.probes ?? []).length ? '' : `<div class="basic">${emptyState('Nothing waits for your OK.', 'When an AI tries to send to a new address, it is held here and nothing is sent.')}</div>`}
${waitingCard(v.waiting ?? [], !!v.perTool, v.passes ?? [])}
${holdsCard(v.holds, !!v.perTool, foldHeld)}
${approvedCard(v.lists, v.everywhere, !!v.perTool, foldApproved)}
${protectCard(v)}
${more.length ? `<div class="actions basic">${moreMenu(more)}</div>` : ''}`;
  return page({ title: 'Guard', tab: 'guard', body, script: SCRIPT, nonce });
}
