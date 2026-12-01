// Preloaded into a process (node --import ./scripts/net-trace.mjs ...) to record every network destination it tries:
// TCP and TLS connects, UDP sends and DNS lookups, one JSON line each, appended to the file named by NET_TRACE_FILE.
// Used by scripts/no-telemetry-check.ts; it changes nothing about what the process does.
import fs from 'node:fs';
import net from 'node:net';
import dgram from 'node:dgram';
import dns from 'node:dns';

const file = process.env.NET_TRACE_FILE;
const log = (kind, dest) => { if (file) fs.appendFileSync(file, JSON.stringify({ kind, dest, at: Date.now() }) + '\n'); };

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const a = args[0];
  if (Array.isArray(a)) log('tcp', a[0]?.path ?? `${a[0]?.host ?? 'localhost'}:${a[0]?.port}`);
  else if (a && typeof a === 'object') log('tcp', a.path ?? `${a.host ?? 'localhost'}:${a.port}`);
  else if (typeof a === 'string' && !/^\d+$/.test(a)) log('tcp', a);
  else log('tcp', `${typeof args[1] === 'string' ? args[1] : 'localhost'}:${a}`);
  return connect.apply(this, args);
};

const send = dgram.Socket.prototype.send;
dgram.Socket.prototype.send = function (...args) {
  const addr = args.find((x, i) => i > 0 && typeof x === 'string');
  const port = args.find((x, i) => i > 0 && typeof x === 'number' && x > 0);
  log('udp', `${addr ?? '?'}:${port ?? '?'}`);
  return send.apply(this, args);
};

const lookup = dns.lookup;
dns.lookup = function (host, ...rest) { log('dns', String(host)); return lookup.call(this, host, ...rest); };
const plookup = dns.promises.lookup;
dns.promises.lookup = function (host, ...rest) { log('dns', String(host)); return plookup.call(this, host, ...rest); };
