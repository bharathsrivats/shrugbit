// The one-command rename (scripts/rename.ts), run on a small repository made in a temporary folder: real copies of every
// file that holds a protected string, plus a few files with every form of the name. The fixtures are built from the
// current name in src/brand.ts, so this file means the same thing before and after any real rename.
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { BRAND, LEGACY, recoveryPrefix } from '../src/brand.js';
import { PROTECTED, applyPlan, checkProtected, chooseName, lowerCamelOf, parseBrandFile, pascalOf, planRename, planText, protectedList } from '../scripts/rename.js';

const repoFile = (rel: string) => fileURLToPath(new URL(`../${rel}`, import.meta.url));
const B = BRAND;
const E = B.envPrefix;
const UP = recoveryPrefix(B);
const CAP = B.slug[0].toUpperCase() + B.slug.slice(1);
const NEW = B.slug === 'zorbex' ? 'Quillon' : 'Zorbex';
const new_ = NEW.toLowerCase();
const NEW_UP = NEW.toUpperCase();

const ANCHORS = [...new Set(PROTECTED.flatMap(p => p.anchors ?? []))];

function makeRepo(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rename-script-'));
  const put = (rel: string, text: string | Buffer) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
  for (const rel of ['src/brand.ts', ...ANCHORS]) put(rel, fs.readFileSync(repoFile(rel)));
  put('src/ui/page.ts', [
    `export const title = '${B.name} is locked';`,
    `export function ${lowerCamelOf(B.name)}Home(): string { return process.env.${E}_HOME ?? ''; }`,
    `export const envLine = 'printf "${E}_DOMAIN=%s\\n${E}_NOTES_MODEL=%s"';`,
    `export const isOurs = (s: string) => /${B.name}/.test(s);`,
    `export function answersAs${CAP}(): boolean { return true; }`,
    `export const cmd = 'run ${B.slug} serve, data in ~/.${B.slug}';`,
    `export const uri = '${B.slug}://context';`,
    `export const placeholder = 'Passphrase or recovery key (${UP}-XXXX-...)';`,
    `export const err = 'not an ${B.name} bundle';`,
    `export const scope = ['${B.slug}'];`,
    '',
  ].join('\n'));
  // The note header key never changes, whatever the product is called.
  put('src/notes.ts', [
    `const fm = '---\\nshrugbit:\\n  share: private\\n---\\nbody';`,
    `const doc = serializeDoc({ title: 't', shrugbit: { kind: 'note', share: 'private' } }, 'b');`,
    `const share = meta.shrugbit?.share ?? meta['shrugbit'];`,
    `const kit = { mcpServers: { ${B.slug}: { command: 'x' } } };`,
    '',
  ].join('\n'));
  put('deploy/docker-compose.yml', `services:\n  ${B.slug}:\n    environment:\n      ${E}_PUBLIC_URL: https://\${${E}_DOMAIN:?set ${E}_DOMAIN}\n    volumes:\n      - ${B.slug}-data:/data\nvolumes:\n  ${B.slug}-data:\n`);
  // Plain quotes around the documented key, so this file holds it exactly as a document does (and a rename keeps it).
  put('docs/guide.md', `# ${B.name}\n\n` + 'Notes keep their settings under a `shrugbit` key:\n\n```yaml\nshrugbit:\n  share: private\n```\n\n'
    + `${B.name} is an app. Install it as an ${B.name} user: \`npm i -g ${B.slug}\`. Data: \`~/.${B.slug}\`; set \`${E}_HOME\` to move it.\n`);
  put(`mac/${pascalOf(B.name)}App.swift`, `struct ${pascalOf(B.name)}App {}\nlet shown = "${B.name}"\nlet list = ".${B.slug}-workspaces.json"\n`);
  put('package.json', `{\n  "name": "${B.slug}",\n  "bin": { "${B.slug}": "./dist/index.js" }\n}\n`);
  // Never touched: dependencies, build output, local data, binary files.
  put('node_modules/pkg/index.js', `module.exports = '${B.name} ${B.slug}';\n`);
  put('dist/index.js', `console.log('${B.name}');\n`);
  put('.demo/note.md', `${B.name} demo\n`);
  put('assets/logo.png', Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0]), Buffer.from(B.name)]));
  return root;
}

