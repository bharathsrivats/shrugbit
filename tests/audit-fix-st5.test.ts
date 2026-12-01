// Audit 2026-11-19, ST-5: the forms that take a passphrase, the setup code, the panic code, a chest value or a backup passphrase had no
// method, so if the page script did not run the browser sent them as GET: the secret went into the address, the browser history and the
// proxy's access log. Each now says method="post"; the server answers such a post with a refusal and logs nothing of it.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { cleanup, CODE_HASH, hosted, listen, req, tempDir } from './helpers/fix-hosted.js';

afterAll(cleanup);
const UI = path.resolve(import.meta.dirname, '../src/ui');

describe('ST-5: forms that hold a secret post it in the body', () => {
  it('every form in the page sources that holds a named password field, or the panic code, says method="post"', () => {
    let checked = 0;
    for (const f of fs.readdirSync(UI).filter(n => n.endsWith('.ts'))) {
      const src = fs.readFileSync(path.join(UI, f), 'utf8');
      for (const m of src.matchAll(/<form\b[^>]*>([\s\S]*?)<\/form>/g)) {
        const inner = m[1];
        const secret = /<input\b(?=[^>]*type="password")(?=[^>]*\bname=)[^>]*>/.test(inner) || /name="code"/.test(inner);
        if (!secret) continue;
        checked++;
        expect(m[0].slice(0, m[0].indexOf('>') + 1), `${f}`).toMatch(/method="post"/);
      }
    }
    expect(checked, 'setup, unlock, panic, sign-in, chest add, two backup forms, app consent').toBeGreaterThanOrEqual(8);
  });

  it('the setup, sign-in and panic pages a hosted server serves', async () => {
    const root = path.join(tempDir('st5'), 'vault');
    const port = await listen(root, { publicUrl: 'https://vault.example.test', setupCodeSha256: CODE_HASH });
    const setup = await req(port, 'GET', '/setup');
    const set = await hosted('st5-set');
    const pages = [['setup', setup], ['login', await req(set.port, 'GET', '/login')], ['panic', await req(set.port, 'GET', '/panic')]] as const;
    for (const [name, r] of pages) {
      expect(r.status, name).toBe(200);
      const forms = r.text.match(/<form\b[^>]*>/gi) ?? [];
      expect(forms.length, name).toBeGreaterThan(0);
      for (const t of forms) expect(t, name).toMatch(/method="post"/i);
    }
    // What the browser sends when the script did not run: a form post to the same page. Refused; nothing opened; no secret in any address.
    const posted = await req(set.port, 'POST', '/login', { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: undefined });
    expect(posted.status).toBeGreaterThanOrEqual(400);
  }, 60_000);
});
