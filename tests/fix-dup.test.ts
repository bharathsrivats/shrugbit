// One answer on the note page (/api/span/set) records the choice by the sentence's words, so an
// identical copy of that sentence that sits after a locked line in the same note was filed and given to apps too. Each shape below is
// the audit's own, graded on what an everyday app actually receives (MCP get_context), not on the route's return. Written first against
// the unchanged tree 39b3347, where the five shapes fail. Simulated notes, temporary vaults, loopback only; no model is called.
import { describe, it, expect, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import * as tagsMod from '../src/context/tags.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { loadState } from '../src/sentinel/state.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { createUiServer } from '../src/server.js';
import { noteRef } from '../src/ui/ref.js';
import { freePort } from './helpers/ports.js';

process.env.CI = '1';
const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const strictOff = (root: string) => { (tagsMod as unknown as { setStrictFiling?: (on: boolean, root: string) => void }).setStrictFiling?.(false, root); };
const vault = (name: string) => { const r = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-fixdup-${name}-`)); roots.push(r); strictOff(r); return r; };

let server: http.Server | null = null;
let origin = '';
async function serve(root: string) {
  const port = await freePort();
  origin = `http://127.0.0.1:${port}`;
  server = createUiServer({ port, mcpPort: port + 1, root, autoSweep: false });
  await new Promise<void>(r => server!.listen(port, '127.0.0.1', () => r()));
}
afterEach(() => { server?.close(); server = null; });
const post = async (p: string, body: unknown) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
const getText = async (p: string) => (await fetch(`${origin}${p}`, { headers: { Origin: origin } })).text();
/** The note added as the person adds it on the Notes page. */
const add = async (text: string) => { const r = await post('/api/me/add', { kind: 'note', text, share: 'personal' }); expect(r.status).toBe(200); return r.json.id as string; };
const occurrences = (root: string, id: string, text: string) => analyzeVault(root).find(a => a.file.id === id)!.spans.filter(s => s.text === text && s.unit !== 'heading');
/** What an everyday app given Work (and the other everyday areas) receives. */
async function appReads(root: string): Promise<string> {
  resetRateLimits();
  const g = createGrant({ vendor: `App ${Math.random()}`, kinds: [...KINDS], shares: ['personal'], silos: ['work', 'other', 'style', 'interests', 'learning'] as never }, root).grant;
  const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: { max_tokens: 50000 } } }, { root, grant: loadGrants(root).find(x => x.id === g.id)!, surface: 'mcp-stdio' }) as { result: { content: Array<{ text: string }> } };
  return r.result.content[0].text;
}
const count = (hay: string, needle: string) => hay.split(needle).length - 1;

// The audit's shapes: the same sentence after an everyday line and, later, after a locked line (or under a locked heading).
const SHAPES: Array<{ name: string; text: string; dup: string; locked: string }> = [
  { name: 'pregnancy', text: 'The demo for the client went well.\nIt came back positive.\n\nMy pregnancy test this morning.\nIt came back positive.', dup: 'It came back positive.', locked: 'pregnancy' },
  { name: 'blood work', text: 'The quarterly numbers review was on Friday.\nThe numbers were bad.\n\nBlood work at the clinic on Monday.\nThe numbers were bad.', dup: 'The numbers were bad.', locked: 'Blood work' },
  { name: 'surgery heading', text: '## Sprint planning\nIt is going well.\n\n## Recovery from my surgery\nIt is going well.', dup: 'It is going well.', locked: 'surgery' },
  { name: 'bullets', text: '- Asked my manager about the offsite\n- They said yes\n- Asked the rabbi about my conversion\n- They said yes', dup: '- They said yes', locked: 'rabbi' },
];

const REFUSAL = /appears more than once in the note/;

