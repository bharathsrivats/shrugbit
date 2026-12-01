// Red team 2026-11-15, F5: an Iron Chest question whose item is named "Region" has the key "chest:region:...", and the
// budget for the attested region fact read the second part of every key as the fact's name. So refused chest questions
// named "Region" spent the region proof budget, across all apps, and a site could use up the person's region answers for
// the month without ever asking about the region.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequest, newAppKey, type Statement } from '../src/verify/protocol.js';
import { decide, getDemoCredentials, submitRequest, walletSummary } from '../src/verify/holder.js';

const ask = (root: string, key: ReturnType<typeof newAppKey>, rpId: string, st: Statement, decision: 'allow' | 'deny') =>
  decide(root, submitRequest(root, createRequest({ rpId, rpName: rpId, secretKeyHex: key.secretKeyHex, statements: [st], purpose: 'Check' }), 'web').id, decision);

describe('a chest question named like a fact spends only the chest item, never the fact', () => {
  it('four denied chest "Region" questions leave the region proof budget untouched', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-rt1115-region-'));
    getDemoCredentials(root, { region: 'US' }, 5);
    const prober = newAppKey();
    for (const min of [5, 6, 7, 8]) expect(ask(root, prober, 'https://prober.example', { type: 'chest', ask: 'Region', op: 'atLeast', min }, 'deny').status).toBe('denied');
    expect(walletSummary(root).budget.region.used).toBe(0);
    // Another site's honest region question is still answered with a proof, and the same prober's own too.
    const shop = ask(root, newAppKey(), 'https://shop.example', { type: 'inSet', attr: 'region', set: ['US', 'CA'] }, 'allow');
    expect(shop.status, shop.error).toBe('allowed');
    const again = ask(root, prober, 'https://prober.example', { type: 'inSet', attr: 'region', set: ['US'] }, 'allow');
    expect(again.status, again.error).toBe('allowed');
    expect(walletSummary(root).budget.region.used).toBe(2);
  });
});
