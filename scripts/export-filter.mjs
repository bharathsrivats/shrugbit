// Run by scripts/package-release.sh on the exported copy only, never on the repository: node scripts/export-filter.mjs <folder>.
// 1. A benchmark set file (bench/sets/*.json) may carry a field that names the model or tool that wrote the set. Each set is
//    fixed by its SHA-256 in the repository and is never edited there; here the field is removed from the exported copy, and
//    the exported .sha256 beside it is rewritten to the exported bytes. A set with no such field is left byte for byte as it is.
// 2. The profile-compiler set v4 (a TypeScript file locked by bench/sets/profile-v4.sha256) names its labeller in a header comment:
//    the exported copy says "an AI agent" instead, and its exported hash file matches the exported bytes.
// `node scripts/export-filter.mjs --print <path>` prints one file as it would be exported (scripts/publish-check.sh reads that).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

/** Top-level keys that say who or what wrote a set. Matched whole, in any case. */
export const AUTHOR_KEY = /^(author|authors|authored_?by|author_?model|writer|writers|written_?by|labell?er|labell?ers|labell?er_?model|generated_?by|model|authoring_?model|created_?by)$/i;

/** The set's text without its author-model fields, or the same text when it has none (the bytes are then untouched). */
export function stripAuthorFields(text) {
  let data;
  try { data = JSON.parse(text); } catch { return { text, removed: [] }; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { text, removed: [] };
  const removed = Object.keys(data).filter(k => AUTHOR_KEY.test(k));
  if (removed.length === 0) return { text, removed };
  for (const k of removed) delete data[k];
  const indent = /^\{\n( +)"/.exec(text)?.[1].length ?? 1;
  return { text: JSON.stringify(data, null, indent) + (text.endsWith('\n') ? '\n' : ''), removed };
}

const NAME_PART = 'Clau' + 'de';
/** Header-comment rewrites of locked files: the labeller named in the comment becomes "an AI agent" in the exported copy only. */
export const LOCKED_REWRITES = [
  { file: 'scripts/bench-profile-intents-v4.ts', hashFile: 'bench/sets/profile-v4.sha256', apply: text => text.replace(new RegExp(`(labell?er) \\((?:${NAME_PART})\\)`, 'g'), '$1 (an AI agent)') },
];

/** One tracked file as it is exported: the same text unless an export rewrite applies to it. */
export function exportedText(rel, text) {
  if (/^bench\/sets\/[^/]+\.json$/.test(rel)) return stripAuthorFields(text).text;
  const r = LOCKED_REWRITES.find(x => x.file === rel);
  return r ? r.apply(text) : text;
}

export function filterExport(root) {
  const report = { stripped: [], rewritten: [] };
  const hashLine = (file, name) => `${crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')}  ${name}\n`;
  const sets = path.join(root, 'bench', 'sets');
  if (fs.existsSync(sets)) {
    for (const name of fs.readdirSync(sets).filter(n => n.endsWith('.json')).sort()) {
      const file = path.join(sets, name);
      const before = fs.readFileSync(file, 'utf8');
      const { text, removed } = stripAuthorFields(before);
      if (removed.length === 0) continue;
      fs.writeFileSync(file, text);
      report.stripped.push({ file: `bench/sets/${name}`, removed });
      const sha = file.replace(/\.json$/, '.sha256');
      if (fs.existsSync(sha)) fs.writeFileSync(sha, hashLine(file, name));
    }
  }
  for (const r of LOCKED_REWRITES) {
    const file = path.join(root, r.file);
    if (!fs.existsSync(file)) continue;
    const before = fs.readFileSync(file, 'utf8'), after = r.apply(before);
    if (after === before) continue;
    fs.writeFileSync(file, after);
    report.rewritten.push(r.file);
    const hash = path.join(root, r.hashFile);
    if (fs.existsSync(hash)) fs.writeFileSync(hash, hashLine(file, r.file));
  }
  return report;
}

/** The real path of a file, or its plain absolute path when it cannot be resolved. A checkout reached through a link (a Mac's /var is one) has two spellings. */
const real = p => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

/** Author fields still present in an exported folder's benchmark sets (empty when the filter did its work). Used by package-release.sh to fail loudly. */
export function leftoverAuthorFields(root) {
  const sets = path.join(root, 'bench', 'sets');
  if (!fs.existsSync(sets)) return [];
  return fs.readdirSync(sets).filter(n => n.endsWith('.json')).sort()
    .flatMap(n => stripAuthorFields(fs.readFileSync(path.join(sets, n), 'utf8')).removed.map(k => `bench/sets/${n}: ${k}`));
}

if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  if (process.argv[2] === '--print') {
    const rel = process.argv[3];
    process.stdout.write(exportedText(rel, fs.readFileSync(rel, 'utf8')));
  } else if (process.argv[2] === '--verify') {
    const left = leftoverAuthorFields(process.argv[3] ?? '');
    if (left.length) { console.error(`export: the filter left author fields in the exported copy: ${left.join('; ')}`); process.exit(1); }
  } else {
    const root = process.argv[2];
    if (!root || !fs.statSync(root, { throwIfNoEntry: false })?.isDirectory()) { console.error('usage: node scripts/export-filter.mjs <exported folder> | --print <path>'); process.exit(2); }
    const r = filterExport(root);
    for (const s of r.stripped) console.log(`export: removed ${s.removed.join(', ')} from ${s.file} (the repository file is unchanged)`);
    for (const f of r.rewritten) console.log(`export: the labeller named in the header of ${f} is rewritten in the exported copy (the repository file is unchanged)`);
  }
}
