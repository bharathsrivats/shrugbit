/**
 * One Iron Chest save in its own process, for tests/chest-crash-resave.test.ts. Run with SHRUGBIT_FAILPOINT set, the process
 * kills itself at that point inside the save (src/secure/vault-fs.ts failpoint), as a power cut or a forced quit would.
 * Usage: node --import tsx tests/helpers/chest-crash-child.ts <vault> <passphrase> <label> <value>
 */
import { addChestItem } from '../../src/chest/chest.js';
import { registerRoot, unlock } from '../../src/secure/vault-fs.js';

const [root, pass, label, value] = process.argv.slice(2);
registerRoot(root);
if (!unlock(root, pass)) { console.error('could not unlock'); process.exit(3); }
addChestItem({ label, kind: 'account', value }, root);
console.log('saved');
