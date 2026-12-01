/**
 * Where this Shrugbit runs, as the pages say it (2026-11-26). A Shrugbit on a Mac says "this Mac";
 * one hosted on a server says "your server", and a sentence that would be false on a server says the true thing there instead of only
 * swapping the noun. One source for every page: the server's one HTML exit (server.ts `html`) draws each page inside `renderingFor`, so a
 * page asks `onServer()` or `here()` while it is drawn. Drawing is synchronous, so the setting cannot leak between requests or between two
 * servers in one process; outside a draw it is a Mac. tests/hosted-words-2026-11-26.test.ts serves every page from a hosted server, in
 * both views, and fails on any "this Mac".
 */
export type Where = 'mac' | 'server';
let current: Where = 'mac';

/** Draws a page as it reads where it runs. */
export function renderingFor<T>(where: Where, draw: () => T): T {
  const was = current;
  current = where;
  try { return draw(); } finally { current = was; }
}
/** This page is being drawn for a Shrugbit hosted on a server. */
export const onServer = (): boolean => current === 'server';
/** The place, as a noun: "this Mac" or "your server". Use it only where the sentence is true with either. */
export const here = (): string => (onServer() ? 'your server' : 'this Mac');
