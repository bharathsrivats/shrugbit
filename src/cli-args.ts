/**
 * The command line's argument checks, help text and plain error sentences (2026-11-18, from the hostile-user pass).
 * Pure functions with no vault, no port and no file access, so a test can run every one without starting anything.
 * `src/index.ts` calls `precheck` before any command runs: a bad port, a missing option value, an unknown command or a
 * request for help is answered here, and nothing else starts.
 */
import path from 'node:path';
import { guardOptionProblem } from './guard/guard-args.js';

/** The subcommands of `shrugbit helper` that do not collide with the caretaker's own (`caretaker on|off` is the agent's switch). */
const HELPER_ONLY = new Set(['locked', 'status', 'model', 'run', 'forget', 'rule']);

/**
 * One name in the command line (2026-12-03): `shrugbit caretaker suggest <sub>` is `shrugbit helper <sub>`, and so is
 * `shrugbit caretaker <sub>` for a helper subcommand the caretaker does not have. `helper` stays as the older name. Applied once, before
 * every check, so the new name gets exactly the checks and the handler of the old one. Nothing else is rewritten.
 */
export function canonicalArgs(args: string[]): string[] {
  if (args[0] !== 'caretaker') return args;
  if (args[1] === 'suggest') return ['helper', ...args.slice(2)];
  if (args[1] !== undefined && HELPER_ONLY.has(args[1])) return ['helper', ...args.slice(1)];
  return args;
}

/** A mistake in what the person typed: one plain sentence, nothing changed, exit code 1. */
export class UsageError extends Error { constructor(m: string) { super(m); this.name = 'UsageError'; } }

export interface CommandInfo { name: string; usage: string; summary: string; more?: string[] }

