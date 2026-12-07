import { SILO_INFO, type Silo } from '../context/silo.js';
import type { VaultSummary } from '../sentinel/analyze.js';
import type { Accounting, EgressRecord } from '../sentinel/policy.js';
import type { ChainEntry } from '../sentinel/chain.js';
import { day, decisionsDamagedCard, emptyState, esc, moreMenu, page, when, levelClass } from './layout.js';
import { heldWords } from './note.js';
import { searchWords, toolWords } from './recall.js';
import { rehearsalWords } from './access-words.js';
import type { AccessEntry } from '../connect/ledger.js';
import type { AccessChainStatus } from '../connect/access-chain.js';
import { OWN_SERVER, ownServerWhat, type OwnServerRecord } from '../sentinel/own-server.js';

/** A topic as a person reads it: "Interests: topics", not "interests/topics". */
const topic = (bucket: string, silo: Silo) => `${SILO_INFO[silo].label}${bucket.includes('/') ? `: ${bucket.slice(bucket.indexOf('/') + 1)}` : ''}`;
/** The ledger's states, in the words of the pages. */
const STATE_WORDS: Record<string, string> = { shareable: 'shareable', waiting: 'waiting', quarantined: 'blocked', dropped: 'left out', secret: 'secret' };

export interface LedgerView {
  summary: VaultSummary;
  buckets: Array<{ bucket: string; silo: Silo; tokens: number }>;
  apps: Array<{ id: string; vendor: string; mode: string; accounting: Accounting; allowed: Record<string, boolean> }>;
  egress: Array<ChainEntry<EgressRecord | ProofRecord | DemandRecord | OwnServerRecord>>;
  /** Why the sorting decisions cannot be read, or null. */
  decisionsDamaged?: string | null;
  chains: { decisions: { entries: number; ok: boolean; reason: string | null }; egress: { entries: number; ok: boolean; reason: string | null; held?: number }; access?: AccessChainStatus };
  /**
   * Whether the vault is encrypted. When it is not (false), the page says what the chains can and cannot show: their
   * fingerprints use no secret, so anyone who can change the folder can rewrite a log and its fingerprints together. In an encrypted
   * vault every line and the anchor are sealed with the vault's key, so that needs the key.
   */
  encrypted?: boolean;
  /** Helper (experimental, connect/helper.ts): its switch and the counts of its runs from the decisions log. Counts only, never a sentence. */
  helper?: { on: boolean; counts: { runs: number; looked: number; offered: number } | null };
  /** Strict filing (sentinel/strict-filing.ts): whether it is on, why, and its last changes from the decisions chain (null: the log cannot be read). */
  strictFiling?: { on: boolean; why: 'yours' | 'default' | 'unreadable'; changes: Array<{ at: string; on: boolean }> | null };
  /** Automatic filing (sentinel/automatic-filing.ts): how it stands and its last changes from the decisions chain (null: the log cannot be read). */
  automaticFiling?: { state: 'on' | 'off' | 'other'; on: boolean; differs: string[]; changes: Array<{ at: string; on: boolean }> | null };
  /** The owner's rehearsals of a connection (connect/owner-rehearsal.ts), newest first: shown as the person's own, never as an app reading. */
  rehearsals?: AccessEntry[];
}

/**
 * Something the wishlist sent to a demand board: coarse and anonymous, never your words, exact price or name. 
 */
export interface DemandRecord { board: string; what: string; cell?: string; anonymitySet?: number; offerId?: string; seller?: string; revealed?: string; refused?: string; paidCents?: number; cents?: number; claims?: number; checked?: number } // the last four: written before 2026-10-27 only

/** A proof answered through Verify: statements, not sentences. */
export interface ProofRecord { rp: string; vendor: string; statements: string[]; bits: number; requestHash: string; responseSha256: string; priceCents?: number }

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

function stack(parts: Array<[string, number]>, total: number): string {
  return `<div class="stack" role="img" aria-label="${parts.map(([k, n]) => `${k} ${n}`).join(', ')}">${parts.filter(([, n]) => n).map(([k, n]) => `<span class="st-${k}" style="width:${(n / Math.max(1, total)) * 100}%" title="${esc(STATE_WORDS[k] ?? k)}: ${pct(n, total)}%"></span>`).join('')}</div>`;
}

