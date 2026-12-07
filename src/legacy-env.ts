/**
 * Settings made under an earlier name keep working. Imported first by the command line (src/index.ts) and by
 * src/home.ts, so it runs before anything reads a setting. For every variable that starts with an earlier prefix
 * (for example OLD_HOME after a rename from OLD to NEW), the same variable under today's prefix (NEW_HOME) is filled
 * in when it is not set. A value under today's name always wins, and the earlier one is left in place.
 *
 * Nothing leaves the process: the values are copied inside this program's own environment and nowhere else.
 */
import { BRAND, LEGACY, type Brand } from './brand.js';

/** Fills in today's settings from earlier names. Returns the names it filled in. */
export function applyLegacyEnv(env: NodeJS.ProcessEnv, current: Brand = BRAND, legacy: readonly Brand[] = LEGACY): string[] {
  const filled: string[] = [];
  const now = `${current.envPrefix}_`;
  for (const old of legacy) {
    const before = `${old.envPrefix}_`;
    if (before === now) continue;
    for (const key of Object.keys(env)) {
      if (!key.startsWith(before) || key.length === before.length) continue;
      const target = now + key.slice(before.length);
      const value = env[key];
      if (value === undefined || env[target] !== undefined) continue;
      env[target] = value;
      filled.push(target);
    }
  }
  return filled;
}

applyLegacyEnv(process.env);
