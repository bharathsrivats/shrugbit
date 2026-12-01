// Stand-ins for the network side of `shrugbit backup-server`: the person's server (a Transport kept in memory), the key maker and the
// keyboard. Nothing here opens a connection.
import { createHash, randomBytes } from 'node:crypto';
import type { Transport, RemoteFile } from '../../src/backup-server/transport.js';
import type { Input } from '../../src/backup-server/input.js';
import type { KeyGen } from '../../src/backup-server/command.js';

export class FakeServer implements Transport {
  files = new Map<string, Uint8Array>();
  /** Every byte string ever handed to upload(): what the "network" saw. */
  uploaded: Uint8Array[] = [];
  calls: string[] = [];
  /** What the server shows as its host key, one per call (the last one repeats). */
  shows: string[] = [];
  corruptUploads = false;
  corruptDownloads = false;
  constructor(public hostKeyLine: string) { this.shows = [hostKeyLine]; }
  private sha(b: Uint8Array) { return createHash('sha256').update(b).digest('hex'); }
  async hostKey() { this.calls.push('hostKey'); const k = this.shows.length > 1 ? this.shows.shift()! : this.shows[0]; return k; }
  async upload(name: string, data: Uint8Array) {
    this.calls.push(`upload ${name}`);
    this.uploaded.push(new Uint8Array(data));
    const stored = new Uint8Array(data);
    if (this.corruptUploads && stored.length) stored[stored.length - 1] ^= 0xff;
    this.files.set(name, stored);
  }
  async sha256(name: string) { this.calls.push(`sha256 ${name}`); const f = this.files.get(name); if (!f) throw new Error('no such file'); return this.sha(f); }
  async rename(from: string, to: string) { this.calls.push(`rename ${from}`); const f = this.files.get(from); if (!f) throw new Error('no such file'); this.files.delete(from); this.files.set(to, f); }
  async remove(name: string) { this.calls.push(`remove ${name}`); this.files.delete(name); }
  async list(): Promise<RemoteFile[]> { return [...this.files].filter(([n]) => !n.endsWith('.part')).map(([name, b]) => ({ name, bytes: b.length })).sort((a, b) => (a.name < b.name ? -1 : 1)); }
  async download(name: string) {
    this.calls.push(`download ${name}`);
    const f = this.files.get(name); if (!f) throw new Error('no such file');
    const c = new Uint8Array(f); if (this.corruptDownloads) c[c.length - 1] ^= 0xff; return c;
  }
}

/** Keys with the shape ssh-keygen makes, unique per call. */
export const fakeKeygen: KeyGen = async (_dir, comment) => {
  const b64 = (n: number) => randomBytes(n).toString('base64');
  return { privateKey: `-----BEGIN OPENSSH PRIVATE KEY-----\n${b64(60)}\n${b64(60)}\n-----END OPENSSH PRIVATE KEY-----\n`, publicKey: `ssh-ed25519 ${b64(32)} ${comment}` };
};

export interface ScriptedInput extends Input { prompts: string[] }
/** The keyboard: secrets and lines given in order. Running out is an error (a command that asks more than expected). */
export function scriptedInput(secrets: Buffer[], lines: string[]): ScriptedInput {
  const prompts: string[] = [];
  return {
    prompts,
    async secret(p) { prompts.push(p); const s = secrets.shift(); if (!s) throw new Error('asked for a secret nobody typed'); return s; },
    async line(p) { prompts.push(p); const l = lines.shift(); if (l === undefined) throw new Error('asked for a line nobody typed'); return l; },
  };
}
