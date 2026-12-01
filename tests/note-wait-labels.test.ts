// Why a sentence waits, in words that match (2026-10-09). The demo said "Done" over a memo whose lines all read "waiting to
// be sorted", though the sorter had filed them and only waited for the person's OK; a line the person chose to keep
// private read "waiting to be sorted" too. Three reasons, three labels, on the note page and on the Me page.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel, recordUser } from '../src/sentinel/state.js';
import { noteRef } from '../src/ui/ref.js';
import { createUiServer } from '../src/server.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-wait-labels-'));
fs.writeFileSync(path.join(root, 'practice-vault.json'), '{"v":1}\n'); // the demo and the tour run in a practice vault (2026-10-11)
let server: http.Server;
let origin = '';
let ref = '';
beforeAll(async () => {
  const port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  origin = `http://127.0.0.1:${port}`;
  const n = addItem({ kind: 'note', title: 'Saturday', text: 'Bake the banana bread.\nCall the plumber about the tap.\nWater the tomatoes.', share: 'personal' }, root);
  const spans = analyzeVault(root).find(a => a.file.id === n.id)!.spans;
  const at = (w: string) => spans.find(s => s.text.includes(w))!.key;
  // The sorter filed two lines by a hair; the person kept one of them private. The third has no decision yet.
  recordModel(root, n.id, ['banana', 'plumber'].map(w => ({ key: at(w), silo: 'interests' as never, sub: 'hobbies', flag: 'ok' as const, margin: 0.004, alts: ['interests/hobbies', 'shopping/orders'] })), { model: 'embed:test', prompt: 'embed-v1' });
  recordUser(root, n.id, at('plumber'), { hold: true });
  ref = noteRef(n.id, root);
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
});
afterAll(() => { server.close(); fs.rmSync(root, { recursive: true, force: true }); });
const page = async (p: string) => (await fetch(`${origin}${p}`)).text();

let lockedRef = '';
beforeAll(() => {
  const m = addItem({ kind: 'note', title: 'Pharmacy', text: 'Taking metformin 500mg twice a day.', share: 'personal' }, root);
  const key = analyzeVault(root).find(a => a.file.id === m.id)!.spans[0].key;
  recordModel(root, m.id, [{ key, silo: 'health' as never, sub: 'medication', flag: 'ok' as const, margin: 0.2, alts: ['health/medication', 'shopping/orders'] }], { model: 'embed:test', prompt: 'embed-v1' });
  lockedRef = noteRef(m.id, root);
});

describe('a secret line on the Me page', () => {
  it('shows as dots, title and preview alike, as on the note page', async () => {
    addItem({ kind: 'note', title: 'Home wifi: the password is plumbus-4417.', text: 'Home wifi: the password is plumbus-4417.\nThe router is in the hall cupboard.', share: 'personal' }, root);
    // What the page shows: its text, without tags and attributes. A note's id is still made from its title (a known limit:
    // it sits in the page's own code and is never sent to an app, which gets an opaque id).
    const shown = (await page('/me')).replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]*>/g, ' ');
    expect(shown).not.toContain('plumbus-4417');
    expect(shown).toContain('The router is in the hall cupboard.');
    expect(shown).toContain('Untitled note');
  });
});

describe('why a sentence waits', () => {
  it('a sorted sentence in a private area is counted as locked, not shareable', async () => {
    const html = await page(`/note/${encodeURIComponent(lockedRef)}`);
    expect(html).toContain('1 locked.');
    expect(html).not.toContain('1 shareable');
  });
  it('the note page says it for each line', async () => {
    const html = await page(`/note/${encodeURIComponent(ref)}`);
    expect(html).toContain('1 waiting for your OK, 1 kept private by you, 1 waiting to be sorted');
  });
  it('the Me page counts them apart', async () => {
    const html = await page('/me');
    expect(html).toContain('1 waiting for your OK');
    expect(html).toContain('1 kept private by you');
    expect(html).toContain('1 waiting to be sorted');
  });
});

// While sorting, the pages showed "Sorting sentence 0 of 38..." for minutes when the local AI was busy with another app (a
// shared model server holds two models; another app kept both, 2026-10-09). After 15 seconds with no progress they say why.
describe('sorting that makes no progress', () => {
  it('the demo page and the Me page say the local AI is busy or loading', async () => {
    for (const p of ['/demo', '/me']) expect(await page(p), p).toContain('Waiting for the local AI: another app may be using it, or it is still loading.');
  });
});
