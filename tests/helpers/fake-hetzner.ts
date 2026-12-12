// A fake Hetzner Cloud API on a loopback port, for tests of `shrugbit backup-server`. The real API is never called by any test:
// that would rent a real server and spend the maintainer's money. Every request is recorded, including the Authorization header.
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface Seen { method: string; path: string; auth: string | undefined; body: any } // eslint-disable-line @typescript-eslint/no-explicit-any
export const FAKE_ROOT_PASSWORD = 'FAKE-ROOT-PASSWORD-9f3a1c77';

export interface FakeHetzner {
  url: string;
  seen: Seen[];
  servers: Map<number, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  keys: Map<number, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  /** Set to make the next matching request answer with this status and message (the message may carry the token, to test redaction). */
  failNext: { match: RegExp; status: number; message: string } | null;
  /** Answer every request with a redirect to this address. */
  redirectTo: string | null;
  posts(): Seen[];
  close(): Promise<void>;
}

const price = (g: string) => ({ net: g, gross: g });

export async function startFakeHetzner(expectedToken: string): Promise<FakeHetzner> {
  let nextId = 1000;
  const f: FakeHetzner = {
    url: '', seen: [], servers: new Map(), keys: new Map(), failNext: null, redirectTo: null,
    posts() { return f.seen.filter(s => s.method === 'POST' || s.method === 'DELETE'); },
    close: () => new Promise(r => srv.close(() => r())),
  };
  const types = [
    { id: 1, name: 'cx22', cores: 2, memory: 4, disk: 40, deprecated: false, prices: [{ location: 'nbg1', price_monthly: price('3.7900') }, { location: 'hel1', price_monthly: price('3.9900') }] },
    { id: 2, name: 'cpx11', cores: 2, memory: 2, disk: 40, deprecated: false, prices: [{ location: 'nbg1', price_monthly: price('4.1500') }, { location: 'hel1', price_monthly: price('4.1500') }] },
    { id: 3, name: 'cx11', cores: 1, memory: 2, disk: 20, deprecated: true, prices: [{ location: 'nbg1', price_monthly: price('2.0000') }] },
    { id: 4, name: 'ccx13', cores: 2, memory: 8, disk: 80, deprecated: false, prices: [{ location: 'nbg1', price_monthly: price('12.0000') }] },
    { id: 5, name: 'cax11', cores: 2, memory: 4, disk: 40, deprecated: false, prices: [{ location: 'nbg1', price_monthly: price('1.0000') }] },
  ];
  const dcs = [
    { name: 'nbg1-dc3', location: { name: 'nbg1' }, server_types: { available: [1, 2, 3, 4] } }, // type 5 is not available anywhere
    { name: 'hel1-dc2', location: { name: 'hel1' }, server_types: { available: [1, 2] } },
  ];
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', c => { raw += c; });
    req.on('end', () => {
      let body: any = null; // eslint-disable-line @typescript-eslint/no-explicit-any
      try { body = raw ? JSON.parse(raw) : null; } catch { /* none */ }
      const path = req.url ?? '';
      f.seen.push({ method: req.method ?? '', path, auth: req.headers.authorization, body });
      const send = (status: number, json: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(json)); };
      if (f.redirectTo) { res.writeHead(302, { location: f.redirectTo }); return res.end(); }
      if (req.headers.authorization !== `Bearer ${expectedToken}`) return send(401, { error: { code: 'unauthorized', message: 'unable to authenticate' } });
      if (f.failNext && f.failNext.match.test(`${req.method} ${path}`)) { const x = f.failNext; f.failNext = null; return send(x.status, { error: { code: 'x', message: x.message } }); }
      const m = req.method;
      if (m === 'GET' && path === '/pricing') return send(200, { pricing: { currency: 'EUR', primary_ips: [{ type: 'ipv4', prices: [{ location: 'nbg1', price_monthly: price('0.5000') }, { location: 'hel1', price_monthly: price('0.5000') }] }] } });
      if (m === 'GET' && path.startsWith('/server_types')) return send(200, { server_types: types, meta: { pagination: { next_page: null } } });
      if (m === 'GET' && path.startsWith('/datacenters')) return send(200, { datacenters: dcs });
      if (m === 'POST' && path === '/ssh_keys') { const id = nextId++; f.keys.set(id, body); return send(201, { ssh_key: { id, name: body.name } }); }
      if (m === 'POST' && path === '/servers') {
        const id = nextId++;
        f.servers.set(id, { ...body, polls: 0 });
        return send(201, { server: { id, name: body.name, status: 'initializing', public_net: { ipv4: { ip: '203.0.113.10' } } }, root_password: FAKE_ROOT_PASSWORD });
      }
      const sm = /^\/servers\/(\d+)$/.exec(path);
      if (sm && f.servers.has(Number(sm[1]))) {
        const s = f.servers.get(Number(sm[1]));
        if (m === 'GET') { s.polls++; return send(200, { server: { id: Number(sm[1]), name: s.name, status: s.polls >= 1 ? 'running' : 'initializing', public_net: { ipv4: { ip: '203.0.113.10' } } } }); }
        if (m === 'DELETE') { f.servers.delete(Number(sm[1])); return send(200, { action: { id: 1 } }); }
      }
      const km = /^\/ssh_keys\/(\d+)$/.exec(path);
      if (km && m === 'DELETE' && f.keys.has(Number(km[1]))) { f.keys.delete(Number(km[1])); return send(204, {}); }
      return send(404, { error: { code: 'not_found', message: 'not found' } });
    });
  });
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', () => r()));
  f.url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  return f;
}
