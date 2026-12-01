#!/usr/bin/env node
// The bill of materials for a release: every package Shrugbit ships (its production dependencies, at every level), each with
// its version and licence, as CycloneDX JSON. A company that adopts Shrugbit reads it to match what it runs against known
// vulnerabilities and to check the licences.
//
//   node scripts/sbom.mjs                               -> build/sbom.cdx.json
//   node scripts/sbom.mjs --out <file>                  -> another file (the release workflow names the release's)
//   node scripts/sbom.mjs --runtime <node binary>       -> also lists that Node.js (the Mac app carries its own)
//   node scripts/sbom.mjs --installed <app folder>      -> also checks the packages on disk in <app folder>/node_modules
//                                                          are exactly the ones listed (the Mac app's copy)
//
// How: `npm sbom --sbom-format cyclonedx --omit dev --package-lock-only`, run offline (npm_config_offline=true), from the
// lockfile that `npm ci` installs, so the result does not depend on whatever happens to sit in node_modules. Then the
// result is checked against the lockfile, read separately: every shipped package must be listed with its version and a
// licence, nothing that does not ship may be listed, and the top entry must be this package. Measured 2026-10-27 with npm
// 10.9.8: npm's own output left out 3 of the 42 shipped packages (inherits, once, wrappy) and the links to them. Those
// are added from the lockfile, each marked with the property "shrugbit:sbom:source" = "package-lock.json", and the run says
// so. A package the result still lacks, or one with no version or licence, stops the script (exit 1) and no file is
// written: an incomplete list is never attached to a release.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ADDED = 'shrugbit:sbom:source';

/** The name a lockfile entry installs under: its own `name` (an alias) or the last folder of its path. */
function nameOf(key, entry) {
  if (entry.name) return entry.name;
  const i = key.lastIndexOf('node_modules/');
  return key.slice(i + 'node_modules/'.length);
}

/**
 * The packages a production install puts on disk, from package-lock.json (version 2 or 3): every entry under node_modules
 * except those only development needs (`dev`). An optional dependency of a shipped package ships when it installs, so it
 * is kept. A linked folder cannot be listed honestly from the lockfile, so it is returned as a problem.
 */
export function shippedPackages(lock) {
  if (!lock || typeof lock.packages !== 'object' || lock.packages === null) throw new Error('package-lock.json has no "packages" section (lockfile version 2 or later is needed)');
  const out = new Map();
  const problems = [];
  for (const [key, entry] of Object.entries(lock.packages)) {
    if (!key.startsWith('node_modules/') && !key.includes('/node_modules/')) continue;
    if (entry.dev) continue;
    if (entry.link) { problems.push(`${key} is a link to another folder; the lockfile cannot say what it holds`); continue; }
    const name = nameOf(key, entry);
    out.set(`${name}@${entry.version}`, { name, version: entry.version, license: entry.license, path: key, resolved: entry.resolved, integrity: entry.integrity, dependencies: { ...(entry.dependencies ?? {}), ...(entry.optionalDependencies ?? {}) } });
  }
  return { packages: out, problems };
}

/** Where Node would find `dep` when required from the package at `fromKey`, by the lockfile's folders. */
function resolveIn(lock, fromKey, dep) {
  let dir = fromKey;
  for (;;) {
    const candidate = dir ? `${dir}/node_modules/${dep}` : `node_modules/${dep}`;
    if (lock.packages[candidate]) return candidate;
    if (!dir) return null;
    const i = dir.lastIndexOf('/node_modules/');
    dir = i < 0 ? '' : dir.slice(0, i);
  }
}

const licenceOf = l => (typeof l === 'string' && l.trim() ? (/^[A-Za-z0-9.+-]+$/.test(l.trim()) ? [{ license: { id: l.trim() } }] : [{ expression: l.trim() }]) : []);

/** sha512-<base64> from the lockfile, as CycloneDX writes hashes (hex). */
function hashesOf(integrity) {
  const m = /^sha512-([A-Za-z0-9+/=]+)$/.exec(integrity ?? '');
  return m ? [{ alg: 'SHA-512', content: Buffer.from(m[1], 'base64').toString('hex') }] : [];
}

const listsLicence = c => Array.isArray(c.licenses) && c.licenses.some(l => (l.license && (l.license.id || l.license.name)) || (typeof l.expression === 'string' && l.expression.trim()));

/**
 * Fills in what npm's output left out, from the lockfile: shipped packages it did not list (marked as added), the links
 * between shipped packages, and the top entry's name (npm writes the folder's name there, so it changed with the checkout
 * folder). Licences are copied only from the lockfile; nothing is guessed.
 */
