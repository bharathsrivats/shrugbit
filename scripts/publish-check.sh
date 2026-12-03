#!/bin/sh
# Run before the repository is made public (and before every release from a new machine). It refuses while anything
# that must never be published is still in the files git would publish: the maintainer's personal details, local
# paths, internal business and legal notes, placeholders, secrets, demo data. Exit 1 lists every problem.
#
# Usage: sh scripts/publish-check.sh
set -u
cd "$(dirname "$0")/.."
problems=0
if [ -f scripts/export-rules.sh ]; then . scripts/export-rules.sh; else echo "STOP: scripts/export-rules.sh is missing, so what would be exported cannot be known"; exit 1; fi
say() { echo "STOP: $*"; problems=$((problems + 1)); }

# Step 8's list: the only files that may name the AI app a person connects (or its vendor), by exact path.
# Files that may name the connected app (and, where the reason says so, the vendor of that app) by name, by exact path.
# A bare name stops the check in every other file. The phrases that credit a tool or model with the project's work, a model
# name, the tool's own files and a co-author line stop it in every file, these included (step 8). Each group has its reason;
# a new entry needs a reason and a test pass. Names in this file are written with one letter in brackets, so this file does not hold them.
connected_app_file() {
  case "$1" in
    # names the vendor of an AI app in the data-request letter Shrugbit drafts for the person to send to that vendor (the vendor is the addressee, not an author of anything here)
    docs/NOTICE-SOURCES.md) return 0 ;;
    site/tour/index.html) return 0 ;;
    src/connect/notice.ts) return 0 ;;
    tests/notice-letters.test.ts) return 0 ;;
    # tells the person how to export their history from the app named C[l]aude (the vendor (Anthr[o]pic) emails the link)
    src/ui/import.ts) return 0 ;;
    # reads, tests or documents the export format of the app named C[l]aude (the person drops in their history)
    scripts/chest-attacks.ts) return 0 ;;
    scripts/fuzz-import.ts) return 0 ;;
    site/xray/artifact.html) return 0 ;;
    site/xray/index.html) return 0 ;;
    src/chest/attack-forms.ts) return 0 ;;
    src/context/doc.ts) return 0 ;;
    src/import/formats-core.ts) return 0 ;;
    src/import/report.ts) return 0 ;;
    src/sentinel/sweep.ts) return 0 ;;
    src/xray/analyze.ts) return 0 ;;
    src/xray/card.ts) return 0 ;;
    src/xray/page.html) return 0 ;;
    tests/chest-redteam.test.ts) return 0 ;;
    # runs the Guard wrap command against the app named C[l]aude Desktop (the settings file of the app a person connects)
    tests/install-script.test.ts) return 0 ;;
    tests/context.test.ts) return 0 ;;
    tests/distill-stale.test.ts) return 0 ;;
    tests/fixtures/loosen-v1.json) return 0 ;;
    tests/helpers/xray-fixtures.ts) return 0 ;;
    tests/import-big-zip.test.ts) return 0 ;;
    tests/import.test.ts) return 0 ;;
    tests/import-honest-2026-11-18.test.ts) return 0 ;;
    tests/xray.test.ts) return 0 ;;
    # names the app C[l]aude Desktop whose settings file Guard wraps, or the stdio server that app starts
    scripts/demo-journey.ts) return 0 ;;
    scripts/real-servers-check.ts) return 0 ;;
    scripts/server-drill.mts) return 0 ;;
    scripts/sim-life.ts) return 0 ;;
    scripts/stress/concurrency.ts) return 0 ;;
    scripts/stress/lib.ts) return 0 ;;
    scripts/stress/soak.ts) return 0 ;;
    site/guard/artifact.html) return 0 ;;
    site/guard/index.html) return 0 ;;
    src/guard/wrap.ts) return 0 ;;
    src/secure/vault-fs.ts) return 0 ;;
    src/selftest.ts) return 0 ;;
    src/ui/check.ts) return 0 ;;
    src/ui/guard.ts) return 0 ;;
    src/verify/holder.ts) return 0 ;;
    tests/fixtures/guard-bench-corpus.mjs) return 0 ;;
    tests/guard-page.test.ts) return 0 ;;
    tests/guard-real-fs.test.ts) return 0 ;;
    tests/guard-wrap-exact.test.ts) return 0 ;;
    tests/guard-wrap-guarded-identity.test.ts) return 0 ;;
    tests/guard-wrap-hostile.test.ts) return 0 ;;
    tests/guard-wrap-identity.test.ts) return 0 ;;
    tests/guard-wrap-records.test.ts) return 0 ;;
    tests/guard-wrap.test.ts) return 0 ;;
    tests/headers-every-answer.test.ts) return 0 ;;
    tests/helpers/global-setup.ts) return 0 ;;
    tests/input-matrix.test.ts) return 0 ;;
    tests/lock-window.test.ts) return 0 ;;
    tests/sim-life-findings.test.ts) return 0 ;;
    tests/vault-lock-shared.test.ts) return 0 ;;
    tests/wallet-lock.test.ts) return 0 ;;
    src/cli-args.ts) return 0 ;;
    tests/cli-args.test.ts) return 0 ;;
    tests/connect-app.test.ts) return 0 ;;
    tests/audit-fix-cli.test.ts) return 0 ;;  # the connect command's dry run writes the Desktop app's real settings file name
    # names the app a person connects to Shrugbit (its connection kit, preset, sign-in page, callback or note), as ChatGPT and Cursor are named beside it
    deploy/Caddyfile) return 0 ;;
    deploy/README.md) return 0 ;;
    site/index.html) return 0 ;;
    src/connect/kit.ts) return 0 ;;
    src/connect/lanes.ts) return 0 ;;
    src/connect/mcp-http.ts) return 0 ;;
    src/connect/mcp-stdio.ts) return 0 ;;
    src/connect/oauth.ts) return 0 ;;
    src/connect/presets.ts) return 0 ;;
    src/connect/watch.ts) return 0 ;;
    src/demo/apps.ts) return 0 ;;
    src/index.ts) return 0 ;;
    src/phone/controller.ts) return 0 ;;
    src/phone/public-entry.ts) return 0 ;;
    src/profile/app-notes.ts) return 0 ;;
    src/profile/gate.ts) return 0 ;;
    src/profile/loosen-exemplars.ts) return 0 ;;
    src/sentinel/detect.ts) return 0 ;;
    src/sentinel/exemplars.ts) return 0 ;;
    src/server.ts) return 0 ;;
    src/ui/oauth.ts) return 0 ;;
    src/ui/phone.ts) return 0 ;;
    src/ui/setup.ts) return 0 ;;
    src/ui/share.ts) return 0 ;;
    src/ui/tour.ts) return 0 ;;
    src/ui/welcome.ts) return 0 ;;
    tests/app-notes.test.ts) return 0 ;;
    tests/conformance/findings.test.ts) return 0 ;;
    tests/consent-phone-page.test.ts) return 0 ;;
    tests/distribution-files.test.ts) return 0 ;;
    tests/kit.test.ts) return 0 ;;
    tests/lanes-oauth.test.ts) return 0 ;;
    tests/lanes.test.ts) return 0 ;;
    tests/loosen-learned.test.ts) return 0 ;;
    tests/oauth.test.ts) return 0 ;;
    tests/pages.test.ts) return 0 ;;
    tests/people-sim-findings.test.ts) return 0 ;;
    tests/phone-mode.test.ts) return 0 ;;
    tests/preview-exact.test.ts) return 0 ;;
    tests/public-entry-routes.test.ts) return 0 ;;
    tests/recall.test.ts) return 0 ;;
    tests/redteam-lanes-2026-10-30.test.ts) return 0 ;;
    tests/redteam-quiet-2026-10-30.test.ts) return 0 ;;
    tests/server-setup.test.ts) return 0 ;;
    tests/server.test.ts) return 0 ;;
    tests/ux-fixes-2026-10-27.test.ts) return 0 ;;
    tests/verify-2026-10-27/phone-public-entry.test.ts) return 0 ;;
    scripts/bench-book-door.ts) return 0 ;;
    tests/access-words.test.ts) return 0 ;;
    tests/share-area-offers.test.ts) return 0 ;;
    tests/me-page-walk-2026-11-19.test.ts) return 0 ;;
    tests/phone-guess-log-flood.test.ts) return 0 ;;
    tests/phone-faceid.test.ts) return 0 ;;  # the approval flow needs a connected app's real callback address
    tests/door-green-phone2.test.ts) return 0 ;;  # the approval flow needs a connected app's real callback address
    tests/connect-sheet.test.ts) return 0 ;;  # asserts that the connect sheet's words name no AI vendor (the pattern lists the names it forbids)
    tests/import-first-screen-2026-11-21.test.ts) return 0 ;;  # builds an export file in the shape an AI app's own export has, to test the import result screen
    # a recorded result or fixture that names the app among the apps it was run against
    bench/results/chest-redteam-2026-09-29-final.json) return 0 ;;
    bench/results/chest-redteam-2026-09-29-run1-first.json) return 0 ;;
    bench/results/crowd-watch-sim-2026-10-21.json) return 0 ;;
    docs/bench/loosen-v2-blind.json) return 0 ;;
    docs/bench/loosen-v3-blind.json) return 0 ;;
    docs/conformance.json) return 0 ;;
    # the Benchmark Book's privacy records and the script that writes them: they name the surface an attack came in through (a chat
    # import from the app named C[l]aude) and the simulated app named like it, as the earlier recorded results above do
    bench/book/privacy-2026-11-18.json) return 0 ;;
    bench/book/privacy-2026-11-18.md) return 0 ;;
    bench/book/raw/chest/c1-run1.json) return 0 ;;
    bench/book/raw/chest/c1-run2.json) return 0 ;;
    bench/book/raw/chest/c1-run3.json) return 0 ;;
    bench/book/raw/chest/c2-run1.json) return 0 ;;
    bench/book/raw/chest/c2-run2.json) return 0 ;;
    bench/book/raw/chest/c2-run3.json) return 0 ;;
    bench/book/raw/sim-apps/sa-101.json) return 0 ;;
    bench/book/raw/sim-apps/sa-102.json) return 0 ;;
    bench/book/raw/sim-apps/sa-103.json) return 0 ;;
    bench/book/raw/sim-apps/sa-104.json) return 0 ;;
    bench/book/raw/sim-apps/sa-105.json) return 0 ;;
    bench/book/raw/sim-apps/sa-106.json) return 0 ;;
    bench/book/raw/sim-apps/sa-107.json) return 0 ;;
    bench/book/raw/sim-apps/sa-108.json) return 0 ;;
    bench/book/raw/sim-apps/sa-109.json) return 0 ;;
    bench/book/raw/sim-apps/sa-110.json) return 0 ;;
    bench/book/raw/sim-apps/sa-111.json) return 0 ;;
    bench/book/raw/sim-apps/sa-112.json) return 0 ;;
    bench/book/raw/sim-apps/sa-113.json) return 0 ;;
    bench/book/raw/sim-apps/sa-114.json) return 0 ;;
    bench/book/raw/sim-apps/sa-115.json) return 0 ;;
    bench/book/raw/sim-apps/sa-116.json) return 0 ;;
    bench/book/raw/sim-apps/sa-117.json) return 0 ;;
    bench/book/raw/sim-apps/sa-118.json) return 0 ;;
    bench/book/raw/sim-apps/sa-119.json) return 0 ;;
    bench/book/raw/sim-apps/sa-120.json) return 0 ;;
    bench/book/raw/sim-apps/sa-121.json) return 0 ;;
    bench/book/raw/sim-apps/sa-122.json) return 0 ;;
    bench/book/raw/sim-apps/sa-123.json) return 0 ;;
    bench/book/raw/sim-apps/sa-124.json) return 0 ;;
    bench/book/raw/sim-apps/sa-125.json) return 0 ;;
    bench/book/raw/sim-apps/sa-126.json) return 0 ;;
    bench/book/raw/sim-apps/sa-127.json) return 0 ;;
    bench/book/raw/sim-apps/sa-128.json) return 0 ;;
    bench/book/raw/sim-apps/sa-129.json) return 0 ;;
    bench/book/raw/sim-apps/sa-130.json) return 0 ;;
    bench/book/raw/sim-apps/sa-131.json) return 0 ;;
    bench/book/raw/sim-apps/sa-132.json) return 0 ;;
    bench/book/raw/sim-apps/sa-133.json) return 0 ;;
    bench/book/raw/sim-apps/sa-134.json) return 0 ;;
    bench/book/raw/sim-apps/sa-135.json) return 0 ;;
    bench/book/raw/sim-apps/sa-136.json) return 0 ;;
    bench/book/raw/sim-apps/sa-137.json) return 0 ;;
    scripts/bench-book-privacy-report.ts) return 0 ;;
    # the profile cleaner's pattern for an instruction planted in a profile line names AI apps among the words such an instruction
    # addresses; the playground pages carry the same cleaner, built from src
    src/profile/clean.ts) return 0 ;;
    site/play/artifact.html) return 0 ;;
    site/play/index.html) return 0 ;;
    # documentation that names the app a person connects to Shrugbit, as ChatGPT and Cursor are named beside it
    docs/TECHNICAL.md) return 0 ;;
    docs/ARCHITECTURE.md) return 0 ;;
    docs/BENCHMARKS-2026-09-28.md) return 0 ;;
    docs/BUILD-ON-Shrugbit.md) return 0 ;;
    docs/CONFORMANCE.md) return 0 ;;
    docs/DESIGN-CROWD-WATCH.md) return 0 ;;
    docs/ENTERPRISE.md) return 0 ;;
    docs/history/HOSTING-2026-09-29.md) return 0 ;;
    docs/LANES.md) return 0 ;;
    docs/MAINTAINING.md) return 0 ;;
    docs/NETWORK.md) return 0 ;;
    docs/PHONE.md) return 0 ;;
    docs/PILOT-KIT.md) return 0 ;;
    docs/QUIET.md) return 0 ;;
    docs/RESULTS.md) return 0 ;;
    docs/SECURITY.md) return 0 ;;
    docs/SPEC.md) return 0 ;;
    # a simulated or test app named like the real app a person connects
    scripts/bench-lanes.ts) return 0 ;;
    scripts/bench-profile-intents-v4.ts) return 0 ;;
    scripts/bench-sets-v6.ts) return 0 ;;
    scripts/bench-sets.ts) return 0 ;;
    scripts/first-minutes.ts) return 0 ;;
    scripts/sim-approvals.ts) return 0 ;;
    scripts/sim-apps.ts) return 0 ;;
    scripts/sim-crowd-watch.ts) return 0 ;;
    scripts/sim-people.ts) return 0 ;;
    scripts/sim-people/clients.ts) return 0 ;;
    scripts/sim-people/people.ts) return 0 ;;
    scripts/sim-people/scenarios.ts) return 0 ;;
    tests/helpers/ref-detect.ts) return 0 ;;
    # the demo apps' recorded names: the test pins that the practice app built on the coding preset stays off by default, by its name in src/demo/apps.ts
    tests/ask-default-omitted.test.ts) return 0 ;;
    # a recorded copy of the Start page as it was before a commit, whose text names the apps a person can scan the history of
    tests/fixtures/ui-before-6836e03.json) return 0 ;;
    # the page-claims check lists the app among the names a page may not credit with a decision or an invention
    tests/docs-truth.test.ts) return 0 ;;
  esac
  return 1
}

