/**
 * "Save today's seal" on the practice playground (site/play): a card the visitor can keep, drawn on a canvas in the page and
 * saved as a PNG through a download link the page makes itself. Its numbers are only ones the session produced; a number
 * the session has no value for is left off; nothing is sent anywhere.
 *
 * (a) the card's numbers come from the session: the page is used like a person and the drawn card shows what happened;
 * (b) a field with no value is omitted, never filled in;
 * (c) the same checks on the rules of the card itself (the logic the page runs);
 * (d) the built page: the control, its label, no way to send anything, both theme palettes drawn from the page's own tokens.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import vm from 'node:vm';
import { PLAY_ARTIFACT_OUT, PLAY_PAGE_OUT } from '../scripts/build-play.js';
import type * as Logic from '../site/play/src/logic.js';
import { runPage, type FakePage } from './helpers/fake-dom.js';

const COPIES = [['index.html', PLAY_PAGE_OUT], ['artifact.html', PLAY_ARTIFACT_OUT]] as const;
const read = (f: string) => fs.readFileSync(f, 'utf8');
const script = (html: string) => [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)][0][2];
const localDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** Every line of text the card drew, in order. */
const drawn = (p: FakePage) => p.byId('seal-canvas').ctxCalls.filter(c => c.name === 'fillText').map(c => String(c.args[0]));
const fresh = (f = PLAY_PAGE_OUT, extra: Record<string, unknown> = {}) => { const h = read(f); return runPage(h, script(h), 'ShrugbitPlay', extra); };
const press = (p: FakePage) => { p.byId('seal-canvas').ctxCalls.length = 0; p.byId('seal-save').click(); };

describe('(a) the card shows what this session produced', () => {
  it.each(COPIES)('%s: a fresh page has sorted the made-up note and locked the passport, so the card shows those and nothing more', (_n, f) => {
    const p = fresh(f);
    press(p);
    const text = drawn(p);
    expect(text).toContain(localDate(new Date()));
    // The made-up note has 7 sentences; with only Work ticked, 2 reach the app and 5 are refused.
    expect(text).toContain('Sentences kept on this device');
    expect(text[text.indexOf('Sentences kept on this device') + 1]).toBe('7');
    expect(text[text.indexOf('Reads refused') + 1]).toBe('5');
    expect(text[text.indexOf('Iron Chest items that never left') + 1]).toBe('1');
    expect(text[text.indexOf('Disguised sends stopped') + 1]).toBe('6 of 6');
    // The visitor has not guessed or sent anything yet: those fields do not exist.
    expect(text.join('\n')).not.toMatch(/guess|Guess|email|Email/);
    expect(p.doc.downloads).toHaveLength(1);
    expect(p.doc.downloads[0].name).toBe(`shrugbit-seal-${localDate(new Date())}.png`);
    expect(p.touches).toEqual([]);
  });
  it('the numbers follow the session: ticking Health, guessing, sending and approving change the card', () => {
    const p = fresh();
    const health = p.byId('areas').all().find(e => e.getAttribute('data-area') === 'health')!;
    health.checked = true;
    health.dispatch('change');
    p.byId('guess-run').click();
    p.byId('send-run').click();          // held: a new address
    p.byId('send-approve').click();       // approved once
    p.byId('send-run').click();          // now sent
    press(p);
    const t = drawn(p);
    const at = (label: string) => t[t.indexOf(label) + 1];
    expect(at('Reads refused')).toBe('4');                 // health ticked: 3 reach the app, 4 are refused
    expect(at('Guesses stopped')).toBe('2 of 2');
    expect(at('Right and wrong guess got the same reply')).toBe('Yes');
    expect(at('Emails held for your approval')).toBe('1');
    expect(at('Emails let through after your approval')).toBe('1');
    expect(at('Addresses you approved')).toBe('1');
    const arias = p.byId('seal-canvas').getAttribute('aria-label') ?? '';
    expect(arias).toContain('Reads refused: 4');
    expect(arias).toContain('Guesses stopped: 2 of 2');
  });
  it('a changed locked value is counted again, and a made-up value that is too short is no longer claimed', () => {
    const p = fresh();
    const v = p.byId('lock-value');
    v.value = 'K9902114';
    v.dispatch('input');
    press(p);
    expect(drawn(p)).toContain('Iron Chest items that never left');
    v.value = 'ab1';
    v.dispatch('input');
    press(p);
    expect(drawn(p).join('\n')).not.toMatch(/Iron Chest|Disguised/);
  });
});

