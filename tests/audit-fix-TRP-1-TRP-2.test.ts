// Audit 2026-11-19, TRP-1 and TRP-2, the tag settings file.
// TRP-1: a strictness named after something every object has ("constructor", "toString", ...) was accepted (`in` reads inherited
// names) and then behaved as Relaxed, so a close call flowed to apps with no tap. It must read as Strict, and setting it is refused.
// TRP-2: a deleted tag made again under the same name got the same id, so the person's old answers naming the deleted tag (a
// Health tag) counted again, now in an everyday area. A deleted tag's id is never given out again.
// Made-up data only; servers on port 0.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import { ensureHome } from '../src/home.js';
import { addItem } from '../src/context/vault.js';
import { createTag, deleteTag, getStrictness, listTags, setStrictness } from '../src/context/tags.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { spanGate, viewFor } from '../src/sentinel/policy.js';
import { recordModel, recordUser } from '../src/sentinel/state.js';
import { createGrant } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import { createUiServer } from '../src/server.js';

const made: string[] = [];
const tmp = (tag: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-trp12-${tag}-`)); made.push(d); return d; };
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const analysisOf = (root: string, id: string) => analyzeVault(root).find(a => a.file.id === id)!;
const spanWith = (root: string, id: string, frag: string) => analysisOf(root, id).spans.find(s => s.text.includes(frag))!;
const everyday = (root: string) => createGrant({ vendor: 'Everyday app', kinds: [...KINDS], shares: ['personal'] }, root).grant;
const ODD = ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__', 'isPrototypeOf'];

describe('TRP-1: an odd strictness name is read as Strict and cannot be set', () => {
  for (const name of ODD) {
    it(`tags.json saying "${name}" reads as Strict, and a close call still waits for the person`, () => {
      const root = tmp('read');
      fs.writeFileSync(path.join(ensureHome(root).root, 'tags.json'), JSON.stringify({ v: 1, strictness: name, tags: [] }));
      expect(getStrictness(root)).toBe('strict');
      const n = addItem({ kind: 'note', text: 'Grandma waters the ferns on the balcony.', share: 'personal' }, root);
      const s = spanWith(root, n.id, 'ferns');
      recordModel(root, n.id, [{ key: s.key, silo: 'family', sub: 'home', flag: 'ok', margin: 0.01 }], { model: 'embed:test', prompt: 'embed-v1' });
      expect(spanWith(root, n.id, 'ferns').state, 'margin 0.01 is under the Strict 0.05').toBe('pending');
      expect(viewFor(everyday(root), analysisOf(root, n.id)).delivered).toEqual([]);
    });
  }

  it('a strictness that is not text (a number, an object) reads as Strict', () => {
    for (const v of [3, { a: 1 }, null, ['relaxed']]) {
      const root = tmp('nontext');
      fs.writeFileSync(path.join(ensureHome(root).root, 'tags.json'), JSON.stringify({ v: 1, strictness: v, tags: [] }));
      expect(getStrictness(root), JSON.stringify(v)).toBe('strict');
    }
  });

  it('setting one of those names is refused in words and changes nothing; the three real settings still work (control)', () => {
    const root = tmp('set');
    for (const name of ODD) expect(() => setStrictness(name as never, root), name).toThrow(/strict, balanced or relaxed/);
    expect(getStrictness(root)).toBe('strict');
    for (const ok of ['balanced', 'relaxed', 'strict'] as const) { setStrictness(ok, root); expect(getStrictness(root)).toBe(ok); }
  });

  it('the Tags page request with "toString" answers 400 and the page still says Strict', async () => {
    const root = tmp('http');
    // The server checks the Host it was told, so it is made for a port the system chose (port 0, then that port).
    const port = await new Promise<number>(res => { const t = net.createServer(); t.listen(0, '127.0.0.1', () => { const p = (t.address() as AddressInfo).port; t.close(() => res(p)); }); });
    const server: http.Server = createUiServer({ port, mcpPort: port + 1, root });
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
    const origin = `http://127.0.0.1:${port}`;
    const post = async (p: string, body: unknown) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => null) }; };
    try {
      expect((await post('/api/tags/strictness', { value: 'toString' })).status).toBe(400);
      expect((await post('/api/tags/list', {})).json.strictness).toBe('strict');
    } finally { server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); }
  });
});

describe('TRP-2: a deleted tag\'s id is never given out again', () => {
  it('a Health tag deleted and made again under the same name in Interests does not take over the answers filed under the old one', () => {
    const root = tmp('reuse');
    const app = everyday(root);
    const old = createTag({ name: 'Notes', description: '', silo: 'health', examples: [] }, root);
    const n = addItem({ kind: 'note', text: 'Call about the thing on the shelf.', share: 'personal' }, root);
    const s = spanWith(root, n.id, 'shelf');
    recordModel(root, n.id, [{ key: s.key, silo: 'other', sub: 'misc', flag: 'ok', margin: 0.5 }], { model: 'embed:test', prompt: 'embed-v1' });
    recordUser(root, n.id, s.key, { tags: [old.id] });
    expect(spanGate(app, spanWith(root, n.id, 'shelf')), 'control: under a Health tag it is closed to an everyday app').toBe('silo');
    expect(deleteTag(old.id, root)).toBe(true);
    const again = createTag({ name: 'Notes', description: '', silo: 'interests', examples: [] }, root);
    expect(again.id).not.toBe(old.id);
    const after = spanWith(root, n.id, 'shelf');
    expect(after.state, 'the answer names a deleted tag: the line waits for the person again').toBe('pending');
    expect(spanGate(app, after)).not.toBeNull();
    expect(viewFor(app, analysisOf(root, n.id)).delivered).toEqual([]);
  });

  it('ids stay unique through many delete-and-make-again rounds, and after the settings file is read afresh', () => {
    const root = tmp('rounds');
    const seen = new Set<string>();
    for (let i = 0; i < 6; i++) {
      const t = createTag({ name: 'Trips', description: '', silo: i % 2 ? 'health' : 'interests', examples: [] }, root);
      expect(seen.has(t.id), `round ${i}: ${t.id} given out again`).toBe(false);
      seen.add(t.id);
      deleteTag(t.id, root);
      // A copy of the file as another process would read it: the memory of retired ids must be in the file itself.
      const f = path.join(ensureHome(root).root, 'tags.json');
      fs.writeFileSync(f, fs.readFileSync(f));
    }
    expect(listTags(root).filter(t => t.custom)).toEqual([]);
  });
});