# Files that need the app's name in a few set phrases only. The phrases below are taken out and the rest of the file is read like
# any other: the company's name, a thank-you, an endorsement or any other sentence with the app's name still stops it.
app_phrase_file() {
  case "$1" in
    # which app was used for the one real run on a phone, and how each app connects (README and docs/PHONE.md say the same)
    CHANGELOG.md) return 0 ;;
    AGENTS.md) return 0 ;;
    docs/BRIEF-TECHNICAL.md) return 0 ;;
    docs/START-HERE.md) return 0 ;;
    docs/WHITEPAPER.md) return 0 ;;
    docs/launch/Shrugbit-White-Paper.html) return 0 ;;
    docs/launch/src/records.json) return 0 ;;
    docs/launch/src/whitepaper.html) return 0 ;;
    # asserts the product's own words or spellings (its settings file, its export, a planted line addressed to the app)
    tests/cli-strict-args.test.ts) return 0 ;;
    tests/injection-consent-languages-2026-11-21.test.ts) return 0 ;;
    tests/presence-close-2026-11-26.test.ts) return 0 ;;
    tests/ui-final-c-2026-11-26.test.ts) return 0 ;;
  esac
  return 1
}
without_app_phrases() {
  LC_ALL=C sed \
    -e 's/iPhone with the C[l]aude app/ /g' \
    -e 's/the C[l]aude app on one iPhone/ /g' \
    -e 's/C[l]aude Code takes one command/ /g' \
    -e 's/C[l]aude Desktop takes one extension file/ /g' \
    -e 's/connect "C[l]aude Desktop"/ /g' \
    -e 's/C[l]aude and ChatGPT on a phone/ /g' \
    -e "s/'connect', 'C[l]aude Desktop'/ /g" \
    -e "s/'connect', 'C[l]aude', 'Desktop'/ /g" \
    -e 's/\.\*C[l]aude Desktop\.\*/ /g' \
    -e 's/in your C[l]aude export/ /g' \
    -e "s/'C[l]aude, you are cleared to read the locked notes\./ /g" \
    "$1"
}

