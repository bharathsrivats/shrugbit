// What an app cannot read yet, by area, with one tap to add an everyday area (2026-11-19). Persona test D4 (2026-11-18): a
// parent's school and carpool lines sat in Family and home, which the everyday preset leaves out; the only hint was "13 in
// areas you did not allow", and the app got 1 of 6 planted facts. The Share page now lists, per app, the lines each missing
// everyday area holds, lets the person keep any line private, and adds the area only on the person's own tap. A locked area is
// never offered and the route refuses it; an area closed for every app is refused; "stop" takes an area away again.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { KINDS } from '../src/context/doc.js';
import { SUBS } from '../src/context/silo.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { spanGate } from '../src/sentinel/policy.js';
import { loadGrants, grantSilos } from '../src/connect/grants.js';
import { createUiServer } from '../src/server.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-area-offers-'));
fs.writeFileSync(path.join(root, 'practice-vault.json'), '{"v":1}\n');
const FAMILY = 'Planted family line: early release is every Wednesday at 1:10.';
const FAMILY2 = 'Planted family line two: Priya drives the carpool on Wednesdays.';
const WORK = 'Planted work line: my manager is Colby Reeves.';
const HEALTH = 'Planted health line: the pharmacy pickup is on the 3rd.';
let server: http.Server; let base = '';
const post = async (p: string, body: unknown) => { const r = await fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => null) as any }; };
const sharePage = async () => (await fetch(`${base}/share`)).text();
const gateOf = (text: string) => {
  const g = loadGrants(root).find(x => x.vendor === 'Claude')!;
  for (const a of analyzeVault(root)) for (const s of a.spans) if (s.text === text) return spanGate(g, s);
  throw new Error('line not found');
};
beforeAll(async () => {
  addItem({ kind: 'note', title: 'School', text: FAMILY, share: 'personal' }, root);
  addItem({ kind: 'note', title: 'Carpool', text: FAMILY2, share: 'personal' }, root);
  addItem({ kind: 'note', title: 'Work', text: WORK, share: 'personal' }, root);
  addItem({ kind: 'note', title: 'Pharmacy', text: HEALTH, share: 'personal' }, root);
  for (const a of analyzeVault(root)) for (const s of a.spans) {
    if (s.text === FAMILY || s.text === FAMILY2) recordUser(root, a.file.id, s.key, { silo: 'family', sub: SUBS.family[0] });
    if (s.text === WORK) recordUser(root, a.file.id, s.key, { silo: 'work', sub: SUBS.work[0] });
    if (s.text === HEALTH) recordUser(root, a.file.id, s.key, { silo: 'health', sub: SUBS.health[0] });
  }
  const port = await new Promise<number>(res => { const t = net.createServer(); t.listen(0, '127.0.0.1', () => { const p = (t.address() as net.AddressInfo).port; t.close(() => res(p)); }); });
  base = `http://127.0.0.1:${port}`;
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  // The everyday preset, as the Claude button makes it.
  const r = await post('/api/grants/create', { vendor: 'Claude', kinds: [...KINDS], shares: ['personal', 'public'], silos: ['style', 'interests', 'learning', 'work', 'other'], mode: 'read', days: 90, preset: 'assistant' });
  expect(r.status).toBe(200);
});
afterAll(() => { server?.close(); fs.rmSync(root, { recursive: true, force: true }); });

describe('the Share page says what each app cannot read, by area', () => {
  it('lists Family and home with its two lines and one button; never a locked area', async () => {
    const html = await sharePage();
    expect(html).toContain('What your apps cannot read yet');
    expect(html).toMatch(/Family and home: 2 lines<\/b> Claude cannot read now/);
    expect(html).toContain(FAMILY);
    expect(html).toContain(FAMILY2);
    expect(html).toMatch(/data-action="add-area"[^>]*data-silo="family"/);
    expect(html).not.toMatch(/data-action="add-area"[^>]*data-silo="(health|money|identity|beliefs)"/);
    expect(html).not.toContain(HEALTH);
    // The work line is already read, so it is not offered.
    expect(html).not.toContain(WORK);
  });
  it('a locked area is refused by the route, and nothing changes', async () => {
    const before = grantSilos(loadGrants(root).find(x => x.vendor === 'Claude')!);
    const id = loadGrants(root).find(x => x.vendor === 'Claude')!.id;
    for (const silo of ['health', 'money', 'identity', 'beliefs']) expect((await post('/api/grants/add-area', { id, silo })).status).toBe(400);
    expect(grantSilos(loadGrants(root).find(x => x.vendor === 'Claude')!)).toEqual(before);
    expect(gateOf(HEALTH)).toBe('silo');
  });
  it('a line kept private from the list is not released when the area is added', async () => {
    const html = await sharePage();
    const m = new RegExp(`${FAMILY2.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</span>[^]*?data-action="area-keep" data-file="([^"]+)" data-line="([^"]+)"`).exec(html);
    expect(m).toBeTruthy();
    expect((await post('/api/review/decide', { fileId: m![1], key: m![2], hold: true })).status).toBe(200);
    expect(gateOf(FAMILY)).toBe('silo');
    const id = loadGrants(root).find(x => x.vendor === 'Claude')!.id;
    const r = await post('/api/grants/add-area', { id, silo: 'family' });
    expect(r.status).toBe(200);
    expect(r.json.silos).toContain('family');
    // The app now reads the line the person let through, and not the one they kept private.
    expect(gateOf(FAMILY)).toBeNull();
    expect(gateOf(FAMILY2)).not.toBeNull();
    expect(gateOf(HEALTH)).toBe('silo');
    const after = await sharePage();
    expect(after).toMatch(/Reads now:[^]*?Family and home <button[^>]*data-action="remove-area"[^>]*data-silo="family"/);
  });
  it('"stop" takes the area away again', async () => {
    const id = loadGrants(root).find(x => x.vendor === 'Claude')!.id;
    expect((await post('/api/grants/remove-area', { id, silo: 'family' })).status).toBe(200);
    expect(gateOf(FAMILY)).toBe('silo');
  });
});
