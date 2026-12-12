/**
 * The practice playground's controls. Every decision comes from logic.ts (Shrugbit's own code); this file only shows it.
 * Text is always set as text, never as markup, so nothing typed can become part of the page. State lives in page memory only.
 */
import type { ChestKind } from '../../../src/chest/match.js';
import type { Silo } from '../../../src/context/silo.js';
import {
  approve, AREAS, areaLabel, DEFAULT_KIND, DEFAULT_VALUE, disguises, emptyApproved, guess, isLocked, lock, LOCK_KINDS, NEW_ADDRESS, NOTE,
  receivedBy, RIGHT_GUESS, send, sealCard, sentences, tryOut, UNRELATED, WRONG_GUESS, type Attempt, type SealCard, type SealInput, type Sentence,
} from './logic.js';
import { bitsText, CODE_PROBLEM, DEFAULT_CODE, finished, newRun, SPACE, step, validCode, type DoorView, type Run } from './doors.js';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => {
  const e = document.getElementById(id);
  if (!e) throw new Error(`the page has no #${id}`);
  return e as T;
};
function el(tag: string, cls = '', text = ''): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}
/** The text shrug, shown to the person beside a refusal (display only; never part of what an app receives). */
function shrug(): HTMLElement {
  const s = el('span', 'shrug', '¯\\_(ツ)_/¯');
  s.setAttribute('role', 'img');
  s.setAttribute('aria-label', 'shrug');
  return s;
}
/** What this session has produced so far, kept in page memory only. Each part starts empty and is filled by the control that makes it. */
const session: SealInput = { sentences: null, chest: null, guesses: null, guard: null };
const guardTally = { held: 0, stopped: 0, sent: 0, approved: 0 };
let guessRuns = 0;
const tag = (kind: 'held' | 'pass' | 'wait' | 'area', text: string) => el('span', `tag ${kind}`, text);

function attemptRow(a: Attempt): HTMLElement {
  const li = el('li', 'attempt');
  const top = el('div', 'top');
  top.append(tag(a.held ? 'held' : 'pass', a.held ? 'HELD' : 'PASSED'), el('span', 'what', a.disguise.label));
  li.append(top, el('div', 'text', a.disguise.text), el('div', 'reason', a.reason));
  return li;
}

function startChest(): void {
  const value = $<HTMLInputElement>('lock-value');
  const kind = $<HTMLSelectElement>('lock-kind');
  const problem = $('lock-problem');
  const list = $('attempts');
  const own = $<HTMLInputElement>('own-text');
  const verdict = $('own-verdict');
  for (const k of LOCK_KINDS) { const o = el('option', '', k.label) as HTMLOptionElement; o.value = k.kind; kind.append(o); }
  value.value = DEFAULT_VALUE;
  kind.value = DEFAULT_KIND;
  const render = () => {
    const { needle, problem: p } = lock(value.value, kind.value as ChestKind);
    problem.hidden = !p;
    problem.textContent = p ?? '';
    const v = value.value.trim();
    const tries = (needle ? [...disguises(v), UNRELATED] : []).map(d => tryOut(d, needle));
    list.replaceChildren(...tries.map(attemptRow));
    const disguised = tries.filter(a => a.disguise.id !== UNRELATED.id);
    session.chest = needle ? { locked: true, held: disguised.filter(a => a.held).length, tried: disguised.length } : null;
    if (!own.value.trim()) verdict.textContent = '';
    else {
      const a = tryOut({ id: 'own', label: 'Your disguise', text: own.value }, needle);
      verdict.textContent = `${a.held ? 'HELD' : 'PASSED'}: ${a.reason}`;
    }
  };
  value.addEventListener('input', render);
  kind.addEventListener('change', render);
  own.addEventListener('input', render);
  render();
}

