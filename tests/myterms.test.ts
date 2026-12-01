// IEEE 7012 (MyTerms), 2026-10-21: every app connection is proffered the person's agreement (SD-BY 0.9, service delivery
// only) when it connects, in both protocol versions, and the proffer is recorded. Proffered and recorded, never "signed".
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { readAccess } from '../src/connect/ledger.js';
import { KINDS } from '../src/context/doc.js';

describe('MyTerms on connect', () => {
  it('is proffered in the greeting of both protocol versions and recorded in the ledger', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-myterms-'));
    const g = createGrant({ vendor: 'Trip app', kinds: [...KINDS], shares: ['personal'], silos: ['interests'] }, root).grant;
    const grant = loadGrants(root).find(x => x.id === g.id)!;
    resetRateLimits();
    for (const method of ['initialize', 'server/discover']) {
      const r = await handleMcp({ jsonrpc: '2.0', id: 1, method, params: { protocolVersion: '2025-06-18' } }, { root, grant, surface: 'mcp-stdio' }) as { result: { instructions: string } };
      expect(r.result.instructions, method).toMatch(/IEEE 7012 \(MyTerms\) agreement SD-BY 0\.9 \(https:\/\/customercommons\.org\/myterm\/SD-BY\/0\.9\/\)/);
      expect(r.result.instructions, method).not.toMatch(/signed/i);
    }
    expect(readAccess(root, 10).some(a => a.action === 'initialize' && /MyTerms SD-BY 0\.9 proffered/.test(a.detail ?? ''))).toBe(true);
    fs.rmSync(root, { recursive: true, force: true });
  });
});
