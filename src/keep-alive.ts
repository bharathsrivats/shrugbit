import type http from 'node:http';

/**
 * Idle connections. Browsers and AI apps keep a connection open between requests and send the next request on it. Node
 * closes a connection idle for `keepAliveTimeout` (and tells clients so; careful ones close theirs a second earlier), plus
 * `keepAliveTimeoutBuffer` of grace. Its timer cannot run while the server is busy: after a request that kept the server
 * busy longer than that, the late timer closed idle connections in the same moment a client sent a request on one, and
 * that request was lost (tests/keep-alive.test.ts). Clients are still told 5 seconds; the server waits a minute longer.
 */
export function keepIdleConnections(server: http.Server): http.Server {
  const s = server as unknown as { keepAliveTimeout: number; keepAliveTimeoutBuffer?: number };
  if (typeof s.keepAliveTimeoutBuffer === 'number') {
    s.keepAliveTimeout = 5_000;
    s.keepAliveTimeoutBuffer = 60_000;
  } else {
    // Node versions without the grace setting: tell clients a minute instead.
    s.keepAliveTimeout = 65_000;
  }
  return server;
}
