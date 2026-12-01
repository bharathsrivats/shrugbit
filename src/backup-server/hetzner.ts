/**
 * The Hetzner Cloud API, the one outside address `shrugbit backup-server` ever talks to besides the person's own server
 * (2026-11-20, `docs/DECISIONS.md` D-BYO). Used only while the person runs a `backup-server` command: nothing here starts by itself.
 *
 * The token comes in as bytes (a Buffer the caller zeroes after use). It is never an argument, never read from the environment and never
 * written anywhere; the only copy that is not zeroed is the short-lived header text the HTTP library needs for one request (JavaScript
 * cannot erase a string, and `docs/SECURITY.md` control 221 says so). Every error text has the token cut out of it before it is shown.
 *
 * Only two base addresses are accepted: Hetzner's own, and a loopback address (a fake API in tests). Redirects are refused, so the token
 * can never be sent on to another host.
 */
export const HETZNER_API = 'https://api.hetzner.cloud/v1';

export class HetznerError extends Error {
  constructor(message: string, readonly status?: number) { super(message); this.name = 'HetznerError'; }
}

export interface Offer {
  typeName: string;
  cores: number;
  memoryGb: number;
  diskGb: number;
  location: string;
  datacenter: string;
  currency: string;
  /** Prices the API gave, gross (with tax), per month. `ipv4` is null when the API's price list did not name one. */
  monthlyServer: number;
  monthlyIpv4: number | null;
}
export interface ServerInfo { id: number; name: string; status: string; ip: string | null }

interface Price { net?: string; gross?: string }
interface LocPrice { location: string; price_monthly?: Price }

const LOOPBACK = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/[A-Za-z0-9/_-]*)?$/;
/** Where the token may be sent: Hetzner, or this computer (tests). Anything else is refused before a byte is sent. */
export function checkBase(base: string): string {
  if (base === HETZNER_API) return base;
  if (LOOPBACK.test(base)) return base.replace(/\/$/, '');
  throw new HetznerError('The token may only be sent to Hetzner. Nothing was sent.');
}

const money = (p?: Price): number | null => { const n = Number(p?.gross); return Number.isFinite(n) && p?.gross !== undefined ? n : null; };

export class Hetzner {
  private base: string;
  private doFetch: typeof fetch;
  private timeoutMs: number;
  constructor(private token: Buffer, opts: { baseUrl?: string; fetch?: typeof fetch; timeoutMs?: number } = {}) {
    this.base = checkBase(opts.baseUrl ?? HETZNER_API);
    this.doFetch = opts.fetch ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 30_000;
  }

  private redact(text: string): string {
    const t = this.token.toString('latin1');
    return t.length >= 8 ? text.split(t).join('[token]') : text;
  }

