// Child process for tests/chest-flush-exit-2026-11-26.test.ts: queues app questions, then ends in the way argv[3] names. Made-up values only.
import { addItem } from '../../src/context/vault.js';
import { addChestItem, noteAppQuestion, settleAppQuestions } from '../../src/chest/chest.js';
import { encryptVault, lock, unlockForChanges } from '../../src/secure/vault-fs.js';

const [root, how] = process.argv.slice(2);
const PASS = 'chest flush test passphrase';
addItem({ kind: 'note', text: 'Ordinary note about the allotment.', share: 'personal' }, root);
encryptVault(root, { keychain: false, passphrase: PASS });
unlockForChanges(root, PASS);
const item = addChestItem({ label: 'Account', kind: 'account', value: '482916375' }, root);
process.stdout.write(`${item.id}\n`);
// 60 questions at 10 ms each: the right guess is last, so at 300 ms it has not been checked yet.
// Each reply has gone (the returned function), so the batch checks them; the exit and lock flush would take them either way.
for (let i = 0; i < 59; i++) noteAppQuestion(root, 'an app', `ordinary question number ${i} about the allotment`)();
noteAppQuestion(root, 'an app', 'is my account number 482916375 still on file?')();
if (how === 'wait') setTimeout(() => process.exit(0), 300); // still inside the 20 s wait
else {
  void settleAppQuestions();
  if (how === 'exit') setTimeout(() => process.exit(0), 300);
  if (how === 'signal') setTimeout(() => process.stdout.write('ready\n'), 300); // the parent sends SIGTERM
  if (how === 'lock') setTimeout(() => { lock(root); process.stdout.write('locked\n'); setTimeout(() => process.exit(0), 50); }, 300);
  if (how === 'stdin') { process.stdin.resume(); setTimeout(() => process.stdout.write('ready\n'), 300); }
}
