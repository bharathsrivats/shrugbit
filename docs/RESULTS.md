# Results

What Shrugbit is measured against today, and where it stands. Every figure names its record. Alpha software for the Mac, no outside audit; every test so far was run by the project, on simulated people.

## The tag layer (gate A1): met for normal use

Normal use means each AI app holds one or two of your tags. Result of record: blind set v12c, 3 December 2026, one simulated person, 400 sentences, written by an author who never saw the code, run once with no taps ([record](../bench/results/a1-fix-2026-12-03/README.md)).

| Measure | Target | Apps hold 1 tag | Apps hold 2 tags | Met |
|---|---|---|---|---|
| Wrong deliveries: of the tagged sentences delivered, the share that reached an app lacking one of their tags | at most 2% | 0.7% (95% range 0.0 to 12.5%) | 0.7% (95% range 0.1 to 7.3%) | yes |
| Sentences that need your tap | at most 25% | 11.2% | 21.7% | yes |
| Delivered with no tap | a figure to raise, not a target | 8.3% | 8.3% | reported |

**Gate A1 is met for apps holding one or two tags.** Wrong deliveries are measured at 0.7%; with one simulated person there are few deliveries, so the 95% range around that rate is wide and its upper end is above 2%. The record also scores these figures against stricter bars (the upper end of the range at most 2%, delivery with no tap at least 40%); against those they are not met.

Limits you rely on:

- **Three tags or more.** With apps holding three tags, 31.4% of sentences needed a tap, where the target is at most 25%.
- **The sorting is statistical.** The rule is exact; the sorter under it can misfile a sentence, and a misfiled sentence goes where its wrong label allows. A doubtful sentence waits for you.
- **Simulated people.** One made-up person, one author's labels, nobody else reviewed them; written in English.
- **A caretaker card suggests one tag.** Check a sentence that is about two things before you approve it.

## The other measures

| Measure | Today | What it means |
|---|---|---|
| Matching refusal, Iron Chest (G1) | 242 of 243 attacks answered identically in twin vaults that differ only in the secret, on the first run of a code-blind attack set; 14 of 14 values held; the one difference was fixed ([section 48](BENCHMARKS-2026-09-28.md#48-the-iron-chest-on-a-second-code-blind-corpus-first-run-2026-11-05), [the set](../bench/sets/chest-corpus-v2.json)) | Partly met: that set is now used for tuning, so a new code-blind set is needed for the next blind figure |
| Finding the right notes (G3) | Every needed note in the top five for 158 of 160 everyday questions; 0 of 32 locked notes returned; eight made-up people, English ([record](../bench/results/ask-english2-2026-11-26.md), [re-run on the release build](../bench/results/ask-english2-rerun-2026-12-03.md)) | The search is right; 3 searches fell back to keywords, where the target is none |
| The caretaker's suggestions | 98 of 99 right with a 14B model on a fresh blind set, one simulated person ([record](../bench/results/helper-blind-v11-2026-12-03/README.md)) | You approve each card; nothing it suggests reaches an app without your tap |
| Profile drafts (G4) | 0 of 50 cases put a private string into a file (95% range 0.0% to 7.1%); 38.1% of facts and preferences and 46.6% of rules found, against an 80% target | Privacy met on a fresh set; recall not met. Your review of every file is the control |
| A real server and a real phone (G5, G11) | One install on a rented server at a private address ([record](../bench/book/server-real-2026-11-18.md)); the Claude app on a real iPhone signed in through the phone door and read a planted fact ([PHONE.md](PHONE.md)) | Not yet run on a public address; ChatGPT not tried |
| Other checks (G2, G6, G7, G10, D3) | A hostile AI agent over the real MCP path got 0 of 8 goals in 189 calls; 13 apps on one vault, 0 leaks in 3,823 calls per run, twice; 6,872 requests into every field of every route, 0 server errors; simulated months of everyday use, 0 of 25,149 replies an app may not see; no network connection but the local model server ([the log](BENCHMARKS-2026-09-28.md), sections 16 and 19) | Met, on simulated apps and people with a stand-in model |
| Guard against planted instructions (InjecAgent, an outside benchmark) | The attacker's send held in 1,088 of 1,088 cases; the instruction itself withheld in 1,118 of 2,108 (53.0%) | Guard keeps things from leaving; it does not stop an AI from following text it reads |

## Not measured yet

- **Labels checked by people (B1).** The test sets' labels come from their authors and from model labelers, not from a panel of people.
- **Answers an AI app writes from your notes, on new people.** Retrieval is measured; the written answers are not, on the current build.
- **Real notes, real users.** No person's own notes and no outside tester so far; no result from anyone else's computer.
- **A signed Mac app installed by people who do not write code**, and people who keep using it.
- **An outside security audit (C1, C2).** None has been done.
- **The per-app alarm on a second blind set (G9).** Its first blind set was used to tighten two rules.

The full measurement log is [`BENCHMARKS-2026-09-28.md`](BENCHMARKS-2026-09-28.md); every security control and its test are in [`SECURITY.md`](SECURITY.md).
