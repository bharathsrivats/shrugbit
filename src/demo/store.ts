/**
 * Two pretend shops that use Verify, for the demo. They run on their own ports, keep their own keys,
 * trust the simulated issuers, and check every proof with the app-side SDK (src/verify/protocol.ts).
 * They never receive a value from Shrugbit, only proofs, and they show exactly what they learned.
 *
 * A shop that sells things (Maple & Pine) also has a demo checkout (2026-10-28) that takes a reward code from the Wishlist
 * page: the seller's own discount for a demand signal. It checks the code against its own keys (in this demo the demand board
 * keeps the simulated sellers' keys and lists the public halves), refuses a code that is used, expired, another shop's or not
 * signed by it, and takes the discount off a made-up order. Nothing is paid, and the page says so.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { writeFileAtomic } from '../secure/vault-fs.js';
import { ageAtLeast, createRequest, newAppKey, requestHash as reqHashOf, verifyResponse, type Statement, type VerifyRequest, type VerifyResponse, type CheckResult } from '../verify/protocol.js';
import { demoIssuersPublic } from '../verify/holder.js';
import { esc } from '../ui/layout.js';
import { checkCode, discountCents, type SellerKey } from '../demand/checkout.js';
import { cartNonce, cartRequest, checkCart } from '../verify/deals.js';

interface Shop {
  port: number;
  name: string;
  tagline: string;
  /** `age`: asked at the moment of the request, as "born on or before this day that many years ago". */
  products: Array<{ name: string; price: number; member?: number; note: string; ask?: { label: string; statements: Statement[]; age?: number; cartTotal?: number; purpose: string } }>;
}


export const SHOPS: Shop[] = [
  {
    port: 3470, name: 'Maple & Pine', tagline: 'Furniture that asks for proof, not for your data.',
    products: [
      { name: 'Oak standing desk', price: 640, member: 549, note: 'Member price for shoppers who can show a budget of at least $500 and live in the US or Canada.',
        ask: { label: 'See member prices', statements: [{ type: 'atLeast', attr: 'budget_usd', min: 500 }, { type: 'inSet', attr: 'region', set: ['US', 'CA'] }], purpose: 'Show member prices for desks' } },
      { name: 'Whiskey decanter set', price: 89, note: 'Sold to adults 21 and over only.',
        ask: { label: 'Prove I am 21 or older', statements: [], age: 21, purpose: 'Age check for an age-restricted item' } },
      { name: '0% financing for 12 months', price: 0, note: 'For orders over $1,500, when your bank balance is at least $2,000.',
        ask: { label: 'Apply with a proof', statements: [{ type: 'atLeast', attr: 'balance_usd', min: 2000 }], purpose: 'Financing eligibility' } },
      { name: 'Your account', price: 0, note: 'Sign in with a private name that only this shop sees.',
        ask: { label: 'Sign in with Shrugbit', statements: [{ type: 'signin' }], purpose: 'Sign in' } },
      { name: 'Reading chair, senior price', price: 320, member: 272, note: '15% off for shoppers 65 or older. The shop learns yes or no, never a birth date.',
        ask: { label: 'Prove I am 65 or older', statements: [], age: 65, purpose: 'Senior price' } },
      { name: 'Linen curtains', price: 180, note: 'For an AI agent buying for someone: a proof that this exact order fits the budget, and nothing about how much more there is.',
        ask: { label: 'Prove this order fits', statements: [], cartTotal: 180, purpose: 'Order fits the budget' } },
    ],
  },
  {
    port: 3471, name: 'Night Owl Books', tagline: 'A second shop, to show that two shops cannot tell you are the same person.',
    products: [
      { name: 'Your account', price: 0, note: 'Sign in with a private name that only this shop sees.',
        ask: { label: 'Sign in with Shrugbit', statements: [{ type: 'signin' }], purpose: 'Sign in' } },
    ],
  },
];

interface ShopState { key: { secretKeyHex: string; publicKeyHex: string }; issued: Map<string, VerifyRequest>; orders: Map<string, Order>; orderOfNonce: Map<string, string>; /** The saved orders or used proofs could not be read: this shop checks no proof (a used one must not pass again). */ broken: boolean; seen: { nonces: Set<string>; commitments: Set<string> }; results: Array<{ at: string; pseudonym: string | null; check: CheckResult; ms: number; raw: VerifyResponse }> }

