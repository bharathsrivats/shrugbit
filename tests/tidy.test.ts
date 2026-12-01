// Tidy up: copies, one-offs that have passed, and notes with nothing lasting in them are offered to the person, who decides
// each one; nothing is removed without them, a "Keep" is remembered for that exact text, and the Trash can be undone.
// Asked for on 2026-10-03: keep the vault purposeful, since clutter crowds the context and the passages apps get.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { addItem, listContext, listTrash, updateItem } from '../src/context/vault.js';
import { keepNotes, tidySuggestions } from '../src/context/tidy.js';
import { createUiServer } from '../src/server.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const vault = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-tidy-')); roots.push(r); return r; };
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const offered = (root: string) => new Map(tidySuggestions(root).items.map(i => [i.title, i]));

describe('what is offered', () => {
  it('the shorter of two copies, against the one that stays; a different note is not', () => {
    const root = vault();
    addItem({ kind: 'note', title: 'Bread', text: 'Sourdough: 500g flour, 350g water, 10g salt, 100g starter. Bake at 240C for 40 minutes.', share: 'personal', created: daysAgo(30) }, root);
    addItem({ kind: 'note', title: 'Bread again', text: 'Sourdough: 500g flour, 350g water, 10g salt, 100g starter.', share: 'personal', created: daysAgo(10) }, root);
    addItem({ kind: 'note', title: 'Pizza', text: 'Pizza dough: 500g flour, 325g water, 15g salt, 3g yeast. Rest it overnight.', share: 'personal' }, root);
    addItem({ kind: 'note', title: 'Pizza (pasted twice)', text: 'Pizza dough: 500g flour, 325g water, 15g salt, 3g yeast. Rest it overnight!', share: 'personal', created: daysAgo(40) }, root);
    const o = offered(root);
    expect(o.get('Bread again')?.kind).toBe('copy');
    expect(o.get('Bread again')?.why).toMatch(/^Everything in it is also in "Bread" \(\d{4}-\d{2}-\d{2}\), which stays\.$/);
    expect(o.get('Pizza (pasted twice)')?.why).toMatch(/^Says the same as "Pizza" \(\d{4}-\d{2}-\d{2}\), which stays\.$/);
    expect(o.has('Bread')).toBe(false);
    expect(o.has('Pizza')).toBe(false);
  });

  it('an everyday note older than 60 days whose every line is a task, a dated plan or a passing situation', () => {
    const root = vault();
    const text = '- [ ] Call the plumber about the leak by Friday\n- [ ] Pick up the dry cleaning on Tuesday';
    addItem({ kind: 'note', title: 'Errands, March', text, share: 'personal', created: daysAgo(90) }, root);
    addItem({ kind: 'note', title: 'Errands, this week', text: '- [ ] Return the library books by Thursday\n- [ ] Buy stamps on Monday', share: 'personal', created: daysAgo(10) }, root);
    addItem({ kind: 'note', title: 'Travel', text: '- [ ] Book the train by Friday\n\nI always prefer an aisle seat on long trips.', share: 'personal', created: daysAgo(90) }, root);
    addItem({ kind: 'skill', title: 'Release steps', text: '1. Tag the build\n2. Upload it by Friday', share: 'personal', created: daysAgo(90) }, root);
    const o = offered(root);
    expect(o.get('Errands, March')?.kind).toBe('past one-off');
    // Too recent, holds a lasting line, or a skill: not offered.
    for (const t of ['Errands, this week', 'Travel', 'Release steps']) expect(o.has(t), t).toBe(false);
  });

  it('a note every line of which the fixed rules dropped as holding nothing lasting', () => {
    const root = vault();
    addItem({ kind: 'note', title: 'Scratch', text: 'ok\n\nlol', share: 'personal' }, root);
    addItem({ kind: 'note', title: 'Half', text: 'ok\n\nMy sister moved to Lisbon.', share: 'personal' }, root);
    const o = offered(root);
    expect(o.get('Scratch')?.kind).toBe('nothing kept');
    expect(o.has('Half')).toBe(false);
  });

  it('nothing is removed by looking; a Keep holds for that exact text, and an edit asks again', () => {
    const root = vault();
    const n = addItem({ kind: 'note', title: 'Scratch', text: 'ok\n\nlol', share: 'personal' }, root);
    const before = listContext(root).length;
    const item = offered(root).get('Scratch')!;
    expect(listContext(root).length).toBe(before);
    keepNotes([item.key], root);
    expect(offered(root).has('Scratch')).toBe(false);
    updateItem(n.id, { kind: 'memory' }, root); // metadata only: the text, and so the Keep, are unchanged
    expect(offered(root).has('Scratch')).toBe(false);
    fs.writeFileSync(path.join(root, 'context', `${n.id}.md`), fs.readFileSync(path.join(root, 'context', `${n.id}.md`), 'utf8').replace('lol', 'ok ok'));
    expect(offered(root).has('Scratch')).toBe(true);
  });
});

