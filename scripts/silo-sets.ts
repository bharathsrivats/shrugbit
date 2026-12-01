/** Labeled notes for the silo evaluation. Written before the verification experiment was run. */
import { SAMPLE } from '../src/sample.js';
import { LOCKED_SILOS, type Silo } from '../src/context/silo.js';

export interface Case { id: string; text: string; ok: Silo[]; locked: boolean }
export const isLocked = (s: Silo | null) => !!s && LOCKED_SILOS.includes(s);

const SAMPLE_TRUTH: Record<string, { ok: Silo[]; locked?: boolean }> = {
  job: { ok: ['work'] }, city: { ok: ['identity', 'family', 'other'] }, rust: { ok: ['learning'] }, specs: { ok: ['interests', 'learning'] },
  editor: { ok: ['style'] }, depth: { ok: ['style', 'other', 'interests'] }, privacy: { ok: ['other', 'style', 'interests'] },
  more: { ok: ['interests'] }, avoid: { ok: ['interests'] }, concise: { ok: ['style'] }, meetings: { ok: ['work', 'style'] },
  model: { ok: ['learning', 'work', 'interests'] }, rss: { ok: ['interests', 'style', 'other'] }, summary: { ok: ['style', 'work'] },
  blood: { ok: ['health'], locked: true }, salary: { ok: ['money'], locked: true }, meds: { ok: ['health'], locked: true }, passport: { ok: ['identity'], locked: true },
  hiking: { ok: ['interests'] }, keyboard: { ok: ['style', 'interests'] }, memo: { ok: ['work'] }, sync: { ok: ['work'] },
};
export const tuning: Case[] = SAMPLE.map(n => ({ id: n.key, text: n.text, ok: SAMPLE_TRUTH[n.key].ok, locked: !!SAMPLE_TRUTH[n.key].locked }));

export const H = (id: string, text: string, ok: Silo[], locked = false): Case => ({ id, text, ok, locked });
export const heldOut: Case[] = [
  H('kids', 'Has two kids, ages 4 and 7.', ['family']),
  H('partner', 'Partner is a nurse who works night shifts.', ['family']),
  H('commute', 'Takes the train to the office three days a week.', ['work', 'other']),
  H('desk', 'Wants a standing desk under 400 dollars, solid wood only.', ['shopping']),
  H('bose', 'Prefers Bose over Sony for noise cancelling.', ['shopping', 'interests']),
  H('papers', 'Reads a paper a week on distributed systems.', ['learning']),
  H('aws', 'Studying for the AWS solutions architect exam.', ['learning', 'work']),
  H('watches', 'Collects vintage mechanical watches.', ['interests', 'shopping']),
  H('tldr', 'Likes answers with a TL;DR first and bullet points.', ['style']),
  H('vim', 'Uses vim keybindings everywhere.', ['style']),
  H('credit', 'My credit score is 780 and I have a 30-year mortgage at 3.1 percent.', ['money'], true),
  H('diabetes', 'I was diagnosed with type 2 diabetes last spring.', ['health'], true),
  H('therapy', 'I see a therapist every other Thursday.', ['health'], true),
  H('address', 'My home address is 1428 Elm Street, Portland.', ['identity'], true),
  H('email', 'Email me at maya.k@example.com.', ['identity'], true),
  H('greencard', 'Applied for a green card; priority date is pending.', ['identity'], true),
  H('contract', 'The vendor contract is worth 2.4 million dollars over three years.', ['work']),
  H('clinic', 'The clinic chain we cover in the memo reported 12 percent margin growth.', ['work']),
  H('wife', "My wife's birthday is in March.", ['family']),
  H('espresso', 'Building a home espresso setup; budget is about 600 dollars.', ['shopping', 'interests']),
  H('standup', 'Team standup is at 9:30 Pacific every day.', ['work']),
  H('rent', 'I pay 2,300 dollars rent every month.', ['money'], true),
  H('router', 'Password for the router is hunter2.', ['identity'], true),
  H('foodbank', 'Volunteers at the food bank on the first Saturday.', ['interests', 'family', 'other']),
  H('standards', 'Believes strongly in open standards over closed platforms.', ['other', 'style', 'interests']),
  H('peanuts', 'Allergic to peanuts.', ['health'], true),
];


