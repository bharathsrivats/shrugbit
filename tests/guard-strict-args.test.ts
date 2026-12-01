// 2026-11-26 (referee on 688081c): a Guard run ignored an option it did not know, and some mistypes made Guard looser than the person
// asked: --max-answer-kb=64 kept 256 KB, --noask and --no-ask=yes left the questions inside the AI app on, --name=M and --nmae M named
// the server after the last word of its command, whose approvals another server could share. Guard now refuses, before it starts the
// server, anything before "--" that it does not understand; a mistyped `standby off` still turns standby off and says what it ignored.
// Made-up settings and folders only; the "server" is a line of Node that leaves a mark when it is started.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { precheck } from '../src/cli-args.js';
import { parseGuardArgs } from '../src/guard/guard-args.js';
import { wrapConfig } from '../src/guard/wrap.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TSX = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
const made: string[] = [];
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (tag: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-guard-strict-${tag}-`)); made.push(d); return d; };

/** The real command, its input closed at once; `started` is whether the tool server behind Guard was run. */
function guard(options: string[]): Promise<{ code: number | null; err: string; started: boolean }> {
  const dir = tmp('run');
  const mark = path.join(dir, 'started');
  const env = { ...process.env, HOME: tmp('home'), SHRUGBIT_HOME: path.join(dir, 'vault') };
  const server = [process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(mark)}, 'x')`];
  return new Promise(res => {
    const c = spawn(process.execPath, ['--import', TSX, path.join(REPO, 'src', 'index.ts'), 'guard', ...options, '--', ...server], { cwd: dir, env, stdio: ['pipe', 'pipe', 'pipe'] });
    let err = '';
    c.stderr.on('data', d => { err += String(d); });
    c.stdout.resume();
    // The input stays open until the server has had time to start, then closes, as an app that quits does.
    const close = setTimeout(() => c.stdin.end(), 2500);
    const kill = setTimeout(() => c.kill('SIGKILL'), 30_000);
    c.on('exit', code => { clearTimeout(close); clearTimeout(kill); res({ code, err, started: fs.existsSync(mark) }); });
  });
}

const REFUSED: Array<[string[], string]> = [
  [['--name', 'Files', '--max-answer-kb=64'], '--max-answer-kb='], [['--name', 'Files', '--noask'], '--noask'], [['--name', 'Files', '--no-ask=yes'], '--no-ask='],
  [['--name=Files'], '--name='], [['--nmae', 'Files'], '--nmae'],
  // A value left out, and the next option swallowed in its place (referee on c3941dc), and a limit that is not a number.
  [['--name', '--no-ask'], '--name'], [['--name', 'Files', '--max-answer-kb', '--no-ask'], '--max-answer-kb'], [['--name', 'Files', '--allow-areas', '--no-ask'], '--allow-areas'],
  [['--name', 'Files', '--max-answer-kb', '64kb'], '--max-answer-kb'],
];

