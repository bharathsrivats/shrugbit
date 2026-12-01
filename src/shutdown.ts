import type http from 'node:http';

/**
 * Stopping cleanly (2026-10-29). Until now a stop signal (Ctrl+C, quitting the menu-bar app, `docker stop`, a server
 * restart) ended the process at once: understand/store.ts saved the search index and raised the signal again, so a request
 * still being answered was cut off (the app saw a reset connection). Files were never damaged (every write is whole or
 * nothing); the answer was lost.
 *
 * Now the servers stop taking new connections, the requests already in progress are answered (up to `drainMs`), then the
 * vault's lock is released and the process ends with 0. Safe to run more than once: store.ts raises the signal again after
 * saving the index, which comes back here and does nothing.
 */
export function installShutdown(servers: http.Server[], o: { release?: () => void; drainMs?: number; log?: (line: string) => void; exit?: (code: number) => void } = {}): (signal: string) => Promise<void> {
  const drainMs = o.drainMs ?? 5_000;
  const log = o.log ?? ((line: string) => console.error(line));
  const exit = o.exit ?? ((code: number) => process.exit(code));
  let stopping: Promise<void> | null = null;
  const stop = (signal: string): Promise<void> => {
    if (stopping) return stopping;
    stopping = (async () => {
      log(`Shrugbit is stopping (${signal}): answering the requests already in progress.`);
      const closed = servers.map(s => new Promise<void>(res => { if (!s.listening) return res(); s.close(() => res()); }));
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<'late'>(res => { timer = setTimeout(() => res('late'), drainMs); });
      const how = await Promise.race([Promise.all(closed).then(() => 'done' as const), late]);
      if (timer) clearTimeout(timer);
      if (how === 'late') for (const s of servers) s.closeAllConnections();
      try { o.release?.(); } catch { /* the lock is checked again by the next start */ }
      log(how === 'late' ? `Shrugbit stopped (requests still open after ${Math.round(drainMs / 1000)} s were closed).` : 'Shrugbit stopped.');
      exit(0);
    })();
    return stopping;
  };
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(sig, () => { void stop(sig); });
  return stop;
}
