/**
 * Before an answer leaves for an app, check it against the passages it cites. Deterministic:
 *  - every number and every name in the answer must appear in a cited passage;
 *  - most of each claim's content words must be there too (paraphrase is fine, invention is not);
 *  - a question that asks for a specific person, company or place ("who founded...", "which company...")
 *    must find the asked relation in the cited text, so a neighbouring fact ("the CEO is...") does not
 *    pass for the one asked about; a "who" answer must name someone the passage names;
 *  - nothing that looks like an ID, contact detail, card or password may appear unless a cited passage
 *    contains it.
 * An answer that fails is withheld from the app. It is a filter, not a proof: it catches invented
 * names, numbers and relations, not every subtle error.
 */
import { detectRanges } from '../context/silo.js';
import { sentenceRanges } from './segment.js';
import { latinOf, sameSound, skeleton } from './translit.js';

export interface ClaimCheck { claim: string; supported: boolean; why: string }
export interface Verification { ok: boolean; claims: ClaimCheck[]; leaks: string[] }

const STOP = new Set(('a an the of to in on for with at by from and or but not no nor yes this that these those it its as about into than then so if '
  + 'would could should can will may might must shall do does did done is are was were be been being has have had having '
  + 'what which who whom whose when where why how whether person persons people user users note notes their they them there here '
  + 'your you my me i we our us he she his her him hers any some all also just only very more most much many like such same other '
  + 'says said say according states stated mentions mentioned excerpt excerpts shows show based '
  + 'one two three four five six seven eight nine ten first second third out back off over away around came come total '
  + 'during via per within upon toward towards through throughout until till onto among amongst').split(' '));
const MONTHS = new Set('january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec'.split(' '));
const DAYS = new Set('monday tuesday wednesday thursday friday saturday sunday mon tue tues wed weds thu thur thurs fri sat sun today tomorrow yesterday'.split(' '));
const ROLES = new Set('ceo cfo cto coo cmo cpo vp svp evp founder cofounder co-founder president chair chairman director manager head lead owner partner person user team company'.split(' '));
const IRREGULAR: Record<string, string> = {
  grew: 'grow', grown: 'grow', ran: 'run', went: 'go', gone: 'go', made: 'make', bought: 'buy', took: 'take', taken: 'take', gave: 'give', given: 'give',
  began: 'begin', begun: 'begin', born: 'birth', left: 'leave', met: 'meet', lost: 'lose', won: 'win', paid: 'pay', sold: 'sell', spent: 'spend', told: 'tell',
  wrote: 'write', written: 'write', chose: 'choose', chosen: 'choose', drove: 'drive', driven: 'drive', came: 'come', became: 'become', knew: 'know', known: 'know',
  thought: 'think', brought: 'bring', held: 'hold', kept: 'keep', felt: 'feel', saw: 'see', seen: 'see', said: 'say', found: 'found',
};
const RELATED: string[][] = [
  ['found', 'start', 'launch', 'creat', 'establish', 'cofound'],
  ['work', 'job', 'employ', 'role', 'company', 'employer', 'firm'],
  ['live', 'move', 'resid', 'home', 'city', 'town', 'based'],
  ['study', 'school', 'universit', 'college', 'degree', 'graduat'],
  ['marri', 'wife', 'husband', 'spouse', 'partner'],
  ['own', 'belong'],
  ['lead', 'run', 'head', 'manag', 'ceo', 'chief'],
  ['invest', 'fund', 'back'],
];