export function completeSbom(sbom, lock, pkg) {
  const out = structuredClone(sbom);
  const { packages } = shippedPackages(lock);
  out.components = Array.isArray(out.components) ? out.components : [];
  const have = new Set(out.components.map(c => `${c.name}@${c.version}`));
  const added = [];
  for (const [ref, p] of packages) {
    if (have.has(ref)) continue;
    const purlName = p.name.startsWith('@') ? `%40${p.name.slice(1)}` : p.name;
    out.components.push({
      'bom-ref': ref, type: 'library', name: p.name, version: p.version, scope: 'required', purl: `pkg:npm/${purlName}@${p.version}`,
      properties: [{ name: 'cdx:npm:package:path', value: p.path }, { name: ADDED, value: 'package-lock.json' }],
      ...(p.resolved ? { externalReferences: [{ type: 'distribution', url: p.resolved }] } : {}),
      hashes: hashesOf(p.integrity),
      licenses: licenceOf(p.license),
    });
    added.push(ref);
  }
  // The dependency graph, rebuilt from the lockfile for every shipped package (npm dropped the links to what it left out).
  const refOfKey = new Map([...packages.values()].map(p => [p.path, `${p.name}@${p.version}`]));
  const rootRef = out.metadata?.component?.['bom-ref'] ?? `${pkg.name}@${pkg.version}`;
  const graph = new Map();
  const rootDeps = { ...(lock.packages['']?.dependencies ?? {}), ...(lock.packages['']?.optionalDependencies ?? {}) };
  graph.set(rootRef, Object.keys(rootDeps).map(d => resolveIn(lock, '', d)).filter(k => k && refOfKey.has(k)).map(k => refOfKey.get(k)));
  for (const p of packages.values()) {
    graph.set(`${p.name}@${p.version}`, Object.keys(p.dependencies).map(d => resolveIn(lock, p.path, d)).filter(k => k && refOfKey.has(k)).map(k => refOfKey.get(k)));
  }
  out.dependencies = [...graph].map(([ref, deps]) => ({ ref, dependsOn: [...new Set(deps)].sort() }));
  if (out.metadata?.component) out.metadata.component.name = pkg.name;
  return { sbom: out, added };
}

/** Adds the Node.js runtime a build carries (the Mac app): its version as it reports it, and the binary's SHA-256. */
export function withRuntime(sbom, nodeBinary) {
  const out = structuredClone(sbom);
  const v = JSON.parse(execFileSync(nodeBinary, ['-p', 'JSON.stringify(process.versions)'], { encoding: 'utf8' }));
  const sha = createHash('sha256').update(fs.readFileSync(nodeBinary)).digest('hex');
  out.components.push({
    'bom-ref': `node@${v.node}`, type: 'platform', name: 'node', version: v.node, scope: 'required', purl: `pkg:generic/node@${v.node}`,
    description: 'The Node.js runtime inside the app (Contents/Resources/node)',
    hashes: [{ alg: 'SHA-256', content: sha }], licenses: [{ license: { id: 'MIT' } }],
    properties: Object.entries(v).filter(([k]) => ['v8', 'uv', 'openssl', 'zlib', 'sqlite', 'icu', 'napi'].includes(k)).map(([k, x]) => ({ name: `shrugbit:runtime:${k}`, value: String(x) })),
  });
  const root = out.dependencies?.find(d => d.ref === out.metadata?.component?.['bom-ref']);
  if (root) root.dependsOn = [...new Set([...root.dependsOn, `node@${v.node}`])].sort();
  return out;
}

/** Every problem with an SBOM, judged against the lockfile; an empty list means it is complete. */
export function checkSbom(sbom, lock, pkg) {
  const problems = [];
  const { packages, problems: lockProblems } = shippedPackages(lock);
  problems.push(...lockProblems);
  if (!sbom || sbom.bomFormat !== 'CycloneDX') problems.push('not a CycloneDX document');
  const comps = Array.isArray(sbom?.components) ? sbom.components : [];
  const top = sbom?.metadata?.component;
  if (!top) problems.push('no top entry (metadata.component)');
  else {
    if (top.name !== pkg.name) problems.push(`the top entry is named "${top.name}", not "${pkg.name}"`);
    if (top.version !== pkg.version) problems.push(`the top entry has version "${top.version}", not "${pkg.version}"`);
    if (!listsLicence(top)) problems.push('the top entry has no licence');
  }
  const listed = new Map();
  for (const c of comps) {
    const ref = `${c.name}@${c.version}`;
    if (!c.name) problems.push('an entry has no name');
    if (typeof c.version !== 'string' || !c.version.trim()) problems.push(`${c.name ?? '(no name)'} has no version`);
    if (!listsLicence(c)) problems.push(`${ref} has no licence`);
    listed.set(ref, c);
  }
  for (const ref of packages.keys()) if (!listed.has(ref)) problems.push(`${ref} ships but is not listed`);
  for (const [ref, c] of listed) {
    const runtime = c.type === 'platform' && c.name === 'node';
    if (!packages.has(ref) && !runtime) problems.push(`${ref} is listed but does not ship (a development package, or not in the lockfile)`);
  }
  return problems;
}

