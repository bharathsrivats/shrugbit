// The Me page, from the persona walk of 2026-11-18 (a working note kept outside this repository):
//   D14: the page printed the vault's full path, with the computer's user name in it, in a line a person screenshots;
//   D8:  a quick double click on Add saved the note twice;
//   D13: Remove acted on one tap and its way back ("Put back") was at the foot of a long page; on a phone the note controls
//        were about 25 px high.
// The page script is run here as the page runs it, against small stand-ins for the browser (no DOM library is installed).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { renderMe } from '../src/ui/me.js';
import { addItem, listContext, listTrash } from '../src/context/vault.js';
import { createUiServer } from '../src/server.js';

const home = os.homedir();
const html = (vaultPath = path.join(home, '.shrugbit', 'context')) => renderMe([], [], vaultPath, 'n');

describe('D14: where the notes are, without the user name', () => {
  it('a vault in the home folder is shown from "~", and the home folder itself never appears', () => {
    const h = html();
    expect(h).toContain('<code>~/.shrugbit/context</code>');
    expect(h).not.toContain(home + '/');
  });
  it('a practice vault in a temporary folder is named in words, not by its path', () => {
    const tmp = path.join(os.tmpdir(), 'shrugbit-practice-x', 'context');
    const h = html(tmp);
    expect(h).toContain('in a temporary folder (this is a practice vault).</p>');
    expect(h).not.toContain(tmp);
  });
  // The gate round of 2026-11-19 keeps its temporary folder inside the home folder; the page said "~/Downloads/..." there.
  it('a temporary folder kept inside the home folder is still a temporary folder, and the home folder is not named', async () => {
    const { placeForPage } = await import('../src/ui/me.js');
    expect(placeForPage('/Users/x/work/tmp/s1/ctx', '/Users/x', '/Users/x/work/tmp')).toBe('a temporary folder (this is a practice vault)');
    expect(placeForPage('/Users/x/.shrugbit/context', '/Users/x', '/Users/x/work/tmp')).toBe('~/.shrugbit/context');
    // A temporary folder that is the home folder, or holds it, makes nothing temporary.
    expect(placeForPage('/Users/x/.shrugbit/context', '/Users/x', '/Users/x')).toBe('~/.shrugbit/context');
    expect(placeForPage('/Users/x/.shrugbit/context', '/Users/x', '/Users')).toBe('~/.shrugbit/context');
  });
});

/** The Me page's own script, from the rendered page: from its first line to the call that fills the Tidy card. */
function meScript(): string {
  const h = html();
  const starts = ['// One save per press', "document.getElementById('quick-add')"].map(a => h.indexOf(a)).filter(i => i >= 0);
  const start = Math.min(...starts);
  const end = h.indexOf('loadTidy();\n', start);
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  return h.slice(start, end);
}

type Listener = (e: unknown) => unknown;
function fakeEl(): Record<string, unknown> & { listeners: Record<string, Listener[]> } {
  const el: Record<string, unknown> & { listeners: Record<string, Listener[]> } = {
    listeners: {}, dataset: {}, style: {}, hidden: false, innerHTML: '', textContent: '', value: '', disabled: false,
    classList: { add() {}, remove() {} }, firstElementChild: { style: {} }, files: [],
    addEventListener(type: string, fn: Listener) { (el.listeners[type] ||= []).push(fn); },
    querySelector() { return null; }, focus() {}, click() {},
  };
  return el;
}
/** Runs the script with stand-ins; returns the calls made and the stand-ins to drive. */
function run(apiAnswer: (url: string) => unknown) {
  const els = new Map<string, ReturnType<typeof fakeEl>>();
  const document = { getElementById: (id: string) => { if (!els.has(id)) els.set(id, fakeEl()); return els.get(id)!; } };
  const calls: string[] = [];
  const api = (url: string) => { calls.push(url); return new Promise((res, rej) => setTimeout(() => { try { res(apiAnswer(url)); } catch (e) { rej(e); } }, 5)); };
  const handlers: Record<string, (el: unknown) => Promise<void>> = {};
  const location = { reloads: 0, reload() { location.reloads++; } };
  const esc = (s: unknown) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
  const toasts: string[] = [];
  const toast = (m: string) => { toasts.push(m); };
  // eslint-disable-next-line no-new-func
  new Function('document', 'api', 'toast', 'handlers', 'location', 'esc', meScript())(document, api, toast, handlers, location, esc);
  return { els, calls, handlers, location, toasts };
}
const tick = (ms = 30) => new Promise(r => setTimeout(r, ms));

describe('D8: one save per press', () => {
  it('two submits of Add in the same instant send one save', async () => {
    const t = run(() => ({ ok: true }));
    const form = { dataset: {} as Record<string, string>, kind: { value: 'note' }, text: { value: 'The dentist is on Thursday.' }, share: { value: 'personal' }, querySelector: () => ({ disabled: false }) };
    const submit = t.els.get('quick-add')!.listeners.submit[0];
    submit({ preventDefault() {}, target: form });
    submit({ preventDefault() {}, target: form });
    await tick();
    expect(t.calls.filter(c => c === '/api/me/add')).toHaveLength(1);
  });
  it('the same holds for Save paste', async () => {
    const t = run(() => ({ added: 1 }));
    const form = { dataset: {} as Record<string, string>, text: { value: 'a\nb' }, split: { checked: true }, share: { value: 'personal' }, querySelector: () => ({ disabled: false }) };
    const submit = t.els.get('paste')!.listeners.submit[0];
    submit({ preventDefault() {}, target: form });
    submit({ preventDefault() {}, target: form });
    await tick();
    expect(t.calls.filter(c => c === '/api/me/paste')).toHaveLength(1);
  });
  it('a save that fails gives the button back, so the person can try again', async () => {
    const t = run(() => { throw new Error('the folder cannot be written'); });
    const btn = { disabled: false };
    const form = { dataset: {} as Record<string, string>, kind: { value: 'note' }, text: { value: 'x' }, share: { value: 'personal' }, querySelector: () => btn };
    const submit = t.els.get('quick-add')!.listeners.submit[0];
    submit({ preventDefault() {}, target: form });
    await tick();
    expect(btn.disabled).toBe(false);
    submit({ preventDefault() {}, target: form });
    await tick();
    expect(t.calls.filter(c => c === '/api/me/add')).toHaveLength(2);
  });
});

