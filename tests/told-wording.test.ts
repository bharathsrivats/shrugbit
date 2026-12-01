// R4-TOLD-2 (army round 4): sentences that promised more than the code keeps. "Private notes never leave this device." is not true of
// a sealed backup the person sends; the locked page on the internet side said no app can read anything, while a standby app reads the
// copy on the person's own server (elsewhere). Each sentence now says what it covers. The internet-side page says "here" and does not
// name standby, so a stranger who reaches it does not learn that this person runs a standby server.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { createUiServer } from '../src/server.js';
import { renderPublicClosed } from '../src/ui/phone.js';

const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });

describe('what the pages promise says what it covers (R4-TOLD-2)', () => {
  it('the Notes page: private notes never leave this device, except in a sealed backup you send', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-told-words-'));
    try {
      addItem({ kind: 'note', text: 'A note.', share: 'personal' }, root);
      const port = await freePort();
      const ui = createUiServer({ port, mcpPort: await freePort(), root });
      await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
      try {
        const page = await (await fetch(`http://127.0.0.1:${port}/me`, { headers: { Accept: 'text/html' } })).text();
        expect(page).toContain('Private notes never leave this device, except in a sealed backup you send.');
        expect(page).toContain('never leaves this device, except in a sealed backup you send; used only by the local model.');
        expect(page).not.toMatch(/never leaves? this device[.;]/);
      } finally { ui.close(); }
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
  it('the locked page on the internet side says "here", and names no standby server', () => {
    const p = renderPublicClosed('locked', 'n');
    expect(p).toContain('so no app can connect or read anything here.');
    expect(p).not.toMatch(/[Ss]tandby/);
  });
});
