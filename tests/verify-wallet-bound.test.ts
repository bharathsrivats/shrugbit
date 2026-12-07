// The wallet's table of questions is bounded: a site that queues a question per page visit (each with a new nonce, each replacing the
// last) grew the sealed wallet from 14 KB to 1.1 MB in 1,498 visits. Past the cap the oldest settled questions are dropped; a question
// that can still be answered is never dropped.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequest, newAppKey, type Statement } from '../src/verify/protocol.js';
import { appRequest, loadWallet, MAX_PENDING_KEPT, submitRequest } from '../src/verify/holder.js';

const walletSize = (root: string) => fs.statSync(path.join(root, 'verify', 'wallet.json')).size;

describe('the wallet keeps a bounded table of questions', () => {
  it('three hundred page visits that each queue the same question keep the table and the file under the cap', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-wallet-bound-'));
    const shop = newAppKey();
    const st: Statement = { type: 'atMost', attr: 'birth_date', max: 20051010 };
    let last = '';
    for (let i = 0; i < 300; i++) last = submitRequest(root, createRequest({ rpId: 'https://shop.example', rpName: 'Shop', secretKeyHex: shop.secretKeyHex, statements: [st], purpose: 'Age check' }), 'web').id;
    const w = loadWallet(root);
    expect(Object.keys(w.pending).length).toBeLessThanOrEqual(MAX_PENDING_KEPT);
    expect(walletSize(root)).toBeLessThan(400_000);
    // The newest question still waits and can be answered.
    expect(w.pending[last]?.status).toBe('pending');
  });
  it('questions that can still be answered are kept even when they are the oldest', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-wallet-bound2-'));
    const keep = appRequest(root, { id: 'g_0123456789ab', vendor: 'ShopBot' }, [{ type: 'inSet', attr: 'region', set: ['US'] }], 'Deals');
    const shop = newAppKey();
    for (let i = 0; i < MAX_PENDING_KEPT + 50; i++) submitRequest(root, createRequest({ rpId: 'https://shop.example', rpName: 'Shop', secretKeyHex: shop.secretKeyHex, statements: [{ type: 'atMost', attr: 'birth_date', max: 20051010 }], purpose: 'Age check' }), 'web');
    const w = loadWallet(root);
    expect(w.pending[keep.id]?.status).toBe('pending');
    expect(Object.keys(w.pending).length).toBeLessThanOrEqual(MAX_PENDING_KEPT);
  });
});
