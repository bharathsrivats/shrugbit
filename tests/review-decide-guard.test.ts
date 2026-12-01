// The single answer route (/api/review/decide) applies the same test as the batch route: only a line the review queue is asking about
// can be filed under a tag or an area. A line a rule locked, a secret, or a line of a note kept private is refused and nothing is filed.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel } from '../src/sentinel/state.js';
import { createUiServer } from '../src/server.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-decide-guard-'));
let server: http.Server;
let origin = '';
beforeAll(async () => {
  const port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  origin = `http://127.0.0.1:${port}`;
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
});
afterAll(() => { server.close(); fs.rmSync(root, { recursive: true, force: true }); });
const post = async (p: string, body: unknown) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
const queue = async () => (await post('/api/review/list', {})).json.items as Array<{ fileId: string; key: string; kind: string; choices: Array<{ tag: string; sensitive: boolean }> }>;
const spanOf = (id: string, text: string) => analyzeVault(root).find(a => a.file.id === id)!.spans.find(s => s.text.includes(text))!;
function lockedBy(margin: number, text: string, title: string, share: 'personal' | 'private' = 'personal') {
  const n = addItem({ kind: 'note', title, text, share }, root);
  const sp = spanOf(n.id, text);
  recordModel(root, n.id, [{ key: sp.key, silo: 'health', sub: 'condition', flag: 'ok', margin, alts: ['health/condition', 'interests/hobbies'] }], { model: 'embed:test', prompt: 'embed-v1' });
  return { id: n.id, key: sp.key };
}

describe('the single answer route', () => {
  it('refuses a line the queue is not asking about (a rule lock, a private note, a secret), whatever tag it is given, and files nothing', async () => {
    const rule = lockedBy(0.004, 'Taking metformin 500mg twice a day.', 'Morning');
    const priv = lockedBy(0.004, 'Use the blue pan for pancakes.', 'Kitchen', 'private');
    const secret = addItem({ kind: 'note', title: 'Wifi', text: 'password: hunter2hunter2ZZ', share: 'personal' }, root);
    const secretKey = analyzeVault(root).find(a => a.file.id === secret.id)!.spans[0].key;
    const keys = new Set((await queue()).map(x => x.key));
    for (const k of [rule.key, priv.key, secretKey]) expect(keys.has(k), k).toBe(false);
    const before = JSON.stringify(analyzeVault(root).map(a => a.spans.map(s => [s.state, s.silo, s.user ?? null])));
    for (const [id, key] of [[rule.id, rule.key], [priv.id, priv.key], [secret.id, secretKey]]) {
      for (const tags of [['hobbies'], ['medical'], ['hobbies', 'education']]) {
        const r = await post('/api/review/decide', { fileId: id, key, tags });
        expect(r.status, `${id} ${tags}`).toBe(409);
      }
      expect((await post('/api/review/decide', { fileId: id, key, bucket: 'interests/hobbies' })).status).toBe(409);
      expect((await post('/api/review/decide', { fileId: id, key, keys: [key], tags: ['hobbies'] })).status).toBe(409);
    }
    expect(JSON.stringify(analyzeVault(root).map(a => a.spans.map(s => [s.state, s.silo, s.user ?? null])))).toBe(before);
    expect(spanOf(rule.id, 'metformin').user).toBeFalsy();
  });

  it('still files a line the queue is asking about (an everyday tag, or a locked-doubt card kept private)', async () => {
    const asked = lockedBy(0.006, 'Use the blue pan for pancakes.', 'Kitchen2');
    const q = (await queue()).find(x => x.key === asked.key)!;
    expect(q.kind).toBe('locked');
    const everyday = q.choices.find(c => !c.sensitive)!;
    expect((await post('/api/review/decide', { fileId: asked.id, key: asked.key, tags: [everyday.tag] })).status).toBe(200);
    expect(spanOf(asked.id, 'blue pan').state).toBe('shareable');
    const doubt = lockedBy(0.006, 'Pick up oat milk on the way home.', 'Errands');
    expect((await post('/api/review/decide', { fileId: doubt.id, key: doubt.key, hold: true })).status).toBe(200);
    expect(spanOf(doubt.id, 'oat milk').why).toBe('you chose to keep this private');
  });

  it('keeps a locked-doubt line private when it is asked to hold, and a line outside the queue may still be held (only stricter)', async () => {
    const rule = lockedBy(0.004, 'Taking metformin 250mg at night.', 'Night');
    expect((await post('/api/review/decide', { fileId: rule.id, key: rule.key, hold: true })).status).toBe(200);
  });
});
