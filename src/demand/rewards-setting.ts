/**
 * "Agent-priced requests (experimental, simulated)": the one setting that lets Shrugbit keep a local ledger of the credits (simulated) askers would
 * owe the person for each yes-or-no question they ask (2026-11-23). Simulated only: no money moves, Shrugbit holds no balance, nothing is
 * paid out. The units are credits (simulated), never a currency.
 *
 * Off by default, and off whenever the setting cannot be read (a missing file is off; an unreadable, damaged, locked or linked one is
 * off). Only an exact `true` in a file Shrugbit wrote turns it on. Off means: a well-formed price an asker sends is ignored (a website's signed price that is not a whole number from 0 to 10000
 * is refused, on or off: src/verify/protocol.ts checkRequest), no receipt is written,
 * no ledger file or key is made. The same rules as on-device answers (src/connect/answers-setting.ts); a restore keeps the stricter of
 * the backup and the vault in use (src/vault/restore-strict.ts).
 */
import fs from 'node:fs';
import path from 'node:path';
import { homePaths, writePrivate } from '../home.js';
import { readTextIfExists } from '../secure/vault-fs.js';

/** The words the person sees next to the switch. */
export const AGENT_REWARDS_LABEL = 'Agent-priced requests (experimental, simulated): keep a count of the credits (simulated) apps say they would give you for each question; off unless you turn it on';

/** What the counts always say, word for word. */
export const SIMULATED_NOTE = 'Simulated: no money moves, Shrugbit holds no balance, nothing is paid out.';

export const AGENT_REWARDS_FILE = 'agent-rewards.json';
const file = (root?: string) => path.join(homePaths(root).root, AGENT_REWARDS_FILE);

/**
 * Whether the setting file in this folder says on: a real file (a link in its place is not one Shrugbit wrote), readable, holding
 * exactly `{"on":true}`. Anything else, an error included, is off. The app and a restore read it the same way (restore-strict.ts).
 */
export function agentRewardsOnIn(dir: string): boolean {
  try {
    const f = path.join(dir, AGENT_REWARDS_FILE);
    try { if (fs.lstatSync(f).isSymbolicLink()) return false; } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return false; }
    const raw = readTextIfExists(f);
    if (raw === null) return false;
    // Only the exact shape setAgentRewards writes (RW-4, 2026-11-28): a second "on" key (JSON.parse keeps the last), an escaped key
    // or any other field read as on before. (The vault's text reader removes a byte-order mark from every file before this.)
    if (!/^\{"on":true(,"at":"[0-9T:.Z+-]{1,40}")?\}\n?$/.test(raw)) return false;
    const v = JSON.parse(raw) as { on?: unknown } | null;
    return !!v && typeof v === 'object' && v.on === true;
  } catch {
    return false;
  }
}

/** Whether the person turned the experiment on. False unless the saved setting says exactly true; false on any error (fail closed). */
export function agentRewardsOn(root?: string): boolean {
  try { return agentRewardsOnIn(homePaths(root).root); } catch { return false; }
}

/** Saves the person's choice. Anything that is not exactly true is saved as off. */
export function setAgentRewards(on: boolean, root?: string): void {
  writePrivate(file(root), `${JSON.stringify({ on: on === true, at: new Date().toISOString() })}\n`);
}