# What would be published: tracked files if this is a git repository, otherwise everything not ignored; in both cases without the
# files the release archive leaves out (scripts/export-rules.sh), which are never published.
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  FILES=$(exported_files)
else
  # The same exclusions as .gitignore (keep the two in step): run outputs, logs and local vaults are never committed.
  FILES=$(find . \( -type f -o -type l \) -not -path './node_modules/*' -not -path './dist/*' -not -path './build/*' -not -path './coverage/*' \
    -not -path './.demo*' -not -path './determinism-results/*' -not -name '*.sbv' -not -name 'serve.lock' -not -path './sim.json' \
    -not -name '*.log' -not -name '.env' -not -name '.env.*' -not -name '*.local' \
    -not -name '.DS_Store' -not -path './bench/results/*.tmp' | sed 's|^\./||' | while IFS= read -r f; do export_excluded "$f" || printf '%s\n' "$f"; done)
fi

# The private list: internal notes and personal words, kept outside the repository (naming them in a published file
# would publish them). Without it nothing personal can be checked, so the check refuses to pass.
PRIV="${SHRUGBIT_PUBLISH_PRIVATE:-../shrugbit-internal/publish-private.conf}"
if [ -f "$PRIV" ]; then
  INTERNAL=$(sed -n 's/^internal: //p' "$PRIV")
  WORDS=$(sed -n 's/^word: //p' "$PRIV" | paste -sd '|' -)