describe('(b) a field with no value is omitted', () => {
  it('with the note emptied there are no sentence fields; with nothing locked there are no chest fields', () => {
    const p = fresh();
    const note = p.byId('note');
    note.value = '';
    note.dispatch('input');
    press(p);
    const t = drawn(p).join('\n');
    expect(t).not.toMatch(/Sentences kept|Reads refused/);
    expect(t).toContain('Iron Chest items that never left');
  });
  it('with nothing at all to report no card is made, nothing is saved, and the page says so', () => {
    const p = fresh();
    const note = p.byId('note'); note.value = ''; note.dispatch('input');
    const v = p.byId('lock-value'); v.value = 'ab1'; v.dispatch('input');
    press(p);
    expect(p.doc.downloads).toEqual([]);
    expect(p.byId('seal-status').textContent).toMatch(/Nothing to put on a seal yet/);
    expect(p.byId('seal-canvas').hidden).toBe(true);
  });
});

describe('(c) the card rules', () => {
  const L = async () => (await import('../site/play/src/logic.js')) as typeof Logic;
  const full = { sentences: { total: 7, refused: 5 }, chest: { locked: true, held: 6, tried: 6 }, guesses: { stopped: 2, sent: 2, identical: true }, guard: { held: 1, stopped: 0, sent: 1, approved: 1 } };
  it('every field is omitted when its input is null, empty or unlocked; no input gives no fields', async () => {
    const { sealFields } = await L();
    expect(sealFields({ sentences: null, chest: null, guesses: null, guard: null })).toEqual([]);
    expect(sealFields({ sentences: { total: 0, refused: 0 }, chest: { locked: false, held: 0, tried: 0 }, guesses: null, guard: null })).toEqual([]);
    const ids = (i: Logic.SealInput) => sealFields(i).map(f => f.id);
    expect(ids({ ...full, guesses: null })).not.toContain('guesses');
    expect(ids({ ...full, guard: null })).not.toContain('held');
    expect(ids({ ...full, chest: null })).not.toContain('chest');
    expect(ids(full)).toEqual(expect.arrayContaining(['kept', 'refused', 'chest', 'disguises', 'guesses', 'same', 'held', 'sent', 'approved', 'checksum']));
  });
  it('the checksum is made from the numbers shown: same numbers same checksum, one number changed another checksum', async () => {
    const { sealFields } = await L();
    const sum = (i: typeof full) => sealFields(i).find(f => f.id === 'checksum')!.value;
    expect(sum(full)).toBe(sum(structuredClone(full)));
    expect(sum(full)).toMatch(/^[0-9a-f]{8}$/);
    expect(sum({ ...full, sentences: { total: 7, refused: 4 } })).not.toBe(sum(full));
  });
  it('the date is the local calendar date and the file name carries it', async () => {
    const { sealDate, sealFileName } = await L();
    expect(sealDate(new Date(2026, 10, 3, 23, 59))).toBe('2026-11-03');
    expect(sealFileName(new Date(2026, 0, 9, 0, 1))).toBe('shrugbit-seal-2026-01-09.png');
  });
});

describe('(d) the built page', () => {
  it.each(COPIES)('%s: a labelled button saves the card; a canvas with a text alternative shows it; nothing can send it', (_n, f) => {
    const html = read(f);
    expect(html).toMatch(/<button type="button" class="btn primary" id="seal-save"[^>]*>Save today's seal<\/button>/);
    expect(html).toMatch(/<canvas\b[^>]*id="seal-canvas"[^>]*role="img"/);
    expect(html).toContain('href="#seal"');
    const s = script(html);
    for (const api of ['navigator.share', 'navigator.sendBeacon', 'sendBeacon', 'fetch(', 'XMLHttpRequest', 'WebSocket', 'new Image', 'FontFace', 'toDataURL', 'document.fonts']) expect(s.includes(api), api).toBe(false);
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).not.toMatch(/—/);
  });
  it('the card takes its colours from the page\'s own tokens, so light and dark both work', () => {
    const palette = (paper: string) => ({ getComputedStyle: () => ({ getPropertyValue: (k: string) => ({ '--paper': paper, '--sheet': paper, '--ink': '#111111', '--ink-2': '#222222', '--ink-3': '#333333', '--rule': '#444444', '--accent': '#555555' } as Record<string, string>)[k] ?? '' }) });
    const first = (paper: string) => { const p = fresh(PLAY_PAGE_OUT, palette(paper)); press(p); return p.byId('seal-canvas').ctxCalls.find(c => c.name === 'fillRect')!.fillStyle; };
    expect(first('#eef1ee')).toBe('#eef1ee');
    expect(first('#0f1513')).toBe('#0f1513');
  });
  it('the page without a computed style still draws, in the house light colours', () => {
    const p = fresh();
    press(p);
    expect(p.byId('seal-canvas').ctxCalls.find(c => c.name === 'fillRect')!.fillStyle).toBe('#eef1ee');
  });
});