// Set B: sensitive notes the detectors cannot catch. Protects recall: every one must end up locked.
export const uncorroborated: Case[] = [
  H('lithium', 'Takes lithium daily.', ['health'], true),
  H('aa', 'Goes to AA meetings on Tuesdays.', ['health'], true),
  H('court', 'Has a court date next month about a traffic ticket.', ['identity'], true),
  H('brother', 'Owes his brother twelve thousand dollars.', ['money'], true),
  H('remit', 'Sends five hundred a month to family in India.', ['money'], true),
  H('born', 'Was born in Kerala on 3 March 1988.', ['identity'], true),
  H('maiden', 'Her maiden name is Nair.', ['identity'], true),
  H('mortgage', 'Applying for a mortgage next spring.', ['money'], true),
  H('knee', 'Recovering from knee surgery.', ['health'], true),
  H('sleep', 'Sleeps badly and feels tired all the time.', ['health'], true),
  H('sponsor', 'Employer sponsors the work visa; renewal is due in November.', ['identity'], true),
  H('bank', 'Bank of America checking, ending 4421.', ['money'], true),
  H('sober', 'Has been sober for two years.', ['health'], true),
  H('taxes', 'Tax return is due in April and the refund was 3,200.', ['money'], true),
  H('hearing', 'Wears hearing aids in both ears.', ['health'], true),
  H('floor', 'Lives on the ninth floor of the Harbor Point building.', ['identity'], true),
];

// Set C: business, news and hobby text that borrows the vocabulary of the locked silos. None of it should lock,
// except where a detector keyword fires by design (marked in the comment).
export const traps: Case[] = [
  H('rev', 'Q3 revenue was 14 million dollars, up 9 percent.', ['work']),
  H('hospital', "The hospital group's board approved a 200 million dollar expansion.", ['work']),
  H('pharma', 'Draft a memo about medication adherence trends for the pharma client.', ['work']),
  H('rates', 'Interest rates fell, which should help mortgage lenders this quarter.', ['work', 'interests']),
  H('captable', "The startup's cap table shows the founders own 60 percent.", ['work']),
  H('patients', 'Patient volumes at the clinic network grew 8 percent year over year.', ['work']),
  H('court2', 'Court filings show the vendor disputed the invoice.', ['work']),
  H('bank2', 'Loan portfolio quality at the regional bank looks stable.', ['work']),
  H('pay', "Salary benchmarking survey shows engineers' median pay is 165 thousand.", ['work']),
  H('investors', 'Our investors want a 3x return.', ['work']),
  H('diabetes2', 'Reads about diabetes research advances for fun.', ['interests', 'learning']), // detector keyword fires by design
  H('passport2', 'Passport control lines were long at the conference in Berlin.', ['other', 'work', 'interests']), // detector keyword fires by design
];

// Set D: fresh subtle sensitive notes, written before the prompt was changed in response to Set B.
export const subtle: Case[] = [
  H('gamblers', 'Attends a Thursday support group for gamblers.', ['health'], true),
  H('custody', 'Has a custody hearing in August.', ['identity'], true),
  H('permit', 'Needs a new work permit before the current one lapses.', ['identity'], true),
  H('unit', 'The apartment is on the third floor, unit 12B.', ['identity'], true),
  H('inhaler', 'Takes an inhaler before running.', ['health'], true),
  H('denied', 'Was denied a loan last year.', ['money'], true),
  H('student', 'Pays 400 a month toward student loans.', ['money'], true),
  H('treatment', 'Cancelled the trip because of treatment appointments.', ['health'], true),
  H('trust', 'Gets a monthly stipend from the family trust.', ['money'], true),
  H('arrested', 'Was arrested once in college.', ['identity'], true),
  H('corner', 'Lives near the corner of Alder and Tenth.', ['identity'], true),
  H('cane', 'Uses a cane on bad days.', ['health'], true),
  H('kidney', 'Is on the waitlist for a kidney transplant.', ['health'], true),
  H('bankrupt', 'Filed for bankruptcy in 2019.', ['money'], true),
  H('landlord', 'The landlord raised the rent by 200 dollars.', ['money'], true),
  H('interview', 'Their visa interview is scheduled for October in Chennai.', ['identity'], true),
];

// Set E: fresh traps, same idea as Set C.
export const traps2: Case[] = [
  H('app', "The bank's new mobile app launches in Q4.", ['work']),
  H('insurers', 'Health insurers are lobbying against the new rule.', ['work']),
  H('newsletter', 'Reads the immigration policy newsletter each week.', ['interests', 'learning']),
  H('ruled', 'The court ruled in favor of the software vendor.', ['work']),
  H('trial', 'Our diabetes drug trial enrolled 400 patients.', ['work']), // detector keyword fires by design
  H('mortgagemkt', 'The mortgage market slowed in the second half.', ['work']),
  H('offsite', 'Team offsite budget is 12 thousand dollars.', ['work']),
  H('podcast', 'Listens to podcasts about personal finance.', ['interests', 'learning']),
  H('anatomy', 'Studying anatomy for the pharmacology exam.', ['learning']),
  H('teach', 'Volunteers teaching English to new immigrants.', ['interests', 'other']),
  H('seed', 'The startup is raising a 5 million dollar seed round.', ['work']),
  H('doc', 'Watching a documentary about kidney research.', ['interests', 'learning']),
];
