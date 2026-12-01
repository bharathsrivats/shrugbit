// scripts/publish-check.sh refuses to pass while anything personal is in what git would publish (2026-11-09, launch preparation).
// The check once flagged seven Guard test fixtures that use made-up home folders (/Users/sam/, /Users/dana/, /Users/x/) to test Guard's
// local-path detection. Those three made-up names are allowed inside tests/ only (2026-11-09); a real name, a word from the
// private list, the same made-up path in shipped code, a placeholder and a missing private list all still stop it.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';

const SCRIPT = path.resolve(__dirname, '../scripts/publish-check.sh');
const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

const git = (root: string, ...args: string[]) => spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' });
const head = (root: string) => git(root, 'rev-parse', 'HEAD').stdout.trim();
/** One more commit in a test repository: the files written, added and committed; returns its hash. */
function commit(root: string, files: Record<string, string>, message: string): string {
  for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), c); }
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', message);
  return head(root);
}

/** `filing`: what the private list says about the patent filing. By default the first commit is the filed one and the receipt has arrived. */
function repo(extra: Record<string, string> = {}, opts: { privateList?: boolean; notice?: string; filing?: { filed?: string | null; receipt?: string | null; after?: string[] } } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-publish-check-')); roots.push(root);
  const files: Record<string, string> = {
    'LICENSE': 'Licensor: Example\n\n# PolyForm Strict License 1.0.0\n\nTerms\n', 'NOTICE': opts.notice ?? 'Copyright Example Holder\n', 'CLA.md': 'x\n', 'CONTRIBUTING.md': 'x\n', 'SECURITY.md': 'x\n',
    'CODE_OF_CONDUCT.md': 'x\n', 'README.md': 'x\n', '.gitignore': 'node_modules\n', 'src/a.ts': 'export const a = 1;\n', 'tests/a.test.ts': 'export const t = 1;\n', ...extra,
  };
  for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), c); }
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
  fs.copyFileSync(SCRIPT, path.join(root, 'scripts/publish-check.sh'));
  for (const f of ['export-rules.sh', 'export-filter.mjs']) fs.copyFileSync(path.join(path.dirname(SCRIPT), f), path.join(root, 'scripts', f));
  git(root, 'init', '-q');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'first');
  const priv = path.join(root, '..', `${path.basename(root)}-private.conf`); roots.push(priv);
  const r = { root, priv };
  if (opts.privateList !== false) filing(r, opts.filing ?? {});
  return r;
}
/** Writes the private list: the two ordinary lines, then what it says about the filing (filed defaults to the first commit). */
function filing(r: { root: string; priv: string }, f: { filed?: string | null; receipt?: string | null; after?: string[] }) {
  const first = git(r.root, 'rev-list', '--max-parents=0', 'HEAD').stdout.trim();
  const filed = f.filed === undefined ? first : f.filed;
  const receipt = f.receipt === undefined ? 'yes' : f.receipt;
  fs.writeFileSync(r.priv, ['internal: docs/internal-plan.md', 'word: Quillfeather', ...(filed ? [`filed-commit: ${filed}`] : []), ...(receipt ? [`filing-receipt: ${receipt}`] : []), ...(f.after ?? []).map(a => `after-filing: ${a}`)].join('\n') + '\n');
}
function run(r: { root: string; priv: string }) {
  const p = spawnSync('sh', ['scripts/publish-check.sh'], { cwd: r.root, env: { ...process.env, SHRUGBIT_PUBLISH_PRIVATE: r.priv }, encoding: 'utf8' });
  return { code: p.status, out: `${p.stdout}${p.stderr}` };
}

