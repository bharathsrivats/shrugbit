// The shared document on a vault larger than the connection's token cap (2026-11-20, development persons F, G and H): its last line told
// the app "left out for size: 11; raise max_tokens to read them", but the grant's cap (4,000 tokens by default) is the most an app may ask
// for, so the promise was false, and the notes left out were whichever sorted last by title. Now the line says what the app can do (the
// search tool; a larger max_tokens only when it asked for less than the cap), and within a priority the newest notes go in first, so what
// is left out is the oldest (decision D-ACC-8). What the connection may read is unchanged.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext } from '../src/context/vault.js';
import { analyzeFile } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-left-out-'));
const OLDEST = 'Aardvark exhibit at the museum is open on weekdays, a note from long ago about the old museum timetable.';
const NEWEST = 'Zucchini seedlings go out on the terrace this weekend, the newest note of all about the garden plan.';
beforeAll(() => {
  const add = (text: string, created: string) => {
    const n = addItem({ kind: 'note', text, share: 'personal', created }, root);
    for (const s of analyzeFile(listContext(root).find(f => f.id === n.id)!, root).spans) recordUser(root, n.id, s.key, { silo: 'interests', sub: 'hobbies' });
  };
  add(OLDEST, '2020-01-01T12:00:00Z');
  add(NEWEST, '2026-11-01T12:00:00Z');
  // Enough everyday notes, each about 50 tokens, that a 4,000-token document cannot hold them all.
  // Each with its own mix of ordinary words, so none is taken for a repeat of another.
  const WORDS = ('apple river window garden pencil market bridge candle forest ladder pillow basket rocket island blanket mirror '
    + 'meadow anchor button carpet violin harbor lantern saddle tunnel wallet kettle parrot cactus helmet jacket museum '
    + 'orchard pepper quilt ribbon shovel teapot umbrella velvet walnut yogurt zipper bottle cotton dragon engine falcon '
    + 'giraffe hammer igloo jungle koala lemon magnet needle oyster pumpkin rabbit spoon tomato unicorn vacuum whistle').split(' ');
  // Twenty of the 64 words per note, picked by a fixed sequence: any two notes share at most about half their words.
  const pick = (i: number) => { let x = (i * 7919 + 1) % 2147483647; const out: string[] = []; while (out.length < 20) { x = (x * 48271) % 2147483647; const w = WORDS[x % WORDS.length]; if (!out.includes(w)) out.push(w); } return out; };
  for (let i = 0; i < 200; i++) add(`Middle note ${i}: ${pick(i).join(' ')}.`, `2024-06-${String(1 + (i % 28)).padStart(2, '0')}T12:00:00Z`);
  createGrant({ vendor: 'Left out test', kinds: [...KINDS], shares: ['personal'], silos: ['interests'], mode: 'read' }, root);
});
afterAll(() => { fs.rmSync(root, { recursive: true, force: true }); });

const context = async (args: Record<string, unknown>) => {
  resetRateLimits();
  const grant = loadGrants(root).find(g => g.vendor === 'Left out test')!;
  const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: args } }, { root, grant, surface: 'mcp-http' }) as { result: { content: Array<{ text: string }> } };
  return r.result.content[0].text;
};

describe('what did not fit, on a vault larger than the cap', () => {
  it('at the cap, the last line points to search and promises no larger read', async () => {
    const doc = await context({ max_tokens: 50000 });
    expect(doc).toMatch(/left out for size: \d+; the search tool finds them/);
    expect(doc).not.toMatch(/raise max_tokens/);
    expect(doc).not.toMatch(/larger max_tokens/);
  });
  it('below the cap, it also says a larger max_tokens reads more', async () => {
    const doc = await context({ max_tokens: 1000 });
    expect(doc).toMatch(/left out for size: \d+; the search tool finds them/);
    expect(doc).toMatch(/a larger max_tokens, up to this connection's limit, also reads more/);
  });
  it('the newest note goes in and the oldest is the one left out', async () => {
    const doc = await context({});
    expect(doc).toContain('Zucchini seedlings');
    expect(doc).not.toContain('Aardvark exhibit');
  });
});
