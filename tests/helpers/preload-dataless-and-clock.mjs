// Loaded into a Shrugbit command-line process by a test (node --import this-file), for two things a test cannot do from outside
// (adapted from the 2026-11-19 backup-recovery audit):
//  SHRUGBIT_TEST_DATALESS=<path>  reading that one file fails the way an iCloud placeholder that is not on the disk yet does (EDEADLK).
//  SHRUGBIT_TEST_NOW=<ISO time>   the process's clock stands still at that moment (new Date() with no argument, and Date.now()).
// Nothing here touches the network or any other file; with neither variable set it does nothing.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const dataless = process.env.SHRUGBIT_TEST_DATALESS;
if (dataless) {
  const real = fs.readFileSync;
  fs.readFileSync = function (p, ...rest) {
    if (typeof p === 'string' && p === dataless) {
      const e = new Error('EDEADLK: resource deadlock avoided, read');
      e.code = 'EDEADLK'; e.errno = -11; e.syscall = 'read';
      throw e;
    }
    return real.call(this, p, ...rest);
  };
  syncBuiltinESMExports();
}

const now = process.env.SHRUGBIT_TEST_NOW;
if (now) {
  const FIXED = Date.parse(now);
  const RealDate = Date;
  class FixedDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED); else super(...a); }
    static now() { return FIXED; }
  }
  globalThis.Date = FixedDate;
}
