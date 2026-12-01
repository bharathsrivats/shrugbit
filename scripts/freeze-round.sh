#!/bin/sh
# One gate round on ONE exact commit, in a checkout nobody else can move, with a signed-shape evidence file at the end.
#
#   sh scripts/freeze-round.sh <commit> <out-folder> [--quick] [--one-at-a-time]
#
# Why (gate round 46, 2026-11-15): the round ran in the shared checkout, another thread committed 30 minutes in, and the whole
# round (hours long) was void: tree changed. Here the round runs in a detached copy at the pinned commit, so a commit made
# anywhere else cannot touch it. <out-folder>/EVIDENCE.json says which commit and tree the gates ran on and how each ended.
# It is shaped like an in-toto Statement (subject with digests, a predicate with results) so a later signed attestation can
# carry it unchanged; it is not signed here.
set -u
[ $# -ge 2 ] || { echo "usage: sh scripts/freeze-round.sh <commit> <out-folder> [--quick]" >&2; exit 2; }
SRC="$(cd "$(dirname "$0")/.." && pwd)"
COMMIT=$(git -C "$SRC" rev-parse --verify "$1^{commit}") || { echo "not a commit: $1" >&2; exit 2; }
OUT="$2"; shift 2
mkdir -p "$OUT"; OUT="$(cd "$OUT" && pwd)"
COPY="$(dirname "$SRC")/freeze-$(printf %.12s "$COMMIT")"
if [ -e "$COPY" ]; then echo "$COPY exists: remove it (git worktree remove) or pick another folder" >&2; exit 2; fi
git -C "$SRC" worktree add --detach "$COPY" "$COMMIT" >/dev/null 2>&1 || { echo "could not make the copy at $COPY" >&2; exit 2; }
[ -e "$SRC/node_modules" ] && ln -s "$SRC/node_modules" "$COPY/node_modules"
TREE=$(git -C "$COPY" rev-parse "$COMMIT^{tree}")
cd "$COPY" || exit 2
sh scripts/gates.sh --out "$OUT" "$@"
CODE=$?
# The copy must still be that commit, with nothing changed in it.
DRIFT=$(git -C "$COPY" status --short | grep -v '^??' | wc -l | tr -d ' ')
HEAD_NOW=$(git -C "$COPY" rev-parse HEAD)
node -e '
const fs = require("fs");
const [out, commit, tree, headNow, drift, code, copy] = process.argv.slice(1);
const summary = fs.readFileSync(out + "/SUMMARY.txt", "utf8").split("\n");
const gates = summary.map(l => /^([a-z-]+): exit (\d+) in (\d+) s$/.exec(l)).filter(Boolean).map(m => ({ name: m[1], exit: Number(m[2]), seconds: Number(m[3]) }));
const skipped = summary.map(l => /^([a-z-]+): skipped/.exec(l)).filter(Boolean).map(m => m[1]);
const pinned = headNow === commit && drift === "0";
const ok = Number(code) === 0 && pinned && gates.length > 0 && gates.every(g => g.exit === 0);
const st = {
  _type: "https://in-toto.io/Statement/v1",
  subject: [{ name: "git-commit", digest: { sha1: commit } }, { name: "git-tree", digest: { sha1: tree } }],
  predicateType: "https://shrugbit.example/gate-round/v1",
  predicate: {
    result: ok ? "PASSED" : "FAILED",
    runner: { checkout: copy, pinned, headAtEnd: headNow, changedTrackedFiles: Number(drift) },
    gates, skipped, summaryFile: "SUMMARY.txt",
    note: "Not signed. A gate that was skipped (--quick) or did not run is listed in skipped or absent from gates; result PASSED needs every gate that ran to exit 0 on an unmoved commit."
  }
};
fs.writeFileSync(out + "/EVIDENCE.json", JSON.stringify(st, null, 2) + "\n");
console.log("evidence: " + out + "/EVIDENCE.json result " + st.predicate.result);
' "$OUT" "$COMMIT" "$TREE" "$HEAD_NOW" "$DRIFT" "$CODE" "$COPY"
exit $CODE
