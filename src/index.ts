#!/usr/bin/env node
import './legacy-env.js'; // first: settings under an earlier product name are read before anything else runs
import { VERSION } from './version.js';
import fs from 'node:fs';
import path from 'node:path';
import { createGrant, loadGrants, revokeGrant, grantActive, stoppedHere, formatEnd } from './connect/grants.js';
import { appendAccess } from './connect/ledger.js';
import type { Preset } from './context/compose.js';
import { KINDS, type ContextKind, type Share } from './context/doc.js';
import { weakPassphrase } from './secure/passphrase.js';
import { canonicalArgs, describeFailure, parsePort, plainError, positionals, precheck, resumeLockedText, resumeOutcome, revokeOutcome, safeEcho } from './cli-args.js';
import { createWorkspace, findWorkspace, forgetWorkspace, listWorkspaces } from './workspaces.js';

// `caretaker suggest...` is the documented name of `helper...` (cli-args.ts canonicalArgs): rewritten once, before every check.
const args = canonicalArgs(process.argv.slice(2));
const command = args[0] ?? 'status';

function flag(name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function intFlag(name: string, fallback: number): number {
  const v = flag(name);
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isInteger(n)) throw new Error(`${name} must be a whole number`);
  return n;
}
/** Reads lines without showing them: from the keyboard (hidden), or from a pipe one line per question. */
function passphraseReader(): (prompt: string) => Promise<string> {
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    const queue: string[] = [];
    const waiting: Array<(s: string) => void> = [];
    let buf = '';
    let ended = false;
    let listening = false;
    const flush = () => { while (waiting.length && (queue.length || ended)) waiting.shift()!(queue.shift() ?? ''); };
    // Listen only once something is asked: listening at once kept a command that never asks (the passphrase in
    // SHRUGBIT_BACKUP_PASSPHRASE) from exiting while its input stayed open.
    const listen = () => {
      if (listening) return;
      listening = true;
      stdin.setEncoding('utf8');
      stdin.on('data', (c: string) => { buf += c; let i: number; while ((i = buf.indexOf('\n')) >= 0) { queue.push(buf.slice(0, i).replace(/\r$/, '')); buf = buf.slice(i + 1); } flush(); });
      stdin.on('end', () => { if (buf) queue.push(buf.replace(/\r$/, '')); ended = true; flush(); });
    };
    return prompt => { listen(); process.stdout.write(`${prompt}\n`); return new Promise(res => { waiting.push(res); flush(); }); };
  }
  return prompt => new Promise((resolve, reject) => {
    process.stdout.write(prompt);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let s = '';
    const done = (fn: () => void) => { stdin.setRawMode(false); stdin.pause(); stdin.off('data', onData); process.stdout.write('\n'); fn(); };
    const onData = (chunk: string) => {
      for (const c of chunk) {
        if (c === '\r' || c === '\n') return done(() => resolve(s));
        if (c === '\u0003') return done(() => reject(new Error('Cancelled. Nothing changed.')));
        if (c === '\u007f' || c === '\b') { s = s.slice(0, -1); continue; }
        s += c;
      }
    };
    stdin.on('data', onData);
  });
}

/** A file the person named must be a file: a folder or a missing path is said in a sentence, not as a system error. */
function requireFile(file: string, what: string): void {
  let st: fs.Stats;
  try { st = fs.statSync(file); } catch (e) { throw new Error(plainError(e, file) ?? `Cannot read ${file}.`); }
  if (!st.isFile()) throw new Error(`${file} is a folder, not ${what}. Give the path of the file itself.`);
}

/**
 * A backup file's bytes, for `backup verify` and `restore`. A file iCloud keeps in the cloud (a placeholder not on this computer yet)
 * fails to read with "resource deadlock avoided" (EDEADLK) or "try again" (EAGAIN); the person is told what it is and what to do
 * 
 */
function readBackupFile(file: string): Uint8Array {
  try { return new Uint8Array(fs.readFileSync(file)); } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code;
    if (code === 'EDEADLK' || code === 'EAGAIN') throw new Error(`${file} is in iCloud and not on this computer yet. Open it in Finder to download it, then try again.`);
    throw e;
  }
}

/** Opens a sealed backup (its bytes already read, its passphrase known) and restores it into a new folder; shared by `restore` and `backup-server restore`. */
async function restoreFlow(blob: Uint8Array, pass: string, to: string, encryptFlag: boolean, keychain: boolean, lines: (prompt: string) => Promise<string>): Promise<void> {
  const { restoreBackup, verifyBackup } = await import('./vault/backup.js');
  const { currentMode, reportLines } = await import('./vault/restore-strict.js');
  const { shrugbitHome } = await import('./home.js');
  const check = verifyBackup(blob, pass);
  // The vault in use on this computer: the restore keeps whatever is stricter there than in the backup (restore-strict.ts).
  const current = shrugbitHome();
  let currentChest = false;
  if (currentMode(current, to) === 'compared') {
    const { listChest } = await import('./chest/chest.js');
    try { currentChest = listChest(current).length > 0; } catch { currentChest = false; }
  }
  // A backup holding the Iron Chest is restored encrypted whatever its source was: the chest lives only in an encrypted vault.
  // So is one restored beside a current vault whose chest it must keep.
  const encrypt = encryptFlag || check.manifest.sourceEncrypted || check.counts['iron chest'] > 0 || currentChest;
  let vaultPass: string | undefined;
  if (encrypt && !keychain) {
    console.log('The restored vault will be encrypted under new keys. Choose its passphrase (12+ characters), or press Enter to use only the recovery key shown next.');
    vaultPass = (await lines('New vault passphrase: ')) || undefined;
    if (vaultPass) {
      if (vaultPass !== await lines('Same passphrase again: ')) throw new Error('The two passphrases differ. Nothing was restored.');
      const problem = weakPassphrase(vaultPass);
      if (problem) throw new Error(`${problem} Nothing was restored.`);
    }
  }
  const r = restoreBackup(blob, pass, to, { encrypt, passphrase: vaultPass, keychain, current });
  console.log(`Restored ${r.written} files into ${r.root} (${Object.entries(r.counts).filter(([k, n]) => n > 0 || k === 'notes').map(([k, n]) => `${n} ${k}`).join(', ')}).`);
  if (r.recoveryKey) { console.log('\nThe new vault\'s recovery key (shown once; write it down):'); console.log(`  ${r.recoveryKey}\n`); }
  if (!check.manifest.withConnections) console.log('App connections were not in the backup: connect each app again from the Share page.');
  else console.log('App connections were in the backup. Each comes back no looser than in the Shrugbit you use now (one you ended stays ended, one you paused or narrowed stays so), and paused when there is none to compare with. An old app token works again in this new copy only for a connection that comes back on: a paused one\'s token works again only after you resume it, and an ended one\'s never does. To end one, run "shrugbit grant revoke <id>" with SHRUGBIT_HOME set to this folder (list the ids with "shrugbit grant list"), or end it on the Share page.');
  if (r.strict.current === 'compared') console.log(`Compared with the Shrugbit you use now (${current}): whatever is stricter there is kept.`);
  else if (r.strict.current === 'none') console.log('No Shrugbit in use on this computer to compare with: the backup applies as it was, except that connections come back paused.');
  for (const line of reportLines(r.strict)) console.log(`  ${line}`);
  console.log(`Start it with: SHRUGBIT_HOME="${r.root}" shrugbit serve   (the search index is rebuilt on first use)`);
}

