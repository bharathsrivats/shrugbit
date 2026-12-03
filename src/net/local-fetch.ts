/**
 * The one client for a request to this computer (2026-12-03, audit finding 3 and its follow-up). With NODE_USE_ENV_PROXY=1 and
 * HTTP_PROXY set, Node's own fetch and its shared http agent sent loopback calls (the model's sentences, the owner's cookie, Guard's
 * messages, panic's answer, the Claude Desktop relay's token) through the proxy named in the environment, and a proxy could answer for
 * this computer. Here a loopback address is reached with a fresh connection of its own (agent: false), which no environment proxy
 * setting touches. Any other address is passed to fetch exactly as given. Every call in src to an address on this computer goes
 * through localFetch; tests/loopback-one-client.test.ts fails on a new bare fetch or http request.
 */
import http from 'node:http';
import https from 'node:https';
import { Readable } from 'node:stream';

/** True for an address on this computer: 127.0.0.1, localhost or ::1. */
export function loopbackUrl(url: string): boolean {
  try {
    const h = new URL(url).hostname;
    return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';
  } catch { return false; }
}

const NO_BODY = new Set([101, 204, 205, 304]);

/** fetch for this computer: a loopback address never goes through a proxy, and its redirects are never followed (the caller sees the
 * 3xx). Any other address goes to fetch unchanged. */
export function localFetch(url: string, init: RequestInit = {}): Promise<Response> {
  if (!loopbackUrl(url)) return fetch(url, init);
  return new Promise<Response>((resolve, reject) => {
    const u = new URL(url);
    const headers: Record<string, string> = {};
    new Headers(init.headers ?? {}).forEach((v, k) => { headers[k] = v; });
    const body = init.body === undefined || init.body === null ? null : typeof init.body === 'string' ? Buffer.from(init.body) : init.body instanceof Uint8Array ? Buffer.from(init.body) : null;
    if (init.body !== undefined && init.body !== null && body === null) { reject(new Error('a request body to this computer must be text or bytes')); return; }
    if (body) headers['content-length'] = String(body.byteLength);
    const signal = init.signal ?? undefined;
    if (signal?.aborted) { reject(abortError(signal)); return; }
    let response: http.IncomingMessage | null = null;
    // Whatever answers on a port is not trusted: an answer that cannot be a Response is a refused request, never a stopped process.
    const bad = (why: string) => { reject(new TypeError('fetch failed', { cause: new Error(why) })); };
    const answer = (res: http.IncomingMessage) => {
      response = res;
      const status = res.statusCode ?? 0;
      if (init.redirect === 'error' && status >= 300 && status < 400) { res.resume(); reject(new TypeError(`this computer answered with a redirect (${status})`)); return; }
      const h = new Headers();
      for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) h.set(k, Array.isArray(v) ? v.join(', ') : v);
      if (status < 200 || status > 599) { res.destroy(); bad(`this computer answered with status ${status}`); return; }
      const statusText = /^[\t\x20-\x7e]*$/.test(res.statusMessage ?? '') ? res.statusMessage : '';
      if (NO_BODY.has(status)) { res.resume(); resolve(new Response(null, { status, statusText, headers: h })); return; }
      resolve(new Response(Readable.toWeb(res) as unknown as ReadableStream<Uint8Array>, { status, statusText, headers: h }));
    };
    const req = (u.protocol === 'https:' ? https : http).request(u, { method: init.method ?? 'GET', headers, agent: false }, res => {
      try { answer(res); } catch (e) { res.destroy(); bad((e as Error).message); }
    });
    req.on('upgrade', (_res, socket) => { socket.destroy(); bad('this computer asked to change protocols'); });
    // An abort while the body is still arriving ends the body with the same AbortError fetch gives, so a stalled answer is a timeout.
    const onAbort = () => { const e = abortError(signal); (response as http.IncomingMessage | null)?.destroy(e); req.destroy(e); reject(e); };
    signal?.addEventListener('abort', onAbort, { once: true });
    // The same error shape fetch gives, so callers that look for a closed connection behave as before.
    req.on('error', e => reject(signal?.aborted ? abortError(signal) : new TypeError('fetch failed', { cause: e })));
    req.on('close', () => { if (!response) bad('the connection closed without an answer'); });
    req.end(body ?? undefined);
  });
}

/** The error fetch gives: the signal's reason (a TimeoutError for AbortSignal.timeout), else an AbortError. */
function abortError(signal?: AbortSignal): Error {
  const why = signal?.reason as unknown;
  if (why instanceof Error || (why && typeof why === 'object' && typeof (why as Error).name === 'string')) return why as Error;
  const e = new Error('This operation was aborted');
  e.name = 'AbortError';
  return e;
}
