// Every test file has its own empty Shrugbit home (tests/helpers/per-file-setup.ts): a note one file leaves there must never change what
// another file sees (2026-11-29: tests/backup.test.ts failed only when another file had left a note in the home they shared).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { shrugbitHome } from '../src/home.js';

const atStart = { home: shrugbitHome(), exists: fs.existsSync(shrugbitHome()) };

// A run with a home named by the person is theirs to share.
describe.skipIf(!path.resolve(atStart.home).startsWith(path.resolve(os.tmpdir()) + path.sep + 'h'))('the home folder of a test file', () => {
  it('is this file\'s own, inside the run\'s folder, and empty when the file starts', () => {
    expect(path.dirname(atStart.home)).toBe(os.tmpdir());
    expect(path.basename(atStart.home)).toMatch(/^home-[0-9a-f]{8}$/);
    expect(atStart.exists).toBe(false);
  });
  it('a note left in one home is not in the next file\'s: the setup gives a new name every time it runs', async () => {
    const before = process.env.SHRUGBIT_HOME;
    try {
      const { vi } = await import('vitest');
      vi.resetModules();
      await import('./helpers/per-file-setup.js');
      expect(process.env.SHRUGBIT_HOME).not.toBe(before);
      expect(path.dirname(String(process.env.SHRUGBIT_HOME))).toBe(os.tmpdir());
    } finally { process.env.SHRUGBIT_HOME = before; }
  });
});
