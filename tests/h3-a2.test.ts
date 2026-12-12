// Deleting a tag never widens what an app reads. A line ticked into the tag when it was made is pinned to the
// tag's bucket; with the tag gone the old code read it as the area's starter tag, which an app limited to that starter tag reads.
// Now those lines are kept private before the delete, the route says how many, and a pinned line whose tag is gone is never mapped
// to the starter tag (a tag deleted some other way too). Simulated notes, temporary vaults, loopback only.
import { describe, it, expect, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { compileWhitelist, createTag, deleteTag } from '../src/context/tags.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { spanGate } from '../src/sentinel/policy.js';
import { createGrant, loadGrants, updateGrantScope } from '../src/connect/grants.js';
import { createUiServer } from '../src/server.js';
import { freePort } from './helpers/ports.js';

process.env.CI = '1';
const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const fresh = (n: string) => { const r = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-h3a2-${n}-`)); roots.push(r); return r; };
let server: http.Server | null = null;
afterEach(() => { server?.close(); server = null; });

/** A family tag T, a line ticked into T when it was made (what /api/tags/create writes), and an app limited to the starter tag Family. */
function world(n: string) {
  const root = fresh(n);
  const t = createTag({ name: 'Cousins', description: 'My cousins and their news.', silo: 'family', examples: ['Cousin Ana visits in May.'] }, root);
  const text = 'Cousin Leo moved to Lisbon for work.';
  const id = addItem({ kind: 'note', title: 'Note', text, share: 'personal' }, root).id;
  const span = () => analyzeVault(root).find(a => a.file.id === id)!.spans.find(s => s.text === text)!;
  recordUser(root, id, span().key, { silo: 'family', sub: t.id });
  const { grant } = createGrant({ vendor: 'Family app', kinds: ['note'], shares: ['personal'] }, root);
  updateGrantScope(grant.id, compileWhitelist(['family'], root), root);
  const gate = () => spanGate(loadGrants(root).find(g => g.id === grant.id)!, span());
  return { root, t, span, gate };
}

describe('H3A-2: a deleted tag\'s ticked lines are held, never passed to the starter tag', () => {
  it('through the delete route: the app limited to the starter tag still cannot read the line, which is kept private, and the answer counts it', async () => {
    const w = world('route');
    expect(w.gate()).not.toBeNull();
    const port = await freePort();
    server = createUiServer({ port, mcpPort: port + 1, root: w.root, autoSweep: false });
    await new Promise<void>(r => server!.listen(port, '127.0.0.1', () => r()));
    const origin = `http://127.0.0.1:${port}`;
    const r = await fetch(`${origin}/api/tags/delete`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ id: w.t.id }) });
    expect(r.status).toBe(200);
    // A route that keeps less than it was sent now says so in a notice.
    expect(await r.json()).toEqual({ ok: true, held: 1, notice: expect.stringMatching(/kept private now, read by no app/) });
    expect(w.span().user?.hold).toBe(true);
    expect(w.gate()).not.toBeNull();
  });

  it('a tag removed by any other path (no hold written): the pinned line is not mapped to the starter tag', () => {
    const w = world('direct');
    expect(w.gate()).not.toBeNull();
    expect(deleteTag(w.t.id, w.root)).toBe(true);
    expect(w.span().tags ?? null).toBeNull();
    expect(w.gate()).not.toBeNull();
  });

  it('control: a line the person filed under the starter tag itself is still read by that app', () => {
    const w = world('control');
    const text = 'Sunday lunch at my sister\'s.';
    const id = addItem({ kind: 'note', title: 'Lunch', text, share: 'personal' }, w.root).id;
    const sp = () => analyzeVault(w.root).find(a => a.file.id === id)!.spans.find(s => s.text === text)!;
    recordUser(w.root, id, sp().key, { silo: 'family', sub: 'partner' });
    const g = loadGrants(w.root).find(x => x.vendor === 'Family app')!;
    expect(spanGate(g, sp())).toBeNull();
  });
});
