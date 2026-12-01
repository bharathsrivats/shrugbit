// The Mac app's signing pipeline (2026-10-27): scripts/build-mac-app.sh and scripts/mac-release-check.sh.
//  1. The release check on real signatures made here (macOS only, ad hoc, nothing sent anywhere): an ad hoc build fails the
//     Developer ID, timestamp, ticket and Gatekeeper lines and passes the rest; a build without the hardened runtime, with
//     the debugging entitlement, changed after signing, or with an unsigned program inside fails the matching line.
//  2. The parts that need Apple (a Developer ID certificate, the notary service), with stand-in tools that print what
//     Apple's tools print: a notarized Developer ID app passes every line; a certificate that only copies the name fails.
//  3. The build itself with stand-in tools: ad hoc builds get the hardened runtime and no timestamp request; a release asks
//     for timestamps, notarizes the app and the disk image, staples both and checks both; a status other than "Accepted",
//     an unreadable one, or no certificate stops it; a node_modules that is a link is copied as a folder and the folder it
//     points to is never pruned.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.join(__dirname, '..');
const CHECK = path.join(ROOT, 'scripts', 'mac-release-check.sh');
const dirs: string[] = [];
const tmp = (p: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const run = (cmd: string, args: string[], env: NodeJS.ProcessEnv = process.env, cwd = ROOT) => {
  const r = spawnSync(cmd, args, { cwd, env, encoding: 'utf8', timeout: 120_000 });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};
const line = (out: string, words: string) => out.split('\n').find(l => l.includes(words)) ?? `(no line with "${words}")`;

describe.skipIf(process.platform !== 'darwin')('the release check on real signatures (ad hoc, made here)', () => {
  const bundle = (opts: { runtime?: boolean; entitlements?: string; unsignedInside?: boolean } = {}) => {
    const d = tmp('shrugbit-mac-check-');
    const app = path.join(d, 'Tiny.app');
    fs.mkdirSync(path.join(app, 'Contents/MacOS'), { recursive: true });
    fs.mkdirSync(path.join(app, 'Contents/Resources'), { recursive: true });
    fs.copyFileSync('/usr/bin/true', path.join(app, 'Contents/MacOS/Tiny'));
    fs.writeFileSync(path.join(app, 'Contents/Info.plist'), '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>CFBundleExecutable</key><string>Tiny</string><key>CFBundleIdentifier</key><string>test.shrugbit.tiny</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>\n');
    if (opts.unsignedInside) {
      const helper = path.join(app, 'Contents/Resources/helper');
      fs.copyFileSync('/usr/bin/true', helper);
      execFileSync('codesign', ['--remove-signature', helper]);
    }
    const args = ['--force', '--timestamp=none', '--sign', '-'];
    if (opts.runtime !== false) args.push('--options', 'runtime');
    if (opts.entitlements) { const e = path.join(d, 'e.plist'); fs.writeFileSync(e, opts.entitlements); args.push('--entitlements', e); }
    execFileSync('codesign', [...args, app], { stdio: 'ignore' });
    return app;
  };

  it('an ad hoc build: signature, inside, hardened runtime and debugging lines pass; Developer ID, timestamp, ticket and Gatekeeper fail', () => {
    const r = run('sh', [CHECK, bundle()]);
    expect(r.code).toBe(1);
    expect(line(r.out, "signature is intact")).toMatch(/^PASS/);
    expect(line(r.out, 'Every program and library inside is signed')).toMatch(/^PASS .*\(1 of 1\)/);
    expect(line(r.out, 'hardened runtime')).toMatch(/^PASS/);
    expect(line(r.out, 'debugger')).toMatch(/^PASS/);
    expect(line(r.out, 'Developer ID Application')).toMatch(/^FAIL .*signed ad hoc/);
    expect(line(r.out, 'The app carries a secure timestamp')).toMatch(/^FAIL .*ad hoc signatures have none/);
    expect(line(r.out, 'notarization ticket')).toMatch(/^FAIL .*there is none/);
    expect(line(r.out, 'Gatekeeper')).toMatch(/^FAIL .*rejected/);
    expect(r.out).toMatch(/4 of 9 passed/);
  });
  it('without the hardened runtime, that line fails', () => {
    expect(line(run('sh', [CHECK, bundle({ runtime: false })]).out, 'hardened runtime')).toMatch(/^FAIL .*off for Contents\/MacOS\/Tiny/);
  });
  it('with the debugging entitlement Apple refuses, that line fails', () => {
    const ent = '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>com.apple.security.get-task-allow</key><true/></dict></plist>\n';
    expect(line(run('sh', [CHECK, bundle({ entitlements: ent })]).out, 'debugger')).toMatch(/^FAIL .*get-task-allow is set on Contents\/MacOS\/Tiny/);
  });
  it('a file added after signing breaks the signature line', () => {
    const app = bundle();
    fs.writeFileSync(path.join(app, 'Contents/Resources/added-later.txt'), 'x');
    expect(line(run('sh', [CHECK, app]).out, 'signature is intact')).toMatch(/^FAIL/);
  });
  it('an unsigned program inside fails the inside line, though the app signature seals it', () => {
    const r = run('sh', [CHECK, bundle({ unsignedInside: true })]);
    expect(line(r.out, "signature is intact")).toMatch(/^PASS/);
    expect(line(r.out, 'Every program and library inside is signed')).toMatch(/^FAIL .*Contents\/Resources\/helper/);
  });
  it('a path that does not exist, or is neither an app nor a disk image, is never a pass', () => {
    expect(run('sh', [CHECK, path.join(os.tmpdir(), 'no-such.app')]).code).toBe(1);
    expect(run('sh', [CHECK, CHECK]).code).toBe(2);
  });
});

// ---- Stand-ins for Apple's tools and the build's other tools ----------------------------------------------------------

/** One dispatcher, linked under each tool's name; every call is logged as name|folder|arguments. */
const STUB = `#!/bin/sh
name="$(basename "$0")"
printf '%s|%s|%s\\n' "$name" "$PWD" "$*" >> "$STUB_LOG"
last() { for a in "$@"; do L="$a"; done; printf '%s' "$L"; }
case "$name" in
  file)
    if [ "$1" = "-b" ]; then p="$2"; pre=""; else p="$1"; pre="$1: "; fi
    case "$p" in
      *.node) echo "\${pre}Mach-O 64-bit bundle arm64" ;;
      */MacOS/*|*/Resources/node|*fake-node) echo "\${pre}Mach-O 64-bit executable arm64" ;;
      *) echo "\${pre}ASCII text" ;;
    esac ;;
  codesign)
    case " $* " in
      *" -dvv "*)
        p="$(last "$@")"
        if [ "\${STUB_SIGNER:-devid}" = adhoc ]; then printf 'Executable=%s\\nCodeDirectory v=20500 size=1 flags=0x10002(adhoc,runtime) hashes=1+1\\nSignature=adhoc\\nTeamIdentifier=not set\\n' "$p" >&2
        else printf 'Executable=%s\\nCodeDirectory v=20500 size=1 flags=0x10000(runtime) hashes=1+1 location=embedded\\nAuthority=Developer ID Application: Example Person (ABCDE12345)\\nAuthority=Developer ID Certification Authority\\nAuthority=Apple Root CA\\nTimestamp=27 Oct 2026 at 10:00:00\\nTeamIdentifier=ABCDE12345\\n' "$p" >&2; fi ;;
      *" --entitlements - "*) printf '<plist version="1.0"><dict><key>com.apple.security.cs.allow-jit</key><true/></dict></plist>\\n' ;;
      *" -R="*) [ -n "\${STUB_IMPOSTOR:-}" ] && { echo "test-requirement: code failed to satisfy specified code requirement(s)" >&2; exit 3; } ;;
    esac
    exit 0 ;;
  xcrun)
    case "$1 $2" in
      "notarytool submit")
        case "\${STUB_NOTARY:-accepted}" in
          accepted) echo '{"id":"0f1e2d3c-aaaa-bbbb-cccc-123456789abc","status":"Accepted","message":"Processing complete"}' ;;
          invalid) echo '{"id":"0f1e2d3c-aaaa-bbbb-cccc-123456789abc","status":"Invalid","message":"Processing complete"}' ;;
          garbage) echo 'Conducting pre-submission checks and initiating connection to the Apple notary service...' ;;
        esac ;;
      "notarytool log") echo '{"issues":[{"message":"The binary is not signed with a valid Developer ID certificate."}]}' ;;
      "stapler staple") echo "The staple and validate action worked!" ;;
      "stapler validate")
        if [ -n "\${STUB_NO_TICKET:-}" ]; then echo "$(basename "$3") does not have a ticket stapled to it."; exit 65; fi
        echo "The validate action worked!" ;;
    esac ;;
  spctl) echo "$(last "$@"): accepted" >&2; echo "source=Notarized Developer ID" >&2 ;;
  security)
    i=0; while [ "$i" -lt "\${STUB_IDENTITIES:-1}" ]; do i=$((i + 1)); echo "  $i) 0123456789ABCDEF0123456789ABCDEF0123456$i \\"Developer ID Application: Example Person $i (ABCDE1234$i)\\""; done
    echo "     $i valid identities found" ;;
  hdiutil)
    case "$1" in
      create) src=""; prev=""; for a in "$@"; do [ "$prev" = "-srcfolder" ] && src="$a"; prev="$a"; done; rm -rf "$STUB_DIR/dmg"; cp -R "$src" "$STUB_DIR/dmg"; : > "$(last "$@")" ;;
      attach) mp=""; prev=""; for a in "$@"; do [ "$prev" = "-mountpoint" ] && mp="$a"; prev="$a"; done; mkdir -p "$mp"; cp -R "$STUB_DIR/dmg/." "$mp/" ;;
      detach) rm -rf "$(last "$@")" ;;
    esac ;;
  ditto) : > "$(last "$@")" ;;
  swiftc) out=""; prev=""; for a in "$@"; do [ "$prev" = "-o" ] && out="$a"; prev="$a"; done; printf 'menu-bar program' > "$out" ;;
  swift) mkdir -p "$(last "$@")" ;;
  iconutil) : > "$(last "$@")" ;;
  npm)
    case "$1" in
      run) mkdir -p dist; echo 'console.log(require("../package.json").version)' > dist/index.js ;;
      prune) rm -rf node_modules/dev-tool ;;
      sbom) cat "$STUB_DIR/npm-sbom.json" ;;
    esac ;;
esac
exit 0
`;

/** A tiny Shrugbit-shaped project with the two scripts under test, a node_modules that is a link, and the stand-in tools. */
function project() {
  const d = tmp('shrugbit-mac-build-');
  const root = path.join(d, 'repo');
  const bin = path.join(d, 'bin');
  for (const p of ['scripts', 'mac', 'bin']) fs.mkdirSync(path.join(p === 'bin' ? d : root, p), { recursive: true });
  for (const s of ['build-mac-app.sh', 'mac-release-check.sh', 'sbom.mjs']) fs.copyFileSync(path.join(ROOT, 'scripts', s), path.join(root, 'scripts', s));
  fs.writeFileSync(path.join(root, 'mac', 'ShrugbitApp.swift'), '// stand-in');
  fs.writeFileSync(path.join(root, 'mac', 'shrugbit-touchid.swift'), '// stand-in');
  fs.writeFileSync(path.join(root, 'mac', 'make-icon.swift'), '// stand-in');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'shrugbit', version: '9.9.9', license: 'AGPL-3.0-only', dependencies: { 'tiny-dep': '1.0.0', 'better-sqlite3': '1.0.0' }, devDependencies: { 'dev-tool': '1.0.0' } }));
  fs.writeFileSync(path.join(root, 'package-lock.json'), JSON.stringify({ name: 'shrugbit', version: '9.9.9', lockfileVersion: 3, packages: {
    '': { name: 'shrugbit', version: '9.9.9', dependencies: { 'tiny-dep': '1.0.0', 'better-sqlite3': '1.0.0' }, devDependencies: { 'dev-tool': '1.0.0' } },
    'node_modules/tiny-dep': { version: '1.0.0', license: 'MIT' },
    'node_modules/better-sqlite3': { version: '1.0.0', license: 'MIT' },
    'node_modules/dev-tool': { version: '1.0.0', license: 'MIT', dev: true },
  } }));
  // node_modules is a link, as in a git worktree that shares another checkout's packages.
  const shared = path.join(d, 'shared-node_modules');
  const put = (p: string, name: string, files: Record<string, string> = {}) => { fs.mkdirSync(path.join(shared, p), { recursive: true }); fs.writeFileSync(path.join(shared, p, 'package.json'), JSON.stringify({ name, version: '1.0.0', main: 'index.js' })); for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(shared, p, f)), { recursive: true }); fs.writeFileSync(path.join(shared, p, f), t); } };
  put('tiny-dep', 'tiny-dep');
  put('dev-tool', 'dev-tool');
  put('better-sqlite3', 'better-sqlite3', { 'index.js': 'module.exports = class { prepare() { return { get: () => ({ v: "stand-in", x: 42 }) }; } };', 'build/Release/better_sqlite3.node': 'stand-in module' });
  fs.symlinkSync(shared, path.join(root, 'node_modules'));
  fs.writeFileSync(path.join(d, 'npm-sbom.json'), JSON.stringify({ bomFormat: 'CycloneDX', specVersion: '1.5', metadata: { component: { 'bom-ref': 'shrugbit@9.9.9', name: 'repo', version: '9.9.9', licenses: [{ license: { id: 'AGPL-3.0-only' } }] } }, components: [
    { 'bom-ref': 'tiny-dep@1.0.0', type: 'library', name: 'tiny-dep', version: '1.0.0', licenses: [{ license: { id: 'MIT' } }] },
    { 'bom-ref': 'better-sqlite3@1.0.0', type: 'library', name: 'better-sqlite3', version: '1.0.0', licenses: [{ license: { id: 'MIT' } }] },
  ], dependencies: [] }));
  fs.writeFileSync(path.join(bin, 'stub'), STUB, { mode: 0o755 });
  for (const t of ['file', 'codesign', 'xcrun', 'spctl', 'security', 'hdiutil', 'ditto', 'swiftc', 'swift', 'iconutil', 'npm']) fs.symlinkSync(path.join(bin, 'stub'), path.join(bin, t));
  // The app's Node: a stand-in that runs this Node, so the build's own check (SQLite, compiled code) really runs.
  const fakeNode = path.join(d, 'fake-node');
  fs.writeFileSync(fakeNode, `#!/bin/sh\nexec "${process.execPath}" "$@"\n`, { mode: 0o755 });
  // The build checks Node and the SQLite module against the checksum tables: the scratch project records its own stand-ins.
  const shaOf = (f: string) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  fs.mkdirSync(path.join(root, 'packaging'), { recursive: true });
  fs.writeFileSync(path.join(root, 'packaging', 'node-sha256.txt'), ['arm64', 'x86_64'].map(a => `1.0.0 ${a} ${shaOf(fakeNode)}`).join('\n') + '\n');
  fs.writeFileSync(path.join(root, 'packaging', 'native-sha256.txt'), `1.0.0 ${process.platform} ${process.arch} ${process.versions.modules} ${shaOf(path.join(shared, 'better-sqlite3/build/Release/better_sqlite3.node'))}\n`);
  const log = path.join(d, 'calls.log');
  const env = (extra: Record<string, string> = {}): NodeJS.ProcessEnv => ({ PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`, HOME: d, TMPDIR: d, STUB_LOG: log, STUB_DIR: d, SHRUGBIT_NODE: fakeNode, ...extra });
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map(l => { const [name, cwd, args] = l.split('|'); return { name, cwd, args }; }) : []);
  const build = (args: string[], extra: Record<string, string> = {}) => { if (fs.existsSync(log)) fs.rmSync(log); return run('sh', [path.join(root, 'scripts', 'build-mac-app.sh'), ...args], env(extra), root); };
  return { root, shared, env, calls, build, app: path.join(root, 'build/mac/Shrugbit.app'), out: path.join(root, 'build/mac') };
}

describe('the release check, with stand-ins for what needs Apple', () => {
  let p: ReturnType<typeof project>;
  let app = '';
  beforeAll(() => {
    p = project();
    app = path.join(p.root, 'Some.app');
    for (const f of ['Contents/MacOS/Shrugbit', 'Contents/Resources/node', 'Contents/Resources/app/node_modules/x/build/Release/x.node']) { fs.mkdirSync(path.dirname(path.join(app, f)), { recursive: true }); fs.writeFileSync(path.join(app, f), 'x'); }
  });
  it('a notarized Developer ID app passes every line', () => {
    const r = run('sh', [CHECK, app], p.env());
    expect(r.out).toMatch(/9 of 9 passed/);
    expect(r.code).toBe(0);
    expect(line(r.out, 'Developer ID Application')).toMatch(/^PASS .*Example Person \(ABCDE12345\)/);
    expect(line(r.out, 'Every program and library inside carries a secure timestamp')).toMatch(/^PASS .*\(3 of 3\)/);
    expect(line(r.out, 'Gatekeeper')).toMatch(/^PASS .*Notarized Developer ID/);
  });
  it('a certificate that only copies the name (not issued by Apple) fails the Developer ID line', () => {
    const r = run('sh', [CHECK, app], p.env({ STUB_IMPOSTOR: '1' }));
    expect(r.code).toBe(1);
    expect(line(r.out, 'Developer ID Application')).toMatch(/^FAIL .*which is not one/);
  });
  it('no stapled ticket fails that line, and the whole check', () => {
    const r = run('sh', [CHECK, app], p.env({ STUB_NO_TICKET: '1' }));
    expect(r.code).toBe(1);
    expect(line(r.out, 'notarization ticket')).toMatch(/^FAIL .*there is none/);
  });
});

describe('the build, with stand-in tools', () => {
  const signCalls = (calls: ReturnType<ReturnType<typeof project>['calls']>) => calls.filter(c => c.name === 'codesign' && / --sign /.test(` ${c.args} `));

  it('ad hoc: hardened runtime everywhere, no timestamp request, Node gets allow-jit and library validation off, nothing from Apple', () => {
    const p = project();
    const r = p.build([]);
    expect(r.code, r.out).toBe(0);
    const sign = signCalls(p.calls());
    expect(sign.length).toBe(4); // the SQLite module, the Touch ID helper, Node, the app
    for (const c of sign) { expect(c.args).toContain('--options runtime'); expect(c.args).toContain('--timestamp=none'); expect(c.args).toContain('--sign -'); }
    expect(sign.filter(c => c.args.includes('--entitlements')).map(c => c.args)).toEqual([expect.stringMatching(/Resources\/node$/)]);
    const ent = fs.readFileSync(path.join(p.out, 'node.entitlements.plist'), 'utf8');
    expect(ent).toContain('com.apple.security.cs.allow-jit');
    expect(ent).toContain('com.apple.security.cs.disable-library-validation');
    expect(ent).not.toContain('allow-unsigned-executable-memory');
    expect(p.calls().some(c => c.name === 'xcrun' || c.name === 'security')).toBe(false);
    expect(r.out).toContain('Signed ad hoc');
    // The bill of materials is written, with the Node inside (2026-10-27: under /var, a link on macOS, it silently was not).
    const sbom = JSON.parse(fs.readFileSync(path.join(p.out, 'Shrugbit.sbom.cdx.json'), 'utf8'));
    expect(sbom.components.map((c: { name: string }) => c.name).sort()).toEqual(['better-sqlite3', 'node', 'tiny-dep']);
    expect(r.out).toMatch(/SQLite stand-in, compiled JavaScript and WebAssembly: all run/);
  });
  it('a node_modules that is a link is copied as a folder, and the folder it points to is never pruned', () => {
    const p = project();
    expect(p.build([]).code).toBe(0);
    const nm = path.join(p.app, 'Contents/Resources/app/node_modules');
    expect(fs.lstatSync(nm).isSymbolicLink()).toBe(false);
    expect(fs.existsSync(path.join(nm, 'dev-tool'))).toBe(false);
    expect(fs.existsSync(path.join(nm, 'tiny-dep'))).toBe(true);
    expect(fs.existsSync(path.join(p.shared, 'dev-tool'))).toBe(true);
    const prune = p.calls().find(c => c.name === 'npm' && c.args.startsWith('prune'))!;
    expect(fs.realpathSync(prune.cwd)).toBe(fs.realpathSync(path.join(p.app, 'Contents/Resources/app')));
    expect(prune.args).toContain('--offline');
  });
  it('a release: Developer ID with timestamps, Node without the library exemption, app and disk image notarized, stapled and checked', () => {
    const p = project();
    const r = p.build(['--release']);
    expect(r.code, r.out).toBe(0);
    const sign = signCalls(p.calls());
    for (const c of sign) { expect(c.args).toMatch(/--timestamp( |$)/); expect(c.args).not.toContain('--timestamp=none'); expect(c.args).toContain('Developer ID Application: Example Person 1 (ABCDE12341)'); }
    const ent = fs.readFileSync(path.join(p.out, 'node.entitlements.plist'), 'utf8');
    expect(ent).toContain('allow-jit');
    expect(ent).not.toContain('disable-library-validation');
    const x = p.calls().filter(c => c.name === 'xcrun').map(c => c.args);
    expect(x.filter(a => a.startsWith('notarytool submit'))).toEqual([expect.stringContaining('Shrugbit-for-notary.zip'), expect.stringContaining('Shrugbit.dmg')]);
    expect(x.filter(a => a.startsWith('stapler staple'))).toEqual([expect.stringMatching(/Shrugbit\.app$/), expect.stringMatching(/Shrugbit\.dmg$/)]);
    for (const a of x.filter(a => a.startsWith('notarytool submit'))) expect(a).toContain('--keychain-profile shrugbit');
    expect(r.out).toMatch(/9 of 9 passed/);
    expect(r.out).toMatch(/14 of 14 passed/);
    expect(r.out).toContain('Ready for other Macs');
    expect(fs.existsSync(path.join(p.out, 'Shrugbit.sbom.cdx.json')), r.out).toBe(true);
  });
  it('a release Apple did not accept stops before stapling, and shows Apple\'s log', () => {
    const p = project();
    const r = p.build(['--release'], { STUB_NOTARY: 'invalid' });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain('status: Invalid');
    expect(r.out).toContain('not signed with a valid Developer ID certificate');
    expect(p.calls().some(c => c.name === 'xcrun' && c.args.startsWith('stapler'))).toBe(false);
    expect(r.out).not.toContain('Ready for other Macs');
  });
  it('a notary answer with no readable status is not taken as accepted', () => {
    const p = project();
    const r = p.build(['--release'], { STUB_NOTARY: 'garbage' });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain('status: not readable');
    expect(r.out).not.toContain('Ready for other Macs');
  });
  it('a release with no Developer ID certificate, or with two, stops before building anything', () => {
    for (const n of ['0', '2']) {
      const p = project();
      const r = p.build(['--release'], { STUB_IDENTITIES: n });
      expect(r.code).toBe(1);
      expect(r.out).toContain(`found ${n}`);
      expect(p.calls().some(c => c.name === 'npm')).toBe(false);
    }
  });
  it('the older way to ask (SIGN_IDENTITY, NOTARY_PROFILE, --dmg) is a release; MAC_DISABLE_LIBRARY_VALIDATION=1 puts the exemption back', () => {
    const p = project();
    const r = p.build(['--dmg'], { SIGN_IDENTITY: 'Developer ID Application: Example Person (ABCDE12345)', NOTARY_PROFILE: 'mine', MAC_DISABLE_LIBRARY_VALIDATION: '1' });
    expect(r.code, r.out).toBe(0);
    expect(p.calls().filter(c => c.name === 'xcrun' && c.args.startsWith('notarytool submit')).every(c => c.args.includes('--keychain-profile mine'))).toBe(true);
    expect(fs.readFileSync(path.join(p.out, 'node.entitlements.plist'), 'utf8')).toContain('disable-library-validation');
    expect(p.calls().some(c => c.name === 'security')).toBe(false);
  });
  const refused: [string, (p: ReturnType<typeof project>) => void, string][] = [
    ['a swapped SQLite module', p => fs.writeFileSync(path.join(p.shared, 'better-sqlite3/build/Release/better_sqlite3.node'), 'another module'), 'is not the recorded one'],
    ['no SQLite module', p => fs.rmSync(path.join(p.shared, 'better-sqlite3/build/Release/better_sqlite3.node')), 'is not in node_modules'],
    ['no recorded line for the module', p => fs.writeFileSync(path.join(p.root, 'packaging/native-sha256.txt'), '# empty\n'), 'has no line'],
    ['a changed Node', p => fs.appendFileSync(path.join(p.root, '..', 'fake-node'), '# changed\n'), 'is not one pinned'],
    ['no Node table', p => fs.rmSync(path.join(p.root, 'packaging/node-sha256.txt')), 'is missing'],
  ];
  for (const [name, break_, words] of refused) {
    it(`${name}: the build stops before anything is signed and leaves no app`, () => {
      const p = project(); break_(p);
      const r = p.build([]);
      expect(r.code, r.out).not.toBe(0);
      expect(r.out).toContain(words);
      expect(signCalls(p.calls())).toEqual([]);
      expect(fs.existsSync(p.app)).toBe(false);
    });
  }
  it('a release signed with anything but a Developer ID Application certificate is refused', () => {
    const p = project();
    const r = p.build(['--release'], { SIGN_IDENTITY: 'Apple Development: Example Person (ABCDE12345)' });
    expect(r.code).toBe(1);
    expect(r.out).toContain('must be a "Developer ID Application: ..." certificate');
  });
});
