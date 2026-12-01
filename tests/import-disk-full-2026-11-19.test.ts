// A full disk during an import commit is said in a plain sentence (2026-11-19). Before, the person saw the system's
// "ENOSPC: no space left on device, write".
import { describe, it, expect, vi, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';

const full = { after: -1, n: 0 };
vi.mock('../src/context/vault.js', async (orig) => {
  const real = await orig<typeof import('../src/context/vault.js')>();
  return {
    ...real,
    addItem: (...a: Parameters<typeof real.addItem>) => {
      if (full.after >= 0 && full.n++ >= full.after) throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
      return real.addItem(...a);
    },
  };
});
const { createUiServer } = await import('../src/server.js');
const { writeZip } = await import('../src/import/index.js');
const { sampleChatgptExport } = await import('../src/import/sample-export.js');
const { listContext } = await import('../src/context/vault.js');

const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const cleanup: Array<() => void> = [];
afterAll(() => { for (const c of cleanup) c(); });

async function run(after: number) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-full-'));
  const port = await freePort();
  const server: http.Server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  cleanup.push(() => { server.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const origin = `http://127.0.0.1:${port}`;
  full.after = -1;
  const p = await (await fetch(`${origin}/api/import/preview`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': 'x.zip', Origin: origin }, body: writeZip(sampleChatgptExport(), { date: new Date('2026-09-01T00:00:00Z') }) })).json() as any;
  full.after = after; full.n = 0;
  const r = await fetch(`${origin}/api/import/commit`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ token: p.token, share: 'private' }) });
  full.after = -1;
  return { status: r.status, error: String(((await r.json()) as any).error), saved: listContext(root).length, docs: p.report.docs as number };
}

describe('a full disk during the import commit', () => {
  it('says so in plain words when nothing was written', async () => {
    const r = await run(0);
    expect(r.status).toBe(507);
    expect(r.error).toBe('There is not enough disk space on this computer, so nothing was imported. Free some space, then choose the files and try again.');
    expect(r.error).not.toMatch(/ENOSPC|write/);
    expect(r.saved).toBe(0);
  });
  it('says how many were saved when the disk fills part way', async () => {
    const r = await run(3);
    expect(r.error).toBe(`There is not enough disk space on this computer, so only 3 of ${r.docs} notes were saved. Free some space, then choose the same files again: the notes already saved are skipped.`);
    expect(r.saved).toBe(3);
  });
});