  private async call(method: string, path: string, body?: unknown): Promise<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
    if (!this.token.length || this.token.every(b => b === 0)) throw new HetznerError('The token was already cleared from memory. Run the command again.');
    let res: Response;
    try {
      res = await this.doFetch(`${this.base}${path}`, {
        method, redirect: 'error', signal: AbortSignal.timeout(this.timeoutMs),
        headers: { Authorization: `Bearer ${this.token.toString('latin1')}`, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (e) {
      throw new HetznerError(this.redact(`Could not reach Hetzner (${(e as Error).name === 'TimeoutError' ? 'no answer in time' : 'network problem'}). Nothing was changed on your account by this step.`));
    }
    const text = await res.text();
    let json: any = null; // eslint-disable-line @typescript-eslint/no-explicit-any
    try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) throw new HetznerError('Hetzner did not accept the token. It must be a Cloud API token with Read & Write permission, made in the project you want the server in.', res.status);
      const why = typeof json?.error?.message === 'string' ? json.error.message : `answer ${res.status}`;
      throw new HetznerError(this.redact(`Hetzner refused: ${why.slice(0, 200)}`), res.status);
    }
    return json;
  }

  async currency(): Promise<string | null> {
    const j = await this.call('GET', '/pricing');
    return typeof j?.pricing?.currency === 'string' ? j.pricing.currency : null;
  }

  /** The cheapest server type that can be created in some location right now, with the prices the API reports (never assumed). */
  async cheapestOffer(location?: string): Promise<Offer> {
    const pricing = await this.call('GET', '/pricing');
    const currency: string | null = typeof pricing?.pricing?.currency === 'string' ? pricing.pricing.currency : null;
    if (!currency) throw new HetznerError('Hetzner did not say which currency its prices are in, so no price can be shown. Nothing was created.');
    const types: any[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
    for (let page = 1; page <= 5; page++) {
      const j = await this.call('GET', `/server_types?per_page=50&page=${page}`);
      types.push(...(j?.server_types ?? []));
      if (!j?.meta?.pagination?.next_page) break;
    }
    const dcs: any[] = (await this.call('GET', '/datacenters?per_page=50'))?.datacenters ?? []; // eslint-disable-line @typescript-eslint/no-explicit-any
    const ipv4: LocPrice[] = (pricing.pricing.primary_ips ?? []).find((p: { type?: string }) => p.type === 'ipv4')?.prices ?? [];
    let best: Offer | null = null;
    for (const dc of dcs) {
      const loc: string | undefined = dc?.location?.name;
      if (!loc || (location && loc !== location)) continue;
      const avail: number[] = dc?.server_types?.available ?? [];
      for (const t of types) {
        if (!avail.includes(t.id) || t.deprecated === true || t.deprecation) continue;
        const price = money((t.prices as LocPrice[] | undefined)?.find(p => p.location === loc)?.price_monthly);
        if (price === null) continue;
        const ip = money(ipv4.find(p => p.location === loc)?.price_monthly);
        const total = price + (ip ?? 0);
        const cur = best ? best.monthlyServer + (best.monthlyIpv4 ?? 0) : Infinity;
        if (total < cur || (total === cur && best && t.disk < best.diskGb)) {
          best = { typeName: t.name, cores: t.cores, memoryGb: t.memory, diskGb: t.disk, location: loc, datacenter: dc.name, currency, monthlyServer: price, monthlyIpv4: ip };
        }
      }
    }
    if (!best) throw new HetznerError(location ? `Hetzner has no server it can create in ${location} right now. Nothing was created.` : 'Hetzner lists no server it can create right now. Nothing was created.');
    return best;
  }

  async createSshKey(name: string, publicKey: string): Promise<number> {
    const j = await this.call('POST', '/ssh_keys', { name, public_key: publicKey, labels: { shrugbit: 'backup-server' } });
    const id = j?.ssh_key?.id;
    if (!Number.isSafeInteger(id)) throw new HetznerError('Hetzner answered without the key number. Nothing more was created.');
    return id;
  }

  async createServer(o: { name: string; typeName: string; location: string; sshKeyId: number; userData: string }): Promise<ServerInfo> {
    const j = await this.call('POST', '/servers', {
      name: o.name, server_type: o.typeName, location: o.location, image: 'ubuntu-24.04', ssh_keys: [o.sshKeyId], user_data: o.userData,
      start_after_create: true, public_net: { enable_ipv4: true, enable_ipv6: false }, labels: { shrugbit: 'backup-server' },
    });
    // The answer may carry a root password; it is not read, kept or shown. The server takes only the key (no password login at all).
    return this.info(j?.server);
  }

  async getServer(id: number): Promise<ServerInfo> { return this.info((await this.call('GET', `/servers/${id}`))?.server); }
  async deleteServer(id: number): Promise<void> { await this.call('DELETE', `/servers/${id}`); }
  async deleteSshKey(id: number): Promise<void> { await this.call('DELETE', `/ssh_keys/${id}`); }

  private info(s: any): ServerInfo { // eslint-disable-line @typescript-eslint/no-explicit-any
    if (!s || !Number.isSafeInteger(s.id)) throw new HetznerError('Hetzner answered without the server. Check the Cloud Console for a server called shrugbit-vault-... and delete it if it is there.');
    const ip = s.public_net?.ipv4?.ip;
    return { id: s.id, name: String(s.name), status: String(s.status), ip: typeof ip === 'string' ? ip : null };
  }
}
