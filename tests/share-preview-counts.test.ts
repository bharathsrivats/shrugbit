// The Share page counted notes marked shareable at the top (7) and then showed a file of 5 items with "Left out: 0 private,
// 0 unreviewed": the preview counted private and unreviewed notes only among notes that had reached the file, and a note
// held back before that (private, or every sentence locked or waiting) was in no count at all. Now the receipt accounts for
// every note, and the page says what it counts: notes at the top, and the held-back notes by reason in the preview.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { SUBS } from '../src/context/silo.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { composeExport } from '../src/sentinel/policy.js';
import { closedAreas } from '../src/context/closed.js';
import { createUiServer } from '../src/server.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-share-counts-'));
fs.writeFileSync(path.join(root, 'practice-vault.json'), '{"v":1}\n');
const GOOD = 'Planted share line: the team meets on Tuesdays in the long room.';
const GOOD2 = 'Planted share line two: the release notes are written on Fridays.';
const WAITING = 'Planted waiting line: lunch is usually around noon.';
const LOCKED = 'Planted locked line: my doctor adjusted my medication last week.';
const PRIVATE = 'Planted private line: the garage code is on the blue card.';
let server: http.Server; let base = '';
beforeAll(async () => {
  addItem({ kind: 'note', title: 'Team days', text: GOOD, share: 'personal' }, root);
  addItem({ kind: 'note', title: 'Release notes', text: GOOD2, share: 'personal' }, root);
  addItem({ kind: 'note', title: 'Lunch', text: WAITING, share: 'personal' }, root);
  addItem({ kind: 'note', title: 'Health', text: LOCKED, share: 'personal' }, root);
  addItem({ kind: 'note', title: 'Garage', text: PRIVATE, share: 'private' }, root);
  for (const a of analyzeVault(root)) for (const s of a.spans) {
    if (s.text === GOOD || s.text === GOOD2) recordUser(root, a.file.id, s.key, { silo: 'work', sub: SUBS.work[0] });
    if (s.text === LOCKED) recordUser(root, a.file.id, s.key, { silo: 'health', sub: SUBS.health[0] });
  }
  const port = await new Promise<number>(res => { const t = net.createServer(); t.listen(0, '127.0.0.1', () => { const p = (t.address() as net.AddressInfo).port; t.close(() => res(p)); }); });
  base = `http://127.0.0.1:${port}`;
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
});
afterAll(() => { server?.close(); fs.rmSync(root, { recursive: true, force: true }); });

describe('the Share page preview accounts for every note', () => {
  it('the file holds the two sorted notes; the private note, the waiting note and the locked note are each counted as left out', () => {
    const { receipt, markdown } = composeExport(analyzeVault(root), 'shareable', { maxTokens: 4000, audience: 'a test', closed: closedAreas(root) });
    expect(markdown).toContain(GOOD);
    expect(markdown).not.toContain(PRIVATE);
    expect(markdown).not.toContain(LOCKED);
    expect(markdown).not.toContain(WAITING);
    expect(receipt.included.length).toBe(2);
    expect(receipt.excludedPrivate.length).toBe(1);
    expect(receipt.empty.length).toBe(2);
    // Every one of the five notes is somewhere in the receipt, once.
    const all = [...receipt.included.map(i => i.id), ...receipt.excludedPrivate, ...receipt.excludedUnreviewed, ...receipt.excludedScope, ...receipt.empty, ...receipt.duplicates.map(d => d.id), ...receipt.overBudget];
    expect(all.length).toBe(5);
    expect(new Set(all).size).toBe(5);
  });
  it('the route returns the same accounting, and the file text is unchanged by it', async () => {
    const r = await fetch(`${base}/api/export/preview`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ preset: 'shareable', budget: 4000, audience: 'a test' }) });
    expect(r.status).toBe(200);
    const j = await r.json() as { markdown: string; receipt: { excludedPrivate: string[]; empty: string[] } };
    expect(j.receipt.excludedPrivate.length).toBe(1);
    expect(j.receipt.empty.length).toBe(2);
    expect(j.markdown).not.toContain(PRIVATE);
  });
  it('the page says what it counts: notes marked shareable at the top, and the held-back notes by reason in the preview', async () => {
    const html = await (await fetch(`${base}/share`, { headers: { Accept: 'text/html', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate' } })).text();
    expect(html).toMatch(/4 notes are marked shareable, 1 is private/);
    expect(html).not.toMatch(/items? (is|are) shareable/);
    expect(html).toContain('x.empty.length + x.excludedScope.length');
    expect(html).toMatch(/with every sentence held back by the checks or by this level/);
  });
});