/** Every command, in the order the help lists them. Each line is checked against the command table in tests/cli-args.test.ts. */
export const COMMANDS: CommandInfo[] = [
  { name: 'status', usage: 'shrugbit [status]', summary: 'Show where the vault is and how many notes it holds (changes nothing).' },
  { name: 'serve', usage: 'shrugbit serve [port] [--mcp-port <port>] [--workspace <name>]', summary: 'Start Shrugbit: its page on [port] (default 3456) and the door for AI apps on the next port (default 3457).', more: ['A port is a whole number from 1024 to 65535.'] },
  { name: 'open', usage: 'shrugbit open [port] [--workspace <name>] [--print]', summary: 'Open Shrugbit in the browser (or --print the link).' },
  { name: 'demo', usage: 'shrugbit demo [--print]', summary: 'Run a demo with made-up notes in a temporary folder; Control-C removes it.' },
  { name: 'doctor', usage: 'shrugbit doctor [port]', summary: 'Check this computer (Node.js, the local AI, ports, disk).' },
  { name: 'selftest', usage: 'shrugbit selftest [--copy] [--json]', summary: 'Check Shrugbit itself: nothing leaves, files encrypted, history intact, Iron Chest, Guard.' },
  { name: 'connect', usage: 'shrugbit connect "Claude Desktop" | Cursor [--undo] [--dry-run]', summary: 'Connect an AI app: a connection, Shrugbit in its settings, Guard in front of its other tools. --undo puts it back; --dry-run shows what would be written and writes nothing.' },
  { name: 'guard', usage: 'shrugbit guard --name <name> [--allow-areas health,money,beliefs] [--allow-media] [--allow-secrets-out] [--max-answer-kb <16 to 2048>] [--no-ask] [--trust-destinations] -- <server command>', summary: 'Put the gate in front of one tool server.', more: [
    'shrugbit guard wrap --app "Claude Desktop" | Cursor (or --config <settings file>) [--yes]   guard every tool server in an app (preview unless --yes)',
    'shrugbit guard unwrap --app <app> (or --config <settings file>)   put the settings back',
    'shrugbit guard allow --name <server> <address> [--domain]   approve a destination once',
    'shrugbit guard holds   what was held',
    'shrugbit guard reset-guesses [--name <server>]   let a server held for guessing continue'] },
  { name: 'grant', usage: 'shrugbit grant add --vendor <name> [--kinds a,b] [--shares personal,public] [--days N] [--proposals] | grant list | grant revoke <id>', summary: 'Make, list or end a connection by hand.' },
  { name: 'caretaker', usage: 'shrugbit caretaker suggest on | off | locked on|off | status | model <name> | run [--limit N] | forget | rule on|off <tag>', summary: 'Caretaker: a model on this computer suggests one of your own tags for a waiting sentence, shown only when the sorter agrees. It only suggests; nothing reaches an app without your answer.', more: [
    'status, model, run, forget, locked and rule also work right after "caretaker" (shrugbit caretaker status).',
    'Your own sorting agent as an extra caretaker (off by default): it can only make things more private by itself; anything else waits for you.',
    'shrugbit caretaker on | off   the switch for your own sorting agent (not the suggestions above: those are "caretaker suggest on|off")',
    'shrugbit caretaker add --vendor <name> [--shares public,personal] [--silos learning,interests] [--days N]',
    'shrugbit caretaker preferences "<text>" | changes | undo <id> | keep <id> | accept <id> <code> | dismiss <id>'] },
  { name: 'helper', usage: 'shrugbit helper on | off | locked on|off | status | model <name> | run [--limit N] | forget | rule on|off <tag>', summary: 'The older name for "shrugbit caretaker suggest": the same subcommands, the same checks.' },
  { name: 'models', usage: 'shrugbit models status | install [NAME...]', summary: 'Which models Shrugbit uses, with size and licence, and which are on this computer. install downloads through Ollama only after you type yes; it never installs Ollama.' },
  { name: 'export', usage: 'shrugbit export [--preset device|shareable|public] [--budget <tokens>] [--for <who>] [--out <file>]', summary: 'Write a summary of what you chose to share, to the screen or to a file.' },
  { name: 'backup', usage: 'shrugbit backup [--out <file.sbv>] [--out-dir <folder> --keep <n>] [--with-connections] | backup verify <file.sbv>', summary: 'One sealed backup of the whole vault, or check one without writing anything.' },
  { name: 'backup-server', usage: 'shrugbit backup-server connect [--location <name>] | push <file.sbv> | list | restore <name> [--to <new folder>] [--out <file>] | forget', summary: 'Keep a sealed copy of your backups on a small Hetzner server you rent with your own token (asked for on the keyboard, never as an argument).', more: ['connect rents the smallest server (prices come from Hetzner and are shown before you type the server name to confirm); push sends a sealed backup and checks the copy by its hash; list shows what it holds; restore brings one back, checks its hash and opens it on this Mac only; forget deletes the server.', 'Runs only when you type it. The server holds sealed files only; it cannot run Shrugbit, and phone mode needs this Mac on.'] },
  { name: 'standby', usage: 'shrugbit standby on | add <connection id> <name> | list | remove <sb_id> | push | pull-log | off | destroy', summary: 'A read-only copy, on your own backup server, of what chosen apps may read, so they can read it while this Mac is off (no questions: the model stays on this Mac).', more: ['on asks for a standby passphrase (typed, never an argument) and sends the sealed key and the first copy; add makes a standby connection that follows one Mac connection; remove ends one; push sends a fresh copy; pull-log takes the server\'s record of reads back into the Ledger; off ends everything and removes the copies from the server; destroy, with the key a vault or its backup holds, removes the copies and the sealed key and refuses standby apps, and can do nothing else.'] },
  { name: 'standby-serve', usage: 'shrugbit standby-serve', summary: 'On your own server only: serve the standby copy to your apps (behind HTTPS). Needs SHRUGBIT_PUBLIC_URL, SHRUGBIT_STANDBY_IN and SHRUGBIT_STANDBY_OUT.' },
  { name: 'restore', usage: 'shrugbit restore <file.sbv> --to <new folder> [--encrypt] [--keychain]', summary: 'Restore a backup into a new, empty folder.' },
  { name: 'panic', usage: 'shrugbit panic', summary: 'Pause every connected app at once and lock the vault when it is encrypted. Nothing is deleted.' },
  { name: 'resume', usage: 'shrugbit resume [all | <connection id> ...]', summary: 'Let paused apps back in.' },
  { name: 'workspace', usage: 'shrugbit workspace [list] | workspace create <name> [--color #2563eb] | workspace forget <name>', summary: 'Separate vaults for separate clients or projects.' },
  { name: 'phone', usage: 'shrugbit phone start | status | stop | allow | extend [--for 1h|4h|8h|24h|never] [--workspace <name>]', summary: 'Phone access for the Shrugbit that is running.' },
  { name: 'vault-init', usage: 'shrugbit vault-init', summary: 'Encrypt a new vault with a passphrase before it is served (cloud servers).' },
  { name: 'mcp', usage: 'shrugbit mcp [--http [--port <port>] [--host <host>]]', summary: 'The door an AI app starts itself (standard input and output, or HTTP with --http).' },
  { name: 'health', usage: 'shrugbit health [port]', summary: 'Exit 0 when this computer\'s Shrugbit answers, 1 otherwise (for Docker and similar).' },
  { name: 'demo-shops', usage: 'shrugbit demo-shops', summary: 'Start the demo shops the demo talks to.' },
  { name: 'rewards', usage: 'shrugbit rewards verify <file>', summary: 'Experimental, simulated: check a saved rewards statement or ledger export offline.' },
  { name: 'version', usage: 'shrugbit version', summary: 'Print the version (also --version, -v).' },
  { name: 'help', usage: 'shrugbit help [command]', summary: 'This list (also --help, -h); "shrugbit <command> --help" shows one command.' },
];
const NAMES = COMMANDS.map(c => c.name);
const HELPERS = new Set(['--help', '-h', 'help']);

