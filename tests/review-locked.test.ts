// Close calls into a locked area are put to the person. The sorter locked 143 of 323 sentences in a live test on 2026-10-02,
// almost all by a margin under 0.015 ("10g salt" as health, "Dress is the navy one." as beliefs, and also, rightly, a
// diagnosis), and locked guesses were never asked about: the content was lost to every app without anyone being asked.
// Now they are offered, "Keep private" first; only the sorter's own narrow guess qualifies, never a rule's, a second
// opinion's or the person's.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { addItem, getContext, updateItem } from '../src/context/vault.js';
import { setStrictness } from '../src/context/tags.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { loadState, recordAreaAdjudication, recordModel } from '../src/sentinel/state.js';
import { createUiServer } from '../src/server.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-review-locked-'));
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
const queue = async () => (await post('/api/review/list', {})).json.items as Array<{ fileId: string; key: string; kind: string; why?: string; choices: Array<{ tag: string; name: string; sensitive: boolean }> }>;
const spanOf = (id: string, text: string) => analyzeVault(root).find(a => a.file.id === id)!.spans.find(s => s.text.includes(text))!;

/** A note whose sentence the sorter filed in a locked area by `margin`, its runner-up an everyday area. */
function lockedBy(margin: number, text: string, title = 'Pizza night', share: 'personal' | 'private' = 'personal', silo: 'health' | 'beliefs' = 'health') {
  const n = addItem({ kind: 'note', title, text, share }, root);
  const sp = spanOf(n.id, text);
  const sub = silo === 'health' ? 'condition' : 'religion';
  recordModel(root, n.id, [{ key: sp.key, silo, sub, flag: 'ok', margin, alts: [`${silo}/${sub}`, 'interests/hobbies'] }], { model: 'embed:test', prompt: 'embed-v1' });
  return { id: n.id, key: sp.key };
}

