/**
 * Registrations at the phone door that store nothing (night audit A-3, 2026-11-28).
 *
 * Before: /oauth/register on the phone door wrote every registration to the sign-in file and counted 30 an hour for everyone
 * together (Tailscale delivers every caller from this Mac, so callers cannot be told apart). A stranger who knew the address could
 * spend the 30 inside the person's 15-minute window, and the person's own app was then refused for an hour.
 *
 * Now: the door answers a registration with a client id that carries the app's name and return addresses, signed (HMAC-SHA256) with
 * the open window's own key (window.ts registrationKey). Nothing is written and nothing is counted per app, so there is no count for a
 * stranger to fill. The id is checked again at every later step against the same key; when the window ends the key is gone and every
 * id it signed is refused. The client is written to the sign-in file only at a successful /oauth/authorize/decide, after the pairing
 * code and the passphrase or Face ID.
 *
 * Form: `p.<window id>.<payload>.<mac>`, payload = base64url(JSON [name, redirect addresses, name had marks]).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { readRegistration, type OAuthClient } from '../connect/oauth.js';

export const STATELESS_PREFIX = 'p.';
/** The longest client id the door makes: an app with return addresses longer than this registers on the Mac instead. */
export const STATELESS_ID_MAX = 2048;

type Key = { id: string; secret: Buffer };

const mac = (key: Key, payload: string) => createHmac('sha256', key.secret).update(`shrugbit-phone-client-v1\0${key.id}\0${payload}`).digest();

export const isStatelessId = (clientId: string): boolean => clientId.startsWith(STATELESS_PREFIX);

/** A signed client id for this registration, checked exactly as a stored registration is (readRegistration); throws OAuthError. */
export function issueStatelessClient(body: Record<string, unknown>, key: Key, now: number): OAuthClient | 'too-large' {
  const r = readRegistration(body);
  const payload = Buffer.from(JSON.stringify([r.client_name, r.redirect_uris, r.name_marks ? 1 : 0]), 'utf8').toString('base64url');
  const clientId = `${STATELESS_PREFIX}${key.id}.${payload}.${mac(key, payload).toString('base64url')}`;
  if (clientId.length > STATELESS_ID_MAX) return 'too-large';
  return { client_id: clientId, ...r, created: new Date(now).toISOString(), kind: 'dcr' };
}

/** The client a signed id stands for, only while the window that signed it is open (key given); null for anything else. */
export function resolveStatelessClient(clientId: string, key: Key | null, now: number): OAuthClient | null {
  if (!key || typeof clientId !== 'string' || clientId.length > STATELESS_ID_MAX || !isStatelessId(clientId)) return null;
  const parts = clientId.slice(STATELESS_PREFIX.length).split('.');
  if (parts.length !== 3) return null;
  const [wid, payload, sig] = parts;
  if (wid !== key.id || !/^[A-Za-z0-9_-]+$/.test(payload) || !/^[A-Za-z0-9_-]{43}$/.test(sig)) return null;
  const want = mac(key, payload);
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const j: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!Array.isArray(j) || j.length !== 3 || typeof j[0] !== 'string' || !Array.isArray(j[1]) || !j[1].every(x => typeof x === 'string')) return null;
    // Checked again as a registration: the signature already vouches for it, and this keeps one set of rules.
    const r = readRegistration({ client_name: j[0], redirect_uris: j[1] });
    return { client_id: clientId, client_name: r.client_name, redirect_uris: r.redirect_uris, created: new Date(now).toISOString(), kind: 'dcr', ...(j[2] === 1 ? { name_marks: true } : {}) };
  } catch { return null; }
}