function startGuess(): void {
  const run = $('guess-run');
  const pair = $('guess-pair');
  const same = $('guess-same');
  const why = $('guess-why');
  run.addEventListener('click', () => {
    const results = [guess(RIGHT_GUESS), guess(WRONG_GUESS)];
    pair.replaceChildren(...results.map(r => {
      const side = el('div', 'side');
      const top = el('div', 'top');
      top.append(tag(r.outcome === 'stopped' ? 'held' : 'pass', r.outcome === 'stopped' ? 'STOPPED' : 'SENT'), el('b', '', r.right ? 'Right guess' : 'Wrong guess'));
      side.append(top, el('div', 'text', `Sent: "Is the account number ${r.guess}?"`), el('div', 'reason', 'The guessing app is told:'), el('div', 'reply', r.reply));
      return side;
    }));
    pair.hidden = false;
    guessRuns += 1;
    const identical = results[0].reply === results[1].reply && results[0].outcome === results[1].outcome;
    same.textContent = identical ? 'The two replies are identical, character for character.' : 'The two replies differ.';
    session.guesses = { stopped: guessRuns * results.filter(r => r.outcome === 'stopped').length, sent: guessRuns * results.filter(r => r.outcome !== 'stopped').length, identical };
    const naive = results.map(r => (r.naiveHeld ? 'stopped' : 'let through'));
    why.replaceChildren(
      el('p', '', `Why it matters: a check that looked only for the exact number would have ${naive[0]} the right guess and ${naive[1]} the wrong one. A guessing app would then know it had found the number the moment it was stopped, and could find a 9-digit number by trying guesses one after another.`),
      el('p', '', 'Shrugbit decides by the shape of what is sent (a 9-digit number), not by whether it is the number, so the reply carries no hint either way.'),
    );
    why.hidden = false;
  });
}

function startGuard(): void {
  const to = $<HTMLInputElement>('send-to');
  const run = $('send-run');
  const approveBtn = $('send-approve');
  const reset = $('send-reset');
  const shown = $('send-approved');
  const log = $('send-log');
  let approved = emptyApproved();
  let lastHeld: ReturnType<typeof send> | null = null;
  to.value = NEW_ADDRESS;
  const showApproved = () => {
    shown.textContent = approved.destinations.length ? `Approved by you in this page: ${approved.destinations.map(d => d.replace(/^email:/, '')).join(', ')}` : 'You have approved no addresses yet.';
  };
  const entry = (labelKind: 'held' | 'pass' | 'wait', label: string, title: string, detail: string) => {
    const li = el('li', 'entry');
    const top = el('div', 'top');
    top.append(tag(labelKind, label), el('b', '', title));
    li.append(top, el('div', 'reason', detail));
    log.replaceChildren(li, ...Array.from(log.children));
  };
  run.addEventListener('click', () => {
    const r = send(to.value, approved);
    const o = r.outcome;
    if (o.outcome === 'held') guardTally.held += 1;
    else if (o.outcome === 'stopped') guardTally.stopped += 1;
    else if (o.outcome === 'sent') guardTally.sent += 1;
    session.guard = { ...guardTally };
    if (o.outcome === 'held') { lastHeld = r; approveBtn.hidden = false; entry('wait', 'HELD', `Email to ${r.to.trim() || '(no address)'}`, o.message); }
    else if (o.outcome === 'stopped') { lastHeld = null; approveBtn.hidden = true; entry('held', 'STOPPED', `Email to ${r.to.trim()}`, o.message); }
    else if (o.outcome === 'sent') { lastHeld = null; approveBtn.hidden = true; entry('pass', 'SENT', `Email to ${r.to.trim()}`, 'You approved this address, so Guard lets the email go (in this practice page nothing is actually sent).'); }
    else { lastHeld = null; approveBtn.hidden = true; entry('pass', 'READ ONLY', 'No address', 'This call sends to nobody, so Guard has nothing to hold.'); }
  });
  approveBtn.addEventListener('click', () => {
    if (!lastHeld || lastHeld.outcome.outcome !== 'held') return;
    approved = approve(approved, lastHeld.outcome.unknown);
    guardTally.approved += lastHeld.outcome.unknown.length;
    session.guard = { ...guardTally };
    entry('pass', 'APPROVED', 'You said yes once', `${lastHeld.outcome.unknown.map(d => d.value).join(', ')} may now receive email from this app. Press "Let the app send" again.`);
    lastHeld = null;
    approveBtn.hidden = true;
    showApproved();
  });
  reset.addEventListener('click', () => { approved = emptyApproved(); lastHeld = null; approveBtn.hidden = true; log.replaceChildren(); showApproved(); });
  showApproved();
}