/**
 * An order in a shopper's cart (PER-15, 2026-11-23: the triage found the order-bound step, `checkCart` in src/verify/deals.ts, called by no
 * shipped verifier; the shop's callback checked any proof it had asked for, on its own, with a seen set kept in memory only). The order's hash is made
 * from its cart (item, total, a fresh order id); the proof's nonce is made from that hash (cartNonce), and the callback address names the order, so
 * the shop checks the proof against the order the shopper is paying for, not just against a question it once asked.
 */
interface Order { orderId: string; item: string; totalUsd: number; request: VerifyRequest }
const cartHash = (o: { item: string; totalUsd: number; orderId: string }): string => createHash('sha256').update(JSON.stringify({ item: o.item, total: o.totalUsd, order: o.orderId })).digest('hex');
/** The shop's orders and the nonces and commitments of every proof it accepted, kept on disk so a proof cannot be used again after a restart. */
const cartFile = (dir: string, port: number) => path.join(dir, `shop-${port}-orders.json`);
interface CartDisk { orders: Order[]; nonces: string[]; commitments: string[] }
/**
 * Only a missing file is an empty one; a file that cannot be read, or that is anything but a regular file (a link to another file, a folder), means this
 * shop checks no proof. The file holds each order's item, total and full signed request (made-up demo data; no secret key), and the nonce and commitment
 * of every proof the shop accepted.
 */
function loadCarts(dir: string, port: number): CartDisk | null {
  let raw: string;
  try { if (!fs.lstatSync(cartFile(dir, port)).isFile()) return null; } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? { orders: [], nonces: [], commitments: [] } : null; }
  try { raw = fs.readFileSync(cartFile(dir, port), 'utf8'); } catch { return null; }
  try {
    const j = JSON.parse(raw) as CartDisk;
    const strings = (x: unknown) => Array.isArray(x) && x.every(v => typeof v === 'string');
    if (!j || !Array.isArray(j.orders) || !strings(j.nonces) || !strings(j.commitments)) return null;
    if (!j.orders.every(o => o && typeof o.orderId === 'string' && typeof o.item === 'string' && Number.isFinite(o.totalUsd) && o.request && typeof o.request.nonce === 'string')) return null;
    return j;
  } catch { return null; }
}
const saveCarts = (dir: string, port: number, st: ShopState): void => writeFileAtomic(cartFile(dir, port), JSON.stringify({ orders: [...st.orders.values()], nonces: [...st.seen.nonces], commitments: [...st.seen.commitments] } satisfies CartDisk));

/** A reward code this shop took: the code's own parts and the made-up order. Nothing about who used it: the shop never knew. */
interface Spent { at: string; tier: string; kind: string; value: number; cap: number; expires: string; sig: string; item: string; orderCents: number; discountCents: number }

/** The serials this shop has taken, kept on disk so a code cannot be used again after a restart. */
/** Per seller, not per address: a seller's checkouts share one list, so a code works at one of them, once (2026-10-30, red team). */
const spentFile = (dir: string, seller: string) => path.join(dir, `seller-${seller.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-spent.json`);
/** Only a missing list is an empty one. A list it cannot read means this shop checks no code: a used one must not pass again. */
function loadSpent(dir: string, seller: string): Record<string, Spent> | null {
  let raw: string;
  try { raw = fs.readFileSync(spentFile(dir, seller), 'utf8'); } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? {} : null; }
  try { const j = JSON.parse(raw) as Record<string, Spent>; return j && typeof j === 'object' && !Array.isArray(j) ? j : null; } catch { return null; }
}
const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

function loadKey(dir: string, port: number): ShopState['key'] {
  const file = path.join(dir, `shop-${port}.json`);
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch {
    const k = newAppKey();
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileAtomic(file, JSON.stringify(k));
    return k;
  }
}

