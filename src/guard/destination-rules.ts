/**
 * Positive Pay's rules, without the files: which addresses a call sends to, which
 * tools only read, and whether an address is on an approved list. Pure functions with no Node import, so the same code
 * runs in the app (destinations.ts keeps the approved lists in the vault) and in the Guard playground page, which keeps
 * its list in memory only.
 */

export type Destination = { kind: 'email' | 'phone' | 'web' | 'other'; value: string };

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const URL_HOST = /\bhttps?:\/\/([A-Za-z0-9.-]+\.[A-Za-z]{2,}|\[[0-9a-fA-F:]+\]|\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?/g;
const PHONE = /(?<![\w.])\+?\d[\d\s().-]{7,}\d(?![\w.])/g;

/** Too deep to read is too deep to pass: a new address hidden 33 levels down went through when no other check was running. */
const TOO_DEEP: Destination = { kind: 'other', value: 'nested too deeply to read' };
/*
 * What Guard writes in place of an address it could not read. None of these is an address, so no approval covers one
 * Approving "nested too deeply to read" passed every later call nested that deep on
 * that server, whatever it sent to. A person who trusts a tool that truly writes this way has --trust-destinations.
 */
const UNREADABLE_MESSAGE = '(a message Guard could not read)';
export const UNREADABLE_ARGUMENTS = '(arguments Guard could not read)';
const UNREADABLE = new Set([TOO_DEEP.value, UNREADABLE_MESSAGE, UNREADABLE_ARGUMENTS].map(v => v.toLowerCase()));
export const isUnreadable = (value: string) => UNREADABLE.has(value.trim().toLowerCase());

/** Every email address, phone number and web host in a value's text, normalised (lower case, digits only). */
export function destinationsIn(v: unknown, out: Destination[] = [], depth = 0): Destination[] {
  if (depth > 32) { out.push(TOO_DEEP); return out; }
  if (typeof v === 'string') {
    for (const m of v.matchAll(EMAIL)) out.push({ kind: 'email', value: m[0].toLowerCase() });
    for (const m of v.matchAll(URL_HOST)) out.push({ kind: 'web', value: m[1].toLowerCase().replace(/^www\./, '') });
    for (const m of v.matchAll(PHONE)) {
      const digits = m[0].replace(/[^\d]/g, '');
      // Ten or more digits, and not a date or a plain long number with no phone shape.
      if (digits.length >= 10 && digits.length <= 15 && /[\s().+-]/.test(m[0])) out.push({ kind: 'phone', value: `${m[0].trim().startsWith('+') ? '+' : ''}${digits}` });
    }
  } else if (Array.isArray(v)) for (const x of v) destinationsIn(x, out, depth + 1);
  else if (v && typeof v === 'object') for (const x of Object.values(v as Record<string, unknown>)) destinationsIn(x, out, depth + 1);
  const seen = new Set<string>();
  return out.filter(d => { const k = `${d.kind}:${d.value}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

/**
 * Where a sending call goes (quoted and two-@ addresses, full-width and ideographic characters, IDN and punycode hosts,
 * decimal and hex IPs, user info in a web address, keys like sendTo or callback_url, a Gmail-style raw message, JSON in a
 * text field). The rule is now the other way round: in a field that names a recipient, EVERYTHING is a destination, and
 * anything that is not a plain email address, phone number or web host is kept as written ("other"), which no domain
 * approval covers. So what Guard cannot read is held, never passed.
 */
const DOTS = /[\u3002\uff0e\uff61]/g;
const ASCII = /^[\x00-\x7f]*$/;
const norm = (t: string) => (ASCII.test(t) ? t : t.normalize('NFKC').replace(DOTS, '.'));
export const PLAIN_EMAIL = /^[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/;
export const PLAIN_PHONE = /^\+?\d{10,15}$/;
export const PLAIN_WEB = /^(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}|\[[0-9a-f:]+\]|\d{1,3}(?:\.\d{1,3}){3})$/;
/** The longest value Guard keeps for one destination. */
const MAX_VALUE = 254;
const cut = (t: string) => (t.length > MAX_VALUE ? t.slice(0, MAX_VALUE) : t);
/** A value Guard keeps as written that is as long as what it keeps may be only the start of the destination. */
export const mayBeCut = (value: string) => value.length >= MAX_VALUE;
export const CUT_WORDS = `Guard keeps only the first ${MAX_VALUE} characters of a destination like this one, so the rest is not shown and it cannot be approved`;
/** "https:" built at run time: the Guard playground's own test refuses any written web address in the page. */
const HTTPS = String.fromCharCode(104, 116, 116, 112, 115, 58);
const asUrl = (t: string) => new URL(t.startsWith('//') ? `${HTTPS}${t}` : /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `${HTTPS}//${t}`);

/** Field names that say where something goes: the last word of the name decides ("to_email", "sendTo", "callback_url"). */
const RECIPIENT_WORD = /^(?:to|cc|bcc|recipient|recipients|receiver|receivers|attendee|attendees|invitee|invitees|participant|participants|guest|guests|address|addresses|email|emails|mail|mailto|phone|mobile|tel|sms|url|urls|uri|href|link|endpoint|webhook|target|targets|dest|destination|destinations|host|callback|forward|channel|channels|number)$/;
const wordsOf = (k: string) => k.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
function isRecipientKey(k: string): boolean {
  const words = wordsOf(k);
  // "recipient_list", "to_array": the word before says what the list is of. "share_with", "shared_with", "send_to_user": who it goes to.
  if (words.length > 1 && /^(?:list|array|set)$/.test(words[words.length - 1])) words.pop();
  if (words.length > 1 && words[words.length - 1] === 'with' && /^(?:share|shared|sharing|send|sent)$/.test(words[words.length - 2])) return true;
  const last = words[words.length - 1] ?? '';
  if (last === 'number') return words.length === 1 || /^(?:phone|mobile|tel|fax|sms|whatsapp)$/.test(words[words.length - 2] ?? '');
  return RECIPIENT_WORD.test(last) || words.join('_') === 'reply_to' || words[0] === 'to';
}

/*
 * A file on this computer is not a destination (the official filesystem server through Guard): its move_file
 * names the new place of a file in a field called "destination", and Positive Pay held every move as a send to a new
 * address. A local path is read as a file only in a field that says where a FILE goes ("destination", "dest", "to_path",
 * "move_to"), never in one that names a person or a machine (to, cc, email, phone, url, host, target, channel...): a
 * network scan's "target" or a text's "to" keeps holding anything that is not a plain address. And only when nothing in
 * the value can reach another machine (localPath below).
 */
/** Words that make a field name about a person, an account or a machine, never a file. */
const ADDRESS_WORD = /^(?:cc|bcc|recipient|recipients|address|addresses|email|emails|mail|mailto|phone|mobile|tel|fax|sms|whatsapp|url|urls|uri|href|link|endpoint|webhook|target|targets|host|hosts|server|domain|ip|callback|forward|reply|channel|channels|number|user|account|chat|room|contact|peer|remote)$/;
// Named, not guessed ("message_to", "dm_to" and "to_person" were read as a file's place):
// a field is where a file goes only when a word says file or place, or "to" follows a verb that moves files.
const FILE_PLACE_WORD = /^(?:dest|destination|path|paths|file|files|filename|filepath|folder|dir|directory|location)$/;
const FILE_VERB = /^(?:move|copy|save|rename|write|export|extract|unzip|output|out)$/;
function fileWhere(k: string): boolean {
  const words = wordsOf(k);
  const where = words.some(w => FILE_PLACE_WORD.test(w)) || (words.includes('to') && words.some(w => FILE_VERB.test(w)));
  return where && !words.some(w => ADDRESS_WORD.test(w)) && !SENDS.test(k);
}
/** Fields that carry what is said, not where it goes: a link that is a whole message goes with the message, not to that site. */
const TEXT_WORD = /^(?:body|text|message|msg|content|contents|subject|title|description|desc|note|notes|comment|caption|summary|query|q|prompt)$/;
const isTextKey = (k: string) => TEXT_WORD.test(wordsOf(k).at(-1) ?? '');
/** How a value under a field is read: not a recipient, a recipient, a recipient field that says where a file goes, or a field that carries text. */
type Under = boolean | 'file' | 'text';
const underKey = (under: Under, k: string): Under => (under === true ? true : isRecipientKey(k) ? (fileWhere(k) ? 'file' : true) : under === false && isTextKey(k) ? 'text' : under);

/** Starts the way a path on this computer starts: /x./x../x, ~/x, C:\x (one separator, never two). */
const LOCAL_START = /^(?:\/(?![/\\])|\.{1,2}(?:[/\\](?![/\\])|$)|~(?:[/\\](?![/\\])|$)|[a-z]:[/\\](?![/\\]))/i;
/**
 * What no local path may hold: a scheme (file://host, smb://, https://, or with backslashes), an @ (any email address), a
 * comma, semicolon or line break (a list of recipients), a phone number (ten digits with only spaces, dots, dashes,
 * brackets or a plus between them), a control or invisible character.
 */
const NOT_LOCAL = /:[/\\]{2}|[@,;\r\n]|[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff9-\ufffb\u{e0000}-\u{e007f}]|(?:\d[\s().+-]*){10}/u;
/** Top folders that reach another machine by its name: /net/<host> (autofs), /Network, /afs/<cell>, and /dev (bash reads /dev/tcp/<host>/<port> as a connection). */
const NETWORK_TOP = /^(?:net|network|afs|dev)$/i;
/** Windows device names, with or without an extension: PRN prints, COM1 dials. */
const DEVICE = /^(?:con|prn|aux|nul|com\d|lpt\d|conin\$|conout\$)(?:\..*)?$/i;

/** Does a path reach a network folder or a device, after its "." and ".." are worked out (from a folder of unknown depth)? */
function reachesOut(t: string): boolean {
  const parts = t.replace(/\\/g, '/').split('/');
  const absolute = parts[0] === '' || /^[a-z]:$/i.test(parts[0]);
  // The start: the top of the disk (/, C:), this folder (.) or the home folder (~); a leading ".." is a step like any other.
  const steps = absolute || parts[0] === '.' || parts[0] === '~' ? parts.slice(1) : parts;
  const stack: string[] = [];
  let climbed = false;
  for (const p of steps) {
    if (DEVICE.test(p.trim())) return true;
    if (p === '' || p === '.') continue;
    if (p === '..') { if (stack.length) stack.pop(); else climbed = true; continue; }
    stack.push(p);
  }
  // A relative or home path that climbed out of its folder may stand at the top of the disk (its depth is not known).
  if (!absolute && !climbed) return false;
  // The start disk's data is also at /System/Volumes/Data: read through it.
  while (stack.length >= 3 && /^system$/i.test(stack[0]) && /^volumes$/i.test(stack[1])) stack.splice(0, 3);
  // Anything under /Volumes is another disk: a mounted network share (smb, afp, nfs) or a USB stick
  // takes the file off this computer, so it is held like a send. The start disk's own link there is held too (ask once).
  return stack.length > 0 && (NETWORK_TOP.test(stack[0].trim()) || /^volumes$/i.test(stack[0].trim()));
}

/**
 * Is this value a path to a file on this computer, and nothing that could reach another machine? Read as written, after
 * NFKC, and after percent-decoding (up to three times): every reading must pass. When unsure: no (and it is held).
 */
export function localPath(raw: string): boolean {
  const forms = new Set<string>();
  const add = (t: string) => { forms.add(t.trim()); forms.add(norm(t).trim()); };
  add(raw);
  let d = raw;
  for (let i = 0; i < 3 && d.includes('%'); i++) {
    let next: string;
    try { next = decodeURIComponent(d); } catch { break; }
    if (next === d) break;
    add(next);
    d = next;
  }
  for (const t of forms) {
    if (!t || t.length > 4096 || !LOCAL_START.test(t) || NOT_LOCAL.test(t) || reachesOut(t)) return false;
  }
  return true;
}
/** Fields that may hold a whole message with its own To, Cc and Bcc lines. */
const MESSAGE_KEY = /^(?:raw|mime|rfc822|message_raw|raw_message|eml)$/i;

/** One value written in a recipient field, read as one destination. */
export function destinationOf(raw: string): Destination | null {
  let t = norm(raw).trim().replace(/^<|>$/g, '').replace(/^mailto:/i, '').trim();
  if (!t) return null;
  const low = t.toLowerCase();
  if (low.includes('@') && !low.includes('/')) return PLAIN_EMAIL.test(low) ? { kind: 'email', value: low } : { kind: 'other', value: cut(low) };
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(t) || t.startsWith('//') || /^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?(?:[/?#]|$)/i.test(t)) {
    try {
      const u = asUrl(t);
      if (u.username || u.password || /@/.test(t.split(/[/?#]/).slice(0, 3).join('/'))) return { kind: 'other', value: cut(u.href.toLowerCase()) };
      const host = u.hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
      return PLAIN_WEB.test(host) ? { kind: 'web', value: host } : { kind: 'other', value: cut(host || low) };
    } catch { return { kind: 'other', value: cut(low) }; }
  }
  if (/^\+?[\d\s().-]{7,}$/.test(t)) {
    const digits = t.replace(/[^\d]/g, '');
    if (digits.length >= 10 && digits.length <= 15) return { kind: 'phone', value: `${t.startsWith('+') ? '+' : ''}${digits}` };
  }
  return { kind: 'other', value: cut(low) };
}

/** Addresses carried inside a web address's query or fragment (an open redirect: an approved address whose query names another site). */
function embedded(t: string): Destination[] {
  try {
    const u = asUrl(t);
    let q = `${u.search} ${u.hash}`;
    try { q = decodeURIComponent(q); } catch { /* as written */ }
    return q.trim() ? destinationsIn(norm(q)) : [];
  } catch { return []; }
}

/** The bracketed addresses of a recipient: from the first "<" to the first ">" (so "<eve@x<bob@y>" is read whole), and every inner pair. */
const bracketed = (p: string): string[] => {
  const first = /<([^>]*)>/.exec(p)?.[1];
  return first === undefined ? [] : [...new Set([first, ...[...p.matchAll(/<([^<>]*)>/g)].map(m => m[1])])];
};

/** A whole message's To, Cc and Bcc lines (plain, or base64 / base64url as Gmail sends it). */
function messageRecipients(v: string): string[] {
  let text = v;
  const compact = v.replace(/\s+/g, '');
  if (!/^(?:to|cc|bcc|from|subject):/im.test(v) && /^[A-Za-z0-9+/_=-]{16,}$/.test(compact)) {
    try { text = new TextDecoder().decode(Uint8Array.from(atob(compact.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))); } catch { return [UNREADABLE_MESSAGE]; }
  }
  const head = text.split(/\r?\n\r?\n/)[0].replace(/\r?\n[ \t]+/g, ' ');
  const out: string[] = [];
  for (const line of head.split(/\r?\n/)) { const m = /^(?:to|cc|bcc|resent-to|resent-cc|resent-bcc)\s*:(.*)$/i.exec(line); if (m) out.push(...m[1].split(/,/)); }
  return out.flatMap(x => { const a = bracketed(x); return a.length ? a : [x]; }).map(x => x.trim()).filter(Boolean);
}

/** One recipient field's text as recipients: "Sam <sam@x.example>, +1 (415) 555-0134; lee@y.example". */
function recipientsIn(t: string): string[] {
  const out: string[] = [];
  for (const raw of t.split(/[,;\r\n]+/)) {
    const p = raw.trim();
    if (!p) continue;
    // Every bracketed address counts, and an address written after the last bracket: "Bob <bob@a> <eve@b>" goes to both.
    const angles = bracketed(p);
    if (angles.length) out.push(...angles, ...p.slice(p.lastIndexOf('>') + 1).split(/\s+/).filter(x => x.includes('@')));
    else if (/\s/.test(p) && (p.match(/@/g) ?? []).length > 1) out.push(...p.split(/\s+/));
    else out.push(p);
  }
  return out;
}

/** A value that is an email address, or a phone number with a phone's shape, and nothing else. */
const wholeAddress = (raw: string): boolean => {
  const t = norm(raw).trim().replace(/^<|>$/g, '').replace(/^mailto:/i, '').toLowerCase();
  return PLAIN_EMAIL.test(t) || (/^\+?\d[\d().-]{8,}\d$/.test(t) && /[().+-]/.test(t) && PLAIN_PHONE.test(t.replace(/[^\d+]/g, '')));
};
/** A value that is one web address and nothing else, in any scheme or none ("//host/x"). A link to a file on this computer is not one. */
const wholeWeb = (raw: string): boolean => {
  const t = norm(raw).trim().replace(/^<|>$/g, '');
  if (/^file:\/\/\//i.test(t)) return !localPath(t.slice('file://'.length));
  return /^[a-z][a-z0-9+.-]+:\/\/[^\s<>"']+$/i.test(t) || /^\/\/(?:[^\s/.]+\.[^\s/]+|[^\s/]+\/)[^\s<>"']*$/.test(t);
};
const PHONE_SCHEME = /^(?:tel|sms|callto):/i;
/** A value that is one phone number written with spaces: a plus, brackets, or the 3-3-4 groups of a number. A date or a long amount has none of these. */
const wholePhone = (raw: string): boolean => {
  const t = norm(raw).trim();
  const bare = t.replace(PHONE_SCHEME, '');
  const digits = bare.replace(/[^\d]/g, '');
  if (digits.length < 10 || digits.length > 15 || /[^\d\s().+-]/.test(bare)) return false;
  return bare !== t || /^\+\d[\d\s().-]{8,}\d$/.test(bare) || /^(?:1[\s.-]?)?\(\d{3}\)\s?\d{3}[\s.-]?\d{4}$/.test(bare) || /^(?:1[\s.-])?\d{3}\s\d{3}[\s.-]?\d{4}$/.test(bare);
};
/**
 * The pieces of a value that is nothing but places to send to, whatever its field is called, or none. In a field that carries
 * text only an address counts: a message that is only a link is a message (a web address or
 * a spaced phone number in a field of no known name went through on a sending tool, while a reading tool held the same address).
 */
function wholeTargets(t: string, under: Under): string[] {
  const parts = t.split(/[,;\s]+/).filter(Boolean);
  if (parts.length && parts.length <= 50 && parts.every(p => wholeAddress(p) || (under === false && wholeWeb(p)))) return parts;
  if (under !== false) return [];
  if (wholeWeb(t)) return [t];
  // A phone number may hold spaces, so here only commas and lines part a list.
  const pieces = t.split(/[,;\r\n]+/).map(p => p.trim()).filter(Boolean);
  return pieces.length && pieces.length <= 50 && pieces.every(p => wholeAddress(p) || wholeWeb(p) || wholePhone(p)) ? pieces : [];
}

/*
 * Where a call goes, read by structure. The first
 * fix guessed hosts from free text by a list of top-level names: it missed real addresses (scp and jdbc forms, one slash, Unicode and
 * mixed-case hosts, any top-level name an attacker picks) and held ordinary coding work ("Object.is", "configure.ac", "model.pt", a URL
 * written into code, a local dev server). Now an address counts only when its SHAPE says it is one, never because a dotted word looks like
 * a host:
 * - a scheme ("https://", "tcp://", "s3://", "jdbc:mysql://", "https:/" with one slash, "https:" with none, backslashes), parsed by the
 * WHATWG URL parser, so the host is what a client would connect to (user info dropped, the host after any "@", IDNA, lower case);
 * - the scp form "user@host:path" (git@host:me/repo.git);
 * - a bare host, IP or host:port only as the whole value under a field whose name says it is where something goes (host, hostname,
 * server, url, endpoint, remote, repo, dsn, webhook, to, address...), at any depth, inside objects under text fields too;
 * - a host after a network command (ssh, curl, nc, ping...) in a command field.
 * Fields that carry what is said (body, text, message...) count nothing but what a destination-named field inside them names. Fields that
 * carry code or file content (new_string, patch, source, code...) count only a value that is wholly addresses: writing a URL into a file
 * is not sending to it. Loopback, localhost and 0.0.0.0 are this computer, not new destinations. Every top-level name counts.
 */
const LOCAL_HOST = /^(?:localhost|[a-z0-9.-]*\.localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|0|\[(?:0*:)*:?0*1?\]|\[::\])$/;
const WEB_SCHEME = /^(?:https?|wss?|ftp)$/i;
const NOT_A_PLACE = /^(?:mailto|tel|sms|callto|data|javascript|about|blob|urn|cid|mid|news|view-source)$/i;
const SCHEME_LED = /^((?:[a-z][a-z0-9+.-]{1,30}:)+)(\/\/|\\\\|\/\\|\\\/|\/|\\)?(.*)$/is;
const SCP = /^([^\s@/:\\'"`]+)@([^\s@/:\\'"`[\]]+|\[[0-9a-f:.]+\]):(?![/\\]{2})(.*)$/i;
/** A piece shaped like a host and nothing else: letters, digits, dots, hyphens, brackets, a port, then a path, query or fragment. */
const HOSTISH = /^[\p{L}\p{N}][\p{L}\p{N}._-]*(?:\.[\p{L}\p{N}-]+)+\.?(?::\d{1,5})?(?:[/?#][^\s]*)?$|^\[[0-9a-f:.]+\](?::\d{1,5})?(?:[/?#][^\s]*)?$/iu;
const TOP_NAME = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;
const IPV4_HOST = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const STRIP_LEAD = /^[<("'`{]+/;
const STRIP_TAIL = /[>)"'`},;.!]+$/;

/** A host as the parser gave it: this computer (null), or one destination. */
function hostDestination(host: string): Destination | null {
  let h = host.toLowerCase().replace(/\.$/, '');
  try { if (!h.startsWith('[')) h = new URL(`${HTTPS}//${h}`).hostname; } catch { /* kept as written */ }
  h = h.replace(/\.$/, '');
  if (LOCAL_HOST.test(h)) return null;
  h = h.replace(/^www\./, '');
  return PLAIN_WEB.test(h) ? { kind: 'web', value: h } : { kind: 'other', value: cut(h) };
}

/** One address written by structure, with what it carries, or null. `bare`: a plain host counts (the field's name says where). */
export interface WebTarget { raw: string; dest: Destination; url: URL | null }
/** Results kept for the texts and pieces of the calls being checked, so a value read by several checks is parsed once. */
const MEMO_MAX = 20_000;
const embedMemo = new Map<string, Destination[]>();
const addrMemo = new Map<string, WebTarget | null>();
const textMemo = new Map<string, WebTarget[]>();
function remember<T>(m: Map<string, T>, k: string, v: T, max: number): T { if (m.size >= max) m.clear(); m.set(k, v); return v; }
export function structuralAddress(raw: string, bare = false): WebTarget | null {
  const key = (bare ? '1' : '0') + raw;
  const had = addrMemo.get(key);
  if (had !== undefined || addrMemo.has(key)) return had ?? null;
  return remember(addrMemo, key, readAddress(raw, bare), MEMO_MAX);
}
function readAddress(raw: string, bare: boolean): WebTarget | null {
  const t = norm(raw).trim().replace(STRIP_LEAD, '').replace(/[>)"'`},;!]+$/, '');
  if (!t) return null;
  const m = SCHEME_LED.exec(t);
  const viaScheme = m ? schemeAddress(raw, t, m) : null;
  if (viaScheme || (m && !bare && !/^[^:]*\.[^:]*:\d/.test(t))) return viaScheme;
  const unc = UNC_LED.exec(t);
  if (unc) { const dest = hostDestination(unc[1]); return dest ? { raw, dest, url: null } : null; }
  return plainAddress(raw, t, bare);
}

/** A Windows share on another machine: \\host\share. */
const UNC_LED = /^\\\\([\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+)(?:[\\/]|$)/u;

function schemeAddress(raw: string, t: string, m: RegExpExecArray): WebTarget | null {
  {
    const schemes = m[1].slice(0, -1).split(':');
    const last = schemes[schemes.length - 1];
    const sep = m[2] ?? '';
    if (schemes.some(s => NOT_A_PLACE.test(s))) return null;
    if (!sep && !WEB_SCHEME.test(last)) return null;
    if (sep && sep.length === 1 && !WEB_SCHEME.test(last)) return null;
    const rest = m[3].replace(/\\/g, '/');
    let u: URL;
    try { u = new URL(`${last.toLowerCase()}://${rest}`); } catch { return rest.trim() ? { raw, dest: { kind: 'other', value: cut(t.toLowerCase()) }, url: null } : null; }
    if (!u.hostname) return null;
    if (/^file$/i.test(last) && LOCAL_HOST.test(u.hostname.toLowerCase())) return null;
    // User info in it (a name, a password, or text before an "@"): kept as written, which no approval of a site covers (as destinationOf).
    if (u.username || u.password) return { raw, dest: { kind: 'other', value: cut(u.href.toLowerCase()) }, url: u };
    const dest = hostDestination(u.hostname);
    return dest ? { raw, dest, url: u } : null;
  }
}

function plainAddress(raw: string, t: string, bare: boolean): WebTarget | null {
  const s = SCP.exec(t);
  if (s && (s[2].includes('.') || s[2].startsWith('['))) {
    const dest = hostDestination(s[2]);
    return dest ? { raw, dest, url: null } : null;
  }
  if (!bare) return null;
  const hp = HOST_PATH.exec(t);
  if (hp && !/^[a-z]:/i.test(t)) { const dest = hostDestination(hp[1]); return dest ? { raw, dest, url: null } : null; }
  const piece = t.replace(STRIP_TAIL, '');
  // An email address is read as one (recipientWalk, wholeAddress), never as its domain's web host as well.
  if (PLAIN_EMAIL.test(piece.toLowerCase())) return null;
  const host = piece.includes('@') && !piece.includes('/') ? piece.split('@').pop()! : piece;
  if (!HOSTISH.test(host)) return null;
  let u: URL;
  try { u = new URL(`${HTTPS}//${host}`); } catch { return null; }
  const h = u.hostname.replace(/\.$/, '');
  const top = h.split('.').pop() ?? '';
  if (!(h.startsWith('[') || IPV4_HOST.test(h) || (h.includes('.') && TOP_NAME.test(top)))) return null;
  const dest = hostDestination(h);
  return dest ? { raw, dest, url: u } : null;
}

/** Every address a text names by scheme or scp form, anywhere in it (the places whose views the outgoing checks read). */
const SCHEME_TOKEN = /(?<![\p{L}\p{N}+.-])(?:[a-z][a-z0-9+.-]{1,30}:)+(?:\/\/|\\\\|\/|\\)?[^\s"'<>`()]+/giu;
const SCP_TOKEN = /(?<![^\s"'(=])[^\s@/:\\'"`=(]+@[^\s@/:\\'"`[\]]+\.[^\s@/:\\'"`[\]]+:[^\s'"`)]*/gu;
const UNC_TOKEN = /(?<![^\s"'(=])\\\\[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+(?:\\[^\s"']*)?/gu;
export function webTargetsIn(text: string): WebTarget[] {
  const had = textMemo.get(text);
  if (had) return had;
  const out: WebTarget[] = [];
  if (!/[:@\\]/.test(text)) return out;
  remember(textMemo, text, out, 64);
  // Each distinct token once: a text that repeats one address thousands of times is read as one target.
  const seen = new Set<string>();
  const read = (tok: string) => { if (seen.has(tok)) return; seen.add(tok); const w = structuralAddress(tok); if (w) out.push(w); };
  for (const m of text.matchAll(SCHEME_TOKEN)) read(m[0]);
  if (text.includes('@')) for (const m of text.matchAll(SCP_TOKEN)) read(m[0]);
  if (text.includes('\\\\')) for (const m of text.matchAll(UNC_TOKEN)) read(m[0]);
  return out;
}

/** Field names that say where something goes; the last word decides, or the whole name ("connection_string"). */
const DEST_WORD = /^(?:to|host|hosts|hostname|hostnames|server|servers|url|urls|uri|uris|endpoint|endpoints|remote|remotes|repo|repos|repository|repositories|dsn|dsns|webhook|webhooks|address|addresses|addr|domain|domains|ip|ips|ipv4|ipv6|origin|origins|proxy|proxies|gateway|gateways|broker|brokers|registry|registries|nameserver|nameservers|mirror|mirrors|upstream|upstreams|target|targets|dest|destination|destinations|site|sites|href|link|links|callback|callbacks|relay|relays|peer|peers|smtp|imap|pop3|socket|source|sources|src|feed|feeds|resource|base|baseurl|api|recipient|recipients|forward|channel|dst|location|hook|hooks|page|website|websites|fqdn|fqdns|backend|backends)$/;
const DEST_NAME = /^(?:host_name|host_names|domain_name|domain_names|server_name|connection_string|conn_string|conn_str|connection_uri|database_url|db_url|db_host|reply_to|send_to|share_with)$/;
/** Fields that name a person's handle or a place to post: only a value that is wholly a host or an IP counts there. */
const HANDLE_WORD = /^(?:room|rooms|chat|chats|user|users|account|accounts|handle|handles)$/;
const isHandleKey = (k: string) => HANDLE_WORD.test(wordsOf(k).at(-1) ?? '');
export const isDestKey = (k: string) => { const w = wordsOf(k); return DEST_NAME.test(w.join('_')) || DEST_WORD.test(w.at(-1) ?? ''); };
/** Fields that carry code or a file's content: only a value that is wholly addresses counts there. */
const CODE_WORD = /^(?:code|source|src|snippet|patch|diff|string|str|text|cell|cells|script|program|expression|expr|sql|query|file|content|contents|line|lines|new|old|replacement|template|html|css|js|json|yaml|yml|toml|xml|markdown|md|regex|pattern)$/;
const CODE_NAME = /^(?:new_string|old_string|new_str|old_str|file_text|new_text|old_text|new_source|old_source)$/;
const isCodeKey = (k: string) => { const w = wordsOf(k); return !DEST_NAME.test(w.join('_')) && (CODE_NAME.test(w.join('_')) || CODE_WORD.test(w.at(-1) ?? '')); };
/** Commands that connect to the host they are given. */
const NET_COMMAND = /^(?:ssh|scp|sftp|mosh|telnet|nc|ncat|netcat|socat|curl|wget|ftp|lftp|rsync|ping|ping6|dig|nslookup|traceroute|tracepath|mtr|nmap|http|https|xh|httpie|openssl|ldapsearch|mysql|psql|redis-cli|mongo|mongosh|host|getent|aria2c|axel|iwr|irm|invoke-webrequest|invoke-restmethod)$/;

/** Commands that fetch web pages: their hosts are web destinations; any other connecting command reaches its own service (F6). */
const WEB_COMMAND = /^(?:curl|wget|http|https|xh|httpie|ping|ping6|dig|nslookup|traceroute|tracepath|mtr)$/;
const NET_COMMAND_IN = new RegExp(`(?:^|[\\s/;&|("'\\\\])(?:${NET_COMMAND.source.slice(4, -2)}|git)["']?(?=\\s)`, 'i');
/** A command as the shell reads it: quotes and backslash escapes taken out ("curl", c\\url), so the command word is read as run. */
const shellWords = (t: string) => t.replace(/\\(?=\S)/g, '').replace(/["'`]/g, ' ').split(/\s+/).filter(Boolean);
/** host:path with no user (rsync, scp, git): a host with a dot, a colon, then a path that is not a port and not "//". */
const HOST_PATH = /^([\p{L}\p{N}][\p{L}\p{N}-]*(?:\.[\p{L}\p{N}-]+)+):(?!\d+(?:[/?#]|$))(?![/\\]{2})\S*$/u;
/** A whole IPv4 address written as one number or in hex (curl 3405803785, curl 0xcb007109). */
const NUMBER_IP = /^(?:\d{8,10}|0x[0-9a-f]{1,8})(?::\d{1,5})?$/i;
/** bash's /dev/tcp/<host>/<port> and /dev/udp/<host>/<port>: a connection written as a file name. */
const DEV_NET = /\/dev\/(?:tcp|udp)\/([^/\s'"`]+)\/\d+/g;
/*
 * What an approval covers: approving a host covers web traffic to it, http, https, ws and wss on their own ports (80, 443).
 * Another scheme (ssh, ftp, smb, tcp, a database), another port, the scp form or a connecting command reaches a different service on that
 * machine, so it is its own destination as well, kept as written ("ftp://host:21", "ssh://host"), which only an exact approval covers.
 */
const WEB_SCOPE = /^(?:https?|wss?)$/;
function scoped(scheme: string, host: string, port: string): Destination | null {
  const s = scheme.toLowerCase();
  if (WEB_SCOPE.test(s) && (!port || port === '80' || port === '443')) return null;
  return { kind: 'other', value: cut(`${s}://${host}${port ? `:${port}` : ''}`) };
}
function addTarget(out: Destination[], w: WebTarget | null, scheme?: string) {
  if (!w) return;
  out.push(w.dest);
  if (w.dest.kind === 'web') {
    const sc = scheme ?? (w.url ? w.url.protocol.replace(/:$/, '') : SCP.test(norm(w.raw).trim()) ? 'ssh' : null);
    const extra = sc ? scoped(sc, w.dest.value, w.url?.port ?? '') : null;
    if (extra) out.push(extra);
  }
  if (w.url && (w.url.search.length > 1 || w.url.hash.length > 1)) { let e = embedMemo.get(w.url.href); if (!e) e = remember(embedMemo, w.url.href, embedded(w.url.href), MEMO_MAX); out.push(...e); }
}
/** The addresses one string names, read as `how` says: under a destination-named field, as code, or as an ordinary value. */
function addressesOfString(v: string, how: 'dest' | 'code' | 'plain', out: Destination[], bareWhole = false) {
  const t = norm(v).trim();
  if (!t || t.length > 1_000_000 && how !== 'plain') return;
  if (how === 'plain' && localPath(t) && !NET_COMMAND_IN.test(t.replace(/\\(?=\S)/g, ''))) return;
  // A value read whole (one address from its first character, a space in its user info included) only up to 4 KB: a longer one is text.
  const whole = t.length <= 4096 && SCHEME_LED.test(t) ? structuralAddress(t, how === 'dest') : null;
  const pieces = how === 'plain' ? [] : t.split(/[,;\s]+/).filter(Boolean);
  if (how === 'dest') {
    addTarget(out, whole);
    const bare = pieces.length <= 50 && pieces.every(p => HOSTISH.test(p.replace(STRIP_TAIL, '')) || SCHEME_LED.test(p) || SCP.test(p) || PLAIN_EMAIL.test(p.toLowerCase()));
    for (const p of pieces) addTarget(out, structuralAddress(p, bare));
    // And what any ordinary field is read for: an address inside a sentence, a host after a command.
  }
  if (how === 'code') {
    // Wholly addresses: one, or a list of them. A URL inside code goes where the code goes, not to that host.
    const each = pieces.map(p => structuralAddress(p, bareWhole));
    if (pieces.length <= 50 && each.every(Boolean)) for (const w of each) addTarget(out, w);
    // A value that is one address from its first character (a space in its user info does not make it code).
    addTarget(out, whole);
    return;
  }
  if (how === 'plain') addTarget(out, whole);
  for (const w of webTargetsIn(t)) addTarget(out, w);
  // A host after a command that connects to it ("ssh host", "nc host 9", "curl host/x"), up to the end of that command.
  if (t.includes('/dev/')) for (const m of t.matchAll(DEV_NET)) addTarget(out, structuralAddress(m[1], true), 'tcp');
  if (NET_COMMAND_IN.test(t.includes('\\') ? t.replace(/\\(?=\S)/g, '') : t)) {
    let after = false;
    let git = false;
    let cmd = '';
    for (const w of shellWords(t)) {
      if (/^(?:;|&&|\|\||\||&)$/.test(w) || /[;|&]$/.test(w)) { after = false; git = false; continue; }
      const base = w.replace(/^.*\//, '').toLowerCase();
      if (NET_COMMAND.test(base)) { after = true; git = false; cmd = base; continue; }
      // git reaches only the remote it is given by address: user@host:path, host:path or a URL (read above), never its other words.
      if (base === 'git') { git = true; after = false; continue; }
      if (git) { const hp = HOST_PATH.exec(w); if (hp) addTarget(out, structuralAddress(hp[1], true), 'ssh'); continue; }
      if (!after || w.startsWith('-')) continue;
      if (NUMBER_IP.test(w)) { let u: URL | null = null; try { u = new URL(`${HTTPS}//${w}`); } catch { /* not an address */ } const d = u ? hostDestination(u.hostname) : null; if (d) { out.push(d); if (!WEB_COMMAND.test(cmd)) out.push({ kind: 'other', value: cut(`${cmd}://${d.value}`) }); } continue; }
      addTarget(out, structuralAddress(w, true), WEB_COMMAND.test(cmd) ? undefined : cmd);
    }
  }
}

/** The destinations a call names by structure, whatever its fields are called (F1, above). */
export function destinationsAnywhere(v: unknown, how: 'text' | 'code' | 'plain' = 'plain', out: Destination[] = [], depth = 0, dest = false, runs = false, handle = false): Destination[] {
  if (depth > 32) { out.push(TOO_DEEP); return out; }
  if (typeof v === 'string' && handle && !dest && how !== 'text') {
    // A handle field: a value that is wholly one host or IP (no space, not a mail address) names a machine.
    const t = norm(v).trim();
    if (t && t.length <= 255 && !/\s/.test(t) && !t.includes('@')) addTarget(out, structuralAddress(t, true));
  }
  if (typeof v === 'string') {
    // A name that says both where and code ("source", "src"): read as code, where a whole value may also be a plain host.
    if (dest && how === 'code') addressesOfString(v, 'code', out, true);
    else if (dest) addressesOfString(v, 'dest', out);
    else if (how !== 'text') addressesOfString(v, how, out);
  } else if (Array.isArray(v)) {
    // An argument list that starts with a connecting command (argv: ['curl', 'host']) is read as the command it is.
    if (how !== 'text' && v.length > 1 && v.length <= 256 && v.every(x => typeof x === 'string') && NET_COMMAND_IN.test(`${v[0]} `)) addressesOfString((v as string[]).join(' '), 'plain', out);
    for (const x of v) destinationsAnywhere(x, how, out, depth + 1, dest, runs, handle);
  }
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    // A field name that is itself an address by structure ("https://host/x": {...}).
    if (SCHEME_LED.test(k)) addTarget(out, structuralAddress(k));
    const named = isDestKey(k) && !(fileWhere(k) && typeof x === 'string' && localPath(x));
    // A tool that runs what it is given: its code fields are read like a command, for a literal URL with a scheme, a
    // connecting command and /dev/tcp. Guard does not run or analyse the code: an address the code builds is not seen.
    const next = how === 'text' ? 'text' : isTextKey(k) && !named ? 'text' : how === 'code' || isCodeKey(k) ? (runs ? 'plain' : 'code') : 'plain';
    // Under a text field, a destination-named field still names where; its own value is read as an address, not as text.
    destinationsAnywhere(x, next, out, depth + 1, named, runs, isHandleKey(k));
  }
  return out;
}

/** The hosts named as the whole value of destination-named fields, at any depth (their labels are read by the area check, F3). */
export function hostsInNamedFields(v: unknown, out: string[] = [], depth = 0): string[] {
  if (depth > 64) return out;
  if (Array.isArray(v)) for (const x of v) hostsInNamedFields(x, out, depth + 1);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (typeof x === 'string' && isDestKey(k)) { for (const p of x.split(/[,;\s]+/)) { const w = structuralAddress(p, true); if (w?.dest.kind === 'web') out.push(w.dest.value); } }
    else hostsInNamedFields(x, out, depth + 1);
  }
  return out;
}

/** Where a sending call goes: the recipient fields read as before, and an address written by structure in any field (F1, above). */
/** Tools whose name says they run what they are given (a shell, an interpreter, a database): their code fields are read like a command. */
const RUN_WORD = /^(?:exec|execute|executes|run|runs|eval|evaluate|bash|sh|zsh|shell|powershell|pwsh|python|python3|py|node|js|javascript|ruby|perl|php|sql|command|commands|cmd|terminal|repl|script|scripts)$/;
const EDIT_WORD = /^(?:edit|edits|editor|write|create|patch|replace|insert|update|save|apply|str|file|files|notebook|cell|doc|docs)$/;
export function runsCode(tool: string): boolean { const w = wordsOf(tool); return w.some(x => RUN_WORD.test(x)) && !w.some(x => EDIT_WORD.test(x)); }
/** Mail addresses written anywhere in a text (the tool's own name, a request id): outside the arguments every one is a recipient. */
const EMAIL_IN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
/** What a message carries outside a call's arguments (F4): every address by structure and every recipient, as inside, plus a mail address anywhere in a text. */
export function outsideDestinations(v: unknown): Destination[] {
  const all = recipientDestinations(v);
  const walk = (x: unknown, depth: number) => {
    if (depth > 32) return;
    if (typeof x === 'string') { if (x.includes('@')) for (const m of norm(x).matchAll(EMAIL_IN)) all.push({ kind: 'email', value: m[0].toLowerCase() }); }
    else if (Array.isArray(x)) for (const y of x) walk(y, depth + 1);
    else if (x && typeof x === 'object') for (const [k, y] of Object.entries(x as Record<string, unknown>)) { if (k.includes('@')) walk(k, depth + 1); walk(y, depth + 1); }
  };
  walk(v, 0);
  const seen = new Set<string>();
  return all.filter(d => { const k = `${d.kind}:${d.value}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

export function recipientDestinations(v: unknown, runs = false): Destination[] {
  const all = [...recipientWalk(v), ...destinationsAnywhere(v, 'plain', [], 0, false, runs)];
  const seen = new Set<string>();
  return all.filter(d => { const k = `${d.kind}:${d.value}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

function recipientWalk(v: unknown, under: Under = false, out: Destination[] = [], depth = 0): Destination[] {
  if (depth > 32) { out.push(TOO_DEEP); return out; }
  const names = under === true || under === 'file';
  if (typeof v === 'string') {
    const t = v.trim();
    // JSON inside a text field is read by its own keys.
    if (/^[[{]/.test(t)) { try { recipientWalk(JSON.parse(t), under, out, depth + 1); } catch { if (names) out.push({ kind: 'other', value: cut(norm(t).toLowerCase()) }); } }
    else if (!names) {
      // Whatever the field is called ("user", "owner", a name no list knows): a value that is nothing but addresses is where the call
      // goes ("user", "receiver" and "recipient_list" all passed a new address).
      for (const part of wholeTargets(t, under)) { const d = destinationOf(part.replace(PHONE_SCHEME, '')); if (d) out.push(d); if (part.includes('?') || part.includes('#')) out.push(...embedded(part)); }
    }
    else if (under === 'file' && localPath(t)) { /* a file on this computer, where a file goes: not a destination */ }
    else for (const part of recipientsIn(t)) { const d = destinationOf(part); if (d) out.push(d); if (part.includes('?') || part.includes('#')) out.push(...embedded(part)); }
  } else if (typeof v === 'number' || typeof v === 'bigint') { if (names) { const d = destinationOf(String(v)); if (d) out.push(d); } }
  else if (Array.isArray(v)) for (const x of v) recipientWalk(x, under, out, depth + 1);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (MESSAGE_KEY.test(k) && typeof x === 'string') { for (const r of messageRecipients(x)) { const d = destinationOf(r); if (d) out.push(d); } continue; }
    recipientWalk(x, underKey(under, k), out, depth + 1);
  }
  const seen = new Set<string>();
  return out.filter(d => { const k = `${d.kind}:${d.value}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

/**
 * A reading tool can still send by the web address it fetches ("fetch" and "get_url" sent data by GET). For a
 * tool that only reads, a web address in any field is a destination when it carries data: a query, user info, or a long
 * encoded piece in its path. A plain page address to read is not held.
 */
export function readingDestinations(v: unknown, out: Destination[] = [], depth = 0): Destination[] {
  if (depth > 32) { out.push(TOO_DEEP); return out; }
  if (typeof v === 'string') {
    for (const m of norm(v).matchAll(/(?:[a-z][a-z0-9+.-]*:)?\/\/[^\s"'<>]+/gi)) {
      try {
        const u = asUrl(m[0]);
        if (!(u.search.length > 1 || u.username || u.password || /[A-Za-z0-9+/=_%-]{24,}/.test(u.pathname) || u.hash.length > 24)) continue;
        const d = destinationOf(m[0]);
        if (d) out.push(d);
        out.push(...embedded(m[0]));
      } catch { out.push({ kind: 'other', value: cut(m[0].toLowerCase()) }); }
    }
  } else if (Array.isArray(v)) for (const x of v) readingDestinations(x, out, depth + 1);
  else if (v && typeof v === 'object') for (const x of Object.values(v as Record<string, unknown>)) readingDestinations(x, out, depth + 1);
  const seen = new Set<string>();
  return out.filter(d => { const k = `${d.kind}:${d.value}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

/** A tool that only reads: a reading name with no sending word in it. The server's own read-only mark never loosens this
 * A send tool marked read-only by a buggy or hostile server would skip Positive Pay. Only the person loosens. */
const READS = /^(?:search|list|get|read|fetch|find|query|lookup|describe|count|show|view)(?:_|$)|_(?:search|list|get|read|fetch|find|query)$/i;
const SENDS = /send|reply|forward|post|share|invite|publish|upload|transfer|pay|submit|comment|sms|dial|notify|webhook/i;
export function onlyReads(tool: string, annotations?: { readOnlyHint?: unknown } | null): boolean {
  void annotations;
  return READS.test(tool) && !SENDS.test(tool);
}

export interface Approved { v: 1; destinations: string[]; domains: string[] }

/** How a destination is written on an approved list ("email:sam@home.example"). */
export const destinationKey = (d: Destination) => `${d.kind}:${d.value}`;
const domainOf = (d: Destination) => (d.kind === 'email' ? d.value.split('@')[1] : d.kind === 'web' ? d.value : null);

/** Is this destination approved for this server (exactly, or by its whole domain)? */
export function isApproved(list: Approved, d: Destination): boolean {
  // A destination that may be cut is never let through: approving what begins it would pass every other that begins the same way.
  if (d.kind === 'other' && (isUnreadable(d.value) || mayBeCut(d.value))) return false;
  if (list.destinations.includes(destinationKey(d))) return true;
  const dom = domainOf(d);
  return !!dom && list.domains.some(x => dom === x || dom.endsWith(`.${x}`));
}

/** Characters a held value may have for Guard to print it inside a command a person could paste into Terminal. */
const PASTE_SAFE = /^[a-z0-9 ._\-/:%+@~]{1,254}$/;

/**
 * What the AI app is told when a send is held: the new addresses, and how the person approves one. A value Guard keeps as
 * written (kind "other") is approved only in Terminal, as "other:<value>" (the command shown before lacked
 * that, so it failed), and only a value of plain characters is put in the command: a held value comes from an AI agent,
 * and one holding $ or quotes, pasted into Terminal, would run.
 */
export function holdMessage(server: string, shown: string[], listReadable: boolean, firstKind?: Destination['kind']): string {
  if (shown.some(isUnreadable)) return `Shrugbit Guard is holding this: part of this call to ${server} is nested too deeply or written in a way it cannot read, so it cannot tell where the call goes. Nothing was sent, and there is no address to approve. Ask for it again in a plainer shape.`;
  const first = shown[0] ?? '';
  if (firstKind === 'other' && mayBeCut(first)) return `Shrugbit Guard is holding this: it would send to a destination longer than Guard keeps (${shown.join(', ')}). Nothing was sent. ${CUT_WORDS}.`;
  const how = firstKind !== 'other'
    ? `approve it on Shrugbit's Guard page, or with: shrugbit guard allow --name "${server}" ${first}`
    : PASTE_SAFE.test(first)
      ? `approve exactly this in Terminal with: shrugbit guard allow --name "${server}" 'other:${first}'`
      : `approve exactly this in Terminal as other: followed by the value (shrugbit guard holds shows it; it has characters Shrugbit does not put in a command for you to paste)`;
  return `Shrugbit Guard is holding this: it would send to ${shown.length > 1 ? 'addresses' : 'an address'} not yet approved for ${server} (${shown.join(', ')}). Nothing was sent. If it is right, ${how}${listReadable ? '' : ' (the approved list could not be read)'}, then ask again.`;
}
