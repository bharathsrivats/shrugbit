// Control 292k: the Review page puts an unsure filing to the person only when an app given areas could read it once it is
// answered, or while no app is connected at all. With only apps given tags, the tag doubt decides. Asking less never sends more: the
// sentence waits for every app as before. Sample data only.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel } from '../src/sentinel/state.js';
import { spanGate } from '../src/sentinel/policy.js';
import { createGrant, loadGrants, updateGrantScope } from '../src/connect/grants.js';
import { compileWhitelist, createTag } from '../src/context/tags.js';
import { createUiServer } from '../src/server.js';
import { resetRateLimits } from '../src/connect/mcp.js';
import { freePort } from './helpers/ports.js';
import { strictOff } from './helpers/strict-off.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

async function listed(root: string, text: string): Promise<boolean> {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const ui = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
  try {
    const r = await fetch(`${origin}/api/review/list`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ limit: 100 }) });
    return ((await r.json()) as { items: Array<{ text: string }> }).items.some(x => x.text.includes(text));
  } finally { ui.close(); resetRateLimits(); }
}

function setup() {
  const root = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-area-apps-'))); roots.push(root);
  const boat = createTag({ name: 'Boat', description: 'Repairs and trips on the boat.', silo: 'interests', examples: ['Sanded the hull.'] }, root);
  const id = addItem({ kind: 'note', title: 'Saturday', text: 'Bought a new kettle for the kitchen.', share: 'personal' }, root).id;
  const s = analyzeVault(root).find(x => x.file.id === id)!.spans[0];
  recordModel(root, id, [{ key: s.key, silo: 'shopping', sub: 'wishlist', flag: 'ok', margin: 0.001, alts: ['shopping/wishlist', 'family/home'] }], { model: 'embed:test', prompt: 'embed-v1' });
  const app = (scope: Parameters<typeof updateGrantScope>[1]) => { const { grant } = createGrant({ vendor: 'App', kinds: ['note'], shares: ['personal'] }, root); updateGrantScope(grant.id, scope, root); return loadGrants(root).find(g => g.id === grant.id)!; };
  const span = () => analyzeVault(root).find(x => x.file.id === id)!.spans[0];
  return { root, boat: boat.id, app, span };
}

describe('control 292k: an unsure filing is asked about only for an app that could read it', () => {
  it('no app connected: it is listed, so the person can sort ahead', async () => {
    const m = setup();
    expect(m.span().areaUnsure).toBe(true);
    expect(await listed(m.root, 'new kettle')).toBe(true);
  });
  it('only an app given a tag the sentence is not guessed under: not listed, and it still waits for that app', async () => {
    const m = setup();
    const g = m.app(compileWhitelist([m.boat], m.root));
    expect(await listed(m.root, 'new kettle')).toBe(false);
    expect(spanGate(g, m.span())).not.toBeNull();
  });
  it('an app given the area it was filed in: listed', async () => {
    const m = setup();
    m.app(compileWhitelist([m.boat], m.root));
    m.app({ silos: ['shopping'] });
    expect(await listed(m.root, 'new kettle')).toBe(true);
  });
});
