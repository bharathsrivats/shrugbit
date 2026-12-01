/**
 * The cold side of tests/analysis-cache-differential.test.ts, run as its own process so that nothing analysed before is
 * kept: for each copy of the vault (one per step of a sequence), what every app may read (tests/helpers/cache-views.ts).
 *   node --import tsx tests/helpers/cold-views.ts <job.json> <out.json>
 * job.json: { roots: Array<{ root, secret }>, grants: NamedScope[] }. A copy that is encrypted is opened with its secret (a
 * recovery key: no passphrase cost per copy).
 */
import fs from 'node:fs';
import { unlock, vaultStatus } from '../../src/secure/vault-fs.js';
import { viewsOf, type NamedScope } from './cache-views.js';

const job = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')) as { roots: Array<{ root: string; secret: string | null }>; grants: NamedScope[] };
const out: string[] = [];
for (const { root, secret } of job.roots) {
  const vs = vaultStatus(root);
  if (vs.encrypted && !vs.unlocked && !(secret && unlock(root, secret))) { out.push('locked'); continue; }
  out.push(viewsOf(root, job.grants));
}
fs.writeFileSync(process.argv[3], JSON.stringify(out));
