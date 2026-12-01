/**
 * Rename the product in one command.
 *
 *   npx tsx scripts/rename.ts --name "Newname" [--slug newname] [--env NEWNAME] [--dry-run]
 *
 *   --name     how the name is shown to people (pages, messages, documents). Letters, digits, spaces and dashes.
 *   --slug     the short lowercase form: the command people type, the package, the data folder. Default: the name in
 *              lowercase letters and digits only ("My Vault" gives "myvault").
 *   --env      the start of every settings variable (NEWNAME_HOME, NEWNAME_TOKEN). Default: the slug in capitals.
 *   --dry-run  show what would change and change nothing.
 *   --root     the folder to work on (default: this repository). Used by the tests on copies.
 *   --undo <folder>  put everything back. Before writing, a rename copies every file it changes into a folder next to
 *              the repository (it prints the name), because this folder has no version history to go back to.
 *
 * What it changes: the name in every text file of the repository (code, tests, documents, the Mac app, the website,
 * the deploy files, install.sh), in the right form for each place: the shown name, the settings prefix, the lowercase
 * command and package name, names inside code, and the "NAME-" in front of recovery keys. Files whose names hold the old
 * name are renamed. src/brand.ts gets the new name, and the old one goes into its LEGACY list, which is what keeps old
 * settings, the old data folder, the old Keychain item and old recovery keys working.
 *
 * What it never changes: the list PROTECTED below (encryption and signature labels, format tags written into vaults and
 * backups, the note header key, the session cookies), in every file of every kind. Those strings are inside every
 * existing vault, backup and browser; changing one would lock people out. Three locks, each enough on its own to stop
 * the whole run before anything is written: the old name inside a protected string is never a replacement; a
 * replacement that would cut into one stops the run; and every file's protected strings are compared byte for byte
 * before and after the planned rename, so any difference, however it came about, stops the run.
 *
 * It also refuses, writing nothing, when: an expected protected string is missing from its file (the code moved and this
 * list must be updated by someone who knows why); a line that looks like it feeds encryption or a signature holds the
 * name and is on neither list (someone must decide); code outside src/home.ts builds the data folder's path itself (it
 * would not find the old folder after the rename).
 *
 * Never touched: node_modules, dist, build, .git, the benchmark data (bench/, docs/bench/), local data folders and files
 * (.demo*, .env), binary files, and this script and src/brand.ts themselves (brand.ts is rewritten on purpose).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// ---------- what must never change ----------

export interface Protected {
  id: string;
  re: RegExp;
  why: string;
  /** Files that must hold this string before and after, so a moved constant is noticed instead of silently missed. */
  anchors?: string[];
}

const CODE = /\.(ts|mts|cts|js|mjs|cjs)$/;

