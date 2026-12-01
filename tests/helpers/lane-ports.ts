/**
 * Ports for the lanes tests (2026-10-28): every server they start listens on the first free port from 4100 to 4199, never
 * on a port the person's own Shrugbit, its demo or another piece of work uses. A port taken by another test file running at
 * the same time is skipped (its listen fails, the next one is tried), so files can run side by side.
 */
import net from 'node:net';
import type http from 'node:http';

export const LOW = 4100;
export const HIGH = 4199;
/**
 * Ports fetch() refuses by the Fetch standard's "bad port" list (2026-10-29): 4190 (sieve) is the one in this range. A server
 * listens there happily, then every request to it fails with "bad port": gate round 21 lost 13 lanes tests when the random
 * start landed on it.
 */
export const FETCH_BAD = new Set([4190]);

/** Listen on 127.0.0.1 at `port`; false when the port is taken. */
function tryListen(server: http.Server, port: number): Promise<boolean> {
  return new Promise(resolve => {
    const onError = () => { server.off('listening', onListening); resolve(false); };
    const onListening = () => { server.off('error', onError); resolve(true); };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '127.0.0.1');
  });
}

/**
 * Makes a server for a port and listens with it, trying ports in the range until one is free. `make` is called again for
 * each port tried, for servers that must know their own port before they listen (the pages check the Host header).
 */
export async function listenInRange(make: (port: number) => http.Server, start = LOW + Math.floor(Math.random() * (HIGH - LOW + 1))): Promise<{ server: http.Server; port: number }> {
  const span = HIGH - LOW + 1;
  for (let i = 0; i < span; i++) {
    const port = LOW + ((start - LOW + i) % span);
    if (FETCH_BAD.has(port)) continue;
    const server = make(port);
    if (await tryListen(server, port)) return { server, port };
    server.close();
  }
  // Every port in the range is taken: copies of these tests in other worktrees can fill it (gate round 26).
  for (let i = 0; i < 20; i++) {
    const port = await freePort();
    const server = make(port);
    if (await tryListen(server, port)) return { server, port };
    server.close();
  }
  throw new Error(`no free port from ${LOW} to ${HIGH}, and none from the system`);
}

/** A port the system says is free right now. Far above every port fetch() refuses. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}