async function main() {
  // Help, unknown commands, bad ports and missing option values are answered here, before any command touches a vault or a port.
  const pre = precheck(args);
  if (pre.kind === 'print') { (pre.stream === 'out' ? console.log : console.error)(pre.text); process.exit(pre.code); }
  if (command === '--version' || command === 'version' || command === '-v') {
    const { createRequire } = await import('node:module');
    console.log(createRequire(import.meta.url)('../package.json').version);
    return;
  }
  switch (command) {
    case 'workspace': {
      const sub = args[1];
      if (sub === 'create') {
        const name = positionals(args).slice(1).join(' ');
        const w = createWorkspace(name, { color: flag('--color') });
        console.log(`Created workspace "${w.name}" in ${w.root}`);
        console.log(`Start it with: shrugbit serve --workspace "${w.name}"   (it opens at http://localhost:${w.port})`);
        console.log('Workspace names are stored in plain text on this computer, like folder names: use a neutral name if a client\'s name is confidential.');
      } else if (sub === 'forget') {
        const w = forgetWorkspace(args.slice(2).join(' '));
        console.log(`"${w.name}" is off the list. Its notes are still in ${w.root}; apps already connected to it keep reading them until you revoke each one. This list no longer opens it, so start that folder itself with SHRUGBIT_HOME="${w.root}" shrugbit serve (if your usual Shrugbit is running, stop it first or add another port), unlock it if it is encrypted, and revoke each app on its Share page. To delete the notes, move that folder to the Trash yourself.`);
      } else {
        for (const w of listWorkspaces()) console.log(`${w.default ? '*' : ' '} ${w.name.padEnd(24)} http://localhost:${w.port}   ${w.root}`);
        console.log('\nCommands: workspace list | workspace create <name> [--color #2563eb] | workspace forget <name> | serve --workspace <name>');
      }
      break;
    }

    case 'guard': {
      // Shrugbit Guard: put the gate in front of a tool server the AI app already uses (guard/guard.ts).
      // shrugbit guard --name Mail [--allow-media] -- <the server's command and arguments>
      // Positive Pay: approve a destination once, or see what was held (guard/destinations.ts).
      // One step: put Guard in front of every server in an AI app's settings (guard/wrap.ts). Preview unless --yes.
      if (args[1] === 'wrap' || args[1] === 'unwrap') {
        const { knownConfigs, planWrap, wrapConfig, unwrapConfig } = await import('./guard/wrap.js');
        const KNOWN_CONFIGS = knownConfigs();
        const app = flag('--app');
        const config = flag('--config') ?? (app ? KNOWN_CONFIGS[app] : undefined);
        if (!config) { console.error(`Usage: shrugbit guard ${args[1]} --app "${Object.keys(KNOWN_CONFIGS).join('" | "')}" (or --config <settings file>)${args[1] === 'wrap' ? ' [--yes]' : ''}`); process.exit(1); }
        try {
          if (args[1] === 'unwrap') { const r = unwrapConfig(config); console.log(`Put back ${r.servers.join(', ') || 'nothing'} (${r.restored === 'backup' ? 'the file exactly as it was' : 'each original entry; your other changes kept'}). Restart the app.`); if (r.leftBackup) console.log(`A copy of the settings from before is still at ${r.leftBackup}. It holds the app's other servers' secrets; delete it when you no longer need it.`); process.exit(0); }
          const plan = planWrap(config);
          console.log(`In ${config}:`);
          console.log(`  will guard: ${plan.wrap.join(', ') || 'nothing'}`);
          if (plan.already.length) console.log(`  already guarded: ${plan.already.join(', ')}`);
          if (plan.remote.length) console.log(`  reached over the network, cannot be guarded this way: ${plan.remote.join(', ')}`);
          if (plan.skipped.length) console.log(`  left as they are: ${plan.skipped.join(', ')}`);
          if (!args.includes('--yes')) { console.log('Nothing changed. Run again with --yes to do it (a backup is kept; "shrugbit guard unwrap" undoes it).'); process.exit(0); }
          const r = wrapConfig(config);
          console.log(r.wrap.length ? `Done. Backup: ${r.backup}. Restart the app.` : 'Nothing to guard.');
          process.exit(0);
        } catch (e) { console.error(describeFailure(e, config)); process.exit(1); }
      }
      if (args[1] === 'reset-guesses') {
        // Only the person's own command lets an app held for guessing short numbers continue (src/guard/guesses.ts).
        const { shrugbitHome } = await import('./home.js');
        const { guessingServers, commandReset } = await import('./guard/guesses.js');
        const name = flag('--name');
        if (!name) {
          const held = guessingServers(shrugbitHome());
          console.log(held.length ? held.map(g => `held for guessing: ${g.server} (since ${g.since})`).join('\n') : 'No app is held for guessing.');
          console.error('Usage: shrugbit guard reset-guesses --name <server name>');
          process.exit(name === undefined && held.length ? 1 : 0);
        }
        // Only with a person there (Touch ID, or a terminal and the name typed back); every try is written to the chained log.
        try {
          const ask = async (q: string) => {
            const { createInterface } = await import('node:readline/promises');
            const rl = createInterface({ input: process.stdin, output: process.stdout });
            try { return await rl.question(q); } finally { rl.close(); }
          };
          const r = await commandReset(shrugbitHome(), name, { tty: !!process.stdin.isTTY && !!process.stdout.isTTY, ask });
          (r.ok ? console.log : console.error)(r.message);
          process.exit(r.ok ? 0 : 1);
        } catch (e) { console.error((e as Error).message); process.exit(1); }
      }
      if (args[1] === 'allow' || args[1] === 'holds') {
        const { shrugbitHome } = await import('./home.js');
        const { approveDestination, holdLine, listHolds } = await import('./guard/destinations.js');
        if (args[1] === 'holds') {
          const holds = listHolds(shrugbitHome(), 20);
          if (!holds.length) console.log('Nothing has been held.');
          for (const h of holds) console.log(holdLine(h));
          process.exit(0);
        }
        const server = flag('--name');
        const value = args.slice(2).find(a => !a.startsWith('--') && a !== server);
        if (!server || !value) { console.error('Usage: shrugbit guard allow --name <server name> <email, phone or web address> [--domain]'); process.exit(1); }
        try { console.log(`Approved for ${server}: ${approveDestination(shrugbitHome(), server, value, { domain: args.includes('--domain') })}`); process.exit(0); }
        catch (e) { console.error((e as Error).message); process.exit(1); }
      }
      const dash = process.argv.indexOf('--');
      const cmd = dash >= 0 ? process.argv.slice(dash + 1) : [];
      if (!cmd.length) { console.error('Usage: shrugbit guard --name <a name you will recognise> [--allow-areas health,money,beliefs] [--allow-media] [--allow-secrets-out] [--max-answer-kb <16 to 2048, default 256>] [--no-ask] -- <the server\'s command> [arguments]'); process.exit(1); }
      const { runGuard } = await import('./guard/guard.js');
      const { shrugbitHome } = await import('./home.js');
      const before = process.argv.slice(0, dash);
      const { parseGuardArgs } = await import('./guard/guard-args.js');
      const g = parseGuardArgs(before);
      const name = g.name ? g.name : cmd[cmd.length - 1];
      const allowAreas = g.allowAreas;
      // A vault that does not open by itself (Touch ID, a passphrase): the checks run inside the Shrugbit the person opened, and the key stays there.
      const { vaultStatus } = await import('./secure/vault-fs.js');
      const vs = vaultStatus(shrugbitHome());
      const runner = vs.encrypted && !vs.unlocked ? (await import('./guard/via-vault.js')).runGuardViaVault : runGuard;
      const code = await runner({ root: shrugbitHome(), name, allowMedia: g.allowMedia, allowAreas, trustDestinations: g.trustDestinations, allowSecretsOut: g.allowSecretsOut, maxAnswerKb: g.maxAnswerKb, noAsk: g.noAsk, command: cmd[0], args: cmd.slice(1) });
      process.exit(code);
    }
    case 'open': {
      // Opens this Shrugbit in the browser with the browser's key (secure/local-key.ts). --print shows the link instead. The link is
      // made only for a Shrugbit shown to hold its port (secure/owner-call.ts); otherwise nothing is opened.
      const { shrugbitHome } = await import('./home.js');
      const { ownerLink } = await import('./secure/owner-call.js');
      const wsName = flag('--workspace');
      const w = wsName ? findWorkspace(wsName) : null;
      if (wsName && !w) { console.error(`No workspace called "${wsName}". Run: shrugbit workspace list`); process.exit(1); }
      // The port may come before or after --print (the menu-bar app puts it after).
      const portArg = args.slice(1).find(a => /^\d+$/.test(a));
      const named = w ? w.port : (portArg ? parseInt(portArg, 10) : null);
      const home = w ? w.root : shrugbitHome();
      const made = await ownerLink(home);
      const start = `Start it with "shrugbit serve"${w ? ` --workspace "${w.name}"` : ''}, then run "shrugbit open" again.`;
      if (!('url' in made)) {
        // Name the folder it looked in: the demo keeps its own (./.demo), and "has not started" read as wrong while it ran.
        console.error(made.why === 'never-started' ? `No Shrugbit has started with the vault in ${home}. Start it with "shrugbit serve", then run "shrugbit open" again. For the demo, run "shrugbit demo".`
          : made.why === 'not-running' ? `Shrugbit is not running for the vault in ${home}, so nothing was opened. ${start}`
          : made.why === 'other-computer' ? `This computer's name changed since Shrugbit started for the vault in ${home} (or the vault's run lock is another computer's), so nothing was opened. A running Shrugbit notes the new name within 20 seconds: wait and try again, or quit it. ${start}`
            : `What answers on port ${made.port} could not be confirmed to be the Shrugbit running the vault in ${home}, so your browser was not given its key and nothing was opened. Stop Shrugbit. ${start}`);
        process.exit(1);
      }
      const { url: link, port } = made;
      if (named !== null && named !== port) { console.error(`Shrugbit for the vault in ${home} is running on port ${port}, not ${named}, so nothing was opened. Run "shrugbit open ${port}".`); process.exit(1); }
      if (args.includes('--print')) { console.log(link); break; }
      const { spawn } = await import('node:child_process');
      const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
      spawn(opener, [link], { stdio: 'ignore', detached: true }).on('error', () => console.log(link)).unref();
      console.log(`Opened Shrugbit at http://localhost:${port} in your browser.`);
      break;
    }

    case 'serve': {
      const started = performance.now();
      // --workspace runs one workspace: its folder, its ports, its name on every page. One process, one workspace.
      const wsName = flag('--workspace');
      if (wsName) {
        const w = findWorkspace(wsName);
        if (!w) { console.error(`No workspace called "${wsName}". Run: shrugbit workspace list`); process.exit(1); }
        process.env.SHRUGBIT_HOME = w.root;
        if (!w.default) { process.env.SHRUGBIT_WORKSPACE_NAME = w.name; process.env.SHRUGBIT_WORKSPACE_COLOR = w.color; }
        if (!(args[1] && /^\d+$/.test(args[1]))) args.splice(1, 0, String(w.port));
      }
      const port = args[1] && /^\d+$/.test(args[1]) ? parseInt(args[1], 10) : 3456;
      const mcpPort = intFlag('--mcp-port', port + 1);
      if (args.includes('--with-shops')) {
        // The demo keeps its own workspace list next to its own data: playing with it never adds to the person's real list.
        const { shrugbitHome: home } = await import('./home.js');
        process.env.SHRUGBIT_WORKSPACES_FILE ??= `${home()}-workspaces.json`;
        process.env.SHRUGBIT_WORKSPACES_DIR ??= `${home()}-workspaces`;
      }
      let releaseLock: (() => void) | undefined;
      {
        // One server per vault: a second copy would keep its own keys, index and log tail and overwrite this one's files.
        const { acquireServeLock, AlreadyServing } = await import('./serve-lock.js');
        const { shrugbitHome: home } = await import('./home.js');
        // Another Shrugbit took this vault over: this one stops, because two writers would damage it.
        const lockLost = () => { console.error('Another Shrugbit has taken over this vault. This one is stopping, so that only one writes to it.'); process.kill(process.pid, 'SIGTERM'); };
        try { releaseLock = await acquireServeLock(home(), port, undefined, undefined, lockLost); } catch (e) {
          if (e instanceof AlreadyServing) { console.error(e.message); process.exit(1); }
          throw e;
        }
        // A vault in a folder a cloud service copies off this computer: said once, plainly (secure/synced.ts).
        const { syncedFolder, syncedWarning } = await import('./secure/synced.js');
        const synced = syncedFolder(home());
        if (synced) { const { vaultStatus } = await import('./secure/vault-fs.js'); const vs = vaultStatus(home()); console.error(`WARNING: ${syncedWarning(synced, vs.encrypted, vs.state)}`); }
      }
      // Loaded here, not at the top: `shrugbit guard` runs once per tool server each time an AI app starts, and loading the whole
      // app for it cost about half a second of every start.
      const { startServer } = await import('./server.js');
      const { startMcpHttp } = await import('./connect/mcp-http.js');
      // A port another program holds: Shrugbit used to print "Shrugbit running at..." and then quit
      // with "listen EADDRINUSE". Now both ports are tried first, and a busy one is named in plain words with what to do.
      // The same message covers the moment between this check and the real listen.
      const portBusy = (e: NodeJS.ErrnoException, n: number, what: string): never => {
        if (e?.code !== 'EADDRINUSE' && e?.code !== 'EACCES') throw e;
        console.error(e.code === 'EADDRINUSE'
          ? `Shrugbit could not start: port ${n} (${what}) is in use by another program. Close that program, or start Shrugbit on other ports: shrugbit serve <port> --mcp-port <port>.`
          : `Shrugbit could not start: this computer does not let Shrugbit use port ${n} (${what}). Start it on other ports: shrugbit serve <port> --mcp-port <port>.`);
        releaseLock?.();
        process.exit(1);
      };
      {
        const net = await import('node:net');
        const tryPort = (n: number) => new Promise<NodeJS.ErrnoException | null>(res => { const s = net.createServer(); s.once('error', e => res(e)); s.listen(n, '127.0.0.1', () => s.close(() => res(null))); });
        for (const [n, what] of [[port, 'for this page'], [mcpPort, 'for AI apps']] as const) { const e = await tryPort(n); if (e) portBusy(e, n, what); }
      }
      const ui = startServer(port, mcpPort);
      ui.once('error', e => portBusy(e as NodeJS.ErrnoException, port, 'for this page'));
      // A practice vault started by a person's Shrugbit stops when that Shrugbit stops.
      if (process.env.SHRUGBIT_PARENT_PID) { const { followParent } = await import('./practice.js'); followParent(); }
      // Remote mode (a cloud server behind an HTTPS proxy): apps sign in with OAuth at this address.
      const publicUrl = process.env.SHRUGBIT_PUBLIC_URL || undefined;
      const { server: mcp, port: p } = await startMcpHttp({ port: mcpPort, publicUrl, uiUrl: `http://127.0.0.1:${port}` }).catch(e => portBusy(e as NodeJS.ErrnoException, mcpPort, 'for AI apps'));
      // A stop signal answers the requests in progress first, then releases the vault (shutdown.ts).
      const { installShutdown } = await import('./shutdown.js');
      installShutdown([ui, mcp], { release: releaseLock });
      // Standby (src/standby/sync.ts): once the person turned it on, a fresh read-only copy goes to their own server every 15 minutes
      // and ended connections within 30 seconds, only while the vault is open here. Never on a hosted vault.
      if (!publicUrl) {
        try {
          const { shrugbitHome: home } = await import('./home.js');
          const { startStandbyHere } = await import('./standby/sync.js');
          const { homeWire } = await import('./standby/command.js');
          const { vaultStatus } = await import('./secure/vault-fs.js');
          // AUD21-18, AUD21-20: the tick is always started here, and every tick reads the settings afresh. It used to be
          // started only if standby was on when Shrugbit started (and that check threw on a locked vault), so standby turned on later,
          // or a pause, removal or panic made while locked, waited for a restart. A tick does nothing, and builds no connection, until
          // standby was set up, the vault is open, and standby is on or something is still to be told.
          startStandbyHere(home(), () => homeWire(home()), { isOpen: () => vaultStatus(home()).unlocked });
        } catch (e) { console.error(`Standby copies are not being sent: ${(e as Error).message}`); }
      }
      console.log(publicUrl
        ? `Shrugbit MCP endpoint at ${new URL(publicUrl).origin}/mcp (apps sign in with OAuth or a Share-tab token)`
        : `Shrugbit MCP endpoint at http://127.0.0.1:${p}/mcp (bearer token required, this machine only)`);
      if (args.includes('--with-shops')) {
        const { startShops } = await import('./demo/store.js');
        const { shrugbitHome } = await import('./home.js');
        // A shop sends the person back to this vault's own host, where the browser key is taken; plain localhost if it has none.
        const { ownHostAt } = await import('./secure/owner-call.js');
        const own = ownHostAt(shrugbitHome(), Number(port));
        startShops({ shrugbitUrl: own ? `http://${own}` : `http://localhost:${port}`, dir: `${shrugbitHome()}-shops`, boardUrl: 'http://127.0.0.1:3472' });
        console.log('Demo shops at http://127.0.0.1:3470 and http://127.0.0.1:3471 (they only ever receive proofs, and reward codes at checkout)');
        const { startBoard } = await import('./demand/board.js');
        const { board, ready } = startBoard({ port: 3472, dir: `${shrugbitHome()}-board`, simulatedBuyers: 40 });
        ready.catch(e => console.error(`Demo board could not add simulated demand: ${(e as Error).message}`));
        // Maple & Pine is both a demo shop and a seller on the board: its rewards are taken at the shop's checkout.
        board.ensureDemoOffers({ checkouts: { 'Maple & Pine': 'http://127.0.0.1:3470/checkout' } });
        console.log('Demo demand board at http://127.0.0.1:3472 (sellers see only anonymous, pooled demand)');
      }
      if (!ui.listening) await new Promise(res => ui.once('listening', res));
      // How long starting took, and nothing about the vault: this line can end up in a server's plain-text logs.
      console.error(`Shrugbit ready in ${Math.round(performance.now() - started)} ms (port ${port}).`);
      break;
    }

    case 'demo': {
      // One command and nothing to know: a vault of simulated things with the shops and the demand board it talks to, on ports the
      // program finds free by itself, and the browser opened on it. Everything lives in a fresh temporary folder, removed on stop.
      const { startWalkthrough } = await import('./demo/walkthrough.js');
      const w = await startWalkthrough();
      console.log(`The Shrugbit demo is running at ${w.openUrl}. Everything in it is simulated and stays on this computer. Press Control-C to stop it.`);
      if (!args.includes('--print')) {
        const { spawn } = await import('node:child_process');
        const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
        spawn(opener, [w.openUrl], { stdio: 'ignore', detached: true }).on('error', () => console.log(w.openUrl)).unref();
      }
      const stop = () => { void w.close().finally(() => process.exit(0)); };
      process.once('SIGINT', stop); process.once('SIGTERM', stop); process.once('SIGHUP', stop); // SIGHUP: the terminal window was closed
      break;
    }

    case 'demo-shops': {
      const { startShops } = await import('./demo/store.js');
      const { shrugbitHome } = await import('./home.js');
      startShops({ shrugbitUrl: process.env.SHRUGBIT_UI_URL ?? 'http://localhost:3456', dir: `${shrugbitHome()}-shops` });
      console.log('Demo shops at http://127.0.0.1:3470 and http://127.0.0.1:3471');
      break;
    }

    case 'mcp': {
      if (args.includes('--http')) {
        const host = flag('--host') ?? '127.0.0.1';
        if (host !== '127.0.0.1' && host !== 'localhost') {
          console.error('WARNING: listening beyond this machine. Put HTTPS in front (Caddy or a tunnel) before any AI app connects, and name its public host with --allow-host <name> (other Hosts are refused).');
        }
        const { startMcpHttp } = await import('./connect/mcp-http.js');
        // Behind Caddy or a tunnel the Host is the public name: the owner declares it (--allow-host a,b) or sets SHRUGBIT_PUBLIC_URL. Any
        // other Host is refused with 421.
        const pubHost = process.env.SHRUGBIT_PUBLIC_URL ? (() => { try { return new URL(process.env.SHRUGBIT_PUBLIC_URL!).host; } catch { return ''; } })() : '';
        const allowHosts = [...(flag('--allow-host') ?? '').split(','), pubHost].map(h => h.trim()).filter(Boolean);
        const { port } = await startMcpHttp({ port: intFlag('--port', 3457), host, allowHosts });
        console.error(`Shrugbit MCP over HTTP at http://${host}:${port}/mcp (bearer token required)`);
      } else {
        const { runMcpStdio } = await import('./connect/mcp-stdio.js');
        await runMcpStdio();
      }
      break;
    }

    case 'export': {
      const preset = (flag('--preset') ?? 'shareable') as Preset;
      if (!['device', 'shareable', 'public'].includes(preset)) throw new Error('--preset must be device, shareable or public');
      const { composeExport } = await import('./sentinel/policy.js');
      const { analyzeVault } = await import('./sentinel/analyze.js');
      const { guardEgress } = await import('./chest/chest.js');
      const { closedAreas } = await import('./context/closed.js');
      // The same closed areas every app is refused; a record that cannot be read closes them all.
      const { markdown, receipt } = composeExport(analyzeVault(), preset, { maxTokens: intFlag('--budget', 4000), audience: flag('--for') ?? 'this assistant', closed: closedAreas() });
      guardEgress(markdown, 'export');
      const out = flag('--out');
      // The file asked for is new or an ordinary file, in a folder that is there: never a link, which would put these
      // notes wherever it points.
      if (out) {
        let there: fs.Stats | null = null;
        try { there = fs.lstatSync(out); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
        if (there && !there.isFile()) throw new Error(`${out} is ${there.isSymbolicLink() ? 'a link' : there.isDirectory() ? 'a folder' : 'not an ordinary file'}, so the export was not put there. Give the path of a new file. Nothing was written.`);
        if (!there && !fs.existsSync(path.dirname(path.resolve(out)))) throw new Error(`There is no folder for ${out}. Make the folder first. Nothing was written.`);
      }
      // The record comes first: a record that cannot be written stops the export, so nothing leaves without one. The file
      // is written whole and replaces what was there, readable only by you.
      const entry = { grantId: null, vendor: out ? `file:${out}` : 'stdout', surface: 'export' as const, action: `export ${preset}` };
      appendAccess({ ...entry, ids: receipt.included.map(i => i.id), bytes: Buffer.byteLength(markdown), outcome: 'ok' });
      try {
        if (out) (await import('./secure/vault-fs.js')).writeFileAtomic(out, markdown);
        else process.stdout.write(markdown);
      } catch (e) {
        try { appendAccess({ ...entry, ids: [], bytes: 0, outcome: 'error', detail: 'the file was not written' }); } catch { /* the first record stands: it says more left, never less */ }
        throw e;
      }
      console.error(`preset ${preset}: ${receipt.included.length} items, about ${receipt.tokens} tokens; private excluded: ${receipt.excludedPrivate.length}; unreviewed excluded: ${receipt.excludedUnreviewed.length}; over budget: ${receipt.overBudget.length}; sha256 ${receipt.sha256.slice(0, 16)}`);
      break;
    }

    case 'connect': {
      // shrugbit connect <app> [--undo]: a connection for the app, Shrugbit's entry in its settings, Guard in front of its other servers; one backup, one undo (connect/connect-app.ts).
      const { knownConfigs } = await import('./guard/wrap.js');
      const { connectApp, disconnectApp, previewDisconnect, connectableApps, resolveApp, describeScope, previewConnect, ConnectRefused } = await import('./connect/connect-app.js');
      const configs = knownConfigs();
      const apps = connectableApps(configs);
      const named = args.slice(1).filter(a => !a.startsWith('--') && a !== flag('--app')).join(' ') || flag('--app') || '';
      const app = resolveApp(named, configs);
      const usage = `Usage: shrugbit connect "${apps.join('" | "')}" [--undo] [--dry-run]`;
      if (!app) { console.error(named ? `Shrugbit does not know "${named}". ${usage}` : usage); process.exit(1); }
      try {
        if (args.includes('--undo') && args.includes('--dry-run')) {
          const d = previewDisconnect(app, configs[app]);
          console.log('Dry run: nothing was written, no connection was ended.');
          console.log(`Undo would put ${app}'s settings back and end its connection to Shrugbit (${d.grantId}). Run it again without --dry-run to do it.`);
          process.exit(0);
        }
        if (args.includes('--undo')) {
          const r = disconnectApp(app, configs[app]);
          console.log(`Undone for ${app}. Its settings are back ${r.restored === 'backup' ? 'exactly as they were before (every byte)' : 'with each original entry put back and Shrugbit\'s entry removed; your other changes were kept'}.`);
          console.log(r.revoked ? `Its connection to Shrugbit (${r.grantId}) is ended; no other connection was touched.` : `Its connection to Shrugbit (${r.grantId}) was already ended.`);
          if (r.leftBackup) console.log(`A copy of the settings from before is still at ${r.leftBackup}. It holds ${app}'s other servers' secrets; delete it when you no longer need it.`);
          console.log(`Restart ${app}.`);
          process.exit(0);
        }
        if (args.includes('--dry-run')) {
          const d = previewConnect(app, configs[app]);
          console.log(`Dry run: nothing was written, no connection was made.`);
          console.log(`Settings file: ${d.config}${d.already ? ' (already connected)' : ''}`);
          console.log(`Would add a "shrugbit" entry that starts: ${[d.command, ...d.args].join(' ')}`);
          console.log(d.runner === 'built' ? 'That is the built program (starts in about a third of a second).' : `That is the development runner${d.stale ? ' (the built program is older than the sources)' : ' (no built program)'}; it starts slowly and needs the src folder and development packages. Run "npm run build" first to use the built one.`);
          console.log(`Guard would stand in front of: ${d.plan.wrap.join(', ') || 'nothing'}.`);
          process.exit(0);
        }
        const r = connectApp(app, configs[app]);
        if (r.status === 'already') {
          console.log(`${app} is already connected (connection ${r.grantId}). Nothing was changed.`);
          if (r.ended) console.log(`That connection has ended or run out. To start again: shrugbit connect "${app}" --undo, then shrugbit connect "${app}".`);
          process.exit(0);
        }
        console.log(`Connected ${app} to Shrugbit.`);
        console.log(`  What it may see: ${describeScope(r.scope)}. You can change this on the Share page.`);
        console.log(`  Settings file: ${r.config}`);
        console.log(`  Added: a "shrugbit" entry that starts Shrugbit for ${app}, using ${r.runner === 'built' ? 'the built program (dist/index.js)' : 'the development runner (tsx src/index.ts; slower to start; run "npm run build" and connect again to use the built program)'}.`);
        console.log(`  Guard now stands in front of: ${r.guarded.join(', ') || 'nothing (no other local servers)'}.`);
        if (r.alreadyGuarded.length) console.log(`  Already guarded, left as they were: ${r.alreadyGuarded.join(', ')}.`);
        if (r.remote.length) console.log(`  Reached over the network, so Guard cannot stand in front of them: ${r.remote.join(', ')}.`);
        console.log(`  Your settings from before are saved at: ${r.backup}`);
        for (const n of r.notes ?? []) console.log(`  Note: ${n}`);
        console.log(`Restart ${app} to use it. To undo all of this: shrugbit connect "${app}" --undo`);
        process.exit(0);
      } catch (e) { console.error(e instanceof ConnectRefused ? e.message : `Nothing was changed: ${(e as Error).message}`); process.exit(1); }
    }

    case 'caretaker': {
      // Caretaker (experimental, connect/caretaker.ts): the person's own sorting agent. This terminal is the owner's, like `grant add`.
      // shrugbit caretaker on|off the switch (off by default; a damaged switch is off)
      // shrugbit caretaker add --vendor NAME [--shares public,personal] [--silos learning,interests] [--days N]
      // shrugbit caretaker preferences "TEXT" what the agent reads as your sorting preferences
      // shrugbit caretaker changes applied changes and waiting suggestions
      // shrugbit caretaker undo ID | keep ID | accept ID CODE | dismiss ID (CODE: shown by `changes`)
      const ct = await import('./connect/caretaker.js');
      const sub = args[1];
      if (sub === 'on' || sub === 'off') { ct.setCaretaker(sub === 'on'); console.log(`Your own sorting agent as caretaker is ${ct.caretakerOn() ? 'on' : 'off'}.`); break; }
      if (sub === 'add') {
        const vendor = flag('--vendor');
        if (!vendor) throw new Error('usage: shrugbit caretaker add --vendor NAME [--shares public,personal] [--silos learning,interests] [--days N]');
        const shares = flag('--shares')?.split(',').map(x => x.trim()) as Share[] | undefined;
        const silos = flag('--silos')?.split(',').map(x => x.trim()) as Parameters<typeof ct.createCaretaker>[0]['silos'];
        const { grant, token } = ct.createCaretaker({ vendor, shares, silos, days: intFlag('--days', 30) });
        console.log(`Created caretaker ${grant.id} for ${grant.vendor}. Token (shown once):`);
        console.log(token);
        console.error(ct.CARETAKER_WARNING);
        break;
      }
      if (sub === 'preferences') { ct.writePreferences(args.slice(2).join(' ')); console.log('Saved your sorting preferences.'); break; }
      if (sub === 'undo' || sub === 'accept' || sub === 'dismiss' || sub === 'keep') {
        const id = String(args[2] ?? '');
        const r = sub === 'undo' ? ct.undoCaretakerChange(id) : sub === 'keep' ? ct.keepCaretakerChange(id) : ct.answerSuggestion(id, sub === 'accept', undefined, new Date(), String(args[3] ?? ''));
        if (r.ok) console.log('Done.'); else { console.error(r.why); process.exitCode = 1; }
        break;
      }
      if (sub === 'changes') { console.log(ct.caretakerChangesText()); break; }
      throw new Error('usage: shrugbit caretaker suggest on|off|status|... (tag suggestions), or caretaker on|off|add|preferences|changes|undo|keep|accept|dismiss (your own sorting agent)');
    }
    case 'models': {
      // Which models Shrugbit uses and which are here (understand/models.ts). install downloads through Ollama on this computer only
      // after the person types yes at a terminal; it never installs Ollama.
      const md = await import('./understand/models.js');
      if (args[1] === 'install') {
        const ask = async (q: string) => {
          const { createInterface } = await import('node:readline/promises');
          const rl = createInterface({ input: process.stdin, output: process.stdout });
          try { return await rl.question(q); } finally { rl.close(); }
        };
        const r = await md.modelsInstall(args.slice(2).map(String), { tty: !!process.stdin.isTTY && !!process.stdout.isTTY, ask, say: l => console.log(l) });
        (r.ok ? console.log : console.error)(r.message);
        process.exit(r.ok ? 0 : 1);
      }
      if (args[1] !== undefined && args[1] !== 'status') { console.error('Usage: shrugbit models status | install [NAME... | automatic-filing]'); process.exit(2); }
      console.log(md.modelsStatusText(await md.modelsState()));
      break;
    }
    case 'helper': {
      // Helper (experimental, connect/helper.ts): a model on this computer suggests one of your own tags for a waiting sentence, offered
      // only when the sorter's first guess is the same tag. Nothing reaches an app without your own answer on the Review page.
      // shrugbit helper on|off|status
      // shrugbit helper model NAME a model already on this computer (nothing is downloaded by itself)
      // shrugbit helper run [--limit N] one pass over the sentences that wait
      // shrugbit helper forget delete every stored suggestion
      // shrugbit helper rule on|off TAG a standing rule for one everyday tag: its suggestions are approved for you (asks for a typed yes)
      const hp = await import('./connect/helper.js');
      const sub = args[1];
      if (sub === 'on' || sub === 'off') { hp.setHelper(sub === 'on'); console.log(`Caretaker suggestions are ${hp.helperOn() ? 'on' : 'off'}.`); if (sub === 'on') console.error(hp.HELPER_NOTE); break; }
      if (sub === 'locked' && (args[2] === 'on' || args[2] === 'off')) {
        // On loosens what the model reads: a person at a terminal types yes (connect/helper.ts commandHelperLocked). Off never asks.
        const ask = async (q: string) => {
          const { createInterface } = await import('node:readline/promises');
          const rl = createInterface({ input: process.stdin, output: process.stdout });
          try { return await rl.question(q); } finally { rl.close(); }
        };
        const r = await hp.commandHelperLocked(args[2] === 'on', { tty: !!process.stdin.isTTY && !!process.stdout.isTTY, ask });
        (r.ok ? console.log : console.error)(r.message);
        if (!r.ok) process.exitCode = 1;
        break;
      }
      if (sub === 'rule' && (args[2] === 'on' || args[2] === 'off')) {
        // A standing rule for one everyday tag (connect/helper-rule.ts): on needs a typed yes at a terminal; off never asks.
        const hr = await import('./connect/helper-rule.js');
        const ask = async (q: string) => {
          const { createInterface } = await import('node:readline/promises');
          const rl = createInterface({ input: process.stdin, output: process.stdout });
          try { return await rl.question(q); } finally { rl.close(); }
        };
        const r = await hr.commandHelperRule(args[2] === 'on', String(args[3] ?? ''), { tty: !!process.stdin.isTTY && !!process.stdout.isTTY, ask });
        (r.ok ? console.log : console.error)(r.message);
        if (!r.ok) process.exitCode = 1;
        break;
      }
      if (sub === 'status') { await hp.refreshHelperDefault(process.env, true); console.log(hp.helperStatusText()); console.log(`Locked areas: ${hp.helperLockedOn() ? 'included (your switch)' : 'left alone'}.`); break; }
      if (sub === 'model') { hp.setHelperModel(String(args[2] ?? '')); console.log(`Caretaker model: ${hp.helperModel()}.`); break; }
      if (sub === 'forget') { const n = hp.forgetHelper(); console.log(`Forgot ${n} stored suggestion${n === 1 ? '' : 's'}.`); break; }
      if (sub === 'run') {
        const r = await hp.helperRun(undefined, { limit: intFlag('--limit', 25) });
        if (r.ok) console.log(r.message); else { console.error(r.message); process.exitCode = 1; }
        break;
      }
      throw new Error('usage: shrugbit caretaker suggest on|off|locked on|off|status|model NAME|run [--limit N]|forget|rule on|off TAG');
    }
    case 'grant': {
      const sub = args[1];
      if (sub === 'add') {
        const vendor = flag('--vendor');
        if (!vendor) throw new Error('usage: shrugbit grant add --vendor NAME [--kinds about,value,...] [--shares personal,public] [--days N] [--proposals]');
        const kinds = (flag('--kinds') ?? KINDS.join(',')).split(',').map(k => k.trim()) as ContextKind[];
        const shares = (flag('--shares') ?? 'personal,public').split(',').map(k => k.trim()) as Share[];
        const { grant, token } = createGrant({
          vendor, kinds, shares,
          days: intFlag('--days', 30),
          allowProposals: args.includes('--proposals'),
        });
        console.log(`Created ${grant.id} for ${grant.vendor}. Token (shown once, store it in the app's connector settings):`);
        console.log(token);
        // On the error stream, so the two lines of standard output (the id line and the token) stay what scripts read.
        console.error(grant.expires ? `It ends on ${formatEnd(new Date(grant.expires))} (${intFlag('--days', 30)} x 24 hours from now).` : 'It has no end date.');
      } else if (sub === 'revoke') {
        const r = revokeOutcome(args[2], revokeGrant);
        (r.stream === 'out' ? console.log : console.error)(r.text);
        if (r.code) process.exitCode = r.code;
      } else {
        for (const g of loadGrants()) {
          console.log(`${g.id}  ${grantActive(g) && !stoppedHere(g) ? 'active ' : 'inactive'}  ${g.vendor}  [${g.scope.kinds.join(',')}] [${g.scope.shares.join(',')}]  ...${g.tokenHint}  expires ${g.expires ?? 'never'}`);
        }
      }
      break;
    }

    case 'backup': {
      // shrugbit backup [--out file.sbv] [--with-connections] one sealed backup of the whole vault
      // shrugbit backup --out-dir <folder> --keep 7 for a daily schedule: dated files, the newest 7 kept
      // shrugbit backup verify <file.sbv> open it and check every file, writing nothing
      // The backup passphrase comes from SHRUGBIT_BACKUP_PASSPHRASE (schedules) or is asked for twice.
      const { shrugbitHome } = await import('./home.js');
      const { registerRoot, unlock, vaultStatus } = await import('./secure/vault-fs.js');
      const { makeBackup, verifyBackup } = await import('./vault/backup.js');
      const lines = passphraseReader();
      if (args[1] === 'verify') {
        const file = args[2];
        if (!file) throw new Error('Which file? shrugbit backup verify <file.sbv>');
        requireFile(file, 'a backup file');
        const pass = process.env.SHRUGBIT_BACKUP_PASSPHRASE ?? await lines('Passphrase of this backup: ');
        const c = verifyBackup(readBackupFile(file), pass);
        console.log(`Whole and readable: ${c.manifest.files.length} files, every checksum matches.`);
        for (const [k, n] of Object.entries(c.counts).sort()) if (n > 0 || k === 'notes') console.log(`  ${String(n).padStart(6)}  ${k}`);
        console.log(`Made ${c.manifest.created}, from ${c.manifest.sourceEncrypted ? 'an encrypted' : 'a plain'} vault, ${c.manifest.withConnections ? 'with' : 'without'} app connections.`);
        if (c.manifest.unreadable.length) console.log(`When it was made, ${c.manifest.unreadable.length} damaged file(s) could not be read and are not in it.`);
        break;
      }
      const root = shrugbitHome();
      registerRoot(root);
      if (!vaultStatus(root).unlocked) {
        const secret = await lines('Shrugbit is locked. Its passphrase or recovery key: ');
        if (!unlock(root, secret)) throw new Error('That does not unlock this vault. Nothing was saved.');
      }
      let pass = process.env.SHRUGBIT_BACKUP_PASSPHRASE;
      if (!pass) {
        console.log('Choose a passphrase for this backup (12+ characters; four unrelated words is a good one). Without it the backup cannot be opened, by anyone.');
        pass = await lines('Backup passphrase: ');
        if (pass !== await lines('Same passphrase again: ')) throw new Error('The two passphrases differ. Nothing was saved.');
      }
      const problem = weakPassphrase(pass);
      if (problem) throw new Error(`${problem} Nothing was saved.`);
      const { blob, manifest, leftOut } = makeBackup(root, pass, { withConnections: args.includes('--with-connections') });
      const outDir = flag('--out-dir');
      const stamp = new Date().toISOString().replace(/\.\d+Z$/, 'Z').replace(/:/g, '-');
      const out = flag('--out') ?? (outDir ? `${outDir}/shrugbit-backup-${stamp}.sbv` : `shrugbit-backup-${stamp}.sbv`);
      if (outDir) fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });
      const { writeFileAtomic } = await import('./secure/vault-fs.js');
      // A dated name has one-second resolution: two runs in the same second never replace the first in silence.
      // A name the person gave with --out is replaced, as asked.
      try { writeFileAtomic(out, blob, { exclusive: !flag('--out') }); } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new Error(`A backup named ${out} already exists (two backups in the same second). Nothing was saved; run it again in a moment.`);
        throw e;
      }
      console.log(`Saved ${out}: ${manifest.files.length} files, ${blob.length.toLocaleString()} bytes, sealed. App connections ${manifest.withConnections ? 'included' : 'left out'}.`);
      if (manifest.unreadable.length) console.log(`WARNING: ${manifest.unreadable.length} damaged file(s) could not be read and are NOT in this backup: ${manifest.unreadable.slice(0, 5).join(', ')}`);
      if (leftOut.length) console.log(`Left out ${leftOut.length} file(s) Shrugbit did not write, whose names a restore would refuse: ${leftOut.slice(0, 5).join(', ')}`);
      const keep = flag('--keep');
      // A backup missing damaged files never makes room for itself: a note that stays damaged would otherwise age
      // every complete backup out, one run at a time, until none holds it.
      if (outDir && keep && manifest.unreadable.length) {
        console.log('No older backup was removed: this one is missing the damaged file(s) above, so the older ones are kept until a complete backup is made.');
      } else if (outDir && keep) {
        // Only this command's own dated files in that folder are ever removed, oldest first.
        // The file just written is never a candidate, and counts as one of the kept: a date that is behind the dates of the older files
        // (it was moved back, or an earlier run ran with it far ahead) would otherwise sort the newest backup first and delete it
        // Names carry the stamp, so a stamp from the future only makes an older file look newer.
        const justNow = out.split(/[\\/]/).pop();
        const mine = fs.readdirSync(outDir).filter(n => n !== justNow && /^shrugbit-backup-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z\.sbv$/.test(n)).sort();
        const room = Math.max(1, Number(keep)) - 1;
        const drop = mine.slice(0, Math.max(0, mine.length - room));
        for (const n of drop) fs.rmSync(`${outDir}/${n}`);
        if (drop.length) console.log(`Removed ${drop.length} older backup(s); ${mine.length - drop.length + 1} kept.`);
      }
      break;
    }

    case 'panic': {
      // shrugbit panic: every connected app paused at once, the vault locked when it is encrypted. Nothing is deleted.
      const { shrugbitHome } = await import('./home.js');
      const { pauseAllGrants } = await import('./connect/grants.js');
      const { lock, registerRoot, vaultStatus } = await import('./secure/vault-fs.js');
      const root = shrugbitHome();
      registerRoot(root);
      // A running Shrugbit holds the unlocked vault in its own memory: ask it to lock everything (its own page's request, with the
      // owner's key; secure/ask-running.ts).
      const { askRunningToPanic, runningNote } = await import('./secure/ask-running.js');
      const asked = await askRunningToPanic(root);
      const viaServer = asked.kind === 'done';
      if (asked.kind === 'done') {
        const j = asked.reply;
        console.log(`${j.paused} app${j.paused === 1 ? '' : 's'} paused${j.locked ? ' and the running Shrugbit locked' : ''}.`);
        // Standby (AUD21-1): whether the person's own server was told, in plain words; not told ends with a failure code.
        if (j.standby) (j.standby.told ? console.log : console.error)(j.standby.message);
        if (j.standby && !j.standby.told) process.exitCode = 1;
      }
      if (!viaServer && !vaultStatus(root).unlocked) {
        // Locked in this process only, perhaps: a running Shrugbit, or the stdio server Claude Desktop starts, may hold the vault
        // open. The lock mark needs no key and stops every one of them from its next request. Until 2026-10-10 this said
        // nothing could read anything and wrote nothing, while a running Shrugbit that missed the 3 s limit kept serving.
        try {
          lock(root);
          // AUD21-18: the stop is kept for the next opening, as the panic-code page keeps it (grants.pause-all): until now
          // the connections were left as they were, so at the next opening every app read again and standby had nothing to hold.
          let kept = true;
          try { const { pauseAllAtNextOpening } = await import('./connect/grants.js'); pauseAllAtNextOpening(root); } catch { kept = false; }
          // R4-TOLD-2: standby apps read the copy on the person's own server until it is told (it cannot be told while locked here).
          const { standbySetUp } = await import('./standby/sync.js');
          let sbSet = true; try { sbSet = standbySetUp(root); } catch { /* unknown: say the stricter, true thing */ }
          console.log(`Shrugbit is locked: no app can read anything until it is unlocked${sbSet ? ', except through your standby server until it is told' : ''}.${runningNote(asked, 'it stops serving from its next request', sbSet)} ${kept ? 'Every app stays paused when it is next unlocked.' : 'The stop could not be saved for the next opening: pause the apps on the Share page when you open it.'}`);
          // Standby: this Mac cannot read its sealed standby settings while locked, so it says plainly that the
          // standby copy stays readable, for how long, and ends with a failure code. Until now it said nothing about it.
          const { standbyPanicHere } = await import('./standby/sync.js');
          const sb = await standbyPanicHere(root, false, () => { throw new Error('the vault is locked here'); });
          if (sb.on && !sb.told) { console.error(sb.message); process.exitCode = 1; }
        } catch (e) {
          console.log(`The lock could not be recorded (${(e as Error).message}). Quit Shrugbit and the apps that use it, or free some space and try again.`);
          process.exitCode = 1;
        }
      } else if (!viaServer) {
        // A list of connections that cannot be changed (its lock file in a bad state, the file damaged) still stops every app: the stop is kept in the mark beside the list, which takes no lock, and every app is refused from
        // its next request (loadGrants pauses on reading it). Until then this command spun for ever, or said "0 apps paused" and kept no stop.
        let n = 0;
        let failed: string | null = null;
        try { n = pauseAllGrants(root); } catch (e) {
          if ((e as { code?: string })?.code === 'locked') throw e;
          failed = (e as Error)?.message ?? 'unknown';
        }
        if (failed !== null) {
          let kept = true;
          try { const { pauseAllAtNextOpening } = await import('./connect/grants.js'); pauseAllAtNextOpening(root); } catch { kept = false; }
          console.error(`The connections could not be paused (${failed}). ${kept ? 'The stop is kept beside them: every app is refused from its next request, and stays paused once the list can be read again.' : 'The stop could not be saved either: quit Shrugbit and the apps that use it.'}`);
          process.exitCode = 1;
        }
        try { appendAccess({ grantId: null, vendor: 'you', surface: 'export', action: 'lock everything', ids: [failed === null ? `${n} connections paused` : 'connections could not be paused; stop kept'], bytes: 0, outcome: failed === null ? 'ok' : 'error' }, root); } catch { /* locked already: the pause still holds */ }
        // Standby: no Shrugbit is running, which is when standby serves. The person's own standby server is told
        // here, before the vault locks (its settings are sealed with it), by the same SSH call the running Shrugbit makes, waiting at
        // most two seconds. Not told: said plainly, with how long the copy stays readable, and the command ends with a failure code.
        const { standbyPanicHere } = await import('./standby/sync.js');
        const { homeWire } = await import('./standby/command.js');
        const sb = await standbyPanicHere(root, true, () => homeWire(root));
        const vs = vaultStatus(root);
        if (vs.encrypted && vs.unlocked) lock(root);
        if (failed === null) console.log(`${n} app${n === 1 ? '' : 's'} paused.${vs.encrypted ? '' : ' The vault is not encrypted, so there is nothing to lock: turn encryption on from the Vault page.'}${runningNote(asked, 'the apps were paused from here', false)}`);
        if (sb.on) (sb.told ? console.log : console.error)(sb.message);
        if (sb.on && !sb.told) process.exitCode = 1;
      }
      console.log('To let them back in: shrugbit resume (all) or shrugbit resume <connection id>.');
      break;
    }

    case 'resume': {
      const { shrugbitHome } = await import('./home.js');
      const { resumeGrantsDetail } = await import('./connect/grants.js');
      const ids = args.slice(1).filter(a => !a.startsWith('--'));
      const root = shrugbitHome();
      let r: ReturnType<typeof resumeOutcome>;
      try { r = resumeOutcome(ids, loadGrants(root).map(g => g.id), which => resumeGrantsDetail(which, root)); }
      catch (e) {
        // A passphrase vault is locked in this process: refuse (nothing is resumed), and say how to do it.
        if ((e as { code?: string })?.code !== 'locked') throw e;
        r = { text: resumeLockedText(), code: 1, stream: 'err' };
      }
      (r.stream === 'out' ? console.log : console.error)(r.text);
      if (r.code) process.exitCode = r.code;
      break;
    }

    case 'restore': {
      // shrugbit restore <file.sbv> --to <new folder> [--encrypt] [--keychain]
      const file = args[1];
      const to = flag('--to');
      if (!file || !to) throw new Error('Usage: shrugbit restore <file.sbv> --to <a new, empty folder>');
      requireFile(file, 'a backup file');
      const lines = passphraseReader();
      const pass = process.env.SHRUGBIT_BACKUP_PASSPHRASE ?? await lines('Passphrase of this backup: ');
      const blob = readBackupFile(file);
      await restoreFlow(blob, pass, to, args.includes('--encrypt'), args.includes('--keychain'), lines);
      break;
    }

    case 'backup-server': {
      // shrugbit backup-server connect | push <file.sbv> | list | restore <name> [--to <folder>] | forget (src/backup-server/command.ts).
      // Run only when typed. The Hetzner token is read from the keyboard, never from an argument or the environment.
      const { shrugbitHome } = await import('./home.js');
      const { terminalInput } = await import('./backup-server/input.js');
      const { runBackupServer } = await import('./backup-server/command.js');
      const { registerRoot, unlock, vaultStatus } = await import('./secure/vault-fs.js');
      const input = terminalInput();
      const base = process.env.SHRUGBIT_HETZNER_API_TEST; // a loopback address only (checked in hetzner.ts); never a way to send the token elsewhere
      const home = shrugbitHome();
      registerRoot(home);
      await runBackupServer(args.slice(1), {
        home, input, out: l => console.log(l), apiBase: base,
        // A push is written in the record of what left: a locked vault is opened here first, or nothing is sent.
        ensureOpen: async () => {
          if (vaultStatus(home).unlocked) return;
          const b = await input.secret('Shrugbit is locked. Its passphrase or recovery key (to write this push in its record): ');
          const secret = b.toString('utf8'); b.fill(0);
          if (!unlock(home, secret)) throw new Error('That does not unlock this vault. Nothing was sent.');
        },
        restoreFlow: async (blob, to) => {
          const hidden = async (q: string) => { const b = await input.secret(q); const t = b.toString('utf8'); b.fill(0); return t; };
          await restoreFlow(blob, await hidden('Passphrase of this backup (used on this Mac only): '), to, false, false, hidden);
        },
      });
      break;
    }

    case 'standby': {
      // shrugbit standby on | add | list | remove | push | pull-log | off (src/standby/command.ts). The standby passphrase is typed, never an argument.
      const { shrugbitHome } = await import('./home.js');
      const { registerRoot, unlock, vaultStatus } = await import('./secure/vault-fs.js');
      const { terminalInput } = await import('./backup-server/input.js');
      const { runStandby } = await import('./standby/command.js');
      const root = shrugbitHome();
      registerRoot(root);
      const input = terminalInput();
      // A mistyped stop still stops: `off` reads nothing more, and the person is told what was left aside.
      if (args[1] === 'off' && args.length > 2) console.error(`Shrugbit: standby off takes no further word, so "${safeEcho(args.slice(2).join(' ').slice(0, 60))}" was ignored. Turning standby off.`);
      await runStandby(args.slice(1), {
        root, home: root, input, out: l => console.log(l),
        ensureOpen: async () => {
          if (vaultStatus(root).unlocked) return;
          const b = await input.secret('Shrugbit is locked. Its passphrase or recovery key: ');
          const secret = b.toString('utf8'); b.fill(0);
          if (!unlock(root, secret)) throw new Error('That does not unlock this vault. Nothing was sent.');
        },
      });
      break;
    }

    case 'standby-serve': {
      // On the person's own server only (deploy/standby): the read-only standby copy, behind Caddy. No vault, no model, no Iron Chest here.
      const { StandbyCore } = await import('./standby/core.js');
      const { createStandbyHttp } = await import('./standby/http.js');
      const publicUrl = process.env.SHRUGBIT_PUBLIC_URL;
      const inDir = process.env.SHRUGBIT_STANDBY_IN;
      const outDir = process.env.SHRUGBIT_STANDBY_OUT;
      if (!publicUrl || !inDir || !outDir) throw new Error('standby-serve needs SHRUGBIT_PUBLIC_URL, SHRUGBIT_STANDBY_IN and SHRUGBIT_STANDBY_OUT. Nothing was started.');
      const core = new StandbyCore({ inDir, outDir });
      const port = intFlag('--port', 3459);
      const srv = createStandbyHttp({ core, publicUrl, stateDir: outDir });
      srv.headersTimeout = 10_000; srv.requestTimeout = 20_000;
      await new Promise<void>((res, rej) => { srv.once('error', rej); srv.listen(port, '127.0.0.1', () => res()); });
      // The key lives in this process's memory only: a stop signal wipes it before leaving.
      const stop = () => { core.lock(); srv.close(() => process.exit(0)); setTimeout(() => process.exit(0), 5000).unref(); };
      process.on('SIGTERM', stop); process.on('SIGINT', stop);
      console.error(`Shrugbit standby (read-only) at ${new URL(publicUrl).origin}, locked until its owner opens it at /open.`);
      break;
    }

    case 'vault-init': {
      // First step on a cloud server: the vault is encrypted with a passphrase before it is ever served. That passphrase
      // is also how its owner signs in, and after every restart nothing can be read until they do.
      // The same first-passphrase step as the setup page of the one-paste server setup (secure/setup.ts).
      const { shrugbitHome, ensureHome } = await import('./home.js');
      const { vaultStatus } = await import('./secure/vault-fs.js');
      const { initVault, SetupError } = await import('./secure/setup.js');
      // On a new server the folder does not exist yet (a fresh Docker volume holds only its mount point).
      const home = ensureHome(shrugbitHome()).root;
      if (vaultStatus(home).encrypted) {
        console.log(`The vault at ${home} is already encrypted. Nothing changed.`);
        break;
      }
      console.log(`Setting up the vault at ${home}.`);
      console.log('Choose a passphrase of at least 12 characters (four or more unrelated words is a good one). It is how you sign in.');
      const lines = passphraseReader();
      const pass = await lines('Passphrase: ');
      const again = await lines('Same passphrase again: ');
      if (pass !== again) throw new Error('The two passphrases differ. Nothing changed; run the command again.');
      let r: { recoveryKey: string };
      try { r = initVault(home, pass); } catch (e) {
        if (e instanceof SetupError) throw new Error(`${e.message} Run the command again.`);
        throw e;
      }
      console.log();
      console.log('The vault is encrypted. Your recovery key (shown once; write it down and keep it off this server):');
      console.log();
      console.log(`    ${r.recoveryKey}`);
      console.log();
      console.log('Without the passphrase or this key, nobody can open the vault: not the hosting company, not us, not you.');
      break;
    }

    case 'selftest': {
      // "Check Shrugbit yourself": seven checks on this computer that send nothing anywhere and change nothing in the vault
      // (src/selftest.ts). With Shrugbit running for this vault, it runs them (it is unlocked and it is the process to look
      // at); otherwise they run here, and the ones that need a running Shrugbit say so.
      const { shrugbitHome } = await import('./home.js');
      const { runSelftest, formatReport, tilde } = await import('./selftest.js');
      const { runningShrugbit, ownerAccess, ownerPost } = await import('./secure/owner-call.js');
      const root = shrugbitHome();
      if (!fs.existsSync(`${root}/context`) && !fs.existsSync(`${root}/vault.json`)) { console.log(tilde(`No vault yet in ${root}. Start Shrugbit with "shrugbit serve" first.`)); process.exit(1); }
      const running = runningShrugbit(root);
      const held = running?.mine && running.pid !== null ? { pid: running.pid, port: running.port } : null;
      // The owner key goes only to a process shown to be this vault's Shrugbit (secure/owner-call.ts).
      const access = held ? await ownerAccess(root, running) : null;
      const cookie = access?.cookie;
      let report: Awaited<ReturnType<typeof runSelftest>> | null = null;
      if (access) {
        try {
          const r = await ownerPost(access, '/api/selftest', {}, 120_000);
          if (r.ok) report = await r.json() as Awaited<ReturnType<typeof runSelftest>>;
          else if (r.status === 423) console.log('Shrugbit is locked, so the checks that need it open will say so. Unlock it on its page for all seven.\n');
        } catch { report = null; }
      }
      report ??= await runSelftest({ root, server: held ? { ...held, cookie } : null });
      if (args.includes('--json')) console.log(JSON.stringify(report, null, 2));
      else if (args.includes('--copy')) console.log(report.share);
      else console.log(formatReport(report));
      process.exit(report.counts.FAIL ? 1 : 0);
    }

    case 'phone': {
      // shrugbit phone start|status|stop|allow [--workspace <name>]: phone access (src/phone) for the Shrugbit running this vault.
      // The running Shrugbit does the work; this asks it, as its own page does (its browser key, its own address).
      const sub = args[1] && !args[1].startsWith('--') ? args[1] : 'help';
      if (!['start', 'status', 'stop', 'allow', 'extend'].includes(sub)) {
        console.log('Usage: shrugbit phone start | status | stop | allow | extend   [--for 1h|4h|8h|24h|never] [--workspace <name>]');
        console.log('  start   check Tailscale, open this Shrugbit\'s phone address and check it from the outside (asks for the vault passphrase); it turns itself off after 1 hour unless --for says otherwise');
        console.log('  extend  keep it on 1 more hour');
        console.log('  allow   let one new app connect in the next 15 minutes');
        console.log('  status  what is on, and the connector address');
        console.log('  stop    close the phone address');
        process.exit(sub === 'help' ? 0 : 1);
      }
      const { shrugbitHome } = await import('./home.js');
      const { runningShrugbit, ownerAccess, ownerLink, ownerPost } = await import('./secure/owner-call.js');
      const wsName = flag('--workspace');
      const w = wsName ? findWorkspace(wsName) : null;
      if (wsName && !w) { console.error(`No workspace called "${wsName}". Run: shrugbit workspace list`); process.exit(1); }
      const root = w ? w.root : shrugbitHome();
      const running = runningShrugbit(root);
      const access = running ? await ownerAccess(root, running) : null;
      if (!access) {
        // Renamed since it started: said as that, not as "not running".
        const renamed = !running && (await ownerLink(root)) as { why?: string };
        if (renamed && renamed.why === 'other-computer') { console.error(`This computer's name changed since Shrugbit started for the vault in ${root} (or the vault's run lock is another computer's). A running Shrugbit notes the new name within 20 seconds: wait and try again, or quit it and start it again.`); process.exit(1); }
        console.error(running?.there
          ? `Shrugbit is not answering on port ${running.port}, or what answers there could not be confirmed to be the Shrugbit running the vault in ${root}, so this command did not give it your key. Stop Shrugbit, start it again with "shrugbit serve"${w ? ` --workspace "${w.name}"` : ''} or from its menu-bar app, then run this again.`
          : `Shrugbit is not running for the vault in ${root}. Start it with "shrugbit serve"${w ? ` --workspace "${w.name}"` : ''} or from its menu-bar app, then run this again.`);
        process.exit(1);
      }
      const port = access.port;
      type View = { state: string; url: string | null; connector: string | null; problem: { message: string; fix: string; link?: string } | null; steps: Array<{ id: string; label: string; ok: boolean | null; detail?: string }>; window: { open: boolean; until: string | null; code?: string | null }; ends?: { choice: string; at: string | null } | null; passphraseNeeded: boolean; workspace: string | null; note: string | null };
      const call = async (route: string, body: Record<string, unknown> = {}): Promise<View> => {
        let r: Response;
        const down = `Shrugbit is not answering on port ${port}, although a copy of it seems to be running. Wait a moment and run this again, or stop it and start it again with "shrugbit serve".`;
        // Shown again before every request that it is still this vault's Shrugbit: starting phone access can take minutes.
        const to = await ownerAccess(root);
        if (!to) throw new Error(down);
        try { r = await ownerPost(to, route, body, 30_000); }
        catch { throw new Error(down); }
        const j = await r.json().catch(() => ({})) as View & { error?: string };
        if (!r.ok) throw new Error(j.error ?? `Shrugbit answered ${r.status}`);
        return j;
      };
      const mark = (ok: boolean | null) => (ok === true ? '[ok]' : ok === false ? '[no]' : '[..]');
      const show = (v: View) => {
        const label: Record<string, string> = { off: 'off', starting: 'starting', ready: 'READY', 'not-ready': 'NOT READY' };
        console.log(`Phone access: ${label[v.state] ?? v.state}${v.workspace ? ` (workspace "${v.workspace}")` : ''}`);
        if (v.state !== 'off') for (const s of v.steps) console.log(`  ${mark(s.ok)} ${s.label}${s.detail ? `: ${s.detail}` : ''}`);
        if (v.problem) { console.log(`\n${v.problem.message}`); if (v.problem.fix) console.log(`What to do: ${v.problem.fix}`); if (v.problem.link) console.log(v.problem.link); }
        if (v.note) console.log(v.note);
        if (v.connector) {
          console.log(`\nConnector address (for Claude or ChatGPT): ${v.connector}`);
          if (v.ends) console.log(v.ends.at ? `Phone access ends at ${new Date(v.ends.at).toLocaleString()} (run "shrugbit phone extend" to keep it on 1 more hour).` : 'Phone access stays on until you stop it.');
          console.log(v.window.open
            ? `New connections: open until ${new Date(v.window.until!).toLocaleTimeString()}, and only until one app connects. Pairing code to type on your phone: ${v.window.code ?? ''}`
            : 'New connections: closed. Run "shrugbit phone allow" (or press "Allow a new connection" on the Phone page), then add the address in Claude or ChatGPT within 15 minutes.');
        }
      };
      if (sub === 'status') { show(await call('/api/phone/status')); break; }
      if (sub === 'stop') { show(await call('/api/phone/stop')); break; }
      if (sub === 'allow') { show(await call('/api/phone/allow')); break; }
      if (sub === 'extend') { show(await call('/api/phone/extend')); break; }
      // start: the passphrase once (it is what the phone's approval page asks for, and it must be strong), then wait.
      let v = await call('/api/phone/status');
      let body: Record<string, unknown> = {};
      if (v.passphraseNeeded && v.state !== 'ready') {
        console.log('Phone access needs your vault passphrase: it is what you will type on your phone to approve an app.');
        body = { passphrase: await passphraseReader()('Vault passphrase: ') };
      }
      const forHow = flag('--for');
      if (forHow) body = { ...body, duration: forHow };
      v = await call('/api/phone/start', body);
      const seen = new Set<string>();
      const until = Date.now() + 300_000;
      while (v.state === 'starting' && Date.now() < until) {
        for (const s of v.steps) if (s.ok !== null && !seen.has(s.id)) { seen.add(s.id); console.log(`  ${mark(s.ok)} ${s.label}`); }
        await new Promise(r => setTimeout(r, 1000));
        v = await call('/api/phone/status');
      }
      show(v);
      process.exit(v.state === 'ready' ? 0 : 1);
    }

    case 'rewards': {
      // Experimental, simulated: checks a saved statement or ledger export with nothing but the file. No vault, no key, no network.
      const file = args[2];
      if (args[1] !== 'verify' || !file) { console.error('Which file? shrugbit rewards verify <file>'); process.exit(1); }
      const { checkExport, verdictText } = await import('./demand/rewards-statement.js');
      let text: string;
      try {
        const st = fs.statSync(file);
        if (!st.isFile()) throw new Error('not a file');
        if (st.size > 32 * 1024 * 1024) { console.error('That file is larger than 32 MB, so it was not read.'); process.exit(1); }
        text = fs.readFileSync(file, 'utf8');
      } catch { console.error(`There is no readable file at ${file.replace(/[\u0000-\u001f\u007f-\u009f]/g, '?')}.`); process.exit(1); }
      const verdict = checkExport(text);
      console.log(verdictText(verdict));
      process.exit(verdict.ok ? 0 : 1);
    }
    case 'health': {
      // For a process supervisor (Docker's HEALTHCHECK, systemd, a Kubernetes exec probe): exit 0 when this computer's Shrugbit
      // answers its /healthz, 1 otherwise. Asks this machine only; says nothing about the vault.
      let port = 3456;
      try { port = parsePort(positionals(args)[0] ?? process.env.SHRUGBIT_PORT ?? '3456', 'the port of the running Shrugbit'); } catch { process.exit(1); }
      try { const { localFetch } = await import('./net/local-fetch.js'); const r = await localFetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(4_000) }); process.exit(r.ok ? 0 : 1); } catch { process.exit(1); }
      break;
    }

    case 'doctor': {
      // Checks only; changes nothing. Exit 1 when something blocks everyday use, so a launcher can stop on it.
      const portArg = parsePort(positionals(args)[0] ?? process.env.SHRUGBIT_PORT ?? '3456', 'the port of the running Shrugbit');
      const { doctor, formatDoctor } = await import('./doctor.js');
      const checks = await doctor({ port: portArg });
      console.log(formatDoctor(checks));
      process.exit(checks.some(c => !c.ok && c.blocking) ? 1 : 0);
    }
    case 'status':
    default: {
      // Reads only: it never creates the folder, unlocks the vault or opens a note. Until 2026-10-10 it opened the old news
      // feed's database (creating it), and reported that database's tables as "Vault".
      const { shrugbitHome } = await import('./home.js');
      const { vaultStatus, protectionWords } = await import('./secure/vault-fs.js');
      const root = shrugbitHome();
      const count = (dir: string, re: RegExp) => { try { return fs.readdirSync(dir).filter(n => !n.startsWith('.') && !n.includes('.tmp-') && re.test(n)).length; } catch { return 0; } };
      const notes = /\.(md|markdown|txt|sbe)$/i;
      console.log(`Shrugbit v${VERSION}`);
      console.log();
      { const { earlierVaultNote } = await import('./earlier-vault.js'); const earlier = earlierVaultNote(root, true); if (earlier) { console.log(earlier); console.log(); } }
      if (!fs.existsSync(`${root}/context`) && !fs.existsSync(`${root}/vault.json`)) {
        console.log(`No vault yet in ${root}. Start Shrugbit with "shrugbit serve", then "shrugbit open".`);
      } else {
        const v = vaultStatus(root);
        console.log(`Vault: ${root}`);
        console.log(`  ${v.encrypted ? (v.state === 'ready' && !v.damaged ? 'encrypted' : protectionWords(v)) : 'not encrypted: anyone who can open this folder can read the notes'}`);
        console.log(`  ${count(`${root}/context`, notes)} notes, ${count(`${root}/trash`, notes)} in the Trash`);
      }
      console.log();
      console.log('To check this computer (Node.js, the local AI, ports, disk): shrugbit doctor');
      console.log('To check Shrugbit itself (nothing leaves, files encrypted, history intact, Iron Chest, Guard): shrugbit selftest');
      console.log('Commands: demo | panic | resume | caretaker on|off|add|changes | models status|install | helper on|off|status|model|run|forget | doctor | selftest [--copy] [--json] | workspace list|create|forget | serve [port] [--workspace name] | phone start|allow|status|stop | open [--workspace name] [--print] | vault-init | backup [--out f] [--out-dir d --keep n] | backup verify <f> | backup-server connect|push|list|restore|forget | standby on|add|list|remove|push|pull-log|reset-log|off|destroy | standby-serve | restore <f> --to <folder> | mcp [--http] | guard --name <name> [--allow-areas health,money] [--allow-media] [--trust-destinations] [--allow-secrets-out] -- <server command> | guard allow --name <name> <address> [--domain] | guard holds | connect "Claude Desktop"|Cursor [--undo] | guard wrap --app "Claude Desktop"|Cursor [--yes] | guard unwrap --app <app> | export [--preset shareable] [--budget 4000] [--out file] | grant add|list|revoke | rewards verify <f> | status');
      break;
    }
  }
}

// A person sees one plain sentence (with the path, for a file or folder problem); the full trace only with SHRUGBIT_DEBUG=1 (for whoever fixes it).
const fail = (e: unknown): never => {
  console.error(process.env.SHRUGBIT_DEBUG ? e : describeFailure(e));
  process.exit(1);
};
main().catch(fail);
// An error thrown later, inside a running server, is said the same way; one that is not a file or JSON problem keeps Node's own report.
process.on('uncaughtException', e => { if (process.env.SHRUGBIT_DEBUG || !plainError(e)) { console.error(e); process.exit(1); } fail(e); });
process.on('unhandledRejection', e => { if (process.env.SHRUGBIT_DEBUG || !plainError(e)) { console.error(e); process.exit(1); } fail(e); });
