/**
 * The Import page's save (commitImportGently) on an encrypted vault: does it finish, and are the notes there? Found while
 * building the scale run (scripts/stress/scale.ts): the flush step opens each note by its real name, which an encrypted
 * vault never writes (its notes have opaque names).
 *
 * Usage: node --import tsx scripts/stress/import-encrypted.ts
 */
import { cleanup, runDir } from './lib.js';

async function main() {
  const base = runDir('import-encrypted');
  try {
    const { registerRoot, encryptVault } = await import('../../src/secure/vault-fs.js');
    const { prepareImport, commitImportGently } = await import('../../src/import/report.js');
    const { listContext } = await import('../../src/context/vault.js');
    for (const enc of [false, true]) {
      const root = `${base}/vault-${enc ? 'encrypted' : 'plain'}`;
      (await import('node:fs')).default.mkdirSync(root, { recursive: true });
      registerRoot(root);
      if (enc) encryptVault(root, { keychain: false, passphrase: 'correct horse battery staple' });
      const prep = prepareImport({ files: [{ path: 'notes/a.md', data: new TextEncoder().encode('# A\n\nI like short answers.\n') }, { path: 'notes/b.md', data: new TextEncoder().encode('# B\n\nOur team ships on Thursdays.\n') }] }, 'markdown');
      let result = '';
      try { const r = await commitImportGently(prep.docs, root, { share: 'personal' }); result = `saved ${r.added}`; } catch (e) { result = `error: ${(e as Error).message.slice(0, 160)}`; }
      console.log(JSON.stringify({ vault: enc ? 'encrypted' : 'plain', result, notesNow: listContext(root).length }));
    }
  } finally { cleanup(base); }
}

main().catch(e => { console.error(e); process.exit(1); });
