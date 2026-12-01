// Suggestions are saved when a distill run ends and shown until the person adds or dismisses them. A value put into the
// Iron Chest after the run was still shown on the profile page inside a stale suggestion (walk-through, 2026-10-02:
// "Drives a Toyota Yaris" after "Toyota Yaris" went into the chest), although the page says nothing in the Iron Chest is
// ever suggested; saving it was refused, but it was offered, ticked, with the value on screen. And the boxes came ticked
// although the page says "Nothing goes into a box until you tick it".
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { addChestItem } from '../src/chest/chest.js';
import { readProposals, type Proposals } from '../src/distill/distill.js';
import { encryptVault, forgetRoot, writeText } from '../src/secure/vault-fs.js';
import { createUiServer } from '../src/server.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-distill-stale-'));
let server: http.Server;
let origin = '';
beforeAll(async () => {
  // The Iron Chest opens only on an encrypted vault.
  encryptVault(root, { keychain: false, passphrase: 'a long enough passphrase for this test' });
  const port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  origin = `http://127.0.0.1:${port}`;
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
});
afterAll(() => { server.close(); forgetRoot(root); fs.rmSync(root, { recursive: true, force: true }); });
const post = async (p: string, body: unknown) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }); return { status: r.status, text: await r.text() }; };

/** Suggestions as a run leaves them. */
function suggest(boxes: Proposals['boxes']): void {
  const n = boxes.reduce((a, b) => a + b.lines.length, 0);
  const p: Proposals = {
    v: 1, version: 'test', created: new Date().toISOString(), source: 'notes', models: { embed: 'test', writer: null },
    stats: { candidates: n, new: n, durable: n, routed: n, ms: 0, written: n }, boxes,
  };
  writeText(path.join(root, 'distill', 'proposals.json'), JSON.stringify(p));
}
const line = (id: string, text: string, from: string) => ({ id, text, from: [from], warnings: [] });

describe('suggestions saved before an Iron Chest item was added', () => {
  it('are not offered once the chest holds a value in them, in the line or in what it cites', async () => {
    // One about the car, one ordinary, and one whose cited sentence holds the car.
    suggest([
      { key: 'profile:about.md', label: 'About you', audience: 'every app', considered: 2, dropped: {}, lines: [line('car1', 'Drives a Toyota Yaris.', 'I drive a Toyota Yaris to work.'), line('run1', 'Runs on weekend mornings.', 'I run on Saturday and Sunday mornings.')] },
      { key: 'ai:claude', label: 'Claude', audience: 'one app', considered: 1, dropped: {}, lines: [line('cite1', 'Prefers short answers.', 'My car is the Toyota Yaris; keep answers short.')] },
    ]);
    expect(readProposals(root)?.boxes.flatMap(b => b.lines.map(l => l.id))).toEqual(['car1', 'run1', 'cite1']);
    addChestItem({ label: 'Car model', kind: 'text', value: 'Toyota Yaris' }, root);
    const listed = await post('/api/distill/list', {});
    expect(listed.status).toBe(200);
    expect(listed.text).not.toMatch(/Yaris/i);
    const p = JSON.parse(listed.text).proposals as Proposals;
    expect(p.boxes.flatMap(b => b.lines.map(l => l.id))).toEqual(['run1']);
    // Said, not hidden: the box tells the person the checks left a line out, and why.
    expect(p.boxes[0].dropped['Iron Chest']).toBe(1);
    expect(p.heldBack?.['Iron Chest']).toBe(2);
  });

  it('cannot be added by its id either', async () => {
    suggest([{ key: 'profile:about.md', label: 'About you', audience: 'every app', considered: 2, dropped: {}, lines: [line('st1', 'Lives on Heron Lane.', 'We moved to Heron Lane in May.'), line('tea1', 'Drinks green tea.', 'I drink green tea every afternoon.')] }]);
    addChestItem({ label: 'Street', kind: 'text', value: 'Heron Lane' }, root);
    const r = await post('/api/distill/apply', { box: 'profile:about.md', ids: ['st1'] });
    expect(r.status).toBe(400);
    expect(r.text).not.toMatch(/Heron/i);
    expect(JSON.parse(r.text).error).toBe('Those suggestions are no longer offered. Reload the page to see the current ones.');
  });
});

describe('the profile page', () => {
  it('offers suggestions unticked: nothing is added until the person ticks it', async () => {
    const page = await (await fetch(`${origin}/profile`)).text();
    expect(page).toContain('Nothing goes into a box until you tick it and press Add.');
    expect(page).toMatch(/<input type="checkbox" value="/);
    expect(page).not.toMatch(/<input type="checkbox" checked/);
  });
});
