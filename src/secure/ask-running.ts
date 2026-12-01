/**
 * "Lock everything" asked of the Shrugbit that is running this vault, from the command line, as its own page does. Until 2026-11-26
 * `shrugbit panic` sent no owner key: a running Shrugbit answered 401, the command said it "did not answer", and the person's standby
 * server was not told, so standby apps kept reading (found on a real server). The key goes only through secure/owner-call.ts, and a
 * "yes" from anything that was not given it is never believed: the command then locks the vault itself.
 */
import { ownerAccess, ownerPost, runningShrugbit } from './owner-call.js';

/** How long the command waits. The running Shrugbit itself waits up to 2 seconds for the standby server before it answers. */
export const PANIC_ASK_MS = 5000;

export interface PanicReply { paused: number; locked: boolean; standby?: { told: boolean; message: string } }
export type Asked =
  | { kind: 'done'; reply: PanicReply }
  | { kind: 'none' } // no running Shrugbit
  | { kind: 'refused'; status: number }
  | { kind: 'unconfirmed' } // it could not be shown to be this vault's Shrugbit, and it did not say yes
  | { kind: 'stranger' } // something that was not given the key said yes
  | { kind: 'unreadable' } // it said yes, in words this command cannot read
  | { kind: 'silent'; timedOut: boolean };

export async function askRunningToPanic(root: string, timeoutMs = PANIC_ASK_MS): Promise<Asked> {
  const running = runningShrugbit(root);
  if (!running) return { kind: 'none' };
  const { there } = running;
  const access = await ownerAccess(root, running);
  try {
    const r = await ownerPost(access ?? { port: running.port }, '/api/panic', {}, timeoutMs);
    if (r.ok) {
      // A Shrugbit on this computer never says yes without its key: whatever did is not this vault's.
      if (!access) return there ? { kind: 'stranger' } : { kind: 'none' };
      const j = await r.json().catch((e: Error) => { if (e.name === 'TimeoutError') throw e; return null; }) as Partial<PanicReply> | null;
      if (j && typeof j.paused === 'number' && typeof j.locked === 'boolean') return { kind: 'done', reply: j as PanicReply };
      return { kind: 'unreadable' };
    }
    if (!there) return { kind: 'none' };
    return access ? { kind: 'refused', status: r.status } : { kind: 'unconfirmed' };
  } catch (e) {
    return there ? { kind: 'silent', timedOut: (e as Error).name === 'TimeoutError' } : { kind: 'none' };
  }
}

/** One sentence about the running Shrugbit for the command's output, after it did not do what was asked. Empty when none runs. */
export function runningNote(a: Asked, then: string, standbySetUp: boolean): string {
  if (a.kind === 'refused') return a.status === 423 ? ' The running Shrugbit is locked too.' : ` The running Shrugbit refused the request (HTTP ${a.status}); ${then}.`;
  if (a.kind === 'unconfirmed') return ` What answers on the running Shrugbit's port could not be confirmed to be it, so it was not given the owner key; ${then}.`;
  if (a.kind === 'stranger') return ' Something that is not this vault\'s Shrugbit answered on its port; its yes was not believed.';
  if (a.kind === 'unreadable') return ` The running Shrugbit gave an answer this command cannot read; ${then}.`;
  if (a.kind !== 'silent') return '';
  if (!a.timedOut) return ` The running Shrugbit could not be reached; ${then}.`;
  return ` The running Shrugbit did not answer within ${PANIC_ASK_MS / 1000} seconds; ${then}.${standbySetUp ? ' It may still be telling your standby server; until that server refuses your apps, take it as not told.' : ''}`;
}
