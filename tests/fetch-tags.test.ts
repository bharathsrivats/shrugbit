// A note's tags reach an app only when the shared text itself says them (2026-10-10). fetch sent every tag whose letters
// appeared anywhere in the text the app may read, so a note whose held line says "#hiv" named that tag to an app reading
// only the line "Scan the old archive before Friday." ("arc-hiv-e"); "#ms" would have gone beside "items". Found by the
// red-team lens of the 2026-10-10 improvement pass; neither simulator writes a hashtag.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { recordUser, spanKey } from '../src/sentinel/state.js';
import { KINDS } from '../src/context/doc.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-fetch-tags-'));
const call = (g: Grant, method: string, params: Record<string, unknown> = {}) =>
  handleMcp({ jsonrpc: '2.0', id: 1, method, params }, { root, grant: loadGrants(root).find(x => x.id === g.id)!, surface: 'mcp-stdio' }) as Promise<{ result?: any }>;

function note(title: string, lines: Array<[string, 'work' | 'health' | 'interests']>) {
  const f = addItem({ kind: 'note', title, text: lines.map(l => l[0]).join('\n\n'), share: 'personal' }, root);
  for (const [text, silo] of lines) recordUser(root, f.id, spanKey(f.id, text), { silo, sub: { work: 'role', health: 'condition', interests: 'hobbies' }[silo] });
  return f;
}
note('Friday', [['Scan the old archive before Friday.', 'work'], ['Clinic results came back, #hiv test negative.', 'health']]);
note('Lisbon', [['Plan for Lisbon in May, #travel with Ana.', 'interests']]);
const work = createGrant({ vendor: 'Work app', kinds: [...KINDS], shares: ['personal'], silos: ['work'], days: null }, root).grant;
const fun = createGrant({ vendor: 'Trip app', kinds: [...KINDS], shares: ['personal'], silos: ['interests'], days: null }, root).grant;

async function fetchFirst(g: Grant, query: string) {
  resetRateLimits();
  const results = (await call(g, 'tools/call', { name: 'search', arguments: { query } })).result.structuredContent.results as Array<{ id: string }>;
  expect(results.length, query).toBeGreaterThan(0);
  const res = (await call(g, 'tools/call', { name: 'fetch', arguments: { id: results[0].id } })).result;
  return JSON.parse(res.content[0].text) as { text: string; metadata: { tags: string } };
}

describe("a note's tags travel only when the shared text says them", () => {
  it('a held line\'s tag does not travel beside a word that happens to contain it', async () => {
    const doc = await fetchFirst(work, 'archive');
    expect(doc.text).toContain('archive');
    expect(doc.text).not.toContain('Clinic');
    expect(doc.text).not.toContain('#hiv');
    expect(doc.metadata.tags.split(',')).not.toContain('hiv');
  });
  it('a tag the shared line itself says still travels', async () => {
    const doc = await fetchFirst(fun, 'Lisbon');
    expect(doc.metadata.tags.split(',')).toContain('travel');
  });
});