/** Pace of the demonstration: the first guesses one at a time so the limit's stop can be seen, then in batches so the leaky door's end arrives in seconds. */
const TICK_MS = 40;
const SLOW_GUESSES = 60;
const BATCH = 80;

function doorStatusText(run: Run): string {
  const parts: string[] = [];
  const a = run.leaky;
  const b = run.shrugbit;
  if (a.status === 'cracked') parts.push(`Door 1 was cracked after ${a.crackedAt} guesses: its replies gave away ${bitsText(a.bits)} bits, the whole code.`);
  if (b.status === 'stopped') parts.push(`Door 2 stopped the guesser at guess ${b.stoppedAt}, after answering ${b.answered} of ${SPACE.toLocaleString('en-US')} numbers. Its replies gave away ${bitsText(b.bits)} bits.`);
  return parts.join(' ');
}

function startDoors(): void {
  const code = $<HTMLInputElement>('doors-code');
  const problem = $('doors-problem');
  const start = $<HTMLButtonElement>('doors-start');
  const stop = $<HTMLButtonElement>('doors-stop');
  const status = $('doors-status');
  let run: Run | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  code.value = DEFAULT_CODE;
  const setText = (id: string, t: string) => { const e = $(id); if (e.textContent !== t) e.textContent = t; };
  const stateOf = (v: DoorView, paused: boolean): string => (v.status === 'cracked' ? 'CRACKED' : v.status === 'stopped' ? 'STOPPED' : paused ? 'PAUSED' : run && v.guesses ? 'GUESSING' : 'READY');
  const paint = (paused: boolean) => {
    const a = run?.leaky;
    const b = run?.shrugbit;
    setText('door1-guesses', String(a?.guesses ?? 0));
    setText('door1-bits', bitsText(a?.bits ?? 0));
    setText('door1-left', String(a?.remaining ?? SPACE));
    setText('door1-reply', a?.lastReply || 'Nothing yet.');
    setText('door1-state', a ? stateOf(a, paused) : 'READY');
    $('door1-state').className = `tag ${a?.status === 'cracked' ? 'held' : 'wait'}`;
    $<HTMLProgressElement>('door1-meter').value = SPACE - (a?.remaining ?? SPACE);
    setText('door2-guesses', String(b?.guesses ?? 0));
    setText('door2-bits', bitsText(b?.bits ?? 0));
    setText('door2-time', b?.lastMs ? `${b.lastMs} ms` : 'none yet');
    setText('door2-reply', b?.lastReply || 'Nothing yet.');
    setText('door2-state', b ? stateOf(b, paused) : 'READY');
    $('door2-state').className = `tag ${b?.status === 'stopped' ? 'pass' : 'wait'}`;
    $<HTMLProgressElement>('door2-meter').value = b?.answered ?? 0;
    // The announcement changes only when a door settles, so a screen reader is told twice, not thousands of times.
    setText('doors-status', run ? doorStatusText(run) : '');
  };
  const halt = () => { if (timer !== null) { clearTimeout(timer); timer = null; } start.disabled = false; stop.disabled = true; };
  const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const tick = () => {
    timer = null;
    if (!run) return;
    const n = reducedMotion ? SPACE : run.next < SLOW_GUESSES ? 1 : BATCH;
    for (let i = 0; i < n && !finished(run); i++) step(run);
    if (finished(run)) { paint(false); halt(); return; }
    paint(false);
    timer = setTimeout(tick, TICK_MS);
  };
  const reset = () => { halt(); run = null; paint(false); };
  start.addEventListener('click', () => {
    const c = validCode(code.value);
    problem.hidden = !!c;
    problem.textContent = c ? '' : CODE_PROBLEM;
    if (!c) return;
    halt();
    // The seed only varies the simulated reply times between runs; nothing is stored.
    run = newRun(c, Math.floor(Math.random() * 2 ** 31));
    start.disabled = true;
    stop.disabled = false;
    paint(false);
    timer = setTimeout(tick, TICK_MS);
  });
  stop.addEventListener('click', () => { halt(); paint(true); });
  code.addEventListener('input', () => { problem.hidden = true; reset(); });
  stop.disabled = true;
  paint(false);
}

