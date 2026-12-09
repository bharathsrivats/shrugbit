// Adding a hold never gives a connection a piece it could not read before. R4A-1: sentences
// listed to a caretaker are in Data recall, the Share page count and the weekly report. Sample data, temp vaults, no network.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { SUBS, type Silo } from '../src/context/silo.js';
import { createGrant, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { deliveriesOf } from '../src/connect/recall.js';
import { readAccess } from '../src/connect/ledger.js';
import { recordModel, recordUser, sentinelPaths } from '../src/sentinel/state.js';
import { readChain } from '../src/sentinel/chain.js';
import { spanGate } from '../src/sentinel/policy.js';
import { snapshotVault } from '../src/understand/retrieve.js';
import { addChestItem } from '../src/chest/chest.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { renderShare } from '../src/ui/share.js';
import { reportFrom } from '../src/ui/report.js';
import * as ct from '../src/connect/caretaker.js';
import { strictOff } from './helpers/strict-off.js';

const dirs: string[] = [];
afterEach(() => { resetRateLimits(); for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const mk = () => { const d = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-r4a-'))); dirs.push(d); return d; };
type Res = { result?: { content?: Array<{ text?: string }>; structuredContent?: { sentences?: Array<{ id: string; text: string }> } } };
const call = async (root: string, grant: Grant, name: string, args: Record<string, unknown> = {}) => await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant, surface: 'mcp-stdio', fromKey: true }) as Res;
const said = async (root: string, g: Grant) => JSON.stringify(await call(root, g, 'get_context'));
const note = (root: string) => snapshotVault(root).analyses[0];
const sort = (root: string, area: (t: string, heading: boolean) => [Silo, string]) => {
  const a = note(root);
  recordModel(root, a.file.id, a.spans.map(s => { const [silo, sub] = area(s.text, s.unit === 'heading'); return { key: s.key, silo, sub, flag: 'none' as const, margin: 1 }; }), { model: 'qwen', prompt: 'p' });
};

describe('R4A-6 and R4A-2: a hold never gives a heading away', () => {
  it('the heading over Health lines stays withheld when the person keeps them private', async () => {
    const root = mk();
    addItem({ kind: 'note', share: 'public', title: 'Plain', text: 'An opening line about blue plates and cups.\n\n## HEADING what Robin explained on Thursday\n\nI take sertraline for my depression every morning.\n\nI was prescribed sertraline for depression in spring.\n\nThe roadmap deck has four parts for the spring review.' }, root);
    // More than six words, with nothing that points back: a six-word line in a paragraph of its own right after locked lines now takes their lock (follow-on.ts); this line is the control that an everyday line still reads.
    sort(root, (t, h) => (h ? ['other', 'misc'] : /sertraline/.test(t) ? ['health', 'medication'] : ['work', 'projects']));
    const app = createGrant({ vendor: 'Ord', kinds: ['note'], shares: ['public'], days: null }, root).grant;
    const before = await said(root, app);
    expect(before).toContain('roadmap');
    expect(before).not.toContain('HEADING');
    const a = note(root);
    for (const s of a.spans) if (/sertraline/.test(s.text)) recordUser(root, a.file.id, s.key, { hold: true });
    const after = await said(root, app);
    expect(after).toContain('roadmap');
    expect(after).not.toContain('HEADING');
    expect(after).not.toContain('sertraline');
  });

  it('a caretaker that keeps Family lines private does not give their heading to an app allowed only Work', async () => {
    const root = mk();
    addItem({ kind: 'note', share: 'public', title: 'Plain', text: 'HEADMARK opening line about blue plates and cups.\n\n## HEADING plans about the blue house\n\nThe blue plates look good upstairs.\n\nThe green plates look good downstairs.\n\nThe roadmap deck has four parts.' }, root);
    sort(root, (t, h) => (h ? ['other', 'misc'] : /plates/.test(t) ? ['family', 'home'] : ['work', 'projects']));
    const a = note(root);
    recordUser(root, a.file.id, a.spans.find(s => s.unit === 'heading')!.key, { area: 'other' });
    recordUser(root, a.file.id, a.spans.find(s => /roadmap/.test(s.text))!.key, { silo: 'work' });
    ct.setCaretaker(true, root);
    const { grant } = ct.createCaretaker({ vendor: 'Agent', days: null, silos: ['family', 'work', 'shopping', 'learning', 'interests', 'style', 'other'] }, root);
    const app = createGrant({ vendor: 'WorkApp', kinds: ['note'], shares: ['public'], silos: ['work'], days: null }, root).grant;
    expect(await said(root, app)).not.toContain('HEADING');
    const l = (await call(root, grant, 'caretaker_list_unsorted')).result!.structuredContent!.sentences!.filter(s => /plates look/.test(s.text));
    expect(l.length).toBe(2);
    for (const s of l) expect((await call(root, grant, 'caretaker_set_decision', { id: s.id, change: { keep_private: true } })).result!.content![0].text).toMatch(/Applied/);
    const after = await said(root, app);
    expect(after).toContain('roadmap');
    expect(after).not.toContain('HEADING');
    expect(note(root).spans.find(s => s.unit === 'heading')!.areaConfirmed).toBe(false);
  });

  it('property: no single hold, nor a second one, enlarges what any connection may read', () => {
    let x = 20261128;
    const rnd = (n: number) => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return (x >>> 8) % n; };
    const areas: Silo[] = ['work', 'family', 'health', 'other', 'style', 'learning'];
    const extra = ['', '', '', '', 'Keep this between us. ', 'I take sertraline for depression. '];
    let checked = 0;
    let readable = 0;
    for (let n = 0; n < 16; n++) {
      const root = mk();
      let k = 0;
      const line = () => `${extra[rnd(extra.length)]}Line ${n} ${k++} has the plain tall chairs.`;
      const body = ['Opening words about chairs and lamps.'];
      for (let h = 0; h < 2; h++) { body.push(`${h ? ['##', '###'][rnd(2)] : '##'} Heading ${h} about chairs`); for (let i = 0; i < 2 + rnd(4); i++) body.push(line()); }
      addItem({ kind: 'note', share: 'public', title: 'Plain', text: body.join('\n\n') }, root);
      const a = note(root);
      recordModel(root, a.file.id, a.spans.filter(s => s.unit === 'heading' || rnd(8)).map(s => { const silo = s.unit === 'heading' ? 'other' as Silo : areas[rnd(areas.length)]; return { key: s.key, silo, sub: silo === 'other' ? 'misc' : SUBS[silo][0], flag: 'none' as const, margin: 1 }; }), { model: 'qwen', prompt: 'p' });
      for (const s of a.spans) {
        const r = rnd(5);
        if (r === 0) recordUser(root, a.file.id, s.key, s.unit === 'heading' ? { area: 'other' } : { silo: areas[rnd(areas.length)] });
        else if (r === 1 && s.unit !== 'heading') recordUser(root, a.file.id, s.key, { silo: areas[rnd(areas.length)], release: true });
      }
      const lists: Array<Silo[] | undefined> = [undefined, ['work'], ['work', 'other'], ['family', 'work'], ['style', 'work'], ['health', 'other'], ['learning', 'other', 'work', 'style', 'family']];
      const grants = lists.map((silos, i) => createGrant({ vendor: `App ${i}`, kinds: ['note'], shares: ['public'], ...(silos ? { silos } : {}), days: null }, root).grant);
      const sets = () => { const spans = note(root).spans; return grants.map(g => new Set(spans.filter(s => spanGate(g, s) === null).map(s => s.text))); };
      const step = (key: string) => {
        const before = sets();
        recordUser(root, a.file.id, key, { hold: true });
        const after = sets();
        after.forEach((set, i) => { readable += set.size; for (const t of set) { checked++; expect(before[i].has(t), `note ${n}, app ${i}: "${t}" became readable`).toBe(true); } });
      };
      const keys = [...new Set(note(root).spans.map(s => s.key))];
      for (const key of keys) {
        const was = note(root).spans.find(s => s.key === key)!.user;
        step(key);
        step(keys[rnd(keys.length)]);
        recordUser(root, a.file.id, key, was);
      }
    }
    expect(readable).toBeGreaterThan(300);
    expect(checked).toBeGreaterThan(300);
  }, 60_000);

  it('a plain hold keeps the person\'s own filing of the line', () => {
    const root = mk();
    addItem({ kind: 'note', share: 'public', title: 'Plain', text: 'The tall ladder stands behind the shed.' }, root);
    const a = note(root);
    recordUser(root, a.file.id, a.spans[0].key, { silo: 'health' });
    recordUser(root, a.file.id, a.spans[0].key, { hold: true });
    expect(note(root).spans[0].user).toMatchObject({ silo: 'health', hold: true });
  });
});

describe('R4A-1: sentences given to a caretaker are recorded as deliveries', () => {
  it('Data recall, the Share page count and the weekly report all have them', async () => {
    const root = mk();
    const item = addItem({ kind: 'note', share: 'public', text: 'CELL-A the tall ladder stands behind the shed.' }, root);
    ct.setCaretaker(true, root);
    const { grant } = ct.createCaretaker({ vendor: 'Agent', days: null }, root);
    const s = note(root).spans.find(x => x.text.includes('CELL-A'))!;
    expect((await call(root, grant, 'caretaker_list_unsorted')).result!.structuredContent!.sentences!.length).toBe(1);
    const d = deliveriesOf(item.id, { root });
    expect(d.deliveries.map(x => [x.app, x.tool, x.precision, x.keys])).toEqual([['Agent', 'caretaker_list_unsorted', 'sentence', [s.key]]]);
    recordUser(root, item.id, s.key, { hold: true });
    expect(deliveriesOf(item.id, { root, key: s.key }).deliveries.map(x => x.sentence)).toEqual([true]);
    const access = readAccess(root);
    const egress = readChain<{ grant: string; delivered: string[] }>(sentinelPaths(root).egress).entries.filter(e => e.type === 'egress').map(e => ({ ts: e.ts, ...e.data }));
    const r = reportFrom({ access, egress, areaOf: () => 'other', active: [], now: Date.now() });
    expect(r.apps.find(x => x.grantId === grant.id)).toMatchObject({ reads: 1, sentences: 1 });
    const page = (rows: typeof access) => renderShare({ grants: [grant], access: rows, noteTitles: {}, mcpUrl: 'http://127.0.0.1:1/mcp', projectDir: '/x', home: '/h', counts: { shareable: 0, privateCount: 0, unreviewed: 0 }, presets: [], slices: {} } as never, 'n');
    expect(page(access)).toContain('<td>1</td>');
    expect(page([])).not.toContain('<td>1</td>');
  });

  it('a chest item is not listed and is not recorded as delivered', async () => {
    const root = mk();
    addItem({ kind: 'note', share: 'public', text: 'CELL-A the tall ladder stands behind the shed.' }, root);
    const held = addItem({ kind: 'note', share: 'public', text: 'The gate tag reads QZ-7741-LLAMA today.' }, root);
    encryptVault(root, { keychain: false, passphrase: 'caretaker test passphrase long' });
    addChestItem({ label: 'tag', value: 'QZ-7741-LLAMA', kind: 'text' }, root);
    ct.setCaretaker(true, root);
    const { grant } = ct.createCaretaker({ vendor: 'Agent', days: null }, root);
    expect(JSON.stringify(await call(root, grant, 'caretaker_list_unsorted'))).not.toContain('LLAMA');
    expect(deliveriesOf(held.id, { root }).deliveries).toEqual([]);
  });
});
