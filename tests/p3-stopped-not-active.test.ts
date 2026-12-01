// BC-3 (2026-11-29): an app stopped on this computer's own list (Revoke when the list of connections could not be saved) is not active,
// so the report does not count it as a connected app. Made-up home folder and app; the ended list is a file in this test's folder.
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGrant, stoppedHere } from '../src/connect/grants.js';
import { recordRevoked } from '../src/connect/revoked-tokens.js';
import { reportFor } from '../src/ui/report.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-p3-stopped-'));
const old = process.env.SHRUGBIT_REVOKED_FILE;
beforeAll(() => { process.env.SHRUGBIT_REVOKED_FILE = path.join(root, 'ended.jsonl'); });
afterAll(() => { if (old === undefined) delete process.env.SHRUGBIT_REVOKED_FILE; else process.env.SHRUGBIT_REVOKED_FILE = old; fs.rmSync(root, { recursive: true, force: true }); });

describe('BC-3: a stopped app is not counted as active', () => {
  it('the report lists the live app and not the stopped one', () => {
    const mk = (vendor: string) => createGrant({ vendor, kinds: ['memory'], shares: ['personal'], mode: 'read' }, root).grant;
    const live = mk('Live App'), stopped = mk('Stopped App');
    expect(recordRevoked(stopped.tokenHash, new Date())).toBe(true);
    expect(stoppedHere(stopped)).toBe(true);
    const d = reportFor(root);
    expect(d.apps.map(a => a.app)).toContain(live.vendor);
    expect(d.apps.map(a => a.app)).not.toContain('Stopped App');
  });
});
