// One name in the command line (2026-12-03, reviewer complaint R2, R6, R7, R11 developer): the documents call the local model that
// suggests tags "the caretaker", while the command was `shrugbit helper`. Now `shrugbit caretaker suggest <sub>` runs every helper
// subcommand, the subcommands that do not collide with the caretaker's own (status, model, run, forget, locked, rule) also work
// directly after `caretaker`, help says caretaker, and `shrugbit helper` stays as the older name. `caretaker on|off` keeps its meaning
// (the switch for your own sorting agent): changing what a typed command turns on would be a trap.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { canonicalArgs, checkArgs, commandHelp, helpText } from '../src/cli-args.js';

const REPO = path.resolve(__dirname, '..');
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (p: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };
const says = (fn: () => void): string => { try { fn(); } catch (e) { return (e as Error).message; } return ''; };

const HELPER_SUBS: string[][] = [['on'], ['off'], ['locked', 'on'], ['locked', 'off'], ['status'], ['model', 'qwen3:8b'], ['run'], ['run', '--limit', '5'], ['forget'], ['rule', 'on', 'work'], ['rule', 'off', 'work']];

describe('caretaker suggest is the helper, by its documented name', () => {
  it('every helper subcommand runs as caretaker suggest, and passes the same argument checks', () => {
    for (const sub of HELPER_SUBS) {
      expect(canonicalArgs(['caretaker', 'suggest', ...sub]), sub.join(' ')).toEqual(['helper', ...sub]);
      expect(says(() => checkArgs(canonicalArgs(['caretaker', 'suggest', ...sub]))), sub.join(' ')).toBe('');
      expect(says(() => checkArgs(['helper', ...sub])), `helper ${sub.join(' ')}`).toBe('');
    }
  });
  it('subcommands that do not collide also work right after caretaker', () => {
    for (const sub of HELPER_SUBS.filter(s => s[0] !== 'on' && s[0] !== 'off')) expect(canonicalArgs(['caretaker', ...sub])).toEqual(['helper', ...sub]);
  });
  it('caretaker on and off keep their meaning, and the caretaker\'s own subcommands are untouched', () => {
    for (const sub of [['on'], ['off'], ['add', '--vendor', 'X'], ['changes'], ['preferences', 'tidy'], ['undo', 'a1']]) expect(canonicalArgs(['caretaker', ...sub])).toEqual(['caretaker', ...sub]);
    expect(canonicalArgs(['helper', 'on'])).toEqual(['helper', 'on']);
    expect(canonicalArgs([])).toEqual([]);
  });
  it('the argument checks still refuse what the helper refuses, under the new name', () => {
    expect(says(() => checkArgs(canonicalArgs(['caretaker', 'suggest', 'run', '--limt', '5'])))).toContain('does not take "--limt"');
    expect(says(() => checkArgs(canonicalArgs(['caretaker', 'suggest', 'forget', 'extra'])))).toContain('one word more');
  });
  it('help says caretaker; helper is named as the older name', () => {
    expect(commandHelp('caretaker')).toContain('shrugbit caretaker suggest on | off | locked on|off | status | model <name> | run [--limit N] | forget | rule on|off <tag>');
    expect(commandHelp('helper')).toMatch(/older name for "shrugbit caretaker suggest"/);
    expect(helpText()).not.toMatch(/Helper \(experimental\)/);
  });
  it('the real command: caretaker suggest forget runs the helper on a scratch vault', async () => {
    const r = await new Promise<{ out: string; err: string; code: number | null }>(res => {
      const e: NodeJS.ProcessEnv = { ...process.env, HOME: tmp('shrugbit-ct-home-'), SHRUGBIT_HOME: tmp('shrugbit-ct-vault-'), SHRUGBIT_APP_CONFIGS: tmp('shrugbit-ct-apps-') };
      const c = spawn(process.execPath, ['--import', 'tsx', path.join(REPO, 'src', 'index.ts'), 'caretaker', 'suggest', 'forget'], { cwd: REPO, env: e, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = ''; let err = '';
      c.stdout.on('data', d => { out += String(d); }); c.stderr.on('data', d => { err += String(d); });
      const t = setTimeout(() => c.kill('SIGKILL'), 25_000);
      c.on('exit', code => { clearTimeout(t); res({ out, err, code }); });
    });
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/Forgot 0 stored suggestions\./);
  });
});
