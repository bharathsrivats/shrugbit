/**
 * The macOS login Keychain, through Apple's own `security` tool. It holds the vault's data key so
 * the app can unlock without a passphrase while you are logged in. Known limit: the key passes
 * through the tool's arguments for a moment when it is first stored, visible to your own processes.
 *
 * The item is filed under a service named after the product. After a rename, reading with today's
 * service also looks under the earlier names (newest first), writing always uses today's name, and
 * removing clears every name, so turning encryption off never leaves an old copy of the key behind.
 * A vault records the service it used in its settings, and unlocking asks for exactly that one.
 */
import { execFileSync } from 'node:child_process';
import { BRAND, LEGACY, type Brand } from '../brand.js';

const SECURITY = '/usr/bin/security';
const serviceOf = (b: Brand) => `${b.name} vault key`;
export const KEYCHAIN_SERVICE = serviceOf(BRAND);
/** Services used under earlier names, newest first. Read and removed, never written. */
export const LEGACY_KEYCHAIN_SERVICES: readonly string[] = LEGACY.map(serviceOf).filter(s => s !== KEYCHAIN_SERVICE);

/** Earlier names apply only to today's service; a vault that names its own service gets exactly that one. */
const earlierFor = (service: string) => (service === KEYCHAIN_SERVICE ? LEGACY_KEYCHAIN_SERVICES : []);

export function keychainAvailable(): boolean {
  if (process.platform !== 'darwin') return false;
  try { execFileSync(SECURITY, ['list-keychains'], { stdio: 'ignore', timeout: 5000 }); return true; } catch { return false; }
}

function readOne(account: string, service: string): string | null {
  try {
    return execFileSync(SECURITY, ['find-generic-password', '-s', service, '-a', account, '-w'], { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
  } catch {
    return null;
  }
}

/**
 * Only Shrugbit's own services, today's or an earlier name (audit F-5, 2026-11-28): the service comes from vault.json, and a changed
 * vault.json must not make Shrugbit read, or on "turn off silent opening" delete, another program's Keychain item.
 */
export const ownService = (service: string) => service === KEYCHAIN_SERVICE || LEGACY_KEYCHAIN_SERVICES.includes(service);

export function keychainGet(account: string, service = KEYCHAIN_SERVICE, earlier: readonly string[] = earlierFor(service)): string | null {
  if (process.platform !== 'darwin') return null;
  if (!ownService(service) || !earlier.every(ownService)) return null;
  for (const s of [service, ...earlier]) {
    const found = readOne(account, s);
    if (found !== null) return found;
  }
  return null;
}

export function keychainSet(account: string, secret: string, service = KEYCHAIN_SERVICE): void {
  if (process.platform !== 'darwin') throw new Error('the Keychain is only available on macOS');
  execFileSync(SECURITY, ['add-generic-password', '-U', '-s', service, '-a', account, '-l', service, '-w', secret], { timeout: 10_000, stdio: 'ignore' });
}

/** Removes the item under the service and, for today's service, under every earlier name. True when any was removed. */
export function keychainDelete(account: string, service = KEYCHAIN_SERVICE, earlier: readonly string[] = earlierFor(service)): boolean {
  if (process.platform !== 'darwin') return false;
  if (!ownService(service) || !earlier.every(ownService)) return false;
  let removed = false;
  for (const s of [service, ...earlier]) {
    try { execFileSync(SECURITY, ['delete-generic-password', '-s', s, '-a', account], { timeout: 10_000, stdio: 'ignore' }); removed = true; } catch { /* not there */ }
  }
  return removed;
}
