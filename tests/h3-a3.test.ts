// Saving an app's tags asks the person's yes for a locked area the app does not hold, for a paused, ended or expired
// connection too. The old check looked the app up among active connections only, so for those it was skipped and the locked area was
// stored, to take effect on resume. Simulated vaults, loopback only, no Touch ID on the test machine's path (needYou with no enclave).
import { describe, it, expect, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { compileWhitelist } from '../src/context/tags.js';
import { createGrant, loadGrants, pauseAllGrants, updateGrantScope } from '../src/connect/grants.js';
import { homePaths } from '../src/home.js';
import { createUiServer } from '../src/server.js';
import { freePort } from './helpers/ports.js';

process.env.CI = '1';
const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const fresh = (n: string) => { const r = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-h3a3-${n}-`)); roots.push(r); return r; };
let server: http.Server | null = null;
afterEach(() => { server?.close(); server = null; });

async function serve(root: string) {
  const port = await freePort();
  server = createUiServer({ port, mcpPort: port + 1, root, autoSweep: false });
  await new Promise<void>(r => server!.listen(port, '127.0.0.1', () => r()));
  const origin = `http://127.0.0.1:${port}`;
  return (body: unknown) => fetch(`${origin}/api/tags/app`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) });
}
function app(root: string) {
  const { grant } = createGrant({ vendor: 'Hobby app', kinds: ['note'], shares: ['personal'] }, root);
  updateGrantScope(grant.id, compileWhitelist(['hobbies'], root), root);
  return grant.id;
}
const editGrant = (root: string, id: string, change: (g: Record<string, unknown>) => void) => {
  const f = homePaths(root).grants;
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  const list = (Array.isArray(j) ? j : j.grants) as Array<Record<string, unknown>>;
  change(list.find(g => g.id === id)!);
  fs.writeFileSync(f, JSON.stringify(j));
};
const silosOf = (root: string, id: string) => loadGrants(root).find(g => g.id === id)!.scope.silos ?? [];

const STATES: Array<[string, (root: string, id: string) => void]> = [
  ['paused', root => { pauseAllGrants(root); }],
  ['ended', (root, id) => editGrant(root, id, g => { g.ended = new Date().toISOString(); })],
  ['expired', (root, id) => editGrant(root, id, g => { g.expires = new Date(Date.now() - 60_000).toISOString(); })],
];

describe('H3A-3: the locked-area yes is asked for every connection that is not revoked', () => {
  for (const [state, make] of STATES) {
    it(`${state}: ticking Medical without the yes is refused (409) and the app gains no locked area`, async () => {
      const root = fresh(state);
      const id = app(root);
      make(root, id);
      expect(silosOf(root, id)).not.toContain('health');
      const post = await serve(root);
      const r = await post({ id, tags: ['hobbies', 'medical'] });
      expect(r.status).toBe(409);
      expect(silosOf(root, id)).not.toContain('health');
    });
  }

  it('control: an active app is refused the same way, and given the area with the yes', async () => {
    const root = fresh('active');
    const id = app(root);
    const post = await serve(root);
    expect((await post({ id, tags: ['hobbies', 'medical'] })).status).toBe(409);
    expect(silosOf(root, id)).not.toContain('health');
    expect((await post({ id, tags: ['hobbies', 'medical'], lockedAreas: ['health'] })).status).toBe(200);
    expect(silosOf(root, id)).toContain('health');
  });
});
