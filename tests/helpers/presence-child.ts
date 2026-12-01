// Child process for tests/presence-close-2026-11-26.test.ts: made-up data only, a vault under the test's temporary folder.
// stay <root>: opens the vault as any Shrugbit process does, says READY, and stays until killed.
// die <root>: opens the vault and is killed at once, without its exit handler (so its presence entry is left behind).
import { homePaths } from '../../src/home.js';

const [mode, root] = process.argv.slice(2);
homePaths(root);
if (mode === 'stay') { console.log('READY'); setInterval(() => undefined, 1000); }
if (mode === 'die') { console.log('READY'); process.kill(process.pid, 'SIGKILL'); }