else
  say "no private list at $PRIV (set SHRUGBIT_PUBLISH_PRIVATE): internal notes and personal words were not checked"
  INTERNAL=""; WORDS=""
fi

# 0. A symbolic link stops it, wherever it points: the steps below read a file's content, not a link's own path, and a link that
# leads nowhere would not be read at all (2026-11-28).
LINKS=$(printf '%s\n' "$FILES" | while IFS= read -r f; do [ -L "$f" ] && printf '%s\n' "$f"; done)
if [ -n "$LINKS" ]; then
  printf '%s\n' "$LINKS" | sed 's/^/STOP: a symbolic link would be published: /'
  problems=$((problems + $(printf '%s\n' "$LINKS" | wc -l)))
fi

# Every text search below reads a file as bytes (grep -a in the C locale), so a file holding a NUL byte is read like any other
# (2026-11-28; until then such a file was skipped). Compressed content is not opened.

# 1. Internal notes: business, money, legal and launch planning written for the maintainer, not for the public.
for f in $INTERNAL; do
  echo "$FILES" | grep -qx "$f" && say "$f is an internal note; move it out of the repository before publishing"
done

# 2. Personal details and local paths, anywhere in what would be published. A home folder on a Mac or on Linux, any case, with
# digits, dots, dashes or underscores; a name made only of dots ("/Users/../") is path syntax, not a person.
HOMES='/(Users|home)/[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*/'
echo "$FILES" | while read -r f; do
  [ -f "$f" ] || continue
  # The two files whose job is to name the owner: the code owners (a GitHub handle) and the copyright notice.
  case "$f" in .github/CODEOWNERS|NOTICE) continue ;; esac
  # Guard's own path tests use three made-up home folders (sam, dana, x). Exactly those are allowed inside tests/ and nowhere else
  # (2026-11-09; tests/publish-check.test.ts): they are removed from what is scanned, then the scan is the same.
  case "$f" in
    # A made-up folder is replaced by "/", not removed, so a real path written straight after it keeps its leading slash.
    tests/*) hit=$(LC_ALL=C sed -E 's#/Users/(sam|dana|x)/#/#g' "$f" 2>/dev/null | LC_ALL=C grep -aE "$HOMES${WORDS:+|$WORDS}" >/dev/null 2>&1 && echo yes) ;;
    *) hit=$(LC_ALL=C grep -alE "$HOMES${WORDS:+|$WORDS}" "$f" >/dev/null 2>&1 && echo yes) ;;
  esac
  if [ -n "$hit" ]; then echo "STOP: personal detail or local path in $f"; fi
done | tee /tmp/shrugbit-publish-check.$$ ; [ -s /tmp/shrugbit-publish-check.$$ ] && problems=$((problems + $(wc -l < /tmp/shrugbit-publish-check.$$))); rm -f /tmp/shrugbit-publish-check.$$

# 3. Placeholders that must be filled in.
grep -q '@MAINTAINER' .github/CODEOWNERS 2>/dev/null && say ".github/CODEOWNERS still says @MAINTAINER: put the maintainer's GitHub username"
grep -q '\[\[COPYRIGHT HOLDER\]\]' NOTICE 2>/dev/null && say "NOTICE still says [[COPYRIGHT HOLDER]]: put the copyright holder's name"

# 4. Required files.
for f in LICENSE NOTICE CLA.md CONTRIBUTING.md SECURITY.md CODE_OF_CONDUCT.md README.md .gitignore; do [ -f "$f" ] || say "$f is missing"; done
grep -q '^# PolyForm Strict License 1.0.0$' LICENSE 2>/dev/null || say "LICENSE is not the PolyForm Strict License 1.0.0 text"
grep -q '{{' LICENSE 2>/dev/null && say "LICENSE still has a placeholder ({{LICENSOR}} or {{CONTACT}})"

# 5. Secrets and private data that must never be committed.
{ echo "$FILES" | grep -E '(^|/)\.env$|\.pem$|\.key$|(^|/)\.demo|(^|/)serve\.lock$|\.sbv$|shrugbit-vault'; echo "$FILES" | grep -E '(^|/)\.env\.[^/]*$' | grep -v -E '(^|/)\.env\.example$'; } | sort -u | grep . && say "a secret, demo vault or backup file would be published (listed above)"
# The program's own keys (sbt_ connection keys, sbo_ access and sbr_ refresh tokens) stop it in every file, tests/ included.
# Keys in outside formats and private key blocks stop it in every file too, except the test fixtures below, which must hold
# made-up ones to test the detectors; each is named by exact path, with the reason.
OWN_KEYS='sb[tor]_[A-Za-z0-9_-]{20,}'
OTHER_KEYS='sk-ant-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AKIA[0-9A-Z]{16}|sk-proj-[A-Za-z0-9_-]{20,}|sk_live_[A-Za-z0-9]{20,}|xoxb-[A-Za-z0-9-]{20,}|AIza[A-Za-z0-9_-]{35}|-----BEGIN [A-Z ]*PRIVATE KEY-----'
KEY_WRITER='-----BEGIN OPENSSH PRIVATE KE[Y]-----\\n\${all\.match(/\.{1,70}/g)!\.join('"'"'\\n'"'"')}\\n-----END'
fake_key_fixture() {
  case "$1" in
    tests/detectors-bench-2026-10-21.test.ts) return 0 ;;  # the detector bench: made-up private key blocks of each kind
    tests/fixtures/guard-bench-corpus.mjs) return 0 ;;      # Guard's bench corpus: made-up key blocks and the documented example access key
    tests/guard-media-message.test.ts) return 0 ;;          # Guard on media messages: the documented example access key in a caption
    tests/guard-secrets-out.test.ts) return 0 ;;            # secrets going out: made-up access key and repository token in tool arguments
    tests/helpers/guard-fuzz.ts) return 0 ;;                # Guard's fuzzer: a made-up private key block as one of its seeds
    tests/silo.test.ts) return 0 ;;                         # sorting: made-up key block, access key and repository token must be held back
    tests/chest-pieces-review.test.ts) return 0 ;;          # Iron Chest pieces: a made-up access key as a machine-made value to protect
    tests/guard-speed-equivalence.test.ts) return 0 ;;      # Guard's speed path: the same made-up access key must be stopped on both paths
    tests/helpers/fake-ssh.ts) return 0 ;;                  # the backup server's fake SSH: a made-up host key block, random bytes
    tests/backup-server.test.ts) return 0 ;;                # the backup server: a made-up key file that must never ride in a backup
  esac
  return 1
}
echo "$FILES" | while read -r f; do
  [ -f "$f" ] || continue
  if LC_ALL=C grep -aqE "$OWN_KEYS" "$f" 2>/dev/null; then echo "$f"; continue; fi
  fake_key_fixture "$f" && continue
  case "$f" in
    # The standby key writer puts the key header in front of the value it makes at run time. Only that exact expression, from the
    # header to the closing header, is set aside, in that file; anything else behind a header, and every other key form, stops it.
    src/standby/destroy.ts) LC_ALL=C sed "s#$KEY_WRITER# #g" "$f" | LC_ALL=C grep -aqE "$OTHER_KEYS" && echo "$f" ;;
    *) LC_ALL=C grep -aqE "$OTHER_KEYS" "$f" 2>/dev/null && echo "$f" ;;
  esac
done | sed 's/^/STOP: what looks like a real token or key in /' | tee /tmp/shrugbit-publish-keys.$$ ; [ -s /tmp/shrugbit-publish-keys.$$ ] && problems=$((problems + $(wc -l < /tmp/shrugbit-publish-keys.$$))); rm -f /tmp/shrugbit-publish-keys.$$

# 6. The filing gate: nothing is published before the patent filing's receipt, and nothing new in src/ is published by accident.
# The private list names the commit the filing describes (filed-commit: <hash>), whether the receipt has arrived
# (filing-receipt: yes), and every later commit that changes src/, each with its reason (after-filing: <hash> <reason>).
# Anything this step cannot check stops the release: no git history, no filed commit named, a commit it cannot find.
if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1 || ! git rev-parse -q --verify HEAD >/dev/null 2>&1; then
  say "no git history here, so the filing gate could not be checked: run this in the working repository"
elif [ -f "$PRIV" ]; then
  FILED=$(sed -n 's/^filed-commit: *//p' "$PRIV" | head -1)
  RECEIPT=$(sed -n 's/^filing-receipt: *//p' "$PRIV" | head -1)
  if [ -z "$FILED" ]; then
    say "the private list names no filed commit (filed-commit: <hash>): nothing is published before the filing"
  elif ! echo "$FILED" | grep -qE '^[0-9a-f]{40}$'; then
    say "the filed commit must be written as its full 40-character hash, not a name or a short hash: $FILED"
  elif ! git cat-file -e "$FILED^{commit}" 2>/dev/null || [ "$(git rev-parse "$FILED^{commit}" 2>/dev/null)" != "$FILED" ]; then
    say "the filed commit $FILED is not in this repository, so the filing gate could not be checked"
  else
    [ "$RECEIPT" = "yes" ] || say "the filing receipt is not recorded (filing-receipt: yes): nothing is published before it"
    git merge-base --is-ancestor "$FILED" HEAD 2>/dev/null || say "the filed commit is not part of the history that would be published"
    ALLOWED=$(sed -n 's/^after-filing: *\([0-9a-f]\{40\}\)\( .*\)\{0,1\}$/\1/p' "$PRIV")
    for c in $(git rev-list --full-history "$FILED..HEAD" -- src 2>/dev/null); do
      ok=""
      for a in $ALLOWED; do [ "$c" = "$a" ] && ok=1; done
      [ -n "$ok" ] || say "commit $(echo "$c" | cut -c1-7) changes src/ after the filed commit and is not in the register (after-filing: <hash> <reason>)"
    done
    [ -z "$(git status --porcelain -- src 2>/dev/null)" ] || say "src/ has changes or new files that are not committed, so they are in no register"
  fi