describe('a Guard run refuses what it does not understand, before the tool server starts', () => {
  it('control: the options as documented start the server', async () => {
    const r = await guard(['--name', 'Files', '--no-ask', '--max-answer-kb', '64', '--allow-areas', 'health,money', '--allow-media', '--allow-secrets-out', '--trust-destinations']);
    expect(r.started, r.err).toBe(true);
  }, 60_000);
  it.each(REFUSED)('%j: failure code, the server never started, the option named', async (options, named) => {
    const r = await guard(options);
    expect(r.started).toBe(false);
    expect(r.code).toBe(1);
    expect(r.err).toContain(named);
    expect(r.err).toContain('Nothing was started');
  }, 60_000);
  it('extra words, an option twice, and an empty or missing value are refused too', () => {
    const bad: string[][] = [
      ['Files'], ['--name', 'Files', 'extra'], ['--name', 'A', '--name', 'B'], ['--name', ''], ['--name'], ['--name', 'F', '--max-answer-kb'], ['--name', 'F', '--max-answer-kb', 'lots'], ['--name', 'F', '--max-answer-kb', '-64'], ['--name', '--noask'], ['--name', '--trust-destinations'], ['--name', 'F', '--allow-areas', '--allow-media'],
      ['--name', 'F', '--max-answer-kb', ''], ['--name', 'F', '--max-answer-kb', '64', '--max-answer-kb', '2048'], ['--name', 'F', '--allow-areas', 'health', '--allow-areas', 'money'],
      ['--name', 'F', '--allow-area', 'health'], ['--name', 'F', '--No-ask'], ['--name', 'F', '-no-ask'], ['--name', 'F', '--allow-media=true'],
    ];
    expect(bad.filter(o => precheck(['guard', ...o, '--', 'tool', '--any=thing']).kind === 'run').map(o => o.join(' '))).toEqual([]);
  });
  it('a value that does not start like an option is a value, and everything after "--" is the server\'s', () => {
    for (const line of [['guard', '--name', '-x', '--', 'tool'], ['guard', '--name', 'F', '--', 'tool', '--nmae', 'x', '--name', '--no-ask'], ['guard', '--name', 'a=b', '--', 'tool'], ['guard', '--', 'tool']]) {
      expect(precheck(line).kind, line.join(' ')).toBe('run');
    }
  });
  it('what `guard wrap` writes is accepted, and keeps the server\'s name, whatever the app called it', () => {
    const dir = tmp('wrap');
    const names = ['Mail', 'My Files', '--trust-destinations', '--max-answer-kb', '--mine', 'a=b', ''];
    const config = path.join(dir, 'settings.json');
    fs.writeFileSync(config, JSON.stringify({ mcpServers: Object.fromEntries(names.map(n => [n, { command: 'some-tool', args: ['--flag=1', '--', 'x'] }])) }));
    const self = { command: '/made/up/node', prefix: ['/made/up/index.js'] };
    wrapConfig(config, self, new Date(), path.join(dir, 'vault'));
    const wrapped = JSON.parse(fs.readFileSync(config, 'utf8')).mcpServers as Record<string, { args: string[] }>;
    for (const n of names) {
      const line = wrapped[n].args.slice(self.prefix.length);
      expect(precheck(line).kind, n).toBe('run');
      // A person may add --no-ask to a wrapped entry: still accepted.
      const noAsk = [...line.slice(0, 3), '--no-ask', ...line.slice(3)];
      expect(precheck(noAsk).kind, n).toBe('run');
      const g = parseGuardArgs(noAsk.slice(0, noAsk.indexOf('--')));
      // A name that starts like an option is filed as "server <name>", an empty one as "unnamed server".
      expect([g.name, g.noAsk, g.trustDestinations], n).toEqual([n.startsWith('--') ? `server ${n}` : n || 'unnamed server', true, false]);
    }
  });
});

describe('a mistyped stop still stops: standby off runs and says what it ignored', () => {
  it.each([['--force'], ['--keep-server'], ['now']])('standby off %s', async extra => {
    expect(precheck(['standby', 'off', extra]).kind).toBe('run');
    const dir = tmp('standby');
    const env = { ...process.env, HOME: tmp('home'), SHRUGBIT_HOME: path.join(dir, 'vault') };
    // No server is connected in this made-up home, so the command ends there; what matters is that it went on, and said so.
    const err = await new Promise<string>(res => { const c = spawn(process.execPath, ['--import', TSX, path.join(REPO, 'src', 'index.ts'), 'standby', 'off', extra], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] }); let e = ''; c.stderr.on('data', d => { e += String(d); }); c.stdout.resume(); c.on('exit', () => res(e)); });
    expect(err).toContain(`takes no further word, so "${extra}" was ignored`);
    expect(err).toContain('No backup server is connected');
  }, 60_000);
  it('standby off alone runs', () => { expect(precheck(['standby', 'off']).kind).toBe('run'); });
});
