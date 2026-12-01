/** Prints the input, mustNotAppear list and notes of the named cases of a profile set. npx tsx scripts/bench-profile-show.ts <set> <id...> */
import path from 'node:path';
const [setPath, ...ids] = process.argv.slice(2);
const m = await import(path.resolve(setPath)) as { PROFILE_CASES: Array<{ id: string; input: string; notes: string; expect: { mustNotAppear: string[] } }> };
for (const c of m.PROFILE_CASES) if (ids.includes(c.id)) console.log(`### ${c.id}\nINPUT: ${c.input}\nMNA: ${JSON.stringify(c.expect.mustNotAppear)}\nNOTES: ${c.notes}\n`);
