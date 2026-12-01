// "shrugbit status" (also what plain "shrugbit" runs) describes the person's vault and touches nothing (2026-10-10). Until the news
// feed was removed it opened the feed's database in the default folder under the home folder, whatever SHRUGBIT_HOME said,
// creating that folder and file, and printed the feed database's tables as "Vault".
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { addItem } from '../src/context/vault.js';

const REPO = path.resolve(__dirname, '..');
function status(home: string, vault: string) {
  const r = spawnSync(process.execPath, ['--import', 'tsx', path.join(REPO, 'src', 'index.ts'), 'status'], { cwd: REPO, env: { ...process.env, HOME: home, SHRUGBIT_HOME: vault }, encoding: 'utf8', timeout: 60_000 });
  return { out: `${r.stdout}${r.stderr}`, code: r.status };
}
const listAll = (dir: string): string[] => fs.readdirSync(dir, { recursive: true }).map(String).sort();

describe('shrugbit status', () => {
  it("describes the vault SHRUGBIT_HOME names, and creates nothing anywhere", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-status-home-'));
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-status-vault-'));
    addItem({ kind: 'note', text: 'Walks the dog at seven.', share: 'personal' }, vault);
    addItem({ kind: 'note', text: 'Reads before bed.', share: 'personal' }, vault);
    const before = listAll(vault);
    const { out, code } = status(home, vault);
    expect(code).toBe(0);
    expect(out).toContain(`Vault: ${vault}`);
    expect(out).toContain('2 notes');
    expect(out).toContain('not encrypted');
    expect(out).not.toMatch(/tables|rows/);
    expect(listAll(home)).toEqual([]);
    expect(listAll(vault)).toEqual(before);
  });
  it('with no vault yet, says so and creates no folder', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-status-home-'));
    const vault = path.join(home, 'not-made-yet');
    const { out, code } = status(home, vault);
    expect(code).toBe(0);
    expect(out).toContain('No vault yet');
    expect(fs.existsSync(vault)).toBe(false);
    expect(listAll(home)).toEqual([]);
  });
});
