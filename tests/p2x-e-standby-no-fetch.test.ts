// HTTP-3 (2026-11-29): the standby server never fetches an address a stranger names as an app's client document. Loopback only; the name
// lookup is replaced, so a fetch would be seen here and reach nothing.
import { describe, it, expect, afterAll, vi } from 'vitest';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createStandbyHttp } from '../src/standby/http.js';
import { StandbyCore } from '../src/standby/core.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-p2x-standby-'));
afterAll(() => { vi.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('HTTP-3: no fetch before the passphrase', () => {
  it('an address as the client id is refused with no name looked up, by link and by form; the server says it takes none; registering still works', async () => {
    const lookup = vi.spyOn(dns, 'lookup').mockRejectedValue(new Error('no network in this test'));
    for (const d of ['in', 'out']) fs.mkdirSync(path.join(dir, d));
    const origin = 'https://standby.example.test';
    const srv = createStandbyHttp({ core: new StandbyCore({ inDir: path.join(dir, 'in'), outDir: path.join(dir, 'out') }), publicUrl: origin, stateDir: path.join(dir, 'door') });
    await new Promise<void>(r => srv.listen(0, '127.0.0.1', () => r()));
    const port = (srv.address() as { port: number }).port;
    const req = (method: string, p: string, body?: string, headers: Record<string, string> = {}) => new Promise<{ status: number; body: string }>((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { Host: 'standby.example.test', ...headers } }, res => { let b = ''; res.on('data', c => { b += c; }); res.on('end', () => resolve({ status: res.statusCode!, body: b })); });
      r.on('error', reject); if (body) r.write(body); r.end();
    });
    try {
      const q = { response_type: 'code', redirect_uri: 'https://app.example.test/cb', code_challenge: 'a'.repeat(43), code_challenge_method: 'S256', state: 's', resource: `${origin}/mcp` };
      for (const [i, host] of ['stranger.example.test', '10.0.0.1', 'localhost', '[fd00::1]'].entries()) {
        const form = new URLSearchParams({ ...q, client_id: `https://${host}/client-${i}.json` }).toString();
        const got = await req('GET', `/oauth/authorize?${form}`);
        const posted = await req('POST', '/oauth/authorize', form, { 'Content-Type': 'application/x-www-form-urlencoded', Origin: origin });
        for (const r of [got, posted]) { expect(r.status, host).toBe(400); expect(r.body).toContain('not registered'); }
      }
      expect(lookup).not.toHaveBeenCalled();
      expect(JSON.parse((await req('GET', '/.well-known/oauth-authorization-server')).body).client_id_metadata_document_supported).toBe(false);
      const reg = await req('POST', '/oauth/register', JSON.stringify({ client_name: 'Made-up app', redirect_uris: ['https://app.example.test/cb'] }), { 'Content-Type': 'application/json' });
      expect(reg.status).toBe(201);
      const ok = await req('GET', `/oauth/authorize?${new URLSearchParams({ ...q, client_id: JSON.parse(reg.body).client_id })}`);
      expect(ok.status).toBe(200);
      expect(ok.body).toContain('Standby passphrase');
    } finally { await new Promise<void>(r => { srv.close(() => r()); srv.closeAllConnections(); }); }
  });
});