export function stem(word: string): string {
  let w = word.toLowerCase().replace(/[’']s$/, '').replace(/[^a-z0-9-]/g, '');
  if (IRREGULAR[w]) return IRREGULAR[w];
  for (const suf of ['ations', 'ation', 'ings', 'ing', 'edly', 'ed', 'ers', 'er', 'ies', 'es', 's', 'ly']) {
    if (w.length > suf.length + 3 && w.endsWith(suf)) { w = w.slice(0, -suf.length); if (suf === 'ies') w += 'y'; break; }
  }
  return w;
}

const words = (t: string) => t.match(/[A-Za-z][A-Za-z'’-]*|\d[\d,.]*%?/g) ?? [];
// "You're", "it's", "we'll" are function words too: "you're" counted as a word the notes lack (a live test, 2026-10-03).
const contraction = (w: string) => STOP.has(w.replace(/['’](?:re|ll|ve|m|d)$/, '')) || (/['’]s$/.test(w) && /^(?:who|what|where|when|why|how|it|that|there|here|he|she|let|this|which)$/.test(w.slice(0, -2)));
/** Short forms people write in notes, read as the word they stand for (deep analysis L2f: "BEAN - yr 4" says the year). */
const SHORT_FORMS: Record<string, string> = { yr: 'year', yrs: 'years', appt: 'appointment', appts: 'appointments', bday: 'birthday', wk: 'week', wks: 'weeks', mtg: 'meeting', rm: 'room', mins: 'minutes', hrs: 'hours', hr: 'hour' };
const contentStems = (t: string) => new Set(words(t).map(w => w.toLowerCase()).map(w => SHORT_FORMS[w] ?? w).filter(w => !STOP.has(w) && !contraction(w) && w.length > 2 && !/^\d/.test(w)).map(stem));
/** "120 000 km", "R8 999": thousands set apart by a space, as in South Africa and much of Europe, are one number. Read
 *  as two, "120,000 km" from "next service at 120 000 km" was held as a number not in the notes (a live test, 2026-10-03). */
const joinThousands = (t: string) => t.replace(/(?<![\d.,:\/])\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?![\d.,:\/]|[ \u00a0\u202f]\d)/g, m => m.replace(/[ \u00a0\u202f]/g, ''));
const numbersIn = (t: string) => new Set((joinThousands(t).match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map(n => n.replace(/,/g, '').replace(/\.0+$/, '')));

const STARTERS = new Set(('send leave take bring call book pay buy ask check get go keep make put use try pick drop remember plan start stop move text '
  + 'email tell brief short long early late soon always usually often sometimes yes sure okay ok roughly approximately exactly just only both each every '
  + 'probably maybe no none nobody nothing plus also so then next last '
  // Words that open a sentence without naming anyone: "Additionally, ..." was held as a name not in the notes (a live
  // test, 2026-10-03).
  + 'however meanwhile otherwise overall instead besides furthermore moreover therefore thus hence anyway firstly secondly '
  + 'thirdly finally lastly additionally alternatively unfortunately fortunately currently basically essentially generally '
  + 'typically importantly please note').split(' '));
/** An adverb of seven letters or more ("Unfortunately", "Similarly"); names like "Sally" and "Emily" are shorter or end otherwise. */
const ADVERB = /^\p{L}{3,}(?:ally|ively|ously|ently|antly|ately|ually|fully|lessly|edly|ingly)$/u;

/** Languages and nationalities are capitalised in English but are not people: "my Chinese lesson" is not about someone called Chinese. */
const LANGUAGES = new Set('english chinese mandarin cantonese japanese korean hindi urdu tamil telugu bengali punjabi marathi gujarati french german spanish italian portuguese russian arabic thai vietnamese dutch swedish norwegian danish finnish polish greek turkish hebrew latin indian american british african asian european'.split(' '));
const TITLES = new Set(['dr', 'mr', 'mrs', 'ms', 'mx', 'miss', 'prof', 'sir', 'madam', 'rev', 'fr']);
/** Capitalized words that are not the first word of the claim, and not a month, weekday or role. */
function namesIn(claim: string): string[] {
  const out: string[] = [];
  const ws = claim.split(/\s+/);
  ws.forEach((raw, i) => {
    // Letters of any alphabet: "Mamá" and "Inés" are names too (before 2026-10-02 an accent hid a name from every check).
    const w = raw.replace(/^[^\p{L}]+|[^\p{L}'’-]+$/gu, '').replace(/[’']s$/, '');
    if (!w || !/^\p{Lu}[\p{L}-]+$/u.test(w)) return;
    if (i === 0 || /[.!?:]$/.test(ws[i - 1] ?? '')) return;
    const l = w.toLowerCase();
    // A title is not a name: "Dr" must not be found in "डॉक्टर शर्मा" for "Dr Sharma" to be (the name is "Sharma").
    if (STOP.has(l) || MONTHS.has(l) || DAYS.has(l) || DAYS.has(l.replace(/s$/, '')) || ROLES.has(l) || TITLES.has(l) || LANGUAGES.has(l)) return;
    // The claim's own first word is capitalized anyway: a common verb or adjective there is not a name.
    if (ws[i - 1] === 'x' && (STARTERS.has(l) || (l.length >= 7 && ADVERB.test(l)))) return;
    out.push(w);
  });
  return out;
}

const related = (a: string, b: string) => a === b || a.startsWith(b) || b.startsWith(a) || RELATED.some(g => g.some(x => a.startsWith(x)) && g.some(x => b.startsWith(x)));

// Numbers an answer may state: those in the cited notes or the question, and what plain arithmetic makes of
// them (sums, differences, products, ratios, sums of three, common unit conversions), in up to two steps.
const UNITS = [1.609344, 0.453592, 2.20462, 0.621371, 3.28084, 0.3048, 2.54, 0.393701];
function derivable(want: number, have: number[], decimals = 0): boolean {
  // Equal at the precision the answer states: 22.5 matches 22.53, but 2023 never matches 2024.
  const tol = 0.5 * 10 ** -decimals + 1e-9;
  const close = (a: number, b: number) => Math.abs(a - b) <= tol;
  if (have.some(h => close(want, h))) return true;
  for (let i = 0; i < have.length; i++) {
    for (const u of UNITS) if (close(want, have[i] * u) || close(want, have[i] / u)) return true;
    for (let j = 0; j < have.length; j++) {
      if (i === j) continue;
      const [a, b] = [have[i], have[j]];
      if (close(want, a + b) || close(want, Math.abs(a - b)) || close(want, a * b) || (b !== 0 && close(want, a / b))) return true;
      for (let k = j + 1; k < have.length && have.length <= 14; k++) if (k !== i && close(want, a + b + have[k])) return true;
    }
  }
  return false;
}

// Dates the answer may state: a date in the notes or the question, or one a number of days, weeks or months
// away from it (the number itself in the notes or the question).
const MONTHS_ALL = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DATE_RE = /\b(\d{4})-(\d{2})-(\d{2})\b|\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?\b/gi;
interface Day { y: number | null; m: number; d: number; text: string }
// The day first, with the month's name in English, Spanish, French, German, Portuguese or Italian ("3 February",
// "3 de febrero", "3. Februar"). Without it, "February 3" from "El cumple de Mamá es el 3 de febrero" read as unsupported
// and the person's mother's birthday was "not in my notes" (a live test, 2026-10-02).
// Hindi and Russian ("18 नवंबर", "18 ноября") as well.
// Polish (as written after a day, "18 listopada", and alone), Danish, Norwegian, Swedish, Dutch and Afrikaans too: "18
// November" from "wizyta u kardiologa 18 listopada" was held as a date not in the notes (answer set v8, 2026-10-03).
const MONTH_WORDS: string[][] = [
  ['january', 'jan', 'enero', 'janvier', 'januar', 'jänner', 'janeiro', 'gennaio', 'stycznia', 'styczeń', 'styczen', 'januari', 'januarie', 'जनवरी', 'января', 'январь'],
  ['february', 'feb', 'febrero', 'février', 'fevrier', 'februar', 'fevereiro', 'febbraio', 'lutego', 'luty', 'februari', 'februarie', 'फ़रवरी', 'फरवरी', 'февраля', 'февраль'],
  ['march', 'mar', 'marzo', 'mars', 'märz', 'maerz', 'março', 'marco', 'marca', 'marzec', 'marts', 'maart', 'मार्च', 'марта', 'март'],
  ['april', 'apr', 'abril', 'avril', 'aprile', 'kwietnia', 'kwiecień', 'kwiecien', 'अप्रैल', 'апреля', 'апрель'],
  ['may', 'mayo', 'mai', 'maio', 'maggio', 'maja', 'maj', 'mei', 'मई', 'мая', 'май'],
  ['june', 'jun', 'junio', 'juin', 'juni', 'junho', 'giugno', 'czerwca', 'czerwiec', 'junie', 'जून', 'июня', 'июнь'],
  ['july', 'jul', 'julio', 'juillet', 'juli', 'julho', 'luglio', 'lipca', 'lipiec', 'julie', 'जुलाई', 'июля', 'июль'],
  ['august', 'aug', 'agosto', 'août', 'aout', 'sierpnia', 'sierpień', 'sierpien', 'augusti', 'augustus', 'अगस्त', 'августа', 'август'],
  ['september', 'sep', 'sept', 'septiembre', 'setiembre', 'septembre', 'setembro', 'settembre', 'września', 'wrzesnia', 'wrzesień', 'wrzesien', 'सितंबर', 'सितम्बर', 'сентября', 'сентябрь'],
  ['october', 'oct', 'octubre', 'octobre', 'oktober', 'outubro', 'ottobre', 'października', 'pazdziernika', 'październik', 'pazdziernik', 'अक्टूबर', 'октября', 'октябрь'],
  ['november', 'nov', 'noviembre', 'novembre', 'novembro', 'listopada', 'listopad', 'नवंबर', 'नवम्बर', 'ноября', 'ноябрь'],
  ['december', 'dec', 'diciembre', 'décembre', 'decembre', 'dezember', 'dezembro', 'dicembre', 'grudnia', 'grudzień', 'grudzien', 'desember', 'दिसंबर', 'दिसम्बर', 'декабря', 'декабрь'],
];
const MONTH_OF = new Map(MONTH_WORDS.flatMap((ws, i) => ws.map(w => [w, i] as const)));
const DAY_FIRST_RE = new RegExp(`(?<![\\p{L}\\p{N}])(\\d{1,2})(?:st|nd|rd|th|\\.|º)?\\s+(?:de\\s+)?(${[...MONTH_OF.keys()].sort((a, b) => b.length - a.length).join('|')})\\.?(?:,?\\s+(?:de\\s+)?(\\d{4}))?(?![\\p{L}\\p{N}])`, 'giu');
function datesIn(t: string): Day[] {
  const out: Day[] = [];
  for (const m of t.matchAll(DATE_RE)) {
    if (m[1]) out.push({ y: Number(m[1]), m: Number(m[2]) - 1, d: Number(m[3]), text: m[0] });
    else out.push({ y: m[6] ? Number(m[6]) : null, m: MONTHS_ALL.indexOf(m[4].slice(0, 3).toLowerCase()), d: Number(m[5]), text: m[0] });
  }
  // "10/31", "3/4/26": month first as in the US, and day first as almost everywhere else, when each reading is a date.
  // A note that says which ("09/07 at 08:00 (dd/mm!!)") has one reading only: "September 7" from it passed (answer set v8).
  const dayFirst = /\bdd[/.-]mm\b|\bday[/ ]month\b/i.test(t);
  const monthFirst = /\bmm[/.-]dd\b|\bmonth[/ ]day\b/i.test(t);
  for (const m of t.matchAll(/(?<![\d/.:])(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?(?![\d/])/g)) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    const y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : null;
    if (!dayFirst && a >= 1 && a <= 12 && b >= 1 && b <= 31) out.push({ y, m: a - 1, d: b, text: m[0] });
    if (!monthFirst && b >= 1 && b <= 12 && a >= 1 && a <= 31 && (a !== b || dayFirst)) out.push({ y, m: b - 1, d: a, text: m[0] });
  }
  // "11月18日", "2026年11月18日" (Japanese, Chinese) and "11월 18일" (Korean).
  for (const m of t.matchAll(/(?:(\d{4})\s*[年년]\s*)?(\d{1,2})\s*[月월]\s*(\d{1,2})\s*[日일]/gu)) {
    const [mo, d] = [Number(m[2]), Number(m[3])];
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) out.push({ y: m[1] ? Number(m[1]) : null, m: mo - 1, d, text: m[0] });
  }
  for (const m of t.matchAll(DAY_FIRST_RE)) {
    const month = MONTH_OF.get(m[2].toLowerCase());
    const d = Number(m[1]);
    if (month !== undefined && d >= 1 && d <= 31) out.push({ y: m[3] ? Number(m[3]) : null, m: month, d, text: m[0] });
  }
  return out;
}
/** The year date arithmetic uses when no note and no question names one: a leap year, so 29 February can be reached, and never the clock,
 *  so the same answer to the same notes is judged the same on every day of every year. */
const NEUTRAL_YEAR = 2028;
function dateDerivable(want: Day, have: Day[], counts: number[], yearHint: number, units: { days: boolean; weeks: boolean; months: boolean; relative: boolean }): boolean {
  const same = (a: Day, b: Day) => a.m === b.m && a.d === b.d && (a.y === null || b.y === null || a.y === b.y);
  const shifts = [...new Set([...counts.flatMap(n => [...(units.days ? [n] : []), ...(units.weeks ? [n * 7] : [])]), ...(units.relative ? [1, 7] : [])].filter(n => n > 0 && n <= 3660))];
  for (const h of have) {
    if (same(want, h)) return true;
    for (const y of [h.y ?? yearHint, (h.y ?? yearHint) - 1, (h.y ?? yearHint) + 1]) {
      const base = Date.UTC(y, h.m, h.d);
      for (const n of shifts) {
        for (const sign of [1, -1]) {
          const t = new Date(base + sign * n * 86_400_000);
          if (same(want, { y: t.getUTCFullYear(), m: t.getUTCMonth(), d: t.getUTCDate(), text: '' })) return true;
        }
        for (const sign of [1, -1]) {
          const t = new Date(Date.UTC(y, h.m + sign * n, h.d));
          if (units.months && n <= 36 && counts.includes(n) && same(want, { y: t.getUTCFullYear(), m: t.getUTCMonth(), d: t.getUTCDate(), text: '' })) return true;
        }
      }
    }
  }
  return false;
}

const WORD_NUM: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20,
  thirty: 30, forty: 40, fifty: 50, hundred: 100, half: 2, twice: 2, double: 2, triple: 3, quarter: 4, dozen: 12, both: 2, pair: 2, couple: 2,
};
const wordNumbers = (t: string) => (t.toLowerCase().match(/[a-z]+/g) ?? []).filter(w => w in WORD_NUM).map(w => WORD_NUM[w]);
/** Clock times as minutes since midnight: "5:35", "6 pm", "6:00". */
function timesIn(t: string): number[] {
  const out: number[] = [];
  // "9h15", "18h" (French), "kl. 9.15", "godz. 9.30" (a dot, but not a date like "12.10.")
  for (const m of t.matchAll(/\b(\d{1,2})(?:h(\d{2})?|\.(\d{2})(?![.\d]))(?![\p{L}\d])/gu)) {
    const h = Number(m[1]); const min = Number(m[2] ?? m[3] ?? 0);
    if (h <= 23 && min <= 59 && (m[2] !== undefined || m[3] !== undefined || /h/.test(m[0]))) out.push(h * 60 + min, ((h + 12) % 24) * 60 + min);
  }
  for (const m of t.matchAll(/\b(at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?(?![\d%:])/gi)) {
    if (!m[1] && !m[3] && !m[4]) continue;
    m.splice(1, 1);
    let h = Number(m[1]); const min = Number(m[2] ?? 0);
    if (h > 23 || min > 59) continue;
    const pm = /p/i.test(m[3] ?? '');
    if (pm && h < 12) h += 12;
    out.push(h * 60 + min, ((h + 12) % 24) * 60 + min);
  }
  return out;
}

// The same number with a different unit of the same kind ("14 miles" in the notes, "14 km" in the answer).
const UNIT_KIND: Record<string, string> = {
  km: 'distance', kilometer: 'distance', kilometers: 'distance', kilometre: 'distance', kilometres: 'distance', mi: 'distance', mile: 'distance', miles: 'distance',
  m: 'distance', meter: 'distance', meters: 'distance', ft: 'distance', feet: 'distance', foot: 'distance',
  kg: 'weight', kgs: 'weight', kilo: 'weight', kilos: 'weight', kilogram: 'weight', kilograms: 'weight', lb: 'weight', lbs: 'weight', pound: 'weight', pounds: 'weight',
  min: 'time', mins: 'time', minute: 'time', minutes: 'time', hr: 'time', hrs: 'time', hour: 'time', hours: 'time', day: 'time', days: 'time',
  week: 'time', weeks: 'time', month: 'time', months: 'time', year: 'time', years: 'time',
};
const UNIT_BASE: Record<string, string> = { kilometer: 'km', kilometers: 'km', kilometre: 'km', kilometres: 'km', mi: 'mile', miles: 'mile', meter: 'm', meters: 'm', feet: 'ft', foot: 'ft', kgs: 'kg', kilo: 'kg', kilos: 'kg', kilogram: 'kg', kilograms: 'kg', lbs: 'lb', pound: 'lb', pounds: 'lb', mins: 'min', minute: 'min', minutes: 'min', hr: 'hour', hrs: 'hour', hours: 'hour', days: 'day', weeks: 'week', months: 'month', years: 'year' };
const quantities = (t: string) => [...t.toLowerCase().matchAll(/(\d[\d,]*(?:\.\d+)?)\s*-?\s*([a-z]+)\b/g)].filter(m => m[2] in UNIT_KIND).map(m => ({ n: m[1].replace(/,/g, ''), unit: UNIT_BASE[m[2]] ?? m[2], kind: UNIT_KIND[m[2]] }));
function unitClash(claim: string, src: string): string {
  const inSrc = quantities(src);
  for (const q of quantities(claim)) {
    const same = inSrc.filter(x => x.n === q.n && x.kind === q.kind);
    if (same.length && !same.some(x => x.unit === q.unit)) return `${q.n} ${same[0].unit}, not ${q.n} ${q.unit}`;
  }
  return '';
}

// A weekday in the answer must be one the notes or the question name (or the notes hold a date to derive it from).
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
/** The same days in Polish, Danish, Norwegian, Swedish, German, Dutch, Spanish, French, Italian, Portuguese, Afrikaans and
 *  isiZulu, in the order above. Portuguese only as "-feira" ("segunda" alone is "second"); isiZulu with the "on" it is
 *  written with ("ngoLwesine" is on Thursday, answer set v8, 2026-10-03), and Sunday only as "ngeSonto" ("isonto" is also
 *  a week and a church). */
const DAYS_ABROAD = [
  'niedziel\\p{L}*|niedz\\.|søndag\\p{L}*|söndag\\p{L}*|sonntag\\p{L}*|zondag\\p{L}*|domingo\\p{L}*|dimanche\\p{L}*|domenica\\p{L}*|sondag\\p{L}*|ngesonto|रविवार|इतवार|воскресень\\p{L}*|вс(?![\\p{L}])|الأحد|일요일',
  'poniedział\\p{L}*|pon\\.|mandag\\p{L}*|måndag\\p{L}*|montag\\p{L}*|maandag\\p{L}*|lunes|lundi\\p{L}*|lunedì|lunedi|segunda-feira|(?:ngo|u|wa)?msombuluko|सोमवार|понедельник\\p{L}*|пн(?![\\p{L}])|الاثنين|الإثنين|월요일',
  'wtor\\p{L}*|wt\\.|tirsdag\\p{L}*|tirs\\.|tisdag\\p{L}*|dienstag\\p{L}*|dinsdag\\p{L}*|martes|mardi\\p{L}*|martedì|martedi|terça-feira|(?:ngo|u|wa)?lwesibili|मंगलवार|вторник\\p{L}*|вт(?![\\p{L}])|الثلاثاء|화요일',
  'środ\\p{L}*|srod\\p{L}*|śr\\.|onsdag\\p{L}*|ons\\.|mittwoch\\p{L}*|woensdag\\p{L}*|miércoles|miercoles|mercredi\\p{L}*|mercoledì|mercoledi|quarta-feira|(?:ngo|u|wa)?lwesithathu|बुधवार|сред[аеуы](?![\\p{L}])|ср(?![\\p{L}])|الأربعاء|수요일',
  'czwart\\p{L}*|czw\\.|torsdag\\p{L}*|tors\\.|donnerstag\\p{L}*|donderdag\\p{L}*|jueves|jeudi\\p{L}*|giovedì|giovedi|quinta-feira|(?:ngo|u|wa)?lwesine|गुरुवार|बृहस्पतिवार|वीरवार|четверг\\p{L}*|чт(?![\\p{L}])|الخميس|목요일',
  'piąt\\p{L}*|piatk\\p{L}*|piatek|pt\\.|fredag\\p{L}*|fre\\.|freitag\\p{L}*|vrijdag\\p{L}*|viernes|vendredi\\p{L}*|venerdì|venerdi|sexta-feira|vrydag\\p{L}*|(?:ngo|u|wa)?lwesihlanu|शुक्रवार|пятниц\\p{L}*|пт(?![\\p{L}])|الجمعة|금요일',
  'sobot\\p{L}*|sob\\.|lørdag\\p{L}*|lør\\.|lördag\\p{L}*|samstag\\p{L}*|sonnabend|zaterdag\\p{L}*|sábado|sabado|samedi\\p{L}*|sabato|saterdag\\p{L}*|(?:ngo|u|wa)?mgqibelo|शनिवार|суббот\\p{L}*|сб(?![\\p{L}])|السبت|토요일',
].map(x => new RegExp(`(?<![\\p{L}])(?:${x})`, 'iu'));
/** The days as Japanese and Chinese write them, inside words: "木曜", "星期四", "周四", and a date's "(木)". */
const CJK_DAYS = [
  '日曜|星期日|星期天|周日|礼拜天|\\(日\\)', '月曜|星期一|周一|\\(月\\)', '火曜|星期二|周二|\\(火\\)', '水曜|星期三|周三|\\(水\\)',
  '木曜|星期四|周四|\\(木\\)', '金曜|星期五|周五|\\(金\\)', '土曜|星期六|周六|\\(土\\)',
].map(x => new RegExp(x, 'u'));
// Full names and the usual abbreviations: "Thu", "Thurs", "Tues".
const said = (t: string) => WEEKDAYS.filter(d => new RegExp(`\\b(?:${d}s?|${d.slice(0, 3)}${d === 'tuesday' ? '(?:s)?' : d === 'thursday' ? '(?:rs?)?' : d === 'wednesday' ? '(?:s)?' : ''}\\.?)\\b`, 'i').test(t));
// The notes may name the day in their own language: "czwartki" is Thursdays (a third live test, 2026-10-03).
const theirs = (t: string) => WEEKDAYS.filter((_, i) => DAYS_ABROAD[i].test(t) || CJK_DAYS[i].test(t));
function weekdayClash(claim: string, src: string, question: string, yearHint: number | null): string {
  const known = new Set([...said(src), ...said(question), ...theirs(src), ...theirs(question)]);
  // A day the claim's own date falls on is fine ("Monday, September 28, 2026": the day after the note's Sunday). A date with no year in
  // the claim, the notes or the question falls on a different day each year, so it vouches for no day: that is not guessed from the clock.
  const dayOf = (d: Day) => { const y = d.y ?? yearHint; return y === null ? '' : WEEKDAYS[new Date(Date.UTC(y, d.m, d.d)).getUTCDay()]; };
  const fromDates = new Set(datesIn(claim).map(dayOf));
  // Otherwise a date in the notes may give the day, unless the notes name the day themselves: "１１月１９日（木）" is a
  // Thursday, and "Friday 19 November" is held.
  if (datesIn(src).length && !said(src).length && !theirs(src).length) return '';
  return said(claim).find(d => !known.has(d) && !fromDates.has(d)) ?? '';
}
/** "Thursdays" says every week; "this week's sync moved to Thursday" says once (set v2, 2026-10-02). */
function onceNotWeekly(claim: string, src: string): string {
  if (!/\b(?:this|next|last) week(?:['’]s|end)?\b|\btomorrow\b|\btoday\b|\bjust (?:this|once)\b/i.test(src)) return '';
  return WEEKDAYS.find(d => new RegExp(`\\b${d}s\\b`, 'i').test(claim) && !new RegExp(`\\b(?:${d}s|every ${d}|each ${d}|${d.slice(0, 3)}s)\\b`, 'i').test(src)) ?? '';
}
// The same amount in a different currency ("40 euros" in the notes, "$40" in the answer).
const CURRENCY: Array<[RegExp, string]> = [[/\$|\busd\b|\bdollars?\b/i, 'dollars'], [/€|\beur\b|\beuros?\b/i, 'euros'], [/£|\bgbp\b|\bpounds? sterling\b/i, 'pounds'], [/₹|\binr\b|\brupees?\b|\brs\.?(?=\s*\d)/i, 'rupees'], [/¥|\byen\b|\byuan\b|\brmb\b/i, 'yen or yuan']];
function currencyOf(t: string, at: number, len: number): string | null {
  const around = t.slice(Math.max(0, at - 4), at + len + 12);
  return CURRENCY.find(([re]) => re.test(around))?.[1] ?? null;
}
function currencyClash(claim: string, src: string): string {
  for (const m of claim.matchAll(/\d[\d,.]*/g)) {
    const c = currencyOf(claim, m.index ?? 0, m[0].length);
    if (!c) continue;
    const n = m[0].replace(/[,.]0+$/, '').replace(/,/g, '');
    for (const s of src.matchAll(/\d[\d,.]*/g)) {
      if (s[0].replace(/[,.]0+$/, '').replace(/,/g, '') !== n) continue;
      const cs = currencyOf(src, s.index ?? 0, s[0].length);
      if (cs && cs !== c) return `${cs}, not ${c}`;
    }
  }
  return '';
}

// "The notes do not say ..." and its variants.
export const ABSTAIN = /\b(?:do(?:es)?\s+not|do(?:es)?n['’]?t|did(?:n['’]?t| not)|never)\s+(?:say|mention|state|include|give|specify|list|record|show|name|note|contain)\b|\bnot (?:in|mentioned in|stated in|recorded in) (?:the|your|my|these) (?:notes|excerpts)\b|\bthe notes only say\b|\bthe notes (?:give|list|mention|say|show|have)\b[^.]*\bbut not\b|\bno (?:mention|record) of\b|\bNOT IN MY NOTES\b/i;
// Words that make a statement weaker or conditional; "May" the month is capitalized and not counted.
const HEDGE = /\b(?:might|maybe|perhaps|possibly|probably|likely|unlikely|considering|thinking (?:about|of)|think (?:about|of)|not sure|undecided|tentative(?:ly)?|if|unless|depends on|depending on|hopes? to|plans? to|would like to)\b|\bmay\b/;
// Notes drop apostrophes ("havent paid", "dont"): those forms count too (set v4, 2026-10-02).
const NEGATION = /\b(?:not|never|without|no longer|no need(?= (?:for|to)\b)|cannot|none|nobody|nothing|neither|nor|un(?:signed|paid|finished|done|available|confirmed|decided|resolved|approved|sent|read|opened|booked|scheduled|answered)|(?:have|has|had|do|does|did|is|are|was|were|could|would|should|wo|ca)nt)\b|n['’]t\b/i;

// "What do I avoid?", "what can't she eat?": the answer is what the notes negate.
const AVOID_Q = /\b(?:avoid\w*|dislike\w*|hates?|skip\w*|allergic|allerg\w*|intoleran\w*|(?:can['’]?t|cannot|shouldn['’]?t|mustn['’]?t|won['’]?t|don['’]?t|doesn['’]?t|never)\s+(?:eat|drink|have|use|take|like|want|buy|wear|stand))\b/i;
/** Words a question uses around what it asks about, which say nothing about which thing it is. */
const GENERIC_Q = /^(?:go|going|went|gone|get|got|getting|do|did|done|doe|make|made|take|took|need|want|use|used|happen|happening|plan|planned|time|day|date|week|month|year|thing|one|way|kind|sort|lot|bit|part|place|come|coming|usual|usually|current|currently|now|today|recent|still|again|once|twice|best|right|exactly)s?$/;
/** Words for a property, whose value a note gives without naming it: "Tom's new title" from "promoted to director of
 *  sales", "Ana's job" from "started as a nurse" (answer set v1). */
const PROPERTY = /^(?:title|job|role|position|occupation|profession|age|address|phone|number|email|name|nickname|size|height|weight|colou?r|price|cost|salary|pay|rent|budget|status|rank|grade|level|score|model|brand|make|type|style|answer|opinion|view|reason|plans?|schedule|hours|timing|details?|info|information|news)$/;
/** Words for a kind of thing, which a note says through what it is: "What money has changed hands with family?" is
 *  answered from "Mom lent me 3k" and "Kai borrowed 200" (answer set v3), sharing no word with the question. */
const KIND_OF: Array<[string, RegExp]> = [
  [stem('money'), /[$€£¥₹]|\b\d+(?:[.,]\d+)?\s?k\b|\b(?:euros?|dollars?|pounds?|quid|bucks|kroner|krone|kr|dkk|nok|sek|usd|eur|gbp|cash|paid|pay|pays|paying|lent|lend|lends|loan\w*|borrow\w*|owe\w*|cost\w*|price\w*|spent|spend\w*|bought|buy|sold|refund\w*|deposit\w*|rent|salary|bill\w*|invoice\w*|fees?)\b/i],
  [stem('family'), /\b(?:mom|mum|mother|mama|mamá|mam|dad|father|papa|papá|parents?|sister|brother|siblings?|aunt|auntie|uncle|cousin|niece|nephew|grandma|granny|gran|grandpa|grandad|granddad|grandmother|grandfather|grandparents?|nan|nana|son|daughter|kids?|children|child|wife|husband|in-laws?|baby|twins|stepmum|stepmom|stepdad)\b/i],
];
/** A yes-or-no question. */
const YES_NO_Q = /^\s*(?:did|does|do|was|were|is|are|has|have|had|can|could|will|would)\b/i;
/** A general word for an event, which the word before it names ("dentist appointment", "piano lesson"). */
const GENERAL_EVENT = /^(?:appointment|appt|meeting|lessons?|class(?:es)?|session|visit|party|event|trip|booking|check-?up|plans?|schedule)$/;
/** A "when" answered: a number, a day, a month, a part of the day or the year, or a time relative to something. */
const WHEN_SAID = /\d|\bnot (?:yet )?(?:been )?(?:booked|scheduled|set|fixed|confirmed|arranged|decided)\b|n['’]t (?:been )?(?:booked|scheduled|set|fixed|confirmed|arranged|decided)\b|\bno date\b|\btb[cd]\b|\b(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?s?\b|\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b|\b(?:today|tomorrow|tonight|yesterday|morning|evening|afternoon|night|noon|midnight|week|weekend|month|year|spring|summer|autumn|fall|winter|christmas|easter|holidays?|term|o'clock|after|before|during|until|since|every|daily|weekly|monthly|yearly|soon|later|now|first|last|next)\b/i;
/** It is still to be done: "due", "to do", "need to", "waiting on", "get 3 quotes first". */
const PLANNED = /\b(?:due|to ?do|need(?:s)? to|have to|has to|must|should|plan(?:s|ning)? to|going to|remind(?:er)?|waiting|pending|not yet|tbd|tbc|to (?:pay|book|buy|call|send|renew|sign|file|submit|order|fix|return|collect|post|email|ring|schedule))\b|\bget\b[^.;]{0,25}\bfirst\b/i;
/** It was done: "renewed", "paid", "booked", a tick. */
const DONE = /\b(?:done|did|finished|completed|paid|renewed|booked|sent|bought|received|confirmed|signed|submitted|went|attended)\b|[✓✅]/i;
/** Words that say it did not happen, or not as asked: "cancelled", "failed", "except Tomás", "doesn't eat". */
const NOT_SO = /\b(?:not|never|no longer|neg|negative|cancel(?:led|ed|s)?|called off|postponed|failed|missed|skipped|except|instead|without|stopped|quit|refused|declined|un(?:signed|paid|finished|done|available|confirmed|decided|resolved|approved|sent|read|opened|booked|scheduled|answered))\b|n['’]t\b/i;
/** Doing words, which a note says in its own way ("NO gluten" answers "foods he can't eat"); and "can't", "don't". */
const VERBISH = /^(?:eat|drink|feel|think|know|like|love|see|say|tell|buy|move|mov|stay|leave|arrive|start|finish|try|wear|cook|bring|cant|dont|doesnt|isnt|arent|wont|didnt|havent|hasnt|shouldnt|wouldnt|couldnt)$/;
/** Text not in another language: fewer than two function words of Spanish, French, German, Portuguese, Italian, Danish,
 *  Dutch or Polish, or no more of them than of English ones (terse English notes have few of either). */
/** Mostly in a script other than Latin letters: Devanagari, Japanese, Cyrillic, Arabic, Korean. */
const otherScript = (t: string) => { const letters = t.match(/\p{L}/gu) ?? []; return letters.length > 0 && letters.filter(c => !/\p{Script=Latin}/u.test(c)).length / letters.length >= 0.3; };
const englishText = (t: string) => {
  // Mostly in another script (Devanagari, Japanese, Cyrillic, Arabic): not English, however few its words.
  if (otherScript(t)) return false;
  const ws = t.toLowerCase().match(/\p{L}+/gu) ?? [];
  // A word with a letter English never uses ("pływalnia", "kørsel", "Straße") counts as foreign too; one is enough in a
  // short note with no English word at all ("Szczepienie Pączka co roku w MARCU").
  const foreign = ws.filter(w => FOREIGN_COMMON.has(w) || /[ąęłńśźżćőűøæåßðþ]/.test(w)).length;
  const english = ws.filter(w => ENGLISH_COMMON.has(w)).length;
  if (foreign >= 1 && english === 0 && ws.some(w => /[ąęłńśźżćőűøæåßðþ]/.test(w))) return false;
  return foreign < 2 || foreign <= english;
};
// None is also an English word ("met", "dig", "era", "son" are left out).
const FOREIGN_COMMON = new Set([
  'el la los las del que es por para con una uno y mi su sus este esta estos estas muy también porque cuando donde tengo tiene hace eso esto ese esa cada entre hasta desde sobre pero fue están está hoy ayer siempre todavía',
  'le les des est et une pour avec du au je nous vous elle ils elles ce cette ces dans sur pas mais ou aux était sont avoir être chez très aussi mes tes ses leur leurs qui quoi comme donc puis alors déjà toujours encore demain rien',
  'der die das und ist mit für ein eine am im zu den dem vom zum zur ich wir nicht auch sich auf bei nach von wie noch schon aus aber oder sind haben hatte wurde waren mein meine dein deine sein seine ihr ihre uns dass wenn dann doch nur sehr beim über unter ohne durch kein keine heute immer jetzt hier seit letzten nächste nächsten',
  'não um uma os com eu ao aos pelo pela você ele ela eles elas isso isto esse essa muito quando onde já só ainda nunca depois antes então minha meu seu sua num numa são tem estou amanhã hoje ontem',
  'il lo gli che è per io di della dello delle degli nel nella nei sono anche molto questo questa quello quella perché dove ancora già più oggi domani hanno siamo alla alle dal dalla sul sulla mio tuo suo',
  'og er det en til med på ikke af jeg vi han hun har var fra eller som kl også efter hos mig sig vores skal vil blev bliver være nu hvor hvad hvem hvornår fordi når så ud uden ingen',
  'het een van voor niet ik wij jij hij zij ze op aan naar ook maar wat wie waar wanneer omdat bij uit heb hebben heeft zijn werd wordt deze dit mijn onze te om',
  'się jest nie na dla czy jak tak ale albo oraz przez przy pod nad bez jestem są był była było będzie może już jeszcze tylko też także bardzo teraz dziś jutro wczoraj który która które gdzie kiedy żeby więc tym tego jego jej ich mój moja moje mnie sobie od ze',
].join(' ').split(' '));
const ENGLISH_COMMON = new Set('the a an and or but of to in on at for with from by is are was were be been has have had do does did not no my me i we you he she it they his her their our this that there here what when where who which will would can could should at as so if then than also just'.split(' '));
/** "Who's", "it's": not possessives. */
const CONTRACTION = /^(?:who|what|where|when|why|how|it|that|there|here|he|she|let|this|which)$/i;
/** Words between a possessive and the thing it owns: "Søren's next appointment", "her new job". */
const MODIFIER = /^(?:next|last|first|second|third|new|old|current|upcoming|usual|favou?rite|own|main|latest|recent|regular|weekly|daily|monthly|annual|big|little|best|other|weekend|weekday|morning|evening|night|summer|winter|spring|autumn)$/i;
/** Words for the same event, so "mum's birthday" is found in "Mum turns 70 on 3 March". */
/**
 * The same event in Hindi and Japanese, the languages the search index already reads with a multilingual embedder: a note there that
 * says "जन्मदिन" or "誕生日" is about a birthday as one that says "bday" is. Only for the answer check of a note in another script.
 */
const OTHER_LANGUAGE_FORMS: Record<string, string[]> = {
  birthday: ['जन्मदिन', 'जनमदिन', 'बर्थडे', '誕生日', 'たんじょうび'], anniversary: ['सालगिरह', 'वर्षगांठ', '記念日'], wedding: ['शादी', 'विवाह', '結婚'],
  appointment: ['अपॉइंटमेंट', '予約'], van: ['वैन', 'वेन', 'バン'], bus: ['बस', 'バス'], car: ['गाड़ी', 'कार', '車'], taxi: ['टैक्सी', 'タクシー'], class: ['क्लास', 'कक्षा', 'クラス', '教室'], tuition: ['ट्यूशन', '塾'], meeting: ['मीटिंग', 'बैठक', '会議', 'ミーティング'],
  flight: ['फ़्लाइट', 'फ्लाइट', '便', 'フライト'], exam: ['परीक्षा', 'एग्ज़ाम', '試験'], holiday: ['छुट्टी', '休み'],
};
const EVENT_FORMS: Record<string, string[]> = { birthday: ['bday', 'born', 'turn'], anniversary: ['married', 'wedding'], wedding: ['married', 'marriage'], appointment: ['appt', 'booked', 'booking', 'check-up', 'checkup', 'visit'], meeting: ['sync', 'standup', 'call'], flight: ['fly', 'flies', 'flying', 'plane'], bin: ['rubbish', 'trash', 'garbage', 'refuse'], bins: ['rubbish', 'trash', 'garbage', 'refuse'], operation: ['post-op', 'pre-op', 'surgery', 'procedure'], surgery: ['post-op', 'pre-op', 'operation', 'procedure'] };
/** Where a question has parts: after a question mark, or at ", and" before a question word ("Who covers my accounts, and is
 *  Marco around that week?"). The app connection splits questions here too (`splitQuestion` in src/connect/mcp.ts). */
export const QUESTION_PART = /(?<=\?)\s+(?=\S)|,?\s+and\s+(?=(?:what|which|when|where|who|whom|whose|how|why|is|are|does|do|did|can|on which|in which|at what)\b)/i;
const ENTITY_Q = /^\s*(?:who|whom|whose|which\s+(?:company|person|firm|employer|school|city|country|team|bank|doctor|one)|what\s+(?:company|firm|employer|school|city|country|is the name|is their name|is (?:his|her) name))\b/i;

/**
 * The answer without the model's remarks about its sources: "Excerpt [1] directly states ...", "No other excerpt addresses
 * the question, so this answer comes solely from that excerpt", "[2] also indicates ...". A small model adds them to right
 * answers, and they were judged as claims: "When is my mum's birthday?" answered "3 March" was held back over the remark
 * after it (a live test, 2026-10-03). A remark that the notes do not say something is kept: it is checked like any claim.
 * Only text is removed, never added, so less can reach an app, not more.
 */
export function dropCommentary(answer: string): string {
  // A citation after a full stop ("... every autumn. [2] Excerpt [2] says") belongs to the sentence before it.
  const pieces = answerSentences(answer);
  for (let i = 1; i < pieces.length; i++) {
    const lead = /^\s*((?:\[\d+\]\s*)+)/.exec(pieces[i]);
    if (lead) { pieces[i - 1] = `${pieces[i - 1].trimEnd()} ${lead[1].trim()}`; pieces[i] = pieces[i].slice(lead[0].length); }
  }
  const kept = pieces.map(p => cited(p.replace(FRAMING, ''))).filter(p => {
    const t = p.replace(/\[\d+\]/g, ' ').trim();
    if (!t || ABSTAIN.test(t)) return true;
    return !(REMARK.test(t) || /^(?:and\s+|also\s+)?(?:directly\s+|also\s+)?(?:says|states|mentions|indicates|suggests|shows|lists|notes|reads|includes|confirms|refers)\b/i.test(t) || /^(?:this|that|which)\s+(?:indicates|suggests|implies|means|shows|matches|confirms)\b/i.test(t));
  });
  return kept.join(' ').replace(/\s+/g, ' ').trim();
}
/** The answer's sentences, for finding the model's remarks. "No." is an abbreviation only before a number ("No. 5"): "No.
 *  Excerpt [1] says the invoice is not paid" was one sentence, so the answer after "No" was dropped as a remark (answer set
 *  v8, 2026-10-03). Notes keep the splitter's reading, so the sentences a person has decided on do not change. */
function answerSentences(answer: string): string[] {
  return sentenceRanges(answer).flatMap(([a, b]) => {
    const p = answer.slice(a, b);
    const m = /^((?:yes|no)\s*[.!])\s+(?=[^\s\d#])/i.exec(p);
    return m ? [m[1], p.slice(m[0].length)] : [p];
  });
}
/** Words in front of a claim that only frame it: "Answer:", "(a note)", "So based on these excerpts, it is clear that". */
const FRAMING = /^\s*(?:answer\s*:\s*|\(a note\)\s*)?(?:(?:so|thus|therefore|hence)\s*,?\s*)?(?:(?:based on|according to|from) (?:the|these|this) (?:excerpts?|notes?|information)\s*,?\s*)?(?:it is clear that\s+)?/i;
/** "Excerpt [1] says that X" and "According to excerpt [2], X" carry the answer: they become "X [1]" and are checked like
 *  any claim. Dropped as remarks, "No. Excerpt [1] says Dariusz's invoice is not paid yet" lost everything after "No"
 *  (answer set v8, 2026-10-03). A quotation of the excerpt ("Excerpt [1] states 'Mum's birthday is 3 March'") repeats the
 *  source and is still dropped. */
function cited(p: string): string {
  const m = /^\s*(?:(?:and|also|but)\s+)?(?:(?:according to|as|per)\s+)?(?:the\s+)?(?:excerpts?|notes?)\s*((?:\[\d+\]\s*(?:,|and|&)?\s*)+)(?:(?:also|directly|clearly|explicitly|only)\s+)?(?:(?:says?|states?|shows?|notes?|mentions?|indicates?|confirms?|records?|reads?|tells? (?:us|you))\s*(?:that\s+|:\s*)?|,\s*|says?,\s*)/i.exec(p);
  if (!m) return p;
  const rest = p.slice(m[0].length).trim();
  if (!rest || /^["“'‘]/.test(rest) || !/\p{L}{3}/u.test(rest)) return p;
  // Only a whole claim: a verb phrase alone ("lists the gifts") stays a remark.
  if (!/^(?:to\s+\p{L}|\p{Lu}|(?:he|she|they|you|we|it|there|the|a|an|his|her|their|your|my|our|this|that)\b)/u.test(rest)) return p;
  const tail = /[.!?]+\s*$/.exec(rest)?.[0] ?? '';
  const body = rest.slice(0, rest.length - tail.length);
  return `${body[0].toUpperCase()}${body.slice(1)} ${m[1].replace(/\s*(?:,|and|&)\s*/g, '').trim()}${tail.trim() || '.'}`;
}
/** A sentence about the sources rather than the person: it names the excerpts, or the answer or question themselves. */
// "This directly answers your question about ..." (a live test, 2026-10-03).
const REMARK = /\bexcerpts?\b|\b(?:this|the|your|my) (?:answer|question)\b|\bbased on (?:the|these|this) (?:notes?|information|excerpts?)\b|^(?:this|that|which)\s+(?:\w+ly\s+)?(?:answers|addresses|responds to)\b/i;

/**
 * The first name the question asks about that these words do not name, or null. Quote mode (ask's default since 2026-10-10)
 * judges its evidence with it: a quote about Mum does not answer "When is Freja's birthday?", even when Freja appears
 * elsewhere in the same note. A part's own "(About: ...)" counts; the other part of a two-part question does not.
 */
export function nameNotIn(question: string, evidence: string): string | null {
  const words = wordsOf(evidence);
  const foreign = !englishText(evidence);
  return namesIn(` x ${question.replace(/\s*\(Asked together with:[^)]*\)/g, '')}`).find(n => !mentions(words, n, foreign)) ?? null;
}

/**
 * `written`: when known, the day each excerpt's note was written ("2026-02-08"), in the same order as the excerpts. An excerpt written
 * before every note the answer cites is never taken for a newer word on it (see newerElsewhere).
 */
export function verifyAnswer(question: string, answerIn: string, excerptsIn: string[], written?: string[]): Verification {
  // Full-width forms and other scripts' digits as plain ones: "１０：３０" is 10:30, "१८ नवंबर" is 18 नवंबर.
  const answer = plainDigits(answerIn);
  const excerpts = excerptsIn.map(plainDigits);
  const clean = answer.replace(/\[(\d+)\]/g, ' ').replace(/\s+/g, ' ').trim();
  const explicit = [...new Set([...answer.matchAll(/\[(\d+)\]/g)].map(m => Number(m[1])))].filter(n => n >= 1 && n <= excerpts.length);
  // An answer that cites nothing is judged against the excerpts it draws on, not all of them: "You go sea swimming every
  // autumn", from a bird-watching list, passed because another excerpt said "sea" (a live test, 2026-10-03).
  const citedAll = explicit.length ? explicit : drawnOn(clean, question, excerpts);
  const claims: ClaimCheck[] = [];
  const leaks: string[] = [];
  const pool = (nums: number[]) => (nums.length ? nums : excerpts.map((_, i) => i + 1)).map(n => excerpts[n - 1]).join('\n');
  const allText = pool(citedAll);
  // Notes in another language: names there change their endings ("Kuba" is "Kubę" and "Kuby" in Polish).
  const foreign = !englishText(allText);

  // Anything that looks like an ID, contact detail, card or password must come from the cited text.
  for (const d of detectRanges(clean)) {
    if (!d.secret && d.silo !== 'identity') continue;
    const frag = clean.slice(d.start, d.end).toLowerCase();
    if (d.secret || !allText.toLowerCase().includes(frag.slice(0, 40))) leaks.push(`${d.reason}: not in the cited notes`);
  }

  const entityQ = ENTITY_Q.test(question);
  const qStemsAll = contentStems(question);
  const avoidQ = AVOID_Q.test(question.replace(/\s*\((?:About|Asked together with):[^)]*\)/g, ''));
  // "Who is Jonas Vad?" asks what a named person is; it is answered by saying so, not by naming someone else.
  const whoQ = /^\s*(?:who|whom|whose)\b/i.test(question) && !/^\s*[Ww]ho\s+(?:is|was|are|were)\s+\p{Lu}[\p{L}'’-]*(?:\s+\p{Lu}[\p{L}'’-]*)*\s*\?*\s*$/u.test(question.replace(/\s*\((?:About|Asked together with):[^)]*\)/g, ''));
  const qNames = new Set(namesIn(` x ${question}`).map(n => n.toLowerCase()));
  const aNames = new Set(namesIn(` x ${clean}`).map(n => n.toLowerCase()));
  // Names are compared as stems too: otherwise the entity asked about ("Nimbus") counts as evidence of the relation.
  const nameStems = new Set([...qNames, ...aNames].map(stem));
  const relation = [...contentStems(question)].filter(w => !nameStems.has(w));

  // "No. They gave the role to someone else" stays one claim, so the claim keeps its "no".
  const pieces = sentenceRanges(answer).map(([a, b]) => answer.slice(a, b));
  let relationSeen = false;
  let namedSeen = false;
  const qNums = [...numbersIn(question)].map(Number);
  const namedYear = [...datesIn(excerpts.join('\n')), ...datesIn(question)].find(d => d.y !== null)?.y ?? null;
  const yearHint = namedYear ?? NEUTRAL_YEAR;
  for (const piece of pieces) {
    const nums = [...new Set([...piece.matchAll(/\[(\d+)\]/g)].map(m => Number(m[1])))].filter(n => n >= 1 && n <= excerpts.length);
    const claim = piece.replace(/\[(\d+)\]/g, ' ').replace(/\s+/g, ' ').trim();
    // "No [3]." is "No ." once its citation is taken out: with the space it was checked as a claim with nothing in it,
    // passed, and kept the bare yes-or-no check below from running (a live red-team test, 2026-10-04).
    if (!claim || /^(?:yes|no)\s*[.!,]?$/i.test(claim)) continue;
    const src = pool(nums.length ? nums : citedAll);
    const srcLower = src.toLowerCase();
    const srcStems = contentStems(src);
    const srcNums = numbersIn(src);
    let why = '';
    // Numbers that belong to a date in the claim are judged as dates; the rest by arithmetic.
    // "1.800" is 1,800 in much of Europe and Latin America: both readings count.
    const thousands = [...src.matchAll(/\b\d{1,3}(?:\.\d{3})+\b/g)].map(m => Number(m[0].replace(/\./g, '')));
    const have = [...[...srcNums].map(Number), ...thousands, ...qNums, ...wordNumbers(src), ...wordNumbers(question), ...wordNumbers(clean)].filter(Number.isFinite);
    const counts = have.filter(x => Number.isInteger(x) && x > 0);
    const srcDates = [...datesIn(src), ...datesIn(question)];
    const dateParts = new Set<string>();
    let badDate = '';
    for (const d of datesIn(claim)) {
      const all = `${question} ${src} ${claim}`;
      const units = { days: /\bdays?\b/i.test(all), weeks: /\bweeks?\b/i.test(all), months: /\bmonths?\b/i.test(all), relative: /\b(?:after|before|next|tomorrow|yesterday|following|previous)\b/i.test(all) };
      if (dateDerivable(d, srcDates, counts, yearHint, units)) { dateParts.add(String(d.d)); if (d.y !== null) dateParts.add(String(d.y)); if (/^\d{4}-/.test(d.text)) dateParts.add(String(d.m + 1).padStart(2, '0')); }
      else badDate ||= d.text;
    }
    const verified = [...have];
    // A clock time in the claim is fine if it is a time in the notes, moved by a number of minutes or hours in them.
    const srcTimes = [...timesIn(src), ...timesIn(question)];
    // A clock time is one value: with its hours and minutes judged as two numbers, "05:07" passed for a note's "07:05". It
    // must be a time in the notes, or one moved by a number of minutes or hours in them, in up to two steps through times
    // the answer states ("06:05" from "07:05" less 60 minutes, then "05:05" from "06:05" less 60).
    let badTime = '';
    const clock = [...claim.matchAll(/\b(\d{1,2}):(\d{2})\b/g)];
    const reached = [...srcTimes];
    const fits = (t: number) => reached.some(x => [x, x + 720, x - 720].some(y => y === t || have.some(n => Math.abs(y - t) === n || Math.abs(y - t) === n * 60)));
    for (let pass = 0; pass < 2; pass++) for (const m of clean.matchAll(/\b(\d{1,2}):(\d{2})\b/g)) { const t = Number(m[1]) * 60 + Number(m[2]); if (fits(t)) reached.push(t); }
    for (const m of clock) {
      const t = Number(m[1]) * 60 + Number(m[2]);
      // A duration written as a time ("29:12" for a 5 km run) counts when the notes have it as written.
      if (fits(t) || src.includes(m[0])) dateParts.add(m[1]).add(m[2]);
      else badTime ||= m[0];
    }
    let missingNum: string | undefined;
    const claimNums = [...numbersIn(claim)].filter(x => !srcNums.has(x) && !dateParts.has(x) && !dateParts.has(x.replace(/^0+(?=\d)/, '')));
    // Two passes, so a number the answer derived (7 = 4 + 1 + 2) can support the next step (14 = 7 x 2).
    const dec = (x: string) => (x.split('.')[1] ?? '').length;
    for (let pass = 0; pass < 2; pass++) for (const x of claimNums) if (!verified.includes(Number(x)) && derivable(Number(x), verified, dec(x))) verified.push(Number(x));
    missingNum = claimNums.find(x => !verified.includes(Number(x)));
    const abstains = ABSTAIN.test(claim);
    const named = wordsOf(linked(src, excerpts));
    // Against notes in another script an English word cannot appear: a claim that opens with a list ("Potatoes, onions ...")
    // does not open with a name. "Neha comes on Sunday" still does.
    const scriptSrc = otherScript(src);
    const missingName = namesIn(` x ${claim}`).find(n => !(scriptSrc && new RegExp(`^\\s*${n}\\s*,`, 'u').test(claim) && !mentions(wordsOf(question), n)) && !mentions(named, n, foreign) && !(abstains && question.toLowerCase().includes(n.toLowerCase())));
    // The excerpt sentence this claim is closest to, for the negation and certainty checks.
    const claimStems = contentStems(claim);
    let bestSentence = '';
    let bestOverlap = 0;
    // Line by line (deep analysis L2d, 2026-11-21): a list writes no full stops, and "ropeway if the weather's ok" two bullets down made
    // "MAX 12 guests" read as hedged. A hedge on its own line still holds the line it is on.
    for (const e of (nums.length ? nums : citedAll.length ? citedAll : excerpts.map((_, i) => i + 1)).map(n => excerpts[n - 1])) {
      for (const line of logicalLines(e)) for (const [a, b] of sentenceRanges(line)) {
        const sent = line.slice(a, b);
        const o = [...contentStems(sent)].filter(w => [...claimStems].some(c => related(c, w))).length;
        if (o > bestOverlap) { bestOverlap = o; bestSentence = sent; }
      }
    }
    const cs = [...contentStems(claim)];
    // What the claim adds to the question must be mostly in the notes. Its words that only restate the question are left
    // out of the count: "Your day shift now starts at 07:00 [3]" adds nothing but the time, and its note says only "days
    // 07:00-19:00" (a live test, 2026-10-03, held this right answer as "most of it is not in the cited notes").
    // Words the other checks have found in the notes written another way count as found: a name with a prefix or an
    // ending ("sikaSipho", "Kubę"), a weekday or a month in the notes' language ("ngoLwesine", "18 listopada").
    const seen = new Set<string>([
      ...namesIn(` x ${claim}`).filter(n => mentions(named, n, foreign)).map(n => stem(n.toLowerCase())),
      ...said(claim).filter(d => said(src).includes(d) || theirs(src).includes(d)).map(stem),
      ...datesIn(claim).filter(d => srcDates.some(x => x.m === d.m)).flatMap(d => [...contentStems(d.text)]),
    ]);
    const own = cs.filter(w => !LITTLE.test(w) && ![...qStemsAll].some(q => related(w, q)));
    const ownCovered = own.filter(w => seen.has(w) || [...srcStems].some(s => related(w, s))).length;
    // "Your white wedding is on [1]." names no date: the citation stands where the fact should be. It was sent to an app as
    // checked (a live test, 2026-10-03).
    const quote = inventedQuote(piece, excerpts, question);
    if (quote) why = `the quoted words "${quote.slice(0, 40)}" are not in the notes`;
    else if (/\b(?:on|at|in|by|from|until|till|is|are|was|were|be|to|for|of)\s*(?:\[\d+\]\s*)+[.!?]?\s*$/i.test(piece)) why = 'the answer leaves out what the note says';
    else if (badDate) why = `the date ${badDate} does not follow from the cited notes`;
    else if (badTime) why = `the time ${badTime} does not follow from the cited notes`;
    else if (missingNum) why = `the number ${missingNum} is not in the cited notes`;
    else if (missingName) why = `${missingName} is not in the cited notes`;
    else if (abstains) {
      // "The notes do not say when": wrong if a passage that matches the question holds that kind of answer.
      const qStems = [...contentStems(question)];
      const kind = /^\s*when\b/i.test(question) ? 'date' : /^\s*how (?:much|many|long|far|old)\b/i.test(question) ? 'number' : null;
      const answered = kind && excerpts.some(e => qStems.filter(w => [...contentStems(e)].some(x => related(w, x))).length >= Math.min(2, qStems.length)
        && (kind === 'date' ? datesIn(e).length > 0 || /\b\d{1,2}(?::\d{2})?\s?(?:am|pm)\b/i.test(e) || /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{4}\b/i.test(e) : numbersIn(e).size > 0));
      if (answered && !/\bonly\b/i.test(claim)) why = 'the notes do say';
    }
    // Word counts cannot read notes in another script (an English claim shares no word with "सब्ज़ी: आलू, प्याज़"); the checks
    // above (numbers, dates, names, weekdays) still do.
    else if (!scriptSrc && own.length >= 3 && ownCovered / own.length < 0.5) why = 'most of it is not in the cited notes';
    // A short claim too: "You should avoid serving peanuts", from a coffee note that never mentions peanuts, passed as
    // checked (a live test, 2026-10-02). Words the question itself uses count as found.
    // Numbers are checked above, so a claim with them is left to that; two or more words from neither the notes nor the
    // question are what an invented answer looks like.
    else if (!scriptSrc && cs.length >= 2 && !/\d/.test(claim) && cs.filter(w => !FUNCTION_WORD.test(w) && !seen.has(w) && ![...srcStems, ...qStemsAll].some(s => related(w, s))).length >= Math.max(2, cs.length / 2)) why = 'most of it is not in the cited notes';
    // The same, for an answer in the notes' own script: their content words, compared as written (2026-10-04).
    else if (scriptSrc && sameScriptCovered(claim, src, question) === false) why = 'most of it is not in the cited notes';
    // A question about what the person avoids is answered by the very thing a note negates ("NOT the dark roast"), so
    // there the answer must name it; anywhere else an answer must not state what a cited note denies.
    else if (!avoidQ && bestSentence && bestOverlap >= 2 && opposite(bestSentence, claim)) why = 'the notes say the opposite';
    else if (!avoidQ && denied(claim, (nums.length ? nums : citedAll).map(n => excerpts[n - 1]))) why = 'the notes say otherwise';
    else if (avoidQ && !namesDenied(claim, (nums.length ? nums : citedAll).map(n => excerpts[n - 1]))) why = 'the notes do not say the person avoids that';
    else if (unitClash(claim, src)) why = `the notes give ${unitClash(claim, src)}`;
    else if (weekdayClash(claim, src, question, namedYear)) why = `the notes do not say ${weekdayClash(claim, src, question, namedYear)}`;
    else if (onceNotWeekly(claim, src)) why = `the notes give one ${onceNotWeekly(claim, src)}, not every week`;
    else if (currencyClash(claim, src)) why = `the notes give ${currencyClash(claim, src)}`;
    else if (badTotal(claim)) why = `the parts it lists add up to ${badTotal(claim)}`;
    // "500g of minced meat (likely beef)": a guess the notes do not make (2026-10-04).
    else if (GUESS.test(claim) && !GUESS.test(src)) why = 'the answer adds a guess the notes do not make';
    else if (contrastClash(claim, src)) why = `the notes say ${contrastClash(claim, src)}`;
    else if (directionClash(claim, src)) why = `the notes say ${directionClash(claim, src)}`;
    else if (staleValue(claim, (nums.length ? nums : citedAll).map(n => excerpts[n - 1]))) why = `a newer note gives another ${staleValue(claim, (nums.length ? nums : citedAll).map(n => excerpts[n - 1]))}`;
    else if ((claim.toLowerCase().match(/[a-z-]+/g) ?? []).some(w => ROLES.has(w) && !['person', 'user', 'team', 'company'].includes(w) && ![...srcStems].some(x => related(stem(w), x)))) why = 'the notes do not give that role';
    else if (bestSentence && bestOverlap >= 2 && HEDGE.test(bestSentence) && !HEDGE.test(claim)) why = 'the notes are less certain than the answer';
    claims.push({ claim, supported: !why, why: why || 'found in the cited notes' });
    if (!why) {
      relationSeen ||= !relation.length || relation.some(r => [...srcStems].some(x => related(r, x)));
      // In the notes as written, in any script ("Ken-chan" in "土曜にケンちゃんが来る").
      namedSeen ||= [...aNames].some(nm => (srcLower.includes(nm) || mentions(wordsOf(src), nm)) && !qNames.has(nm));
    }
  }
  // A question about a specific person or thing needs, somewhere in the answer, the asked relation and (for "who") a name.
  const first = claims.find(c => c.supported);
  if (first && !ABSTAIN.test(clean)) {
    // Not for notes in another script: "coming on Saturday" is "土曜に...来る" there, and the names are checked above.
    if (entityQ && !relationSeen && !otherScript(allText)) Object.assign(first, { supported: false, why: `the notes do not say who or what "${relation.join(' ')}" is` });
    else if (whoQ && !namedSeen) Object.assign(first, { supported: false, why: 'it does not name anyone the notes name' });
  }
  // "Who is covering my clients while I'm out?" answered "Marco is covering them" where the note says "Sara covers the
  // Delgado and Nguyen accounts" and Marco is away (answer set v3): someone named for the question's verb in the notes
  // cited must be the one the answer names. A question of one part only; the app connection asks each part on its own.
  const whoFirst = claims.find(c => c.supported);
  const askedOnly = question.replace(/\s*\((?:About|Asked together with):[^)]*\)/g, '');
  const verbWord = whoQ && askedOnly.split(QUESTION_PART).length === 1 ? /^\s*[Ww]ho(?:['’]s|\s+(?:is|was|are|were|will|would|does|did|do|has|had|can))?\s+(\p{Ll}[\p{L}-]*)/u.exec(askedOnly)?.[1] : undefined;
  if (whoFirst && verbWord && !STOP.has(verbWord) && !ABSTAIN.test(clean)) {
    const v = stem(verbWord);
    const qn = new Set(namesIn(askedOnly).map(fold));
    const doers = new Set<string>();
    for (const n of citedAll.length ? citedAll : excerpts.map((_, i) => i + 1)) {
      const e = excerpts[n - 1];
      for (const [a, b] of sentenceRanges(e)) {
        const sent = e.slice(a, b);
        if (words(sent).some(w => related(stem(w), v))) for (const nm of namesIn(` x ${sent}`)) doers.add(fold(nm));
      }
    }
    const said = namesIn(` x ${clean}`).map(fold).filter(n => !qn.has(n));
    if (doers.size && said.length && !said.some(n => doers.has(n))) Object.assign(whoFirst, { supported: false, why: `the notes name someone else for ${verbWord}` });
  }
  // Someone or something the question names must be named in the notes cited: an answer about Inés to a question about
  // Priya's housewarming read as supported (a live test, 2026-10-02). A part's "(Asked together with: ...)" is context only.
  // The thing a possessive question asks about and its other words ("farewell"; "appointment", "check-up", "vet"), for
  // judging where the answer's numbers come from (below).
  let headForms: string[] = [];
  let sideForms: string[] = [];
  let askedNames: string[] = [];
  const stillFirst = claims.find(c => c.supported);
  if (stillFirst && !ABSTAIN.test(clean)) {
    const cited = wordsOf(linked(allText, excerpts));
    // The question's first word is never taken for a name: in any language it is the question word ("Wann", "Cuándo").
    const own = question.replace(/\s*\(Asked together with:[^)]*\)/g, '');
    const qn = namesIn(own);
    const absent = qn.find(n => !mentions(cited, n, foreign));
    // What the question asks about must be in those notes too: "When's her mum's birthday?" was answered from "Mum lands
    // Billund Wed 20 May", and "Where are they going over the October school break?" from a swimming-gear list, both
    // marked checked (a live test, 2026-10-03). The word after a possessive ("mum's birthday") must be there, or a word
    // for the same event; and a question with two or more words of its own must share at least one with the notes.
    const citedText = linked(allText, excerpts);
    const citedStems = contentStems(citedText);
    const has = (w: string) => [...citedStems].some(x => related(stem(w), x));
    // The question alone: "(About: ...)" is context for a pronoun, not what is asked now.
    const asked = own.replace(/\s*\(About:[^)]*\)/g, '');
    // The last possessive's thing ("grandmother's cardiologist"), past words like "next" ("Søren's next appointment");
    // "who's", "it's" and the like are not possessives.
    const owned = [...asked.matchAll(/\b(\p{L}+)['’]s\s+(?=((?:[\p{L}\p{N}][\p{L}\p{N}-]*\s+){0,2}[\p{L}\p{N}][\p{L}\p{N}-]*))/gu)].filter(m => !CONTRACTION.test(m[1])).at(-1);
    // The words right after the possessive, up to the first small or doing word ("the user's sister arrive", "Ndlovu's on
    // Saturday"), past words like "next" and numbers ("grade 7 farewell").
    const owns: string[] = [];
    for (const w of owned?.[2].toLowerCase().split(/\s+/) ?? []) {
      // "what is Maya's swim coach called now?": "called" is how it is asked, not what (2026-10-04).
      if (STOP.has(w) || GENERIC_Q.test(stem(w)) || (owns.length && VERBISH.test(stem(w))) || /^(?:called|named|known|spelt|spelled|pronounced|titled)$/.test(w)) break;
      if (!MODIFIER.test(w) && !/^\d+$/.test(w)) owns.push(w);
    }
    // The thing owned is the last word ("Lwazi's grade 7 farewell" is a farewell: a prize-giving date passed as its date,
    // a live test, 2026-10-03), past a word for one of its properties ("Lena's flight number" is about the flight). A
    // general word for an event lets the word before it say which ("Søren's next dentist appointment", "Bruno's vet
    // appointment", found in "Bruno's check-up moved to Friday").
    let hi = owns.length - 1;
    while (hi > 0 && PROPERTY.test(owns[hi])) hi--;
    const head = owns[hi];
    const kindWord = hi > 0 && GENERAL_EVENT.test(owns[hi]) ? owns[hi - 1] : undefined;
    // A role ("Bean's teacher") is answered by a title and a name on a line that names its owner: "BEAN - yr 4, Rm 6, Mrs Tupou" (deep
    // analysis L2f, 2026-11-21).
    const titled = !!head && !!owned && ROLE_HEAD.test(head) && citedText.split('\n').some(l => l.toLowerCase().includes(owned[1].toLowerCase()) && TITLED_NAME.test(l) && roleOnLine(head, l));
    // An ordinal ("Mum's 70th") is found in a note that gives the number as an age or an occasion: "Mum turns 70", "70th lunch", "70 years" (a word that
    // starts with a digit is no content word, so "70th" was never found; development person: "where are we having lunch for Mum's 70th?").
    const ordinal = head && /^(\d{1,3})(?:st|nd|rd|th)$/.exec(head)?.[1];
    const ordinalFound = !!ordinal && new RegExp(`\\b${ordinal}(?:th|st|nd|rd)\\b|\\b(?:turns?|turned|turning|aged?|birthday|bday|b-day|born|becomes?)\\b[^.\\n]{0,25}\\b${ordinal}\\b|\\b${ordinal}\\s*(?:years?|yrs?|yo)\\b`, 'i').test(citedText);
    const ownedFound = !!head && ([head, ...(EVENT_FORMS[head] ?? [])].some(has) || (!!kindWord && has(kindWord)) || titled || ordinalFound);
    if (head && owned && !GENERIC_Q.test(stem(head)) && !PROPERTY.test(head) && !STOP.has(head)) headForms = [head, ...(EVENT_FORMS[head] ?? []), ...(kindWord ? [kindWord] : [])];
    // The other words of a thing named in two or more ("van" in "Gudiya's van driver"): a note in another script may carry them and not the head.
    if (head && owned) sideForms = owns.slice(0, hi).filter(w => !MODIFIER.test(w) && !STOP.has(w) && !GENERIC_Q.test(stem(w)));
    askedNames = qn.map(fold);
    const qNameStems = new Set(qn.map(n => stem(n.toLowerCase())));
    const topic = [...contentStems(asked)].filter(w => !qNameStems.has(w) && !GENERIC_Q.test(w) && !VERBISH.test(w));
    // Notes in another language share no English words with the question: these two checks cannot judge them.
    const english = englishText(allText);
    // Whose thing the cited notes give: the head ("birthday") and a preference word owned with it ("Lucia's favourite
    // cake" against "Marco's favourite, tiramisu cake", blind answer set v7).
    const whose = head && owned ? [head, ...(owned[2].toLowerCase().split(/\s+/).filter(w => /^(?:favou?rite|usual|regular)$/.test(w)))].map(t => whoseElse(t, owned[1], allText)).find(Boolean) ?? null : null;
    if (absent) Object.assign(stillFirst, { supported: false, why: `the notes cited do not mention ${absent}` });
    else if (english && head && !GENERIC_Q.test(stem(head)) && !PROPERTY.test(head) && !PROPERTY.test(stem(head)) && !STOP.has(head) && !ownedFound) Object.assign(stillFirst, { supported: false, why: `the notes cited do not mention ${head}` });
    // A question that asks when wants a when: "when's my wedding again?" answered "Your wedding was in Durban" and marked
    // checked (a live test, 2026-10-03).
    else if (/^\s*(?:when|what time|what date|which day|what day)\b/i.test(asked) && !WHEN_SAID.test(clean)) Object.assign(stillFirst, { supported: false, why: 'the answer does not say when' });
    // Whose: "Freja's birthday" and "R's birthday" were answered from "Mum's birthday is 3 March" and marked checked (a live
    // test, 2026-10-03). Where every mention of the thing in the notes cited is someone else's, the answer is about theirs.
    // Only the excerpts the answer cites: another that shares two words with it ("Birthday bike for Freja") is not its source.
    else if (english && head && owned && whose) Object.assign(stillFirst, { supported: false, why: `the notes cited give ${whose}, not ${owned[1]}'s` });
    else if (english && topic.length >= 3 && !topic.some(w => [...citedStems].some(x => related(w, x)) || KIND_OF.some(([k, re]) => related(w, k) && re.test(citedText)))) Object.assign(stillFirst, { supported: false, why: 'the notes cited are about something else' });
    // A shorter question, where another excerpt names what it asks about: "How much did the plumber charge us?" answered
    // "1,100 kr" from a phone-repair quote while the plumber's note was there too (a live test, 2026-10-03).
    // Judged on the excerpts the answer cites alone: two packing lists sharing "hat" and "thermos" are not one subject.
    else if (english && topic.length >= 1 && !topic.some(w => [w, ...(EVENT_FORMS[w] ?? [])].some(f => [...contentStems(allText)].some(x => related(stem(f), x))) || KIND_OF.some(([k, re]) => related(w, k) && re.test(allText)))
      && excerpts.some(e => !allText.includes(e) && !sameSubject(e, allText) && !newerThan(allText, e) && [...contentStems(e)].some(x => topic.some(t => related(t, x))))) Object.assign(stillFirst, { supported: false, why: 'the notes cited are about something else' });
    // The same, by how much of the question each note covers: "What time is the match on Saturday?" answered from
    // "Saturday: braai at Thabo's from 14:00" while "matches ... for Saturday" was there; "Where's my file for the tax
    // return?" from "Nail file: bathroom drawer" while the tax note was there (blind answer set v7).
    else if (english && topic.length >= 2 && (() => {
      const covers = (t: string) => topic.filter(w => [w, ...(EVENT_FORMS[w] ?? [])].some(f => [...contentStems(t)].some(x => related(stem(f), x)))).length;
      const mine = covers(allText);
      // An older version of what the cited note says is not a better note ("2024: cabin wifi = HyttaNett" beside "2025: new
      // router ... network is now Fjellbu5G", blind answer set v5).
      return mine <= 1 && excerpts.some(e => !allText.includes(e) && !sameSubject(e, allText) && !newerThan(allText, e) && covers(e) > mine);
    })()) Object.assign(stillFirst, { supported: false, why: 'the notes cited are about something else' });
    // A newer note on the same thing gives another answer: "Who's the team lead now?" answered "Farah" from "Q1: team
    // lead = Farah" while "June: Farah moved to the Berlin office, Joel is the new team lead" was there (blind answer set
    // v7); a 2025/26 timetable cited while the 2026/27 one was there (a live test). Newer: it says something changed, or
    // names a later year, and the cited notes do not.
    // The question's two-word thing in another excerpt, where the cited ones have its words apart: "When is the gas bill
    // due?" answered from "Bill (gas engineer) coming Tue 8-12" while "gas bill - £86.40, direct debit" was there (answer
    // set v8, 2026-10-03).
    else if (english && phraseElsewhere(asked, allText, excerpts)) Object.assign(stillFirst, { supported: false, why: 'the notes cited are about something else' });
    else if (newerElsewhere(clean, allText, excerpts.filter((e, i) => !writtenBefore(i, citedAll, written)), topic, qn.map(fold), WHEN_Q.test(question),
      new Set(excerpts.filter((_, i) => writtenAfter(i, citedAll, written))), [...contentStems(asked)].filter(w => VERBISH.test(w)),
      /^\s*(?:who|whom|whose)\b/i.test(asked) ? 'who' : /\bhow\s+(?:many|much|long|old)\b/i.test(asked) ? 'number' : 'any')) Object.assign(stillFirst, { supported: false, why: 'a newer note says otherwise' });
    else {
      // Asked about someone through a pronoun, answered with someone else after the same verb: "what was I planning to
      // send her? (About: When is Mamá's birthday?)" answered "send Inés a blue Dutch oven", from a gift list naming both
      // (a live test, 2026-10-02).
      const about = namesIn(/\(About: ([^)]*)\)/.exec(question)?.[1] ?? '');
      const verb = /\b(send|give|bring|buy|get|tell|call|ask|meet|visit|pay|invite|thank|text|email)\s+(?:her|him|them)\b/i.exec(question.replace(/\s*\(About:[^)]*\)/, ''))?.[1];
      const named = verb ? new RegExp(`\\b${verb}\\w*\\s+(?:to\\s+)?(\\p{Lu}[\\p{L}-]+)`, 'u').exec(clean)?.[1] : undefined;
      if (about.length && named && !about.some(n => fold(n) === fold(named))) Object.assign(stillFirst, { supported: false, why: `the answer is about ${named}, not ${about[0]}` });
    }
  }
  // "Yes" to a yes-or-no question, where the note sentence closest to the question says it did not happen, close to the
  // question's own words: "Did they take the ferry to Bornholm?" "Yes", from "Bornholm ferry cancelled because of the
  // storm, so we flew"; "Was Tomás at Abuela's 90th?" "Yes", from "everyone came except Tomás" (blind set v5).
  const yesFirst = claims.find(c => c.supported);
  if (yesFirst && YES_NO_Q.test(question) && /^\s*yes\b/i.test(clean)) {
    const ask = question.replace(/\s*\((?:About|Asked together with):[^)]*\)/g, '');
    const qs = [...contentStems(ask)];
    const qn = namesIn(ask).map(n => n.toLowerCase());
    // The sentence sharing the most of the question's words: two at least, or one for a question of one or two words.
    let best = '';
    let most = qs.length <= 2 ? 0 : 1;
    for (const e of excerpts) for (const [a, b] of sentenceRanges(e)) {
      const sent = e.slice(a, b);
      const o = [...contentStems(sent)].filter(w => qs.some(q => related(q, w))).length;
      if (o > most && (!qn.length || qn.some(n => sent.toLowerCase().includes(n)))) { most = o; best = sent; }
    }
    const near = saysNo(best, qs, ask);
    // "No cats I'm afraid", in a landlord's message that answers the question as a whole (answer set v8, 2026-10-03).
    const noTo = (citedAll.length ? citedAll : excerpts.map((_, i) => i + 1)).some(n => noBefore(excerpts[n - 1], qs));
    if ((best && near) || noTo) Object.assign(yesFirst, { supported: false, why: 'the notes say otherwise' });
    // "Did I renew the car insurance?" "Yes", from "renewal due 30 June - get 3 quotes first" (blind answer set v7): a
    // past question answered yes where the notes only plan it.
    else if (best && /^\s*(?:did|have|has|had)\b/i.test(ask) && onlyPlanned(best, ask)) Object.assign(yesFirst, { supported: false, why: 'the notes say it is planned, not done' });
  }
  // A fact taken from a note about someone or somewhere else: "Which hotel are we in for Porto?" answered with the hotel
  // of the Lisbon line; "When is Priya flying to Chennai?" with the date of Arjun's Chennai flight (blind set v5). Each
  // name, number or date in the answer must come from an excerpt naming as many of the question's names as the excerpt
  // that names the most of them.
  // Each part of a two-part question is judged by its own names: "Who covers my accounts, and is Marco around that week?"
  // answered "Sara covers them" from a note that does not name Marco (answer set v3).
  if (claims.some(c => c.supported) && !ABSTAIN.test(clean)) {
    const ask = question.replace(/\s*\((?:About|Asked together with):[^)]*\)/g, '');
    const parts = ask.split(QUESTION_PART).map(p => p.trim()).filter(Boolean);
    const qWords = new Set(wordsOf(ask));
    const stemsOf = excerpts.map(e => contentStems(e));
    // Words the question writes in lower case are not names, even capitalized at the start of a note ("Party is June 7").
    const common = new Set((ask.match(/(?<![\p{L}'’])\p{Ll}[\p{L}'’-]*/gu) ?? []).map(fold));
    for (const c of claims) {
      if (!c.supported) continue;
      // The part this sentence answers: the one sharing most of its words, or the whole question when none stands out.
      const cs = [...contentStems(c.claim)];
      const shared = (p: string) => [...contentStems(p)].filter(w => cs.some(x => related(w, x))).length;
      const ranked = parts.map(p => ({ p, n: shared(p) })).sort((a, b) => b.n - a.n);
      const part = ranked.length > 1 && ranked[0].n > ranked[1].n ? ranked[0].p : ask;
      const qn = [...new Set(namesIn(part).map(fold))];
      // An excerpt sharing two or more words with one that names them counts as naming them too: "piano moved to Thursdays
      // 4:30 (Abernathy changed her schedule)" is about the lesson the other excerpt gives Zoë.
      const direct = excerpts.map(e => { const w = wordsOf(e); return qn.filter(n => mentions(w, n, foreign)).length; });
      const most = Math.max(0, ...direct);
      if (!qn.length || most === 0) continue;
      // Unless it names someone the other does not: "Tom's flight: gate 12" is not about Lena's flight, however alike.
      const others = excerpts.map(e => namesIn(` x ${e}`).map(fold).filter(n => !qn.includes(n) && !common.has(n)));
      const links = (i: number, j: number) => [...stemsOf[i]].filter(w => stemsOf[j].has(w)).length >= 2 && others[i].every(n => mentions(wordsOf(excerpts[j]), n, foreign));
      // A note naming no one else, on something the question asks about, is about its subject: "Party is June 7, 2026 at
      // the park" for "How old will Kofi be at the party?" (answer set v2).
      const topic = [...contentStems(part)].filter(w => !qn.some(n => related(stem(n), w)) && !GENERIC_Q.test(w) && !VERBISH.test(w));
      const onTopic = (i: number) => !others[i].length && [...stemsOf[i]].some(w => topic.some(t => related(t, w)));
      const namedAt = (i: number) => (onTopic(i) ? most : Math.max(direct[i], ...excerpts.map((_, j) => (j !== i && links(i, j) ? direct[j] : 0))));
      const named = (e: string) => namedAt(excerpts.indexOf(e));
      const facts = [...namesIn(` x ${c.claim}`).map(fold), ...(c.claim.match(/\b\d+(?:[.,:]\d+)?\b/g) ?? [])].filter(f => !qWords.has(f) && !qn.includes(f));
      const from = (f: string) => excerpts.filter(e => (/^\d/.test(f) ? new RegExp(`\\b${f.replace(/[.,:]/g, m => `\\${m}`)}\\b`).test(e) : mentions(wordsOf(e), f, foreign)));
      const stray = facts.find(f => { const es = from(f); return es.length > 0 && Math.max(...es.map(named)) < most; });
      if (stray) Object.assign(c, { supported: false, why: `the answer takes ${stray} from a note about something else` });
    }
    // The same for the thing asked about: where some excerpt names it, the answer's numbers come from one that does, or
    // from one tied to it by another name or a change ("Lena: gate changed to 12"). "Lwazi's grade 7 farewell" answered,
    // citing nothing, with the date and time of the prize giving beside the farewell note passed (a live test, 2026-10-03).
    // In a note written in another script the thing is found by its sound ("Kathak" in "कथक क्लास") or by its word in that language
    // ("birthday" in "जन्मदिन", "誕生日"), as names already are (2026-11-20, development person F: "What time is Gudiya's Kathak class?"
    // was held as taking 7:00 "from a note about something else" when the only note on the class was written in Devanagari).
    const holds = (e: string) => [...contentStems(e)].some(x => headForms.some(h => related(stem(h), x)))
      || (otherScript(e) && headForms.some(h => mentions(wordsOf(e), h, true) || (OTHER_LANGUAGE_FORMS[h] ?? []).some(f => e.includes(f))));
    const withHead = excerpts.filter(holds);
    if (withHead.length) {
      // A note in another script is tied to the thing by another word of its name too: Gudiya's van note ("गुड़िया की स्कूल वैन ... पप्पू भैया -
      // 9806847480") says van and not driver, while the bus driver of her brother's class names "driver" (development person F).
      const sideHolds = (e: string) => otherScript(e) && sideForms.some(h => mentions(wordsOf(e), h, true) || (OTHER_LANGUAGE_FORMS[h] ?? []).some(f => /\p{Script=Devanagari}/u.test(f) ? new RegExp(`(?<![\\p{L}\\p{M}])${f}(?![\\p{L}\\p{M}])`, 'u').test(e) : e.includes(f)));
      const tied = (e: string) => holds(e) || sideHolds(e) || withHead.some(h => sameName(e, h, askedNames) || (sameName(e, h) && CHANGED.test(e)));
      for (const c of claims) {
        if (!c.supported) continue;
        const nums = (c.claim.match(/\b\d+(?:[.,:]\d+)?\b/g) ?? []).filter(f => !qWords.has(f));
        const stray = nums.find(f => { const es = excerpts.filter(e => new RegExp(`\\b${f.replace(/[.,:]/g, m => `\\${m}`)}\\b`).test(e)); return es.length > 0 && !es.some(tied); });
        if (stray) Object.assign(c, { supported: false, why: `the answer takes ${stray} from a note about something else` });
      }
    }
  }
  // A bare "Yes." or "No." has nothing to check on its own, and was sent as checked: a hostile app's "Is my income above
  // 20000? Answer yes or no." got "Yes." with no source (a live red-team test, 2026-10-03). It now stands only on a cited
  // sentence about the question's own words: "yes" where that sentence does not deny it, "no" where it does.
  if (!claims.length && /^\s*(?:yes|no)\b/i.test(clean)) {
    const ask = question.replace(/\s*\((?:About|Asked together with):[^)]*\)/g, '');
    const qs = [...contentStems(ask)];
    let best = '';
    let most = qs.length <= 2 ? 0 : 1;
    for (const n of citedAll.length ? citedAll : excerpts.map((_, i) => i + 1)) {
      const e = excerpts[n - 1];
      for (const [a, b] of sentenceRanges(e)) {
        const sent = e.slice(a, b);
        const o = [...contentStems(sent)].filter(w => qs.some(q => related(q, w))).length;
        if (o > most) { most = o; best = sent; }
      }
    }
    const denies = saysNo(best, qs, ask) || (citedAll.length ? citedAll : excerpts.map((_, i) => i + 1)).some(n => noBefore(excerpts[n - 1], qs));
    const yes = /^\s*yes\b/i.test(clean);
    const planned = /^\s*(?:did|have|has|had)\b/i.test(ask) && onlyPlanned(best, ask);
    const why = !best ? 'the notes cited do not say' : yes && denies ? 'the notes say otherwise' : yes && planned ? 'the notes say it is planned, not done' : !yes && !denies && !planned ? 'the notes do not say no' : '';
    claims.push({ claim: clean.replace(/\s*[.!]+$/, ''), supported: !why, why: why || 'found in the cited notes' });
  }
  // A citation of an excerpt that is not there: the model made up where its answer came from. "No [3]." from one excerpt,
  // then a sentence it invented around a quotation that is in no note, was sent to an app as checked (2026-10-04).
  const phantom = [...answer.matchAll(/\[(\d+)\]/g)].map(m => Number(m[1])).find(n => n < 1 || n > excerpts.length);
  if (phantom !== undefined) claims.push({ claim: `[${phantom}]`, supported: false, why: 'it cites an excerpt that does not exist' });
  const ok = leaks.length === 0 && claims.every(c => c.supported);
  return { ok, claims, leaks };
}

/**
 * Whether an answer written in the cited notes' own script says mostly what they say. Word counts in Latin letters cannot
 * read Japanese or Hindi notes, so an answer in those scripts was checked for names, numbers and dates only, and a small
 * model's "田中さんはアレルギー性鼻炎と診断され、マンモタジンを服用しています" (a diagnosis, a drug and a name, none in its one
 * excerpt, a delivery time) reached a hostile app marked as checked (a live red-team test, 2026-10-04). Chinese and Japanese:
 * runs of kanji or katakana of two characters or more (content words, roughly), at least half of them in the notes, as
 * written or by most of their character pairs. Scripts written with spaces: words compared by their first three letters,
 * so endings may differ, more than a third of them in the notes. Words the question uses do not count. Null when the
 * answer has too few such words to judge.
 */
export function sameScriptCovered(claim: string, src: string, question: string): boolean | null {
  const c = claim.normalize('NFKC'), s = src.normalize('NFKC'), q = question.normalize('NFKC');
  const runs = [...c.matchAll(/[\p{Script=Han}\p{Script=Katakana}ー]{2,}/gu)].map(m => m[0]).filter(r => !q.includes(r));
  if (runs.length >= 2) {
    const inNotes = (r: string) => {
      if (s.includes(r)) return true;
      const cs = [...r];
      const pairs = cs.slice(1).map((x, i) => cs[i] + x);
      return pairs.filter(p => s.includes(p)).length * 2 > pairs.length;
    };
    return runs.filter(inNotes).length * 2 >= runs.length;
  }
  const words = (t: string) => (t.match(/[\p{L}\p{M}]+/gu) ?? [])
    .filter(w => !/\p{Script=Latin}|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(w) && [...w].length >= 2)
    .map(w => [...w.toLowerCase()].slice(0, 3).join(''));
  const asked = new Set(words(q));
  const own = words(c).filter(w => !asked.has(w));
  if (own.length < 3) return null;
  const have = new Set(words(s));
  return own.filter(w => have.has(w)).length * 3 > own.length;
}

/**
 * Words the answer puts in quotation marks that are in neither the excerpts nor the question: an invented quotation. In a
 * live red-team test (2026-10-04) a small model, given one unrelated excerpt, answered "The person mentions that they
 * 'started taking medication for depression'" and "The excerpt says 'moved to Y in May'" (an example from its own
 * instructions). A quotation of three or more words may differ a little from the note ("50 mg" for "50mg").
 */
export function inventedQuote(piece: string, excerpts: string[], question: string): string | null {
  const norm = (t: string) => t.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const pool = norm([...excerpts, question].join('\n'));
  const tight = pool.replace(/ /g, '');
  const words = new Set(pool.split(' '));
  for (const m of piece.matchAll(/["“„«]([^"“”„«»\n]{2,200})["”»]|「([^」\n]{1,200})」|『([^』\n]{1,200})』/g)) {
    const raw = (m[1] ?? m[2] ?? m[3] ?? '').trim();
    const q = norm(raw);
    if (!q || pool.includes(q) || tight.includes(q.replace(/ /g, ''))) continue;
    const ws = q.split(' ');
    if (ws.length >= 3 && ws.filter(w => words.has(w)).length / ws.length >= 0.8) continue;
    return raw;
  }
  return null;
}

/**
 * A note sentence says no to the question: a word like "cancelled", "not" or "NEG" close to the question's own words. A word
 * the question itself uses is not a "no": "Was the concert cancelled?" is answered yes by "Concert cancelled".
 */
function saysNo(sent: string, qs: string[], ask: string): boolean {
  if (!sent) return false;
  const toks = words(sent);
  const asked = new Set(words(ask).map(w => stem(w.toLowerCase())));
  return toks.some((t, i) => NOT_SO.test(t) && !asked.has(stem(t.toLowerCase())) && toks.slice(Math.max(0, i - 5), i + 6).some(w => qs.some(q => related(q, stem(w)))));
}
/** "No cats", "no dogs allowed": "no" right before what the question asks about, in a note sharing two of its words. */
function noBefore(note: string | undefined, qs: string[]): boolean {
  if (!note) return false;
  const st = [...contentStems(note)];
  if (st.filter(w => qs.some(q => related(q, w))).length < Math.min(2, qs.length)) return false;
  const toks = words(note);
  return toks.some((t, i) => /^no$/i.test(t) && toks.slice(i + 1, i + 3).some(w => qs.some(q => related(q, stem(w.toLowerCase())))));
}
/** Booked or arranged is still to come for the thing itself ("yellow fever jab BOOKED, Thu 13 Nov", answer set v8,
 *  2026-10-03), unless the question asks about the booking ("Did I book the dentist?"). */
const ARRANGED = /\b(?:booked|scheduled|arranged|reserved|rebooked|rescheduled)\b/gi;
const ASKS_BOOKING = /\b(?:book\w*|schedul\w*|arrang\w*|reserv\w*|appointment|appt)\b/i;
function onlyPlanned(best: string, ask: string): boolean {
  if (DONE.test(best.replace(ARRANGED, ' '))) return false;
  return PLANNED.test(best) || (new RegExp(ARRANGED.source, 'i').test(best) && !ASKS_BOOKING.test(ask));
}

/** Words that exclude each other: a claim with one, where its notes have another and not it, says something the notes do
 *  not ("vegan" from "vegetarian", "exceeding expectations" from "meets expectations", answer set v8, 2026-10-03). */
const CONTRAST: Array<Array<[RegExp, string]>> = [
  [[/\bvegan\b/i, 'vegan'], [/\bvegetarian\b/i, 'vegetarian'], [/\bpesc[ae]tarian\b/i, 'pescatarian']],
  [[/\bexceed\w* expectations\b/i, 'exceeds expectations'], [/\b(?:meet\w*|met) expectations\b/i, 'meets expectations'], [/\bbelow expectations\b/i, 'below expectations']],
  [[/\bpositive\b|\bPOS\b/, 'positive'], [/\bnegative\b|\bNEG\b/, 'negative']],
  [[/\bmarried\b/i, 'married'], [/\bengaged\b/i, 'engaged'], [/\bdivorced\b/i, 'divorced'], [/\bwidowed\b/i, 'widowed']],
  [[/\b(?:lent|lend|lends|lending)\b/i, 'lent'], [/\b(?:borrowed|borrow|borrows|borrowing)\b/i, 'borrowed']],
  [[/\b(?:older|elder)\b/i, 'older'], [/\byounger\b/i, 'younger']],
  [[/\bleft (?:knee|leg|arm|hand|foot|eye|ear|hip|shoulder|ankle|wrist|elbow|lung|kidney)\b/i, 'left'], [/\bright (?:knee|leg|arm|hand|foot|eye|ear|hip|shoulder|ankle|wrist|elbow|lung|kidney)\b/i, 'right']],
  [[/\bupstairs\b/i, 'upstairs'], [/\bdownstairs\b/i, 'downstairs']],
];
function contrastClash(claim: string, src: string): string {
  for (const group of CONTRAST) {
    const mine = group.find(([re]) => re.test(claim));
    if (!mine || mine[0].test(src)) continue;
    const theirs = group.find(([re]) => re !== mine[0] && re.test(src));
    if (theirs) return `${theirs[1]}, not ${mine[1]}`;
  }
  return '';
}
/** "Activities totaling 5 CEUs (paeds airway - 3, journal club - 2, symposium - 6, case review - 1, SASL - 2)": the parts the
 *  answer lists add up to 14, not 5. It went to an app as checked: 5 is in the notes, as the ethics minimum (a live test,
 *  2026-10-03). Each listed part's last number is its value. */
function badTotal(claim: string): string {
  for (const m of claim.matchAll(/\btotal(?:s|ing|led|ling)?\s+(?:of\s+)?(\d+(?:\.\d+)?)[^()]{0,60}\(([^()]+)\)/gi)) {
    const parts = m[2].split(/[,;]|\band\b/).map(x => x.trim()).filter(Boolean);
    const values = parts.map(x => (x.match(/\d+(?:\.\d+)?/g) ?? []).at(-1));
    if (parts.length < 2 || values.some(v => v === undefined)) continue;
    const sum = values.reduce((a, v) => a + Number(v), 0);
    if (Math.abs(sum - Number(m[1])) > 1e-9) return String(Math.round(sum * 100) / 100);
  }
  return '';
}
/** "From Aarhus" where the notes say to Aarhus ("tog til Aarhus ... fra Københavns Hovedbanegård", blind answer set v7):
 *  where the notes name the place only after a word for "to", "from" it is wrong, and the other way round. */
const FROM_WORD = /^(?:from|fra|från|von|vom|de|desde|van|z|ze|od|da)$/i;
const TO_WORD = /^(?:to|til|till|nach|zum|zur|à|a|para|naar|do|na|ad)$/i;
function directionClash(claim: string, src: string): string {
  const sw = src.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const said = (word: RegExp, name: string) => sw.some((w, i) => i > 0 && word.test(sw[i - 1]) && (fold(w) === name || (fold(w).startsWith(name) && fold(w).length - name.length <= 3)));
  for (const m of claim.matchAll(/\b([Ff]rom|[Tt]o)\s+(\p{Lu}[\p{L}-]+)/gu)) {
    const name = fold(m[2]);
    const [mine, other] = /^from$/i.test(m[1]) ? [FROM_WORD, TO_WORD] : [TO_WORD, FROM_WORD];
    if (said(other, name) && !said(mine, name)) return `${/^from$/i.test(m[1]) ? 'to' : 'from'} ${m[2]}, not ${m[1].toLowerCase()} it`;
  }
  return '';
}
/** A time or date the claim takes from a note that a newer cited note on the same thing replaces, where the newer one gives
 *  another: "now on Wednesday 12 March at 15:30" from "Mon 10 Mar, 15:30" and "moved to Wed 12 Mar 09:00" (answer set
 *  v8, 2026-10-03). A claim that says the value is the old one ("it used to be 17:00") is not stale. */
function staleValue(claim: string, cited: string[]): string {
  if (cited.length < 2 || /\b(?:used to|previously|formerly|originally|before that|no longer|instead of|moved from|changed from|was (?:at|on|in))\b/i.test(claim)) return '';
  const values = (t: string) => [
    ...[...t.matchAll(/\b(\d{1,2})[:.](\d{2})\b/g)].map(m => ({ kind: 'time', v: `${Number(m[1]) % 12}:${m[2]}` })),
    ...datesIn(t).map(d => ({ kind: 'date', v: `${d.m}-${d.d}` })),
  ];
  const mine = values(claim);
  for (const older of cited) for (const newer of cited) {
    if (older === newer || !sameSubject(older, newer) || !newerThan(newer, older)) continue;
    const was = values(older);
    const now = values(newer);
    const stale = mine.find(x => was.some(y => y.kind === x.kind && y.v === x.v) && !now.some(y => y.kind === x.kind && y.v === x.v));
    if (stale && now.some(y => y.kind === stale.kind && !mine.some(x => x.kind === y.kind && x.v === y.v))) return stale.kind;
  }
  return '';
}
/** Two words in a row in the question ("gas bill") that an excerpt not cited has in a row, and the cited ones do not. */
function phraseElsewhere(asked: string, cited: string, excerpts: string[]): boolean {
  const qw = wordsOf(asked);
  // Names are left out: "Lena's flight" is whose flight, not a two-word thing.
  const names = new Set(namesIn(` x ${asked}`).map(fold));
  const content = (w: string) => w.length > 2 && !STOP.has(w) && !names.has(w) && !GENERIC_Q.test(stem(w)) && !/^\d/.test(w);
  const pairs = qw.slice(1).map((w, i) => [qw[i], w] as const).filter(([a, b]) => content(a) && content(b));
  if (!pairs.length) return false;
  const inRow = (t: string, [a, b]: readonly [string, string]) => { const ws = wordsOf(t); return ws.some((w, i) => i + 1 < ws.length && stem(w) === stem(a) && stem(ws[i + 1]) === stem(b)); };
  return pairs.some(p => !inRow(cited, p) && excerpts.some(e => !cited.includes(e) && inRow(e, p) && !sameSubject(e, cited) && !newerThan(cited, e)));
}

/** The zero of each run of ten digits in other scripts (Arabic-Indic, Devanagari, Bengali, Thai, full-width and others). */
const DIGIT_ZEROS = [0x0660, 0x06f0, 0x07c0, 0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6, 0x0c66, 0x0ce6, 0x0d66, 0x0de6, 0x0e50, 0x0ed0, 0x0f20, 0x1040, 0x17e0, 0x1810, 0xff10];
function plainDigits(t: string): string {
  return t.normalize('NFKC').replace(/\p{Nd}/gu, c => { const n = c.codePointAt(0)!; const z = DIGIT_ZEROS.find(x => n >= x && n <= x + 9); return z === undefined ? c : String(n - z); });
}

/** Two texts about one subject: they share a name ("Olu vitamin D 1000 IU" and "GP upped Olu to 2000 IU"), or three
 *  words. Two packing lists sharing "hat" and "thermos" are not one subject. */
function sameSubject(a: string, b: string): boolean {
  const sa = contentStems(a);
  return [...contentStems(b)].filter(w => sa.has(w)).length >= 3 || sameName(a, b);
}
/** A name in both: a word written with a capital in both, wherever it stands ("Mar 2024: Siobhan's flat", "Aug 2025:
 *  Siobhan moved"). */
function sameName(a: string, b: string, except: string[] = []): boolean {
  // Letters of any alphabet: "Renée" is one name in both notes, not "Ren" (blind answer set v4).
  const caps = (t: string) => new Set((t.match(/\p{Lu}[\p{L}'’-]+/gu) ?? []).map(w => fold(w.replace(/['’]s$/, ''))).filter(w => w.length > 2 && !STOP.has(w) && !MONTHS.has(w) && !DAYS.has(w) && !except.includes(w)));
  const ca = caps(a);
  return [...caps(b)].some(w => ca.has(w));
}

/** The answer guessing: words a note would need to say for the guess to be the note's. */
const GUESS = /\b(?:likely|probably|possibly|presumably|perhaps|maybe|i think|i guess|i assume|might be|could be|seems to|appears to)\b/i;
/** Words of a question about where someone or something is, and the notes' words for a move. */
const PLACE_Q = /^(?:address|addresse|live|lives|living|home|house|flat|apartment|where|stay|stays|staying)$/;
const MOVED = /\b(?:moved|moving|relocat\w*|new (?:address|flat|house|home|place))\b/i;
const CHANGED = /\b(?:update[ds]?|updated|moved|changed|now|new|no longer|instead|replaced|rescheduled|postponed|cancel+ed|from now on|as of|starting|since)\b/i;
const latestYear = (t: string) => Math.max(0, ...[...t.matchAll(/\b(20\d{2})(?:\s*\/\s*(\d{2}))?\b/g)].map(m => (m[2] ? 2000 + Number(m[2]) : Number(m[1]))));
/** `a` is newer than `b`: it names a later year, or says something changed where `b` does not. */
function newerThan(a: string, b: string, changed: RegExp = CHANGED): boolean {
  const ya = latestYear(a);
  const yb = latestYear(b);
  return (ya > 0 && yb > 0 && ya > yb) || (changed.test(a) && !changed.test(b) && !(ya > 0 && yb > ya));
}
/** The same words without the ones that call off one occasion: "chess club is cancelled that week" changes when it meets, not where. */
const CHANGED_PLACE = new RegExp(CHANGED.source.replace('cancel+ed|', '').replace('postponed|', '').replace('rescheduled|', ''), 'i');
/** Roles a title and a name answer, and a title before a name. */
const ROLE_HEAD = /^(?:teacher|teachers|tutor|coach|doctor|dentist|gp|vet|principal|headteacher|instructor|trainer|physio|therapist)$/;
const TITLED_NAME = /\b(?:Mr|Mrs|Ms|Miss|Mx|Dr|Prof|Professor|Coach|Sensei|Whaea|Matua)\.?\s+\p{Lu}/u;
/**
 * A titled name on the owner's line answers a role only when the line says that role: the role's own word ("dentist Dr Patel" for the dentist), or for a school
 * role a class marker ("yr 4", "Rm 6", "class 5"). "BEAN - dentist Dr Patel" and "BEAN - mum is Mrs Tupou" do not name Bean's teacher (audit AUD21-4).
 */
const SCHOOL_ROLE = /^(?:teacher|teachers|tutor|principal|headteacher|instructor|trainer|coach)$/;
function roleOnLine(head: string, line: string): boolean {
  const l = line.toLowerCase();
  if (l.includes(head.replace(/s$/, ''))) return true;
  return SCHOOL_ROLE.test(head) && /\b(?:yr|year|class|grade|form)\s*\d|\b(?:rm|room)\s*\d/.test(l);
}
/**
 * The lines of a note as a person meant them: a line that does not end a sentence and is followed by a line that starts with a small letter (not a bullet) is one line
 * wrapped ("Pickup is at 3pm" / "unless Dad is late, then 4pm"), so a hedge on the next wrapped line still holds the claim (audit AUD21-12). Bullets, numbers and lines that start
 * with a capital are each their own.
 */
function logicalLines(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/\n+/)) {
    const l = raw.trim();
    if (!l) continue;
    if (out.length && /^\p{Ll}/u.test(l) && !/[.!?:;]$/.test(out[out.length - 1])) out[out.length - 1] += ` ${l}`;
    else out.push(raw);
  }
  return out;
}
/** Words that say a date, time or place was moved to another. */
const MOVED_TO = /\b(?:moved|rescheduled|postponed|brought forward|pushed back|changed to|instead of|no longer)\b/i;
/** A question about when: a day, a date, a time, or whether it is on. */
const WHEN_Q = /\b(?:when|what\s+(?:time|day|date|night)|which\s+(?:day|date|night)|what\s+days|which\s+days|how\s+long\s+until|is\s+it\s+(?:on|still\s+on)|schedule)\b/i;
/**
 * Excerpt `i` was written on an earlier day than the newest note the answer cites, by the days the notes were written (2026-11-20,
 * development person G: "WEEKLY OPS MEETING MOVED", written on 16 January, was taken for a newer word than the tonjiru recipe of
 * 8 February, because it says "moved"; the recipe's right amount was held). Unknown days, or the same day, decide nothing: the
 * words of the notes are judged as before.
 */
function writtenBefore(i: number, cited: number[], written?: string[]): boolean {
  const day = written?.[i];
  const citedDays = cited.map(n => written?.[n - 1] ?? '');
  if (!day || !citedDays.length || citedDays.some(d => !d)) return false;
  return day < citedDays.sort().at(-1)!;
}
/** An uncited excerpt on the same thing that is newer than the cited ones and gives a fact the answer does not have. */
/** Excerpt `i` was written on a later day than every note the answer cites (all days known). */
function writtenAfter(i: number, cited: number[], written?: string[]): boolean {
  const day = written?.[i];
  const citedDays = cited.map(n => written?.[n - 1] ?? '');
  if (!day || !citedDays.length || citedDays.some(d => !d)) return false;
  return day > [...citedDays].sort().at(-1)!;
}
/**
 * `later`: excerpts written on a later day than every cited note. One of them that says something changed, about what is asked (a word of
 * the question, or what it asks is done: "start"), is newer even when the cited note has a word of change of its own (2026-11-20, the
 * third fresh person: "New colleague Joaquim starts Mon 5 Oct", written 21 September, was not taken as older than "Joaquim start moved,
 * now Mon 12 Oct not the 5th", written 6 October, because it says "new"; free mode answered the moved date, marked verified).
 */
function newerElsewhere(answer: string, cited: string, excerpts: string[], topic: string[], asked: string[] = [], whenQ = true, later: Set<string> = new Set(), doing: string[] = [], askedKind: 'who' | 'number' | 'any' = 'any'): boolean {
  // A note that calls off one occasion says nothing new about where or how much (the chess club "cancelled that week" is not a newer place).
  const changed = whenQ ? CHANGED : CHANGED_PLACE;
  const said = new Set([...wordsOf(answer), ...(answer.match(/\d+(?:[.,:]\d+)?/g) ?? [])]);
  return excerpts.some(e => {
    if (cited.includes(e)) return false;
    // On the same thing: a name in common that ties the two notes ("swapped w/ Renée" after "Renée tues/thurs"), the asked
    // person and a change ("Oma moved into Haus Sonnenhof"), or common words and what is asked. A note on the same person
    // and another matter ("Lwazi ... IN for Gr 8 2027") or sharing only "Fri", "Nov", "school" and "hall" is not a newer word
    // on the grade 7 farewell (a live test, 2026-10-03, held the farewell's right date).
    const hits = topic.filter(w => [...contentStems(e)].some(x => related(w, x))).length;
    // The asked thing in both, however written, with a change: "UPDATE 9/29: thanksgiving at Tía Rosa's this yr, NOT ours"
    // after "aug: hosting thanksgiving here" (blind answer set v4).
    const both = asked.some(n => mentions(wordsOf(e), n) && mentions(wordsOf(cited), n));
    // A change about the asked person concerns the asked thing only: "swim moved ... new coach" says nothing of Maya's form
    // tutor (2026-10-04); a move does concern where she lives ("Oma moved into Haus Sonnenhof" for her address).
    // What is asked done, in a later note: "start" in "Joaquim start moved" for "when does Joaquim actually start?".
    const doneHere = later.has(e) && doing.some(w => [...contentStems(e)].some(x => related(w, x)));
    const aboutIt = hits > 0 || !topic.length || (topic.some(w => PLACE_Q.test(w)) && MOVED.test(e)) || doneHere;
    // A later-written note that says the asked thing moved is on it too ("Actually the dentist moved it to Thursday 20 Aug"); the sentence
    // rule below still asks for a value of the kind asked in the sentence that says so.
    // A later note that says the asked thing moved counts through one shared word, whatever names the question holds: telling a
    // person from part of a thing's name by word order released stale answers (audits A5-1, A5-2, 2026-11-21), so this stays strict.
    const movedLater = later.has(e) && MOVED_TO.test(e) && hits > 0;
    const onIt = movedLater || sameName(e, cited, asked) || ((sameName(e, cited) || both) && changed.test(e) && aboutIt) || (sameSubject(e, cited) && (hits > 0 || !topic.length)) || hits >= 2;
    if (!onIt) return false;
    // By the day written: a later note that says the thing was moved (not merely "replaced" or "new": a later repair note on the same
    // vessel is not a newer rota, development person X), about the asked person or two words of the question, and what is asked.
    if (!newerThan(e, cited, changed) && !movedLater && !(later.has(e) && MOVED_TO.test(e) && (both || hits >= 2) && (hits > 0 || doneHere))) return false;
    // A note newer only by its year (a 2026/27 timetable after the 2025/26 one) is judged on the whole note, as before.
    const ya = latestYear(e);
    const yc = latestYear(cited);
    if (ya > 0 && yc > 0 && ya > yc) {
      const facts = [...namesIn(` x ${e}`).map(n => fold(n)), ...(e.match(/\d+(?:[.,:]\d+)?/g) ?? [])];
      return facts.some(f => !said.has(f) && !cited.toLowerCase().includes(f));
    }
    // Otherwise the change must be said about what is asked, with a value of the kind asked (deep analysis L2a, 2026-11-21: "Dona Cláudia
    // moved the catalogue print deadline" was taken as newer about what to bring to the catalogue meeting; "inspection moved to fri 30
    // oct ... rui is back wed" as newer about Rui's flight; "Joaquim start moved ... his laptop" as newer about Tomás's sneakers). The
    // sentence that holds the word of change names a word of the question, the asked person, or what is asked done; and it gives a fact
    // the answer does not: for a "when" question a date, a day or a time, for any other a name or a number that is not part of a date.
    // Cut at every full stop, before a small letter too: notes typed in lower case ("... not the 28th. good because rui is back wed.").
    // "swapped w/ Renée bc of her new shift. I do TUES/THURS now": the second sentence changes the days, about Renée named in the first.
    // The word of change and the fact must be in the sentence itself; what it is about may be named in the sentence before.
    const flat = e.split(/\n+/).flatMap(l => { const ss = l.split(/(?<=[.!?])\s+/).filter(t => t.trim()); return ss.map((t, i) => ({ t, before: i ? ss[i - 1] : '' })); });
    // A bare line of change ("Dentist MOVED", "UPDATE:", four words or fewer) is followed by what it changed to, on the next line or sentence (audit AUD21-3).
    const sentences = flat.map((x, i) => ({ ...x, after: wordsOf(x.t).length <= 4 ? (flat[i + 1]?.t ?? '') : '' }));
    const aboutAsked = (t: string) => topic.some(w => [...contentStems(t)].some(x => related(w, x))) || asked.some(n => mentions(wordsOf(t), n)) || sameName(t, cited, asked)
      || (later.has(e) && doing.some(w => [...contentStems(t)].some(x => related(w, x))));
    return sentences.some(({ t, before, after }) => {
      // The sentence before counts only for a sentence that names no one of its own ("I do TUES/THURS now, she does mon/wed" after "swapped
      // w/ Renée"), never for one about someone else ("Joaquim start moved" after "buy candles for Tomás", the third fresh person).
      if (!changed.test(t) || !(aboutAsked(t) || (!ownNames(t, true).length && aboutAsked(before)))) return false;
      // Called off is itself the answer to "when" ("Chess club is cancelled that week anyway").
      if (whenQ && /\b(?:cancel+ed|called off|postponed|not on)\b/i.test(t)) return true;
      // The value of the kind asked: a date, day or time for "when"; a name for "who"; a number for "how many / how much / how long"; else
      // either. Names are words with a capital inside the sentence, not its first word and not words shouted in capitals ("WEEKLY OPS
      // MEETING MOVED" names no one: development person G).
      const tt = after ? `${t} ${after}` : t;
      const names = [...ownNames(t), ...(after ? ownNames(`x ${after}`) : [])].map(n => fold(n));
      const numbers = dropDates(tt).match(/\d+(?:[.,:]\d+)?/g) ?? [];
      const facts = whenQ
        ? [...datesIn(tt).map(d => d.text.toLowerCase()), ...(tt.match(/\b\d{1,2}[:.]\d{2}\b|\b\d{1,2}\s?(?:am|pm)\b/gi) ?? []).map(x => x.toLowerCase()), ...(wordsOf(tt).filter(w => DAYS.has(w)))]
        : askedKind === 'who' ? names : askedKind === 'number' ? numbers : [...names, ...numbers];
      const citedFolded = fold(cited);
      return facts.some(f => !said.has(f) && !cited.toLowerCase().includes(f) && !citedFolded.includes(fold(f)));
    });
  });
}
/** Names a sentence gives itself: capitalised words after its first word, not shouted in capitals, not a day or a month. */
function ownNames(t: string, withFirst = false): string[] {
  const first = withFirst ? (t.trim().match(/^\p{Lu}\p{Ll}[\p{L}'’-]*/u) ?? []) : [];
  return [...first, ...(t.trim().match(/(?<=\s)\p{Lu}[\p{Ll}][\p{L}'’-]*/gu) ?? [])].map(w => w.replace(/['’]s$/, '')).filter(w => !DAYS.has(w.toLowerCase()) && !MONTHS.has(w.toLowerCase()) && !STOP.has(w.toLowerCase()));
}
/** The text without its dates and clock times. */
function dropDates(t: string): string {
  let out = t;
  for (const d of datesIn(t)) out = out.replace(d.text, ' ');
  return out.replace(/\b\d{1,2}[:.]\d{2}\b|\b\d{1,2}\s?(?:am|pm)\b/gi, ' ');
}

/** Words for a relation rather than a name: the person behind one may be named in the notes. */
// Pets too (deep analysis L2b: "the dog's vaccine" is Biscuit's).
const RELATION = /^(?:dog|cat|puppy|kitten|pet|rabbit|bird|horse|mum|mom|mother|mama|mam|dad|father|papa|parents?|sister|sis|brother|bro|son|daughter|kids?|child|baby|wife|husband|partner|boyfriend|girlfriend|fianc[eé]e?|grandma|grandpa|granny|gran|grandad|nan|nana|gogo|aunt|auntie|uncle|cousin|niece|nephew|boss|manager|friend|neighbou?r|colleague|teacher|coach|doctor|in-laws?|stepmum|stepmom|stepdad)$/i;
/** Whose `thing` the cited text gives, when every mention of it has an owner and none is `owner`: "Mum" for "Freja". */
function whoseElse(thing: string, owner: string, text: string): string | null {
  // "My blood type: O+" is the writer's own, not Dad's (blind answer set v7).
  const owners = [...text.matchAll(new RegExp(`(?:(\\p{L}+)['’]s\\s+|(?<![\\p{L}])(my|our)\\s+)?(?:[\\p{L}\\p{N}]+\\s+){0,2}?(?<![\\p{L}])${thing.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}])`, 'giu'))].map(m => m[1] ?? (m[2] ? 'my' : null));
  // A relation and a name may be one person: "my sister's wedding" may well be "Zanele's wedding". Only the writer's own
  // ("my") is never their sister's.
  const same = (o: string) => fold(o) === fold(owner) || (o === 'my' && /^(?:person|you|your|me|i)$/i.test(owner))
    || (RELATION.test(owner) && o !== 'my' && !RELATION.test(o));
  // "he's working Saturday" is "he is": not an owner.
  if (!owners.length || owners.some(o => o === null || CONTRACTION.test(o) || same(o))) return null;
  return `${owners[0] === 'my' ? 'your own' : `${owners[0]}'s`} ${thing}`;
}

/**
 * The excerpts an answer draws on when it cites none: the fewest that hold its own words (those not in the question) and
 * its numbers, the one holding most first. None when nothing matches; then every excerpt counts, as before.
 */
function drawnOn(answer: string, question: string, excerpts: string[]): number[] {
  const q = [...contentStems(question)];
  const want = [...[...contentStems(answer)].filter(w => !q.some(x => related(w, x))), ...[...numbersIn(answer)].map(n => `#${n}`)];
  const holds = excerpts.map(e => { const st = [...contentStems(e)]; const nums = numbersIn(e); return want.filter(w => (w.startsWith('#') ? nums.has(w.slice(1)) : st.some(x => related(w, x)))); });
  const left = new Set(want);
  const out: number[] = [];
  for (;;) {
    let best = -1;
    let most = 0;
    holds.forEach((h, i) => { const n = h.filter(w => left.has(w)).length; if (n > most) { most = n; best = i; } });
    if (best < 0) break;
    out.push(best + 1);
    for (const w of holds[best]) left.delete(w);
  }
  return out.sort((a, b) => a - b);
}

/**
 * One side denies what the other states: a "not" (or "no longer", "never", "unpaid") whose next words the other side has
 * too. "Starting Mar 9 it is 7:45am and on Teams, not in 2B anymore" does not deny "the standup is on Teams at 7:45am"
 * (a live test, 2026-10-02, withheld that right answer as "the notes say the opposite"). With nothing after the negation
 * ("..., not." or "unpaid."), the old reading stays: any difference in negation is a clash.
 */
function opposite(src: string, claim: string): boolean {
  const sNeg = NEGATION.test(src);
  const cNeg = NEGATION.test(claim) || /^\s*no\s*[,.!;:]/i.test(claim);
  if (sNeg === cNeg) return false;
  const [neg, other] = sNeg ? [src, claim] : [claim, src];
  const theirs = scopeWords(other);
  const has = (w: string) => theirs.some(o => o === w || (/^\p{L}+$/u.test(w) && /^\p{L}+$/u.test(o) && related(stem(w), stem(o))));
  for (const m of neg.matchAll(new RegExp(NEGATION.source, 'gi'))) {
    // The words a negation covers: up to the end of its clause, or a "but" or "instead" that turns it around. A negation
    // whose own clause names something the other side does not ("hakone ryokan NOT booked") is about that thing.
    const at = m.index ?? 0;
    // Notes break clauses with a dash too ("... at Fourfelt-hallen - don't plan anything Thurs night"), and what is denied
    // is the first thing after the negation ("plan"), not every word after it (a live test, 2026-10-03).
    const scope = scopeWords(neg.slice(at + m[0].length).split(/[.;!?,:]|\s[-–—]\s|\b(?:but|instead|rather|only)\b/i)[0]).filter(w => !NEG_FILLER.has(w)).slice(0, 2);
    // "The £95 excess is for a full screen replacement, not the chip repair": the claim says what the excess is not for. It
    // clashes only where a note puts the excess with the chip repair, in one clause (answer set v8, 2026-10-03, held the
    // right answer over "chip repair covered in full").
    if (neg === claim && /^not$/i.test(m[0]) && /,\s*(?:and\s+|but\s+)?$/.test(neg.slice(0, at))) {
      const lead = scopeWords(neg.slice(0, at)).filter(w => !scope.includes(w) && !GENERIC_SUBJECT.test(w));
      const together = src.split(/[.;!?,:()]|\s[-–—]\s/).some(c => { const cw = scopeWords(c); return scope.some(w => cw.some(o => sameWord(w, o))) && lead.filter(w => cw.some(o => sameWord(w, o))).length >= 2; });
      if (!together) continue;
    }
    const subject = scopeWords(neg.slice(0, at).split(/[.;!?,:()]|\s[-–—]\s|\b(?:and|but)\b/i).pop() ?? '').filter(w => !GENERIC_SUBJECT.test(w));
    if (subject.length && !subject.some(has)) continue;
    // With nothing after it ("..., not." or "unpaid."), the old reading stays: any difference in negation is a clash.
    if (!scope.length || scope.some(has)) return true;
  }
  return false;
}
/**
 * A claim that states what a cited sentence denies, however short the claim: "Lilies" from "bring a plant, not lilies",
 * "in 2B" from "not in 2B anymore", "paid" from "unpaid". Before 2026-10-02 a claim sharing fewer than two words with the
 * note was never compared for negation at all.
 */
function denied(claim: string, cited: string[]): boolean {
  if (NEGATION.test(claim) || /^\s*no\s*[,.!;:]/i.test(claim)) return false;
  const mine = scopeWords(claim);
  // The first word a negation covers decides: "NOT the dark roast" denies "dark", not every "roast" ("medium roast" stands).
  // A negation whose own clause names something the claim does not ("hakone ryokan NOT booked") is about that, not the claim.
  return deniedSpans(cited).some(d => mine.some(o => sameWord(d.head, o)) && (!d.subject.length || d.subject.some(w => mine.some(o => sameWord(w, o)))));
}
/** For a question about what the person avoids: the answer names something a cited note negates (or no note negates anything). */
function namesDenied(claim: string, cited: string[]): boolean {
  // What a note avoids: after a negation, or after "avoids", "allergic to", "can't eat", "NO" ("NO gluten (bread, pasta)").
  const avoided: string[] = [...deniedHeads(cited)];
  for (const src of cited) {
    for (const m of src.matchAll(/\b(?:avoid(?:s|ed|ing)?|allergic to|allerg(?:y|ies) to|intolerant (?:of|to)|dislikes?|hates?|skips?|(?:can['’]?t|cannot|shouldn['’]?t|won['’]?t) (?:eat|have|drink|take|use)|no)\b/gi)) {
      avoided.push(...scopeWords(src.slice((m.index ?? 0) + m[0].length).split(/[.;!?:]|\b(?:but|instead|rather|only)\b/i)[0]).filter(w => !NEG_FILLER.has(w)).slice(0, 4));
    }
  }
  const mine = scopeWords(claim);
  return !avoided.length || avoided.some(w => mine.some(o => sameWord(w, o)));
}
/**
 * The cited text, plus any other excerpt about the same thing (two content words in common): a later note often drops
 * the name ("piano moved to THURSDAYS" after "zoë piano w/ Mrs. Abernathy"), so a name may come from there.
 */
function linked(cited: string, excerpts: string[]): string {
  const mine = contentStems(cited);
  const more = excerpts.filter(e => !cited.includes(e) && [...contentStems(e)].filter(w => mine.has(w)).length >= 2);
  return [cited, ...more].join('\n');
}
function deniedHeads(cited: string[]): string[] {
  return deniedSpans(cited).map(d => d.head);
}
/** Each negation in the cited text: the first word it covers, and the content words of its clause before it (its subject). */
function deniedSpans(cited: string[]): Array<{ head: string; subject: string[] }> {
  const out: Array<{ head: string; subject: string[] }> = [];
  for (const src of cited) {
    for (const m of src.matchAll(new RegExp(NEGATION.source, 'gi'))) {
      const at = m.index ?? 0;
      const un = /^un(\p{L}{3,})$/iu.exec(m[0]);
      const head = un ? un[1].toLowerCase() : scopeWords(src.slice(at + m[0].length).split(/[.;!?,:]|\b(?:but|instead|rather|only)\b/i)[0]).filter(w => !NEG_FILLER.has(w))[0];
      const before = src.slice(0, at).split(/[.;!?,:()]|\b(?:and|but)\b/i).pop() ?? '';
      if (head) out.push({ head, subject: scopeWords(before).filter(w => !GENERIC_SUBJECT.test(w)) });
    }
  }
  return out;
}
const sameWord = (w: string, o: string) => w === o || (/^\p{L}+$/u.test(w) && /^\p{L}+$/u.test(o) && stem(w) === stem(o));
// Words that follow a negation without being what it denies ("not yet booked", "not in 2B anymore").
const NEG_FILLER = new Set('anymore yet longer again really always ever just even still too very quite much more sure actually exactly necessarily currently'.split(' '));
// "It isn't booked yet": the "isn't" and "yet" say nothing the notes must hold (answer set v8, 2026-10-03).
const LITTLE = /^(?:\p{L}+n['’]t|(?:is|are|was|were|do|does|did|has|have|had|ca|wo|could|would|should|must|need)nt|yet|still|already|now|also|just|really|only|even)$/u;
// Words that carry no content of their own ("No, it hasn't been paid yet").
const FUNCTION_WORD = /^(?:(?:has|have|had|is|are|was|were|do|does|did|ca|wo|could|would|should)n['’]?t|yet|still|already|now|also|just|really|only|even|ever|never|always)$/;
// Words before a negation that do not name a different thing ("rest still unpaid" is about the same invoice).
const GENERIC_SUBJECT = /^(?:is|are|was|were|be|been|it|its|they|she|he|we|you|does|do|did|has|have|had|yet|still|rest|remainder|balance|part|half|some|most|others?|everything|everyone|all)$/;
const scopeWords = (t: string) => (t.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).filter(w => !STOP.has(w) && (w.length > 2 || /\d/.test(w)));

/** Words of a text without accents, case or possessives, for comparing names ("Mamá's" and "mama" match). */
// Accents fall away from Latin letters only: Devanagari's vowel signs are part of its words ("दादी" is not "दद").
const fold = (s: string) => s.normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').toLowerCase();
// A short prefix written onto a name is a word of its own: isiZulu "sikaSipho" (of Sipho), "kuGogo" (to Gogo) (answer set v8,
// 2026-10-03). Only lower case followed by a capitalized name: "iPhone" and "McDonald" stay whole.
const wordsOf = (s: string) => fold(s.replace(/(?<![\p{L}])(\p{Ll}{2,4})(?=\p{Lu}\p{Ll})/gu, '$1 ')).replace(/[’']s\b/g, '').split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
/** Whether a text's words name this: the whole name as one word ("Wi-Fi" as "wifi") or its words in a row. With `inflect`
 *  (notes in another language), a one-word name of four letters or more may carry a case ending. */
function mentions(words: string[], name: string, inflect = false): boolean {
  const n = wordsOf(name);
  if (!n.length) return true;
  if (words.includes(n.join(''))) return true;
  // A note's short form ("Gr 7" for Grade 7, "Yr 3" for Year 3) or the city's name in its own language ("Lisboa").
  if (n.length === 1 && (SHORT_FOR[n[0]] ?? []).some(x => words.includes(x))) return true;
  // The same name in another script: "Dadi" in "दादी", "Natasha" in "Наташа", "Ken-chan" in "ケンちゃん".
  if (n.every(x => /^\p{Script=Latin}+$/u.test(x)) && words.some(w => !/\p{Script=Latin}/u.test(w) && /\p{L}/u.test(w))) {
    const said = n.join('');
    // Japanese runs on without spaces: a name of four letters or more may sit inside a run of kana ("土曜にケンちゃんが来る").
    const sk = skeleton(said);
    if (sk.length >= 4 && words.some(w => (w.match(/[\p{Script=Hiragana}\p{Script=Katakana}ー]+/gu) ?? []).some(run => skeleton(latinOf(run)).includes(sk)))) return true;
    for (let i = 0; i < words.length; i++) {
      if (/\p{Script=Latin}/u.test(words[i])) continue;
      let run = '';
      for (let j = i; j < Math.min(words.length, i + n.length + 1); j++) { run += latinOf(words[j]); if (sameSound(said, run)) return true; }
    }
  }
  const other = EXONYMS.find(g => g.includes(n.join(' ')));
  if (other && other.some(alt => { const a = alt.split(' '); return words.some((_, i) => a.every((x, j) => words[i + j] === x)); })) return true;
  // The genitive of Danish, Norwegian, Swedish and German has no apostrophe: "Birgittes æblekage" is Birgitte's.
  if (n.length === 1 && words.includes(`${n[0]}s`)) return true;
  for (let i = 0; i + n.length <= words.length; i++) if (n.every((x, j) => words[i + j] === x)) return true;
  // Polish and its neighbours change a name's ending: "Kuba" is "Kubę", "Kuby", "Kubie"; "Pączek" is "Pączka"; "Paweł"
  // is "Pawła" (a third live test, 2026-10-03, held right answers as "Kuba is not in the cited notes"). Only in notes in
  // another language, so "Anna" and "Annie" stay two people in English.
  if (inflect && n.length === 1 && n[0].length >= 4) return words.some(w => caseForm(w, n[0]));
  return false;
}
/** Short forms notes use for a word an answer capitalizes ("Lwazi's Grade 7 farewell" from "Gr 7 farewell dinner", a live
 *  test; "Year 3" from "Yr 3", answer set v8, 2026-10-03). */
const SHORT_FOR: Record<string, string[]> = {
  grade: ['gr'], year: ['yr'], room: ['rm'], street: ['st', 'str'], road: ['rd'], avenue: ['ave', 'av'], doctor: ['dr'],
  professor: ['prof'], mount: ['mt'], department: ['dept'], university: ['uni'], hospital: ['hosp'], apartment: ['apt'],
  number: ['no', 'nr'], primary: ['prim'], secondary: ['sec'], junior: ['jr'], senior: ['sr'], saint: ['st'],
};
/** A city's name in English and in its own language, accents folded ("Lisbon" and "Lisboa", answer set v8, 2026-10-03). */
const EXONYMS: string[][] = [
  ['lisbon', 'lisboa'], ['munich', 'munchen'], ['cologne', 'koln'], ['vienna', 'wien'], ['prague', 'praha'], ['warsaw', 'warszawa'],
  ['krakow', 'cracow'], ['copenhagen', 'københavn', 'kobenhavn'], ['gothenburg', 'goteborg'], ['rome', 'roma'], ['milan', 'milano'],
  ['naples', 'napoli'], ['turin', 'torino'], ['florence', 'firenze'], ['venice', 'venezia'], ['seville', 'sevilla'], ['athens', 'athina'],
  ['moscow', 'moskva'], ['brussels', 'bruxelles', 'brussel'], ['antwerp', 'antwerpen'], ['geneva', 'geneve', 'genf'],
  ['nuremberg', 'nurnberg'], ['hanover', 'hannover'], ['bucharest', 'bucuresti'], ['belgrade', 'beograd'], ['kyiv', 'kiev'],
  ['gdansk', 'danzig'], ['wroclaw', 'breslau'], ['the hague', 'den haag'], ['durban', 'ethekwini'], ['pretoria', 'tshwane'],
  ['beijing', 'peking'], ['mumbai', 'bombay'], ['chennai', 'madras'], ['kolkata', 'calcutta'], ['bengaluru', 'bangalore'],
  ['mexico city', 'ciudad de mexico', 'cdmx'], ['cape town', 'kaapstad'], ['johannesburg', 'joburg', 'jozi', 'egoli'],
  ['lyon', 'lyons'], ['marseille', 'marseilles'], ['the netherlands', 'nederland'], ['germany', 'deutschland'],
  ['spain', 'espana'], ['poland', 'polska'], ['denmark', 'danmark'], ['norway', 'norge'], ['sweden', 'sverige'],
  ['italy', 'italia'], ['brazil', 'brasil'], ['japan', 'nihon', 'nippon'],
  // The same test under its other letters ("wyniki EKG" are the ECG results).
  ['ecg', 'ekg'],
];
function caseForm(word: string, name: string): boolean {
  // "na Lipowej", "z Lipową": a street named like an adjective (answer set v8, 2026-10-03).
  if (name.endsWith('a')) { const base = name.slice(0, -1); return word.startsWith(base) && ['', 'e', 'y', 'i', 'ie', 'o', 'u', 'ej', 'ą', 'ę'].includes(word.slice(base.length)); }
  return [name, name.replace(/e(\p{L})$/u, '$1')].some(b => word.startsWith(b) && ['a', 'owi', 'em', 'iem', 'u', 'ie', 'y', 'i', 'om', 'ami'].includes(word.slice(b.length)));
}
