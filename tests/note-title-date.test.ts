// An app sees a note's own title and the day it was written, only when that tells it nothing its lines do not (2026-10-10).
// Apps saw neither: they worked out which note was newer from the text, and saw a title built from
// the first line they could read. The day shown is the day the note was written, which no later change moves (a note's
// change time once told an app that a hidden line changed). The own title shows only to an app that may read every line,
// when it holds no secret, no rule puts it in a private area, and each of its words is in what the app reads: a title is
// never sorted, so it may only repeat what was ("Therapy homework" over "Write three good things each day" stays hidden).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, updateItem } from '../src/context/vault.js';
import { recordUser, spanKey } from '../src/sentinel/state.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-title-date-'));
const WHEN = new Date('2026-09-14T10:00:00Z');
const note = (title: string, lines: Array<[string, 'interests' | 'style' | 'health']>) => {
  const f = addItem({ kind: 'note', title, text: lines.map(l => l[0]).join('\n\n'), share: 'personal', now: WHEN }, root);
  for (const [text, silo] of lines) recordUser(root, f.id, spanKey(f.id, text), { silo, sub: { interests: 'hobbies', style: 'formats', health: 'condition' }[silo] });
  return f;
};
const A = note('Lisbon trip', [['Flights to Lisbon on May 3.', 'interests'], ['The trip includes two days in Porto.', 'interests']]);
const B = note('Therapy homework', [['Write three good things each day.', 'style']]);
const C = note('Lisbon and the biopsy', [['Flights to Lisbon on May 3, again.', 'interests'], ['Biopsy results due Friday.', 'health']]);
const D = note('Wifi password: hunter2', [['Fix the router on Sunday.', 'interests']]);
const g = createGrant({ vendor: 'Trip app', kinds: [...KINDS], shares: ['personal'], silos: ['interests', 'style'] }, root).grant;
const call = (name: string, args: Record<string, unknown>) => { resetRateLimits(); return handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: loadGrants(root).find(x => x.id === g.id)! as Grant, surface: 'mcp-stdio' }) as Promise<{ result: any }>; };
async function fetchNote(query: string) {
  const found = (await call('search', { query })).result.structuredContent.results as Array<{ id: string; title: string }>;
  expect(found.length, query).toBeGreaterThan(0);
  return JSON.parse((await call('fetch', { id: found[0].id })).result.content[0].text) as { title: string; metadata: { written_utc?: string } };
}

describe('a note\'s own title and date, for an app', () => {
  it('a note it reads whole, whose title says nothing new: the own title, and the day it was written', async () => {
    const a = await fetchNote('Porto');
    expect(a.title).toBe('Lisbon trip');
    expect(a.metadata.written_utc).toBe('2026-09-14');
  });
  it('a title that names what the lines do not say, a half-hidden note, a title with a secret: never the own title', async () => {
    expect((await fetchNote('three good things')).title).toBe('Write three good things each day.');
    const c = await fetchNote('again');
    expect(c.title).not.toMatch(/biopsy/i);
    expect((await fetchNote('router')).title).not.toMatch(/hunter2|password/i);
  });
  it('the whole context: dated items, no hidden title', async () => {
    const md = (await call('get_context', { max_tokens: 50000 })).result.content[0].text as string;
    expect(md).toContain('### (2026-09-14) Lisbon trip');
    expect(md).toContain('(2026-09-14) Write three good things each day.');
    expect(md).not.toMatch(/Therapy|biopsy|hunter2/i);
  });
  it('the day shown does not move when a line the app may not read changes', async () => {
    updateItem(C.id, { text: 'Flights to Lisbon on May 3, again.\n\nBiopsy results due Monday now.' }, root);
    expect((await fetchNote('again')).metadata.written_utc).toBe('2026-09-14');
  });
});
void A; void B; void D;
