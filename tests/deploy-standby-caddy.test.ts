// AUD21-25 (army round 1, 2026-11-21): the standby server's Caddy kept its admin interface on (localhost:2019 by default). With host
// networking it sits beside the standby process, so anything local that can reach that port could rewrite Caddy's routing (send the
// standby address elsewhere, drop HTTPS). The config is read once from the file; nothing needs the admin interface, so it is off.
// Checked on the deploy files as shipped.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const read = (p: string) => fs.readFileSync(path.resolve(import.meta.dirname, '..', p), 'utf8');
/** The Caddyfile without comments, as Caddy reads it (a # starts a comment at the start of a line or after a space). */
const code = (text: string) => text.split('\n').map(l => l.replace(/(^|\s)#.*$/, '')).join('\n').trim();

describe('the standby server\'s Caddy has no admin interface (AUD21-25)', () => {
  it('the Caddyfile opens with a global options block that turns the admin interface off', () => {
    const c = code(read('deploy/standby/Caddyfile'));
    const m = /^\{([^{}]*)\}/.exec(c);
    expect(m, 'a global options block must come first').not.toBeNull();
    const opts = m![1].split('\n').map(l => l.trim()).filter(Boolean);
    expect(opts).toContain('admin off');
    // Nowhere else is an admin address given.
    expect(c.slice(m![0].length)).not.toMatch(/^\s*admin\b/m);
    // The control: the site block that serves the standby copy is still there, after it.
    expect(c.slice(m![0].length)).toMatch(/\{\$SHRUGBIT_DOMAIN\}\s*\{[\s\S]*reverse_proxy 127\.0\.0\.1:3459/);
  });
  it('the compose file starts Caddy from that file, with nothing that brings an admin interface back', () => {
    const compose = read('deploy/standby/docker-compose.yml');
    const caddy = compose.slice(compose.indexOf('\n  caddy:'), compose.indexOf('\nvolumes:'));
    expect(caddy).toMatch(/\.\/Caddyfile:\/etc\/caddy\/Caddyfile:ro/);
    expect(caddy).not.toMatch(/--resume|CADDY_ADMIN|command:/);
  });
});
