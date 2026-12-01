// A second Shrugbit process for the Face ID list lock test (green audit PH-4): takes the list's lock, says so, waits, then writes the
// list as it would after a change of its own (adds one phone), and lets go.
import fs from 'node:fs';
import { withFileLock } from '../../src/sentinel/chain.js';
import { faceidFile } from '../../src/phone/faceid.js';

const [root, newId, holdMs, removeId] = process.argv.slice(2);
withFileLock(`${faceidFile(root)}.lock`, () => {
  process.stdout.write('locked\n');
  // Reads first, writes after the wait: the stale read-modify-write window a second process has when nothing is locked.
  const j = JSON.parse(fs.readFileSync(faceidFile(root), 'utf8'));
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(holdMs));
  if (removeId) j.passkeys = j.passkeys.filter((k: { id: string }) => k.id !== removeId);
  j.passkeys.push({ id: newId, jwk: { kty: 'EC' }, counter: 0, name: 'Second phone', created: new Date().toISOString(), rpId: 'x.example', lastUsed: null });
  fs.writeFileSync(faceidFile(root), JSON.stringify(j));
});
