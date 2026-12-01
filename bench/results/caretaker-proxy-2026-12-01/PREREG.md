# Caretaker proxy measurement, written before any run (1 December 2026, evening UTC)

Question: if the owner's own model acted as the caretaker and proposed tags for the sentences that WAIT today, how many taps would the person
need, how many would be filed right, and how often would a proposal be wrong?

Data: tags-v9a (mostly English), a SPENT set: its labels have been read before, so this is development data, never a blind claim.
Sentences: exactly those the shipped two-model Strict rule leaves waiting (stored scores, tmp/v9-snap/probe-shipped-v9a.json, shipped.tags == []).
Proxy caretaker: granite4:tiny-h (the model used in the caretaker run of 30 November) through Ollama on this Mac, temperature 0, JSON answer,
one sentence at a time, the ten tag names and descriptions and nothing else. Second arm, only if it finishes: qwen3-vl:4b-4k.
Baseline: the embedder's first guess, when it is one of the ten tags (what the app suggests today).

Counts fixed now:
- exact: proposed set equals the truth set. wrong: proposes at least one tag that is not true. missed: proposes nothing where a tag is true.
- taps: proposals are shown as cards of up to 8 lines with the same proposed tag set (the app's own batch rule); one tap per card, plus one tap
  per wrong line taken out. A line with no proposal stays quietly waiting (0 taps, reaches no app).
- "if rubber-stamped": wrong lines that would be filed to an app by a person who accepts every card without reading.
- Nothing here loosens the product; the caretaker's proposals are suggestions the person accepts. No threshold decides success; numbers are reported as found.
Tue Dec  1 23:11:20 UTC 2026

Deviation, written before any model was run: "waiting" is the stored flag shipped.held (437 sentences), which reproduces the published figure of
section 59. The first draft used shipped.tags == [] and gave 503, because it also counted sentences the sorter settled as "no tag". Only the
baseline (no model) had been scored on the wrong definition; it is rescored.