function hashes(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full); else out.set(path.relative(root, full), createHash('sha256').update(fs.readFileSync(full)).digest('hex'));
    }
  };
  walk(root);
  return out;
}

const read = (root: string, rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const runCli = (...args: string[]) => spawnSync(repoFile('node_modules/.bin/tsx'), [repoFile('scripts/rename.ts'), ...args], { encoding: 'utf8', timeout: 60_000 });

describe('the rename', () => {
  let root: string;
  beforeEach(() => { root = makeRepo(); });

  it('changes every form of the name, and leaves every protected string byte for byte', () => {
    const before = new Map(ANCHORS.map(rel => [rel, protectedList(rel, read(root, rel))]));
    const plan = planRename(root, { name: NEW });
    expect(plan.refusals).toEqual([]);
    applyPlan(root, plan);

    const page = read(root, 'src/ui/page.ts');
    for (const s of [`'${NEW} is locked'`, `${lowerCamelOf(NEW)}Home()`, `process.env.${NEW_UP}_HOME`, `printf "${NEW_UP}_DOMAIN=%s\\n${NEW_UP}_NOTES_MODEL=%s"`,
      `/${NEW}/.test`, `answersAs${NEW}()`, `'run ${new_} serve, data in ~/.${new_}'`, `'${new_}://context'`, `(${NEW_UP}-XXXX-...)`, `'not a ${NEW} bundle'`, `['${new_}']`]) {
      expect(page).toContain(s);
    }
    const notes = read(root, 'src/notes.ts');
    expect(notes).toContain(`'---\\nshrugbit:\\n  share: private\\n---\\nbody'`);
    expect(notes).toContain(`{ title: 't', shrugbit: { kind: 'note', share: 'private' } }`);
    expect(notes).toContain(`meta.shrugbit?.share ?? meta['shrugbit']`);
    expect(notes).toContain(`mcpServers: { ${new_}: { command`);
    expect(read(root, 'deploy/docker-compose.yml')).toBe(`services:\n  ${new_}:\n    environment:\n      ${NEW_UP}_PUBLIC_URL: https://\${${NEW_UP}_DOMAIN:?set ${NEW_UP}_DOMAIN}\n    volumes:\n      - ${new_}-data:/data\nvolumes:\n  ${new_}-data:\n`);
    const guide = read(root, 'docs/guide.md');
    expect(guide).toContain('under a `shrugbit` key');
    expect(guide).toContain('```yaml\nshrugbit:\n  share: private');
    expect(guide).toContain(`${NEW} is an app. Install it as a ${NEW} user: \`npm i -g ${new_}\`. Data: \`~/.${new_}\`; set \`${NEW_UP}_HOME\``);
    expect(fs.existsSync(path.join(root, `mac/${pascalOf(B.name)}App.swift`))).toBe(false);
    expect(read(root, `mac/${NEW}App.swift`)).toBe(`struct ${NEW}App {}\nlet shown = "${NEW}"\nlet list = ".${new_}-workspaces.json"\n`);
    expect(JSON.parse(read(root, 'package.json'))).toEqual({ name: new_, bin: { [new_]: './dist/index.js' } });

    for (const rel of ANCHORS) expect(protectedList(rel, read(root, rel)), rel).toEqual(before.get(rel));
    expect(read(root, 'src/secure/crypto.ts')).toContain('shrugbit-file-v1');
    expect(read(root, 'src/secure/session.ts')).toContain("'shrugbit_session'");

    const brand = parseBrandFile(read(root, 'src/brand.ts'))!;
    expect(brand.current).toEqual({ name: NEW, slug: new_, envPrefix: NEW_UP });
    expect(brand.legacy).toEqual([B, ...LEGACY]);
    expect(plan.leftovers).toEqual([]);
    expect(plan.warnings.some(w => w.includes('workspace list'))).toBe(true);
  });

  it('never touches dependencies, build output, local data or binary files', () => {
    const untouched = ['node_modules/pkg/index.js', 'dist/index.js', '.demo/note.md', 'assets/logo.png'];
    const before = hashes(root);
    applyPlan(root, planRename(root, { name: NEW }));
    const after = hashes(root);
    for (const rel of untouched) expect(after.get(rel), rel).toBe(before.get(rel));
  });

  it('keeps a copy of everything it changed next to the repository, and --undo puts every file back', () => {
    const before = hashes(root);
    const r = runCli('--root', root, '--name', NEW);
    expect(r.status, r.stderr).toBe(0);
    const backup = /To undo the whole rename: npx tsx scripts\/rename\.ts --undo "([^"]+)"/.exec(r.stdout)?.[1];
    expect(backup && path.dirname(backup)).toBe(path.dirname(root));
    expect(hashes(root)).not.toEqual(before);
    const u = runCli('--root', root, '--undo', backup!);
    expect(u.status, u.stderr).toBe(0);
    expect(hashes(root)).toEqual(before);
    expect(runCli('--root', makeRepo(), '--undo', backup!).status).toBe(1); // a copy made for another folder is refused
  });

  it('with --dry-run, says what it would do and writes nothing', () => {
    const before = hashes(root);
    const r = runCli('--root', root, '--name', NEW, '--dry-run');
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('Dry run: nothing was written.');
    expect(r.stdout).toMatch(/Files changed: \d+\. Files renamed: 1\./);
    expect(hashes(root)).toEqual(before);
  });

  it('refuses, writing nothing, when a protected string is no longer where it is expected', () => {
    const crypto = read(root, 'src/secure/crypto.ts');
    fs.writeFileSync(path.join(root, 'src/secure/crypto.ts'), crypto.replace(/shrugbit-file-v1/g, 'moved-elsewhere'));
    const before = hashes(root);
    const r = runCli('--root', root, '--name', NEW);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('src/secure/crypto.ts no longer holds the protected "shrugbit-file-v1"');
    expect(hashes(root)).toEqual(before);
  });

  it('refuses when a line that may feed encryption holds the name and nobody has decided about it', () => {
    fs.writeFileSync(path.join(root, 'src/new-label.ts'), `const label = te.encode('${B.name}-new-label-v2');\n`);
    const plan = planRename(root, { name: NEW });
    expect(plan.refusals.join('\n')).toMatch(/src\/new-label\.ts:1: .* may feed encryption or a signature/);
    expect(() => applyPlan(root, plan)).toThrow(/refusing to write/);
  });

  it('refuses a name that is already a word in the files, which a later rename could not tell apart', () => {
    expect(planRename(root, { name: 'Vault' }).refusals.join('\n')).toMatch(/"Vault" already appears \d+ time\(s\) in the files, for example src\//);
  });

  it('refuses when code outside src/home.ts builds the data folder path itself', () => {
    fs.writeFileSync(path.join(root, 'src/elsewhere.ts'), `const dir = path.join(os.homedir(), '.${B.slug}');\n`);
    expect(planRename(root, { name: NEW }).refusals.join('\n')).toMatch(/src\/elsewhere\.ts:1: builds the data folder's path itself/);
  });

  it('a second rename keeps both earlier names, newest first, and still leaves the protected strings alone', () => {
    const before = new Map(ANCHORS.map(rel => [rel, protectedList(rel, read(root, rel))]));
    applyPlan(root, planRename(root, { name: NEW }));
    const plan = planRename(root, { name: 'Quartzite' });
    expect(plan.refusals).toEqual([]);
    applyPlan(root, plan);
    const brand = parseBrandFile(read(root, 'src/brand.ts'))!;
    expect(brand.current.slug).toBe('quartzite');
    expect(brand.legacy.map(b => b.slug)).toEqual([new_, B.slug, ...LEGACY.map(b => b.slug)]);
    for (const rel of ANCHORS) expect(protectedList(rel, read(root, rel)), rel).toEqual(before.get(rel));
    expect(read(root, 'src/ui/page.ts')).toContain('QUARTZITE-XXXX');
    expect(plan.leftovers).toEqual([]);
  });
});

// One example of every protected string, written the way the code and the documents write it.
const SAMPLES: Record<string, string> = {
  'vault-salt': 'te.encode(`shrugbit-vault:${vaultId}`)',
  'key-check': "te.encode('shrugbit-key-check-v1')",
  'file-label': 'shrugbit-file-v1',
  'line-label': 'shrugbit-line-v1',
  'wrap-label': 'shrugbit-wrap-v1',
  'vault-meta-signature': 'shrugbit-meta-v1',
  'vault-format': "format: 'shrugbit-vault'",
  'backup-format': 'format: `shrugbit-backup`',
  'credential-signature': "['shrugbit-credential-v1', c.attr]",
  'proof-context': 'shrugbit-verify-v1',
  'pseudonym-signature': 'shrugbit-verify-pop',
  'demo-issuer-seed': "seed: 'shrugbit demo issuer v1: dmv'",
  'pedersen-generator': 'SHRUGBIT Pedersen generator H',
  'pedersen-dst': "{ DST: 'SHRUGBIT-v1-pedersen-H' }",
  'zk-transcript': 'SHRUGBIT-ZK-v1',
  'ring-label': 'SHRUGBIT-ring-v1',
  'ring-tag': 'SHRUGBIT-v1-ring-tag',
  'market-pseudonym': 'shrugbit-market-pseudonym-v2',
  'market-signature': "sign(sk, ['shrugbit-market-pop', offer.id])",
  'demand-key': 'SHRUGBIT-demand-v1',
  'coupon-hash': "update('SHRUGBIT-coupon-fdh-v1')",
  'enclave-kek': "hkdfSync('sha256', shared, vaultId, 'shrugbit-enclave-kek-v1', 32)",
  'passkey-kek': "info: new TextEncoder().encode('shrugbit-passkey-kek-v1')",
  'reward-tier': "JSON.stringify(['SHRUGBIT-reward-tier-v1', seller])",
  'reward-coupon': "JSON.stringify(['SHRUGBIT-reward-v1', c.seller])",
  'cart-hash': "sha256(`shrugbit-cart-v1|${checkoutHash}`)",
  'session-cookie': 'Cookie: shrugbit_session=abc',
  'device-cookie': 'Cookie: shrugbit_device=abc',
  'local-cookie': 'Cookie: shrugbit_local_4400=abc',
  'theme-cookie': 'Cookie: shrugbit_theme=dark',
  'note-key-property': 'const share = f.meta.shrugbit;',
  'note-key-bracket': "meta['shrugbit']",
  'note-key-object': "serializeDoc({ title, shrugbit: { share: 'private' } })",
  'note-key-yaml': '\nshrugbit:', // a line of its own, as in a note's header
  'note-key-json': '{"shrugbit": {"share": "private"}}',
  'note-key-doc': 'settings live under a `shrugbit` key',
  'note-key-reader': 'shrugbitMeta(meta).share',
  'advanced-toggle': "localStorage.getItem('shrugbit-advanced')",
};
const KINDS = ['ts', 'mjs', 'md', 'json', 'yml', 'sh', 'swift', 'py', 'html', 'css', 'txt'];

describe('protected strings', () => {
  let root: string;
  beforeEach(() => { root = makeRepo(); });

  it('every protected string has an example here, and the example is what its rule recognises', () => {
    expect(Object.keys(SAMPLES).sort()).toEqual(PROTECTED.map(p => p.id).sort());
    for (const p of PROTECTED) expect(new RegExp(p.re.source, p.re.flags).test(SAMPLES[p.id]), p.id).toBe(true);
  });

  it('are kept byte for byte in every kind of file, not only in code', () => {
    const text = `${Object.values(SAMPLES).join('\n')}\n`;
    for (const k of KINDS) fs.writeFileSync(path.join(root, `src/samples.${k}`), text);
    const plan = planRename(root, { name: NEW });
    expect(plan.refusals).toEqual([]);
    applyPlan(root, plan);
    for (const k of KINDS) expect(read(root, `src/samples.${k}`), k).toBe(text);
  });

  it('a replacement that would cut into a protected string stops the whole rename, and nothing is written', () => {
    const rx = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    PROTECTED.push({ id: 'test-cut', re: new RegExp(`${rx(UP.slice(-1))}-ABCD`, 'g'), why: 'test' });
    try {
      fs.writeFileSync(path.join(root, 'src/cut.ts'), `const example = '${UP}-ABCD-EFGH';\n`);
      const before = hashes(root);
      const plan = planRename(root, { name: NEW });
      expect(plan.refusals.join('\n')).toMatch(/src\/cut\.ts:1: a replacement would cut across the protected/);
      expect(() => applyPlan(root, plan)).toThrow(/refusing to write/);
      expect(hashes(root)).toEqual(before);
    } finally { PROTECTED.splice(PROTECTED.findIndex(p => p.id === 'test-cut'), 1); }
  });

  it('a protected string the rename would change in any other way (here: through the text around it) stops the rename', () => {
    const rx = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    PROTECTED.push({ id: 'test-context', re: new RegExp(`QQQ(?=[^\\n]*${rx(B.name)} is)`, 'g'), why: 'test' });
    try {
      fs.writeFileSync(path.join(root, 'src/context-test.ts'), `const s = 'QQQ'; // ${B.name} is here\n`);
      const before = hashes(root);
      const plan = planRename(root, { name: NEW });
      expect(plan.refusals.join('\n')).toMatch(/src\/context-test\.ts: protected strings would change/);
      expect(() => applyPlan(root, plan)).toThrow(/refusing to write/);
      expect(hashes(root)).toEqual(before);
    } finally { PROTECTED.splice(PROTECTED.findIndex(p => p.id === 'test-context'), 1); }
  });
});

describe('the checks behind the refusals', () => {
  it('a protected string that changed is reported', () => {
    const text = fs.readFileSync(repoFile('src/secure/crypto.ts'), 'utf8');
    expect(checkProtected('src/secure/crypto.ts', text, text)).toEqual([]);
    expect(checkProtected('src/secure/crypto.ts', text, text.replace('shrugbit-wrap-v1', `${new_}-wrap-v1`))).toHaveLength(1);
  });

  it('a replacement that would cut across a protected string is reported, not made', () => {
    const text = "seed: 'shrugbit demo issuer v1: dmv'";
    const plan = planText('src/x.ts', text, [{ form: 'slug', re: /issuer v1: dmv/g, to: 'x', priority: 1 }], NEW);
    expect(plan.problems.join(' ')).toMatch(/cut across the protected "shrugbit demo issuer v1"/);
    expect(plan.edits).toEqual([]);
  });

  it('names that would break something are refused, with the reason', () => {
    const problems = (o: Parameters<typeof chooseName>[0]) => chooseName(o, B, [...LEGACY]).problems.join(' ');
    expect(problems({})).toMatch(/--name is required/);
    for (const bad of ['A', '9lives', "Tom's", 'Two  Spaces', 'Ends-', 'x'.repeat(33)]) expect(problems({ name: bad }), bad).toMatch(/cannot be used as the name/);
    expect(problems({ name: B.name })).toMatch(/already the name/);
    expect(problems({ name: `${B.name}Pro` })).toMatch(/contain one another/);
    expect(problems({ name: NEW, slug: 'my-vault' })).toMatch(/cannot be the short name/);
    expect(problems({ name: NEW, env: `${E}_X` })).toMatch(/overlaps/);
    expect(chooseName({ name: 'My Vault' }, B, []).brand).toEqual({ name: 'My Vault', slug: 'myvault', envPrefix: 'MYVAULT' });
  });
});