export const PROTECTED: Protected[] = [
  // Labels mixed into every key, file and log line of an encrypted vault (src/secure/crypto.ts).
  { id: 'vault-salt', re: /shrugbit-vault(?=:)/g, why: 'salt of every key made from the vault key', anchors: ['src/secure/crypto.ts'] },
  { id: 'key-check', re: /shrugbit-key-check-v1/g, why: 'tells a wrong key from a damaged vault', anchors: ['src/secure/crypto.ts'] },
  { id: 'file-label', re: /shrugbit-file-v1/g, why: 'bound into every encrypted file', anchors: ['src/secure/crypto.ts'] },
  { id: 'line-label', re: /shrugbit-line-v1/g, why: 'bound into every encrypted log line', anchors: ['src/secure/crypto.ts'] },
  { id: 'wrap-label', re: /shrugbit-wrap-v1/g, why: 'bound into the recovery and passphrase wraps of the vault key', anchors: ['src/secure/crypto.ts'] },
  { id: 'vault-meta-signature', re: /shrugbit-meta-v1/g, why: 'signed into every encrypted vault.json and its sealed copy (control 276)', anchors: ['src/secure/vault-fs.ts'] },
  // Format tags written into files people keep.
  { id: 'vault-format', re: /(?<=['"`])shrugbit-vault(?=['"`])/g, why: 'format tag inside every vault.json', anchors: ['src/secure/vault-fs.ts'] },
  { id: 'backup-format', re: /(?<=['"`])shrugbit-backup(?=['"`])/g, why: 'format tag inside every backup file', anchors: ['src/vault/backup.ts'] },
  // Signatures, commitments and derived keys (Verify, the market, the demand pool).
  { id: 'credential-signature', re: /shrugbit-credential-v1/g, why: 'signed into every credential a wallet holds', anchors: ['src/verify/protocol.ts'] },
  { id: 'proof-context', re: /shrugbit-verify-v1/g, why: 'bound into every proof', anchors: ['src/verify/protocol.ts'] },
  { id: 'pseudonym-signature', re: /shrugbit-verify-pop/g, why: 'signed by the pseudonym key in every answer', anchors: ['src/verify/protocol.ts', 'src/verify/holder.ts'] },
  { id: 'demo-issuer-seed', re: /shrugbit demo issuer v1/g, why: 'seed of the demo issuers\' keys', anchors: ['src/verify/holder.ts'] },
  { id: 'pedersen-generator', re: /SHRUGBIT Pedersen generator H/g, why: 'defines the generator of every commitment', anchors: ['src/market/zk.ts'] },
  { id: 'pedersen-dst', re: /SHRUGBIT-v1-pedersen-H/g, why: 'domain of the commitment generator', anchors: ['src/market/zk.ts'] },
  { id: 'zk-transcript', re: /SHRUGBIT-ZK-v1/g, why: 'label of every zero-knowledge proof transcript', anchors: ['src/market/zk.ts'] },
  { id: 'ring-label', re: /SHRUGBIT-ring-v1/g, why: 'label of every ring signature', anchors: ['src/demand/ring.ts'] },
  { id: 'ring-tag', re: /SHRUGBIT-v1-ring-tag/g, why: 'domain of the ring signature tags', anchors: ['src/demand/ring.ts'] },
  { id: 'market-pseudonym', re: /shrugbit-market-pseudonym-v2/g, why: 'derives from the wallet secret the private key each shop knows a person by', anchors: ['src/verify/holder.ts'] },
  { id: 'market-signature', re: /shrugbit-market-pop/g, why: 'signed by the market private key in every package, checked by the shop', anchors: ['src/verify/holder.ts', 'src/market/market.ts'] },
  { id: 'demand-key', re: /SHRUGBIT-demand-v1/g, why: 'derives the demand pool keys from the wallet secret', anchors: ['src/demand/holder.ts'] },
  { id: 'coupon-hash', re: /SHRUGBIT-coupon-fdh-v1/g, why: 'hash inside every blind-signed coupon', anchors: ['src/demand/blind.ts'] },
  // Key wraps, rewards and the cart, each read in its file: labels that derive keys or bind signatures a person holds.
  { id: 'enclave-kek', re: /shrugbit-enclave-kek-v1/g, why: 'derives the vault key wrap from the Secure Enclave secret', anchors: ['src/secure/touchid.ts'] },
  { id: 'passkey-kek', re: /shrugbit-passkey-kek-v1/g, why: 'derives the vault key wrap from a passkey', anchors: ['src/ui/vault.ts'] },
  { id: 'reward-tier', re: /SHRUGBIT-reward-tier-v1/g, why: 'bound into every reward tier id', anchors: ['src/demand/protocol.ts'] },
  { id: 'reward-coupon', re: /SHRUGBIT-reward-v1/g, why: 'bound into every signed coupon message', anchors: ['src/demand/protocol.ts'] },
  { id: 'cart-hash', re: /shrugbit-cart-v1/g, why: 'bound into every checkout cart hash that shops verify', anchors: ['src/verify/deals.ts'] },
  // Cookies browsers already hold.
  { id: 'session-cookie', re: /shrugbit_session/g, why: 'owner session cookie browsers hold', anchors: ['src/secure/session.ts'] },
  { id: 'device-cookie', re: /shrugbit_device/g, why: 'device cookie browsers hold', anchors: ['src/secure/session.ts'] },
  { id: 'theme-cookie', re: /shrugbit_theme/g, why: 'theme cookie browsers hold', anchors: ['src/ui/layout.ts'] },
  { id: 'local-cookie', re: /shrugbit_local_/g, why: 'cookie holding the local key, one per port, that browsers hold', anchors: ['src/secure/local-key.ts'] },
  // The key under which every note keeps its own settings (kind, share, ...), in the YAML header of each note file.
  { id: 'note-key-property', re: /(?<=[\w$)\]?])\.shrugbit\b/g, why: 'note header key, read as meta.shrugbit', anchors: ['src/context/doc.ts', 'src/context/vault.ts'] },
  { id: 'note-key-bracket', re: /(?<=[\w$)\]]\[\s*['"])shrugbit(?=['"]\s*\])/g, why: 'note header key, read as meta["shrugbit"]' },
  { id: 'note-key-object', re: /(?<!mcpServers:\s*\{\s*)\bshrugbit(?=\s*:\s*\{)/g, why: 'note header key, written as { shrugbit: { ... } }', anchors: ['src/context/vault.ts'] },
  { id: 'note-key-yaml', re: /(?:^|(?<=\\n))shrugbit(?=:(?!\/\/))/gm, why: 'note header key at the start of a YAML line' },
  { id: 'note-key-json', re: /(?<=")shrugbit(?="\s*:\s*\{)/g, why: 'note header key in saved JSON' },
  { id: 'note-key-doc', re: /(?<=`)shrugbit(?=`\s+key\b|:`)/g, why: 'note header key, as documented' },
  { id: 'note-key-reader', re: /\bshrugbitMeta\b/g, why: 'the reader of the note header key', anchors: ['src/context/doc.ts'] },
  // A setting each browser already saved.
  { id: 'advanced-toggle', re: /shrugbit-advanced/g, why: 'browser setting saved under this name', anchors: ['src/ui/layout.ts'] },
];

/**
 * Lines that hold the name next to something that looks like encryption, but were read and are only words. A line
 * that looks like that and is on neither list stops the rename until a person decides.
 */
export const REVIEWED: Array<{ file: RegExp; line: RegExp; why: string }> = [
  { file: /^src\/vault\/seal\.ts$/, line: /throw new Error\('not an? [^']+ bundle'\)/, why: 'an error message' },
  { file: /^src\/context\/compose\.ts$/, line: /<!-- [a-z0-9]+-context v1; items:/, why: 'a marker in exported text, read by nothing' },
  { file: /^src\/ui\/layout\.ts$/, line: /v0\.\d+ prototype\. Nothing leaves this machine/, why: 'the page footer' },
  { file: /^src\/index\.ts$/, line: /console\.log\('[^']+ v\d+\.\d+\.\d+'\)/, why: 'the version line of the status command' },
  { file: /^src\/server\.ts$/, line: /rpName: '[^']+ vault'/, why: 'the name a passkey dialog shows for this vault; the id that matters is rpId' },
  { file: /^src\/ui\/vault\.ts$/, line: /displayName: 'My [^']+ vault'/, why: 'the name a passkey dialog shows for this vault' },
  { file: /^scripts\/sim-crowd-watch\.ts$/, line: /-crowd-sim-(?:vault|noise)\|/, why: 'labels of a simulation, nothing it writes is kept' },
];

// Lines that may feed encryption or a signature.
const CRYPTO_HINT = /\b(?:hkdf|hmac|createHash|createHmac|hashToCurve|argon2id|pbkdf2|scrypt|DST|seed|salt|aad|Aad|AAD|MAGIC|deriveKey|keyCheck|sha1|sha224|sha256|sha384|sha512)\b|\.encode\(|\.update\(|\bsign\(|verifySignature\(/;
const VERSION_TAG = /(?:\bv|-v)\d+\b/;

// ---------- the name and its forms ----------

export interface Brand { name: string; slug: string; envPrefix: string }

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))];

export const pascalOf = (name: string) => name.split(/[^A-Za-z0-9]+/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join('');
export function lowerCamelOf(name: string): string {
  const p = pascalOf(name);
  return p === p.toUpperCase() ? p.toLowerCase() : p[0].toLowerCase() + p.slice(1);
}
/** Same rule as recoveryPrefix in src/brand.ts. */
export const upperOf = (name: string) => name.toUpperCase().replace(/[^A-Z0-9]/g, '');
const capOf = (slug: string) => slug[0].toUpperCase() + slug.slice(1);

export interface Target { name: string; slug: string; env: string; pascal: string; lowerCamel: string; upper: string }
export const targetOf = (b: Brand): Target => ({ name: b.name, slug: b.slug, env: b.envPrefix, pascal: pascalOf(b.name), lowerCamel: lowerCamelOf(b.name), upper: upperOf(b.name) });

type Form = 'recovery' | 'env' | 'identifier' | 'name' | 'slug' | 'article';
interface Rule { form: Form; re: RegExp; to: string; priority: number }

const LEFT = String.raw`(?:(?<![A-Za-z0-9_])|(?<=\\[nrt]))`; // not inside a word; "\n" and "\t" in a string count as a gap
const RIGHT = String.raw`(?![A-Za-z0-9_])`;

/** Every way the old name appears, each with what replaces it. */
export function rulesFor(from: Brand, to: Target): Rule[] {
  const f = targetOf(from);
  const pascals = uniq([f.pascal, capOf(from.slug)]);
  const camels = uniq([f.lowerCamel, from.slug]);
  const caps = uniq([capOf(from.slug)]).filter(c => c !== from.name);
  const rules: Rule[] = [
    // "NAME-XXXX-..." in front of a recovery key, in examples, placeholders and tests.
    { form: 'recovery', re: new RegExp(`${LEFT}${esc(f.upper)}-(?=XXXX|[0-9A-Z]{4}-|\\(|/)`, 'g'), to: `${to.upper}-`, priority: 1 },
    { form: 'env', re: new RegExp(`${LEFT}${esc(from.envPrefix)}_(?=[A-Z0-9])`, 'g'), to: `${to.env}_`, priority: 2 },
  ];
  for (const p of pascals) {
    rules.push({ form: 'identifier', re: new RegExp(`${LEFT}${esc(p)}(?=[A-Z0-9])`, 'g'), to: to.pascal, priority: 3 });
    rules.push({ form: 'identifier', re: new RegExp(String.raw`(?<=[A-Za-z0-9_])(?<!\\[nrt])` + `${esc(p)}(?![a-z])`, 'g'), to: to.pascal, priority: 3 });
  }
  rules.push({ form: 'name', re: new RegExp(`${LEFT}${esc(from.name)}${RIGHT}`, 'g'), to: to.name, priority: 4 });
  if (f.upper !== from.name) rules.push({ form: 'name', re: new RegExp(`${LEFT}${esc(f.upper)}${RIGHT}`, 'g'), to: to.upper, priority: 5 });
  for (const c of caps) rules.push({ form: 'name', re: new RegExp(`${LEFT}${esc(c)}${RIGHT}`, 'g'), to: to.name, priority: 5 });
  for (const c of camels) rules.push({ form: 'identifier', re: new RegExp(`${LEFT}${esc(c)}(?=[A-Z])`, 'g'), to: to.lowerCamel, priority: 6 });
  rules.push({ form: 'slug', re: new RegExp(`${LEFT}${esc(from.slug)}${RIGHT}`, 'g'), to: to.slug, priority: 7 });
  rules.push({ form: 'slug', re: new RegExp(`(?<=[A-Za-z0-9]_)${esc(from.slug)}${RIGHT}`, 'g'), to: to.slug, priority: 7 });
  return rules;
}

// ---------- one file ----------

interface Span { start: number; end: number }
export interface Edit { start: number; end: number; to: string; form: Form }
interface Found extends Edit { priority: number }
export interface FilePlan { rel: string; before: string; after: string; edits: Edit[]; kept: number; problems: string[] }

function protectedSpans(rel: string, text: string): Array<Span & { id: string; text: string }> {
  const out: Array<Span & { id: string; text: string }> = [];
  for (const p of PROTECTED) {
    for (const m of text.matchAll(new RegExp(p.re.source, p.re.flags))) out.push({ id: p.id, start: m.index!, end: m.index! + m[0].length, text: m[0] });
  }
  return out.sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
}

/** The protected strings of a file, in order: they must be identical before and after. */
export function protectedList(rel: string, text: string): string[] {
  return protectedSpans(rel, text).map(s => `${s.id}:${s.text}`);
}

/** Problems when the protected strings of a file differ between two versions. Empty means they are identical. */
export function checkProtected(rel: string, before: string, after: string): string[] {
  const a = protectedList(rel, before);
  const b = protectedList(rel, after);
  if (a.length === b.length && a.every((x, i) => x === b[i])) return [];
  const missing = a.filter(x => !b.includes(x));
  const added = b.filter(x => !a.includes(x));
  return [`${rel}: protected strings would change (${a.length} before, ${b.length} after${missing.length ? `; changed: ${missing.slice(0, 3).join(', ')}` : ''}${added.length ? `; new: ${added.slice(0, 3).join(', ')}` : ''})`];
}

const lineAt = (text: string, i: number) => {
  const s = text.lastIndexOf('\n', i - 1) + 1;
  const e = text.indexOf('\n', i);
  return { no: text.slice(0, s).split('\n').length, line: text.slice(s, e < 0 ? text.length : e), col: i - s };
};

/** A comment cannot feed encryption: a line that starts as one, or a match after "//" (not "://") on its line. */
const inComment = (line: string, col: number) => /^\s*(\/\/|\/\*|\*|#)/.test(line) || /(^|[^:])\/\//.test(line.slice(0, col));

/** Plans the replacements in one text. `protect: false` is for file names, which hold no protected string. */
export function planText(rel: string, text: string, rules: Rule[], newName: string, protect = true): FilePlan {
  const problems: string[] = [];
  const guard = protect ? protectedSpans(rel, text) : [];
  const found: Found[] = [];
  for (const r of rules) {
    for (const m of text.matchAll(r.re)) found.push({ start: m.index!, end: m.index! + m[0].length, to: r.to, form: r.form, priority: r.priority });
  }
  // Earliest first; at the same place the longest, then the most specific rule.
  found.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start) || a.priority - b.priority);
  const edits: Edit[] = [];
  let kept = 0;
  let last = -1;
  for (const e of found) {
    if (e.start < last) continue;
    const inside = guard.find(g => e.start >= g.start && e.end <= g.end);
    if (inside) { kept++; last = e.end; continue; }
    const across = guard.find(g => e.start < g.end && g.start < e.end);
    if (across) { problems.push(`${rel}:${lineAt(text, e.start).no}: a replacement would cut across the protected "${across.text}"`); last = e.end; continue; }
    edits.push({ start: e.start, end: e.end, to: e.to, form: e.form });
    last = e.end;
  }
  // "a Shrugbit" becomes "an Oakname" when the new name starts with a vowel, and the other way round.
  const vowel = /^[AEIOU]/i.test(newName);
  const articles: Edit[] = [];
  for (const e of edits) {
    if (e.form !== 'name' || e.to !== newName) continue;
    const m = /(^|[^A-Za-z0-9_])(an|An|a|A) $/.exec(text.slice(Math.max(0, e.start - 5), e.start));
    if (!m) continue;
    const word = m[2];
    const want = (word[0] === 'A' ? 'A' : 'a') + (vowel ? 'n' : '');
    if (want === word) continue;
    const start = e.start - word.length - 1;
    if (guard.some(g => start < g.end && g.start < start + word.length)) continue;
    articles.push({ start, end: start + word.length, to: want, form: 'article' });
  }
  const all = [...edits, ...articles].sort((a, b) => a.start - b.start);
  let after = '';
  let at = 0;
  for (const e of all) { after += text.slice(at, e.start) + e.to; at = e.end; }
  after += text.slice(at);
  if (protect) problems.push(...checkProtected(rel, text, after));
  return { rel, before: text, after, edits: all, kept, problems };
}

// ---------- the repository ----------

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', '.git', 'bench', 'docs/bench']);
const KEEP_DOT_DIRS = new Set(['.github']);
const BINARY = /\.(png|jpe?g|gif|ico|icns|webp|heic|pdf|zip|gz|tgz|tar|dmg|sbv|sbe|db|sqlite|woff2?|ttf|otf|mp4|mov|m4a|caf|wav|node|wasm)$/i;
const NOT_OURS = new Set(['scripts/rename.ts', 'src/brand.ts']);

/** Every file the rename looks at, relative to the root, with / separators. */
export function listFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const ent of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = dir ? `${dir}/${ent.name}` : ent.name;
      if (ent.isSymbolicLink()) continue;
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(rel) || SKIP_DIRS.has(ent.name)) continue;
        if (ent.name.startsWith('.') && !KEEP_DOT_DIRS.has(ent.name)) continue;
        walk(rel);
      } else if (ent.isFile()) {
        if (/^\.(demo|env$|DS_Store)/.test(ent.name) || ent.name === '.env') continue;
        out.push(rel);
      }
    }
  };
  walk('');
  return out.sort();
}

function readText(file: string): string | null {
  const buf = fs.readFileSync(file);
  if (buf.subarray(0, 8000).includes(0)) return null;
  const text = buf.toString('utf8');
  return Buffer.from(text, 'utf8').equals(buf) ? text : null;
}

// ---------- src/brand.ts ----------

const BRAND_LINE = /^export const BRAND: Brand = \{ name: '([^'\\]*)', slug: '([^'\\]*)', envPrefix: '([^'\\]*)' \};$/m;
const LEGACY_LINE = /^export const LEGACY: readonly Brand\[\] = \[(.*)\];$/m;
const ENTRY = /\{ name: '([^'\\]*)', slug: '([^'\\]*)', envPrefix: '([^'\\]*)' \}/g;
const brandText = (b: Brand) => `{ name: '${b.name}', slug: '${b.slug}', envPrefix: '${b.envPrefix}' }`;

export function parseBrandFile(text: string): { current: Brand; legacy: Brand[] } | null {
  const b = BRAND_LINE.exec(text);
  const l = LEGACY_LINE.exec(text);
  if (!b || !l || text.match(new RegExp(BRAND_LINE.source, 'gm'))!.length !== 1 || text.match(new RegExp(LEGACY_LINE.source, 'gm'))!.length !== 1) return null;
  const legacy = [...l[1].matchAll(ENTRY)].map(m => ({ name: m[1], slug: m[2], envPrefix: m[3] }));
  if (l[1].replace(ENTRY, '').replace(/[\s,]/g, '') !== '') return null;
  return { current: { name: b[1], slug: b[2], envPrefix: b[3] }, legacy };
}

export function writeBrandFile(text: string, current: Brand, legacy: Brand[]): string {
  return text.replace(BRAND_LINE, `export const BRAND: Brand = ${brandText(current)};`)
    .replace(LEGACY_LINE, `export const LEGACY: readonly Brand[] = [${legacy.map(brandText).join(', ')}];`);
}

// ---------- the new name ----------

export interface Options { name?: string; slug?: string; env?: string; dryRun?: boolean; root?: string; help?: boolean; undo?: string }

/** The new name's three forms, or the reasons it cannot be used. */
export function chooseName(opts: Options, current: Brand, legacy: Brand[]): { brand?: Brand; problems: string[] } {
  const problems: string[] = [];
  const name = (opts.name ?? '').trim();
  if (!name) return { problems: ['--name is required, for example --name "Newname"'] };
  if (!/^[A-Za-z][A-Za-z0-9 -]{0,30}[A-Za-z0-9]$/.test(name) || /\s{2}|--/.test(name)) {
    problems.push(`"${name}" cannot be used as the name: 2 to 32 characters, starting with a letter, then letters, digits, single spaces or dashes, ending with a letter or digit`);
  }
  const slug = opts.slug ?? name.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!/^[a-z][a-z0-9]{1,30}$/.test(slug)) problems.push(`"${slug}" cannot be the short name (--slug): 2 to 31 lowercase letters and digits, starting with a letter. It becomes the command, the package and the data folder, so no spaces or dashes`);
  const env = opts.env ?? slug.toUpperCase();
  if (!/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/.test(env) || env.length > 31) problems.push(`"${env}" cannot start the settings variables (--env): capital letters and digits, single underscores inside, starting with a letter`);
  if (problems.length) return { problems };
  const brand: Brand = { name, slug, envPrefix: env };
  const lower = (s: string) => s.toLowerCase();
  if (lower(name) === lower(current.name) || slug === current.slug) problems.push(`"${name}" is already the name`);
  // The check that nothing of the old name is left would mistake one name inside the other for a leftover.
  for (const [a, b] of [[slug, current.slug], [lower(pascalOf(name)), lower(pascalOf(current.name))]] as const) {
    if (a !== b && (a.includes(b) || b.includes(a))) problems.push(`"${name}" and "${current.name}" contain one another; choose a name that does not include the old one`);
  }
  if (env.startsWith(`${current.envPrefix}_`) || current.envPrefix.startsWith(`${env}_`)) problems.push(`the settings prefix ${env} overlaps ${current.envPrefix}: ${env}_X and ${current.envPrefix}_X must not be confused`);
  for (const l of legacy) {
    if (env.startsWith(`${l.envPrefix}_`) || l.envPrefix.startsWith(`${env}_`)) problems.push(`the settings prefix ${env} overlaps the earlier ${l.envPrefix}`);
  }
  return { brand, problems: [...new Set(problems)] };
}

// ---------- the plan ----------

export interface Plan {
  from: Brand;
  to: Brand;
  files: FilePlan[];
  renames: Array<{ from: string; to: string }>;
  brandFile: { rel: string; after: string };
  refusals: string[];
  warnings: string[];
  leftovers: string[];
  counts: Record<Form, number>;
  kept: number;
}

const DATA_FOLDER_ALLOWED = new Set(['src/home.ts', 'src/brand.ts', 'scripts/rename.ts']);

export function planRename(root: string, opts: Options): Plan {
  const refusals: string[] = [];
  const warnings: string[] = [];
  const brandRel = 'src/brand.ts';
  const brandPath = path.join(root, brandRel);
  const brandSrc = fs.existsSync(brandPath) ? fs.readFileSync(brandPath, 'utf8') : '';
  const parsed = parseBrandFile(brandSrc);
  const empty: Record<Form, number> = { recovery: 0, env: 0, identifier: 0, name: 0, slug: 0, article: 0 };
  if (!parsed) {
    return { from: { name: '', slug: '', envPrefix: '' }, to: { name: '', slug: '', envPrefix: '' }, files: [], renames: [], brandFile: { rel: brandRel, after: brandSrc }, refusals: [`${brandRel} is missing or not in the shape this script writes (one BRAND line, one LEGACY line); a person must look at it`], warnings, leftovers: [], counts: empty, kept: 0 };
  }
  const { current, legacy } = parsed;
  const chosen = chooseName(opts, current, legacy);
  if (!chosen.brand || chosen.problems.length) {
    return { from: current, to: chosen.brand ?? current, files: [], renames: [], brandFile: { rel: brandRel, after: brandSrc }, refusals: chosen.problems, warnings, leftovers: [], counts: empty, kept: 0 };
  }
  const to = chosen.brand;
  const target = targetOf(to);
  const rules = rulesFor(current, target);

  const files: FilePlan[] = [];
  const counts = { ...empty };
  let kept = 0;
  const texts = new Map<string, string>();
  for (const rel of listFiles(root)) {
    if (BINARY.test(rel)) continue;
    const text = readText(path.join(root, rel));
    if (text === null) continue;
    texts.set(rel, text);
  }

  // Protected strings must be where they are expected, before anything else is decided.
  for (const p of PROTECTED) {
    for (const a of p.anchors ?? []) {
      const t = texts.get(a);
      if (t === undefined) { refusals.push(`${a} is missing: it should hold the protected "${p.re.source}" (${p.why}). Update the list in scripts/rename.ts after checking where it went`); continue; }
      if (!new RegExp(p.re.source, p.re.flags).test(t)) refusals.push(`${a} no longer holds the protected "${p.re.source}" (${p.why}). Check where it went before renaming, then update the list in scripts/rename.ts`);
    }
  }

  // The new name must not be in the files already: afterwards it could not be told apart from them, and a later
  // rename would change them too (a common word such as "vault" would be a disaster the second time).
  const selfRules = rulesFor(to, target);
  const already: string[] = [];
  for (const [rel, text] of texts) {
    if (NOT_OURS.has(rel)) continue;
    const plan = planText(rel, text, rules, target.name);
    refusals.push(...plan.problems);
    kept += plan.kept;
    for (const e of planText(rel, text, selfRules, target.name).edits) if (e.form !== 'article') already.push(`${rel}:${lineAt(text, e.start).no} (${text.slice(e.start, e.end)})`);
    // A line of the product's code that may feed encryption or a signature and would change: only if a person has read
    // it. Settings names never feed one (the value does, not the name). Tests are left out: a test that disagreed with
    // the code it checks would fail in the full run that must follow every rename.
    if ((CODE.test(rel) || /\.(swift|py|sh)$/.test(rel)) && !rel.startsWith('tests/')) {
      for (const e of plan.edits) {
        if (e.form === 'article' || e.form === 'env') continue;
        const { no, line, col } = lineAt(text, e.start);
        if (inComment(line, col)) continue;
        const near = line.slice(Math.max(0, col - 25), col + (e.end - e.start) + 25);
        if (!CRYPTO_HINT.test(line) && !VERSION_TAG.test(near)) continue;
        if (REVIEWED.some(r => r.file.test(rel) && r.line.test(line))) continue;
        refusals.push(`${rel}:${no}: "${text.slice(e.start, e.end)}" is on a line that may feed encryption or a signature, and is on neither list in scripts/rename.ts: ${line.trim().slice(0, 140)}`);
      }
    }
    // The data folder must be found through src/home.ts, which knows the earlier names.
    if (/\.(ts|mts|js|mjs|cjs|swift)$/.test(rel) && !DATA_FOLDER_ALLOWED.has(rel) && !rel.startsWith('tests/')) {
      for (const m of text.matchAll(new RegExp(`(['"\`])\\.${esc(current.slug)}(?:/[^'"\`]*)?\\1`, 'g'))) {
        refusals.push(`${rel}:${lineAt(text, m.index!).no}: builds the data folder's path itself (${m[0]}); after the rename it would not find the folder made under the old name. Use defaultHome() from src/home.ts instead`);
      }
      for (const m of text.matchAll(new RegExp(`(['"\`])\\.${esc(current.slug)}-workspaces\\.json\\1`, 'g'))) {
        warnings.push(`${rel}:${lineAt(text, m.index!).no}: the workspace list ${m[0]} gets the new name with no look at the old one; a list made before the rename is not shown until it is renamed by hand (or the code uses legacyAwarePath from src/home.ts)`);
      }
    }
    for (const e of plan.edits) counts[e.form]++;
    if (plan.after !== text) files.push(plan);
  }
  if (already.length) refusals.push(`"${to.name}" already appears ${already.length} time(s) in the files, for example ${already.slice(0, 5).join(', ')}. After the rename those could not be told apart from the name, and a later rename would change them too. Choose a name that is not in the files yet`);

  // File names that hold the old name.
  const renames: Array<{ from: string; to: string }> = [];
  const targets = new Set<string>();
  for (const rel of texts.keys()) {
    if (NOT_OURS.has(rel)) continue;
    const next = rel.split('/').map(seg => planText(rel, seg, rules, target.name, false).after).join('/');
    if (next === rel) continue;
    if (targets.has(next) || (texts.has(next) && next !== rel) || fs.existsSync(path.join(root, next))) refusals.push(`renaming ${rel} to ${next} would overwrite another file`);
    targets.add(next);
    renames.push({ from: rel, to: next });
  }
  for (const rel of listFiles(root)) {
    if (!texts.has(rel) && !NOT_OURS.has(rel) && new RegExp(esc(current.slug), 'i').test(rel)) warnings.push(`${rel} holds the old name but is not text; it was left as it is`);
  }

  // What is left of the old name after the rename, outside the protected strings: shown, never silently kept.
  const leftovers: string[] = [];
  const oldWord = new RegExp(uniq([current.slug, esc(current.name), current.envPrefix]).join('|'), 'gi');
  for (const [rel, text] of texts) {
    if (NOT_OURS.has(rel)) continue;
    const after = files.find(f => f.rel === rel)?.after ?? text;
    const guard = protectedSpans(rel, after);
    for (const m of after.matchAll(oldWord)) {
      if (guard.some(g => m.index! >= g.start && m.index! < g.end)) continue;
      const { no, line } = lineAt(after, m.index!);
      leftovers.push(`${rel}:${no}: ${line.trim().slice(0, 120)}`);
    }
  }

  const newLegacy = [current, ...legacy].filter((b, i, all) => b.slug !== to.slug && all.findIndex(x => x.slug === b.slug) === i);
  const brandAfter = writeBrandFile(brandSrc, to, newLegacy);
  const reread = parseBrandFile(brandAfter);
  if (reread?.current.slug !== to.slug || reread.legacy.length !== newLegacy.length) refusals.push(`${brandRel} could not be rewritten safely`);

  return { from: current, to, files, renames, brandFile: { rel: brandRel, after: brandAfter }, refusals: [...new Set(refusals)], warnings, leftovers, counts, kept };
}

/** Writes the plan: every file through a temporary file and a rename, then the file renames, then src/brand.ts. */
/** Where the copy of every file as it was before the rename goes: a folder next to the repository, never inside it. */
export function backupDirFor(root: string, now = new Date()): string {
  const base = `${root}.before-rename-${now.toISOString().replace(/:/g, '-')}`;
  let dir = base;
  for (let i = 2; fs.existsSync(dir); i++) dir = `${base}-${i}`;
  return dir;
}

interface Manifest { v: 1; root: string; from: Brand; to: Brand; changed: string[]; renamed: Array<{ from: string; to: string }> }

const writeAtomic = (file: string, text: string | Buffer, mode?: number) => {
  const tmp = `${file}.rename-tmp`;
  fs.writeFileSync(tmp, text, { mode: mode ?? (fs.existsSync(file) ? fs.statSync(file).mode & 0o777 : 0o644) });
  fs.renameSync(tmp, file);
};

/**
 * Writes the plan. First a copy of every file it will change or rename goes into `backup` (with a list of what was
 * done), so `--undo <that folder>` puts everything back. Then every file through a temporary file and a rename, then
 * the file renames, then src/brand.ts.
 */
export function applyPlan(root: string, plan: Plan, backup: string = backupDirFor(root)): string {
  if (plan.refusals.length) throw new Error('refusing to write: the plan has problems');
  if (fs.existsSync(backup)) throw new Error(`${backup} already exists; nothing was written`);
  const changed = [...new Set([...plan.files.map(f => f.rel), ...plan.renames.map(r => r.from), plan.brandFile.rel])];
  for (const rel of changed) {
    fs.mkdirSync(path.dirname(path.join(backup, rel)), { recursive: true });
    fs.copyFileSync(path.join(root, rel), path.join(backup, rel));
  }
  const manifest: Manifest = { v: 1, root, from: plan.from, to: plan.to, changed, renamed: plan.renames };
  fs.writeFileSync(path.join(backup, 'rename-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  for (const f of plan.files) writeAtomic(path.join(root, f.rel), f.after);
  for (const r of plan.renames) {
    fs.mkdirSync(path.dirname(path.join(root, r.to)), { recursive: true });
    fs.renameSync(path.join(root, r.from), path.join(root, r.to));
  }
  writeAtomic(path.join(root, plan.brandFile.rel), plan.brandFile.after);
  return backup;
}

/** Puts back what a rename changed, from the folder applyPlan wrote. Returns how many files were restored. */
export function undoRename(root: string, backup: string): number {
  const file = path.join(backup, 'rename-manifest.json');
  if (!fs.existsSync(file)) throw new Error(`${backup} is not a folder this script made (no rename-manifest.json)`);
  const m = JSON.parse(fs.readFileSync(file, 'utf8')) as Manifest;
  if (m.v !== 1 || path.resolve(m.root) !== path.resolve(root)) throw new Error(`${backup} was made for ${m.root}, not for ${root}`);
  for (const r of [...m.renamed].reverse()) {
    if (fs.existsSync(path.join(root, r.to))) fs.renameSync(path.join(root, r.to), path.join(root, r.from));
  }
  for (const rel of m.changed) {
    const src = path.join(backup, rel);
    const mode = fs.statSync(src).mode & 0o777;
    writeAtomic(path.join(root, rel), fs.readFileSync(src), mode);
  }
  return m.changed.length;
}

// ---------- the command ----------

export function parseArgs(argv: string[]): Options {
  const o: Options = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => { const v = argv[++i]; if (v === undefined) throw new Error(`${a} needs a value`); return v; };
    if (a === '--name') o.name = value();
    else if (a === '--slug') o.slug = value();
    else if (a === '--env') o.env = value();
    else if (a === '--root') o.root = value();
    else if (a === '--undo') o.undo = value();
    else if (a === '--dry-run') o.dryRun = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error(`unknown option: ${a}`);
  }
  return o;
}

function report(plan: Plan, dryRun: boolean): string {
  const out: string[] = [];
  const { from, to } = plan;
  out.push(`${dryRun ? 'Dry run: nothing was written.' : 'Renamed.'} ${from.name} -> ${to.name}   (short name ${from.slug} -> ${to.slug}, settings ${from.envPrefix}_* -> ${to.envPrefix}_*)`);
  out.push(`Files changed: ${plan.files.length}. Files renamed: ${plan.renames.length}. Replacements: ${Object.values(plan.counts).reduce((a, b) => a + b, 0)}.`);
  const c = plan.counts;
  out.push(`  shown name ${c.name}, settings prefix ${c.env}, short name ${c.slug}, inside code names ${c.identifier}, recovery key prefix ${c.recovery}, "a"/"an" fixed ${c.article}`);
  for (const r of plan.renames) out.push(`  file renamed: ${r.from} -> ${r.to}`);
  out.push(`Protected strings left exactly as they were: ${plan.kept} place(s) where the old name is part of one.`);
  out.push(`src/brand.ts: the new name, with ${from.name} added to LEGACY so old settings, the old data folder, the Keychain item and old recovery keys keep working.`);
  if (plan.leftovers.length) {
    out.push(`Left as they are (the old name in a form this script does not change; check each): ${plan.leftovers.length}`);
    for (const l of plan.leftovers.slice(0, 40)) out.push(`  ${l}`);
    if (plan.leftovers.length > 40) out.push(`  ... and ${plan.leftovers.length - 40} more`);
  }
  for (const w of plan.warnings) out.push(`Note: ${w}`);
  if (plan.files.some(f => f.rel.startsWith('deploy/'))) {
    out.push(`Note for a server set up before the rename: its deploy/.env still says ${from.envPrefix}_DOMAIN (rename those lines to ${to.envPrefix}_), and its vault is in the Docker volume deploy_${from.slug}-data while the new files name deploy_${to.slug}-data: copy the volume before updating (deploy/README.md, Backups). /opt/${from.slug} becomes /opt/${to.slug} only for new servers.`);
  }
  out.push('Next: npx tsc --noEmit -p .  and  npx vitest run  (both must pass), then open the app and look.');
  return out.join('\n');
}

export function main(argv: string[]): number {
  let opts: Options;
  try { opts = parseArgs(argv); } catch (e) { console.error(`rename: ${(e as Error).message}`); return 2; }
  const root = path.resolve(opts.root ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
  if (opts.undo) {
    try { console.log(`Put back ${undoRename(root, path.resolve(opts.undo))} file(s) as they were before the rename.`); return 0; } catch (e) { console.error(`rename: ${(e as Error).message}`); return 1; }
  }
  if (opts.help || !opts.name) {
    console.log('Usage: npx tsx scripts/rename.ts --name "Newname" [--slug newname] [--env NEWNAME] [--dry-run]\n       npx tsx scripts/rename.ts --undo <the folder a rename printed>');
    return opts.help ? 0 : 2;
  }
  const plan = planRename(root, opts);
  if (plan.refusals.length) {
    console.error(`Nothing was changed. The rename stopped for ${plan.refusals.length} reason(s):`);
    for (const r of plan.refusals) console.error(`  - ${r}`);
    return 1;
  }
  const backup = opts.dryRun ? null : applyPlan(root, plan);
  console.log(report(plan, !!opts.dryRun));
  if (backup) console.log(`Every file as it was before is in ${backup}\nTo undo the whole rename: npx tsx scripts/rename.ts --undo "${backup}"`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) process.exitCode = main(process.argv.slice(2));