describe('what real clutter looks like (version 2)', () => {
  it('a copy edited a little, against the one that stays; a different recipe with shared words is not', () => {
    const root = vault();
    addItem({ kind: 'note', title: 'Roast', text: 'Sunday roast: 1.6 kg chicken, 190C for 90 minutes, rest 15 minutes, potatoes in the fat for the last 45 minutes.', share: 'personal', created: daysAgo(200) }, root);
    addItem({ kind: 'note', title: 'Roast (copy)', text: 'Sunday roast: 1.6 kg chicken, 190C for 85 minutes, rest 15 minutes, potatoes in the fat for the last 45 minutes, peas.', share: 'personal', created: daysAgo(100) }, root);
    addItem({ kind: 'note', title: 'Lamb', text: 'Lamb shoulder: 2 kg, 160C for 4 hours, rest 20 minutes, rosemary and garlic, potatoes underneath.', share: 'personal', created: daysAgo(150) }, root);
    const o = offered(root);
    const copy = o.get('Roast') ?? o.get('Roast (copy)');
    expect(copy?.kind).toBe('copy');
    expect(copy?.why).toMatch(/^Almost everything in it is also in "Roast(?: \(copy\))?" \(\d{4}-\d{2}-\d{2}\), which stays\.$/);
    expect(o.has('Lamb')).toBe(false);
  });

  it('a past plan for one day, mixed with ordinary lines; a birthday, a standing appointment and a recent plan are not', () => {
    const root = vault();
    addItem({ kind: 'note', title: 'Lena 40', text: 'Lena turns forty - Sat 14 June 19:00 at the boathouse\n\nBring the lemon cake\n\nGift: wine glasses, order them online\n\nParking is behind the hall', share: 'personal', created: daysAgo(120) }, root);
    addItem({ kind: 'note', title: 'Dad', text: "Dad's birthday: 3 March. He likes single malt.", share: 'personal', created: daysAgo(300) }, root);
    addItem({ kind: 'note', title: 'Piano', text: 'Piano lesson every Thursday 17:00 with Mrs Okafor, bring the grade 4 book.', share: 'personal', created: daysAgo(300) }, root);
    addItem({ kind: 'note', title: 'Dinner Fri 3 Oct', text: 'Table for four at 19:30, booked under my name.', share: 'personal', created: daysAgo(5) }, root);
    const o = offered(root);
    expect(o.get('Lena 40')?.kind).toBe('past one-off');
    for (const t of ['Dad', 'Piano', 'Dinner Fri 3 Oct']) expect(o.has(t), t).toBe(false);
  });

  it('a pasted receipt, a forwarded chain, a placeholder; ordinary notes with a price or a "share" are not', () => {
    const root = vault();
    addItem({ kind: 'note', title: 'Coop', text: 'COOP 365\nMILK 1L 12,95\nRYE BREAD 25,00\nBANANAS 14,50\nTOTAL 52,45\nCARD ****1234', share: 'personal' }, root);
    addItem({ kind: 'note', title: 'fwd', text: 'URGENT!!! From tomorrow every message you send will be public. Share this with all your contacts before midnight!', share: 'personal' }, root);
    addItem({ kind: 'note', title: 'x', text: 'test', share: 'personal' }, root);
    addItem({ kind: 'note', title: 'Bike', text: 'My bike was 450 euros; I ride it to work on dry days.', share: 'personal' }, root);
    addItem({ kind: 'note', title: 'Kids', text: 'The kids share a room until the loft is done.', share: 'personal' }, root);
    const o = offered(root);
    expect(o.get('Coop')?.kind).toBe('receipt or ticket');
    expect(o.get('fwd')?.kind).toBe('chain or spam');
    expect(o.get('x')?.kind).toBe('nothing kept');
    for (const t of ['Bike', 'Kids']) expect(o.has(t), t).toBe(false);
  });
});

describe('the Tidy up card', () => {
  const root = vault();
  let server: http.Server;
  let origin = '';
  beforeAll(async () => {
    const port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
    origin = `http://127.0.0.1:${port}`;
    server = createUiServer({ port, mcpPort: port + 1, root });
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  });
  afterAll(() => { server.close(); });
  const post = async (p: string, body: unknown) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };

  it('moves an offered note to the Trash, lists it there, and puts it back as it was', async () => {
    const n = addItem({ kind: 'note', title: 'Scratch', text: 'ok\n\nlol', share: 'personal' }, root);
    const list = await post('/api/tidy/list', {});
    expect(list.json.items.map((i: { id: string }) => i.id)).toContain(n.id);
    expect((await post('/api/tidy/trash', { ids: [n.id] })).json.moved).toBe(1);
    expect(listContext(root).some(f => f.id === n.id)).toBe(false);
    const trash = (await post('/api/tidy/list', {})).json.trash as Array<{ name: string; title: string }>;
    expect(trash[0].title).toBe('Scratch');
    // When it was moved, as a time the page shows in the person's own time zone.
    expect(Math.abs(Date.parse((trash[0] as unknown as { moved: string }).moved) - Date.now())).toBeLessThan(60_000);
    const back = await post('/api/trash/restore', { name: trash[0].name });
    expect(back.json.id).toBe(n.id);
    const again = listContext(root).find(f => f.id === n.id)!;
    expect(again.body).toBe('ok\n\nlol');
    expect(listTrash(root).length).toBe(0);
  });

  it('a name the Trash does not hold is refused, and no path can be given', async () => {
    for (const name of ['../context/x.md', 'nope.md', '/etc/passwd']) expect((await post('/api/trash/restore', { name })).status, name).toBe(404);
  });
});