export function helpText(): string {
  const w = Math.max(...COMMANDS.map(c => c.name.length));
  return [
    'Shrugbit keeps what AI apps know about you on your computer.',
    '',
    'Usage: shrugbit <command> [options]',
    '',
    ...COMMANDS.map(c => `  ${c.name.padEnd(w)}  ${c.summary}`),
    '',
    'Run "shrugbit <command> --help" for one command. Running "shrugbit" alone shows the status.',
  ].join('\n');
}

export function commandHelp(name: string): string {
  const c = COMMANDS.find(x => x.name === name);
  if (!c) return helpText();
  return [`${c.summary}`, '', `Usage: ${c.usage}`, ...(c.more ? ['', ...c.more] : [])].join('\n');
}

/** The real command a mistyped one most likely meant, or null when nothing is close. */
export function nearestCommand(typed: string): string | null {
  const t = typed.toLowerCase();
  // An abbreviation: three letters or more that only one command starts with ("doc" is doctor, "demo-" is demo-shops).
  if (t.length >= 3) {
    const starts = NAMES.filter(n => n !== 'help' && n !== 'status' && n.startsWith(t) && n !== t);
    if (starts.length === 1) return starts[0];
  }
  let best: string | null = null;
  let bestD = Infinity;
  for (const n of NAMES) {
    if (n === 'help' || n === 'status') continue;
    const d = distance(t, n);
    if (d < bestD) { bestD = d; best = n; }
  }
  if (best === null) return null;
  const limit = best.length <= 4 ? 1 : 2;
  return bestD <= limit || (t.length >= 3 && best.startsWith(t)) ? best : null;
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length];
}

/** Words a person typed are echoed back with every terminal control character (escape codes, carriage return, bell) turned into "?". */
export const safeEcho = (s: string): string => s.replace(/[\u0000-\u001f\u007f-\u009f]/g, '?');

/** A port: a whole number from 1024 to 65535. `what` names it in the sentence ("the page port", "--mcp-port"). */
export function parsePort(raw: string, what: string): number {
  const bad = () => new UsageError(`"${safeEcho(raw.slice(0, 40))}" is not a port number${what ? ` (${what})` : ''}. Use a whole number from 1024 to 65535, for example: shrugbit serve 3456. Nothing was started.`);
  if (!/^\d{1,6}$/.test(raw)) throw bad();
  const n = Number(raw);
  if (n < 1024 || n > 65535) throw bad();
  return n;
}