const CSS = `body{font-family:-apple-system,system-ui,sans-serif;max-width:760px;margin:0 auto;padding:1.2rem;background:#fbf8f3;color:#2b2118;line-height:1.5}
h1{font-family:Georgia,serif;margin:.2rem 0}.card{background:#fff;border:1px solid #e8dfd3;border-radius:10px;padding:1rem;margin:.8rem 0}
button,.btn{font:inherit;font-weight:600;background:#6b4f2a;color:#fff;border:0;border-radius:6px;padding:.45rem .9rem;cursor:pointer;text-decoration:none;display:inline-block}
.muted{color:#8a7a68;font-size:.85rem}.ok{color:#1e7a3c;font-weight:700}.bad{color:#b3261e;font-weight:700}code{font-size:.8rem;word-break:break-all}
table{border-collapse:collapse;width:100%;font-size:.9rem}td,th{border-bottom:1px solid #eee;padding:.35rem;text-align:left}`;

function page(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${CSS}</style></head><body>${body}</body></html>`;
}

/**
 * `ports` puts the shops elsewhere than 3470 and 3471 (tests, or a second demo beside a running one). `boardUrl`: the demand
 * board that keeps the simulated sellers' public keys (default SHRUGBIT_DEMAND_BOARD, else the demo board's address).
 */
export function startShops(opts: { shrugbitUrl?: string; dir: string; host?: string; ports?: number[]; boardUrl?: string }): http.Server[] {
  const shrugbit = (opts.shrugbitUrl ?? 'http://localhost:3456').replace(/\/+$/, '');
  const boardUrl = (opts.boardUrl ?? process.env.SHRUGBIT_DEMAND_BOARD ?? 'http://127.0.0.1:3472').replace(/\/+$/, '');
  return SHOPS.map((shop, n) => {
    const port = opts.ports?.[n] ?? shop.port;
    const origin = `http://127.0.0.1:${port}`;
    const st: ShopState = { key: loadKey(opts.dir, port), issued: new Map(), orders: new Map(), orderOfNonce: new Map(), broken: false, seen: { nonces: new Set(), commitments: new Set() }, results: [] };
    const saved = loadCarts(opts.dir, port);
    if (!saved) st.broken = true;
    else {
      for (const o of saved.orders) { st.orders.set(o.orderId, o); st.orderOfNonce.set(o.request.nonce, o.orderId); st.issued.set(o.request.nonce, o.request); }
      for (const n of saved.nonces) st.seen.nonces.add(n);
      for (const c of saved.commitments) st.seen.commitments.add(c);
    }
    const sells = shop.products.filter(p => p.price > 0);
    let keys: SellerKey[] | null = null;
    const fetchKeys = async (): Promise<SellerKey[]> => {
      const r = await fetch(`${boardUrl}/rewards/keys?seller=${encodeURIComponent(shop.name)}`, { signal: AbortSignal.timeout(5000) });
      if (!r.ok) throw new Error(`the key list answered ${r.status}`);
      const list = (await r.json()) as SellerKey[];
      keys = Array.isArray(list) ? list : [];
      return keys;
    };
    /**
     * This seller's public keys. Kept fresh every five minutes, apart from any checkout: in this demo the board keeps the sellers'
     * keys, and a list fetched at checkout would tell it when codes are used. Asked at once only for a code whose key is new.
     */
    const sellerKeys = async (fresh: boolean): Promise<SellerKey[]> => (!fresh && keys ? keys : fetchKeys());
    const checkoutPage = (body: string, spent = loadSpent(opts.dir, shop.name) ?? {}) => page(`${shop.name}: checkout`, `<h1>${esc(shop.name)}</h1>${body}
      <div class="card"><h2 style="margin:0">Reward codes taken here</h2>${Object.keys(spent).length ? `<table><tr><th>When (UTC)</th><th>Code</th><th>Off</th></tr>${Object.entries(spent).slice(-10).reverse().map(([serial, x]) => `<tr><td>${esc(x.at.slice(0, 10))} ${esc(x.at.slice(11, 19))}</td><td><code>${esc(serial.slice(0, 8))}</code></td><td>${money(x.discountCents)}</td></tr>`).join('')}</table>` : '<p class="muted">None yet.</p>'}
      <p class="muted">This is all the shop keeps of a code: its parts and the order. It cannot tell which demand signal, which claim or which person a code came from.</p></div>
      <p><a class="btn" href="/">Back to the shop</a></p>`);
    const orderForm = (i = 0, note = '') => `<div class="card"><h2 style="margin:0">Checkout <span class="muted">(demo)</span></h2>
      <p class="muted">A made-up order: nothing is paid here. This demo checkout only shows what a reward code takes off.</p>${note}
      <form method="post" action="/checkout"><p><label>Item <select name="i">${sells.map((p, k) => `<option value="${k}"${k === i ? ' selected' : ''}>${esc(p.name)}, $${p.price}</option>`).join('')}</select></label></p>
      <p><label for="code">Reward code from Shrugbit</label><br><textarea id="code" name="code" rows="4" cols="60" placeholder="SBR1-..." spellcheck="false"></textarea></p>
      <button>Apply the code</button></form>
      <p class="muted">A code works once, at the shop it names, until its date. ${esc(shop.name)} checks the signature with its own key.</p></div>`;
    const server = http.createServer((req, res) => {
      const url = new URL(req.url ?? '/', origin);
      const send = (html: string, status = 200) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' " + shrugbit + "; frame-ancestors 'none'" }); res.end(html); };
      if (req.method === 'GET' && url.pathname === '/') {
        const items = shop.products.map((p, i) => `<div class="card"><h2 style="margin:0">${esc(p.name)}${p.price ? ` <span class="muted">$${p.price}${p.member ? `, members $${p.member}` : ''}</span>` : ''}</h2><p>${esc(p.note)}</p>
          ${p.ask ? `<form method="post" action="/ask"><input type="hidden" name="i" value="${i}"><button>${esc(p.ask.label)}</button></form>` : ''}</div>`).join('');
        const last = st.results.at(-1);
        return send(page(shop.name, `<h1>${esc(shop.name)}</h1><p class="muted">${esc(shop.tagline)} A demo shop: nothing is for sale.</p>${items}
          <div class="card"><h2 style="margin:0">What this shop knows about its visitors</h2>${st.results.length ? `<table><tr><th>When (UTC)</th><th>Private name</th><th>Learned</th></tr>${st.results.slice(-10).reverse().map(r => `<tr><td>${esc(r.at.slice(11, 19))}</td><td><code>${esc((r.pseudonym ?? '').slice(0, 16))}</code></td><td>${r.check.results.map(x => `${esc(x.text)}: ${x.ok ? 'yes' : 'no'}`).join('; ')}</td></tr>`).join('')}</table>` : '<p class="muted">Nothing yet.</p>'}
          <p class="muted">No names, emails, birth dates, balances or budgets: this shop never receives them.</p>${last ? `<form method="post" action="/replay"><button>Try to replay the last proof</button> <span class="muted">A replayed proof must be refused.</span></form>` : ''}</div>
          ${sells.length ? `<div class="card"><h2 style="margin:0">Checkout (demo)</h2><p>Have a reward code from the Wishlist page in Shrugbit? It takes ${esc(shop.name)}'s discount off a made-up order. Nothing is paid.</p><p><a class="btn" href="/checkout">Go to checkout</a></p></div>` : ''}`));
      }
      if (req.method === 'GET' && url.pathname === '/checkout' && sells.length) return send(checkoutPage(orderForm()));
      if (req.method === 'POST') {
        const chunks: Buffer[] = [];
        let size = 0;
        req.on('data', (c: Buffer) => { size += c.length; if (size < 2_000_000) chunks.push(c); });
        req.on('end', () => {
          const form = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
          if (url.pathname === '/ask') {
            const p = shop.products[Number(form.get('i'))];
            if (!p?.ask) return send(page('Error', '<p>Unknown item.</p>'), 400);
            const statements = p.ask.age ? [ageAtLeast(p.ask.age)] : p.ask.statements;
            // An order's proof is tied to that order: the order's hash makes the proof's nonce (src/verify/deals.ts).
            if (st.broken) return send(page('Error', '<p>This shop cannot read its list of orders and used proofs, so it checks none. Try again later.</p>'), 503);
            let order: Order | undefined;
            let request: VerifyRequest;
            if (p.ask.cartTotal) {
              // An order's proof is tied to that order: the order's hash makes the proof's nonce (src/verify/deals.ts), and the callback names the order.
              const orderId = randomBytes(16).toString('hex');
              const base = { item: p.name, totalUsd: p.ask.cartTotal, orderId };
              request = cartRequest({ rpId: origin, rpName: shop.name, secretKeyHex: st.key.secretKeyHex, totalUsd: base.totalUsd, checkoutHash: cartHash(base), callback: `${origin}/callback?order=${orderId}` });
              order = { ...base, request };
            } else request = createRequest({ rpId: origin, rpName: shop.name, secretKeyHex: st.key.secretKeyHex, statements, purpose: p.ask.purpose, callback: `${origin}/callback`, nonce: randomBytes(16).toString('hex') });
            st.issued.set(request.nonce, request);
            if (order) {
              st.orders.set(order.orderId, order); st.orderOfNonce.set(request.nonce, order.orderId);
              try { saveCarts(opts.dir, port, st); } catch { st.orders.delete(order.orderId); st.orderOfNonce.delete(request.nonce); st.issued.delete(request.nonce); return send(page('Error', '<p>The shop could not save the order. Nothing was asked.</p>'), 500); }
            }
            res.writeHead(303, { Location: `${shrugbit}/verify?req=${Buffer.from(JSON.stringify(request)).toString('base64url')}` });
            return res.end();
          }
          if (url.pathname === '/checkout' && sells.length) {
            void (async () => {
              const i = Math.max(0, Math.min(sells.length - 1, Number(form.get('i')) || 0));
              const item = sells[i];
              const orderCents = item.price * 100;
              const code = form.get('code') ?? '';
              const refused = (why: string, status = 400) => send(checkoutPage(orderForm(i, `<p class="bad">Code refused: ${esc(why)} Nothing was taken off.</p>`)), status);
              if (!code.trim()) return refused('there was no code.');
              let list: SellerKey[];
              try { list = await sellerKeys(false); } catch { return refused('the shop could not get its keys to check codes right now, so it checks none. Try again later.', 503); }
              // Read again at each check, in the same step as the write below: nothing else runs between them in this process.
              const spent = loadSpent(opts.dir, shop.name);
              if (!spent) return refused('the shop cannot read its list of used codes, so it checks none. Try again later.', 503);
              const spentNow = (serial: string) => !!spent[serial];
              let r = checkCode(code, { seller: shop.name, keys: list, spent: spentNow });
              if (!r.ok && r.reason === 'unknown') {
                // A reward posted since the keys were fetched: ask once more before saying no.
                try { list = await sellerKeys(true); } catch { return refused('the shop could not get its keys to check codes right now, so it checks none. Try again later.', 503); }
                r = checkCode(code, { seller: shop.name, keys: list, spent: spentNow });
              }
              if (!r.ok) return refused(r.why);
              // Checked and spent in one step: no other request runs in between, so a code can be taken once.
              const off = discountCents(r.coupon, orderCents);
              spent[r.coupon.serial] = { at: new Date().toISOString(), tier: r.tier, kind: r.coupon.kind, value: r.coupon.value, cap: r.coupon.cap, expires: r.coupon.expires, sig: r.coupon.sig, item: item.name, orderCents, discountCents: off };
              writeFileAtomic(spentFile(opts.dir, shop.name), JSON.stringify(spent));
              const what = r.coupon.kind === 'amount' ? `$${r.coupon.value} off` : `${r.coupon.value}% off (up to $${r.coupon.cap})`;
              return send(checkoutPage(`<div class="card"><h2 style="margin:0"><span class="ok">Code accepted</span>: ${esc(what)}</h2>
                <table><tr><td>${esc(item.name)}</td><td>${money(orderCents)}</td></tr><tr><td>Reward for a demand signal</td><td>-${money(off)}</td></tr><tr><th>Total</th><th>${money(orderCents - off)}</th></tr></table>
                <p><b>Nothing was paid: this is a demo checkout.</b> A real shop would take payment here, on its own site. Shrugbit took no part: it only kept the code for you.</p>
                <p class="muted">The code is now used: it will not work again.</p></div>`));
            })().catch(() => send(page('Error', '<p>The checkout could not finish. Nothing was taken off.</p>'), 500));
            return;
          }
          if (url.pathname === '/callback' || url.pathname === '/replay') {
            let response: VerifyResponse;
            let request: VerifyRequest | undefined;
            if (url.pathname === '/replay') {
              const last = st.results.at(-1);
              if (!last) return send(page('Nothing to replay', '<p>No proof yet.</p>'), 400);
              response = last.raw;
              request = [...st.issued.values()].find(r => reqHashOf(r) === response.requestHash);
            } else {
              try { response = JSON.parse(form.get('response') ?? 'null'); } catch { return send(page('Error', '<p>Unreadable response.</p>'), 400); }
              const claimed = (() => { try { return JSON.parse(form.get('request') ?? 'null') as VerifyRequest; } catch { return null; } })();
              // Only a request this shop issued counts; the copy posted back is used only to find it.
              request = claimed ? st.issued.get(claimed.nonce) : undefined;
            }
            if (!request) return send(page('Unknown request', '<p>This shop did not ask that question.</p>'), 400);
            if (st.broken) return send(page('Error', '<p>This shop cannot read its list of orders and used proofs, so it checks none. Try again later.</p>'), 503);
            // A request that belongs to an order is checked against the order the answer names (the callback address carries it), through checkCart:
            // a good proof of at least this total, for this very order, once. A named order that is not there, or none named, is refused.
            const ownOrder = st.orders.get(st.orderOfNonce.get(request.nonce) ?? '');
            let named: Order | undefined = ownOrder;
            if (ownOrder && url.pathname === '/callback') {
              named = st.orders.get(url.searchParams.get('order') ?? '');
              if (!named) return send(page('Unknown order', '<p>This answer does not name an order this shop has open.</p>'), 400);
            }
            const t0 = performance.now();
            // The verifier never throws, and a shop guards it anyway: a malformed answer must not end the process it shares.
            let check: ReturnType<typeof verifyResponse>;
            try {
              // A proof for another order is refused without being written down as used (it may still be the right proof for its own order).
              const bound = !!named && request.nonce === cartNonce(cartHash(named));
              check = named ? checkCart(response, request, { checkoutHash: cartHash(named), totalUsd: named.totalUsd, trustedIssuers: demoIssuersPublic(), seen: bound ? st.seen : { nonces: new Set<string>(), commitments: new Set<string>() } })
                : verifyResponse(response, request, { trustedIssuers: demoIssuersPublic(), seen: st.seen, acceptSelfAsserted: true });
            } catch { return send(page('Error', '<p>Unreadable response.</p>'), 400); }
            // An accepted proof's nonce is written down before the shop says yes, so a restart does not forget it: a proof counts once.
            if (check.ok) { try { saveCarts(opts.dir, port, st); } catch { return send(page('Error', '<p>The shop could not save the proof as used, so it takes none. Try again later.</p>'), 500); } }
            const ms = Math.round(performance.now() - t0);
            if (url.pathname === '/callback' && check.ok) st.results.push({ at: new Date().toISOString(), pseudonym: check.pseudonym, check, ms, raw: response });
            const rows = check.results.map(r => `<tr><td>${esc(r.text)}</td><td class="${r.ok ? 'ok' : 'bad'}">${r.ok ? 'yes' : 'not proven'}</td><td class="muted">${esc(r.why)}</td></tr>`).join('');
            return send(page(`${shop.name}: result`, `<h1>${esc(shop.name)}</h1>
              <div class="card"><h2 style="margin:0">${check.ok ? '<span class="ok">Verified</span>' : '<span class="bad">Refused</span>'}</h2>
              ${check.errors.length ? `<p class="bad">${esc(check.errors.join('; '))}</p>` : ''}
              <table><tr><th>Question</th><th>Answer</th><th>How we know</th></tr>${rows}</table>
              ${check.pseudonym ? `<p class="muted">Your private name at this shop: <code>${esc(check.pseudonym.slice(0, 24))}</code>. Another shop sees a different one.</p>` : ''}
              <p class="muted">Proof size ${check.bytes.toLocaleString('en-US')} bytes, checked in ${ms} ms.</p></div>
              <div class="card"><h2 style="margin:0">What we did not learn</h2><p>Your exact budget, balance, birth date or region; your name, email or address. We never received them.</p></div>
              <p><a class="btn" href="/">Back to the shop</a></p>`));
          }
          send(page('Not found', '<p>Not found.</p>'), 404);
        });
        return;
      }
      send(page('Not found', '<p>Not found.</p>'), 404);
    });
    server.listen(port, opts.host ?? '127.0.0.1');
    if (sells.length) {
      const refresh = () => { fetchKeys().catch(() => undefined); };
      refresh();
      const t = setInterval(refresh, 5 * 60_000);
      t.unref();
      server.on('close', () => clearInterval(t));
    }
    return server;
  });
}

