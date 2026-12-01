/**
 * `shrugbit standby ...` on the Mac, and `shrugbit standby-serve` on the person's server (2026-11-20, `docs/STANDBY.md`).
 *
 * On the Mac (run only when typed; the background part runs inside `shrugbit serve` once standby is on):
 *   standby on                      choose the standby passphrase, send the sealed key and the first copy
 *   standby add <connection> <name> a standby connection that follows one Mac connection ("My AI app on my phone")
 *   standby list                    standby connections, the last copy, what is waiting
 *   standby remove <sb_id>          end one; the server refuses it from the moment the list arrives
 *   standby push                    send a fresh copy now (and the list of ended connections)
 *   standby pull-log                take back the server's record of reads ("read while the Mac was off")
 *   standby off                     end every standby connection and remove the copies and the key from the server
 */
import type { Input } from '../backup-server/input.js';
import { loadState, paths } from '../backup-server/store.js';
import { addSlot, loadStandby, pullLog, pushNow, pushRevoked, removeSlot, resetServerLog, saveStandby, sshWire, standbyOn, standbySendTrouble, standbySshOptions, type StandbyWire } from './sync.js';
import { STANDBY_MIN_CHARS, type Kdf } from './seal.js';
import { destroyStandby, removeDestroyKey, setUpDestroyKey, type MainWay, type Runner } from './destroy.js';
import { spawnRun, sshOptions } from '../backup-server/transport.js';
import { KEY_FILE } from './core.js';

export interface StandbyDeps {
  root: string;
  home: string;
  input: Input;
  out: (line: string) => void;
  /** Opens the vault on this Mac when it is locked (asks for its passphrase). */
  ensureOpen: () => Promise<void>;
  wire?: () => StandbyWire;
  now?: () => Date;
  /** The ssh runner for the destroy key (tests stand in for the server), and a small key stretch for tests. */
  run?: Runner;
  kdf?: Kdf;
}

const USAGE = [
  'shrugbit standby on                        choose the standby passphrase; sends the sealed key and the first copy to your backup server',
  'shrugbit standby add <connection id> <name>  a standby connection that follows one of your Mac connections',
  'shrugbit standby list                      standby connections and the last copy',
  'shrugbit standby remove <sb_...>           end one standby connection',
  'shrugbit standby push                      send a fresh copy now',
  'shrugbit standby pull-log                  take back the server\'s record of reads',
  'shrugbit standby reset-log                 after a broken log: move it aside on the server and start a new one',
  'shrugbit standby off                       end every standby connection and remove the copies from the server',
  'shrugbit standby destroy                   with the destroy key in this vault (a restored one, say): remove the copies and the sealed key, and refuse standby apps',
];

/** The SSH wire to the backup server this home connected (used by the command line and by "Pause all apps and lock"). */
export function homeWire(home: string): StandbyWire {
  const s = loadState(home);
  if (!s) throw new Error('No backup server is connected. Standby uses it: run "shrugbit backup-server connect" first.');
  const p = paths(home);
  return sshWire({ ip: s.ip, user: s.user, keyFile: p.key, knownHostsFile: p.known });
}

/** The connected server and this computer's main key to it, for putting the destroy key there; null when none is connected. */
function mainWay(d: StandbyDeps): MainWay | null {
  const s = loadState(d.home);
  if (!s) return null;
  const p = paths(d.home);
  const run = d.run ?? spawnRun;
  return {
    server: s,
    overMain: (command, input) => run('ssh', [...standbySshOptions({ ip: s.ip, user: s.user, keyFile: p.key, knownHostsFile: p.known }), command], input),
  };
}

function wireFor(d: StandbyDeps): StandbyWire {
  return d.wire ? d.wire() : homeWire(d.home);
}

