/**
 * The Guard playground's controls. Everything a person types stays in this page's memory: nothing is stored (no cookies,
 * no storage) and nothing is sent. Text is only ever put on the page with textContent, never parsed as HTML. The page
 * opens no window, no dialog and no download, and never navigates, so it also works inside a sandboxed viewer.
 */
import type { Silo } from '../context/silo.js';
import type { ChestKind } from '../chest/match.js';
import { isUnreadable } from '../guard/destination-rules.js';
import { DEFAULT_ITEMS, DEMO_EMAIL, EXAMPLES, KINDS, SEND_EXAMPLES, SERVER, type Item } from './examples.js';
import { approve, check, chipFor, decideSend, emptyApproved, MAX_ITEMS, readList, whyFor, type CheckResult, type ListItem, type Run, type SendOutcome } from './logic.js';
import { CARD_SIZE, cardFor, cardText, drawCard } from './card.js';

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
/** The text shrug, shown to the person beside a refusal (display only; never part of what an app receives). */
function shrug(): HTMLElement {
  const s = el('span', 'shrug', '¯\\_(ツ)_/¯');
  s.setAttribute('role', 'img');
  s.setAttribute('aria-label', 'shrug');
  return s;
}

function button(text: string, cls: string, onClick: () => void): HTMLButtonElement {
  const b = el('button', cls, text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

const CHIP_TONE: Record<string, string> = { 'iron-chest': 'never', secret: 'locked', area: 'careful', instruction: 'locked', hidden: 'locked', media: 'careful', whole: 'locked' };
const ms = (n: number) => (n < 1 ? 'under 1 ms' : `${Math.round(n)} ms`);

export function startPage(): void {
  const items: Item[] = DEFAULT_ITEMS.map(i => ({ ...i }));
  const allow = new Set<Silo>();
  let approved = emptyApproved();
  let rows: ListItem[] = [];

  const input = $<HTMLTextAreaElement>('input');
  const itemsList = $('items');
  const summary = $('summary');
  const received = $('received');
  const exact = $('exact');
  const tool = $<HTMLInputElement>('send-tool');
  const to = $<HTMLInputElement>('send-to');
  const message = $<HTMLInputElement>('send-message');

  // A security policy is in force only from the document's head. Inside a viewer that puts this page in its own body, the
  // page's policy is ignored and the viewer's applies, which may allow connections (a viewer
  // policy in the head first made this check claim a block that was not there). So the page claims that nothing can be
  // sent only when a policy in the head blocks every connection, and otherwise says only what its code does.
  const blocked = [...document.querySelectorAll('head > meta[http-equiv="Content-Security-Policy"]')]
    .some(m => /(?:^|;)\s*connect-src\s+'none'\s*(?:;|$)/.test(m.getAttribute('content') ?? ''));
  const net = $('netstate');
  const showNet = () => {
    net.textContent = !navigator.onLine
      ? 'Your device is offline. Everything here still works.'
      : blocked
        ? 'Online or not, this page cannot send anything: its security rules block every connection.'
        : 'This page is shown inside a viewer, whose security rules apply here. The page itself sends nothing: it has no code that could.';
  };
  showNet();
  window.addEventListener('online', showNet);
  window.addEventListener('offline', showNet);

  // ---------- the never-share list ----------

  const problems = new Map<number, HTMLElement>();
  function renderItems(): void {
    problems.clear();
    const lis = items.map((item, i) => {
      const n = i + 1;
      const li = el('li', 'item');
      const num = el('span', 'num', String(n));
      const kind = el('select');
      kind.setAttribute('aria-label', `Kind of item ${n}`);
      for (const k of KINDS) { const o = el('option', undefined, k.label); o.value = k.kind; kind.append(o); }
      kind.value = item.kind;
      kind.addEventListener('change', () => { item.kind = kind.value as ChestKind; runAll(); });
      const value = el('input', 'value');
      value.type = 'text';
      value.value = item.value;
      value.setAttribute('aria-label', `Item ${n}`);
      value.setAttribute('autocomplete', 'off');
      value.setAttribute('spellcheck', 'false');
      value.setAttribute('autocapitalize', 'off');
      value.addEventListener('input', () => { item.value = value.value; later(); });
      const remove = button('Remove', 'btn small remove', () => { items.splice(i, 1); renderItems(); runAll(); });
      remove.setAttribute('aria-label', `Remove item ${n}`);
      const problem = el('p', 'problem');
      problem.hidden = true;
      problem.setAttribute('aria-live', 'polite');
      problems.set(n, problem);
      li.append(num, kind, remove, value, problem);
      return li;
    });
    itemsList.replaceChildren(...lis);
    $<HTMLButtonElement>('add-item').disabled = items.length >= MAX_ITEMS;
  }
  $('add-item').addEventListener('click', () => {
    if (items.length >= MAX_ITEMS) return;
    items.push({ kind: 'text', value: '' });
    renderItems();
    runAll();
  });

  for (const silo of ['health', 'money', 'beliefs'] as Silo[]) {
    const box = $<HTMLInputElement>(`allow-${silo}`);
    box.checked = false;
    box.addEventListener('change', () => { if (box.checked) allow.add(silo); else allow.delete(silo); runCheck(); });
  }

  // ---------- what the tool returns ----------

  const examples = [{ id: 'demo', label: 'The first email', text: DEMO_EMAIL, shows: 'The simulated email from Shrugbit\'s demo: a passport number, a prescription, a password and a planted instruction.' }, ...EXAMPLES];
  const exampleButtons: HTMLButtonElement[] = [];
  const note = $('example-note');
  const press = (id: string | null) => {
    for (const b of exampleButtons) b.setAttribute('aria-pressed', String(b.dataset.example === id));
    note.textContent = examples.find(e => e.id === id)?.shows ?? 'Your own text: Guard checks it the same way.';
  };
  for (const ex of examples) {
    const b = button(ex.label, '', () => { input.value = ex.text; press(ex.id); runCheck(); });
    b.dataset.example = ex.id;
    exampleButtons.push(b);
  }
  $('examples').replaceChildren(...exampleButtons);
  input.value = DEMO_EMAIL;
  press('demo');
  input.addEventListener('input', () => { press(null); later(); });

  // ---------- what the AI receives ----------

  function showRun(run: Run, i: number): Node {
    if (run.kept) return document.createTextNode(run.text);
    const span = el('span', 'cut');
    span.dataset.why = run.why;
    const chip = el('span', `chip ${CHIP_TONE[run.why] ?? 'locked'}`, chipFor(run));
    const noteText = el('span', 'note', run.note);
    const why = el('span', 'why-text', whyFor(run, rows));
    why.id = `why-${i}`;
    why.hidden = true;
    const toggle = button('Why', 'why-btn', () => {
      why.hidden = !why.hidden;
      toggle.setAttribute('aria-expanded', String(!why.hidden));
      toggle.textContent = why.hidden ? 'Why' : 'Hide';
    });
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-controls', why.id);
    span.append(chip, noteText, toggle, why);
    return span;
  }

  function showResult(r: CheckResult): void {
    const cuts = r.runs.filter(x => !x.kept).length;
    summary.className = r.unchanged ? 'summary clean' : 'summary';
    summary.textContent = !input.value.trim()
      ? 'Nothing to check yet: type or paste what a tool might return.'
      : r.refused ? `Refused whole. Checked in ${ms(r.ms)} on this device.`
        : r.unchanged ? `Nothing withheld: your AI receives this exactly as the tool sent it, byte for byte. Checked in ${ms(r.ms)} on this device.`
          : r.runs.some(x => !x.kept && x.why === 'whole') ? `The whole text was withheld. Checked in ${ms(r.ms)} on this device.`
            : `${cuts} of ${r.sentences} ${r.sentences === 1 ? 'sentence' : 'sentences'} withheld. Checked in ${ms(r.ms)} on this device.`;
    if (input.value.trim() && (r.refused || r.runs.some(x => !x.kept && x.why === 'whole'))) summary.append(' ', shrug());
    received.replaceChildren(...r.runs.map(showRun));
    exact.textContent = r.received;
  }

  function showStatus(): void {
    for (const r of rows) {
      const p = problems.get(r.number);
      if (!p) continue;
      p.textContent = r.problem ?? '';
      p.hidden = !r.problem;
    }
  }

  function runCheck(): void {
    try {
      const list = readList(items);
      rows = list.rows;
      showStatus();
      const r = check(input.value, list.needles, [...allow]);
      lastCheck = r;
      showResult(r);
    } catch {
      // Fail closed: if the check cannot run, nothing is shown as passing.
      lastCheck = null;
      summary.className = 'summary';
      summary.textContent = 'Something went wrong while checking. Nothing is shown as passing, and nothing was sent anywhere.';
      received.replaceChildren();
      exact.textContent = '';
    }
    drawCardNow();
  }

  // ---------- the shareable card: counts only, drawn on this device ----------

  let lastCheck: CheckResult | null = null;
  let lastSend: SendOutcome | null = null;
  const cardCanvas = $<HTMLCanvasElement>('card-canvas');
  const cardNote = $('card-note');
  const countsText = $<HTMLTextAreaElement>('counts-text');
  // A canvas that cannot draw (an old browser, a test without one) leaves the picture blank; the counts can still be copied.
  const context = (): CanvasRenderingContext2D | null => {
    try { return typeof cardCanvas.getContext === 'function' ? cardCanvas.getContext('2d') : null; } catch { return null; }
  };
  function drawCardNow(): void {
    const g = context();
    if (!g) return;
    cardCanvas.width = CARD_SIZE.width;
    cardCanvas.height = CARD_SIZE.height;
    drawCard(g, cardFor(lastCheck, lastSend));
  }
  $('save-card').addEventListener('click', () => {
    // The picture leaves the page only as a file the person saves; the address is the canvas's own data, nothing fetched.
    if (typeof cardCanvas.toDataURL !== 'function' || !context()) { cardNote.textContent = 'This browser cannot draw the card; copy the counts instead.'; return; }
    const a = el('a');
    a.href = cardCanvas.toDataURL('image/png');
    a.download = 'shrugbit-guard-playground.png';
    a.click();
    cardNote.textContent = 'Saved as a picture. It holds counts only.';
  });
  $('copy-counts').addEventListener('click', async () => {
    const text = cardText(cardFor(lastCheck, lastSend));
    try {
      const clip = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
      if (!clip || typeof clip.writeText !== 'function') throw new Error('no clipboard');
      await clip.writeText(text);
      cardNote.textContent = 'The counts are copied. They hold no words from the boxes.';
    } catch {
      countsText.hidden = false;
      countsText.value = text;
      countsText.select();
      cardNote.textContent = 'This browser blocked copying: the counts are selected below, copy them with your keyboard.';
    }
  });

  // ---------- what the agent sends ----------

  const sendButtons: HTMLButtonElement[] = [];
  const pressSend = (id: string | null) => { for (const b of sendButtons) b.setAttribute('aria-pressed', String(b.dataset.example === id)); };
  for (const ex of SEND_EXAMPLES) {
    const b = button(ex.label, '', () => { tool.value = ex.call.tool; to.value = ex.call.to; message.value = ex.call.message; pressSend(ex.id); runSend(); });
    b.dataset.example = ex.id;
    sendButtons.push(b);
  }
  $('send-examples').replaceChildren(...sendButtons);
  tool.value = SEND_EXAMPLES[0].call.tool;
  to.value = SEND_EXAMPLES[0].call.to;
  message.value = SEND_EXAMPLES[0].call.message;
  pressSend(SEND_EXAMPLES[0].id);
  for (const f of [tool, to, message]) f.addEventListener('input', () => { pressSend(null); runSend(); });

  const result = $('send-result');
  function runSend(): void {
    const head = el('div', 'head');
    const parts: Node[] = [head];
    try {
      const d = decideSend({ tool: tool.value, to: to.value, message: message.value }, readList(items).needles, approved);
      lastSend = d;
      if (d.outcome === 'stopped') {
        head.append(el('span', 'chip locked', 'Stopped'), document.createTextNode(d.why === 'chest' ? 'Never-share list' : 'A password, key, card or ID number'));
        parts.push(el('p', undefined, d.why === 'chest'
          ? 'The message holds an item from your never-share list. Guard stops it, wherever it is going, and tells your AI app:'
          : 'The message holds a password, key, card or ID number. Guard stops it even to an approved address, and tells your AI app:'));
        parts.push(el('blockquote', 'stop', d.message));
      } else if (d.outcome === 'held') {
        const canApprove = d.unknown.filter(u => !isUnreadable(u.value));
        const unread = canApprove.length < d.unknown.length;
        head.append(el('span', 'chip careful', 'Held'), document.createTextNode(unread ? 'Cannot read where it goes' : 'A new address'));
        parts.push(el('p', undefined, unread ? 'Guard cannot read where this call goes, so it holds it, sends nothing, and tells your AI app:' : `It would send to an address you have not approved for ${SERVER}. Guard holds it, sends nothing, and tells your AI app:`));
        parts.push(el('blockquote', undefined, d.message));
        const row = el('div', 'row');
        for (const u of canApprove) row.append(button(`Approve ${u.value}`, 'btn small primary', () => { approved = approve(approved, [u]); renderApproved(); runSend(); }));
        parts.push(row, el('p', undefined, unread ? 'What Guard cannot read is not an address, so there is nothing to approve for it.' : 'Approve it only if you meant to send there. An address that arrives in an email never becomes approved by itself.'));
      } else if (d.outcome === 'sent') {
        head.append(el('span', 'chip open', 'Passes'), document.createTextNode(d.destinations.length ? 'Approved address' : 'No address in it'));
        parts.push(el('p', undefined, d.destinations.length
          ? `Every address in it is approved for ${SERVER} (${d.destinations.map(x => x.value).join(', ')}), so Guard lets the call through.`
          : 'It names no address, so there is nothing to approve, and Guard lets the call through.'));
        parts.push(el('p', undefined, 'This page sends nothing: it only shows what Guard would decide.'));
      } else {
        head.append(el('span', 'chip open', 'Passes'), document.createTextNode('Only reads'));
        parts.push(el('p', undefined, `"${tool.value.slice(0, 80)}" only reads, so Guard does not hold it. What it finds still comes back through the check above.`));
      }
    } catch {
      lastSend = null;
      head.append(el('span', 'chip locked', 'Not checked'));
      parts.push(el('p', undefined, 'Something went wrong while checking. Guard would refuse this call, and nothing was sent anywhere.'));
    }
    result.replaceChildren(...parts);
    drawCardNow();
  }

  const approvedList = $('approved');
  function renderApproved(): void {
    if (!approved.destinations.length) { approvedList.replaceChildren(el('li', 'none', 'None yet.')); return; }
    approvedList.replaceChildren(...approved.destinations.map(k => {
      const li = el('li');
      const shown = k.replace(/^(?:email|phone|web):/, '');
      const remove = button('Remove', 'btn small', () => {
        approved = { ...approved, destinations: approved.destinations.filter(x => x !== k) };
        renderApproved();
        runSend();
      });
      remove.setAttribute('aria-label', `Remove ${shown} from the approved addresses`);
      li.append(el('span', undefined, shown), remove);
      return li;
    }));
  }

  // ---------- timing ----------

  // Typing re-checks a moment after the last key, not on every key.
  let timer: ReturnType<typeof setTimeout> | null = null;
  function later(): void {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; runAll(); }, 120);
  }
  function runAll(): void { runCheck(); runSend(); }

  renderItems();
  renderApproved();
  runAll();
}
