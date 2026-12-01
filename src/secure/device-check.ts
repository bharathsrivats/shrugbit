/**
 * How safe this Mac is for this vault (2026-10-31): plain questions with plain answers, and the fix for each. Nothing here leaves the machine.
 * A check that cannot run says "could not check", never "fine".
 */
import { execFileSync } from 'node:child_process';
import { syncedFolder } from './synced.js';

export type CheckState = 'ok' | 'fix' | 'unknown';
export interface DeviceCheck { id: string; title: string; state: CheckState; detail: string }

/** Node opens a debugger when another program signals it, unless started with this flag. A debugger reads every byte of an open vault. */
export const debuggerDoorClosed = (argv: readonly string[] = process.execArgv, env: string = process.env.NODE_OPTIONS ?? ''): boolean => argv.includes('--disable-sigusr1') && !/--inspect/.test(env) && !argv.some(a => a.startsWith('--inspect'));
/** The flag, where this Node has it (22.14 and later; 23.7 and later). */
export function hardeningFlags(version: string = process.versions.node): string[] {
  const [maj, min] = version.split('.').map(Number);
  return maj > 23 || (maj === 23 && min >= 7) || (maj === 22 && min >= 14) ? ['--disable-sigusr1'] : [];
}

const askFdesetup = (): string => execFileSync('/usr/bin/fdesetup', ['status'], { encoding: 'utf8', timeout: 5000 });

export function fileVaultState(run: () => string = askFdesetup): boolean | null {
  // Only the real tool is skipped off a Mac; a reader passed in (the tests) is used as given.
  if (process.platform !== 'darwin' && run === askFdesetup && !process.env.SHRUGBIT_FAKE_FDESETUP) return null;
  try {
    const out = process.env.SHRUGBIT_FAKE_FDESETUP ?? run();
    if (/FileVault is On/i.test(out)) return true;
    if (/FileVault is Off/i.test(out)) return false;
    return null;
  } catch { return null; }
}

export function deviceChecks(o: { root: string; encrypted: boolean; methods: string[]; touchIdOffered: boolean; leaseHours: number | null; closeOnSleep: boolean; fileVault: boolean | null; phoneOn?: boolean; debuggerClosed?: boolean }): DeviceCheck[] {
  const rows: DeviceCheck[] = [];
  const add = (id: string, title: string, state: CheckState, detail: string) => rows.push({ id, title, state, detail });
  add('filevault', 'This Mac\'s disk is encrypted', o.fileVault === true ? 'ok' : o.fileVault === false ? 'fix' : 'unknown',
    o.fileVault === true ? 'FileVault is on.' : o.fileVault === false ? 'FileVault is off. Turn it on in System Settings, Privacy & Security.' : 'Could not check FileVault.');
  add('vault', 'Your vault is encrypted', o.encrypted ? 'ok' : 'fix', o.encrypted ? 'Notes, logs and the index are unreadable on disk.' : 'Your notes are plain files. Turn on encryption below.');
  if (o.encrypted && o.touchIdOffered) add('touchid', 'Your fingerprint opens it', o.methods.includes('touchid') ? 'ok' : 'fix', o.methods.includes('touchid') ? 'The key sits in this Mac\'s security chip and cannot be copied off it.' : 'Turn on Touch ID below.');
  if (o.encrypted) add('silent', 'It does not open by itself', o.methods.includes('keychain') ? 'fix' : 'ok', o.methods.includes('keychain') ? 'It opens with no fingerprint or passphrase while you are logged in. Turn off silent opening below.' : 'Opening it always takes you.');
  if (o.encrypted) add('closes', 'It closes by itself', o.closeOnSleep || o.leaseHours !== null ? 'ok' : 'fix', o.closeOnSleep ? 'It closes when this Mac locks or sleeps.' : o.leaseHours !== null ? `It closes after ${o.leaseHours} hours.` : 'It stays open until you close it. Choose a time below.');
  if (o.debuggerClosed !== undefined) add('debugger', 'No program can open a debugger into it', o.debuggerClosed ? 'ok' : 'fix', o.debuggerClosed ? 'A signal from another program cannot open a debugger here.' : 'Started this way, any program running as you can open a debugger into Shrugbit and read an open vault. Start Shrugbit from its app.');
  // The one finder doctor and selftest use (secure/synced.ts; 2026-11-19 audit, BR-14): a check that cannot run is not called fine.
  let synced: boolean | null;
  try { synced = !!syncedFolder(o.root); } catch { synced = null; }
  add('synced', 'It is not in a synced folder', synced === null ? 'unknown' : synced ? 'fix' : 'ok', synced === null ? 'Could not check whether a cloud service copies this folder.' : synced ? 'This folder copies itself to a cloud service. Encrypted files stay encrypted there, but keep the vault out of it.' : 'No cloud service copies this folder by itself.');
  if (o.phoneOn) add('local', 'Phone access is on', 'fix', 'Apps you approved can reach this vault through one door on the internet. Turn it off on the Phone page when you do not need it.');
  else add('local', 'Only this Mac can reach it', 'ok', 'It listens on this computer alone. A phone can reach it only if you turn on phone access.');
  return rows;
}
