// The double-click launcher (install.sh writes it). Found 2026-10-22 by running it from a fresh install: it opened the bare
// address, which since the browser key (2026-10-20) shows "This browser has not been let in yet": a dead end for a new user.
// The launcher is run here for real, with stand-ins for curl, open and the Shrugbit command, so nothing opens on this computer.
import { describe, expect, it, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

/** The launcher text exactly as install.sh writes it, with NODE set to a stand-in. */
function launcher(fakeNode: string): string {
  const src = fs.readFileSync(path.join(__dirname, '..', 'install.sh'), 'utf8');
  const body = src.split('cat > "$LAUNCH" <<EOF\n')[1].split('\nEOF\n')[0];
  return body.replace(/\\\$/g, '$').replace(/\$\(dirname "\$NODE"\)/g, path.dirname(fakeNode)).replace(/\$APP/g, '/nonexistent-but-unused');
}

function run(running: boolean): string[] {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-launcher-')); dirs.push(d);
  const bin = path.join(d, 'bin'); fs.mkdirSync(bin);
  const log = path.join(d, 'opened.txt');
  const w = (name: string, text: string) => { fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${text}\n`); fs.chmodSync(path.join(bin, name), 0o755); };
  w('open', `echo "$@" >> ${log}`);
  // Not running: the first check finds nothing; once serve has started, the page answers.
  w('curl', running ? 'echo "<title>Shrugbit</title>"' : `if [ -f ${d}/up ]; then echo "<title>Shrugbit</title>"; else touch ${d}/up; exit 7; fi`);
  w('node', `case "$*" in *open*--print*) echo "http://localhost:3999/open?k=0123abcd&next=%2F";; *doctor*) exit 0;; *serve*) sleep 2;; esac`);
  w('seq', 'i=1; while [ $i -le $1 ]; do echo $i; i=$((i+1)); done');
  w('sleep', 'exit 0');
  const script = path.join(d, 'Start Shrugbit.command');
  fs.writeFileSync(script, launcher(path.join(bin, 'node')).replace('cd "/nonexistent-but-unused" || exit 1', `cd "${d}" || exit 1`));
  try { execFileSync('/bin/sh', [script], { env: { PATH: `${bin}:/usr/bin:/bin`, SHRUGBIT_PORT: '3999' }, timeout: 15_000, stdio: 'ignore' }); } catch { /* serve stand-in ends */ }
  for (let i = 0; i < 50 && !(fs.existsSync(log) && fs.readFileSync(log, 'utf8').endsWith('\n')); i++) execFileSync('/bin/sleep', ['0.1']);
  return fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [];
}

describe('the double-click launcher', () => {
  it('opens the link that carries the browser key when Shrugbit is already running', () => {
    expect(run(true)).toEqual(['http://localhost:3999/open?k=0123abcd&next=%2F']);
  });
  it('opens the same link once Shrugbit has started', () => {
    expect(run(false)).toEqual(['http://localhost:3999/open?k=0123abcd&next=%2F']);
  });
});
