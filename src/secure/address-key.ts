// Per-address limit keys, kept apart so the standby server can use them without the vault code.
/**
 * The key a per-address limit counts under (2026-11-26, review of ed0ccb2): an IPv4 address as itself, an IPv4-mapped IPv6 address
 * (::ffff:a.b.c.d) as that IPv4 address, and any other IPv6 address by its /64, the block one home or one server is handed. Counted
 * per full IPv6 address, ten addresses from one /64 used up the 300-an-hour registration limit for everyone. Linear in the input,
 * which is at most 64 characters here; anything unreadable is returned as given (lower case), never merged with another key.
 */
export function addressKey(raw: string): string {
  const a = raw.trim().toLowerCase().slice(0, 64);
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(a)) return a;
  if (!/^[0-9a-f:.]+$/.test(a) || !a.includes(':')) return a;
  let text = a;
  const dot = text.lastIndexOf(':');
  const tail = text.slice(dot + 1);
  if (tail.includes('.')) {
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(tail)) return a;
    const [w, x, y, z] = tail.split('.').map(Number);
    if ([w, x, y, z].some(n => n > 255)) return a;
    text = `${text.slice(0, dot + 1)}${((w << 8) | x).toString(16)}:${((y << 8) | z).toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return a;
  const part = (h: string) => (h ? h.split(':') : []);
  const head = part(halves[0]);
  const rest = halves.length === 2 ? part(halves[1]) : [];
  const fill = halves.length === 2 ? 8 - head.length - rest.length : 0;
  if (fill < (halves.length === 2 ? 1 : 0)) return a;
  const groups = [...head, ...Array(fill).fill('0'), ...rest];
  if (groups.length !== 8 || groups.some(g => !/^[0-9a-f]{1,4}$/.test(g))) return a;
  const n = groups.map(g => parseInt(g, 16));
  if (n.slice(0, 5).every(v => v === 0) && n[5] === 0xffff) return `${n[6] >> 8}.${n[6] & 255}.${n[7] >> 8}.${n[7] & 255}`;
  return `${n.slice(0, 4).map(v => v.toString(16)).join(':')}::/64`;
}
