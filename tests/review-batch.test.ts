// Lines of one note that the sorter reads alike are asked once (2026-10-04). On three people's real answers, asking once
// per note would have cut their questions by half to three quarters; but 2.6% of the lines they kept private sat in notes
// whose other lines they shared, so a line joins a batch only with no sign of a private area, beside lines with the same
// first choice. One answer covers every line of the batch, and only lines of that note.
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

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-review-batch-'));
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
type Item = { fileId: string; key: string; kind: string; lines?: Array<{ key: string; text: string }>; choices: Array<{ tag: string; sensitive: boolean }> };
const queue = async () => (await post('/api/review/list', {})).json.items as Item[];

/** A note whose lines the sorter filed by a small margin: each [text, area, sub, runner-up]. */
function unsure(title: string, lines: Array<[string, string, string, string]>) {
  const n = addItem({ kind: 'note', title, text: lines.map(l => l[0]).join('\n'), share: 'personal' }, root);
  const spans = analyzeVault(root).find(a => a.file.id === n.id)!.spans;
  recordModel(root, n.id, lines.map(([text, silo, sub, alt]) => {
    const sp = spans.find(s => s.text.includes(text))!;
    return { key: sp.key, silo: silo as never, sub, flag: 'ok' as const, margin: 0.004, alts: [`${silo}/${sub}`, alt] };
  }), { model: 'embed:test', prompt: 'embed-v1' });
  return n.id;
}

describe('a batch of alike lines', () => {
  it('is one question that shows every line, and one answer covers them all', async () => {
    const id = unsure('Banana bread', [
      ['Preheat the oven to 180.', 'interests', 'hobbies', 'shopping/groceries'],
      ['Mash three ripe bananas.', 'interests', 'hobbies', 'shopping/groceries'],
      ['Bake for 50 minutes.', 'interests', 'hobbies', 'shopping/groceries'],
    ]);
    const mine = (await queue()).filter(x => x.fileId === id);
    expect(mine).toHaveLength(1);
    expect(mine[0].lines?.map(l => l.text)).toEqual(['Preheat the oven to 180.', 'Mash three ripe bananas.', 'Bake for 50 minutes.']);
    const r = await post('/api/review/decide', { fileId: id, key: mine[0].key, keys: mine[0].lines!.map(l => l.key), tags: [mine[0].choices[0].tag] });
    expect(r.status).toBe(200);
    expect((await queue()).filter(x => x.fileId === id)).toHaveLength(0);
    expect(analyzeVault(root).find(a => a.file.id === id)!.spans.filter(s => s.user).length).toBe(3);
  });
  it('never holds a line of a note with a private line, nor lines the sorter reads differently', async () => {
    const mixed = unsure('Morning', [
      ['Walk the dog before breakfast.', 'interests', 'hobbies', 'shopping/groceries'],
      ['Coffee beans from the market.', 'interests', 'hobbies', 'shopping/groceries'],
    ]);
    // A line a rule locks makes the note private-touching: its other questions offer that private area first, one by one.
    addItem({ kind: 'note', title: 'Morning', text: 'x', share: 'personal' }, root);
    const n = addItem({ kind: 'note', title: 'Pills', text: 'Taking metformin 500mg twice a day.\nBuy dog food on the way back.\nPick up the dry cleaning.', share: 'personal' }, root);
    const spans = analyzeVault(root).find(a => a.file.id === n.id)!.spans;
    recordModel(root, n.id, spans.filter(s => !/metformin/.test(s.text)).map(s => ({ key: s.key, silo: 'shopping' as never, sub: 'groceries', flag: 'ok' as const, margin: 0.004, alts: ['shopping/groceries', 'interests/hobbies'] })), { model: 'embed:test', prompt: 'embed-v1' });
    const q = await queue();
    expect(q.filter(x => x.fileId === n.id).every(x => !x.lines)).toBe(true);
    expect(q.filter(x => x.fileId === n.id).length).toBe(2);
    // Different first choices: one question each.
    const split = unsure('Errands', [
      ['Return the library books.', 'learning', 'reading', 'interests/hobbies'],
      ['Buy a birthday card.', 'shopping', 'groceries', 'family/relatives'],
    ]);
    expect(q.filter(x => x.fileId === split).length).toBe(0); // added after the queue was read
    const q2 = await queue();
    expect(q2.filter(x => x.fileId === split).every(x => !x.lines)).toBe(true);
    expect(q2.filter(x => x.fileId === mixed)).toHaveLength(1);
  });
  it('covers only lines of its own note', async () => {
    const a = unsure('Garden', [['Water the tomatoes.', 'interests', 'hobbies', 'shopping/groceries'], ['Repot the basil.', 'interests', 'hobbies', 'shopping/groceries']]);
    const b = unsure('Garage', [['Sweep the garage floor.', 'interests', 'hobbies', 'shopping/groceries'], ['Oil the bike chain.', 'interests', 'hobbies', 'shopping/groceries']]);
    const q = await queue();
    const qa = q.find(x => x.fileId === a)!;
    const qb = q.find(x => x.fileId === b)!;
    const r = await post('/api/review/decide', { fileId: a, key: qa.key, keys: [...qa.lines!.map(l => l.key), qb.lines![0].key], tags: [qa.choices[0].tag] });
    expect(r.status).toBe(400);
    expect((await queue()).find(x => x.fileId === a)?.lines).toHaveLength(2);
  });
});

// A secret line is never quoted in another line's question (2026-10-09): the review page quoted a line held by the Iron
// Chest ("...my chemo follow-up...") to explain why its note's other lines offered Medical first, while the note page
// showed that line as dots. A password line was quoted the same way. Such a line is named, never shown.
describe('a question that explains with another line of its note', () => {
  it('never shows a line that is secret', async () => {
    const n = addItem({ kind: 'note', title: 'Router', text: 'The wifi password is hunter2-7731.\nThe router lives in the hall cupboard.\nRestart it on Sundays.', share: 'personal' }, root);
    const spans = analyzeVault(root).find(a => a.file.id === n.id)!.spans;
    recordModel(root, n.id, spans.filter(s => !/password/.test(s.text)).map(s => ({ key: s.key, silo: 'other' as never, sub: 'misc', flag: 'ok' as const, margin: 0.004, alts: ['other/misc', 'family/home'] })), { model: 'embed:test', prompt: 'embed-v1' });
    const mine = (await queue()).filter(x => x.fileId === n.id) as Array<Item & { why?: string }>;
    expect(mine.length).toBeGreaterThan(0);
    for (const it of mine) expect(it.why ?? '').not.toContain('hunter2');
  });
});
