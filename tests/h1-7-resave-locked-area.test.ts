// An app ticked for an everyday tag must not gain a locked area (health, money, identity, beliefs)
// when its row is saved again after that tag moved there. A save that would give an app a locked area it does not hold now takes
// the person's explicit yes for that area (lockedAreas), the same as ticking a locked tag fresh; without it nothing changes.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { createTag, setTagArea } from '../src/context/tags.js';
import { createGrant, grantSilos, loadGrants } from '../src/connect/grants.js';
import { createUiServer } from '../src/server.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { freePort } from './helpers/ports.js';
import { strictOff } from './helpers/strict-off.js';

describe('A re-saved app row never gains a locked area without the locked-area yes', () => {
  const root = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-h17-')));
  let origin = ''; let server: http.Server; let fake: FakeOllama;
  const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
  beforeAll(async () => {
    fake = await startFakeOllama();
    process.env.SHRUGBIT_OLLAMA_URL = fake.url;
    const port = await freePort();
    origin = `http://127.0.0.1:${port}`;
    server = createUiServer({ port, mcpPort: port + 1, root });
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  });
  afterAll(async () => { server.close(); await fake.close(); if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl; });
  const post = async (p: string, body: unknown) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
  const silosOf = (id: string) => grantSilos(loadGrants(root).find(g => g.id === id)!);

  it('Tick T (everyday), move T to Health, Save the row unchanged: refused, Health not given', async () => {
    const t = createTag({ name: 'Garden plot', description: 'the allotment and what grows there', silo: 'interests', examples: [] }, root);
    const { grant } = createGrant({ vendor: 'Garden app', kinds: ['note'], shares: ['personal'] }, root);
    expect((await post('/api/tags/app', { id: grant.id, tags: [t.id] })).status).toBe(200);
    expect(silosOf(grant.id)).not.toContain('health');
    setTagArea(t.id, 'health', root);
    const again = await post('/api/tags/app', { id: grant.id, tags: [t.id] });
    expect(again.status).toBe(409);
    expect(again.json.error).toMatch(/Health/);
    expect(again.json.error).toMatch(/Nothing was changed/);
    expect(silosOf(grant.id)).not.toContain('health');
    // A yes for a different locked area is not a yes for this one.
    expect((await post('/api/tags/app', { id: grant.id, tags: [t.id], lockedAreas: ['money'] })).status).toBe(409);
    expect(silosOf(grant.id)).not.toContain('health');
    // With the person's yes for Health, the save goes through and Health is given.
    const yes = await post('/api/tags/app', { id: grant.id, tags: [t.id], lockedAreas: ['health'] });
    expect(yes.status).toBe(200);
    expect(silosOf(grant.id)).toContain('health');
    // Saving again once Health is held asks nothing more.
    expect((await post('/api/tags/app', { id: grant.id, tags: [t.id] })).status).toBe(200);
  });

  it('ticking a locked tag fresh takes the same yes', async () => {
    const { grant } = createGrant({ vendor: 'Plain app', kinds: ['note'], shares: ['personal'] }, root);
    expect((await post('/api/tags/app', { id: grant.id, tags: ['hobbies'] })).status).toBe(200);
    const no = await post('/api/tags/app', { id: grant.id, tags: ['hobbies', 'medical'] });
    expect(no.status).toBe(409);
    expect(silosOf(grant.id)).not.toContain('health');
    expect(loadGrants(root).find(g => g.id === grant.id)!.scope.tags).toEqual(['hobbies']);
    // A yes that is not a list of areas is no yes.
    expect((await post('/api/tags/app', { id: grant.id, tags: ['hobbies', 'medical'], lockedAreas: true })).status).toBe(409);
    expect((await post('/api/tags/app', { id: grant.id, tags: ['hobbies', 'medical'], lockedAreas: ['health'] })).status).toBe(200);
    expect(silosOf(grant.id)).toContain('health');
  });

  it('everyday-only saves and narrowing saves ask nothing', async () => {
    const { grant } = createGrant({ vendor: 'Narrow app', kinds: ['note'], shares: ['personal'] }, root);
    expect((await post('/api/tags/app', { id: grant.id, tags: ['hobbies', 'medical'], lockedAreas: ['health'] })).status).toBe(200);
    expect((await post('/api/tags/app', { id: grant.id, tags: ['hobbies'] })).status).toBe(200);
    expect((await post('/api/tags/app', { id: grant.id, tags: ['hobbies', 'education'] })).status).toBe(200);
  });

  it('the Review page asks before it sends the yes', async () => {
    const html = await (await fetch(`${origin}/tags`)).text();
    expect(html).toContain('lockedAreas');
    expect(html).toMatch(/askFirst\(/);
  });
});