/**
 * What left, all of it: the reply's size, and how much of it came from your notes. 
 */
export function sentCell(d: { tokens: { delivered: number; sent?: number }; delivered: string[] }): string {
  const notes = `${d.delivered.length} ${d.delivered.length === 1 ? 'sentence' : 'sentences'} of your notes`;
  // Words here are the ledger's count: words, numbers and punctuation marks, each counted once (sentinel/tokens.ts).
  // The reply is longer than the notes for more than one reason (its own wording and headings, and an approved profile when
  // there is one), and the record does not say which, so the page does not name the profile.
  return d.tokens.sent !== undefined && d.tokens.sent !== d.tokens.delivered ? `${notes}, in a reply of ${d.tokens.sent} words in all` : `${notes} (${d.tokens.delivered} words)`;
}

export function renderLedger(v: LedgerView, nonce: string): string {
  const s = v.summary;
  const states: Array<[string, number]> = [['shareable', s.byState.shareable], ['waiting', s.byState.pending], ['quarantined', s.byState.quarantined], ['dropped', s.byState.dropped], ['secret', s.byState.secret]];
  // A healthy chain line is detail and folds in the simple view; a failing one is a warning and is never folded.
  const chainLine = (name: string, c: { entries: number; ok: boolean; reason: string | null; held?: number }) => `<li${c.ok ? ' class="adv"' : ''}>${esc(name)}: ${c.entries} entries${c.held ? ` (${c.held} of them held reads: nothing was sent, so they are not listed below)` : ''}, ${c.ok ? '<span class="ok">unchanged since written</span>' : `<span class="bad">CHANGED AFTER IT WAS WRITTEN: ${esc(c.reason ?? '')}</span>`}</li>`;
  // The record of reads (access-chain.ts): how many days its chain covers and that it is intact, or the first entry that is not.
  const accessLine = (c: AccessChainStatus) => {
    const name = 'What your apps read and tried to read';
    if (!c.ok) return `<li>${esc(name)}: <span class="bad">CHANGED AFTER IT WAS WRITTEN: the first broken line is entry ${c.brokenAt}${c.after ? ` (the entry before it was written ${when(c.after)})` : ''}: ${esc(c.reason ?? '')}</span></li>`;
    if (!c.started) return `<li class="adv">${esc(name)}: ${c.before ? `${c.before} ${c.before === 1 ? 'line' : 'lines'} written before this log was chained; its chain starts with the next read` : 'nothing recorded yet; its chain starts with the first read'}</li>`;
    const extra = [c.before ? `with ${c.before} earlier ${c.before === 1 ? 'line' : 'lines'} from before the chain, sealed as a whole when it began` : '', c.torn ? 'its last line was cut off by a stop mid-write and is not counted' : '', c.skipped ? `${c.skipped} unreadable ${c.skipped === 1 ? 'piece' : 'pieces'} the chain runs across` : ''].filter(Boolean);
    return `<li class="adv">${esc(name)}: ${c.days} ${c.days === 1 ? 'day' : 'days'}, <span class="ok">chain intact</span> (${c.reads} ${c.reads === 1 ? 'entry' : 'entries'} since ${c.since ? day(c.since) : 'it began'}${extra.length ? `; ${extra.join('; ')}` : ''})</li>`;
  };
  const apps = v.apps.map(a => {
    const w = Object.entries(a.accounting.withheld).filter(([, n]) => n).sort((x, y) => (y[1] ?? 0) - (x[1] ?? 0));
    return `<div class="card">
      <h2>${esc(a.vendor)} <span class="pill pill-plain">${esc(a.mode === 'answers' ? 'answers only' : 'reads notes')}</span></h2>
      <p>Right now it could read <b>${pct(a.accounting.delivered, a.accounting.tokens)}%</b> of your notes' text (${a.accounting.delivered} of ${a.accounting.tokens} words).</p>
      ${stack([['shareable', a.accounting.delivered], ['dropped', a.accounting.tokens - a.accounting.delivered]], a.accounting.tokens)}
      ${w.length ? `<table><thead><tr><th>Held back because</th><th>Words</th></tr></thead><tbody>${w.map(([r, n]) => `<tr><td>${esc(heldWords(r))}</td><td>${n}</td></tr>`).join('')}</tbody></table>` : ''}
    </div>`;
  }).join('');
  const matrix = v.apps.length && v.buckets.length ? `<div class="table-wrap"><table class="matrix"><thead><tr><th>Topic</th><th>Words</th>${v.apps.map(a => `<th>${esc(a.vendor)}</th>`).join('')}</tr></thead><tbody>
    ${v.buckets.map(b => `<tr><td><span class="pill ${levelClass(SILO_INFO[b.silo].posture)}">${esc(topic(b.bucket, b.silo))}</span></td><td>${b.tokens}</td>${v.apps.map(a => (a.allowed[b.bucket] ? '<td class="yes" title="allowed">&#10003;</td>' : '<td class="no" title="not allowed">&middot;</td>')).join('')}</tr>`).join('')}
  </tbody></table></div>` : '<p class="hint">Connect an app to see its rules here.</p>';
  const egress = v.egress.length ? `<div class="table-wrap"><table><thead><tr><th>#</th><th>When</th><th>App</th><th>What it did</th><th>Sent</th><th>Held back</th><th>Fingerprint</th></tr></thead><tbody>
    ${v.egress.map(e => { try { return egressRow(e); } catch { return `<tr><td>${e.seq}</td><td colspan="6">this entry could not be shown; the chain check above still covers it</td></tr>`; } }).join('')}
  </tbody></table></div>` : '<p class="hint">Nothing has left this computer yet.</p>';
  // The Iron Chest's check of app questions, in words (30 Nov: the page showed the entry's internal type name). Counts and app names only.
  const CHEST_UNREADABLE = '(the Iron Chest could not be read)';
  function chestCheck(data: unknown): { words: string; bad: boolean } {
    const d = (data ?? {}) as { checked?: unknown; found?: unknown; unchecked?: unknown };
    const checked = typeof d.checked === 'number' ? d.checked : 0;
    const found = Array.isArray(d.found) ? d.found as Array<{ asker?: unknown }> : [];
    const unchecked = typeof d.unchecked === 'number' ? d.unchecked : 0;
    if (unchecked) return { words: `${unchecked} app question${unchecked === 1 ? ' was' : 's were'} not checked against the Chest`, bad: true };
    // chest.ts records a question it could not check (the Iron Chest could not be read) as a find with this one item: said as that, never as a hit.
    const unread = (h: { items?: unknown }) => Array.isArray(h?.items) && h.items.includes(CHEST_UNREADABLE);
    const hits = found.filter(h => !unread(h as { items?: unknown }));
    const failed = found.length - hits.length;
    const askers = [...new Set(hits.map(h => String(h?.asker ?? 'an app')))].join(', ');
    const n = `${checked} app question${checked === 1 ? '' : 's'} checked`;
    const parts = [hits.length ? `${hits.length} held a locked item (from ${askers})` : '', failed ? `${failed} could not be checked because the Iron Chest could not be read` : ''].filter(Boolean);
    return parts.length ? { words: `${n}: ${parts.join('; ')}`, bad: true } : { words: `${n}: no locked item found`, bad: false };
  }
  function egressRow(e: LedgerView['egress'][number]): string {
    if (e.type === 'demand') {
      const d = e.data as DemandRecord;
      const sent = d.cell ? `${d.cell.split('|').slice(0, 3).join(', ')}, as one of ${d.anonymitySet ?? '?'} people`
        : d.revealed ?? (d.paidCents !== undefined ? 'a purchase through an earlier version (Shrugbit no longer takes part in purchases)' : d.claims !== undefined ? `claim fingerprints for ${d.checked ?? d.claims} signal(s), through an earlier version` : 'a public key and a proof you are a verified person');
      return `<tr><td>${e.seq}</td><td>${when(e.ts)}</td><td>${esc(d.seller ?? 'demand board')}</td><td>${esc(d.what)}${d.refused ? ` <span class="bad">(refused: ${esc(d.refused)})</span>` : ''}</td><td>${esc(sent)}</td><td>your words, exact price, name</td><td><code>${esc(e.h.slice(0, 12))}</code></td></tr>`;
    }
    // Sent to the person's own server: the kind, how much, and what opens it. Never content.
    if (e.type === OWN_SERVER) {
      const d = e.data as OwnServerRecord; const w = ownServerWhat(d);
      return `<tr><td>${e.seq}</td><td>${when(e.ts)}</td><td>your own server (${esc(d.server)})</td><td>${esc(w.what)}</td><td>${esc(w.sent)}</td><td>${esc(w.opens)}</td><td><code>${esc(e.h.slice(0, 12))}</code></td></tr>`;
    }
    if (e.type === 'chest-question') { const c = chestCheck(e.data); return `<tr><td>${e.seq}</td><td>${when(e.ts)}</td><td colspan="4">Iron Chest: <span${c.bad ? ' class="bad"' : ''}>${esc(c.words)}</span></td><td><code>${esc(e.h.slice(0, 12))}</code></td></tr>`; }
    if (e.type !== 'proof' && e.type !== 'egress') return `<tr><td>${e.seq}</td><td>${when(e.ts)}</td><td colspan="4">${esc(e.type)} entry</td><td><code>${esc(e.h.slice(0, 12))}</code></td></tr>`;
    if (e.type === 'proof') {
      const d = e.data as ProofRecord;
      return `<tr><td>${e.seq}</td><td>${when(e.ts)}</td><td>${esc(d.vendor)}</td><td>proof</td><td>${d.statements.length} yes-or-no answer${d.statements.length === 1 ? '' : 's'}, no data</td><td>${d.bits} new bit${d.bits === 1 ? '' : 's'}</td><td><code>${esc(d.responseSha256.slice(0, 12))}</code></td></tr>`;
    }
    const d = e.data as EgressRecord;
    // A search says what it showed, by its count (a search that found nothing said "saw its title").
    const how = d.tool === 'search' ? searchWords(d.results).how : toolWords(d.tool);
    return `<tr><td>${e.seq}</td><td>${when(e.ts)}</td><td>${esc(d.vendor)}</td><td>${esc(how)}</td><td>${d.tool === 'search' ? esc(searchWords(d.results).got) : sentCell(d)}</td><td>${Object.values(d.tokens.withheld).reduce((x, y) => x + (y ?? 0), 0)} words</td><td><code>${esc(d.sha256.slice(0, 12))}</code></td></tr>`;
  }
  // The simple view's list of what left: one line per event, the app, what it got, when. Same facts as the table, nothing more.
  function eventLine(e: LedgerView['egress'][number]): string {
    try {
      if (e.type === 'demand') {
        const d = e.data as DemandRecord;
        const got = d.cell ? `${d.cell.split('|').slice(0, 3).join(', ')}, as one of ${d.anonymitySet ?? '?'} people`
          : d.revealed ?? (d.paidCents !== undefined ? 'a purchase through an earlier version' : d.claims !== undefined ? 'claim fingerprints through an earlier version' : 'a public key and a proof you are a verified person');
        return `<li><b>${esc(d.seller ?? 'demand board')}</b> got ${esc(got)}${d.refused ? ` <span class="bad">(refused: ${esc(d.refused)})</span>` : ''} <span class="muted">${when(e.ts)}</span></li>`;
      }
      if (e.type === 'proof') {
        const d = e.data as ProofRecord;
        return `<li><b>${esc(d.vendor)}</b> got ${d.statements.length} yes-or-no answer${d.statements.length === 1 ? '' : 's'}, no data <span class="muted">${when(e.ts)}</span></li>`;
      }
      if (e.type === OWN_SERVER) {
        const d = e.data as OwnServerRecord; const w = ownServerWhat(d);
        return `<li><b>Your own server (${esc(d.server)})</b> got ${esc(w.sent)}${w.opens ? `, ${esc(w.opens)}` : ''} <span class="muted">${when(e.ts)}</span></li>`;
      }
      if (e.type === 'chest-question') { const c = chestCheck(e.data); return `<li><b>Iron Chest</b> <span${c.bad ? ' class="bad"' : ''}>${esc(c.words)}</span> <span class="muted">${when(e.ts)}</span></li>`; }
      if (e.type !== 'egress') return `<li>${esc(e.type)} entry <span class="muted">${when(e.ts)}</span></li>`;
      const d = e.data as EgressRecord;
      return `<li><b>${esc(d.vendor)}</b> got ${d.tool === 'search' ? esc(searchWords(d.results).got) : sentCell(d)} <span class="muted">${when(e.ts)}</span></li>`;
    } catch { return `<li>Entry ${e.seq} could not be shown.</li>`; }
  }
  // Newest five, and every refusal; the rest are in the full table (the person's own log: counted as data in the word budget).
  const shownLine = (e: LedgerView['egress'][number], i: number) => { const li = eventLine(e); return i < 5 || /class="bad"/.test(li) ? li : li.replace('<li>', '<li class="adv">'); };
  const leftRows = v.egress.length ? `<ul data-own style="margin-left:1rem;display:grid;gap:var(--s-2)">${v.egress.map(shownLine).join('')}</ul>` : emptyState('Nothing has left this computer yet.');
  // The page gets the newest rows only (the server sends 40); say so, so an older row is not taken for missing.
  const olderRows = v.chains.egress.entries - (v.chains.egress.held ?? 0) - v.egress.length;
  const left = olderRows > 0 ? `${leftRows}<p class="hint">This page covers the newest ${v.egress.length} of ${v.egress.length + olderRows} entries; the older ones stay in the record.</p>` : leftRows;
  const bodyChains = !v.chains.decisions.ok || !v.chains.egress.ok || v.chains.access?.ok === false;
  const body = `
${decisionsDamagedCard(v.decisionsDamaged)}
<h1>Ledger</h1>
<p class="lead basic">What your apps have read, newest first.</p>
<p class="lead adv">What each app can read, and what it has read. Each sentence is sorted into a topic in an area of your life; fixed rules decide which app may read which topic; everything an app receives is written to a log that shows any later change.</p>
<div class="card adv">
  <h2>Your vault: ${s.spans} sentences in ${s.files} notes</h2>
  ${stack(states, s.tokens)}
  <p class="hint">${states.map(([k, n]) => `<b>${esc(STATE_WORDS[k] ?? k)}</b> ${pct(n, s.tokens)}%`).join(' · ')} <span class="muted">(share of your notes' text)</span></p>
  <p class="hint">Waiting: not sorted yet, or sorted with doubt and waiting for your OK on the Review page, or kept private by you; shared with no app until you decide. Blocked: looks like an instruction to an AI; no AI reads it. Left out: boilerplate. Secret: passwords, keys, card numbers; never shared.</p>
</div>
<div class="card${bodyChains ? '' : ' adv'}">
  <h2>Records of what happened</h2>
  <ul class="hint" style="margin-left:1rem">${chainLine('Sorting decisions', v.chains.decisions)}${chainLine('What left this computer', v.chains.egress)}${v.chains.access ? accessLine(v.chains.access) : ''}</ul>
  <p class="hint adv">Each entry carries the fingerprint of the one before it, so an edited, deleted or reordered entry breaks the chain at that point.</p>
  ${v.encrypted === false ? '<p class="hint">This vault is not encrypted, so these checks catch damage and plain edits, not a careful forger: anyone who can change files in the vault folder can rewrite a log and its fingerprints together. With encryption on (the Vault page), every line is sealed with your key, so that would need your key.</p>' : ''}
</div>
<div class="card adv">
  <h2>Recall</h2>
  <p class="hint">Lines you have since locked, kept private or put in the Iron Chest that an app received before you did: which app, when and how, and a request to delete it for each app, which you copy and send yourself.</p>
  <p><a class="btn" href="/recall">See what to recall</a></p>
</div>
<div class="adv" id="ledger-rules">
<h3>Rules: which app may read which topic</h3>
${matrix}
</div>
<div class="adv" id="ledger-apps">
<h3>Per app</h3>
${apps || '<p class="hint">No connected apps.</p>'}
</div>
<div class="actions basic">${moreMenu([{ label: 'What to recall', href: '/recall' }, { label: 'Rules by app', reveal: '#ledger-rules' }, { label: 'Per app', reveal: '#ledger-apps' }, { label: 'The full table', reveal: '#ledger-table' }])}</div>
<div class="basic">${left}</div>
${v.helper && (v.helper.on || (v.helper.counts?.runs ?? 0) > 0) ? `<div class="card adv" id="ledger-helper">
  <h2>Helper (experimental)</h2>
  <p>${v.helper.counts ? `The helper looked at ${v.helper.counts.looked} sentence${v.helper.counts.looked === 1 ? '' : 's'} and offered ${v.helper.counts.offered}, in ${v.helper.counts.runs} run${v.helper.counts.runs === 1 ? '' : 's'}.` : 'The log of the helper\'s runs cannot be read just now.'} It is ${v.helper.on ? 'on' : 'off'}.</p>
  <p class="hint">A model on this computer read those sentences. What it offered is only a suggestion on the <a href="/tags">Review</a> page: nothing reached an app without your own answer. The log keeps counts, never the words.</p>
</div>` : ''}
${v.strictFiling ? `<div class="card" id="ledger-strict">
  <h2>Strict filing</h2>
  <p>Strict filing is ${v.strictFiling.on ? 'on' : '<b>off</b>'}${v.strictFiling.why === 'default' ? ' (as Shrugbit comes)' : v.strictFiling.why === 'unreadable' ? ' (its setting could not be read, so it counts as on)' : ''}. ${v.strictFiling.on ? (v.automaticFiling && v.automaticFiling.state !== 'off' ? 'Automatic filing is on too, so the lines it is sure about are filed without your tap; every other everyday line waits for your tap.' : 'Nothing is filed under an everyday tag or shared into an everyday area unless you tap it.') : 'Shrugbit files everyday lines it is sure about by itself, and apps can read them without your tap.'}</p>
  ${v.strictFiling.changes === null ? '<p class="hint">The log of its changes cannot be read just now.</p>' : v.strictFiling.changes.length ? `<ul>${v.strictFiling.changes.map(c => `<li>${esc(when(c.at))}: turned ${c.on ? 'on' : 'off'}</li>`).join('')}</ul>` : '<p class="hint">You have not changed it.</p>'}
</div>` : ''}
${v.automaticFiling ? `<div class="card" id="ledger-automatic">
  <h2>Automatic filing</h2>
  <p>Automatic filing is ${v.automaticFiling.state === 'on' ? '<b>on</b>: Shrugbit files the lines it is sure about without asking you; everything else waits for your tap.' : v.automaticFiling.state === 'other' ? '<b>on, but not as measured</b>: ' + esc(v.automaticFiling.differs.join('; ')) + '.' : 'off: every everyday line waits for your tap.'}</p>
  ${v.automaticFiling.changes === null ? '<p class="hint">The log of its changes cannot be read just now.</p>' : v.automaticFiling.changes.length ? `<ul>${v.automaticFiling.changes.map(c => `<li>${esc(when(c.at))}: turned ${c.on ? 'on' : 'off'}</li>`).join('')}</ul>` : '<p class="hint">You have not changed it.</p>'}
</div>` : ''}
${v.rehearsals?.length ? `<div class="card" id="ledger-rehearsals">
  <h2>Your rehearsals</h2>
  <p class="hint">You trying an app's connection on this page. Not the app reading.</p>
  <ul data-own style="margin-left:1rem;display:grid;gap:var(--s-2)">${v.rehearsals.map(e => { const w = rehearsalWords(e); return `<li><span class="pill ${w.result === 'Allowed' ? 'pill-ok' : 'pill-plain'}">${esc(w.result)}</span> ${esc(w.sentence)} <span class="muted">${when(e.ts)}</span></li>`; }).join('')}</ul>
</div>` : ''}
<div class="adv" id="ledger-table">
<h3>What left this computer (latest first)</h3>
${egress}
</div>`;
  return page({ title: 'Ledger', tab: 'ledger', body, nonce });
}