/** The options that take a value, per command (and per subcommand where they differ). Switches are never listed. */
const VALUE_OPTIONS: Record<string, string[]> = {
  serve: ['--workspace', '--mcp-port'],
  open: ['--workspace'],
  workspace: ['--color'],
  mcp: ['--host', '--port'],
  export: ['--preset', '--budget', '--for', '--out'],
  connect: ['--app'],
  grant: ['--vendor', '--kinds', '--shares', '--days'],
  helper: ['--limit'],
  backup: ['--out', '--out-dir', '--keep'],
  restore: ['--to'],
  'backup-server': ['--location', '--to', '--out'],
  'standby-serve': ['--port'],
  phone: ['--for', '--workspace'],
  'guard wrap': ['--app', '--config'],
  'guard unwrap': ['--app', '--config'],
  'guard allow': ['--name'],
  'guard reset-guesses': ['--name'],
};
const WHAT: Record<string, string> = { '--out': 'a file name', '--out-dir': 'a folder', '--to': 'a folder', '--config': 'a settings file', '--app': 'an app name', '--name': 'a name', '--workspace': 'a workspace name', '--mcp-port': 'a port number', '--port': 'a port number', '--keep': 'a number', '--days': 'a number', '--limit': 'a number', '--budget': 'a number', '--preset': 'device, shareable or public', '--for': 'a value', '--color': 'a color such as #2563eb', '--host': 'an address', '--vendor': 'a name', '--kinds': 'a list', '--shares': 'a list' };

function valueOptionsFor(args: string[]): string[] {
  const c = args[0];
  if (c === 'guard') {
    const sub = args[1];
    if (sub === 'wrap' || sub === 'unwrap' || sub === 'allow' || sub === 'reset-guesses') return VALUE_OPTIONS[`guard ${sub}`];
    return []; // a Guard run for an AI app: values there may be anything, and every word after "--" is the server's own
  }
  return VALUE_OPTIONS[c] ?? [];
}

/** Words that belong to the command itself: everything before a "--" (a server's command follows it and is never read here). */
const own = (args: string[]): string[] => { const i = args.indexOf('--'); return i >= 0 ? args.slice(0, i) : args; };

/** The words that are neither an option nor an option's value. */
export function positionals(args: string[]): string[] {
  const vals = new Set(valueOptionsFor(args));
  const out: string[] = [];
  const a = own(args);
  for (let i = 1; i < a.length; i++) {
    if (vals.has(a[i])) { i++; continue; }
    if (a[i].startsWith('--')) continue;
    out.push(a[i]);
  }
  return out;
}

/**
 * Everything a command that writes, sends or lets an app in will take (2026-11-26, audit: `export --preset=public` was ignored and
 * personal notes were written). Anything else is refused before the command touches anything. Keys are the command, or the command and
 * its subcommand; `words` is how many plain words may follow. A command that only reads is not listed. Neither is a stop (`panic`,
 * `standby off`): both read no argument, and a mistyped stop must still stop. A Guard run has its own check (guard/guard-args.ts).
 */
