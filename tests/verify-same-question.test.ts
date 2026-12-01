// One card per question (2026-10-10, found walking the demo in a browser: the shop's "21 or older?" waited twice, from two
// clicks). The same question from the same asker, asked again while a copy still waits, replaces that copy. Different
// questions, and the same question from another asker, still wait side by side.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequest, newAppKey, type Statement } from '../src/verify/protocol.js';
import { appRequest, decide, getDemoCredentials, loadWallet, pendingById, submitRequest } from '../src/verify/holder.js';

const waiting = (root: string) => Object.values(loadWallet(root).pending).filter(p => p.status === 'pending');

describe('the same question asked again', () => {
  it('a shop asking twice leaves one card, the newer, and it can be answered', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-same-question-'));
    getDemoCredentials(root, { birthDate: '1990-06-15' }, 4);
    const shop = newAppKey();
    const age: Statement = { type: 'atMost', attr: 'birth_date', max: 20051010 };
    const ask = (st: Statement) => submitRequest(root, createRequest({ rpId: 'http://127.0.0.1:3470', rpName: 'Maple & Pine', secretKeyHex: shop.secretKeyHex, statements: [st], purpose: 'Age check' }), 'web');
    const first = ask(age);
    const second = ask(age);
    expect(waiting(root).map(p => p.id)).toEqual([second.id]);
    expect(pendingById(root, first.id)).toMatchObject({ status: 'failed', error: expect.stringMatching(/asked again/) });
    expect(decide(root, second.id, 'allow').status).toBe('allowed');
    // Nothing was decided about the replaced copy, so nothing about it is in the history.
    expect(loadWallet(root).log.length).toBe(1);
  });
  it('different questions, or the same one from another asker, still wait side by side', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-same-question2-'));
    const [a, b] = [newAppKey(), newAppKey()];
    const ask = (key: typeof a, site: string, min: number) => submitRequest(root, createRequest({ rpId: site, rpName: site, secretKeyHex: key.secretKeyHex, statements: [{ type: 'atLeast', attr: 'balance_usd', min }], purpose: 'Check' }), 'web');
    ask(a, 'https://one.example', 1000);
    ask(a, 'https://one.example', 2000);
    ask(b, 'https://two.example', 1000);
    expect(waiting(root).length).toBe(3);
  });
  it('a connected app asking the same thing again: one card', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-same-question3-'));
    const g = { id: 'g_0123456789ab', vendor: 'ShopBot' };
    const st: Statement[] = [{ type: 'inSet', attr: 'region', set: ['US', 'CA'] }];
    appRequest(root, g, st, 'Deals');
    const again = appRequest(root, g, st, 'Deals');
    expect(waiting(root).map(p => p.id)).toEqual([again.id]);
  });
});
