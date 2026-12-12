/**
 * The verifier kit: one file a shop or an app can run with Node and nothing else, to ask for proofs and check them. It holds only
 * the app's side of Verify (src/verify/protocol.ts and deals.ts): no vault code, no network call. `--check` says if the file is stale.
 * Usage: tsx scripts/build-verifier-kit.ts [--check]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const KIT = path.join(ROOT, 'site', 'verifier-kit', 'shrugbit-verify.mjs');
const ENTRY = `export { checkRequest, createRequest, newAppKey, requestHash, verifyResponse, ageAtLeast, describe, validStatement, statementKey } from './src/verify/protocol.ts';
export { DEALS, DEALS_NOT_YET, dealById, cartNonce, cartRequest, checkCart } from './src/verify/deals.ts';`;

/**
 * The bundler names each module in a comment above it, by its path from the checkout. A package found in a folder above the
 * checkout (a shared node_modules, a linked one) would be named `../node_modules/...` or `../../x/node_modules/...`, so the same
 * source would build different bytes in another layout. Every such path is cut to start at its own `node_modules/`.
 */
export function normaliseKit(text: string): string {
  return text.replace(/^\/\/ (?:\S*?\/)?(?=node_modules\/\S*$)/gm, '// ');
}

/** `root`: the checkout to build from (the repository itself, unless a test builds from another layout). */
export async function buildKit(root: string = ROOT): Promise<string> {
  // The bundler measures its paths from the real folder of the working directory, so the entry is given by that same real path:
  // a checkout reached through a link (/tmp, /var on a Mac) would otherwise be named by a path that climbs out and back in.
  const base = fs.realpathSync(root);
  const r = await build({
    stdin: { contents: ENTRY, resolveDir: base, loader: 'ts', sourcefile: 'kit.ts' },
    bundle: true, platform: 'node', format: 'esm', target: 'node20', write: false, legalComments: 'none', minify: false, treeShaking: true, logLevel: 'silent',
    // The path comments in the file name each module as seen from the checkout, never the folder a linked node_modules really
    // lives in; normaliseKit then cuts a path that leaves the checkout, so the kit is the same on every machine and names none of
    // this one's folders.
    absWorkingDir: base, preserveSymlinks: true,
    banner: { js: '// Shrugbit verifier kit: ask for zero-knowledge proofs and check them. PROOF OF CONCEPT, NOT AUDITED. Makes no network call. Built from src/verify by scripts/build-verifier-kit.ts.' },
  });
  return normaliseKit(r.outputFiles[0].text);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const text = await buildKit();
  if (process.argv.includes('--check')) {
    const same = fs.existsSync(KIT) && fs.readFileSync(KIT, 'utf8') === text;
    console.log(same ? 'verifier kit is up to date' : 'verifier kit is stale: run tsx scripts/build-verifier-kit.ts');
    process.exit(same ? 0 : 1);
  }
  fs.mkdirSync(path.dirname(KIT), { recursive: true });
  fs.writeFileSync(KIT, text);
  console.log(`Wrote ${path.relative(ROOT, KIT)}: ${(Buffer.byteLength(text) / 1024).toFixed(1)} KB`);
}
