// Every test run gets its own temporary folder and removes it at the end. Before this (2026-10-01), each test file made
// throwaway vaults in the system's temporary folder and never removed them: 12,172 folders and 684 MB had piled up in a week.
// os.tmpdir() reads TMPDIR, and the test workers inherit it, so every mkdtemp in the tests lands inside this run's folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export default function setup(): () => void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-testrun-'));
  process.env.TMPDIR = dir;
  // The workspace list too: a test that creates a workspace (or the input matrix, which calls every route) must never
  // touch the person's own list in their home folder.
  process.env.SHRUGBIT_WORKSPACES_FILE = path.join(dir, 'workspaces.json');
  process.env.SHRUGBIT_WORKSPACES_DIR = path.join(dir, 'workspaces');
  // A practice vault a test opens (2026-10-11) never starts the demo shops, whose ports the person's own demo may hold.
  process.env.SHRUGBIT_PRACTICE_SHOPS = '0';
  // The Guard page changes AI apps' settings files (2026-10-22): in a test run it may only see this run's own folder, never
  // the person's Claude Desktop or Cursor settings (the input matrix calls every route with whatever values it finds).
  process.env.SHRUGBIT_APP_CONFIGS = path.join(dir, 'app-configs');
  // And Shrugbit's own folder (2026-10-22): Guard keeps its undo records there, and a test that wraps a settings file without
  // naming a folder must never write into the person's real ~/.shrugbit.
  // One per test FILE (2026-11-29, tests/helpers/per-file-setup.ts): with one shared home, a note another file had left there made a
  // restore keep the stricter level, and tests/backup.test.ts failed only beside other files.
  if (!process.env.SHRUGBIT_HOME) {
    process.env.SHRUGBIT_HOME = path.join(dir, 'home');
    process.env.SHRUGBIT_TEST_HOMES = dir;
  }
  // This computer's list of ended connections (2026-11-21, src/connect/revoked-tokens.ts) lives in the home folder: a test
  // that revokes must write this run's own list, never the person's.
  if (!process.env.SHRUGBIT_REVOKED_FILE) process.env.SHRUGBIT_REVOKED_FILE = path.join(dir, 'revoked-connections.jsonl');
  return () => { fs.rmSync(dir, { recursive: true, force: true }); };
}