export async function runStandby(argv: string[], d: StandbyDeps): Promise<void> {
  const now = d.now ?? (() => new Date());
  const [sub, ...rest] = argv;
  switch (sub) {
    case 'on': {
      await d.ensureOpen();
      const server = loadState(d.home)?.name ?? (d.wire ? 'test-server' : null);
      if (!server) throw new Error('No backup server is connected. Standby uses it: run "shrugbit backup-server connect" first.');
      d.out('Standby keeps a read-only copy of what your standby apps may read on your own server, so they can read it while this Mac is off.');
      d.out('Areas you opened only until a date are never put in that copy.');
      d.out('The server holds it sealed. It opens only when you type the standby passphrase (on your phone or anywhere), for up to 12 hours, and then forgets the key.');
      d.out('While it is open, whoever controls that server (Hetzner included) could read the copy from its memory. Questions (ask) stay on this Mac.');
      const a = await d.input.secret(`Choose a standby passphrase (${STANDBY_MIN_CHARS}+ characters; not your vault passphrase): `);
      const b = await d.input.secret('Same passphrase again: ');
      const pass = a.toString('utf8'); const again = b.toString('utf8'); a.fill(0); b.fill(0);
      if (pass !== again) throw new Error('The two passphrases differ. Nothing was sent.');
      const r = await standbyOn(d.root, pass, server, wireFor(d), now(), d.kdf);
      d.out(`Standby is on. Copy ${r.seq} is on ${server}. Next: shrugbit standby add <connection id> "<name>" for each app that should read it while this Mac is off.`);
      try {
        const way = mainWay(d);
        if (way) await setUpDestroyKey(d.root, way, d.run ?? spawnRun, sshOptions, now());
        if (way) d.out('For the day this Mac is lost or restored from a backup: a key that can only remove and stop that copy is now on the server and in this vault, so a backup made from now on carries it ("shrugbit standby destroy"). Whoever opens such a backup can use it to remove the copy; it cannot read, replace or extend anything.');
        else d.out('No destroy key was set up (no backup server is connected here), so a restore of this vault cannot remove the copy on the server.');
      } catch (e) {
        d.out(`No destroy key was set up this time (${(e as Error).message}), so do not count on a restore of this vault to remove the copy on the server. Run "shrugbit standby on" again to try once more.`);
      }
      return;
    }
    case 'add': {
      await d.ensureOpen();
      const [grantId, ...name] = rest;
      if (!grantId || !name.length) throw new Error('Usage: shrugbit standby add <connection id> "<name you will recognise>"');
      const slot = addSlot(d.root, grantId, name.join(' '), now());
      const st = loadStandby(d.root);
      if (st.on) { const r = await pushNow(d.root, wireFor(d), now(), { force: true }); d.out(`Copy ${r.seq} sent.`); }
      d.out(`Added "${slot.label}" (${slot.id}). It reads exactly what its Mac connection reads, as of the last copy, and nothing it could save.`);
      d.out('On your phone, add the standby server\'s address in that app as a second connection, and approve it with the standby passphrase.');
      return;
    }
    case 'list': {
      const s = loadStandby(d.root);
      d.out(s.on ? `Standby is on (server ${s.server}). Last copy: ${s.seq ? `number ${s.seq}, sent ${s.lastPush}` : 'none yet'}.` : 'Standby is off.');
      for (const x of s.slots) d.out(`  ${x.id}  "${x.label}"  follows connection ${x.grantId}`);
      if (s.removed.length) d.out(`  ${s.removed.length} ended standby connection(s), refused by the server for ever.`);
      // Background sends that keep failing are said here, with why (referee of a78503e).
      const trouble = standbySendTrouble(d.root, now());
      if (trouble) d.out(`${trouble}${s.lastFailure ? `\n  Last reason: ${s.lastFailure.reason}` : ''}`);
      return;
    }
    case 'remove': {
      const id = rest[0];
      if (!id) throw new Error('Usage: shrugbit standby remove <sb_...>  (see them with: shrugbit standby list)');
      if (!removeSlot(d.root, id)) throw new Error('There is no standby connection with that id.');
      try { await pushRevoked(d.root, wireFor(d), now()); d.out('Ended. The server refuses it from now on.'); } catch (e) {
        d.out(`Ended on this Mac, but the server did not get the news yet (${(e as Error).message}). Until it does, an app holding that standby connection can still read the last copy while it is open. Shrugbit on this Mac retries every 30 seconds while it runs with the vault open; to stop it at once, run "shrugbit standby off" or "shrugbit backup-server forget".`);
      }
      return;
    }
    case 'push': {
      await d.ensureOpen();
      const r = await pushNow(d.root, wireFor(d), now(), { force: true });
      d.out(`Copy ${r.seq} sent.${r.withheldByChest ? ` ${r.withheldByChest} piece(s) were left out because they would have carried an Iron Chest item.` : ''}`);
      return;
    }
    case 'pull-log': {
      await d.ensureOpen();
      const r = await pullLog(d.root, wireFor(d));
      if (!r.ok) d.out(`The server's record of reads does not check (${r.reason}). Nothing was taken from it; this Mac recorded that it was broken. The standby copy will not open until the log is reset: shrugbit standby reset-log`);
      else d.out(r.imported ? `Took back ${r.imported} read(s) made while this Mac was off (entries ${r.from} to ${r.to}); they are in the Ledger, labelled "read while the Mac was off". This Mac's chain checks: ${r.chainOk ? 'yes' : 'NO'}.` : 'Nothing new on the server.');
      return;
    }
    case 'reset-log': {
      await d.ensureOpen();
      const stamp = await resetServerLog(d.root, wireFor(d), now());
      d.out(`The server's log was moved aside (kept there as broken-${stamp}-...) and a new one starts. This Mac recorded the reset in its own chained log.`);
      return;
    }
    case 'destroy': {
      await d.ensureOpen();
      d.out('This removes the standby copies and the sealed key from your server and refuses standby apps there. It reads, replaces and extends nothing.');
      if ((await d.input.line('Type destroy to go on: ')).trim() !== 'destroy') { d.out('Nothing was changed.'); return; }
      const r = await destroyStandby(d.root, d.run ?? spawnRun, sshOptions);
      // Nothing is sent again from this vault.
      const s = loadStandby(d.root);
      if (s.on || s.revokePending || s.copyPending) saveStandby(d.root, { ...s, on: false, revokePending: false, copyPending: false, oldCopiesPending: false });
      d.out(`The copies and the sealed key are removed from the server (${r.server}), and nothing more is served from them; anything an opening still holds in the server's memory is served to nobody and goes when its time ends at the latest. A Shrugbit that still holds this setup can send a new copy: turn standby off there too, or delete the server in your provider's console.`);
      return;
    }
    case 'off': {
      await d.ensureOpen();
      const s = loadStandby(d.root);
      const w = wireFor(d);
      for (const x of s.slots) if (!s.removed.includes(x.id)) s.removed.push(x.id);
      saveStandby(d.root, { ...s, slots: [], paused: [], on: false, revokePending: true });
      const held = (n: string) => /^shrugbit-standby-\d+\.sbp(?:\.part)?$/.test(n) || n === KEY_FILE || n === `${KEY_FILE}.part`;
      try {
        await pushRevoked(d.root, w, now());
        for (const n of await w.list()) if (held(n)) await w.remove(n);
        // AUD21-24: checked, not assumed. A server that still lists a copy or the key after the removal is reported, by name.
        const left = (await w.list()).filter(held);
        if (left.length) throw new Error(`still there after removing: ${left.slice(0, 5).join(', ')}${left.length > 5 ? ` and ${left.length - 5} more` : ''}`);
      } catch (e) {
        // AUD21-7: say what is still on the server and what to do, instead of a bare error.
        throw new Error(`Standby is off on this Mac, but the server was not reached or not cleaned (${(e as Error).message}). It still holds the copies and the sealed key, and serves them to standby apps while it is open. Run "shrugbit standby off" again when the server answers; A Shrugbit already running on this Mac with the vault open also retries every 30 seconds.`);
      }
      let kept = '';
      try { await removeDestroyKey(d.root, mainWay(d)); } catch (e) { kept = ` The destroy key could not be taken off the server (${(e as Error).message}); it can only remove and stop a standby copy.`; }
      d.out(`Standby is off: every standby connection is ended, and the copies and the sealed key are removed from the server. The server's record of reads stays until you take it back (shrugbit standby pull-log).${kept}`);
      return;
    }
    default:
      d.out('A read-only copy for your apps while this Mac is off, on your own backup server.');
      for (const u of USAGE) d.out(`  ${u}`);
      if (sub !== undefined && sub !== 'help' && sub !== '--help') throw new Error(`Unknown standby command "${sub.slice(0, 40).replace(/[^\x20-\x7e]/g, '?')}". Nothing was changed.`);
  }
}