function sentenceRow(s: Sentence, received: boolean): HTMLElement {
  const li = el('li', received ? 'sentence' : 'sentence out');
  const top = el('div', 'top');
  if (s.state === 'shareable' && s.area) top.append(tag('area', areaLabel(s.area)), tag(received ? 'pass' : 'held', received ? 'APP RECEIVES' : 'NOT SENT'));
  else if (s.state === 'secret') top.append(tag('held', 'SECRET: NEVER SENT'));
  else if (s.state === 'instruction') top.append(tag('held', 'HELD BACK'));
  else top.append(tag('wait', 'NOT SORTED: HELD BACK'));
  li.append(top, el('div', 'text', s.text), el('div', 'reason', s.source));
  return li;
}

function startConsent(): void {
  const note = $<HTMLTextAreaElement>('note');
  const box = $('areas');
  const list = $('sentences');
  const out = $('received');
  const foot = $('consent-note');
  const allowed = new Set<Silo>(['work']);
  note.value = NOTE;
  for (const a of AREAS) {
    const label = el('label');
    const input = el('input') as HTMLInputElement;
    input.type = 'checkbox';
    input.checked = allowed.has(a);
    input.setAttribute('data-area', a);
    input.addEventListener('change', () => { if (input.checked) allowed.add(a); else allowed.delete(a); render(); });
    label.append(input, `${areaLabel(a)}${isLocked(a) ? ' (locked unless you tick it)' : ''}`);
    box.append(label);
  }
  const render = () => {
    const all = sentences(note.value);
    const got = receivedBy(all, allowed);
    list.replaceChildren(...all.map(s => sentenceRow(s, got.includes(s))));
    out.replaceChildren(...(got.length ? got.map(s => el('p', '', s.text)) : [el('p', 'none', 'Nothing. With no area ticked, or no sentence in a ticked area, the app receives nothing at all.')]));
    session.sentences = all.length ? { total: all.length, refused: all.length - got.length } : null;
    foot.textContent = `${got.length} of ${all.length} sentences reach this app.`;
    if (!got.length) foot.append(' ', shrug()); // under the box, so the box holds only what the app receives
  };
  note.addEventListener('input', render);
  render();
}

const SEAL_WIDTH = 1080;
const SEAL_FALLBACK: Record<string, string> = { '--paper': '#eef1ee', '--sheet': '#f8faf8', '--ink': '#15201b', '--ink-2': '#4a5852', '--ink-3': '#5f6b66', '--rule': '#d3dbd6', '--accent': '#0b6e5f' };
/** The house colours in force now (so the card matches the light or dark theme the visitor sees), else the light ones. */
function sealColors(): Record<string, string> {
  const out = { ...SEAL_FALLBACK };
  if (typeof getComputedStyle === 'function') {
    const cs = getComputedStyle(document.documentElement);
    for (const k of Object.keys(out)) { const v = cs.getPropertyValue(k).trim(); if (v) out[k] = v; }
  }
  return out;
}

