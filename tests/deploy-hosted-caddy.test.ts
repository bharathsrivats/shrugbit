// AUD21-26 (army round 1, 2026-11-21): the hosted tier's Caddy kept its admin interface on (localhost:2019 by default), the same
// pattern as the standby server's (AUD21-25, tests/deploy-standby-caddy.test.ts). With host networking it sits beside the vault, so
// anything local that can reach that port could rewrite Caddy's routing. Nothing needs it (the file is read once at start).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const read = (p: string) => fs.readFileSync(path.resolve(import.meta.dirname, '..', p), 'utf8');
/** The Caddyfile without comments, as Caddy reads it (a # starts a comment at the start of a line or after a space). */
const code = (text: string) => text.split('\n').map(l => l.replace(/(^|\s)#.*$/, '')).join('\n').trim();

describe('the hosted tier\'s Caddy has no admin interface (AUD21-26)', () => {
  it('the Caddyfile opens with a global options block that turns the admin interface off', () => {
    const c = code(read('deploy/Caddyfile'));
    const m = /^\{([^{}]*)\}/.exec(c);
    expect(m, 'a global options block must come first').not.toBeNull();
    expect(m![1].split('\n').map(l => l.trim()).filter(Boolean)).toContain('admin off');
    expect(c.slice(m![0].length)).not.toMatch(/^\s*admin\b/m);
    // The control: the site block that serves the vault is still there, with the MCP and page upstreams.
    expect(c.slice(m![0].length)).toMatch(/\{\$SHRUGBIT_DOMAIN\}\s*\{[\s\S]*reverse_proxy 127\.0\.0\.1:3457[\s\S]*reverse_proxy 127\.0\.0\.1:3456/);
  });
  it('the compose file starts Caddy from that file, with nothing that brings an admin interface back', () => {
    const compose = read('deploy/docker-compose.yml');
    const caddy = compose.slice(compose.indexOf('\n  caddy:'), compose.indexOf('\nvolumes:'));
    expect(caddy).toMatch(/\.\/Caddyfile:\/etc\/caddy\/Caddyfile:ro/);
    expect(caddy).not.toMatch(/--resume|CADDY_ADMIN|command:/);
  });
});