/** The packages on disk under <dir>/node_modules (name@version), read from each package.json. */
export function installedPackages(dir) {
  const out = new Set();
  const walk = nm => {
    if (!fs.existsSync(nm)) return;
    for (const n of fs.readdirSync(nm)) {
      if (n.startsWith('.')) continue;
      const full = path.join(nm, n);
      if (n.startsWith('@')) { for (const s of fs.readdirSync(full)) visit(path.join(full, s)); continue; }
      visit(full);
    }
  };
  const visit = p => {
    const st = fs.lstatSync(p);
    if (st.isSymbolicLink()) { out.add(`LINK:${p}`); return; }
    if (!st.isDirectory()) return;
    const pj = JSON.parse(fs.readFileSync(path.join(p, 'package.json'), 'utf8'));
    out.add(`${pj.name}@${pj.version}`);
    walk(path.join(p, 'node_modules'));
  };
  walk(path.join(dir, 'node_modules'));
  return out;
}

function main(argv) {
  const opt = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const outFile = path.resolve(opt('--out') ?? path.join(ROOT, 'build', 'sbom.cdx.json'));
  const runtime = opt('--runtime');
  const installed = opt('--installed');
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  let raw;
  try {
    raw = execFileSync('npm', ['sbom', '--sbom-format', 'cyclonedx', '--omit', 'dev', '--package-lock-only'], {
      cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, npm_config_offline: 'true', npm_config_audit: 'false', npm_config_fund: 'false', npm_config_update_notifier: 'false' },
    });
  } catch (e) {
    console.error(`FAIL: npm sbom did not run: ${String(e.stderr || e.message).split('\n').slice(0, 5).join(' ')}`);
    process.exit(1);
  }
  let sbom;
  try { sbom = JSON.parse(raw); } catch { console.error('FAIL: npm sbom did not print JSON'); process.exit(1); }
  const before = checkSbom(sbom, lock, pkg);
  const { sbom: done, added } = completeSbom(sbom, lock, pkg);
  const final = runtime ? withRuntime(done, runtime) : done;
  const problems = checkSbom(final, lock, pkg);
  if (installed) {
    const onDisk = installedPackages(installed);
    const shipped = new Set(shippedPackages(lock).packages.keys());
    for (const x of onDisk) if (x.startsWith('LINK:')) problems.push(`${x.slice(5)} is a link, not a package copied into the app`);
    for (const ref of shipped) if (!onDisk.has(ref)) problems.push(`${ref} is listed but missing from ${installed}/node_modules`);
    for (const ref of onDisk) if (!ref.startsWith('LINK:') && !shipped.has(ref)) problems.push(`${ref} is in ${installed}/node_modules but not listed (not pruned?)`);
  }
  const shippedCount = shippedPackages(lock).packages.size;
  console.log(`npm sbom listed ${sbom.components?.length ?? 0} packages; ${before.length} problem${before.length === 1 ? '' : 's'} before completing it.`);
  if (added.length) console.log(`Added from package-lock.json (npm left them out): ${added.join(', ')}.`);
  if (problems.length) {
    for (const p of problems) console.error(`FAIL: ${p}`);
    console.error('No bill of materials was written.');
    process.exit(1);
  }
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, `${JSON.stringify(final, null, 2)}\n`);
  console.log(`PASS: ${shippedCount} of ${shippedCount} shipped packages listed, each with a version and a licence${runtime ? ', plus the Node.js runtime' : ''}${installed ? `; ${installed}/node_modules holds exactly these` : ''}.`);
  console.log(`Wrote ${path.relative(process.cwd(), outFile) || outFile}`);
}

// Run as a program, not imported by a test. Compared by real path: through a link (macOS's /var is one) the two spellings
// differ, and until 2026-10-27 the script then did nothing and exited 0, so a build reported a list it never wrote.
const isMain = () => { try { return !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) main(process.argv.slice(2));