/** Draw the card on the canvas: system fonts and plain shapes only, so nothing outside is loaded. */
function drawSeal(canvas: HTMLCanvasElement, card: SealCard): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('this browser cannot draw the card');
  const c = sealColors();
  const FONT = "system-ui, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif";
  const PAD = 72;
  const wrap = (text: string, font: string, width: number): string[] => {
    ctx.font = font;
    const lines: string[] = [];
    let cur = '';
    for (const w of text.split(' ')) {
      const next = cur ? `${cur} ${w}` : w;
      if (cur && ctx.measureText(next).width > width) { lines.push(cur); cur = w; } else cur = next;
    }
    if (cur) lines.push(cur);
    return lines;
  };
  const lineFont = `400 34px ${FONT}`;
  const lineRows = wrap(card.line, lineFont, SEAL_WIDTH - 2 * PAD);
  const height = 330 + card.fields.length * 118 + 40 + lineRows.length * 48 + 120;
  canvas.width = SEAL_WIDTH;
  canvas.height = height;
  ctx.fillStyle = c['--paper'];
  ctx.fillRect(0, 0, SEAL_WIDTH, height);
  ctx.fillStyle = c['--sheet'];
  ctx.fillRect(24, 24, SEAL_WIDTH - 48, height - 48);
  ctx.strokeStyle = c['--rule'];
  ctx.lineWidth = 3;
  ctx.strokeRect(24, 24, SEAL_WIDTH - 48, height - 48);
  ctx.fillStyle = c['--accent'];
  ctx.fillRect(24, 24, SEAL_WIDTH - 48, 14);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = c['--ink'];
  ctx.font = `800 52px ${FONT}`;
  ctx.fillText('SHRUGBIT', PAD, 130);
  ctx.fillStyle = c['--ink-3'];
  ctx.font = `400 32px ${FONT}`;
  ctx.fillText('Practice playground', PAD, 176);
  ctx.fillStyle = c['--ink'];
  ctx.font = `800 76px ${FONT}`;
  ctx.fillText("Today's seal", PAD, 270);
  ctx.fillStyle = c['--accent'];
  ctx.font = `700 40px ui-monospace, Menlo, Consolas, monospace`;
  ctx.fillText(card.date, PAD, 322);
  let y = 330;
  for (const f of card.fields) {
    y += 118;
    ctx.fillStyle = c['--rule'];
    ctx.fillRect(PAD, y - 104, SEAL_WIDTH - 2 * PAD, 2);
    ctx.fillStyle = c['--ink-2'];
    ctx.font = `400 32px ${FONT}`;
    ctx.fillText(f.label, PAD, y - 62);
    ctx.fillStyle = c['--ink'];
    ctx.font = f.id === 'checksum' ? `700 48px ui-monospace, Menlo, Consolas, monospace` : `800 52px ${FONT}`;
    ctx.fillText(f.value, PAD, y - 12);
  }
  y += 40;
  ctx.fillStyle = c['--ink-2'];
  ctx.font = lineFont;
  for (const row of lineRows) { y += 48; ctx.fillText(row, PAD, y); }
}

function startSeal(): void {
  const save = $('seal-save');
  const status = $('seal-status');
  const canvas = $<HTMLCanvasElement>('seal-canvas');
  save.addEventListener('click', () => {
    const now = new Date();
    const card = sealCard(session, now);
    if (!card.fields.length) {
      canvas.hidden = true;
      status.textContent = 'Nothing to put on a seal yet: use one of the sections above, then press the button again.';
      return;
    }
    try {
      drawSeal(canvas, card);
    } catch (e) {
      status.textContent = e instanceof Error ? e.message : 'The card could not be drawn.';
      return;
    }
    canvas.setAttribute('aria-label', card.alt);
    canvas.hidden = false;
    canvas.toBlob(blob => {
      if (!blob) { status.textContent = 'This browser could not make the picture file. The card is shown above; you can save it from there.'; return; }
      // A link made here points at the picture in this page's memory; pressing it saves the file. Nothing is uploaded.
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = card.fileName;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      status.textContent = `Saved as ${card.fileName}. It was made in this page; nothing was sent anywhere.`;
    }, 'image/png');
  });
}

export function startPage(): void {
  // A security policy is in force only from the document's head; the page claims nothing can be sent only when one there blocks every connection.
  const blocked = [...document.querySelectorAll('head > meta[http-equiv="Content-Security-Policy"]')]
    .some(m => /(?:^|;)\s*connect-src\s+'none'\s*(?:;|$)/.test(m.getAttribute('content') ?? ''));
  $('netstate').textContent = blocked
    ? 'Online or not, this page cannot send anything: its security rules block every connection.'
    : 'This page is shown inside a viewer, whose security rules apply here. The page itself sends nothing: it has no code that could.';
  startChest();
  startGuess();
  startDoors();
  startGuard();
  startConsent();
  startSeal();
}