interface Takes { values?: string[]; switches?: string[]; words?: number }
const ANY = Number.POSITIVE_INFINITY;
const TAKES: Record<string, Takes> = {
  export: { values: VALUE_OPTIONS.export },
  backup: { values: VALUE_OPTIONS.backup, switches: ['--with-connections'] },
  'backup verify': { words: 1 },
  rewards: {},
  'rewards verify': { words: 1 },
  restore: { values: ['--to'], switches: ['--encrypt', '--keychain'], words: 1 },
  serve: { values: VALUE_OPTIONS.serve, switches: ['--with-shops', '--print'], words: 1 },
  open: { values: ['--workspace'], switches: ['--print'], words: 1 },
  demo: { switches: ['--print'] },
  mcp: { values: VALUE_OPTIONS.mcp, switches: ['--http'] },
  connect: { values: ['--app'], switches: ['--undo', '--dry-run'], words: ANY },
  resume: { words: ANY },
  'vault-init': {},
  workspace: {},
  'workspace list': {},
  'workspace create': { values: ['--color'], words: ANY },
  'workspace forget': { words: ANY },
  grant: {},
  'grant list': {},
  'grant add': { values: VALUE_OPTIONS.grant, switches: ['--proposals'] },
  'grant revoke': { words: 1 },
  helper: {},
  'helper on': {},
  'helper off': {},
  'helper locked': { words: 1 },
  'helper status': {},
  'helper model': { words: 1 },
  'helper run': { values: ['--limit'] },
  models: {},
  'models status': {},
  'models install': { words: ANY },
  'helper forget': {},
  // A standing rule for one everyday tag (connect/helper-rule.ts): on or off, then the tag. Until 2026-12-03 this key was missing, so the
  // argument check refused every `helper rule` command before it ran.
  'helper rule': { words: 2 },
  'guard wrap': { values: VALUE_OPTIONS['guard wrap'], switches: ['--yes'] },
  'guard unwrap': { values: VALUE_OPTIONS['guard unwrap'] },
  'guard allow': { values: ['--name'], switches: ['--domain'], words: 1 },
  'guard holds': {},
  'guard reset-guesses': { values: ['--name'] },
  'standby on': {},
  'standby add': { words: ANY },
  'standby list': {},
  'standby remove': { words: 1 },
  'standby push': {},
  'standby pull-log': {},
  'standby reset-log': {},
  'backup-server connect': { values: ['--location'] },
  'backup-server push': { words: 1 },
  'backup-server list': {},
  'backup-server restore': { values: ['--to', '--out'], words: 1 },
  'backup-server forget': {},
  'phone start': { values: ['--for', '--workspace'] },
  'phone status': { values: ['--workspace'] },
  'phone stop': { values: ['--workspace'] },
  'phone allow': { values: ['--workspace'] },
  'phone extend': { values: ['--workspace'] },
};

/** Refuses any argument the command does not take, naming it. Nothing is ever ignored. */
function checkTaken(args: string[]): void {
  const command = args[0];
  const key = args[1] !== undefined && Object.hasOwn(TAKES, `${command} ${args[1]}`) ? `${command} ${args[1]}` : command;
  const dash = args.indexOf('--');
  if (key === 'guard' && dash >= 0) { // a Guard run: its options come before "--", the tool server's own command after it
    const problem = guardOptionProblem(args.slice(1, dash));
    if (problem) throw new UsageError(`Shrugbit Guard did not start: ${problem} Run "shrugbit guard --help" for the usage. Nothing was started.`);
  }
  if (!Object.hasOwn(TAKES, key)) return; // a command that only reads, a stop, a Guard run, or a subcommand its own handler refuses
  const takes = TAKES[key];
  const echo = (s: string) => safeEcho(s.slice(0, 40));
  const refuse = (what: string) => new UsageError(`${what} Run "shrugbit ${command} --help" for the usage. Nothing was changed.`);
  const given = new Map<string, string>();
  const words: string[] = [];
  for (let i = key === command ? 1 : 2; i < args.length; i++) {
    const a = args[i];
    if (takes.values?.includes(a)) {
      const v = args[++i];
      if (v === undefined || v.startsWith('--')) throw refuse(`${a} needs ${WHAT[a] ?? 'a value'} after it, and none was given.`);
      if (!v.trim()) throw refuse(`${a} was given an empty value.`);
      if (given.has(a)) throw refuse(`${a} is given twice.`);
      given.set(a, v);
    } else if (takes.switches?.includes(a)) given.set(a, '');
    else if (a.startsWith('-')) {
      const eq = a.indexOf('=');
      const name = eq > 0 ? a.slice(0, eq) : a;
      if (eq > 0 && takes.values?.includes(name)) throw refuse(`"${echo(name)}=..." is not understood: write the option and its value as two words, ${name} <value>.`);
      throw refuse(`shrugbit ${key} does not take "${echo(eq > 0 ? `${name}=...` : name)}".`);
    } else {
      words.push(a);
      if (words.length > (takes.words ?? 0)) throw refuse(`shrugbit ${key} does not take "${echo(a)}": it is one word more than the command uses.`);
    }
  }
  const both = (x: string, y: string) => { if (given.has(x) && given.has(y)) throw refuse(`${x} and ${y} cannot be used together: one of them would be ignored.`); };
  if (key === 'backup') {
    both('--out', '--out-dir');
    const keep = given.get('--keep');
    if (keep !== undefined && !given.has('--out-dir')) throw refuse('--keep works only with --out-dir <folder>.');
    if (keep !== undefined && !/^[1-9]\d{0,5}$/.test(keep)) throw refuse(`--keep takes a whole number from 1, and "${echo(keep)}" is not one.`);
  }
  if (command === 'guard') both('--app', '--config');
  if (key === 'connect' && given.has('--app') && words.length) throw refuse(`Name the app once: "${echo(words[0])}" and --app were both given.`);
  if (key === 'resume' && words.length > 1 && words.includes('all')) throw refuse('"all" cannot be given with other words.');
}

