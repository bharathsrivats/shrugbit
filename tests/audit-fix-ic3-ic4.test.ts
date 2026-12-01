// Audit 2026-11-19, IC-3 and IC-4: who may loosen the Iron Chest over HTTP.
//  IC-3: removing an item (its value is then shared everywhere) and turning on yes-or-no questions about an amount needed no finger on a Mac
//        with Touch ID on, and no passphrase on a server: a copied session cookie could do both. Reveal and opening a closed area already
//        asked for the person (rule 3: only the person loosens).
//  IC-4: with Touch ID on, a damaged key-settings file read as "no Touch ID", so Reveal opened with no finger (rule 2: fail closed).
// Made-up values in temporary vaults; the Touch ID chip is a shell script that answers yes or no from a file.
import { describe, it, expect, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import { addChestItem, listChest } from '../src/chest/chest.js';
import { custodyFile, saveCustody } from '../src/secure/custody.js';
import { localCookieName, readLocalKey } from '../src/secure/local-key.js';
import { keepEnv } from './helpers/env.js';
import { chip, cleanup, hosted, listen, PASS, req, sealedVault, signIn } from './helpers/fix-hosted.js';

const ID = '532-71-9046';
const restore = keepEnv(['SHRUGBIT_TOUCHID_HELPER']);
afterEach(() => restore());
afterAll(cleanup);

const plant = (root: string) => { addChestItem({ label: 'Social', kind: 'id', value: ID }, root); addChestItem({ label: 'Salary', kind: 'money', value: '$87,250' }, root); };
const idOf = (root: string, kind: string) => listChest(root).find(i => i.kind === kind)!.id;

async function touchIdMac(tag: string) {
  const root = sealedVault(tag, plant);
  const c = chip();
  process.env.SHRUGBIT_TOUCHID_HELPER = c.helper;
  saveCustody(root, { v: 1, leaseHours: null, panic: null, salt: 'a'.repeat(43), passkeys: [], enclaves: [{ id: 'e1', blob: 'blob', peer: 'peer', guard: 'fingerprint', created: new Date().toISOString() }] });
  const port = await listen(root, { localAuth: true });
  const host = `localhost:${port}`;
  const cookie = `${localCookieName(port)}=${readLocalKey(root)!}`;
  const call = (p: string, body: unknown) => req(port, 'POST', p, { body, cookie, host, origin: `http://${host}` });
  return { root, c, call };
}

describe('IC-3 on a Mac with Touch ID on: removing an item and opening questions take a finger', () => {
  it('no finger: refused and nothing changes; a finger: both go through; turning questions off needs no finger', async () => {
    const { root, c, call } = await touchIdMac('ic3-mac');
    const id = idOf(root, 'id');
    const money = idOf(root, 'money');
    c.finger('no');
    const del = await call('/api/chest/delete', { id });
    expect(del.status).toBe(401);
    expect(del.json().error).toMatch(/Touch ID did not confirm it, so the item stays in the chest/);
    expect(listChest(root).some(i => i.id === id)).toBe(true);
    const ask = await call('/api/chest/ask', { id: money, ask: { name: 'annual income', limit: 5 } });
    expect(ask.status).toBe(401);
    expect(listChest(root).find(i => i.id === money)!.ask).toBeUndefined();
    c.finger('yes');
    expect((await call('/api/chest/ask', { id: money, ask: { name: 'annual income', limit: 5 } })).status).toBe(200);
    expect(listChest(root).find(i => i.id === money)!.ask?.name).toBe('annual income');
    c.finger('no');
    expect((await call('/api/chest/ask', { id: money, ask: null })).status, 'switching questions off is tightening').toBe(200);
    expect(listChest(root).find(i => i.id === money)!.ask).toBeUndefined();
    c.finger('yes');
    expect((await call('/api/chest/delete', { id })).status).toBe(200);
    expect(listChest(root).some(i => i.id === id)).toBe(false);
    expect((await call('/api/chest/delete', { id })).status, 'an item that is not there').toBe(404);
  }, 60_000);
});

describe('IC-4 on a Mac with Touch ID on: a damaged key-settings file refuses', () => {
  it('Reveal, removing an item and opening questions are refused in words, no value is shown, and the file is left as it is', async () => {
    const { root, c, call } = await touchIdMac('ic4-mac');
    const id = idOf(root, 'id');
    c.finger('no');
    fs.writeFileSync(custodyFile(root), 'this is not json {');
    for (const [p, body] of [['/api/chest/reveal', { id }], ['/api/chest/delete', { id }], ['/api/chest/ask', { id: idOf(root, 'money'), ask: { name: 'annual income', limit: 5 } }], ['/api/closed/open', { silo: 'health' }]] as const) {
      const r = await call(p, body);
      expect(r.status, p).toBe(503);
      expect(r.json().error, p).toMatch(/cannot read its key settings/);
      expect(r.text, p).not.toContain('9046');
    }
    expect(listChest(root)).toHaveLength(2);
    expect(fs.readFileSync(custodyFile(root), 'utf8')).toBe('this is not json {');
  }, 60_000);
});

describe('IC-3 on a server: removing an item and opening questions take the passphrase, as Reveal does', () => {
  it('a session alone is refused; a wrong passphrase is refused; the right one goes through', async () => {
    const { root, port } = await hosted('ic3-server', plant);
    const s = await signIn(port);
    expect(s.status).toBe(200);
    const call = (p: string, body: unknown) => req(port, 'POST', p, { body, cookie: s.cookie });
    const id = idOf(root, 'id');
    const money = idOf(root, 'money');
    const ask0 = await call('/api/chest/ask', { id: money, ask: { name: 'annual income', limit: 5 } });
    expect(ask0.status).toBe(400);
    expect(ask0.json().error).toMatch(/passphrase/);
    const del0 = await call('/api/chest/delete', { id });
    expect(del0.status).toBe(400);
    expect(del0.json().error, 'the page asks for the passphrase when it sees this word').toMatch(/passphrase/);
    expect((await call('/api/chest/delete', { id, secret: 'not the passphrase at all' })).status).toBe(401);
    expect(listChest(root).some(i => i.id === id)).toBe(true);
    expect(listChest(root).find(i => i.id === money)!.ask).toBeUndefined();
    expect((await call('/api/chest/ask', { id: money, ask: { name: 'annual income', limit: 5 }, secret: PASS })).status).toBe(200);
    expect((await call('/api/chest/delete', { id, secret: PASS })).status).toBe(200);
    expect(listChest(root).some(i => i.id === id)).toBe(false);
  }, 60_000);
});