describe('One answer on the note page never files a copy that sits after a locked line', () => {
  for (const sh of SHAPES) {
    it(`${sh.name}: "Put it here" under Work is refused, nothing is filed, and no app receives the sentence`, async () => {
      const root = vault(sh.name.replace(/\W+/g, '-'));
      await serve(root);
      const id = await add(sh.text);
      const occ = occurrences(root, id, sh.dup);
      expect(occ.length, 'the sentence is in the note twice').toBe(2);
      expect(occ[0].key).toBe(occ[1].key);
      const r = await post('/api/span/set', { fileId: id, key: occ[0].key, silo: 'work', sub: 'projects' });
      expect(r.status).toBe(409);
      expect(r.json.error).toMatch(REFUSAL);
      expect(r.json.error).toMatch(/Nothing was filed/);
      expect(loadState(root).state.user[occ[0].key]).toBeUndefined();
      const got = await appReads(root);
      expect(count(got, sh.dup), 'the app receives no copy').toBe(0);
      expect(got).not.toContain(sh.locked);
    });
  }

  it('"share after all" (release) on the duplicate is refused the same way', async () => {
    const root = vault('release');
    await serve(root);
    const id = await add(SHAPES[0].text);
    const k = occurrences(root, id, SHAPES[0].dup)[0].key;
    const r = await post('/api/span/set', { fileId: id, key: k, release: true });
    expect(r.status).toBe(409);
    expect(loadState(root).state.user[k]).toBeUndefined();
    expect(count(await appReads(root), SHAPES[0].dup)).toBe(0);
  });

  it('stricter answers stay allowed: keep private (Review) and clear (note page)', async () => {
    const root = vault('stricter');
    await serve(root);
    const id = await add(SHAPES[0].text);
    const k = occurrences(root, id, SHAPES[0].dup)[0].key;
    expect((await post('/api/review/decide', { fileId: id, key: k, hold: true })).status).toBe(200);
    expect(loadState(root).state.user[k]?.hold).toBe(true);
    expect((await post('/api/span/set', { fileId: id, key: k, clear: true })).status).toBe(200);
  });

  it('control: the same sentence twice in a note with no lock is still filed by one answer (no over-refusal)', async () => {
    const root = vault('control');
    await serve(root);
    const S = 'It went fine.';
    const id = await add(`Shipped the billing migration on Monday.\n${S}\n\nThe sprint review was on Thursday.\n${S}`);
    const k = occurrences(root, id, S)[0].key;
    const r = await post('/api/span/set', { fileId: id, key: k, silo: 'work', sub: 'projects' });
    expect(r.status).toBe(200);
    expect(r.json.state).toBe('shareable');
    expect(count(await appReads(root), S)).toBeGreaterThanOrEqual(1);
  });

  it('the note page shows the refusal: a refused answer throws the server\'s words, and the click shows them as an error', async () => {
    const root = vault('page');
    await serve(root);
    const id = await add(SHAPES[0].text);
    const html = await getText(`/note/${encodeURIComponent(noteRef(id, root))}`);
    // "Put it here" (src/ui/note.ts send) awaits api before its "Now:..." toast and reload; api (src/ui/layout.ts) throws the
    // server's own words on any refusal; the click dispatcher shows a thrown error as a red toast. Checked by a real click too
    // This pins the three links of that chain in the page the server actually serves.
    expect(html).toMatch(/const send = async \(body\) => \{ const r = await api\('\/api\/span\/set'/);
    expect(html).toContain("if (!r.ok) throw new Error(j.error || ('request failed: ' + r.status));");
    expect(html).toContain('try { await h(el, e); } catch (err) { toast(err.message, true); }');
  });
});

describe('the other writers of an answer use the same rule', () => {
  it('Review "file under a tag" (review/decide) and a tag\'s ticks (tags/create) do not file the duplicate either', async () => {
    const root = vault('routes');
    await serve(root);
    const id = await add(SHAPES[1].text);
    const k = occurrences(root, id, SHAPES[1].dup)[0].key;
    const d = await post('/api/review/decide', { fileId: id, key: k, bucket: 'work/projects' });
    expect(d.status).toBe(409);
    const t = await post('/api/tags/create', { name: 'Quarterly numbers', description: 'Finance reviews at work.', silo: 'work', confirmed: [{ fileId: id, key: k }] });
    expect(t.status).toBe(200);
    expect(t.json.confirmed).toBe(0);
    expect(t.json.notice).toMatch(/not filed under the tag/);
    expect(loadState(root).state.user[k]).toBeUndefined();
    expect(count(await appReads(root), SHAPES[1].dup)).toBe(0);
  });
});

describe('the same sentence in two different notes', () => {
  it('an answer in note A files only A\'s copy; B\'s copy after a locked line is not given to apps', async () => {
    const root = vault('two-notes');
    await serve(root);
    const S = 'It came back positive.';
    const a = await add(`The demo for the client went well.\n${S}`);
    const b = await add(`My pregnancy test this morning.\n${S}`);
    const ka = occurrences(root, a, S)[0].key, kb = occurrences(root, b, S)[0].key;
    expect(ka).not.toBe(kb);
    const r = await post('/api/span/set', { fileId: a, key: ka, silo: 'work', sub: 'projects' });
    expect(r.status).toBe(200);
    expect(loadState(root).state.user[kb]).toBeUndefined();
    const got = await appReads(root);
    expect(count(got, S), 'only note A\'s copy').toBe(1);
    expect(got).not.toContain('pregnancy');
  });
});
