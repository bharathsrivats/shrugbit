// `shrugbit demo` keeps its practice vault in a fresh temporary folder and promises to remove it on a normal stop. A check of the
// keynote script (2026-11-30) found a small folder with a log of the made-up data left behind after close(), because a write that
// was already under way when the servers closed put the folder back. Graded on the real walkthrough: open pages, change a note
// (which starts a sorting pass), stop, and look at the temporary folder for as long as a late write could take.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, afterAll } from 'vitest';
import { startWalkthrough } from '../src/demo/walkthrough.js';
import { noteAppQuestion } from '../src/chest/chest.js';

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-stop-'));
const oldTmp = process.env.TMPDIR;
afterAll(() => { process.env.TMPDIR = oldTmp; fs.rmSync(base, { recursive: true, force: true }); });

describe('a normal stop of the demo removes everything it made', () => {
  it('no practice folder is left in the temporary folder, now or a moment later, over several stops', async () => {
    process.env.TMPDIR = base;
    for (let i = 0; i < 4; i++) {
      const w = await startWalkthrough();
      expect(fs.readdirSync(base).filter(n => n.startsWith('shrugbit-demo-')).length).toBeGreaterThan(0);
      await fetch(w.openUrl, { redirect: 'follow' }).catch(() => undefined);
      // An app's question is still waiting for its Iron Chest check when the person stops the demo (as the seeded searches are).
      const replied = noteAppQuestion(process.env.SHRUGBIT_HOME, 'Made-up app', 'a made-up question about a jacket');
      replied();
      await w.close();
      await new Promise(r => setTimeout(r, 1500));
      expect(fs.readdirSync(base).filter(n => n.startsWith('shrugbit-')), `stop ${i + 1}`).toEqual([]);
    }
  }, 60_000);
});
