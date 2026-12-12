import { createRequire } from 'node:module';

/** The version, read from package.json (the only place it is set, next to src/ and dist/ in every build); "unknown" without it. */
export const VERSION: string = (() => {
  try {
    const v = (createRequire(import.meta.url)('../package.json') as { version?: unknown }).version;
    return typeof v === 'string' && v ? v : 'unknown';
  } catch { return 'unknown'; }
})();
