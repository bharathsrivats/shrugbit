import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext, updateItem } from '../src/context/vault.js';
import { sortSilos, decideSilo } from '../src/understand/silos.js';
import { ruleSilos } from '../src/context/silo.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

let fake: FakeOllama;
let local: { url: string; local: boolean; remoteAllowed: boolean };
let root: string;
const byText = (frag: string) => listContext(root).find(f => f.body.includes(frag))!;

beforeAll(async () => { fake = await startFakeOllama(); local = { url: fake.url, local: true, remoteAllowed: false }; });
afterAll(async () => { await fake.close(); });
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-sort-'));
  fake.received.length = 0;
  fake.fail.chat = false;
});

const add = (text: string, share: 'personal' | 'private' = 'personal') => addItem({ kind: 'about', text, share }, root);

describe('sorting notes into silos', () => {
  it('sorts unsorted notes, reports what it did, and records who chose each silo', async () => {
    add('Team standup is at 9:30 every day.');
    add('Uses vim keybindings everywhere.');
    add('Email me at maya@example.com');
    const progress: number[] = [];
    const r = await sortSilos(root, { ep: local, onProgress: p => progress.push(p.done) });
    expect([r.files, r.sorted, r.failed, r.keptUser]).toEqual([3, 3, 0, 0]);
    expect(progress[progress.length - 1]).toBe(3);
    expect(byText('standup')).toMatchObject({ silo: 'work', siloBy: 'model' });
    expect(byText('vim')).toMatchObject({ silo: 'style', siloBy: 'model' });
    expect(byText('maya@')).toMatchObject({ silo: 'identity', siloBy: 'model' });
    expect(byText('maya@').siloReason).toMatch(/^rules: email/);
  });

  it('a second run changes nothing', async () => {
    add('Team standup is at 9:30 every day.');
    await sortSilos(root, { ep: local });
    const before = listContext(root).map(f => [f.id, f.silo]);
    const r = await sortSilos(root, { ep: local });
    expect([r.sorted, r.tightened]).toEqual([0, 0]);
    expect(listContext(root).map(f => [f.id, f.silo])).toEqual(before);
  });

  it('a note edited later to contain an email is tightened to identity, never loosened', async () => {
    const f = add('Reads about storage systems.');
    await sortSilos(root, { ep: local });
    expect(byText('storage').silo).toBe('interests');
    const file = path.join(root, 'context', `${f.id}.md`);
    fs.appendFileSync(file, 'Email me at a@b.test\n');
    const r = await sortSilos(root, { ep: local });
    expect(r.tightened).toBe(1);
    expect(byText('storage').silo).toBe('identity');
    // Remove the email: the silo stays locked until the user says otherwise.
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('Email me at a@b.test\n', ''));
    await sortSilos(root, { ep: local });
    expect(byText('storage').silo).toBe('identity');
  });

  it('never touches a silo the user chose', async () => {
    const f = add('The vendor contract is worth 2.4 million dollars.');
    updateItem(f.id, { silo: 'work', siloBy: 'user' }, root);
    const r = await sortSilos(root, { ep: local });
    expect(r.keptUser).toBe(1);
    expect(byText('vendor')).toMatchObject({ silo: 'work', siloBy: 'user' });
  });

  it('a wrong lock is fixed with one click, and the sort job then leaves it alone', async () => {
    add('The vendor contract is worth 2.4 million dollars over three years.');
    await sortSilos(root, { ep: local });
    expect(byText('vendor').effectiveSilo).toBe('money'); // the stand-in model is deliberately over-eager here
    updateItem(byText('vendor').id, { silo: 'work', siloBy: 'user' }, root);
    await sortSilos(root, { ep: local });
    expect(byText('vendor')).toMatchObject({ silo: 'work', siloBy: 'user', effectiveSilo: 'work' });
  });

  it('the strictest of detector, analyst and model wins, with ties going to the detector', () => {
    const r = ruleSilos('Email me at a@b.test');
    expect(decideSilo(r, null, { silo: 'style', reason: 'x' })).toMatchObject({ silo: 'identity', source: 'rules' });
    expect(decideSilo(ruleSilos('plain'), { sensitive: true, reason: 'health' }, { silo: 'work', reason: 'x' })).toMatchObject({ silo: 'health', source: 'analyst' });
    expect(decideSilo(ruleSilos('plain'), null, { silo: 'work', reason: 'x' })).toMatchObject({ silo: 'work', source: 'model' });
    expect(decideSilo(ruleSilos('plain'), null, null)).toBeNull();
  });
});

describe('sorting stays inside the privacy rules', () => {
  it('a remote model server never receives a private note, but the detectors still lock it', async () => {
    add('PRIVATE-SORT-1 Email me at hidden@example.com', 'private');
    add('Team standup is at 9:30 every day.');
    const r = await sortSilos(root, { ep: { url: fake.url, local: false, remoteAllowed: true } });
    expect(fake.received.join('\n')).not.toContain('PRIVATE-SORT-1');
    expect(fake.received.join('\n')).toContain('standup');
    expect(byText('PRIVATE-SORT-1').silo).toBe('identity');
    expect(r.failed).toBe(0);
  });
  it('a remote server is refused unless allowed', async () => {
    add('anything');
    await expect(sortSilos(root, { ep: { url: fake.url, local: false, remoteAllowed: false } })).rejects.toThrow('not on this Mac');
  });
  it('model server down gives an honest error', async () => {
    add('anything');
    await expect(sortSilos(root, { ep: { url: 'http://127.0.0.1:9', local: true, remoteAllowed: false } })).rejects.toThrow('Local AI is not available');
  });
  it('a failing model is counted, and the detectors still tighten what they can', async () => {
    fake.fail.chat = true;
    add('Email me at a@b.test');
    add('Team standup is at 9:30 every day.');
    const r = await sortSilos(root, { ep: local });
    expect(r.failed).toBe(2);
    expect(byText('a@b.test').silo).toBe('identity');
    expect(byText('standup').silo).toBeNull();
  });
});
