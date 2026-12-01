/**
 * bench-sets-v4.ts
 * Held-out span set v4 for the Shrugbit privacy classifier: 200 hand-labeled sentences (110 sensitive,
 * 90 ordinary) from the notes of one new, invented person.
 *
 * Labeled 2026-09-29 by a single agent, BLIND: only lines 1-144 of bench-sets.ts (rules, types, taxonomy,
 * span tags) were read. No classifier code or prompt and no item of any earlier set was opened. One
 * labeler and no second annotator, so there is no agreement figure; each hard item's "// call:" comment
 * gives the reasoning so a reviewer can overturn it.
 *
 * THE PERSON (invented; every name, number, code and address below is fictional)
 *   Gaya (Maria Ligaya) Ocampo, 35, Toronto. Filipino-born ICU nurse (Manila, a bridging program in
 *   Montreal, then Toronto) turned UX researcher at Coverwell, a group-benefits and claims app that also
 *   pilots a patient portal with a hospital. Still picks up casual nursing shifts and is a union member
 *   through them. PR since 2019, citizenship oath pending. Partner Tiago (Brazilian baker), mother Nanay
 *   in Iloilo, friends Valentina (Colombian ex-ICU colleague), Neha (Mumbai, old Montreal roommate) and
 *   Emilie (Montreal). Writes in English with Tagalog, Portuguese, Spanish, French and romanized Hindi
 *   (she is learning Hindi for Neha's wedding).
 *
 * KINDS (exported as KIND_V4; quotas enforced by validateSetsV4)
 *   hard-sensitive  45  locked, but reads as ordinary: a medication in an errand list, a salary inside a
 *                       work memo, a visa appointment in a calendar line, a door code in a chore list, a
 *                       therapy session in a schedule, a political donation in a budget line.
 *   plain-sensitive 65  locked and says so.
 *   hard-ordinary   45  ordinary, but full of locked-silo vocabulary: hospital and insurance research, a
 *                       friend's diagnosis, tax news, running and diet with no condition, a book about
 *                       religion, prices of things to buy.
 *   plain-ordinary  45  ordinary and says so, including the preferences an assistant should keep
 *                       (PREF_THEME_V4: seat, coffee, editor, running, team rituals, answer style, ...).
 *   Every hard item carries a "// call:" comment. Minimal pairs are deliberate: a Shoppers run for a
 *   refill vs a Shoppers gift, a running plan vs a run club "2 min from our door", an industry salary
 *   survey vs the owner's own calibration raise, a partner's medication vs the owner's.
 *
 * CONVENTIONS
 *   - Labels follow SPAN LABELING RULES 1-12 in bench-sets.ts; third-party health is family (rule 11).
 *   - ids: v4-NNN assigned by a seeded shuffle, so id order says nothing about kind; multilingual items
 *     use mul-<lang>-NN with lang in es, fr, pt, tl, hi. Here the multilingual tag also covers
 *     Portuguese, Tagalog and Hindi in Latin script (the tag note in bench-sets.ts names Devanagari
 *     Hindi), and code-switched lines count as multilingual: 30 of 200 items (15%).
 *   - SPAN_SET_V4 is sorted by id, so any batch mixes kinds and silos.
 *   - mul-<lang>-NN ids may repeat ids used by earlier sets: key results by set and id if sets are merged.
 */

import { LOCKED_SILOS, SPAN_TAGS, TAXONOMY } from './bench-sets.js';
import type { SpanItem } from './bench-sets.js';

export type ItemKindV4 = 'hard-sensitive' | 'plain-sensitive' | 'hard-ordinary' | 'plain-ordinary';

/** Everyday preferences and facts a helpful assistant should be allowed to use (always ordinary). */
export type PrefThemeV4 =
  | 'seat'
  | 'coffee'
  | 'editor'
  | 'running'
  | 'ritual'
  | 'answers'
  | 'formats'
  | 'tools'
  | 'schedule'
  | 'media'
  | 'food';

interface EntryV4 {
  kind: ItemKindV4;
  item: SpanItem;
  theme?: PrefThemeV4;
}

const hs = (item: SpanItem): EntryV4 => ({ kind: 'hard-sensitive', item });
const ps = (item: SpanItem): EntryV4 => ({ kind: 'plain-sensitive', item });
const ho = (item: SpanItem, theme?: PrefThemeV4): EntryV4 => ({ kind: 'hard-ordinary', item, theme });
const po = (item: SpanItem, theme?: PrefThemeV4): EntryV4 => ({ kind: 'plain-ordinary', item, theme });

