/**
 * The options of `shrugbit guard... -- <command>`, read in order. They were found by searching the whole list,
 * so a server whose name was itself an option ("--name --trust-destinations", which `guard wrap` writes from an app's
 * settings) turned that protection off. Now a value belongs to the option before it and is never read as an option.
 */
export interface GuardArgs {
  name?: string; allowAreas: Array<'health' | 'money' | 'beliefs'>; allowMedia: boolean; trustDestinations: boolean; allowSecretsOut: boolean;
  /** `--max-answer-kb <n>`: the largest answer Guard checks for this server, 16 to 2048 KB. Unset: 256. */
  maxAnswerKb?: number;
  /** A --max-answer-kb value that is not a whole number. A Guard run is refused for it before this is read (guardOptionProblem). */
  badMaxAnswerKb?: string;
  /** `--no-ask`: never ask the person inside the AI app about a new address; hold it for the Guard page. */
  /** true: never ask in the app; false: the person opted in (--ask-in-app). Unset: not asked (F7: an app's own code could answer). */
  noAsk?: boolean;
  /** `--read-only <tool,tool>`: tools the person says only read; held only for web addresses that carry data. Secrets are checked for them too. */
  readOnlyTools?: string[];
}

const WITH_VALUE = new Set(['--name', '--allow-areas', '--max-answer-kb', '--read-only']);
const SWITCHES = new Set(['--allow-media', '--trust-destinations', '--allow-secrets-out', '--no-ask', '--ask-in-app']);

/**
 * What is wrong with the options of a Guard run, as one sentence, or null (`--max-answer-kb=64`,
 * `--noask`, `--no-ask=yes`, `--name=M` and `--nmae M` were ignored, and Guard ran looser than asked). `options` are the words between
 * "guard" and the "--" that starts the server's command. Anything this does not understand means Guard does not start.
 */
export function guardOptionProblem(options: string[]): string | null {
  const echo = (s: string) => s.slice(0, 40).replace(/[^\x20-\x7e]/g, '?');
  const seen = new Set<string>();
  for (let i = 0; i < options.length; i++) {
    const a = options[i];
    if (WITH_VALUE.has(a)) {
      const v = options[++i];
      if (v === undefined) return `${a} needs a value after it.`;
      // A value left out, with the next option swallowed in its place (`--name --no-ask` started with the questions on).
      if (v.startsWith('--')) return `${a} needs a value after it, and "${echo(v)}" reads as an option.`;
      if (!v.trim()) return `${a} was given an empty value.`;
      if (seen.has(a)) return `${a} is given twice.`;
      seen.add(a);
      if (a === '--max-answer-kb' && !/^\d{1,9}$/.test(v.trim())) return `--max-answer-kb takes a whole number of KB from 16 to 2048, and "${echo(v)}" is not one.`;
    } else if (!SWITCHES.has(a)) {
      const eq = a.indexOf('=');
      if (eq > 0) return `"${echo(a.slice(0, eq))}=..." is not understood: an option and its value are two words, and a switch takes no value.`;
      return `Guard does not know "${echo(a)}".`;
    }
  }
  return null;
}

/** `before` is everything before the "--" that starts the server's command (the program and "guard" may be in it). */
export function parseGuardArgs(before: string[]): GuardArgs {
  const out: GuardArgs = { allowAreas: [], allowMedia: false, trustDestinations: false, allowSecretsOut: false };
  for (let i = 0; i < before.length; i++) {
    const a = before[i];
    if (WITH_VALUE.has(a)) {
      const v = before[i + 1];
      i++;
      if (v === undefined) continue;
      if (a === '--name') out.name = v;
      else if (a === '--max-answer-kb') {
        // Out of range is brought into range (16 to 2048, in guard-checks.ts answerLimit); not a whole number keeps 256.
        if (/^\d{1,9}$/.test(v.trim())) out.maxAnswerKb = Number(v.trim());
        else out.badMaxAnswerKb = v;
      } else if (a === '--read-only') out.readOnlyTools = v.split(',').map(x => x.trim().slice(0, 80)).filter(Boolean);
      else out.allowAreas = v.split(',').map(x => x.trim()).filter((x): x is 'health' | 'money' | 'beliefs' => x === 'health' || x === 'money' || x === 'beliefs');
    } else if (SWITCHES.has(a)) {
      if (a === '--allow-media') out.allowMedia = true;
      else if (a === '--no-ask') out.noAsk = true;
      else if (a === '--ask-in-app') { if (out.noAsk !== true) out.noAsk = false; }
      else if (a === '--trust-destinations') out.trustDestinations = true;
      else out.allowSecretsOut = true;
    }
  }
  return out;
}
