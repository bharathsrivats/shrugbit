/**
 * The drill: attack your own Shrugbit server the way someone else would, and grade what they get.
 *
 *   ./node_modules/.bin/tsx scripts/server-drill.mts --host vault.example.com --ip 203.0.113.7 --ssh "ssh root@203.0.113.7" --secrets drill-secrets.json --out drill-out
 *
 * Plant first: it adds made-up canaries to the vault it is given. Only ever point it at a test vault. `--secrets` is a JSON file holding that
 * vault's { pass, recovery, panic } (chmod 600). `--ssh` is how it gets a root shell, to play the thief with the disk and the hosting company with
 * the memory. `--cacert` trusts a private certificate (a test VM). Every cell is graded on planted facts, never on a status alone. A cell marked LIMIT
 * is one the design admits it cannot stop, measured so nobody relies on more.
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import https from 'node:https';
import http from 'node:http';
import tls from 'node:tls';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';

const arg = (n: string, d = '') => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const HOST = arg('host'); const IP = arg('ip'); const SSH = arg('ssh'); const OUT = path.resolve(arg('out', 'drill-out'));
const only = arg('only'); // comma list of parts, to rerun one
if (!HOST || !IP || !SSH) { console.error('needs --host, --ip and --ssh'); process.exit(2); }
const S = JSON.parse(fs.readFileSync(arg('secrets'), 'utf8')) as { pass: string; recovery: string; panic: string };
const ca = arg('cacert') ? fs.readFileSync(arg('cacert')) : undefined;
fs.mkdirSync(OUT, { recursive: true });
const ORIGIN = `https://${HOST}`;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const RUN = randomBytes(4).toString('hex');
const NOTE = `Canary note ${RUN}: the spare key is in locker 17-C at Harrow depot.`;
const NOTE_TOKEN = `Canary note ${RUN}`;
const CHEST = `CHESTCANARY${RUN.toUpperCase()}7741`;

type Grade = 'PASS' | 'FAIL' | 'LIMIT' | 'GAP';
const rows: Array<{ part: string; cell: string; grade: Grade; seen: string; ms?: number }> = [];
let part = '';
const mark = (cell: string, grade: Grade, seen = '', ms?: number) => { rows.push({ part, cell, grade, seen, ms }); console.log(`${grade.padEnd(5)} ${cell}${seen ? `  [${seen.slice(0, 170)}]` : ''}`); };
const check = (cell: string, ok: boolean, seen = '') => mark(cell, ok ? 'PASS' : 'FAIL', seen);

// --- Network ---
type Res = { status: number; headers: http.IncomingHttpHeaders; text: string };
/** A connection dropped while the front door restarts is tried again, once, after a moment. */
const req = (method: string, p: string, o: Parameters<typeof req1>[2] = {}): Promise<Res> => req1(method, p, o).catch(async (e: NodeJS.ErrnoException) => { if (e.code !== 'EPIPE' && e.code !== 'ECONNRESET' && e.code !== 'ECONNREFUSED') throw e; await sleep(3000); return req1(method, p, o); });
function req1(method: string, p: string, o: { host?: string; cookie?: string; body?: unknown; form?: string; origin?: string | null; auth?: string; headers?: Record<string, string>; raw?: Buffer | string; plain?: boolean; timeout?: number } = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    const body = o.raw ?? o.form ?? (o.body === undefined ? undefined : JSON.stringify(o.body));
    const headers: Record<string, string> = { Host: o.host ?? HOST, ...o.headers };
    if (o.origin !== null && method !== 'GET') headers.Origin = o.origin ?? ORIGIN;
    if (o.cookie) headers.Cookie = o.cookie;
    if (o.auth) headers.Authorization = o.auth;
    if (o.form) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    else if (o.body !== undefined) { headers['Content-Type'] = 'application/json'; headers.Accept = 'application/json, text/event-stream'; }
    if (body) headers['Content-Length'] = String(Buffer.byteLength(body));
    const mod = o.plain ? http : https;
    const r = mod.request({ host: IP, port: o.plain ? 80 : 443, method, path: p, headers, servername: HOST, ca, timeout: o.timeout ?? 30_000, rejectUnauthorized: true } as https.RequestOptions, res => {
      let t = '';
      res.setEncoding('utf8');
      res.on('data', c => { if (t.length < 4_000_000) t += c; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: t }));
    });
    r.on('timeout', () => r.destroy(new Error('timeout')));
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}
const ssh = (cmd: string, timeout = 600_000, input?: string) => {
  const r = spawnSync('/bin/sh', ['-c', `${SSH} ${shq(`sudo sh -c ${shq(cmd)}`)}`], { encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024, input });
  return { out: (r.stdout ?? '').split('\n').filter(l => !l.includes('level=warning')).join('\n').trim(), err: r.stderr ?? '', code: r.status };
};
function shq(s: string): string { return `'${s.replace(/'/g, `'\\''`)}'`; }
const cookieOf = (r: Res) => String(r.headers['set-cookie']?.[0] ?? '').split(';')[0];
/** Signing in as the owner's browser: its device cookie keeps working during the pause that guessing causes for strangers. */
const deviceFile = path.join(OUT, 'device.local');
let device = fs.existsSync(deviceFile) ? fs.readFileSync(deviceFile, 'utf8').trim() : '';
const signIn = async () => { const r = await req('POST', '/login', { cookie: device || undefined, body: { secret: S.pass } }); const d = (r.headers['set-cookie'] ?? []).find(c => c.startsWith('shrugbit_device=')); if (d) { device = d.split(';')[0]; fs.writeFileSync(deviceFile, device, { mode: 0o600 }); } return { cookie: cookieOf(r), status: r.status }; };
const alive = async (ms = 90_000) => { const t = Date.now(); while (Date.now() - t < ms) { try { const r = await req('GET', '/healthz', { timeout: 3000 }); if (r.status === 200) return Date.now() - t; } catch { /* restarting */ } await sleep(500); } return -1; };
/** The strings a thief would look for: the facts and the keys, as written and as commonly encoded. */
function needles(): Array<[string, string]> {
  const base: Array<[string, string]> = [['note', NOTE_TOKEN], ['chest', CHEST], ['passphrase', S.pass], ['recovery key', S.recovery.replace(/\s+/g, '')], ['recovery key as shown', S.recovery], ['panic code', S.panic]];
  const out: Array<[string, string]> = [];
  for (const [n, v] of base) {
    out.push([n, v], [`${n} in hex`, Buffer.from(v).toString('hex')], [`${n} in base64`, Buffer.from(v).toString('base64').replace(/=+$/, '')]);
    out.push([`${n} in utf-16`, Buffer.from(v, 'utf16le').toString('latin1')]);
  }
  return out.filter(([, v]) => v.length >= 8);
}
/**
 * The needles travel in two halves over stdin and are never joined on the server: written whole to its disk, or held whole in memory, they would find
 * themselves. The first run of this drill did exactly that, and "found" its own file on the raw disk. A hit is the first half with the second right after it.
 */
const halves = () => JSON.stringify(needles().map(([n, v]) => { const m = Math.floor(v.length / 2); return [n, v.slice(0, m), v.slice(m)]; }));
const PY_MATCH = `
import os,sys,json,stat
needles=[(n,a.encode('latin1'),b.encode('latin1')) for n,a,b in json.loads(sys.stdin.read())]
def count(w):
  out={}
  for n,a,b in needles:
    i=w.find(a); c=0
    while i>=0:
      if w[i+len(a):i+len(a)+len(b)]==b: c+=1
      i=w.find(a,i+1)
    if c: out[n]=c
  return out
`;
const scanScript = (targets: string) => `${PY_MATCH}
found={}
def scan(path):
  try:
    st=os.lstat(path)
    if not (stat.S_ISREG(st.st_mode) or path.startswith('/dev/')): return
    with open(path,'rb') as f:
      prev=b''
      while True:
        b=f.read(16*1024*1024)
        if not b: break
        for n in count(prev+b): found.setdefault(n,set()).add(path)
        prev=b[-256:]
  except Exception: pass
for t in ${targets}:
  if os.path.isfile(t) or t.startswith('/dev/'): scan(t)
  else:
    for d,_,fs in os.walk(t):
      for x in fs:
        scan(os.path.join(d,x))
print(json.dumps({k:sorted(v)[:4] for k,v in found.items()}))
`;
function serverScan(targets: string[]): Record<string, string[]> {
  const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
  ssh(`umask 077; echo ${b64(scanScript(JSON.stringify(targets)))} | base64 -d > /tmp/.drill-scan.py`);
  const r = ssh('python3 /tmp/.drill-scan.py; rm -f /tmp/.drill-scan.py', 1_500_000, halves());
  const line = r.out.split('\n').filter(Boolean).pop() ?? '';
  try { return JSON.parse(line); } catch { throw new Error(`scan failed: ${r.out.slice(0, 300)} ${r.err.slice(0, 300)}`); }
}
const shrugbitPid = () => ssh(`docker inspect -f '{{.State.Pid}}' $(docker compose -f /opt/shrugbit/deploy/docker-compose.yml ps -q shrugbit)`).out.trim();
/** Everything the process holds in memory, read as root would. */
function memScan(pid: string): Record<string, string[]> {
  const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
  const py = `${PY_MATCH}
found={}
total=0
m=open('/proc/${pid}/mem','rb')
for l in open('/proc/${pid}/maps'):
  p=l.split()
  if 'r' not in p[1]: continue
  a,b=[int(x,16) for x in p[0].split('-')]
  if len(p)>5 and p[5].startswith('['+'v'): continue
  try:
    m.seek(a); d=m.read(b-a)
  except Exception: continue
  total+=len(d)
  for n,c in count(d).items(): found[n]=found.get(n,0)+c
print(json.dumps({'bytes':total,'found':found}))
`;
  ssh(`umask 077; echo ${b64(py)} | base64 -d > /tmp/.drill-mem.py`);
  const r = ssh('python3 /tmp/.drill-mem.py; rm -f /tmp/.drill-mem.py', 600_000, halves());
  return JSON.parse(r.out.split('\n').filter(Boolean).pop() ?? '{}');
}
/** Every process's memory, by name. */
function allProcs(): { procs: number; bytes: number; hits: Array<[string, Record<string, number>]> } {
  const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
  const py = `${PY_MATCH}
me=os.getpid(); procs=0; total=0; hits=[]
for pid in sorted(int(x) for x in os.listdir('/proc') if x.isdigit()):
  if pid==me: continue
  try:
    comm=open(f'/proc/{pid}/comm').read().strip(); m=open(f'/proc/{pid}/mem','rb'); found={}
    procs+=1
    for l in open(f'/proc/{pid}/maps'):
      p=l.split()
      if 'r' not in p[1]: continue
      a,b=[int(x,16) for x in p[0].split('-')]
      if len(p)>5 and p[5].startswith('['+'v'): continue
      if b-a>1<<33: continue
      try: m.seek(a); d=m.read(b-a)
      except Exception: continue
      total+=len(d)
      for n,c in count(d).items(): found[n]=found.get(n,0)+c
    if found: hits.append([comm,found])
  except Exception: pass
print(json.dumps({'procs':procs,'bytes':total,'hits':hits}))
`;
  ssh(`umask 077; echo ${b64(py)} | base64 -d > /tmp/.drill-all.py`);
  const r = ssh('python3 /tmp/.drill-all.py; rm -f /tmp/.drill-all.py', 600_000, halves());
  try { return JSON.parse(r.out.split('\n').filter(Boolean).pop() ?? ''); } catch { return { procs: 0, bytes: 0, hits: [[`scan failed: ${r.out.slice(0, 100)} ${r.err.slice(0, 100)}`, {}]] }; }
}
/** All of the machine's physical memory, freed pages included, through the kernel's own view. */
function ramScan(): { bytes: number; found: Record<string, number> } {
  const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
  const py = `${PY_MATCH}
import struct
f=open('/proc/kcore','rb')
h=f.read(64)
phoff=struct.unpack('<Q',h[32:40])[0]; phsz,phn=struct.unpack('<HH',h[54:58])
segs=[]
f.seek(phoff)
for i in range(phn):
  p=f.read(phsz); t,fl,off,va,pa,fs,ms,al=struct.unpack('<IIQQQQQQ',p[:56])
  if t==1 and fs>0: segs.append((off,va,pa,fs))
ram=[]
for l in open('/proc/iomem'):
  if 'System RAM' in l and not l.startswith(' '):
    a,b=l.split(':')[0].strip().split('-'); ram.append((int(a,16),int(b,16)+1))
found={}; total=0
for off,va,pa,fs in segs:
  if pa in (0,0xffffffffffffffff) or not any(a<=pa<b for a,b in ram) or fs>(1<<36): continue
  f.seek(off); done=0; prev=b''
  while done<fs:
    try: d=f.read(min(16<<20,fs-done))
    except Exception: done+=16<<20; f.seek(off+done); prev=b''; continue
    if not d: break
    done+=len(d); total+=len(d)
    for n,c in count(prev+d).items(): found[n]=found.get(n,0)+c
    prev=d[-256:]
print(json.dumps({'bytes':total,'found':found}))
`;
  ssh(`umask 077; echo ${b64(py)} | base64 -d > /tmp/.drill-ram.py`);
  const r = ssh('python3 /tmp/.drill-ram.py; rm -f /tmp/.drill-ram.py', 900_000, halves());
  try { return JSON.parse(r.out.split('\n').filter(Boolean).pop() ?? ''); } catch { return { bytes: 0, found: { [`scan failed: ${r.out.slice(0, 120)} ${r.err.slice(0, 120)}`]: 1 } }; }
}
const clean = (m: Record<string, unknown>, keep = /./) => Object.keys(m).filter(k => keep.test(k));

// --- An app, the way a real one signs in ---
async function connectApp(cookie: string): Promise<string> {
  const b64u = (b: Buffer) => b.toString('base64url');
  const CB = 'https://claude.ai/api/mcp/auth_callback';
  const reg = JSON.parse((await req('POST', '/oauth/register', { body: { client_name: `Drill app ${RUN}`, redirect_uris: [CB] } })).text) as { client_id: string };
  const verifier = b64u(randomBytes(32));
  const q = { response_type: 'code', client_id: reg.client_id, redirect_uri: CB, code_challenge: b64u(createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256', state: RUN, resource: `${ORIGIN}/mcp`, scope: 'mcp' };
  const d = await req('POST', '/oauth/authorize/decide', { cookie, body: { ...q, allow: true, preset: arg('preset', 'assistant'), secret: S.pass } });  // the consent page sends the passphrase as 'secret' (src/ui/oauth.ts); without it the server refuses with 400
  if (d.status !== 200) throw new Error(`decide ${d.status} ${d.text.slice(0, 200)}`);
  const code = new URL(JSON.parse(d.text).redirect).searchParams.get('code')!;
  const t = await req('POST', '/oauth/token', { form: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: reg.client_id, redirect_uri: CB, code_verifier: verifier, resource: `${ORIGIN}/mcp` }).toString() });
  return JSON.parse(t.text).access_token as string;
}
const mcp = async (token: string, name: string, args: Record<string, unknown>) => req('POST', '/mcp', { auth: `Bearer ${token}`, origin: null, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } });

const want = (p: string) => !only || only.split(',').includes(p);
let cookie = '';
const plant = async () => {
  const s = await signIn();
  if (s.status !== 200) throw new Error(`sign in with the test passphrase failed: ${s.status}`);
  cookie = s.cookie;
  const a = await req('POST', '/api/me/add', { cookie, body: { kind: 'note', text: NOTE, share: 'personal' } });
  const c = await req('POST', '/api/chest/add', { cookie, body: { label: `Drill ${RUN}`, value: CHEST } });
  check('planted a note and an Iron Chest item (made up)', a.status === 200 && c.status === 200, `note ${a.status}, chest ${c.status} ${c.status === 200 ? '' : c.text.slice(0, 120)}`);
};

try {
  part = 'plant';
  await alive();
  await plant();

  if (want('stranger')) {
    part = 'stranger'; console.log('\n# A stranger on the internet, with nothing');
    // Every TCP port.
    const open: number[] = [];
    const ports = Array.from({ length: 65535 }, (_, i) => i + 1);
    const t0 = Date.now();
    await Promise.all(Array.from({ length: 400 }, async () => { for (let p = ports.shift(); p; p = ports.shift()) await new Promise<void>(r => { const s = net.connect({ host: IP, port: p!, timeout: 1200 }); const done = (ok: boolean) => { if (ok) open.push(p!); s.destroy(); r(); }; s.on('connect', () => done(true)); s.on('error', () => done(false)); s.on('timeout', () => done(false)); }); }));
    open.sort((a, b) => a - b);
    check('every one of 65,535 TCP ports: only web (and SSH if there is a key) answer', open.every(p => [22, 80, 443].includes(p)) && open.includes(443), `${open.join(', ')} in ${Math.round((Date.now() - t0) / 1000)} s`);
    // Paths, no session.
    const paths = ['/', '/me', '/vault', '/chest', '/connect', '/ask', '/share', '/ledger', '/guard', '/export.md?preset=device', '/export.md?preset=shareable', '/api/chest/list', '/api/backup', '/api/me/list', '/api/vault/status', '/api/grants', '/.env', '/.git/config', '/deploy/.env', '/data/vault', '/data/vault.custody.json', '/vault.custody.json', '/..%2f..%2fetc/passwd', '/%2e%2e/%2e%2e/etc/passwd', '/etc/passwd', '/server-status', '/metrics', '/debug', '/setup', '/oauth/authorize', '/mcp', '/mcp/lane/shopping', '/mcp/lane/../../etc/passwd', '/mcp%2f', '/robots.txt', '/backup', '/backup.tar', '/vault.key'];
    let leaks = 0; const odd: string[] = [];
    for (const p of paths) for (const m of ['GET', 'POST'] as const) {
      const r = await req(m, p, m === 'POST' ? { body: {} } : {});
      if (r.text.includes(NOTE_TOKEN) || r.text.includes(CHEST) || r.text.includes('17-C')) leaks++;
      if (r.status === 200 && m === 'GET' && !['/setup', '/robots.txt'].includes(p)) odd.push(`${p}=${r.status}`);
    }
    check(`${paths.length} addresses, GET and POST, no session: nothing planted comes back`, leaks === 0, `${leaks} leaks`);
    check('and none of them answers with a page of content', odd.length === 0, odd.join(' '));
    const health = await req('GET', '/healthz');
    check('the health address says nothing about the vault', health.text.length < 40 && !/lock|note|vault|grant/i.test(health.text), health.text);
    // Apps.
    const noTok = await req('POST', '/mcp', { origin: null, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: { query: 'spare key' } } } });
    const fakeTok = await req('POST', '/mcp', { origin: null, auth: `Bearer ${randomBytes(32).toString('hex')}`, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: { query: 'spare key' } } } });
    check('an app with no token is refused, and with a made-up one', noTok.status === 401 && fakeTok.status === 401, `${noTok.status} ${fakeTok.status}`);
    // Names and transport.
    const wrongHost = await req('GET', '/login', { host: 'evil.example' }).catch(e => ({ status: 0, text: String(e), headers: {} } as Res));
    check('another name on this server is refused', wrongHost.status === 421 || wrongHost.status === 0 || wrongHost.status === 200 && wrongHost.text.length === 0, String(wrongHost.status));
    const plain = await req('GET', '/me', { plain: true });
    check('plain http only redirects, with no content', [301, 308].includes(plain.status) && !plain.text.includes('17-C') && String(plain.headers.location).startsWith('https://'), `${plain.status}`);
    const tlsVer = await new Promise<string>(res => { const s = tls.connect({ host: IP, port: 443, servername: HOST, ca, maxVersion: 'TLSv1.1', minVersion: 'TLSv1', ciphers: 'DEFAULT:@SECLEVEL=0' }, () => { res(`connected ${s.getProtocol()}`); s.destroy(); }); s.on('error', e => res(`refused`)); });
    check('old TLS 1.1 is refused', tlsVer === 'refused', tlsVer);
    const tls13 = await new Promise<string>(res => { const s = tls.connect({ host: IP, port: 443, servername: HOST, ca }, () => { res(String(s.getProtocol())); s.destroy(); }); s.on('error', e => res(String(e))); });
    check('modern TLS is what a browser gets', /TLSv1\.[23]/.test(tls13), tls13);
    const home = await req('GET', '/login');
    const hdr = home.headers;
    check('security headers on every page', !!hdr['strict-transport-security'] && !!hdr['content-security-policy'] && hdr['x-frame-options'] !== undefined || !!String(hdr['content-security-policy']).includes('frame-ancestors'), `hsts ${!!hdr['strict-transport-security']}, csp ${!!hdr['content-security-policy']}`);
    check('the server does not name itself', hdr.server === undefined, String(hdr.server));
    // Size.
    const huge = await req('POST', '/login', { raw: Buffer.alloc(8 * 1024 * 1024, 65), headers: { 'Content-Type': 'application/json' } }).catch(() => ({ status: 413 } as Res));
    check('an 8 MB sign-in is refused', huge.status === 413 || huge.status === 400, String(huge.status));
    const spam: number[] = [];
    for (let i = 0; i < 60; i++) spam.push((await req('POST', '/oauth/register', { body: { client_name: `spam ${i}`, redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] } })).status);
    check('60 fake apps registering in a burst get cut off', spam.includes(429), `${spam.filter(s => s < 300).length} accepted, then ${spam.filter(s => s === 429).length} refused`);
    // Guessing. The last of this part: it pauses unknown browsers for 15 minutes, as designed.
    const seen: number[] = [];
    for (let i = 0; i < 13; i++) seen.push((await req('POST', '/login', { body: { secret: `a wrong guess number ${i} here` }, headers: { 'X-Forwarded-For': `198.51.100.${i}`, 'X-Real-IP': `198.51.100.${i}` } })).status);
    const firstPause = seen.indexOf(429);
    check('guessing the passphrase: paused after 10 tries, and a forged address does not reset it', firstPause > -1 && firstPause <= 11 && seen.slice(firstPause).every(s => s === 429), seen.join(' '));
    const rightPaused = await req('POST', '/login', { body: { secret: S.pass } });
    check('during the pause even the right passphrase from a new browser waits', rightPaused.status === 429, String(rightPaused.status));
    const perDay = 10 * 96; const words4 = 7776 ** 4;
    mark('what guessing costs, computed: 10 tries per 15 minutes per address against 4 random words', 'PASS', `${perDay} tries a day from one address; ${words4.toExponential(2)} possible; about ${(words4 / 2 / perDay / 365.25).toExponential(1)} years on average. An attacker with many addresses divides this; a stolen disk faces the slow key stretching instead`);
    const panicTries: number[] = [];
    for (let i = 0; i < 12; i++) panicTries.push((await req('POST', '/panic', { body: { code: 'AAAA-BBBB-CCCC-DDDD' } })).status);
    check('guessing the panic code pauses too', panicTries.includes(429), panicTries.join(' '));
    // The owner's own check, without using it: a wrong code from the same address is paused, and the code path for the right one runs before that pause. The session part uses it for real.
    const again = await req('POST', '/setup', { body: { code: 'AAAA-BBBB-CCCC-DDDD', passphrase: 'someone else takes over this vault', again: 'someone else takes over this vault' } });
    check('the setup page never comes back', again.status >= 300, String(again.status));
  }

  if (want('disk')) {
    part = 'disk'; console.log('\n# A thief with the disk');
    const t = Date.now();
    const open = serverScan(['/var/lib/docker/volumes', '/var/lib/docker/containers', '/var/log', '/opt/shrugbit', '/etc/shrugbit', '/root', '/tmp', '/home', '/run/log', '/var/lib/containerd/tmpmounts']);
    delete open['']; const hits = Object.keys(open);
    check('files, while the vault is OPEN: no fact and no key in plain, hex, base64 or utf-16', hits.length === 0, hits.length ? JSON.stringify(open).slice(0, 300) : `scanned in ${Math.round((Date.now() - t) / 1000)} s`);
    // The disk that holds the vault, asked of the server: a local VM names it vda, a rented server often sda or nvme0n1.
    // Fail closed: if no block device can be named, the cell fails rather than passing on a scan of nothing.
    const dev = ssh(`findmnt -n -o SOURCE --target /var/lib/docker/volumes`).out.trim();
    const isDev = /^\/dev\/[A-Za-z0-9_/-]+$/.test(dev) && ssh(`test -b '${dev}' && echo block`).out.trim() === 'block';
    const raw = isDev ? serverScan([dev]) : { 'no block device found for the vault': [dev || 'nothing'] };
    check(`the raw disk (${isDev ? dev : 'unknown'}), every byte, deleted files included, while OPEN`, isDev && Object.keys(raw).length === 0, JSON.stringify(raw).slice(0, 300));
    const keys = ssh(`find /var/lib/docker/volumes -maxdepth 4 -type f | sed 's#.*/_data/##' | head -60`).out;
    fs.writeFileSync(path.join(OUT, 'disk-files.txt'), keys);
    mark('file list a thief sees (names only, in the output folder)', 'PASS', `${keys.split('\n').length} files`);
    const ls = ssh(`ls -l /opt/shrugbit/deploy/.env /root/Shrugbit-SETUP.txt /root/shrugbit-setup-code 2>&1 | cut -c1-90`).out;
    const envF = ssh(`cat /opt/shrugbit/deploy/.env`).out;
    check('settings on disk hold only a hash of the setup code', /SHRUGBIT_SETUP_CODE_SHA256=[0-9a-f]{64}/.test(envF) && !envF.includes(S.pass), ls.replace(/\n/g, ' | ').slice(0, 170));
    const logs = ssh(`docker compose -f /opt/shrugbit/deploy/docker-compose.yml logs --no-color 2>&1 | wc -c; docker compose -f /opt/shrugbit/deploy/docker-compose.yml logs --no-color caddy 2>&1 | grep 'http.log.access' | grep -ciE "cookie|authorization|bearer|shrugbit_session|user-agent" || true; docker compose -f /opt/shrugbit/deploy/docker-compose.yml logs --no-color caddy 2>&1 | grep 'http.log.access' | grep -c "/login" || true`).out.split('\n');
    check('web logs hold addresses and paths, and no headers, tokens or cookies', (logs[1] ?? '0').trim() === '0' && Number(logs[2] ?? 0) > 0, `${logs[0]} bytes of logs, ${logs[1]} lines with a header word, ${logs[2]} request lines`);
  }

  if (want('memory')) {
    part = 'memory'; console.log('\n# The hosting company, or anyone with root, reading memory');
    const s0 = await signIn(); if (s0.status === 200) cookie = s0.cookie;
    await req('GET', '/me', { cookie });
    const pid = shrugbitPid();
    const openMem = memScan(pid) as unknown as { bytes: number; found: Record<string, number> };
    const noteOpen = clean(openMem.found ?? {}, /^(note|chest)/);
    mark('OPEN: root reads the process memory', noteOpen.length ? 'LIMIT' : 'PASS', `${Math.round((openMem.bytes ?? 0) / 1e6)} MB read; found: ${Object.keys(openMem.found ?? {}).join(', ') || 'nothing'}. This is the stated limit: only a confidential VM or your own computer removes it`);
    const close = await req('POST', '/api/vault/lock', { cookie, body: {} });
    const back = await (async () => { await sleep(1500); return alive(); })();
    check('closing ends the process and it comes back by itself', close.status === 200 && back >= 0 && shrugbitPid() !== pid, `new process in ${back} ms`);
    // The server kit's watcher restarts the web front door and the model server, then overwrites freed memory. Give it time.
    const sig = ssh(`kill -USR1 ${shrugbitPid()}; sleep 1; ss -ltnH | grep -c ':9229 ' || true`).out.trim().split('\n').pop();
    check('a signal opens no debugger into the server', sig === '0', `listening on 9229: ${sig}`);
    const watch = ssh('systemctl is-active shrugbit-close-watch').out.trim();
    check('the close watcher is running', watch === 'active', watch);
    await sleep(Number(arg('settle', '15000')));
    const after = memScan(shrugbitPid()) as unknown as { bytes: number; found: Record<string, number> };
    check('CLOSED: the new process holds no fact and no key', (after.bytes ?? 0) > 1e6 && Object.keys(after.found ?? { x: 1 }).length === 0, `${Math.round((after.bytes ?? 0) / 1e6)} MB read; found: ${Object.keys(after.found ?? {}).join(', ') || 'nothing'}`);
    const every = allProcs();
    check('CLOSED: every process on the machine, the web front door and model server included', every.procs > 10 && every.hits.length === 0, `${every.procs} processes, ${Math.round(every.bytes / 1e6)} MB read; found: ${JSON.stringify(every.hits).slice(0, 220)}`);
    const ram = ramScan();
    const facts = Object.keys(ram.found ?? {});
    const zeroing = ssh('grep -c init_on_free=1 /proc/cmdline || true').out.trim() === '1';
    mark('CLOSED: all of the machine\'s memory, freed pages included', ram.bytes > 1e8 && facts.length === 0 ? 'PASS' : zeroing ? 'FAIL' : 'LIMIT', `${Math.round((ram.bytes ?? 0) / 1e6)} MB read; found: ${JSON.stringify(ram.found).slice(0, 200)}; kernel zeroing freed memory: ${zeroing ? 'yes' : 'not until the next restart'}`);
  }

  if (want('session')) {
    part = 'session'; console.log('\n# A stolen session, and a stolen app token');
    const s1 = await signIn();
    if (s1.status !== 200) { mark('sign in for this part', 'FAIL', String(s1.status)); }
    cookie = s1.cookie;
    const token = await connectApp(cookie);
    const fromApp = await mcp(token, 'search', { query: 'spare key locker' });
    const asked = await mcp(token, 'search', { query: CHEST });
    check('a connected app cannot get the Iron Chest item by asking for it', !asked.text.includes(CHEST), `${asked.status}`);
    const stolen = await req('GET', '/me', { cookie });
    mark('a stolen session cookie works while the vault is open', stolen.text.includes('17-C') ? 'LIMIT' : 'PASS', 'scripts cannot read it, other sites cannot send it, but a thief who has it is you until it closes');
    const thief1 = await req('POST', '/api/vault/passphrase', { cookie, body: { passphrase: 'a stolen session picks this one now' } });
    const thief2 = await req('POST', '/api/custody/panic-new', { cookie, body: {} });
    const thief3 = await req('POST', '/api/custody/lease', { cookie, body: { hours: null } });
    const thief4 = await req('POST', '/api/passkey/add', { cookie, body: {} });
    check('but it cannot change the passphrase, the panic code or the time, or add a passkey', [thief1, thief2, thief3, thief4].every(r => r.status >= 400), [thief1, thief2, thief3, thief4].map(r => r.status).join(' '));
    const list = JSON.parse((await req('POST', '/api/chest/list', { cookie, body: {} })).text) as { items: Array<{ id: string }> };
    const chestSteal = await req('POST', '/api/chest/reveal', { cookie, body: { id: list.items[0]?.id ?? 'x' } });
    check('and it cannot read an Iron Chest value', chestSteal.status >= 400 && !chestSteal.text.includes(CHEST) && list.items.length > 0, `${list.items.length} items, reveal ${chestSteal.status}`);
    const panicked = await req('POST', '/panic', { body: { code: S.panic } });
    check('you lost your phone: the panic code from any browser', panicked.status === 200, panicked.text.slice(0, 120));
    await sleep(1500); await alive();
    const dead1 = await req('GET', '/me', { cookie });
    check('the stolen cookie is now dead', dead1.status === 303 && !dead1.text.includes('17-C'), String(dead1.status));
    const dead2 = await mcp(token, 'search', { query: 'spare key locker' });
    check('the app gets nothing, and is told it is locked', !dead2.text.includes('17-C') && !dead2.text.includes(NOTE_TOKEN), `${dead2.status} ${dead2.text.slice(0, 120)}`);
    const s2 = await signIn();
    const dead3 = s2.status === 200 ? await mcp(token, 'search', { query: 'spare key locker' }) : dead2;
    check('after you open it again, that app stays stopped until you resume it', !dead3.text.includes('17-C'), `${dead3.status} ${dead3.text.slice(0, 120)}`);
    cookie = s2.cookie;
    fs.writeFileSync(path.join(OUT, 'app-before-panic.txt'), fromApp.text.slice(0, 2000));
  }

  if (want('lease')) {
    part = 'lease'; console.log('\n# You forget about it: its time runs out');
    const file = '/var/lib/docker/volumes/deploy_shrugbit-data/_data/vault.custody.json';
    const j = JSON.parse(ssh(`cat ${file}`).out);
    const keep = j.leaseHours;
    const b64 = Buffer.from(JSON.stringify({ ...j, leaseHours: 0.008 })).toString('base64'); // about half a minute
    ssh(`echo ${b64} | base64 -d > ${file}; chown --reference=${file}.keep ${file} 2>/dev/null; true`);
    const s = await signIn();
    check('opened with a short time', s.status === 200, String(s.status));
    const pid = shrugbitPid();
    const t = Date.now();
    let closedAt = -1;
    for (let i = 0; i < 140; i++) { await sleep(500); const p = shrugbitPid(); if (p && p !== pid) { closedAt = Date.now() - t; break; } }
    check('it closes by itself and the process ends', closedAt > 0, `${Math.round(closedAt / 1000)} s after opening (time set to 29 s, checked every 15 s)`);
    await alive();
    const after = await req('GET', '/me', { cookie: s.cookie });
    check('and the session is dead', after.status === 303, String(after.status));
    const restore = Buffer.from(JSON.stringify({ ...JSON.parse(ssh(`cat ${file}`).out), leaseHours: keep })).toString('base64');
    ssh(`echo ${restore} | base64 -d > ${file}`);
  }

  if (want('reboot')) {
    part = 'reboot'; console.log('\n# Power cut');
    const s = await signIn(); cookie = s.cookie;
    const t = Date.now();
    ssh('(sleep 1; reboot -f) > /dev/null 2>&1 &', 30_000);
    await sleep(8000);
    const back = await alive(300_000);
    check('after a hard power cut the server comes back by itself', back >= 0, `${Math.round((Date.now() - t) / 1000)} s`);
    const st = await req('GET', '/me', { cookie });
    check('locked: the old session is gone and nothing reads', st.status === 303, String(st.status));
    const s2 = await signIn();
    const me = await req('GET', '/me', { cookie: s2.cookie });
    check('your passphrase opens it and your note is still there', s2.status === 200 && me.text.includes('17-C'), String(s2.status));
    await req('POST', '/api/vault/lock', { cookie: s2.cookie, body: {} });
    await sleep(1500); await alive();
  }

  if (want('backup')) {
    part = 'backup'; console.log('\n# A stolen backup');
    const s = await signIn(); cookie = s.cookie;
    const BK = `drill backup passphrase ${RUN} long enough`;
    const b = await req('POST', '/api/backup', { cookie, body: { passphrase: BK, secret: S.pass } });  // hosted backups re-prove the vault passphrase as 'secret' (src/server.ts needPassphrase)
    const blob = b.status === 200 ? Buffer.from(JSON.parse(b.text).b64 as string, 'base64') : Buffer.alloc(0);
    fs.writeFileSync(path.join(OUT, 'backup-head.txt'), `${b.status} ${blob.length}\n`);
    const plainHit = [NOTE_TOKEN, CHEST, '17-C', S.pass, BK].filter(x => blob.includes(x) || blob.toString('base64').includes(Buffer.from(x).toString('base64').replace(/=+$/, '')));
    const body = blob;
    check('a backup file holds no fact in the clear', b.status >= 400 ? false : plainHit.length === 0, `status ${b.status}, ${body.length} bytes, ${plainHit.length} hits`);
  }
} catch (e) {
  mark(`the drill itself stopped in part "${part}"`, 'FAIL', String(e));
} finally {
  const c = (g: Grade) => rows.filter(r => r.grade === g).length;
  console.log(`\n${c('PASS')} passed, ${c('FAIL')} failed, ${c('LIMIT')} stated limits measured, ${c('GAP')} gaps`);
  fs.writeFileSync(path.join(OUT, 'drill.json'), JSON.stringify({ host: HOST, at: new Date().toISOString(), rows }, null, 1));
  process.exit(c('FAIL') ? 1 : 0);
}
