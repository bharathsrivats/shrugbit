// An answer says only the day it was made (2026-10-10). Every Verify answer carried the moment the person pressed Allow, to
// the millisecond, though nothing checks it: an app that collects an answer later (one it passed on, read with get_proof)
// learned exactly when the person was at their computer. The outsider lens of the 2026-10-10 pass asked what travels beside
// a proof; this is the last such field.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequest, newAppKey, verifyResponse } from '../src/verify/protocol.js';
import { decide, demoIssuersPublic, getDemoCredentials, submitRequest } from '../src/verify/holder.js';

describe('a Verify answer and its time', () => {
  it('carries the day, not the moment, and still verifies', () => {
    const NOW = new Date('2026-10-10T17:56:36.061Z');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-created-day-'));
    getDemoCredentials(root, { balance: 5200 }, 2, NOW);
    const key = newAppKey();
    const req = createRequest({ rpId: 'https://shop.example', rpName: 'Example Shop', secretKeyHex: key.secretKeyHex, statements: [{ type: 'atLeast', attr: 'balance_usd', min: 1000 }], purpose: 'Financing', now: NOW });
    const p = decide(root, submitRequest(root, req, 'app', 'g_0123456789ab', NOW).id, 'allow', NOW);
    expect(p.response!.created).toBe('2026-10-10T00:00:00.000Z');
    expect(JSON.stringify(p.response)).not.toContain('17:56');
    expect(verifyResponse(p.response!, req, { trustedIssuers: demoIssuersPublic(), seen: { nonces: new Set(), commitments: new Set() }, now: NOW }).ok).toBe(true);
  });
});