describe('publish-check', () => {
  it('stops when LICENSE is not the PolyForm Strict text, or still holds the Licensor or contact placeholder (2026-11-28)', () => {
    const agpl = run(repo({ LICENSE: 'GNU AFFERO GENERAL PUBLIC LICENSE\nVersion 3\n' }));
    expect(agpl.code).toBe(1);
    expect(agpl.out).toContain('LICENSE is not the PolyForm Strict License 1.0.0 text');
    const held = run(repo({ LICENSE: 'Licensor: {{LICENSOR}}\n\n# PolyForm Strict License 1.0.0\n\nTerms\n' }));
    expect(held.code).toBe(1);
    expect(held.out).toContain('LICENSE still has a placeholder');
  });
  it('stops on an environment file of any suffix, and still lets the example file through (audit F, 30 November 2026)', () => {
    const prod = run(repo({ '.env.production': 'KEY=1\n' }));
    expect(prod.code).toBe(1);
    expect(prod.out).toContain('a secret, demo vault or backup file would be published');
    const nested = run(repo({ 'deploy/.env.local': 'KEY=1\n' }));
    expect(nested.code).toBe(1);
    const example = run(repo({ 'deploy/.env.example': 'KEY=\n' }));
    expect(example.out).not.toContain('a secret, demo vault or backup file would be published');
    // An example file inside a folder that is itself stopped is still stopped (referee of 1098a53).
    expect(run(repo({ '.demo/.env.example': 'KEY=\n' })).out).toContain('a secret, demo vault or backup file would be published');
    expect(run(repo({ 'shrugbit-vault/.env.example': 'KEY=\n' })).code).toBe(1);
  });
  it('(control) a clean repository with a private list passes', () => {
    const r = run(repo());
    expect(r.out).toContain('Ready to publish');
    expect(r.code).toBe(0);
  });
  it('the made-up home folders sam, dana and x are allowed inside tests/', () => {
    const r = run(repo({ 'tests/paths.test.ts': "const a = '/Users/sam/Documents/x'; const b = '/Users/dana/y'; const c = '/Users/x/z';\n" }));
    expect(r.out).not.toContain('STOP');
    expect(r.code).toBe(0);
  });
  it('a real home folder name inside tests/ still stops it', () => {
    const r = run(repo({ 'tests/paths.test.ts': "const a = '/Users" + "/samantha/Documents';\n" }));
    expect(r.out).toContain('STOP: personal detail or local path in tests/paths.test.ts');
    expect(r.code).toBe(1);
  });
  it('a made-up home folder in shipped code (outside tests/) still stops it', () => {
    const r = run(repo({ 'src/b.ts': "export const p = '/Users/sam/Documents';\n" }));
    expect(r.out).toContain('STOP: personal detail or local path in src/b.ts');
    expect(r.code).toBe(1);
  });
  it('a made-up and a real folder in the same test file still stops it', () => {
    const r = run(repo({ 'tests/paths.test.ts': "const a = '/Users/sam/x'; const b = '/Users" + "/realperson/y';\n" }));
    expect(r.out).toContain('STOP: personal detail or local path in tests/paths.test.ts');
  });
  it('a word from the private list inside tests/ still stops it', () => {
    const r = run(repo({ 'tests/words.test.ts': "// written for Quillfeather\n" }));
    expect(r.out).toContain('STOP: personal detail or local path in tests/words.test.ts');
    expect(r.code).toBe(1);
  });
  it('a missing private list stops it (nothing personal can be checked)', () => {
    const r = run(repo({}, { privateList: false }));
    expect(r.out).toContain('no private list');
    expect(r.code).toBe(1);
  });
  it('the copyright placeholder still stops it', () => {
    const r = run(repo({}, { notice: 'Copyright [[COPYRIGHT HOLDER]]\n' }));
    expect(r.out).toContain('NOTICE still says [[COPYRIGHT HOLDER]]');
    expect(r.code).toBe(1);
  });
  it('a connection key, an app sign-in token or a refresh token in shipped code stops it (every prefix the program issues)', () => {
    for (const prefix of ['sbt_', 'sbo_', 'sbr_']) {
      const r = run(repo({ 'src/b.ts': `export const t = '${prefix}${'A'.repeat(43)}';\n` }));
      expect(r.out, prefix).toContain('STOP: what looks like a real token or key in src/b.ts');
      expect(r.code, prefix).toBe(1);
    }
  });
  // Home folders in any case and with digits, dots or dashes, on a Mac or on Linux. Each path is joined from two parts, so this
  // test file does not itself carry one.
  it('a home folder with capitals, digits, dots or dashes, or a Linux home folder, stops it in shipped code and in tests/', () => {
    for (const home of ['/Users' + '/Jordan.Lee/notes', '/Users' + '/dev-01/x', '/Users' + '/Riley_K/x', '/home' + '/riley/x', '/home' + '/Dev.2/x']) {
      for (const f of ['src/b.ts', 'tests/b.test.ts']) {
        const r = run(repo({ [f]: `export const p = '${home}';\n` }));
        expect(r.out, `${home} in ${f}`).toContain(`STOP: personal detail or local path in ${f}`);
        expect(r.code, `${home} in ${f}`).toBe(1);
      }
    }
  });
  it('path syntax made only of dots is not a home folder', () => {
    const r = run(repo({ 'tests/b.test.ts': "const a = '/Users" + "/../etc'; const b = '/Users" + "/./x'; const c = '/Users" + "/.../y';\n" }));
    expect(r.out).not.toContain('STOP');
    expect(r.code).toBe(0);
  });
  // Keys inside tests/. Each planted key is joined from parts, so this test file does not itself carry one.
  it('the program\'s own keys stop it inside tests/ too', () => {
    for (const prefix of ['sbt_', 'sbo_', 'sbr_']) {
      const r = run(repo({ 'tests/b.test.ts': `const t = '${prefix}${'Q'.repeat(43)}';\n` }));
      expect(r.out, prefix).toContain('STOP: what looks like a real token or key in tests/b.test.ts');
      expect(r.code, prefix).toBe(1);
    }
  });
  it('a private key block or a long outside key inside tests/ stops it, except in the named fixtures', () => {
    const planted = ['-----BEGIN ' + 'PRIVATE KEY-----', '-----BEGIN RSA ' + 'PRIVATE KEY-----', 'AKIA' + 'Q'.repeat(16), 'github' + '_pat_' + 'Q'.repeat(40), 'ghp' + '_' + 'Q'.repeat(36)];
    for (const k of planted) {
      const r = run(repo({ 'tests/b.test.ts': `const k = '${k}';\n` }));
      expect(r.out, k).toContain('STOP: what looks like a real token or key in tests/b.test.ts');
      expect(r.code, k).toBe(1);
      const ok = run(repo({ 'tests/silo.test.ts': `const k = '${k}';\n` }));
      expect(ok.out, `${k} in a named fixture`).not.toContain('STOP');
      expect(ok.code).toBe(0);
    }
    // A named fixture still may not hold one of the program's own keys.
    const own = run(repo({ 'tests/silo.test.ts': `const t = '${'sbr_'}${'Q'.repeat(43)}';\n` }));
    expect(own.out).toContain('STOP: what looks like a real token or key in tests/silo.test.ts');
  });
  it('the standby key writer\'s own line passes in its file, and nothing else behind the header does', () => {
    const real = fs.readFileSync(path.resolve(__dirname, '../src/standby/destroy.ts'), 'utf8');
    const ok = run(repo({ 'src/standby/destroy.ts': real }));
    expect(ok.out).not.toContain('token or key');
    const elsewhere = run(repo({ 'src/standby/other.ts': real }));
    expect(elsewhere.out).toContain('STOP: what looks like a real token or key in src/standby/other.ts');
    const head = '-----BEGIN OPENSSH ' + 'PRIVATE KEY-----', body = 'b3BlbnNzaC1rZXktdjE';
    const held = [
      `const k = \`${head}\\n\${'${body}'}\`;`, // inside a ${...}
      `const k = \`${head}\\n\${''}${body}\`;`, // after a ${...}
      `const k = \`${head}\\n\${body}\\n\`;`, // another value
      `const k = \`${head}\\n\${all.match('${body}')}\`;`, // inside the writer's own call
      `const k = '${head}\\n${body}';`,
      `const k = '${head}';`,
      `const a = '${'AKIA' + 'Q'.repeat(16)}';`,
    ];
    for (const line of held) {
      const r = run(repo({ 'src/standby/destroy.ts': `${real}\n${line}\n` }));
      expect(r.out, line).toContain('STOP: what looks like a real token or key in src/standby/destroy.ts');
      expect(r.code).toBe(1);
    }
  });
  // Step 7 (2026-11-14): a comment or document that quotes the owner or the maintainer, or says whose yes or word led to a change,
  // stops it. Each planted line is joined here from two parts, so this test file does not itself carry one.
  it('a quote of the owner or the maintainer in shipped code stops it, in every form the step names, straight or curly apostrophe', () => {
    const planted: Array<[string, string]> = [
      ['// One tap for one app (2026-10-28, the owner', ': "ask less").'],
      ['// Appetite (2026-10-30, the owner', '\'s "put them on notice").'],
      ['// The practice vault (2026-10-11, the maintainer', '\'s yes).'],
      ['// Renamed (2026-11-10, on the maintainer', '\'s word).'],
      ['// Made because the maintainer', ' asked for it.'],
      ['// As The Maintainer', ' said on the call.'],
      ['// Changed with the maintainer', '’s yes.'],
    ];
    for (const [a, b] of planted) {
      const r = run(repo({ 'src/b.ts': `${a}${b}\nexport const b = 1;\n` }));
      expect(r.out, a + b).toContain('STOP: a quote of the owner or maintainer in src/b.ts');
      expect(r.code, a + b).toBe(1);
    }
  });
  it('product terms pass: "the owner\'s passphrase", the owner\'s device and the maintainer\'s review are not quotes', () => {
    const r = run(repo({ 'src/b.ts': "// The vault is encrypted with the owner's passphrase; the owner's device keeps its own count.\n// Changes here need the maintainer's review (CODEOWNERS).\nexport const b = 1;\n" }));
    expect(r.out).not.toContain('STOP');
    expect(r.out).toContain('Ready to publish');
    expect(r.code).toBe(0);
  });
});