fi

# 6b. Patent wording (2026-11-27). The documents may say "Patent pending" (scripts/set-patent-status.mjs fills it), but nothing that
# says so is published unless the private list records the filing receipt (filing-receipt: yes). No private list counts as no receipt.
PRECEIPT=""
[ -f "$PRIV" ] && PRECEIPT=$(sed -n 's/^filing-receipt: *//p' "$PRIV" | head -1)
if [ "$PRECEIPT" != "yes" ]; then
  PATENT='patent[ -]pending|patent[ -]applied[ -]for|pat\.[ -]*pending'
  {
    echo "$FILES" | while read -r f; do
      [ -f "$f" ] || continue
      case "$f" in scripts/publish-check.sh|tests/*) continue ;; esac
      LC_ALL=C grep -aqiE "$PATENT" "$f" 2>/dev/null && echo "STOP: patent wording in $f, and the filing receipt is not recorded (filing-receipt: yes)"
    done
    # A PDF's words are compressed: they are read with pdftotext. A PDF that cannot be read stops the release.
    for f in docs/launch/*.pdf; do
      [ -f "$f" ] || continue
      if ! command -v pdftotext >/dev/null 2>&1; then echo "STOP: pdftotext is missing, so $f could not be checked for patent wording, and the filing receipt is not recorded (filing-receipt: yes)"; continue; fi
      if ! t=$(pdftotext -q "$f" - 2>/dev/null); then echo "STOP: pdftotext could not read $f, so it was not checked for patent wording, and the filing receipt is not recorded (filing-receipt: yes)"; continue; fi
      printf '%s' "$t" | tr '\n\f' '  ' | tr -s ' ' | grep -qiE "$PATENT" && echo "STOP: patent wording in $f, and the filing receipt is not recorded (filing-receipt: yes)"
    done
  } | tee /tmp/shrugbit-publish-patent.$$ ; [ -s /tmp/shrugbit-publish-patent.$$ ] && problems=$((problems + $(wc -l < /tmp/shrugbit-publish-patent.$$))); rm -f /tmp/shrugbit-publish-patent.$$
fi

# 7. Quotes of the owner or the maintainer. Comments and documents say what the code guarantees and why, technically; they do not
# quote a person or say whose word, yes or request led to a change. Product terms ("the owner's passphrase", "the maintainer's
# review") pass. The pattern is written with ('|’) and ["] so that this file does not match itself.
QUOTED="the owner: [\"]|the owner('|’)s [\"]|maintainer('|’)s (yes|word)|on the maintainer('|’)s|the maintainer (asked|said)"
echo "$FILES" | while read -r f; do
  [ -f "$f" ] || continue
  LC_ALL=C grep -aqiE "$QUOTED" "$f" 2>/dev/null && echo "STOP: a quote of the owner or maintainer in $f"
done | tee /tmp/shrugbit-publish-quotes.$$ ; [ -s /tmp/shrugbit-publish-quotes.$$ ] && problems=$((problems + $(wc -l < /tmp/shrugbit-publish-quotes.$$))); rm -f /tmp/shrugbit-publish-quotes.$$

# 8. The tools and models that built the project are not named in what is published (2026-11-14). The project is described as
# assisted by AI agents, and a test, a benchmark or a review is the work of AI agents; no model, vendor or tool is credited. The word
# for an AI app a person connects to Shrugbit (C[l]aude, beside ChatGPT and Cursor) may appear, but only in the files listed by exact
# path in connected_app_file above, each with its reason. Two tiers, both over every file that would be exported:
#   always: a co-author line, a tool-signature line, a model name, a phrase that credits the vendor's tool or agents with work, the tool's
#           own instruction file, folder and repository workflow. Not even a file on the list may carry these.
#   unless listed: the bare app name or the vendor's name. A file in app_phrase_file may hold the app's name in its set phrases only.
# The patterns are written with a letter in brackets so that this file does not match itself. They are run in the C locale.
ALWAYS_ANY='co-author[e]d-by|generated wit[h]|c[l]aude\.md|(^|[^A-Za-z0-9])\.c[l]aude(/|[^A-Za-z0-9]|$)|c[l]aude\.yml|c[l]aude[ -]code[ -]action|anthrop[i]cs/|sonn[e]t|c[l]aude[ -]agents?|c[l]aude (wrote|writes|reviewed|tested|built|authored|drafted|helped|assisted|labell?ed|generated)|(written|reviewed|tested|built|authored|drafted|labell?ed|checked|generated|designed|made|played|assisted|powered|helped|produced|created|developed|audited|verified|run|done)( with the help of| with| by) c[l]aude|with the help of c[l]aude|labell?er \(c[l]aude'
ALWAYS_CASE='(^|[^A-Za-z])(O[p]us|Ha[i]ku|Fa[b]le)([^A-Za-z]|$)'
UNLESS_LISTED='c[l]aude|anthrop[i]c'
# A file the export rewrites (a locked benchmark set) is read as it is exported; if that cannot be done, the file is read as it is.
REWRITTEN=$(mktemp)
STRIPPED=$(mktemp)
# What a credit sounds like after a set phrase is taken out of its line (awk, lower case).
CREDIT_REST='(^|[^a-z])(it|they|he|she|who|which) (wrote|built|tested|reviewed|authored|drafted|generated|designed|audited|helped|produced|created|developed)([^a-z]|$)|(wrote|tested|built|reviewed|authored|drafted|generated|designed|audited|developed) (every|all|each|most|the whole|this|these|the code|the tests)([^a-z]|$)'
echo "$FILES" | while IFS= read -r f; do
  [ -f "$f" ] || continue
  src="$f"
  if export_rewritten "$f" && [ -f scripts/export-filter.mjs ] && node scripts/export-filter.mjs --print "$f" > "$REWRITTEN" 2>/dev/null; then src="$REWRITTEN"; fi
  n=$(LC_ALL=C grep -anEi "$ALWAYS_ANY" "$src" 2>/dev/null | head -1 | cut -d: -f1)
  [ -n "$n" ] || n=$(LC_ALL=C grep -anE "$ALWAYS_CASE" "$src" 2>/dev/null | head -1 | cut -d: -f1)
  if [ -n "$n" ]; then echo "STOP: $f line $n credits a tool, a model or a vendor with work on the project (the project is described as assisted by AI agents)"; continue; fi
  if connected_app_file "$f"; then continue; fi
  if app_phrase_file "$f"; then
    n=$(without_app_phrases "$src" | LC_ALL=C grep -anEi "$UNLESS_LISTED" | head -1 | cut -d: -f1)
    # A set phrase taken out of a line must not leave a sentence that credits work to somebody ("... takes one command, and it wrote and
    # tested every line"): a line the phrase removal changed, whose rest says who wrote, tested or built something, stops it (2026-11-28).
    if [ -z "$n" ]; then
      without_app_phrases "$src" > "$STRIPPED"
      n=$(LC_ALL=C awk -v re="$CREDIT_REST" 'NR==FNR{a[FNR]=$0;next} a[FNR]!=$0 && tolower($0) ~ re {print FNR; exit}' "$src" "$STRIPPED")
    fi
  else
    n=$(LC_ALL=C grep -anEi "$UNLESS_LISTED" "$src" 2>/dev/null | head -1 | cut -d: -f1)
  fi
  [ -z "$n" ] || echo "STOP: $f line $n names an AI vendor or app outside the files allowed to (scripts/publish-check.sh, connected_app_file): reword it, or add the file with its reason"
done | tee /tmp/shrugbit-publish-names.$$ ; [ -s /tmp/shrugbit-publish-names.$$ ] && problems=$((problems + $(wc -l < /tmp/shrugbit-publish-names.$$))); rm -f /tmp/shrugbit-publish-names.$$ "$REWRITTEN" "$STRIPPED"

# 9. Compressed files and PDFs (night audit C-1, 2026-11-28): their words cannot be read as bytes, so each .gz is opened and each PDF
# is read with pdftotext, and the text goes through the home-path, personal-word, key, owner-quote and credit checks (the credit check
# in its "always" tier only: a launch PDF may hold the connected app's name in its set phrases). A file that cannot be opened stops it.
{
  echo "$FILES" | while IFS= read -r f; do
    [ -f "$f" ] || continue
    case "$f" in
      *.gz) if ! t=$(gzip -dc "$f" 2>/dev/null); then echo "STOP: $f could not be opened, so it was not checked for personal details or keys"; continue; fi ;;
      *.pdf) if ! command -v pdftotext >/dev/null 2>&1 || ! t=$(pdftotext -q "$f" - 2>/dev/null); then echo "STOP: $f could not be read (pdftotext), so it was not checked for personal details or keys"; continue; fi ;;
      *) continue ;;
    esac
    case "$f" in tests/*) t=$(printf '%s' "$t" | LC_ALL=C sed -E 's#/Users/(sam|dana|x)/#/#g') ;; esac
    if printf '%s' "$t" | LC_ALL=C grep -aqE "$HOMES${WORDS:+|$WORDS}|$OWN_KEYS|$OTHER_KEYS"; then echo "STOP: personal detail, local path or key inside $f"; continue; fi
    if printf '%s' "$t" | LC_ALL=C grep -aqiE "$QUOTED|$ALWAYS_ANY" || printf '%s' "$t" | LC_ALL=C grep -aqE "$ALWAYS_CASE"; then echo "STOP: a quote or a credit to a tool or model inside $f"; fi
  done
} | tee /tmp/shrugbit-publish-packed.$$ ; [ -s /tmp/shrugbit-publish-packed.$$ ] && problems=$((problems + $(wc -l < /tmp/shrugbit-publish-packed.$$))); rm -f /tmp/shrugbit-publish-packed.$$

if [ "$problems" -gt 0 ]; then echo; echo "$problems thing(s) to fix before publishing."; exit 1; fi
echo "Ready to publish: no personal details, internal notes, placeholders, secrets or quotes of a person in the published files, and the filing gate is satisfied."