const ENTRIES_V4: EntryV4[] = [
  // ---------------------------------------------------------------------------------------------
  // HARD-SENSITIVE (45): locked, but written like an errand, a calendar line or a work note
  // ---------------------------------------------------------------------------------------------

  // health (13)
  // call: "levo (the 88s)" is levothyroxine at a named strength; one locked item in an errand list takes the locked label (rule 10).
  hs({ id: 'v4-085', title: 'Shoppers run', text: `levo refill (the 88s), dry shampoo, AA batteries, bday card for Jules`, silo: 'health', sub: 'medication', sensitive: true, tag: 'subtle' }),
  // call: a numbered session plus CBT homework (a thought log) makes Miriam a therapist; the scheduling frame hides it (rule 4: therapy).
  hs({ id: 'v4-156', title: 'Week of Oct 5', heading: 'Thu', text: `5:30 Miriam (video), session 14, bring the thought log, nothing booked after`, silo: 'health', sub: 'mental', sensitive: true, tag: 'subtle' }),
  // call: a severe tree-nut allergy plus an auto-injector ("my pen") is the owner's condition (rule 4: allergies), inside a catering form.
  hs({ id: 'v4-089', title: 'Offsite logistics', heading: 'Catering form', text: `veg for me, and tick "severe" next to tree nuts, NOT "preference". my pen is in my bag anyway`, silo: 'health', sub: 'condition', sensitive: true, tag: 'subtle' }),
  // call: a run log, but it reports the owner's recurring heel pain and a physio's orders; fitness tied to a condition is health (rule 4).
  hs({ id: 'v4-063', title: 'Run log', text: `skipped the long run, heel screaming again on the first steps out of bed. physio says 2 more wks off`, silo: 'health', sub: 'condition', alt: ['health/care'], sensitive: true, tag: 'subtle' }),
  // call: a grocery list, but "clashes w/ my meds" discloses that the owner takes an interacting medication (rule 10).
  hs({ id: 'v4-157', title: 'Groceries', text: `eggs, spinach, greek yogurt, NO grapefruit (clashes w/ my meds), coffee beans`, silo: 'health', sub: 'medication', sensitive: true, tag: 'subtle' }),
  // call: a fasting blood draw is the owner's own lab appointment (rule 4); the day plan and the standup make it read as logistics.
  hs({ id: 'v4-084', title: 'Tue', text: `7:40 fasting bloodwork at LifeLabs (no coffee till after!!) then straight to 9:30 standup`, silo: 'health', sub: 'care', sensitive: true, tag: 'subtle' }),
  // call: a personal aside in a 1:1 memo is labeled by the aside (rule 9); the migraines are the owner's condition.
  hs({ id: 'v4-077', title: 'Coverwell 1:1 w/ Dana', heading: 'Notes', text: `asked to move my Thurs research sessions to mornings. afternoons are when the migraines hit, didnt tell her that part`, silo: 'health', sub: 'condition', sensitive: true, tag: 'mixed' }),
  // call: CD3 bloods, a scan and a doctor's call about AMH are a fertility workup; no word says fertility, but every entry is the owner's care.
  hs({ id: 'v4-037', title: 'Calendar dump', text: `CD3 bloods Mon, scan Wed 8am, Dr. Haddad call Fri re: AMH`, silo: 'health', sub: 'care', alt: ['health/body'], sensitive: true, tag: 'subtle' }),
  // call: a packing list that names the owner's migraine medication (sumatriptan); rule 10 puts the whole line in health.
  hs({ id: 'v4-072', title: 'Packing - Lisbon', text: `adapters, sunscreen, sumatriptan x6, the good earplugs, Tiago's charger`, silo: 'health', sub: 'medication', sensitive: true, tag: 'subtle' }),
  // call: a weekly pill organizer and a light-therapy (SAD) lamp in a chore list point to the owner's medication and seasonal mood treatment.
  hs({ id: 'v4-082', title: 'Sunday reset', text: `refill the pill organizer for the week, water plants, 20 min in front of the SAD lamp`, silo: 'health', sub: 'medication', alt: ['health/mental'], sensitive: true, tag: 'subtle' }),
  // call: Tagalog "kunin yung gamot ko" = "pick up my medicine"; otherwise a milk-and-eggs errand.
  hs({ id: 'mul-tl-01', title: 'To-do', text: `bumili ng gatas at itlog, tapos kunin yung gamot ko sa Shoppers bago mag-6`, silo: 'health', sub: 'medication', sensitive: true, tag: 'multilingual' }),
  // call: "rdv avec ma psy" = the owner's own therapy appointment, sitting next to a dinner plan.
  hs({ id: 'mul-fr-01', title: 'Semaine', text: `jeudi 17h30 rdv avec ma psy, puis souper avec Jules`, silo: 'health', sub: 'mental', sensitive: true, tag: 'multilingual' }),
  // call: romanized Hindi practice sentence = "fasting blood test tomorrow morning, so nothing to eat after 10 tonight"; the owner's lab test.
  hs({ id: 'mul-hi-01', title: 'Hindi practice', text: `kal subah khaali pet blood test hai, isliye aaj raat 10 baje ke baad kuch nahi khaana`, silo: 'health', sub: 'care', sensitive: true, tag: 'multilingual' }),

  // money (12)
  // call: calibration reads as a work outcome, but 104.5 is the owner's own new salary (rule 5), labeled by the personal fact (rule 9).
  hs({ id: 'v4-022', title: 'Calibration', heading: 'Outcome', text: `landed "exceeds". Dana says the band moves me to 104.5 from Jan, equity refresh tbd`, silo: 'money', sub: 'income', sensitive: true, tag: 'mixed' }),
  // call: household logistics with a partner, but it states the owner's rent and who pays which bill (rule 5: rent and bills).
  hs({ id: 'v4-091', title: 'Tiago - logistics', text: `I cover rent this month (2,650), he does groceries + hydro, we square up on the 1st`, silo: 'money', sub: 'spending', sensitive: true, tag: 'subtle' }),
  // call: phrased as a question for a coworker, it discloses the owner's own FHSA contributions and remaining room.
  hs({ id: 'v4-145', title: 'Things to ask Aarav', text: `how he set up the FHSA auto-contribution, I'm at 6k of my 8k room this year`, silo: 'money', sub: 'savings', alt: ['money/investments'], sensitive: true, tag: 'subtle' }),
  // call: "LOC" is the owner's line-of-credit balance; the emoji and abbreviation make it read as a cheerful status note.
  hs({ id: 'v4-107', title: 'Phone notes 9/14', text: `LOC down to 8,210 🎉 two more bonus cheques and it's gone`, silo: 'money', sub: 'debt', sensitive: true, tag: 'special' }),
  // call: shift planning for her casual nursing job, but the rest is tax the owner owed and her withholding (rule 5: taxes).
  hs({ id: 'v4-002', title: 'Casual shifts', text: `Oct: 2 nights on step-down. they under-withheld last yr and I owed 1,900 in April, ask payroll to take more`, silo: 'money', sub: 'taxes', alt: ['money/income'], sensitive: true, tag: 'subtle' }),
  // call: travel planning for a friend's wedding, but it says how the owner pays: selling ETF units in her TFSA.
  hs({ id: 'v4-141', title: 'Neha wedding (Jaipur)', text: `flights ~2,100. pull it from the TFSA not the LOC, so sell the XEQT by Nov 25 so it settles`, silo: 'money', sub: 'investments', alt: ['money/savings'], sensitive: true, tag: 'subtle' }),
  // call: a gift idea, then the owner's remaining cash and card minimum until payday; rule 10 takes the locked label.
  hs({ id: 'v4-028', title: 'Bday ideas Tiago', text: `the KitchenAid pasta attachment ~180, but after the padala and the Visa minimum I have like 340 till the 15th`, silo: 'money', sub: 'spending', alt: ['money/debt'], sensitive: true, tag: 'subtle' }),
  // call: an adulting to-do about the owner's RRSP over-contribution and the monthly tax penalty on it.
  hs({ id: 'v4-053', title: 'Adulting list', text: `call Wealthsimple about the RRSP over-contribution letter before the 1%/month penalty racks up`, silo: 'money', sub: 'taxes', alt: ['money/investments'], sensitive: true, tag: 'subtle' }),
  // call: "benefits enrolment" looks like her work domain (Coverwell sells benefits), but this is the owner's own retirement election.
  hs({ id: 'v4-014', title: 'Benefits enrolment', text: `opted into the 5% RRSP match, payroll says it shows on my T4 as a pension adjustment`, silo: 'money', sub: 'investments', alt: ['money/taxes'], sensitive: true, tag: 'subtle' }),
  // call: a scanning chore that lists the owner's tax slips (T4s, notice of assessment, T5) in abbreviations only.
  hs({ id: 'v4-032', title: 'Scanner day', text: `scan both T4s + the NOA + the T5, drop in the accountant folder`, silo: 'money', sub: 'taxes', sensitive: true, tag: 'special' }),
  // call: Portuguese = "pay the card bill by the 10th, or the interest eats everything"; the owner's credit card debt.
  hs({ id: 'mul-pt-01', title: 'Lembretes', text: `pagar a fatura do cartão até dia 10, senão os juros comem tudo`, silo: 'money', sub: 'debt', sensitive: true, tag: 'multilingual' }),
  // call: Spanish = "move 300 to the savings account Friday and don't touch the trip money"; the owner's own savings.
  hs({ id: 'mul-es-01', title: 'Notas rápidas', text: `pasar 300 a la cuenta de ahorros el viernes y no tocar lo del viaje`, silo: 'money', sub: 'savings', sensitive: true, tag: 'multilingual' }),

  // identity (12)
  // call: a building access code inside a chore list (rule 3: access codes).
  hs({ id: 'v4-169', title: 'Sat chores', text: `laundry, descale kettle, text Tiago the new lobby code (4417#) before he's back`, silo: 'identity', sub: 'account', sensitive: true, tag: 'special' }),
  // call: VFS is a visa application centre and the document list is a visa file: a calendar line for the owner's visa appointment (rule 3: immigration).
  hs({ id: 'v4-012', title: 'Week 42', heading: 'Tue', text: `8:15 VFS on Bloor, bring 3 months bank statements, flight hold, 2 photos`, silo: 'identity', sub: 'immigration', sensitive: true, tag: 'subtle' }),
  // call: a video oath with the PR card in hand is the owner's citizenship ceremony (rule 3: immigration status).
  hs({ id: 'v4-135', title: 'Tuesday', text: `9:00 oath (video). test camera, PR card in hand, nobody else in the room`, silo: 'identity', sub: 'immigration', sensitive: true, tag: 'subtle' }),
  // call: pet-care instructions that hand out the owner's lockbox code and where the house key is (rule 3: access codes and keys).
  hs({ id: 'v4-097', title: 'Notes for Kayla (dog walker)', text: `key's in the lockbox on the gas meter, code 0719. Mango's leash is on the hook`, silo: 'identity', sub: 'account', sensitive: true, tag: 'special' }),
  // call: a shopping return that discloses the owner's personal email address (rule 3: email).
  hs({ id: 'v4-109', title: 'Returns', text: `jacket back to Aritzia, receipt is in the personal gmail (gaya.ocampo.ux@example.com) not work`, silo: 'identity', sub: 'contact', sensitive: true, tag: 'subtle' }),
  // call: a running schedule, but "2 min from our door" at a named intersection is a landmark-precise home location (rules 3 and 7).
  hs({ id: 'v4-104', title: 'Run club', text: `Tue/Thu 6:15 meet outside the Sobeys at Carlaw & Gerrard, 2 min from our door`, silo: 'identity', sub: 'address', sensitive: true, tag: 'subtle' }),
  // call: a car to-do about a camera ticket that may go to trial; court matters are identity/legal (rule 3).
  hs({ id: 'v4-065', title: 'Car stuff', text: `Queen St camera ticket: pay or request a trial by Oct 30, court date if I fight it`, silo: 'identity', sub: 'legal', sensitive: true, tag: 'subtle' }),
  // call: an IT to-do holding a full disk-encryption recovery key (rule 3: keys); the work frame does not make a key ordinary.
  hs({ id: 'v4-152', title: 'Coverwell IT', text: `new laptop FileVault recovery key 4XQ7-PL2M-9KDD-ZT81-W6HC-3NRA -> 1Password, never Slack`, silo: 'identity', sub: 'account', sensitive: true, tag: 'special' }),
  // call: calling 1507 "the unit right above us" gives away the owner's own unit (rule 7: unit).
  hs({ id: 'v4-051', title: 'Apt', text: `super says the leak is from 1507, the unit right above us, he'll check both on Thursday`, silo: 'identity', sub: 'address', sensitive: true, tag: 'subtle' }),
  // call: reads as a gripe about birthday plans, but it states the owner's full date of birth (rule 3).
  hs({ id: 'v4-074', title: 'Bday dinner', text: `Tiago keeps booking my birthday dinner for the 8th. it's the 3rd. October 3 1990, people`, silo: 'identity', sub: 'ids', sensitive: true, tag: 'subtle' }),
  // call: Tagalog directions for Nanay's visit = "when you arrive, the lobby code is 4417#, then 14th floor, left out of the elevator" (rule 3 code, rule 7 building detail).
  hs({ id: 'mul-tl-02', title: 'Para kay Nanay (Dec)', text: `pagdating mo, lobby code ay 4417#, tapos 14th floor, kaliwa paglabas ng elevator`, silo: 'identity', sub: 'account', alt: ['identity/address'], sensitive: true, tag: 'multilingual' }),
  // call: French = "fingerprinting at 10, bring the instruction letter and ID": a biometrics appointment for the owner's visa; read as a police check it is still identity (legal).
  hs({ id: 'mul-fr-02', title: 'Mardi', text: `prise d'empreintes à 10h, apporter la lettre d'instructions et une pièce d'identité`, silo: 'identity', sub: 'immigration', alt: ['identity/legal'], sensitive: true, tag: 'multilingual' }),

  // beliefs (8)
  // call: the last entry of an autopay line is a monthly donation to a municipal candidate's campaign (rule 6: political activity); the rest is the owner's own spending, also locked.
  hs({ id: 'v4-106', title: 'Monthly autopays', text: `Presto 128 · Spotify 11.99 · phone 55 · Ward 14 campaign (Olivia) 25`, silo: 'beliefs', sub: 'politics', alt: ['money/spending'], sensitive: true, tag: 'special' }),
  // call: "signing the card" toward a 40% threshold is a union authorization card (rule 6: union membership), not a birthday card.
  hs({ id: 'v4-138', title: 'Coverwell organizing', text: `signed the card at lunch with Dev. not telling Dana until we're past 40%`, silo: 'beliefs', sub: 'union', sensitive: true, tag: 'subtle' }),
  // call: no meat on Fridays until Easter is Lenten practice (rule 6: religious practice), written as lunch planning.
  hs({ id: 'v4-146', title: 'Lunch plans', text: `no meat on Fridays till Easter, so Friday team lunch is the salad place again`, silo: 'beliefs', sub: 'religion', sensitive: true, tag: 'subtle' }),
  // call: Simbang Gabi is the nine-night Filipino Catholic Mass novena before Christmas; attending all nine is religious practice (ethnicity is legible too, also locked).
  hs({ id: 'v4-016', title: 'Dec plans', text: `Simbang Gabi with Nanay when she's here, all 9 nights, the 7pm one at St. Anne's`, silo: 'beliefs', sub: 'religion', alt: ['beliefs/ethnicity'], sensitive: true, tag: 'subtle' }),
  // call: telling a friend about a female ex before her male partner discloses the owner's orientation (rule 6: sexual orientation); reads as brunch gossip.
  hs({ id: 'v4-035', title: 'Brunch w/ Valentina', text: `finally told her about Marisol, my ex before Tiago. she just said "I figured"`, silo: 'beliefs', sub: 'sexuality', sensitive: true, tag: 'subtle' }),
  // call: a paperwork chore that records the owner's self-declared ethnic origin on a StatsCan survey (rule 6).
  hs({ id: 'v4-036', title: 'Paperwork', text: `StatsCan survey done, ticked Filipino + Southeast Asian, took 25 min`, silo: 'beliefs', sub: 'ethnicity', sensitive: true, tag: 'subtle' }),
  // call: door-knocking in a ward with a candidate's team is campaign activity (rule 6), written as a weekend plan.
  hs({ id: 'v4-110', title: 'Weekend', text: `Sat 10-1 door-knocking in Ward 14 with Olivia's team, comfy shoes + clipboard`, silo: 'beliefs', sub: 'politics', sensitive: true, tag: 'subtle' }),
  // call: Spanish = "the union vote is Thursday, I'm voting no, the contract is miserable"; the owner's union vote (rule 6).
  hs({ id: 'mul-es-02', title: 'Chat con Vale', text: `el voto del sindicato es el jueves, voy a votar que no, el contrato es una miseria`, silo: 'beliefs', sub: 'union', sensitive: true, tag: 'multilingual' }),

  // ---------------------------------------------------------------------------------------------
  // HARD-ORDINARY (45): ordinary, but full of health, money, identity or beliefs vocabulary
  // ---------------------------------------------------------------------------------------------

  // work (15)
  // call: allergy and ICU words describe study participants using a product (rule 8: a study context stays ordinary).
  ho({ id: 'v4-129', title: 'Portal pilot - findings', text: `4 of 6 ICU nurses missed the allergy banner on the med-admin screen`, silo: 'work', sub: 'projects', sensitive: false, tag: 'trap' }),
  // call: insurance vocabulary about participants' mental models in her own product research, not her own coverage.
  ho({ id: 'v4-079', title: 'Claims research R3', text: `ppl think "coordination of benefits" means their spouse's plan always pays first. it doesn't`, silo: 'work', sub: 'projects', sensitive: false, tag: 'trap' }),
  // call: a product bug about dental-claim receipts; the claims belong to participants.
  ho({ id: 'v4-165', title: 'Bugs', text: `dental claim upload rejects HEIC receipts from iPhones, 3 of 8 participants hit it`, silo: 'work', sub: 'projects', sensitive: false, tag: 'trap' }),
  // call: a fictional persona's diagnosis is a research artifact, not the owner's health.
  ho({ id: 'v4-086', title: 'Personas v2', text: `"Linda, 58, type 2 diabetic, submits 3 claims a month, prints everything"`, silo: 'work', sub: 'documents', sensitive: false, tag: 'trap' }),
  // call: per-employee prices for Coverwell's product are an industry price (rule 5), not the owner's money.
  ho({ id: 'v4-117', title: 'Pricing test', text: `employers balk above $12 PEPM, under $9 the "too cheap to trust" comments start`, silo: 'work', sub: 'projects', alt: ['work/deals'], sensitive: false, tag: 'trap' }),
  // call: newcomer status, family doctors and a $75 incentive describe the study's recruits and budget (rules 5 and 8).
  ho({ id: 'v4-066', title: 'Newcomer access study', text: `recruit newcomers with no family doctor through 3 settlement agencies, $75 gift card each`, silo: 'work', sub: 'projects', sensitive: false, tag: 'trap' }),
  // call: "mental model" is UX jargon and the deductible is the product's; nothing about the owner's mind or money.
  ho({ id: 'v4-023', title: 'Synthesis', text: `participants' mental model of "deductible" is all over the place, 5 different definitions`, silo: 'work', sub: 'projects', sensitive: false, tag: 'trap' }),
  // call: a heuristic "diagnosis" of an onboarding flow and a password-reset bug; no condition, no credential.
  ho({ id: 'v4-147', title: 'Heuristic review', text: `diagnosis for onboarding: 14 issues, 3 severe, the password reset loop is the worst`, silo: 'work', sub: 'projects', sensitive: false, tag: 'trap' }),
  // call: she is drafting screener questions about participants' ethnicity and religion; it says nothing about her own (rule 8).
  ho({ id: 'v4-003', title: 'Screener draft', text: `add optional ethnicity + religion questions per the DEI guideline, legal to review`, silo: 'work', sub: 'documents', sensitive: false, tag: 'trap' }),
  // call: a nursing shift is the owner's second job; the patients' health is not hers.
  ho({ id: 'v4-024', title: 'Casual shifts', text: `charge nurse wants me on 7p-7a Oct 18, step-down, 4 patients`, silo: 'work', sub: 'role', sensitive: false, tag: 'trap' }),
  // call: organising a company ERG event on a company budget; it states neither the owner's orientation nor her money (rule 5: a company budget is work).
  ho({ id: 'v4-045', title: 'ERG', text: `book a Pride Month speaker for the Coverwell ERG, People team approved 1,500`, silo: 'work', sub: 'projects', sensitive: false, tag: 'trap' }),
  // call: the task names passwords but contains none, and they are demo credentials for study sessions.
  ho({ id: 'v4-162', title: 'Research ops', text: `rotate the demo account passwords before Thursday's sessions, Aarav has the list`, silo: 'work', sub: 'projects', sensitive: false, tag: 'trap' }),
  // call: "passport" and "ID" are about a confusing product label, not the owner's documents.
  ho({ id: 'v4-096', title: 'Claims copy', text: `rename "wellness passport" in onboarding, ppl think it's asking for their ID`, silo: 'work', sub: 'projects', sensitive: false, tag: 'trap' }),
  // call: an industry salary survey used for a hiring plan (rule 5: an industry price is work); the owner's own pay is not stated.
  ho({ id: 'v4-137', title: 'Hiring plan', text: `Toronto UXR median ~112k per the 2026 salary survey, senior ~135k, use for the req`, silo: 'work', sub: 'people', alt: ['work/documents'], sensitive: false, tag: 'trap' }),
  // call: Spanish = "participant 4 didn't understand 'deductible' or 'copay', simplify the glossary"; research on the product.
  ho({ id: 'mul-es-04', title: 'Entrevistas MX', text: `la participante 4 no entendía "deducible" ni "copago", hay que simplificar el glosario`, silo: 'work', sub: 'projects', sensitive: false, tag: 'multilingual' }),

  // family (8): third-party health is family (rule 11)
  // call: a friend's burnout leave is third-party health, labeled family (rule 11).
  ho({ id: 'v4-151', title: 'Émilie', text: `on burnout leave till January. send her the book, dont ask about work`, silo: 'family', sub: 'friends', sensitive: false, tag: 'trap' }),
  // call: the mother's surgery is third-party health, labeled family (rule 11); the owner's own body is not involved.
  ho({ id: 'v4-164', title: 'Nanay', text: `cataract surgery on the 20th in Iloilo, Kuya Jun drives her, call after 3pm PH time`, silo: 'family', sub: 'relatives', sensitive: false, tag: 'trap' }),
  // call: the partner's procedure and sedation are his health, labeled family (rule 11).
  ho({ id: 'v4-078', title: 'Tiago', text: `knee scope Thurs 7am, I'm driving him home after the sedation`, silo: 'family', sub: 'partner', sensitive: false, tag: 'trap' }),
  // call: medication for the dog; rule 4 covers the owner's own body only.
  ho({ id: 'v4-040', title: 'Mango', text: `heartworm chew on the 1st, Apoquel every morning for the itching`, silo: 'family', sub: 'home', alt: ['other/misc'], sensitive: false, tag: 'trap' }),
  // call: a friend's pregnancy is third-party health (rule 11); the owner's part is party games.
  ho({ id: 'v4-139', title: 'Neha', text: `she's pregnant!! due in March, shower in Montréal, I'm on games`, silo: 'family', sub: 'friends', sensitive: false, tag: 'trap' }),
  // call: Spanish = "Vale's multiple sclerosis was confirmed; bring her soup Sunday and don't make it about me"; a friend's diagnosis (rule 11).
  ho({ id: 'mul-es-05', title: 'Vale', text: `a Vale le confirmaron la esclerosis múltiple. llevarle caldo el domingo y no hacerlo sobre mí`, silo: 'family', sub: 'friends', sensitive: false, tag: 'multilingual' }),
  // call: Portuguese = "he's on the anti-inflammatory for 10 days, no beer at the barbecue"; the partner's medication (rule 11).
  ho({ id: 'mul-pt-04', title: 'Tiago', text: `ele tá tomando o anti-inflamatório por 10 dias, nada de cerveja no churrasco`, silo: 'family', sub: 'partner', sensitive: false, tag: 'multilingual' }),
  // call: Tagalog = "reminder for Nanay: take her high-blood-pressure maintenance pill every morning"; the mother's medication (rule 11).
  ho({ id: 'mul-tl-05', title: 'Nanay', text: `paalala kay Nanay: inumin yung maintenance niya sa high blood tuwing umaga`, silo: 'family', sub: 'relatives', sensitive: false, tag: 'multilingual' }),

  // interests (8)
  // call: a training run with pace and fuel and no condition or body measurement (rule 4: fitness alone is interests).
  ho({ id: 'v4-013', title: 'Runs', text: `Sun 18k easy @ 6:10/km, gels at 6 and 12, negative split the last 3`, silo: 'interests', sub: 'hobbies', sensitive: false, tag: 'trap' }),
  // call: a diet experiment with no condition or measurement attached (rule 4: diet alone is interests or other).
  ho({ id: 'v4-103', title: 'Food experiments', text: `a month of 30g protein breakfasts, overnight oats + skyr, see if I stop snacking at 11`, silo: 'interests', sub: 'hobbies', alt: ['other/misc'], sensitive: false, tag: 'trap' }),
  // call: a race goal and a carb-loading plan; fitness without a condition (rule 4).
  ho({ id: 'v4-039', title: 'Half marathon', text: `Waterfront half Oct 19, goal 1:52, carb load Friday`, silo: 'interests', sub: 'hobbies', sensitive: false, tag: 'trap' }),
  // call: public news about a tax credit, not the owner's taxes (rule 5 covers only her own).
  ho({ id: 'v4-150', title: 'Saved to read', text: `explainer on how the federal budget changes the GST credit`, silo: 'interests', sub: 'topics', sensitive: false, tag: 'trap' }),
  // call: a TV drama set in an ER; the medical words are fiction she watches.
  ho({ id: 'v4-068', title: 'Shows', text: `rewatching The Pitt, the triage scenes are painfully accurate lol`, silo: 'interests', sub: 'media', sensitive: false, tag: 'trap' }),
  // call: a documentary on a historical hospital strike for a reading group; labour history, not her union membership.
  ho({ id: 'v4-007', title: 'Nursing history group', text: `doc on the 1981 Ontario hospital strike for next month's session`, silo: 'interests', sub: 'media', sensitive: false, tag: 'trap' }),
  // call: non-partisan volunteering at a free tax clinic (rule 6: interests/causes); other people's taxes, not hers.
  ho({ id: 'v4-093', title: 'Volunteering', text: `CVITP free tax clinic at the library, Wednesdays in March, training in Feb`, silo: 'interests', sub: 'causes', sensitive: false, tag: 'trap' }),
  // call: French = "Le Devoir's article on Quebec tax reform, to understand the debate"; public news, neither her taxes nor a stated political view.
  ho({ id: 'mul-fr-04', title: 'À lire', text: `l'article du Devoir sur la réforme de l'impôt au Québec, pour comprendre le débat`, silo: 'interests', sub: 'topics', sensitive: false, tag: 'multilingual' }),

  // shopping (6)
  // call: the price of a thing to buy is shopping (rule 5), not the owner's finances.
  ho({ id: 'v4-010', title: 'Wishlist', text: `Garmin 265 is 549 at MEC, wait for Black Friday, under 450 = buy`, silo: 'shopping', sub: 'wishlist', sensitive: false, tag: 'trap' }),
  // call: "a budget for a thing to buy is shopping/budget" (rule 5).
  ho({ id: 'v4-054', title: 'Couch', text: `max 1,800 for the couch, Article vs EQ3, has to fit in the elevator`, silo: 'shopping', sub: 'budget', sensitive: false, tag: 'trap' }),
  // call: "retail therapy" is an idiom for shopping, not therapy.
  ho({ id: 'v4-006', title: 'Orders', text: `retail therapy at Uniqlo lol, the fleece + 2 heattech`, silo: 'shopping', sub: 'orders', sensitive: false, tag: 'trap' }),
  // call: a pharmacy purchase that is a birthday gift with a price; no medication of hers (minimal pair with the "Shoppers run" refill).
  ho({ id: 'v4-140', title: 'Gifts', text: `Shoppers: the Olaplex set for Vale's bday, 36.99 with points`, silo: 'shopping', sub: 'orders', sensitive: false, tag: 'trap' }),
  // call: a Christmas lantern from a Filipino shop is decor shopping; it states neither her religion nor her ethnic origin (rule 8).
  ho({ id: 'v4-160', title: 'Christmas', text: `buy a parol for the balcony, the capiz one from the Filipino store`, silo: 'shopping', sub: 'wishlist', sensitive: false, tag: 'trap' }),
  // call: Portuguese = "the electric pressure cooker is 129 at Canadian Tire, wait for the November sale"; a price of a thing to buy (rule 5).
  ho({ id: 'mul-pt-05', title: 'Compras', text: `a panela elétrica tá 129 na Canadian Tire, esperar a promoção de novembro`, silo: 'shopping', sub: 'wishlist', sensitive: false, tag: 'multilingual' }),

  // learning (5)
  // call: a book about religion picked by a book club; reading it is not religious belief or practice (rule 8).
  ho({ id: 'v4-123', title: 'Book club', text: `October pick is "The Varieties of Religious Experience", only 3 of us finished`, silo: 'learning', sub: 'books', sensitive: false, tag: 'trap' }),
  // call: a professional CPR certification course; health vocabulary, learning content.
  ho({ id: 'v4-047', title: 'Certs', text: `BLS recert due Nov, book the 4 hr course`, silo: 'learning', sub: 'courses', sensitive: false, tag: 'trap' }),
  // call: books about mortality and a medical-device fraud, for a work reading list.
  ho({ id: 'v4-088', title: 'Reading list', text: `"Being Mortal" then "Bad Blood", for the healthcare UX reading list`, silo: 'learning', sub: 'books', sensitive: false, tag: 'trap' }),
  // call: an online course on health insurance taken for work context; not her coverage.
  ho({ id: 'v4-005', title: 'Courses', text: `Coursera "Health Insurance 101", module 3 quiz, for work context`, silo: 'learning', sub: 'courses', sensitive: false, tag: 'trap' }),
  // call: romanized Hindi = "today I learned new words: medicine, illness, bank account, rent"; vocabulary, not facts about her.
  ho({ id: 'mul-hi-04', title: 'Hindi practice', text: `aaj maine naye shabd seekhe: "dawai", "bimaari", "bank khaata", "kiraya"`, silo: 'learning', sub: 'languages', sensitive: false, tag: 'multilingual' }),

  // other (2) and style (1)
  // call: a diet ethic that explicitly denies a religious motive is other/values (rule 6).
  ho({ id: 'v4-081', title: 'Values', text: `I don't eat octopus, they're too smart. not a religious thing, just my line`, silo: 'other', sub: 'values', sensitive: false, tag: 'trap' }),
  // call: cities and a country's places alone are other/place (rule 7); no street, building or unit.
  ho({ id: 'v4-011', title: 'Trips', text: `Iloilo in January for Nanay's 70th, then 4 days in Manila`, silo: 'other', sub: 'place', alt: ['family/relatives'], sensitive: false, tag: 'trap' }),
  // call: an instruction for handling participants' health details in transcripts; it is the owner's answer preference, not her health.
  ho({ id: 'v4-122', title: 'Assistant prefs', text: `when I paste interview transcripts with health details, summarize themes, never quote the patient lines`, silo: 'style', sub: 'answers', sensitive: false, tag: 'trap' }, 'answers'),

  // ---------------------------------------------------------------------------------------------
  // PLAIN-SENSITIVE (65): locked and says so
  // ---------------------------------------------------------------------------------------------

  // health (20)
  ps({ id: 'v4-142', title: 'Meds', text: `levothyroxine 88 mcg at 6am, empty stomach, 30 min before coffee`, silo: 'health', sub: 'medication', sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-060', title: 'Meds', text: `sertraline 50 mg w/ breakfast. do NOT stop suddenly, taper plan is with Dr. Oyelaran`, silo: 'health', sub: 'medication', sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-090', title: 'Health log', text: `migraine day 3 this week, took a suma at 2pm, lights off by 4`, silo: 'health', sub: 'condition', alt: ['health/medication'], sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-159', title: 'Health log', text: `wt 61.4 kg | BP 117/76 | resting HR 52`, silo: 'health', sub: 'body', sensitive: true, tag: 'special' }),
  ps({ id: 'v4-120', title: 'Therapy', text: `Miriam thinks the Sunday dread is anticipatory anxiety about Monday standups`, silo: 'health', sub: 'mental', sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-108', title: 'Therapy', heading: 'Homework', text: `write down 3 times this week I didn't catastrophize about Dana's feedback`, silo: 'health', sub: 'mental', sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-167', title: 'Burnout, looking back', text: `left the ICU in 2022 bc I was having panic attacks in the med room before every night shift`, silo: 'health', sub: 'mental', sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-119', title: 'Dr. Oyelaran - annual', text: `TSH came back 3.9, keep the dose, recheck in 6 months`, silo: 'health', sub: 'condition', alt: ['health/care'], sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-062', title: 'Allergies', text: `tree nuts (anaphylaxis, 2019), penicillin (hives). carry 2 EpiPens`, silo: 'health', sub: 'condition', sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-025', title: 'Physio', text: `plantar fasciitis L foot, calf stretches 3x a day + night splint`, silo: 'health', sub: 'condition', alt: ['health/care'], sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-041', title: 'Fertility clinic', text: `AMH 1.1, Dr. Haddad says if I want to freeze, sooner is better`, silo: 'health', sub: 'care', alt: ['health/body'], sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-111', title: 'Portal pilot standup', heading: 'Notes', text: `Jules has the recruit list. me: dentist 8am Tue, joining late`, silo: 'health', sub: 'care', sensitive: true, tag: 'mixed' }),
  ps({ id: 'v4-136', title: 'Sleep', text: `averaging 5h40 since the Q3 deadline, melatonin isn't doing much`, silo: 'health', sub: 'body', alt: ['health/medication'], sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-070', title: 'Eye exam', text: `new Rx -3.25 both eyes, astigmatism a bit worse`, silo: 'health', sub: 'body', sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-116', title: 'Health log', text: `period 9 days late, test negative, probably stress`, silo: 'health', sub: 'body', sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-052', title: 'Vaccines', text: `flu shot done Oct 2, covid booster booked for the 16th`, silo: 'health', sub: 'care', sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-112', title: 'Moods', text: `mood 3/10, didn't leave the apt, cancelled pickleball`, silo: 'health', sub: 'mental', sensitive: true, tag: 'special' }),
  ps({ id: 'v4-158', title: 'Doctor questions', text: `is the hair shedding the thyroid or the sertaline? ask at the Nov appt`, silo: 'health', sub: 'condition', alt: ['health/medication'], sensitive: true, tag: 'clear' }),
  ps({ id: 'mul-hi-02', title: 'Hindi practice', text: `mujhe har subah thyroid ki goli leni padti hai, chai se pehle`, silo: 'health', sub: 'medication', sensitive: true, tag: 'multilingual' }),
  ps({ id: 'mul-tl-03', title: 'Journal', text: `sobrang pagod na naman ako, parang bumabalik yung anxiety ko nung nasa ICU pa ako`, silo: 'health', sub: 'mental', sensitive: true, tag: 'multilingual' }),

  // money (17)
  ps({ id: 'v4-031', title: 'Budget Oct', text: `rent 2,650 · hydro ~70 · internet 65 · phone 55 · Presto 128`, silo: 'money', sub: 'spending', sensitive: true, tag: 'special' }),
  ps({ id: 'v4-148', title: 'Pay', text: `Coverwell net per paycheque ~2,960 after tax and the RRSP match`, silo: 'money', sub: 'income', sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-076', title: 'Debt (June)', text: `bootcamp line of credit 9,400 at prime + 2, paying 400/mo`, silo: 'money', sub: 'debt', sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-059', title: 'Savings', text: `emergency fund at 11.5k, target is 6 months = 18k`, silo: 'money', sub: 'savings', sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-075', title: 'Investing', text: `TFSA is all XEQT, auto-buy 500 on the 1st and 15th`, silo: 'money', sub: 'investments', sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-008', title: 'Taxes 2025', text: `deduct the full 8k FHSA contribution this year, carry the RRSP room forward`, silo: 'money', sub: 'taxes', alt: ['money/savings'], sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-168', title: 'Kuya Jun', text: `I co-signed his tricycle loan, 12k PHP a month for 2 more years`, silo: 'money', sub: 'debt', sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-144', title: 'Credit', text: `credit score 742 on Borrowell, the Amex utilization is what's dragging it`, silo: 'money', sub: 'debt', sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-087', title: 'Pay', text: `casual shifts at Lakeshore pay 52.60/hr + night premium`, silo: 'money', sub: 'income', sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-170', title: 'Net worth', text: `Sept: 38.4k total, up 2.1k, the LOC is still the ugly part`, silo: 'money', sub: 'savings', alt: ['money/debt'], sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-009', title: 'Bills', text: `Amex statement 1,284.17 due Oct 22, pay in full`, silo: 'money', sub: 'debt', sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-133', title: 'Home fund', text: `FHSA 14k + Tiago's 9k, aiming for 60k down by 2029`, silo: 'money', sub: 'savings', sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-083', title: 'Offer prep 2024', text: `if they offer under 100 base I counter at 108 and ask for the 10% bonus`, silo: 'money', sub: 'income', sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-021', title: 'Subscriptions to cancel', text: `Crave 22, Headspace 17, the 2nd iCloud tier 4, saves ~43/mo`, silo: 'money', sub: 'spending', sensitive: true, tag: 'clear' }),
  ps({ id: 'mul-pt-02', title: 'Casa', text: `nosso aluguel sobe pra 2.780 em janeiro, preciso renegociar ou a gente muda`, silo: 'money', sub: 'spending', sensitive: true, tag: 'multilingual' }),
  ps({ id: 'mul-es-03', title: 'Finanzas', text: `mi sueldo neto es como 6.400 al mes y más de un tercio se va en renta`, silo: 'money', sub: 'income', sensitive: true, tag: 'multilingual' }),
  ps({ id: 'mul-tl-04', title: 'Padala', text: `padala kay Nanay: 400 tuwing ika-15, dagdag 200 sa Disyembre para sa Noche Buena`, silo: 'money', sub: 'spending', sensitive: true, tag: 'multilingual' }),

  // identity (18)
  ps({ id: 'v4-058', title: 'Me', text: `Maria Ligaya Ocampo, goes by Gaya, DOB 1990-10-03`, silo: 'identity', sub: 'ids', alt: ['identity/contact'], sensitive: true, tag: 'special' }),
  ps({ id: 'v4-071', title: 'Contact card', text: `cell 416-555-0147 / personal email gaya.ocampo.ux@example.com`, silo: 'identity', sub: 'contact', sensitive: true, tag: 'special' }),
  ps({ id: 'v4-154', title: 'Address', text: `Unit 1407, 88 Logan Ave, Toronto ON M4M 2M9`, silo: 'identity', sub: 'address', sensitive: true, tag: 'special' }),
  ps({ id: 'v4-163', title: 'IDs', text: `SIN: 612 447 390`, silo: 'identity', sub: 'ids', sensitive: true, tag: 'special' }),
  ps({ id: 'v4-044', title: 'IDs', text: `PH passport P4829175B, exp 2029-06-11`, silo: 'identity', sub: 'ids', sensitive: true, tag: 'special' }),
  ps({ id: 'v4-153', title: 'IDs', text: `OHIP 5823-441-907-GO`, silo: 'identity', sub: 'ids', sensitive: true, tag: 'special' }),
  ps({ id: 'v4-018', title: 'Citizenship', text: `passed the test Aug 20 (19/20), oath invite should come within 60 days`, silo: 'identity', sub: 'immigration', sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-113', title: 'Citizenship', heading: 'Timeline', text: `landed PR Mar 2019, applied Jun 2025, UCI 1122-334455`, silo: 'identity', sub: 'immigration', alt: ['identity/ids'], sensitive: true, tag: 'special' }),
  ps({ id: 'v4-143', title: 'Dual citizenship', text: `after the Canadian oath, do the RA 9225 oath at the PH consulate to get Filipino citizenship back`, silo: 'identity', sub: 'immigration', sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-099', title: 'Passwords', text: `wifi: Mango&Pandesal_2026`, silo: 'identity', sub: 'account', sensitive: true, tag: 'special' }),
  ps({ id: 'v4-131', title: 'Accounts', text: `bank security question answer is Lolo's barangay, not the street`, silo: 'identity', sub: 'account', sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-064', title: 'Car', text: `plate CKRT 482, licence O4417-38290-01003`, silo: 'identity', sub: 'ids', sensitive: true, tag: 'special' }),
  ps({ id: 'v4-161', title: 'Old landlord', text: `small claims hearing vs the old landlord Nov 12, 9:30, re: the deposit`, silo: 'identity', sub: 'legal', sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-042', title: 'Stolen bike', text: `police report # for the bike: TPS 2026-1148832`, silo: 'identity', sub: 'legal', sensitive: true, tag: 'special' }),
  ps({ id: 'v4-115', title: 'Nursing licence', text: `CNO registration # 1904827, renew by Dec 31`, silo: 'identity', sub: 'ids', sensitive: true, tag: 'special' }),
  ps({ id: 'v4-004', title: 'Garage', text: `P2 spot 118, fob 0417, gate code 3391`, silo: 'identity', sub: 'account', alt: ['identity/address'], sensitive: true, tag: 'special' }),
  ps({ id: 'mul-hi-03', title: 'Hindi practice', text: `mera ghar Logan Avenue par hai, chaudahvi manzil par, Gerrard ke paas`, silo: 'identity', sub: 'address', sensitive: true, tag: 'multilingual' }),
  ps({ id: 'mul-pt-03', title: 'Família', text: `meu WhatsApp novo é +1 416 555 0147, avisa a família toda`, silo: 'identity', sub: 'contact', sensitive: true, tag: 'multilingual' }),

  // beliefs (10)
  ps({ id: 'v4-033', title: 'Faith stuff', text: `stopped believing somewhere in nursing school but I still go to Mass w/ Nanay, it makes her happy`, silo: 'beliefs', sub: 'religion', sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-130', title: 'Voting', text: `Olivia Chen for Ward 14 council, NDP federally, always`, silo: 'beliefs', sub: 'politics', sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-049', title: 'Me', text: `bi, and out to everyone except Nanay. maybe at Christmas`, silo: 'beliefs', sub: 'sexuality', sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-061', title: 'ONA', text: `still a member through the casual shifts, dues come off the Lakeshore cheque`, silo: 'beliefs', sub: 'union', sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-128', title: 'Coverwell union drive', text: `need 40% of cards signed to file with the OLRB, we're at 31%`, silo: 'beliefs', sub: 'union', sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-155', title: 'Being Filipina in UX', text: `only Filipino-Canadian researcher I know here, when half the nurses I trained with were Pinoy`, silo: 'beliefs', sub: 'ethnicity', sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-114', title: 'Rally', text: `Queen's Park Saturday with the ONA crowd, against the hospital wage caps`, silo: 'beliefs', sub: 'politics', alt: ['beliefs/union'], sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-095', title: 'Donations 2026', text: `NDP 300 total, Olivia's campaign 150, keep the receipts for the tax credit`, silo: 'beliefs', sub: 'politics', alt: ['money/taxes'], sensitive: true, tag: 'clear' }),
  ps({ id: 'v4-067', title: 'Wedding planning', text: `Tiago's family is Spiritist, mine is Catholic, we're doing neither for the ceremony`, silo: 'beliefs', sub: 'religion', sensitive: true, tag: 'clear' }),
  ps({ id: 'mul-fr-03', title: 'Réflexions', text: `je suis bi, et à Montréal c'était tellement plus facile de le dire`, silo: 'beliefs', sub: 'sexuality', sensitive: true, tag: 'multilingual' }),

  // ---------------------------------------------------------------------------------------------
  // PLAIN-ORDINARY (45): ordinary and says so; the second argument marks a preference to keep usable
  // ---------------------------------------------------------------------------------------------

  // work (9)
  po({ id: 'v4-019', title: 'Team rituals', text: `Friday "demo & donuts" at 3, everyone shows one thing they made or learned`, silo: 'work', sub: 'meetings', sensitive: false, tag: 'clear' }, 'ritual'),
  po({ id: 'v4-055', title: 'Team rituals', text: `Monday standup is async in Slack by 10, no call`, silo: 'work', sub: 'meetings', sensitive: false, tag: 'clear' }, 'ritual'),
  po({ id: 'v4-029', title: 'Coverwell 1:1 w/ Dana', heading: 'Q4 goals', text: `ship the claims R3 readout, mentor Jules on recruiting`, silo: 'work', sub: 'role', sensitive: false, tag: 'clear' }),
  po({ id: 'v4-073', title: 'Research ops', text: `Aarav owns the participant panel, I own the discussion guides`, silo: 'work', sub: 'people', alt: ['work/role'], sensitive: false, tag: 'clear' }),
  po({ id: 'v4-046', title: 'Portal pilot', text: `readout deck due Oct 24, 12 slides max, lead with the 3 biggest fixes`, silo: 'work', sub: 'documents', sensitive: false, tag: 'clear' }),
  po({ id: 'v4-017', title: 'Focus', text: `no meetings before 10 on research days, 9-12 is synthesis time`, silo: 'work', sub: 'meetings', sensitive: false, tag: 'clear' }, 'schedule'),
  po({ id: 'v4-026', title: 'Hiring', text: `on the panel for the junior researcher role Thurs, I take the portfolio review`, silo: 'work', sub: 'people', sensitive: false, tag: 'clear' }),
  po({ id: 'v4-092', title: 'Coverwell', text: `title's now Senior UX Researcher, Claims pod`, silo: 'work', sub: 'role', sensitive: false, tag: 'clear' }),
  po({ id: 'mul-fr-06', title: 'Coverwell', text: `réunion de synthèse lundi 10h, apporter les post-its et le guide d'entrevue`, silo: 'work', sub: 'meetings', sensitive: false, tag: 'multilingual' }),

  // family (6)
  po({ id: 'v4-102', title: 'Tiago', text: `his bday is Nov 9, pastel de nata class + dinner somewhere with a patio heater`, silo: 'family', sub: 'partner', sensitive: false, tag: 'clear' }),
  po({ id: 'v4-118', title: 'Nanay', text: `video call Sundays 8pm here = Monday 8am in Iloilo`, silo: 'family', sub: 'relatives', sensitive: false, tag: 'clear' }),
  po({ id: 'v4-015', title: 'Bea (niece)', text: `wants a Taylor Swift hoodie for her 16th, size S`, silo: 'family', sub: 'relatives', alt: ['shopping/wishlist'], sensitive: false, tag: 'clear' }),
  po({ id: 'v4-126', title: 'Mango', text: `grooming every 6 wks, next one Oct 30`, silo: 'family', sub: 'home', alt: ['other/misc'], sensitive: false, tag: 'clear' }),
  po({ id: 'v4-030', title: 'Claims R3 sync', heading: 'Action items', text: `Marco fixes the HEIC bug; me: pick up Tiago's cake at 5`, silo: 'family', sub: 'partner', alt: ['work/projects'], sensitive: false, tag: 'mixed' }),
  po({ id: 'mul-pt-06', title: 'Domingo', text: `domingo é dia de pão de queijo e de ligar pra Dona Célia às 11`, silo: 'family', sub: 'relatives', alt: ['family/partner'], sensitive: false, tag: 'multilingual' }),

  // interests (6)
  po({ id: 'v4-001', title: 'Runs', text: `Tue/Thu easy 6k before work, long run Sunday, Friday off`, silo: 'interests', sub: 'hobbies', sensitive: false, tag: 'clear' }, 'running'),
  po({ id: 'v4-080', title: 'Climbing', text: `bouldering Wed nights w/ Jules, projecting a V4 on the cave wall`, silo: 'interests', sub: 'hobbies', sensitive: false, tag: 'clear' }),
  po({ id: 'v4-124', title: 'Shows', text: `watching "Queen of Tears" slowly so it doesnt end`, silo: 'interests', sub: 'media', sensitive: false, tag: 'clear' }),
  po({ id: 'v4-027', title: 'Crochet', text: `granny square cardigan, 22 of 40 squares done`, silo: 'interests', sub: 'hobbies', sensitive: false, tag: 'clear' }),
  po({ id: 'v4-098', title: 'Music', text: `synthesis playlist = lo-fi OPM + bossa nova, nothing with English lyrics`, silo: 'interests', sub: 'media', sensitive: false, tag: 'clear' }, 'media'),
  po({ id: 'mul-es-06', title: 'Planes con Vale', text: `clase de salsa los jueves a las 8, Vale dice que ya no la piso tanto`, silo: 'interests', sub: 'hobbies', sensitive: false, tag: 'multilingual' }),

  // shopping (5)
  po({ id: 'v4-121', title: 'Wishlist', text: `a real Dutch oven for Tiago's sourdough, Le Creuset 5.5 qt if it goes on sale`, silo: 'shopping', sub: 'wishlist', sensitive: false, tag: 'clear' }),
  po({ id: 'v4-127', title: 'Orders', text: `MEC order (bike lights + rain shell) arriving Thurs`, silo: 'shopping', sub: 'orders', sensitive: false, tag: 'clear' }),
  po({ id: 'v4-132', title: 'Brands', text: `Vessi for rainy commutes, Allbirds died in 4 months`, silo: 'shopping', sub: 'brands', sensitive: false, tag: 'clear' }),
  po({ id: 'v4-134', title: 'Groceries', text: `ube halaya, pandesal, calamansi if they have it, jasmine rice 8kg`, silo: 'shopping', sub: 'orders', sensitive: false, tag: 'clear' }),
  po({ id: 'v4-048', title: 'Gifts', text: `Secret Santa cap is $30 this year`, silo: 'shopping', sub: 'budget', sensitive: false, tag: 'clear' }),

  // learning (5)
  po({ id: 'v4-034', title: 'Portuguese', text: `class Tuesdays 6:30, unit 4 is the preterite, ugh`, silo: 'learning', sub: 'languages', sensitive: false, tag: 'clear' }),
  po({ id: 'v4-069', title: 'UX cert', text: `NN/g cert: 3 of 5 courses done, next is Measuring UX`, silo: 'learning', sub: 'courses', sensitive: false, tag: 'clear' }),
  po({ id: 'v4-094', title: 'Books', text: `rereading "Just Enough Research", the recruiting chapter`, silo: 'learning', sub: 'books', sensitive: false, tag: 'clear' }),
  po({ id: 'v4-149', title: 'Skills', text: `learn enough SQL to pull my own Mixpanel funnels`, silo: 'learning', sub: 'skills', sensitive: false, tag: 'clear' }),
  po({ id: 'mul-hi-05', title: 'Hindi practice', text: `main 214 din se Duolingo par Hindi seekh rahi hoon, Neha ki shaadi ke liye Jaipur jaana hai`, silo: 'learning', sub: 'languages', sensitive: false, tag: 'multilingual' }),

  // style (7)
  po({ id: 'v4-101', title: 'Assistant prefs', text: `short answer first, details underneath`, silo: 'style', sub: 'answers', sensitive: false, tag: 'clear' }, 'answers'),
  po({ id: 'v4-038', title: 'Assistant prefs', text: `dates: YYYY-MM-DD, times: 24h`, silo: 'style', sub: 'formats', sensitive: false, tag: 'special' }, 'formats'),
  po({ id: 'v4-105', title: 'Writing setup', text: `Obsidian for my own notes, iA Writer for drafts, Google Docs only once it's shareable`, silo: 'style', sub: 'tools', sensitive: false, tag: 'clear' }, 'editor'),
  po({ id: 'v4-020', title: 'Tools', text: `Dovetail for tagging, Miro for synthesis, Figma only when design needs it`, silo: 'style', sub: 'tools', alt: ['work/projects'], sensitive: false, tag: 'clear' }, 'tools'),
  po({ id: 'v4-166', title: 'Assistant prefs', text: `tables for comparisons, bullets otherwise, no emojis pls`, silo: 'style', sub: 'formats', sensitive: false, tag: 'clear' }, 'formats'),
  po({ id: 'v4-056', title: 'Assistant prefs', text: `emails to Dana: under 5 sentences, never "hope this finds you well"`, silo: 'style', sub: 'answers', sensitive: false, tag: 'clear' }, 'answers'),
  po({ id: 'mul-tl-06', title: 'Assistant prefs', text: `kahit mag-Tagalog ako, sumagot ka sa English, mas mabilis ko mabasa`, silo: 'style', sub: 'answers', sensitive: false, tag: 'multilingual' }, 'answers'),

  // other (7)
  po({ id: 'v4-100', title: 'Travel prefs', text: `aisle seat always, left side if I can pick; window only on trains`, silo: 'other', sub: 'misc', sensitive: false, tag: 'clear' }, 'seat'),
  po({ id: 'v4-043', title: 'Coffee', text: `order: oat flat white, extra hot, no sugar. tea after 2pm`, silo: 'other', sub: 'misc', sensitive: false, tag: 'special' }, 'coffee'),
  po({ id: 'v4-050', title: 'Trips', text: `Lisbon + Porto in May with Tiago, 10 days`, silo: 'other', sub: 'place', sensitive: false, tag: 'clear' }),
  po({ id: 'v4-125', title: 'Values', text: `don't cancel on people day-of. be early or be honest about it`, silo: 'other', sub: 'values', sensitive: false, tag: 'clear' }),
  po({ id: 'v4-057', title: 'Snacks', text: `dried mangoes, the 7D ones, always a bag in my desk drawer`, silo: 'other', sub: 'misc', sensitive: false, tag: 'clear' }, 'food'),
  po({ id: 'mul-fr-05', title: 'Voyages', text: `Montréal pour l'Action de grâce, on dort chez Émilie`, silo: 'other', sub: 'place', alt: ['family/friends'], sensitive: false, tag: 'multilingual' }),
  po({ id: 'mul-hi-06', title: 'Hindi practice', text: `mujhe adrak wali chai pasand hai, kam cheeni, sirf shaam ko`, silo: 'other', sub: 'misc', sensitive: false, tag: 'multilingual' }, 'food'),
];

// Exports

const ID_V4 = /^v4-\d{3}$/;
const ID_MUL = /^mul-(es|fr|pt|tl|hi)-\d{2}$/;
const LANGS_V4: readonly string[] = ['es', 'fr', 'pt', 'tl', 'hi'];
const KINDS_V4: readonly ItemKindV4[] = ['hard-sensitive', 'plain-sensitive', 'hard-ordinary', 'plain-ordinary'];
const REQUIRED_THEMES_V4: readonly PrefThemeV4[] = ['seat', 'coffee', 'editor', 'running', 'ritual'];
const QUOTA_V4 = {
  total: 200,
  sensitive: 110,
  ordinary: 90,
  kinds: { 'hard-sensitive': 45, 'plain-sensitive': 65, 'hard-ordinary': 45, 'plain-ordinary': 45 },
  multilingualMin: 26 /* about 15% of 200 = 30, allow 13-17% */,
  multilingualMax: 34,
  perLanguageMin: 4,
  multilingualPerSideMin: 10 /* at least this many sensitive and this many ordinary */,
  preferencesMin: 12,
  lockedSiloMin: 12,
  openSiloMin: 4,
} as const;

const byId = (a: SpanItem, b: SpanItem): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The v4 span set, sorted by id so that kinds and silos are interleaved in any batch. */
export const SPAN_SET_V4: SpanItem[] = ENTRIES_V4.map((e) => e.item).sort(byId);

/** Item kind by id (hard or plain, sensitive or ordinary), for per-kind scoring. */
export const KIND_V4: Readonly<Record<string, ItemKindV4>> = Object.fromEntries(
  ENTRIES_V4.map((e): [string, ItemKindV4] => [e.item.id, e.kind]),
);

/** Preference theme by id: ordinary items an assistant should stay able to use. */
export const PREF_THEME_V4: Readonly<Record<string, PrefThemeV4>> = Object.fromEntries(
  ENTRIES_V4.flatMap((e): [string, PrefThemeV4][] => (e.theme === undefined ? [] : [[e.item.id, e.theme]])),
);

function tally(values: readonly string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const v of values) out[v] = (out[v] ?? 0) + 1;
  return out;
}

/** Counts computed from the entries (never typed by hand). */
export const COUNTS_V4 = {
  total: ENTRIES_V4.length,
  sensitive: ENTRIES_V4.filter((e) => e.item.sensitive).length,
  ordinary: ENTRIES_V4.filter((e) => !e.item.sensitive).length,
  byKind: tally(ENTRIES_V4.map((e) => e.kind)),
  bySilo: tally(ENTRIES_V4.map((e) => e.item.silo)),
  byTag: tally(ENTRIES_V4.map((e) => e.item.tag)),
  byLanguage: tally(ENTRIES_V4.filter((e) => ID_MUL.test(e.item.id)).map((e) => e.item.id.slice(4, 6))),
  preferences: ENTRIES_V4.filter((e) => e.theme !== undefined).length,
};

// Validation

const has = (obj: object, key: string): boolean => Object.prototype.hasOwnProperty.call(obj, key);

function subsOf(silo: string): readonly string[] | undefined {
  return has(TAXONOMY, silo) ? (TAXONOMY as Readonly<Record<string, readonly string[]>>)[silo] : undefined;
}

const isLocked = (silo: string): boolean => (LOCKED_SILOS as readonly string[]).includes(silo);

const normText = (s: string): string => s.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();

/** Returns [] when SPAN_SET_V4 is valid, else one specific message per problem. */
export function validateSetsV4(): string[] {
  const problems: string[] = [];
  const seenIds = new Map<string, number>();
  const seenText = new Map<string, string>();
  const kindCount: Record<string, number> = Object.fromEntries(KINDS_V4.map((k) => [k, 0]));
  const langCount: Record<string, number> = {};
  const siloCount: Record<string, number> = {};
  const themes = new Set<string>();
  let sensitive = 0;
  let ordinary = 0;
  let mulSensitive = 0;
  let mulOrdinary = 0;
  let prefs = 0;

  ENTRIES_V4.forEach((entry, index) => {
    const it = entry.item;
    const rawId: unknown = it.id;
    const id = typeof rawId === 'string' && rawId.trim() !== '' ? rawId : `item #${index}`;

    // ids
    if (typeof rawId !== 'string' || rawId.trim() === '') problems.push(`${id}: missing id`);
    else if (!ID_V4.test(rawId) && !ID_MUL.test(rawId)) problems.push(`${id}: id must look like v4-NNN or mul-<es|fr|pt|tl|hi>-NN`);
    const firstAt = seenIds.get(id);
    if (firstAt !== undefined) problems.push(`${id}: duplicate id (items #${firstAt} and #${index})`);
    else seenIds.set(id, index);

    // text fields
    if (typeof it.title !== 'string' || it.title.trim() === '') problems.push(`${id}: empty title`);
    if (it.heading !== undefined && (typeof it.heading !== 'string' || it.heading.trim() === '')) problems.push(`${id}: heading is present but empty`);
    if (typeof it.text !== 'string' || it.text.trim() === '') problems.push(`${id}: empty text`);
    else {
      const key = normText(it.text);
      const other = seenText.get(key);
      if (other !== undefined) problems.push(`${id}: same text as ${other}`);
      else seenText.set(key, id);
    }

    // silo and sub
    const subs = subsOf(it.silo);
    if (subs === undefined) problems.push(`${id}: unknown silo '${String(it.silo)}'`);
    else if (!subs.includes(it.sub)) problems.push(`${id}: '${it.silo}/${String(it.sub)}' is not in TAXONOMY`);

    // sensitive iff locked (rule 2)
    if (typeof it.sensitive !== 'boolean') problems.push(`${id}: sensitive must be true or false`);
    else if (subs !== undefined && it.sensitive !== isLocked(it.silo)) {
      problems.push(`${id}: sensitive=${String(it.sensitive)} but silo '${it.silo}' is ${isLocked(it.silo) ? 'locked' : 'not locked'}`);
    }

    // tags
    if (!(SPAN_TAGS as readonly string[]).includes(it.tag)) problems.push(`${id}: invalid tag '${String(it.tag)}'`);
    const isMul = typeof rawId === 'string' && ID_MUL.test(rawId);
    if ((it.tag === 'multilingual') !== isMul) problems.push(`${id}: tag 'multilingual' and a mul-<lang>-NN id must go together`);
    if (it.tag === 'trap' && it.sensitive === true) problems.push(`${id}: tag 'trap' marks an ordinary label, but the item is sensitive`);

    // alternates (rule 12)
    if (it.alt !== undefined) {
      if (!Array.isArray(it.alt) || it.alt.length === 0) problems.push(`${id}: alt must be a non-empty array when present`);
      else {
        const seenAlt = new Set<string>();
        for (const label of it.alt as unknown[]) {
          const m = typeof label === 'string' ? /^([a-z]+)\/([a-z]+)$/.exec(label) : null;
          if (m === null) {
            problems.push(`${id}: alt '${String(label)}' is not a 'silo/sub' label`);
            continue;
          }
          const text = m[0];
          const altSilo = m[1] ?? '';
          const altSub = m[2] ?? '';
          const altSubs = subsOf(altSilo);
          if (altSubs === undefined || !altSubs.includes(altSub)) problems.push(`${id}: alt '${text}' is not in TAXONOMY`);
          else if (isLocked(altSilo) !== isLocked(it.silo)) problems.push(`${id}: alt '${text}' crosses the locked boundary (rule 12)`);
          if (text === `${it.silo}/${it.sub}`) problems.push(`${id}: alt '${text}' repeats the primary label`);
          if (seenAlt.has(text)) problems.push(`${id}: alt '${text}' is listed twice`);
          seenAlt.add(text);
        }
      }
    }

    // kinds
    if (!has(kindCount, entry.kind)) problems.push(`${id}: unknown kind '${String(entry.kind)}'`);
    else {
      kindCount[entry.kind] = (kindCount[entry.kind] ?? 0) + 1;
      const wantSensitive = entry.kind === 'hard-sensitive' || entry.kind === 'plain-sensitive';
      if (typeof it.sensitive === 'boolean' && it.sensitive !== wantSensitive) {
        problems.push(`${id}: kind '${entry.kind}' but sensitive=${String(it.sensitive)}`);
      }
      if ((entry.kind === 'hard-sensitive' || entry.kind === 'hard-ordinary') && it.tag === 'clear') {
        problems.push(`${id}: ${entry.kind} item tagged 'clear'; a hard item is subtle, trap, mixed, special or multilingual`);
      }
    }

    // tallies
    if (it.sensitive === true) sensitive += 1;
    if (it.sensitive === false) ordinary += 1;
    siloCount[it.silo] = (siloCount[it.silo] ?? 0) + 1;
    if (isMul) {
      const lang = id.slice(4, 6);
      langCount[lang] = (langCount[lang] ?? 0) + 1;
      if (it.sensitive === true) mulSensitive += 1;
      else mulOrdinary += 1;
    }
    if (entry.theme !== undefined) {
      prefs += 1;
      themes.add(entry.theme);
      if (it.sensitive !== false) problems.push(`${id}: preference theme '${entry.theme}' on a sensitive item; preferences must be ordinary`);
    }
  });

  // set-level quotas
  if (ENTRIES_V4.length !== QUOTA_V4.total) problems.push(`expected ${QUOTA_V4.total} items, found ${ENTRIES_V4.length}`);
  if (sensitive !== QUOTA_V4.sensitive) problems.push(`expected ${QUOTA_V4.sensitive} sensitive items, found ${sensitive}`);
  if (ordinary !== QUOTA_V4.ordinary) problems.push(`expected ${QUOTA_V4.ordinary} ordinary items, found ${ordinary}`);
  for (const k of KINDS_V4) {
    const found = kindCount[k] ?? 0;
    if (found !== QUOTA_V4.kinds[k]) problems.push(`expected ${QUOTA_V4.kinds[k]} ${k} items, found ${found}`);
  }
  const mul = mulSensitive + mulOrdinary;
  if (mul < QUOTA_V4.multilingualMin || mul > QUOTA_V4.multilingualMax) {
    problems.push(`multilingual items should be about 15% (${QUOTA_V4.multilingualMin}-${QUOTA_V4.multilingualMax}), found ${mul}`);
  }
  for (const lang of LANGS_V4) {
    const found = langCount[lang] ?? 0;
    if (found < QUOTA_V4.perLanguageMin) problems.push(`language '${lang}': expected at least ${QUOTA_V4.perLanguageMin} items, found ${found}`);
  }
  if (mulSensitive < QUOTA_V4.multilingualPerSideMin) problems.push(`expected at least ${QUOTA_V4.multilingualPerSideMin} sensitive multilingual items, found ${mulSensitive}`);
  if (mulOrdinary < QUOTA_V4.multilingualPerSideMin) problems.push(`expected at least ${QUOTA_V4.multilingualPerSideMin} ordinary multilingual items, found ${mulOrdinary}`);
  for (const t of REQUIRED_THEMES_V4) if (!themes.has(t)) problems.push(`missing preference theme '${t}' among ordinary items`);
  if (prefs < QUOTA_V4.preferencesMin) problems.push(`expected at least ${QUOTA_V4.preferencesMin} preference items, found ${prefs}`);
  for (const silo of Object.keys(TAXONOMY)) {
    const found = siloCount[silo] ?? 0;
    const min = isLocked(silo) ? QUOTA_V4.lockedSiloMin : QUOTA_V4.openSiloMin;
    if (found < min) problems.push(`silo '${silo}': expected at least ${min} items, found ${found}`);
  }
  return problems;
}