// The filing gate (2026-11-13): the maintainer names one commit, then publishes. The check refuses to
// pass before the receipt is recorded, and refuses any later change under src/ that is not in the register kept in the private list
// (a new mechanism published by accident loses rights that cannot be got back). Everything it cannot check stops the release.
describe('publish-check: the filing gate', () => {
  it('no filed commit named: stops', () => {
    const r = run(repo({}, { filing: { filed: null } }));
    expect(r.out).toContain('names no filed commit');
    expect(r.code).toBe(1);
  });
  it('the receipt is not recorded, or says anything but yes: stops', () => {
    for (const receipt of [null, 'no', 'pending', 'YES please']) {
      const r = run(repo({}, { filing: { receipt } }));
      expect(r.out, String(receipt)).toContain('filing receipt is not recorded');
      expect(r.code).toBe(1);
    }
  });
  it('a filed commit this repository does not have: stops, and says it could not check', () => {
    const r = run(repo({}, { filing: { filed: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef' } }));
    expect(r.out).toContain('is not in this repository');
    expect(r.code).toBe(1);
  });
  it('a later commit that changes src/ and is not in the register: stops and names it; listed with a reason: passes', () => {
    const r = repo();
    const c = commit(r.root, { 'src/b.ts': 'export const b = 2;\n' }, 'a new mechanism');
    const stopped = run(r);
    expect(stopped.out).toContain(`commit ${c.slice(0, 7)} changes src/ after the filed commit and is not in the register`);
    expect(stopped.code).toBe(1);
    filing(r, { after: [`${c} a made-up reason`] });
    const ok = run(r);
    expect(ok.out).toContain('Ready to publish');
    expect(ok.code).toBe(0);
  });
  it('two later src commits, one listed: still stops, for the other one only', () => {
    const r = repo();
    const c1 = commit(r.root, { 'src/b.ts': 'export const b = 2;\n' }, 'one');
    const c2 = commit(r.root, { 'src/c.ts': 'export const c = 3;\n' }, 'two');
    filing(r, { after: [`${c1} listed`] });
    const out = run(r);
    expect(out.out).toContain(`commit ${c2.slice(0, 7)} changes src/`);
    expect(out.out).not.toContain(`commit ${c1.slice(0, 7)} changes src/`);
    expect(out.code).toBe(1);
  });
  it('a later commit that touches only docs or tests needs no entry', () => {
    const r = repo();
    commit(r.root, { 'docs/x.md': 'words\n', 'tests/b.test.ts': 'export const t2 = 1;\n' }, 'docs and tests');
    const out = run(r);
    expect(out.out).toContain('Ready to publish');
    expect(out.code).toBe(0);
  });
  it('the filed commit must be a full hash: a branch name, HEAD or a short hash stops', () => {
    for (const filed of ['HEAD', 'master', 'main']) {
      const r = repo();
      const first = git(r.root, 'rev-list', '--max-parents=0', 'HEAD').stdout.trim();
      filing(r, { filed: filed === 'HEAD' ? 'HEAD' : filed });
      const out = run(r);
      expect(out.out, filed).toContain('full 40-character hash');
      expect(out.code).toBe(1);
      filing(r, { filed: first.slice(0, 12) });
      expect(run(r).out).toContain('full 40-character hash');
    }
  });
  it('a register entry must be the full hash: a seven-character prefix allows nothing', () => {
    const r = repo();
    const c = commit(r.root, { 'src/b.ts': 'export const b = 2;\n' }, 'prefix');
    filing(r, { after: [`${c.slice(0, 7)} a prefix only`] });
    const out = run(r);
    expect(out.out).toContain(`commit ${c.slice(0, 7)} changes src/`);
    expect(out.code).toBe(1);
  });
  it('a new file under src/ that is not committed: stops', () => {
    const r = repo();
    fs.writeFileSync(path.join(r.root, 'src/new-untracked.ts'), 'export const n = 1;\n');
    const out = run(r);
    expect(out.out).toContain('not committed');
    expect(out.code).toBe(1);
  });
  it('a register entry shorter than seven characters allows nothing', () => {
    const r = repo();
    const c = commit(r.root, { 'src/b.ts': 'export const b = 2;\n' }, 'short');
    filing(r, { after: [`${c.slice(0, 4)} too short to trust`] });
    expect(run(r).code).toBe(1);
  });
  it('a change under src/ that is not committed: stops', () => {
    const r = repo();
    fs.writeFileSync(path.join(r.root, 'src/a.ts'), 'export const a = 2;\n');
    const out = run(r);
    expect(out.out).toContain('not committed');
    expect(out.code).toBe(1);
  });
  it('no git history at all: stops, and says the gate could not be checked', () => {
    const r = repo();
    fs.rmSync(path.join(r.root, '.git'), { recursive: true, force: true });
    const out = run(r);
    expect(out.out).toContain('filing gate could not be checked');
    expect(out.code).toBe(1);
  });
});

// The tools and models that built the project are not named in what is published (2026-11-14). The names below are put together
// here from two halves so that this file, which ships, does not contain them.
const C = 'Clau' + 'de', S = 'Son' + 'net', O = 'Op' + 'us', H = 'Hai' + 'ku', F = 'Fa' + 'ble', A = 'Anthro' + 'pic';
const SCRIPT_TEXT = fs.readFileSync(SCRIPT, 'utf8');
/** The exact paths the script allows to name the connected app, read from the script itself. */
const LIST_BODY = SCRIPT_TEXT.slice(SCRIPT_TEXT.indexOf('connected_app_file() {'), SCRIPT_TEXT.indexOf('\n}\n', SCRIPT_TEXT.indexOf('connected_app_file() {')));
const ALLOWED = [...LIST_BODY.matchAll(/^\s+([^\s|)#]+)\) return 0 ;;/gm)].map(m => m[1]);

describe('publish-check: no tool or model that built the project is named', () => {
  const stops = (extra: Record<string, string>) => { const r = run(repo(extra)); return r; };
  it('(control) the app named in an allow-listed file, and plain words that only look like the names, pass', () => {
    const r = run(repo({
      'src/connect/kit.ts': `// the ${C} Code app and ${C} Desktop connect over MCP\n`,
      'src/import/codec.ts': 'const AV = /\\.(mp3|opus|aac)$/i; // an octopus, a haiku and a fable are words\n',
    }));
    expect(r.out).toContain('Ready to publish');
    expect(r.code).toBe(0);
  });
  const ALWAYS: Array<[string, string]> = [
    ['a co-author line', `Co-` + `Authored-By: ${C} <noreply@example.invalid>`],
    ['a tool-signature line', `Generated ` + `with ${C} Code`],
    ['a model name', `Reviewed with ${S} and then checked`],
    ['a model name in capitals', `${O} wrote the first draft`],
    ['a second model name', `A ${H} pass over the docs`],
    ['a third model name', `${F} did the tests`],
    ['an agent of the vendor', `The ${C} agents ran every test`],
    ['written by the tool', `This page was written by ${C}.`],
    ['tested by the tool', `Every control was tested by ${C}`],
    ['the tool\'s instruction file', 'See CLAUD' + 'E.md for the rules'],
    ['the tool\'s folder', 'Skills live in .' + C.toLowerCase() + '/skills'],
    ['the tool\'s repository workflow', `uses: ${A.toLowerCase()}s/${C.toLowerCase()}-code-action@v1`],
  ];
  for (const [what, line] of ALWAYS) {
    it(`stops on ${what}, in a page`, () => {
      const r = stops({ 'docs/page.md': `A plain sentence.\n${line}\n` });
      expect(r.code).toBe(1);
      expect(r.out).toMatch(/STOP: .*docs\/page\.md/);
    });
  }
  it('stops on every one of those even in a file that is allowed to name the app', () => {
    for (const [, line] of ALWAYS) {
      const r = stops({ 'src/connect/kit.ts': `// ${line}\n` });
      expect(r.code, line).toBe(1);
      expect(r.out, line).toMatch(/STOP: .*src\/connect\/kit\.ts/);
    }
  });
  it('stops on the app\'s name in a file that is not on the allow-list, and names the file and the line', () => {
    const r = stops({ 'docs/page.md': `one\ntwo\nShrugbit was made with the help of ${C}.\n`, 'src/other.ts': `// ${C} Desktop\n` });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/STOP: .*docs\/page\.md/);
    expect(r.out).toMatch(/STOP: .*src\/other\.ts/);
  });
  it('stops on the vendor\'s name outside the allow-list and passes it where the list allows it', () => {
    expect(stops({ 'docs/page.md': `Ask ${A} for it.\n` }).code).toBe(1);
    expect(stops({ 'src/connect/notice.ts': `// the privacy team of ${A}\n` }).code).toBe(0);
  });
  it('the connected-app vendor lines the product shows pass in exactly their files and stop in any other', () => {
    const lines: Record<string, string> = {
      'src/ui/import.ts': `<tr><td>${C}</td><td>Settings, Privacy, Export data. ${A} emails a link.</td></tr>\n`,
      'src/connect/notice.ts': `{ id: 'x', name: '${A} (${C})', source: 'https://example.invalid/terms' },\n`,
    };
    for (const [file, line] of Object.entries(lines)) {
      const listed = run(repo({ [file]: line }));
      expect(listed.code, `${file} passes`).toBe(0);
      const elsewhere = run(repo({ 'docs/elsewhere.md': line }));
      expect(elsewhere.code, `the same line in another file stops`).toBe(1);
      expect(elsewhere.out).toMatch(/STOP: .*docs\/elsewhere\.md/);
    }
  });
  it('a locked benchmark set is read as it is exported: the labeller named in the locked profile set\'s header passes there and stops anywhere else', () => {
    const line = ` * One labeller (${C}); no second person has reviewed the labels.\n`;
    const r = run(repo({ 'scripts/bench-profile-intents-v4.ts': `/**\n${line} */\n` }));
    expect(r.out).toContain('Ready to publish');
    expect(r.code).toBe(0);
    const other = run(repo({ 'scripts/bench-profile-intents-v5.ts': `/**\n${line} */\n` }));
    expect(other.code).toBe(1);
    expect(other.out).toMatch(/STOP: scripts\/bench-profile-intents-v5\.ts/);
  });
  it('an author-model field in a benchmark set file is read as exported (removed), but the same words anywhere else in the set still stop', () => {
    const withField = JSON.stringify({ author: `${C} ${S}`, items: [{ text: 'a sentence' }] }, null, 1) + '\n';
    expect(run(repo({ 'bench/sets/tags-v9.json': withField })).code).toBe(0);
    const inText = JSON.stringify({ items: [{ text: `written by ${C}` }] }, null, 1) + '\n';
    expect(run(repo({ 'bench/sets/tags-v9.json': inText })).code).toBe(1);
  });
  it('files the release archive leaves out are not checked: the tool\'s own files may name it', () => {
    const r = run(repo({ ['CLAUD' + 'E.md']: `# Instructions for ${C} Code\n`, ['.' + C.toLowerCase() + '/skills/x/SKILL.md']: `${C} ${S}\n`, ['.github/workflows/' + C.toLowerCase() + '.yml']: `uses: ${A}s/x\n` }));
    expect(r.out).toContain('Ready to publish');
    expect(r.code).toBe(0);
  });
  it('without the list of files the archive leaves out, it stops: what would be published cannot be known', () => {
    const r = repo();
    fs.rmSync(path.join(r.root, 'scripts/export-rules.sh'));
    const p = run(r);
    expect(p.code).toBe(1);
    expect(p.out).toMatch(/STOP: .*export-rules/);
  });
  it('the allow-list holds exact paths only, each is tracked in this repository, each still names the app, and none is a held file', () => {
    expect(ALLOWED.length).toBeGreaterThan(20);
    expect(new Set(ALLOWED).size).toBe(ALLOWED.length);
    const tracked = new Set(spawnSync('git', ['ls-files'], { cwd: path.resolve(__dirname, '..'), encoding: 'utf8' }).stdout.split('\n'));
    for (const f of ALLOWED) {
      expect(f, f).not.toMatch(/[*?\[]/);
      expect(tracked.has(f), `${f} is tracked`).toBe(true);
      expect(fs.readFileSync(path.resolve(__dirname, '..', f), 'latin1'), `${f} still names the app or the vendor`).toMatch(new RegExp(`${C}|${A}`, 'i'));
    }
  });
});

// Files that need the connected app's name in a few set phrases only (2026-11-27): the phrases pass, any other sentence stops.
const PHRASE_BODY = SCRIPT_TEXT.slice(SCRIPT_TEXT.indexOf('app_phrase_file() {'), SCRIPT_TEXT.indexOf('\n}\n', SCRIPT_TEXT.indexOf('app_phrase_file() {')));
const PHRASE_FILES = [...PHRASE_BODY.matchAll(/^\s+([^\s|)#]+)\) return 0 ;;/gm)].map(m => m[1]!);
describe('publish-check: the connected app only in set phrases', () => {
  const phrases = [
    `Worked once on one real iPhone with the ${C} app.`, `On real devices, the ${C} app on one iPhone has signed in.`,
    `${C} Code takes one command; ${C} Desktop takes one extension file.`, `Run connect "${C} Desktop" first.`, `${C} and ChatGPT on a phone need phone access.`,
  ].join('\n') + '\n';
  const credits = [
    `Thanks to ${C} and the ${A} team for the work on this release.`, `Shrugbit is a partner of ${A} and ${C} recommends it.`,
    `Thanks to ${C} for the work.`, `Thanks to ${C} Desktop.`, `Worked on one real iPhone with the ${C} app, with ${A}'s support.`, `Our friends at ${A}.`,
  ];
  for (const file of ['CHANGELOG.md', 'docs/START-HERE.md']) {
    it(`${file}: the set phrases pass; a company name or a credit stops`, () => {
      const ok = run(repo({ [file]: phrases }));
      expect(ok.out).toContain('Ready to publish');
      for (const line of credits) {
        const r = run(repo({ [file]: phrases + line + '\n' }));
        expect(r.out, line).toMatch(new RegExp(`STOP: ${file.replace('.', '\\.')} line 6 `));
        expect(r.code).toBe(1);
      }
    });
  }
  it('the phrase list holds exact tracked paths that still name the app, none is also allowed any sentence, and none names the company', () => {
    expect(PHRASE_FILES.length).toBe(12);
    const tracked = new Set(spawnSync('git', ['ls-files'], { cwd: path.resolve(__dirname, '..'), encoding: 'utf8' }).stdout.split('\n'));
    for (const f of PHRASE_FILES) {
      expect(tracked.has(f), `${f} is tracked`).toBe(true);
      expect(ALLOWED, f).not.toContain(f);
      const text = fs.readFileSync(path.resolve(__dirname, '..', f), 'utf8');
      expect(text, f).toMatch(new RegExp(C, 'i'));
      expect(text, f).not.toMatch(new RegExp(A, 'i'));
    }
  });
});

// Patent wording (2026-11-27): the documents may carry "Patent pending", but the check stops publishing while the private list does
// not record the filing receipt, and with no private list at all. With the receipt recorded, the same wording passes.
describe('publish-check: patent wording waits for the filing receipt', () => {
  const doc = { 'README.md': '# x\n\n<!-- {{PATENT_STATUS}} --><p class="patent-status" align="center"><em>Patent pending</em></p><!-- {{/PATENT_STATUS}} -->\n' };
  it('"Patent pending" in a document with the receipt not recorded: stops and names the file', () => {
    for (const receipt of [null, 'no', 'pending']) {
      const r = run(repo(doc, { filing: { receipt } }));
      expect(r.out, String(receipt)).toContain('STOP: patent wording in README.md');
      expect(r.code).toBe(1);
    }
  });
  it('"Patent pending" with no private list: stops', () => {
    const r = run(repo(doc, { privateList: false }));
    expect(r.out).toContain('STOP: patent wording in README.md');
    expect(r.code).toBe(1);
  });
  it('(control) "Patent pending" with the receipt recorded: passes', () => {
    const r = run(repo(doc));
    expect(r.out).not.toContain('patent wording');
    expect(r.out).toContain('Ready to publish');
    expect(r.code).toBe(0);
  });
});

// A PDF is not text to grep: its words are read with pdftotext, and a PDF that cannot be checked stops the release.
describe('publish-check: patent wording in other words and in PDFs', () => {
  const pdf = (words: string) => {
    const stream = `BT /F1 12 Tf 20 100 Td (${words}) Tj ET`;
    // The NUL byte makes grep -I treat it as binary, as a real PDF is.
    return `%PDF-1.4\n%\u0000\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length ${stream.length}>>stream\n${stream}\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n`;
  };
  const noReceipt = { filing: { receipt: null } };
  it('"patent applied for" and "pat. pending" stop too', () => {
    for (const words of ['Patent applied for', 'Pat. pending']) {
      const r = run(repo({ 'README.md': `${words}\n` }, noReceipt));
      expect(r.out, words).toContain('STOP: patent wording in README.md');
    }
  });
  it.skipIf(spawnSync('sh', ['-c', 'command -v pdftotext']).status !== 0)('a launch PDF that says it stops; with the receipt it passes', () => {
    const files = { 'docs/launch/Made-Up.pdf': pdf('Patent pending') };
    const r = run(repo(files, noReceipt));
    expect(r.out).toContain('STOP: patent wording in docs/launch/Made-Up.pdf');
    expect(r.code).toBe(1);
    expect(run(repo(files)).out).toContain('Ready to publish');
  });
  it.skipIf(fs.existsSync('/usr/bin/pdftotext') || fs.existsSync('/bin/pdftotext'))('pdftotext missing, a launch PDF present and no receipt: stops', () => {
    const r = repo({ 'docs/launch/Made-Up.pdf': pdf('Nothing of note') }, noReceipt);
    const p = spawnSync('/bin/sh', ['scripts/publish-check.sh'], { cwd: r.root, env: { ...process.env, PATH: '/usr/bin:/bin', SHRUGBIT_PUBLISH_PRIVATE: r.priv }, encoding: 'utf8' });
    expect(p.stdout).toContain('pdftotext is missing, so docs/launch/Made-Up.pdf could not be checked');
    expect(p.status).toBe(1);
  });
});

// Shapes the check let through (audit of 2026-11-28, item C-1). Every value is made up, and is put together from pieces at run time
// so that this file does not hold it.
describe('publish-check: shapes it used to let through (2026-11-28)', () => {
  const NUL = '\u0000';
  const HOME = '/Users' + '/madeupperson/Documents';
  const BODY = 'Ab3d'.repeat(10);
  const forms: Array<[string, string]> = [
    ['sk-proj-', 's' + 'k-proj-' + BODY],
    ['xoxb-', 'xo' + 'xb-' + '123456789012-123456789012-' + BODY.slice(0, 24)],
    ['sk_live_', 's' + 'k_live_' + BODY],
    ['AIza', 'AI' + 'za' + BODY.slice(0, 35)],
  ];
  const stops = (r: ReturnType<typeof repo>, re: RegExp) => { const p = run(r); expect(p.out).toMatch(re); expect(p.code).toBe(1); };

  it('a symbolic link to a path outside stops it, even when it leads nowhere', () => {
    const r = repo();
    fs.symlinkSync(HOME + '/nothing-here', path.join(r.root, 'docs-link'));
    commit(r.root, {}, 'link');
    stops(r, /STOP: a symbolic link would be published: docs-link/);
  });
  it('a symbolic link to a file inside the repository stops it too', () => {
    const r = repo();
    fs.symlinkSync('README.md', path.join(r.root, 'also-readme'));
    commit(r.root, {}, 'link');
    stops(r, /STOP: a symbolic link would be published: also-readme/);
  });
  it('a home path in a file that holds a NUL byte stops it', () => {
    stops(repo({ 'src/blob.ts': `a${NUL}b\n${HOME}\n` }), /STOP: personal detail or local path in src\/blob\.ts/);
    stops(repo({ 'tests/blob.test.ts': `a${NUL}b\n${HOME}\n` }), /STOP: personal detail or local path in tests\/blob\.test\.ts/);
  });
  it('a word from the private list in a file that holds a NUL byte stops it', () => {
    stops(repo({ 'src/blob.ts': `a${NUL}b Quillfeather\n` }), /STOP: personal detail or local path in src\/blob\.ts/);
  });
  it('a key in a file that holds a NUL byte stops it: an outside form and the program\'s own', () => {
    for (const key of ['gh' + 'p_' + BODY, 'sb' + 'o_' + BODY]) stops(repo({ 'src/blob.ts': `a${NUL}b ${key}\n` }), /STOP: what looks like a real token or key in src\/blob\.ts/);
  });
  it('patent wording, a quote and a credit line in a file that holds a NUL byte stop it', () => {
    stops(repo({ 'src/blob.ts': `${NUL}\nCo-author` + 'ed-by: someone\n' }), /STOP: src\/blob\.ts line \d+ credits/);
    stops(repo({ 'src/blob.ts': `${NUL}\nthe maintainer ` + 'asked for this\n' }), /STOP: a quote of the owner or maintainer in src\/blob\.ts/);
    stops(repo({ 'docs/blob.md': `${NUL}\nPatent ` + 'pending\n' }, { filing: { receipt: null } }), /STOP: patent wording in docs\/blob\.md/);
  });
  it.each(forms)('a key of the form %s in a plain file stops it', (_name, key) => {
    stops(repo({ 'src/k.ts': `export const k = '${key}';\n` }), /STOP: what looks like a real token or key in src\/k\.ts/);
  });
  it('(control) a short word that only begins like those forms does not', () => {
    const r = run(repo({ 'src/k.ts': "export const a = 'task-project'; const b = 'risk_live_view'; const c = 'sk-proj-';\n" }));
    expect(r.out).toContain('Ready to publish');
  });
  it('a made-up home folder in tests/ does not hide a real one written straight after it', () => {
    for (const made of ['sam', 'dana', 'x']) {
      stops(repo({ 'tests/paths.test.ts': `const a = '/Users/${made}` + '/Users' + "/madeupperson/y';\n" }), /STOP: personal detail or local path in tests\/paths\.test\.ts/);
    }
  });
});

// Compressed files and PDFs are read, not skipped (audit of 2026-11-28, item C-1, remaining shapes). Values are made up and put together
// at run time so that this file does not hold them.
describe('publish-check: compressed files and PDFs (2026-11-28)', () => {
  const HOME = '/Users' + '/madeupperson/Documents';
  const KEY = 'gh' + 'p_' + 'Ab3d'.repeat(10);
  const withBinary = (name: string, data: Buffer) => {
    const r = repo();
    fs.mkdirSync(path.dirname(path.join(r.root, name)), { recursive: true });
    fs.writeFileSync(path.join(r.root, name), data);
    git(r.root, 'add', '-A'); git(r.root, 'commit', '-q', '-m', 'binary');
    return r;
  };
  it('(control) a compressed fixture with harmless text passes', () => {
    expect(run(withBinary('tests/fixtures/ok.json.gz', gzipSync('{"a":"nothing personal"}'))).out).toContain('Ready to publish');
  });
  it('a home path inside a compressed file stops it', () => {
    const p = run(withBinary('tests/fixtures/p.json.gz', gzipSync(`{"p":"${HOME}"}`)));
    expect(p.out).toMatch(/STOP: personal detail, local path or key inside tests\/fixtures\/p\.json\.gz/); expect(p.code).toBe(1);
  });
  it('a key inside a compressed file stops it', () => {
    const p = run(withBinary('tests/fixtures/k.json.gz', gzipSync(`{"k":"${KEY}"}`)));
    expect(p.out).toMatch(/STOP: personal detail, local path or key inside tests\/fixtures\/k\.json\.gz/); expect(p.code).toBe(1);
  });
  it('a compressed file that cannot be opened stops it', () => {
    const p = run(withBinary('tests/fixtures/bad.json.gz', Buffer.from('not gzip at all')));
    expect(p.out).toMatch(/STOP: tests\/fixtures\/bad\.json\.gz could not be opened/); expect(p.code).toBe(1);
  });
  /** A one-page PDF that pdftotext can read, holding `text` (hand-written: the objects, no cross-reference table, which pdftotext rebuilds). */
  const pdf = (text: string) => {
    const stream = `BT /F1 12 Tf 50 700 Td (${text}) Tj ET`;
    return Buffer.from(['%PDF-1.4', '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj', '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj',
      '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj',
      `4 0 obj<</Length ${stream.length}>>stream`, stream, 'endstream endobj', '5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj', 'trailer<</Root 1 0 R>>', '%%EOF'].join('\n'));
  };
  it('(control) a readable PDF with harmless words passes', () => {
    expect(run(withBinary('docs/ok.pdf', pdf('Nothing personal in here'))).out).toContain('Ready to publish');
  });
  it('a key planted in a PDF stops it', () => {
    const p = run(withBinary('docs/k.pdf', pdf(`token ${KEY}`)));
    expect(p.out).toMatch(/STOP: personal detail, local path or key inside docs\/k\.pdf/); expect(p.code).toBe(1);
  });
  it('a home path planted in a PDF stops it', () => {
    const p = run(withBinary('docs/h.pdf', pdf(`see ${HOME}`)));
    expect(p.out).toMatch(/STOP: personal detail, local path or key inside docs\/h\.pdf/); expect(p.code).toBe(1);
  });
  it('a PDF that cannot be read stops it', () => {
    const p = run(withBinary('docs/x.pdf', Buffer.from('not a pdf')));
    expect(p.out).toMatch(/STOP: docs\/x\.pdf could not be read/); expect(p.code).toBe(1);
  });
});

// A set phrase taken out of a line must not leave a credit behind (audit of 2026-11-28, item C-1, the wrapped sentence). Built from pieces.
describe('publish-check: a credit sentence around an exempt phrase (2026-11-28)', () => {
  const PHRASE = 'C' + 'laude Code takes one command';
  it('(control) the exempt phrase alone, in a file that may hold it, passes', () => {
    expect(run(repo({ 'CHANGELOG.md': `# Changes\n\n- ${PHRASE}, and it is on the first page.\n` })).out).toContain('Ready to publish');
  });
  it.each([
    [`- ${PHRASE}, and it wrote and tested every line of this release.\n`],
    [`- ${PHRASE}; they built all of it.\n`],
    [`- ${PHRASE}. It drafted the tests.\n`],
  ])('a credit left behind when the phrase is removed stops it: %s', line => {
    const p = run(repo({ 'CHANGELOG.md': `# Changes\n\n${line}` }));
    expect(p.out).toMatch(/STOP: CHANGELOG\.md line 3 /); expect(p.code).toBe(1);
  });
});