/**
 * Everything wrong with the arguments that can be seen without running anything: throws a UsageError with one plain sentence.
 * Returns normally when the command may run.
 */
export function checkArgs(args: string[]): void {
  const command = args[0];
  if (!command) return;
  const a = own(args);
  for (const opt of valueOptionsFor(args)) {
    for (let i = 1; i < a.length; i++) {
      if (a[i] !== opt) continue;
      const v = a[i + 1];
      if (v === undefined || v.startsWith('--')) throw new UsageError(`${opt} needs ${WHAT[opt] ?? 'a value'} after it, and none was given. Run "shrugbit ${command} --help" for the usage. Nothing was changed.`);
      i++;
    }
  }
  if (command === 'backup-server' || command === 'standby') {
    // The Hetzner token is typed on the keyboard when asked: never an argument (it would sit in the process list and the shell's history).
    for (const w of a.slice(1)) {
      if (/^--?[a-z-]*(token|secret|password|passphrase|key)[a-z-]*(=|$)/i.test(w) || /^[A-Za-z0-9_-]{40,}$/.test(w)) {
        throw new UsageError('A token is never taken as an argument: it would stay in your shell history and be visible to other programs. Run the command and paste the token when it asks (nothing is shown as you paste). Nothing was changed.');
      }
    }
  }
  if (command === 'serve') {
    const pos = positionals(args);
    if (pos.length > 1) throw new UsageError(`serve takes one port number, and "${safeEcho(pos[1].slice(0, 40))}" is a second word. Run "shrugbit serve --help". Nothing was started.`);
    const wsPort = args.includes('--workspace'); // a workspace brings its own port when none is typed
    let page: number | null = null;
    if (pos.length) page = parsePort(pos[0], 'the port for the page');
    const i = a.indexOf('--mcp-port');
    if (i >= 0) {
      const door = parsePort(a[i + 1], 'the port for AI apps, after --mcp-port');
      const pagePort = page ?? (wsPort ? null : 3456); // a workspace brings its own port, which is not known here
      if (pagePort !== null && door === pagePort) throw new UsageError(`The page and the door for AI apps cannot share port ${door}: give two different ports. Nothing was started.`);
    }
    else if (page !== null && page + 1 > 65535) throw new UsageError(`Port ${page} leaves no next port for AI apps (the next one is ${page + 1}). Choose a page port up to 65534, or give --mcp-port <port>. Nothing was started.`);
    void wsPort;
  }
  if (command === 'doctor' || command === 'health') {
    const pos = positionals(args);
    if (pos.length > 1) throw new UsageError(`${command} takes one port number, and "${safeEcho(pos[1].slice(0, 40))}" is a second word. Run "shrugbit ${command} --help". Nothing was changed.`);
    if (pos.length) parsePort(pos[0], 'the port of the running Shrugbit');
  }
  if (command === 'mcp') {
    const i = a.indexOf('--port');
    if (i >= 0) parsePort(a[i + 1], 'after --port');
  }
  if (command === 'open') {
    const pos = positionals(args).filter(x => x !== 'help');
    if (pos[0] !== undefined) parsePort(pos[0], 'the port of the running Shrugbit');
  }
  checkTaken(args);
}

