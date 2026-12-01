// Audit 2026-11-19, TRP-4: a line the person chose to keep private ("Keep private") was sent to the model server by the sweep,
// to a rented one off this computer too when the person allowed it for notes that are not private. needsModel had no test for
// the person's hold. Made-up data only; the stand-in model server records every text it receives.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { needsModel, sweep } from '../src/sentinel/sweep.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

const made: string[] = [];
const tmp = (tag: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-trp4-${tag}-`)); made.push(d); return d; };
const spanWith = (root: string, id: string, frag: string) => analyzeVault(root).find(a => a.file.id === id)!.spans.find(s => s.text.includes(frag))!;

let fake: FakeOllama;
beforeAll(async () => { fake = await startFakeOllama(); });
afterAll(async () => { await fake.close(); for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

describe('TRP-4: "Keep private" keeps a line away from every model', () => {
  const cases = [
    { name: 'a rented model server, embedding sorter', ep: { local: false, remoteAllowed: true }, opts: {} },
    { name: 'a rented model server, language model alone', ep: { local: false, remoteAllowed: true }, opts: { embed: false, batch: 4 } },
    { name: 'the model on this computer, embedding sorter', ep: { local: true, remoteAllowed: false }, opts: {} },
    { name: 'the model on this computer, language model alone', ep: { local: true, remoteAllowed: false }, opts: { embed: false, batch: 4 } },
  ];
  for (const c of cases) {
    it(`${c.name}: the held line is never sent, the plain line beside it is (control)`, async () => {
      const root = tmp('sweep');
      const n = addItem({ kind: 'note', title: 'Weekly notes', text: 'Quillmoor hearing moved to the second week.\nBake the bread at two hundred degrees.', share: 'personal' }, root);
      recordUser(root, n.id, spanWith(root, n.id, 'Quillmoor').key, { hold: true });
      fake.received.length = 0;
      await sweep(root, { ep: { url: fake.url, ...c.ep }, review: false, ...c.opts });
      const heard = fake.received.join('\n');
      expect(heard, 'control: the ordinary line is sorted').toContain('Bake the bread');
      expect(heard).not.toContain('Quillmoor');
      const after = spanWith(root, n.id, 'Quillmoor');
      expect(needsModel(after), 'a held line needs no model').toBe(false);
      expect({ state: after.state, why: after.why }).toEqual({ state: 'pending', why: 'you chose to keep this private' });
    });
  }

  it('once the person lets the line go, the next sweep sorts it', async () => {
    const root = tmp('released');
    const n = addItem({ kind: 'note', text: 'Quillmoor hearing moved to the second week.', share: 'personal' }, root);
    const key = spanWith(root, n.id, 'Quillmoor').key;
    recordUser(root, n.id, key, { hold: true });
    recordUser(root, n.id, key, null);
    expect(needsModel(spanWith(root, n.id, 'Quillmoor'))).toBe(true);
    fake.received.length = 0;
    await sweep(root, { ep: { url: fake.url, local: true, remoteAllowed: false }, review: false });
    expect(fake.received.join('\n')).toContain('Quillmoor');
  });
});
