// The lanes tests' port helper never hands out a port fetch() refuses (2026-10-29, gate round 21: port 4190).
import { describe, it, expect } from 'vitest';
import http from 'node:http';
import { HIGH, listenInRange, LOW } from './helpers/lane-ports.js';

describe('lane test ports', () => {
  it('starting at 4190, the server listens on a port fetch can reach', async () => {
    const { server, port } = await listenInRange(() => http.createServer((_q, r) => r.end('ok')), 4190);
    try {
      expect(port).not.toBe(4190);
      expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe('ok');
    } finally { server.close(); }
  });

  it('with every port in the range taken, it still gets a port (gate round 26)', async () => {
    const held: http.Server[] = [];
    for (let p = LOW; p <= HIGH; p++) {
      const h = http.createServer();
      await new Promise<void>(resolve => { h.once('error', () => resolve()); h.listen(p, '127.0.0.1', () => { held.push(h); resolve(); }); });
    }
    const { server, port } = await listenInRange(() => http.createServer((_q, r) => r.end('ok')));
    try {
      expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe('ok');
    } finally { server.close(); for (const h of held) h.close(); }
  });
});