export type Precheck = { kind: 'run' } | { kind: 'print'; text: string; code: number; stream: 'out' | 'err' };

/**
 * What to do before any command runs. `run` means go on. Anything else is printed and the process ends, touching no vault.
 * No command at all keeps showing the status; `--version` stays with its own handler.
 */
export function precheck(args: string[]): Precheck {
  const command = args[0];
  if (command === undefined) return { kind: 'run' };
  if ((command === '--version' || command === 'version' || command === '-v') && !own(args).slice(1).some(x => x === '--help' || x === '-h')) return { kind: 'run' };
  if (HELPERS.has(command)) {
    const target = command === 'help' ? args[1] : undefined;
    return { kind: 'print', text: target && NAMES.includes(target) ? commandHelp(target) : helpText(), code: 0, stream: 'out' };
  }
  if (!NAMES.includes(command) && command !== '--version' && command !== '-v') {
    const near = nearestCommand(command);
    return { kind: 'print', text: `Unknown command: ${safeEcho(command.slice(0, 60))}${near ? `\nDid you mean ${near}?` : ''}\nRun "shrugbit --help" for the list of commands.`, code: 1, stream: 'err' };
  }
  if (own(args).slice(1).some(a => a === '--help' || a === '-h')) return { kind: 'print', text: commandHelp(command), code: 0, stream: 'out' };
  try { checkArgs(args); } catch (e) {
    if (e instanceof UsageError) return { kind: 'print', text: e.message, code: 1, stream: 'err' };
    throw e;
  }
  return { kind: 'run' };
}

/** `<name>.tmp-<pid>-<hex>` is a write in progress: the person knows the name, not the temporary one. */
const realName = (p: string): string => p.replace(/\.tmp-[^/\\]*$/, '');

/**
 * One plain sentence for an error from the operating system or a JSON parser, naming the path. Null when the error is not one of
 * these (its own message is already a sentence written for a person, or it is a real bug to be seen with SHRUGBIT_DEBUG=1).
 */
export function plainError(e: unknown, file?: string): string | null {
  const err = e as NodeJS.ErrnoException | undefined;
  if (!err || typeof err !== 'object') return null;
  const p = typeof err.path === 'string' ? realName(err.path) : file;
  switch (err.code) {
    case 'EACCES': case 'EPERM': case 'EROFS': {
      if (!p) return 'Shrugbit is not allowed to read or write a file it needs. Check that the folder is yours and not read-only, or set SHRUGBIT_HOME to a folder you can write to. Nothing was changed.';
      const dir = path.dirname(p);
      return `Shrugbit cannot write to ${p}: the folder ${dir} is read-only or belongs to someone else. Make it writable (in Finder: Get Info, Sharing & Permissions), or set SHRUGBIT_HOME to a folder you can write to.`;
    }
    case 'ENOENT': return `There is no file or folder at ${p ?? 'the path Shrugbit was asked to use'}. Check the name and the folder, then run the command again.`;
    case 'EISDIR': return `${p ?? 'The path you gave'} is a folder, but a file was expected here. Give the path of a file.`;
    case 'ENOTDIR': return `${p ?? 'A part of the path'} is a file where a folder was expected. Check the path.`;
    case 'EEXIST': return `${p ?? 'The path'} already exists as something Shrugbit cannot use here: a file where a folder was expected, or a folder where a file was. Choose another name or folder, or move the existing one away. Nothing was changed.`;
    case 'ENAMETOOLONG': return `The name ${p ?? 'of the path'} is too long for this computer. Use a shorter name or a shorter folder path.`;
    case 'ENOTEMPTY': return `The folder ${p ?? 'you named'} is not empty. Choose a new, empty folder.`;
    case 'EBUSY': return `${p ?? 'A file or folder Shrugbit needs'} is in use by another program right now. Close the program using it, wait a moment, and run the command again.`;
    case 'EDQUOT': return `This account's disk space allowance is used up, so Shrugbit could not write${p ? ` ${p}` : ''}. Free some space and run the command again.`;
    case 'EIO': return `The disk reported a read or write error${p ? ` at ${p}` : ''}. Check that the disk or drive is connected and healthy, then run the command again.`;
    case 'ENOSPC': return `This computer's disk is full, so Shrugbit could not write${p ? ` ${p}` : ''}. Free some space and run the command again.`;
    default: break;
  }
  if (err instanceof SyntaxError && /JSON/i.test(err.message)) {
    return file
      ? `${file} is not a valid settings file: ${/end of JSON input/i.test(err.message) ? 'it is empty or cut short' : 'it is not valid JSON'}. Restore the file or fix it, then run the command again. Nothing was changed.`
      : 'A file Shrugbit read is not valid JSON (empty, cut short or damaged). Run the command again with SHRUGBIT_DEBUG=1 to see which file. Nothing was changed.';
  }
  return null;
}

