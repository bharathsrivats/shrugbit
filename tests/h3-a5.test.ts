// A tags.json that cannot be used whole is never written over by the next save of any tag setting: the save is refused,
// the file is kept byte for byte, the person is told in plain words, and a deleted tag's id is never given to a new tag. The old code
// read such a file as "no tags" and the next save wrote that back, losing the tags and the list of deleted ids. Temporary vaults only.
import { describe, it, expect, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createTag, deleteTag, listTags, setSecondOpinion, setStrictFiling, setStrictness, setZeroQuestion } from '../src/context/tags.js';
import { homePaths } from '../src/home.js';
import { createUiServer } from '../src/server.js';
import { freePort } from './helpers/ports.js';

process.env.CI = '1';
const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const fresh = (n: string) => { const r = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-h3a5-${n}-`)); roots.push(r); return r; };
const file = (root: string) => path.join(homePaths(root).root, 'tags.json');
let server: http.Server | null = null;
afterEach(() => { server?.close(); server = null; });

/** A vault with one tag of the person's own and one deleted tag ("Kites", retired). */
function vault(n: string) {
  const root = fresh(n);
  createTag({ name: 'Garden', description: 'My vegetable plot.', silo: 'interests', examples: ['Sowed beans.'] }, root);
  const k = createTag({ name: 'Kites', description: 'Flying kites on the hill.', silo: 'interests', examples: ['New kite string.'] }, root);
  deleteTag(k.id, root);
  return { root, kites: k.id, good: fs.readFileSync(file(root), 'utf8') };
}

const DAMAGE: Array<[string, (good: string) => string]> = [
  ['cut short', g => g.slice(0, Math.floor(g.length / 2))],
  ['not JSON', () => 'not json at all'],
  ['another version', g => JSON.stringify({ ...JSON.parse(g), v: 2 })],
  ['a tag with an unknown area', g => { const j = JSON.parse(g); j.tags[0].silo = 'garden'; return JSON.stringify(j); }],
  ['an odd list of deleted ids', g => JSON.stringify({ ...JSON.parse(g), retired: 't-kites' })],
];
const SAVES: Array<[string, (root: string) => unknown]> = [
  ['strictness', r => setStrictness('balanced', r)],
  ['second opinion', r => setSecondOpinion(false, r)],
  ['zero question', r => setZeroQuestion(false, r)],
  ['strict filing', r => setStrictFiling(true, r)],
  ['a new tag', r => createTag({ name: 'Kites', description: 'Kites again.', silo: 'family', examples: [] }, r)],
];

describe('H3A-5: a damaged tags file is kept, never written over', () => {
  for (const [what, damage] of DAMAGE) {
    it(`${what}: every save is refused in plain words and the file is unchanged`, () => {
      const v = vault(what.replace(/\W+/g, '-'));
      const bad = damage(v.good);
      fs.writeFileSync(file(v.root), bad);
      for (const [name, save] of SAVES) {
        expect(() => save(v.root), name).toThrow(/tags file cannot be read.*Nothing was changed/);
        expect(fs.readFileSync(file(v.root), 'utf8'), name).toBe(bad);
      }
    });
  }

  it('through the page: the strictness save answers with the plain message and the file is unchanged', async () => {
    const v = vault('route');
    fs.writeFileSync(file(v.root), 'not json');
    const port = await freePort();
    server = createUiServer({ port, mcpPort: port + 1, root: v.root, autoSweep: false });
    await new Promise<void>(r => server!.listen(port, '127.0.0.1', () => r()));
    const origin = `http://127.0.0.1:${port}`;
    const r = await fetch(`${origin}/api/tags/strictness`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ value: 'relaxed' }) });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(((await r.json()) as { error: string }).error).toMatch(/tags file cannot be read/i);
    expect(fs.readFileSync(file(v.root), 'utf8')).toBe('not json');
  });

  it('the file put back: the tags and the deleted id are all there, and a new "Kites" gets a different id', () => {
    const v = vault('back');
    fs.writeFileSync(file(v.root), 'not json');
    expect(() => setStrictness('balanced', v.root)).toThrow();
    fs.writeFileSync(file(v.root), v.good);
    expect(listTags(v.root).some(t => t.name === 'Garden')).toBe(true);
    const again = createTag({ name: 'Kites', description: 'Kites again.', silo: 'family', examples: [] }, v.root);
    expect(again.id).not.toBe(v.kites);
  });

  it('control: a whole file saves as before', () => {
    const v = vault('control');
    setStrictness('balanced', v.root);
    expect(JSON.parse(fs.readFileSync(file(v.root), 'utf8')).strictness).toBe('balanced');
  });
});