describe('a close call into a locked area', () => {
  it('is offered, private until answered, with "Keep private" first and the next guess named', async () => {
    const s = lockedBy(0.004, '10g salt in the dough.');
    expect(spanOf(s.id, '10g salt').silo).toBe('health');
    const item = (await queue()).find(x => x.key === s.key)!;
    expect(item.kind).toBe('locked');
    // Said with the names on the buttons: Medical, Hobbies.
    expect(item.why).toMatch(/Filed as Medical on a close call \(next guess: Hobbies\)\. It stays private unless you choose an everyday tag\./);
    // The locked area comes first among the tags, marked as private; the everyday guess after it.
    expect(item.choices[0].sensitive).toBe(true);
    expect(item.choices.some(c => !c.sensitive)).toBe(true);
  });

  it('is not offered when the sorter was sure, a rule found it, a second opinion locked it, the note is private, or you set the note', async () => {
    const sure = lockedBy(0.3, 'Rest the dough overnight in the fridge.', 'Bread');
    const rule = lockedBy(0.004, 'Taking metformin 500mg twice a day.', 'Morning');
    const second = lockedBy(0.004, 'Two eggs, one yolk extra.', 'Brioche');
    const m = loadState(root).state.model[second.key]!;
    recordAreaAdjudication(root, second.id, [{ key: second.key, silo: 'health', judged: { silo: m.silo, at: m.at } }], 'judge:test');
    const priv = lockedBy(0.004, 'Dress is the navy one.', 'Wedding', 'private', 'beliefs');
    const mine = lockedBy(0.004, 'Bring the folding chairs.', 'Picnic');
    updateItem(mine.id, { silo: 'interests', siloBy: 'user' }, root);
    const keys = new Set((await queue()).map(x => x.key));
    for (const s of [sure, rule, second, priv, mine]) expect(keys.has(s.key), s.key).toBe(false);
  });

  it('"Keep private" keeps it from every app; an everyday tag lets the apps allowed that tag read it', async () => {
    const a = lockedBy(0.006, 'Pick up oat milk on the way home.', 'Errands');
    const b = lockedBy(0.006, 'Use the blue pan for pancakes.', 'Kitchen');
    expect((await post('/api/review/decide', { fileId: a.id, key: a.key, hold: true })).status).toBe(200);
    const held = spanOf(a.id, 'oat milk');
    expect(held.state).toBe('pending');
    expect(held.why).toBe('you chose to keep this private');
    const everyday = (await queue()).find(x => x.key === b.key)!.choices.find(c => !c.sensitive)!;
    expect((await post('/api/review/decide', { fileId: b.id, key: b.key, tags: [everyday.tag] })).status).toBe(200);
    const freed = spanOf(b.id, 'blue pan');
    expect(freed.state).toBe('shareable');
    expect(freed.silo).not.toBe('health');
    const keys = new Set((await queue()).map(x => x.key));
    expect(keys.has(a.key) || keys.has(b.key)).toBe(false);
  });

  it('lines of one note come together, and one tap keeps the whole note private', async () => {
    const n = addItem({ kind: 'note', title: 'Saturday', text: 'Bake the sourdough.\n\nWalk along the canal after lunch.', share: 'personal' }, root);
    for (const t of ['sourdough', 'canal']) {
      const sp = spanOf(n.id, t);
      recordModel(root, n.id, [{ key: sp.key, silo: 'health', sub: 'body', flag: 'ok', margin: 0.003, alts: ['health/body', 'interests/hobbies'] }], { model: 'embed:test', prompt: 'embed-v1' });
    }
    const items = await queue();
    const at = items.map((x, i) => (x.fileId === n.id ? i : -1)).filter(i => i >= 0);
    expect(at.length).toBe(2);
    expect(at[1] - at[0]).toBe(1);
    expect((await post('/api/review/keep-note-private', { fileId: n.id })).status).toBe(200);
    expect(getContext(n.id, root)!.share).toBe('private');
    expect((await queue()).some(x => x.fileId === n.id)).toBe(false);
  });

  it('with "relaxed" strictness the sorter is taken at its word: nothing is asked', async () => {
    const s = lockedBy(0.001, 'Grate the parmesan last.', 'Pasta');
    expect((await queue()).some(x => x.key === s.key)).toBe(true);
    setStrictness('relaxed', root);
    try { expect((await queue()).some(x => x.key === s.key)).toBe(false); } finally { setStrictness('strict', root); }
  });

  it('the Me page points to the questions, and says how many are close calls into a private area', async () => {
    const before = await queue();
    lockedBy(0.002, 'Fold the egg whites in gently.', 'Souffle');
    const after = await queue();
    const locked = after.filter(x => x.kind === 'locked').length;
    expect(after.length).toBe(before.length + 1);
    const page = await (await fetch(`${origin}/me`)).text();
    expect(page).toContain(`<a href="/tags#review">${after.length} line${after.length === 1 ? '' : 's'} need${after.length === 1 ? 's' : ''} your OK</a>, ${locked} of them put in a private area on a close call: private until you say otherwise.`);
  });

  it('comes in note order with the note\'s other questions, not after every everyday one', async () => {
    const early = lockedBy(0.004, 'Steam the dumplings for twelve minutes.', 'Aa dumplings');
    const n = addItem({ kind: 'note', title: 'Zz garden', text: 'Water the tomatoes after six.', share: 'personal' }, root);
    const sp = spanOf(n.id, 'tomatoes');
    recordModel(root, n.id, [{ key: sp.key, silo: 'other', sub: 'misc', flag: 'ok', margin: 0.001, alts: ['other/misc', 'interests/hobbies'] }], { model: 'embed:test', prompt: 'embed-v1' });
    const keys = (await queue()).map(x => x.key);
    expect(keys.indexOf(early.key)).toBeGreaterThanOrEqual(0);
    expect(keys.indexOf(sp.key)).toBeGreaterThan(keys.indexOf(early.key));
  });

  it('a close call does not make the rest of its note offer that private area first', async () => {
    const n = addItem({ kind: 'note', title: 'Apple cake', text: 'Make it in the morning so it can set.\n\nServe with whipped cream.', share: 'personal' }, root);
    const set = spanOf(n.id, 'so it can set');
    const serve = spanOf(n.id, 'whipped cream');
    recordModel(root, n.id, [{ key: set.key, silo: 'beliefs', sub: 'religion', flag: 'ok', margin: 0.003, alts: ['beliefs/religion', 'interests/hobbies'] }], { model: 'embed:test', prompt: 'embed-v1' });
    recordModel(root, n.id, [{ key: serve.key, silo: 'interests', sub: 'hobbies', flag: 'ok', margin: 0.001, alts: ['interests/hobbies', 'shopping/wishlist'] }], { model: 'embed:test', prompt: 'embed-v1' });
    const item = (await queue()).find(x => x.key === serve.key)!;
    expect(item.choices[0].sensitive).toBe(false);
    expect(item.why).toBeUndefined();
  });

  it('an unsure line offers a private area among its guesses first (a third live test: an eye prescription, Work first)', async () => {
    const n = addItem({ kind: 'note', title: 'Optyk', text: 'OP -1,75 cyl -0,50 oś 180, nowe szkła do pracy.', share: 'personal' }, root);
    const sp = spanOf(n.id, 'OP -1,75');
    recordModel(root, n.id, [{ key: sp.key, silo: 'work', sub: 'projects', flag: 'ok', margin: 0.001, alts: ['work/projects', 'family/children', 'health/condition'] }], { model: 'embed:test', prompt: 'embed-v1' });
    const item = (await queue()).find(x => x.key === sp.key)!;
    expect(item.kind).toBe('area');
    expect(item.choices[0].sensitive).toBe(true);
    expect(item.choices.map(c => c.sensitive)).toEqual([true, false, false]);
  });

  it('the same line in two notes is asked once, says where else it is, and one answer covers both', async () => {
    const a = addItem({ kind: 'note', title: 'Plan tygodnia', text: 'Basen z Kubą w środy o 17.', share: 'personal' }, root);
    const b = addItem({ kind: 'note', title: 'Plan tygodnia (kopia)', text: 'Basen z Kubą w środy o 17.', share: 'personal' }, root);
    for (const id of [a.id, b.id]) {
      const sp = spanOf(id, 'Basen');
      recordModel(root, id, [{ key: sp.key, silo: 'interests', sub: 'hobbies', flag: 'ok', margin: 0.001, alts: ['interests/hobbies', 'family/children'] }], { model: 'embed:test', prompt: 'embed-v1' });
    }
    const ka = spanOf(a.id, 'Basen').key;
    const kb = spanOf(b.id, 'Basen').key;
    const items = (await queue()).filter(x => x.key === ka || x.key === kb) as Array<{ key: string; fileId: string; also?: Array<{ fileId: string; key: string; title: string }>; choices: Array<{ tag: string }> }>;
    expect(items).toHaveLength(1);
    expect(items[0].also?.map(x => x.title)).toEqual([items[0].key === ka ? 'Plan tygodnia (kopia)' : 'Plan tygodnia']);
    expect((await post('/api/review/decide', { fileId: items[0].fileId, key: items[0].key, hold: true })).status).toBe(200);
    expect(spanOf(a.id, 'Basen').why).toBe('you chose to keep this private');
    expect(spanOf(b.id, 'Basen').why).toBe('you chose to keep this private');
    expect((await queue()).some(x => x.key === ka || x.key === kb)).toBe(false);
  });
});