/** What the top-level handler prints for any error: the plain sentence when there is one, else the error's own message. */
export function describeFailure(e: unknown, file?: string): string {
  return plainError(e, file) ?? `Shrugbit: ${(e as Error)?.message ?? String(e)}`;
}

/** The outcome of `grant revoke`, as a sentence and an exit code. */
export function revokeOutcome(id: string | undefined, revoke: (id: string) => boolean): { text: string; code: number; stream: 'out' | 'err' } {
  if (!id || id.startsWith('--')) return { text: 'Which connection? shrugbit grant revoke <id>. List the ids with: shrugbit grant list', code: 1, stream: 'err' };
  return revoke(id) ? { text: `Revoked ${id}`, code: 0, stream: 'out' } : { text: `No active connection with the id ${id}. List them with: shrugbit grant list`, code: 1, stream: 'err' };
}

/** The outcome of `resume`: named ids must exist. `known` are the ids on file; `resume` returns how many it let back in. */
export function resumeOutcome(ids: string[], known: string[], resume: (ids: string[] | 'all') => number | { resumed: number; cannot: Array<{ vendor: string }> }): { text: string; code: number; stream: 'out' | 'err' } {
  const named = ids.length && ids[0] !== 'all' ? ids : null;
  if (named) {
    const missing = named.filter(i => !known.includes(i));
    if (missing.length) return { text: `No connection with the id ${missing.join(', ')}. Nothing was resumed. List them with: shrugbit grant list`, code: 1, stream: 'err' };
  }
  // Counted only when the app can read again; a paused one that cannot (its end date passed, or it is damaged) is named (AUDF1-2).
  const r = resume(named ?? 'all');
  const n = typeof r === 'number' ? r : r.resumed;
  const cannot = typeof r === 'number' ? [] : r.cannot;
  const not = cannot.length ? ` ${cannot.length === 1 ? `${cannot[0].vendor} cannot read again: its connection has` : `${cannot.length} cannot read again (${cannot.map(c => c.vendor).join(', ')}): their connections have`} ended or ${cannot.length === 1 ? 'is' : 'are'} damaged. Connect ${cannot.length === 1 ? 'it' : 'them'} again to use ${cannot.length === 1 ? 'it' : 'them'}.` : '';
  return { text: `${n} app${n === 1 ? '' : 's'} resumed.${not}`, code: 0, stream: 'out' };
}

/**
 * What `shrugbit resume` says when the vault is locked (2026-11-23, PER-13). The command runs in its own process, where a passphrase vault is
 * locked and cannot be opened from here, so it refuses; it used to say only "Shrugbit is locked. Unlock it to continue." This names what became of
 * the apps and the way that works: unlock in the browser, then press Resume on the Share page.
 */
export function resumeLockedText(): string {
  return 'Shrugbit is locked, so no app was let back in: every paused app stays paused. This command cannot ask for your passphrase. Run "shrugbit open", type your passphrase in the browser to unlock Shrugbit, then press Resume on the Share page.';
}
