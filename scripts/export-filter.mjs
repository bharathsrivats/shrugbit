// Run by scripts/package-release.sh on the exported copy only: node scripts/export-filter.mjs <folder>.
// The exported copy is the committed tree as it is: no file is rewritten. The interface stays so the release script has one shape.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** One tracked file as it is exported: always the same text. */
export function exportedText(_rel, text) { return text; }

/** Nothing to filter. */
export function filterExport(_root) { return { stripped: [], rewritten: [] }; }

/** Fields the filter should have removed from an exported folder: none. */
export function leftoverAuthorFields(_root) { return []; }

const real = p => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  if (process.argv[2] === '--print') process.stdout.write(fs.readFileSync(process.argv[3], 'utf8'));
  else if (process.argv[2] !== '--verify') {
    const root = process.argv[2];
    if (!root || !fs.statSync(root, { throwIfNoEntry: false })?.isDirectory()) { console.error('usage: node scripts/export-filter.mjs <exported folder> | --print <path>'); process.exit(2); }
  }
}
