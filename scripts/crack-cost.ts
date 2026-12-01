/**
 * What it costs to guess a vault's passphrase offline, if someone copies the encrypted files (a stolen server disk or
 * backup). Online guessing is rate-limited (10 wrong tries in 15 minutes); offline guessing is limited only by the key
 * derivation (Argon2id) and the passphrase's strength. Every input is a numbered line; each result is computed two ways
 * (directly, and through base-2 logarithms) and the script fails if they disagree.
 *
 * Usage: npx tsx scripts/crack-cost.ts
 */
const L = {
  // Measured 2026-09-30 on this Mac (pure JavaScript, one M4 core, median of 5): scripts in the benchmark report.
  L1_msPerGuessJs_19MiB: 207,
  L2_msPerGuessJs_64MiB: 941,
  // The key derivation today (src/secure/crypto.ts DEFAULT_KDF) and a stronger one: memory in KiB, passes.
  L3_now: { m: 19456, t: 2 },
  L4_strong: { m: 65536, t: 3 },
  // ASSUMPTION (inference, UNVERIFIED): a high-end GPU's rate at today's setting. Argon2id is limited by memory traffic:
  // about 3 KiB moved per block per pass, so 2 x 19,456 x 3 KiB = about 117 MB per guess; at about 1,000 GB/s that is at
  // most about 8,500 guesses a second; take 5,000 as a working figure.
  L5_gpuGuessesPerSec_now: 5000,
  // ASSUMPTION (UNVERIFIED): renting one such GPU, US dollars per hour.
  L6_gpuUsdPerHour: 0.4,
};

// The attacker's rate at the stronger setting: memory traffic grows with m x t.
const trafficRatio = (L.L4_strong.m * L.L4_strong.t) / (L.L3_now.m * L.L3_now.t);
const gpuStrong = L.L5_gpuGuessesPerSec_now / trafficRatio;

// Passphrases, with the number of equally likely choices an attacker who knows the pattern must search.
const CASES: Array<{ name: string; choices: number; passesTodaysRule: boolean }> = [
  { name: 'A common password with digits ("password1234")', choices: 1e6, passesTodaysRule: true },
  { name: 'Two common words and two digits ("sunsetguitar42"), 20,000-word list', choices: 20000 ** 2 * 100, passesTodaysRule: true },
  { name: 'Three random words from a 7,776-word list', choices: 7776 ** 3, passesTodaysRule: true },
  { name: 'Four random words from a 7,776-word list', choices: 7776 ** 4, passesTodaysRule: true },
  { name: 'Five random words from a 7,776-word list', choices: 7776 ** 5, passesTodaysRule: true },
  { name: 'Recovery key (256 random bits)', choices: 2 ** 256, passesTodaysRule: true },
];

function row(choices: number, rate: number) {
  // Way 1: directly. On average the attacker finds it halfway through.
  const seconds = choices / 2 / rate;
  const gpuHours = seconds / 3600;
  const usd = gpuHours * L.L6_gpuUsdPerHour;
  // Way 2: through logarithms (base 2), then back.
  const log2Seconds = Math.log2(choices) - 1 - Math.log2(rate);
  const usd2 = 2 ** (log2Seconds - Math.log2(3600) + Math.log2(L.L6_gpuUsdPerHour));
  if (Math.abs(Math.log2(usd) - Math.log2(usd2)) > 1e-6) throw new Error(`cost disagrees: ${usd} vs ${usd2}`);
  return { bits: +Math.log2(choices).toFixed(1), seconds, usd };
}

const human = (s: number) => s < 120 ? `${s.toFixed(0)} seconds` : s < 7200 ? `${(s / 60).toFixed(0)} minutes` : s < 172800 ? `${(s / 3600).toFixed(0)} hours` : s < 3.15e7 * 2 ? `${(s / 86400).toFixed(0)} days` : `${(s / 3.15e7).toExponential(1)} years`;
const money = (x: number) => x < 1 ? 'under $1' : x < 1e6 ? `$${Math.round(x).toLocaleString('en-US')}` : `$${x.toExponential(1)}`;

console.log(`Memory traffic ratio, stronger setting vs today: ${trafficRatio.toFixed(2)} (so ${gpuStrong.toFixed(0)} guesses/s per GPU instead of ${L.L5_gpuGuessesPerSec_now})`);
console.log(`On this Mac, one guess costs ${L.L1_msPerGuessJs_19MiB} ms today and ${L.L2_msPerGuessJs_64MiB} ms at the stronger setting (the person's own unlock time, pure JavaScript)`);
console.log('Passphrase | bits | one GPU, today: time, cost | one GPU, stronger setting: time, cost');
for (const c of CASES) {
  const a = row(c.choices, L.L5_gpuGuessesPerSec_now), b = row(c.choices, gpuStrong);
  console.log(`${c.name} | ${a.bits} | ${human(a.seconds)}, ${money(a.usd)} | ${human(b.seconds)}, ${money(b.usd)}`);
}
