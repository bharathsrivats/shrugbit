/**
 * A second Shrugbit process on one tamper-evident log, driven line by line over stdin by tests/chain-lock-hold.test.ts.
 * Commands: `append` (one entry, answers `ok <seq>`), `burst <n>` (n entries without a pause, answers `done <seq>`),
 * `hold <ms> <piece>` (takes the log's lock, writes the start of an entry with no newline, as an append still being written
 * leaves it, answers `held`, keeps the lock for ms milliseconds, then answers `released`). Answers are written with
 * fs.writeSync so they reach the test while this process is blocked holding the lock.
 * Usage: node --import tsx tests/helpers/chain-other-process.ts <log file>
 */
import fs from 'node:fs';
import readline from 'node:readline';
import { appendChained, withFileLock } from '../../src/sentinel/chain.js';

const file = process.argv[2];
const say = (s: string) => fs.writeSync(1, `${s}\n`);
const pause = new Int32Array(new SharedArrayBuffer(4));
let n = 0;
readline.createInterface({ input: process.stdin }).on('line', line => {
  const [cmd, a, ...rest] = line.split(' ');
  if (cmd === 'append') say(`ok ${appendChained(file, 'other', { n: n++ }).seq}`);
  else if (cmd === 'burst') { let seq = 0; for (let i = 0; i < Number(a); i++) seq = appendChained(file, 'other', { n: n++, pad: 'x'.repeat(200) }).seq; say(`done ${seq}`); }
  else if (cmd === 'hold') {
    withFileLock(`${file}.lock`, () => {
      fs.appendFileSync(file, rest.join(' '));
      say('held');
      Atomics.wait(pause, 0, 0, Number(a));
    });
    say('released');
  } else if (cmd === 'exit') process.exit(0);
});
say('ready');