describe('D13: Remove puts its way back where the note was', () => {
  it('the row becomes "Moved to the Trash" with Put back for that entry, and the page is not reloaded', async () => {
    const t = run(url => (url === '/api/me/trash' ? { ok: true, name: '2026-11-19T00-00-00-000Z-dentist.md' } : { items: [], trash: [] }));
    const li = { innerHTML: '<div>old row</div>', querySelector: () => ({ focus() {} }) };
    await t.handlers.trash({ dataset: { id: 'dentist' }, closest: () => li });
    expect(li.innerHTML).toContain('Moved to the Trash.');
    expect(li.innerHTML).toContain('data-action="untrash" data-name="2026-11-19T00-00-00-000Z-dentist.md"');
    expect(li.innerHTML).toContain('>Put back</button>');
    expect(t.location.reloads).toBe(0);
  });
  it('on a phone the note controls are at least 32 px high', () => {
    expect(html()).toMatch(/@media \(max-width: 600px\) \{ \.v-actions select, \.v-actions button \{ min-height: 32px; \}/);
  });
});

describe('D13: the server says which Trash entry to put back', () => {
  const made: string[] = [];
  const servers: http.Server[] = [];
  afterAll(() => { for (const s of servers) s.close(); for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
  const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  const post = (port: number, p: string, body: unknown) => new Promise<{ status: number; json: Record<string, unknown> }>((resolve, reject) => {
    const raw = JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: p, headers: { Host: `localhost:${port}`, Origin: `http://localhost:${port}`, 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(raw)) } },
      res => { let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, json: JSON.parse(t || '{}') })); });
    r.on('error', reject); r.write(raw); r.end();
  });
  it('Remove answers with the entry name, and Put back with that name restores the note', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-me-walk-')); made.push(root);
    const f = addItem({ kind: 'note', text: 'The dentist is on Thursday at ten.', share: 'personal' }, root);
    const port = await freePort();
    const s = createUiServer({ port, mcpPort: port + 1, root }); servers.push(s);
    await new Promise<void>(r => s.listen(port, '127.0.0.1', () => r()));
    const t = await post(port, '/api/me/trash', { id: f.id });
    expect(t.status).toBe(200);
    expect(typeof t.json.name).toBe('string');
    expect(listTrash(root).map(x => x.name)).toContain(t.json.name);
    expect(listContext(root).map(x => x.id)).not.toContain(f.id);
    const back = await post(port, '/api/trash/restore', { name: t.json.name });
    expect(back.status).toBe(200);
    expect(listContext(root).map(x => x.id)).toContain(f.id);
  });
});

describe('D14: the Ledger does not name a profile it cannot know about', async () => {
  const { sentCell } = await import('../src/ui/ledger.js');
  it('a reply longer than its notes is described as a reply in all, with no "approved profile"', () => {
    const cell = sentCell({ tokens: { delivered: 11, sent: 217 }, delivered: ['a', 'b'] });
    expect(cell).toBe('2 sentences of your notes, in a reply of 217 words in all');
    expect(cell).not.toMatch(/profile/i);
  });
  it('a reply made only of the notes still says how many words', () => {
    expect(sentCell({ tokens: { delivered: 11, sent: 11 }, delivered: ['a'] })).toBe('1 sentence of your notes (11 words)');
  });
});

describe('D14: the Claude Desktop quick path in words a first-time person knows', async () => {
  const { connectKit } = await import('../src/connect/kit.js');
  const desktop = connectKit({ mcpUrl: 'http://127.0.0.1:3457/mcp', token: 'sbt_x', projectDir: '/opt/shrugbit', home: '/tmp/h' }).find(k => k.id === 'claude-desktop')!;
  it('says what the download is and what the Keychain is, without "extension"', () => {
    expect(desktop.how).not.toMatch(/extension/i);
    expect(desktop.how).toContain('file for Claude Desktop');
    expect(desktop.how).toContain('Keychain, where your Mac keeps passwords');
  });
});

describe('D7: a note held for a piece of an Iron Chest value says why, and its lines stay dots', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-me-d7-'));
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
  const f = addItem({ kind: 'note', text: 'I like Corinthians a lot and we play on Sunday.', share: 'personal' }, root);
  const file = listContext(root).find(x => x.id === f.id)!;
  const counts = { total: 1, locked: 0, pending: 0, quarantined: 0, dropped: 0, secret: 1, chest: 1, ref: 'r1', masked: { title: 'Untitled note', body: '••••••••' } };
  const page = renderMe([file], [], root, 'n', new Map(), { running: false }, new Map([[file.id, counts]]));
  it('the row says the line is dots because it holds part of something in the Iron Chest, and that no app gets it', () => {
    expect(page).toContain('1 sentence shown as dots, and the title with it. It holds all or part of something you put in your Iron Chest, so no app, model or export ever gets it.');
  });
  it('the sentence itself is still not on the page', () => {
    expect(page).not.toContain('Corinthians');
  });
});
