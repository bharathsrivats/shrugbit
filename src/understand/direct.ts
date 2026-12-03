/**
 * A request to the model server on this computer goes straight to it, never through a proxy (2026-12-03, audit finding 3).
 * With NODE_USE_ENV_PROXY=1 and HTTP_PROXY set, Node's own fetch (and its shared http agent) sent loopback model calls, the
 * sentences in them included, through the proxy named in the environment. Here a loopback address is reached with a fresh
 * connection of its own (agent: false), which no environment proxy setting touches. Any other address keeps using fetch.
 */
import { localFetch, loopbackUrl } from '../net/local-fetch.js';

export { loopbackUrl };

/** fetch for a model server: a loopback address never goes through a proxy (net/local-fetch.ts); redirects are never followed. */
export function modelFetch(url: string, init: RequestInit = {}): Promise<Response> {
  if (!loopbackUrl(url)) return fetch(url, { ...init, redirect: init.redirect === 'error' ? 'error' : 'manual' });
  return localFetch(url, init);
}
