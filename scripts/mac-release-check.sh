#!/bin/sh
# What other Macs will say about a built Shrugbit, checked before it is published.
#
#   sh scripts/mac-release-check.sh build/mac/Shrugbit.app
#   sh scripts/mac-release-check.sh build/mac/Shrugbit.dmg      # the disk image, then the app inside it
#
# Every line says PASS or FAIL in plain words; the exit code is 0 only when every line passes. A check that cannot run is
# a FAIL, never a PASS. It changes nothing and its own commands send nothing: the stapled ticket is read from the file.
# The last line asks this Mac's Gatekeeper (spctl), which is the system's own judgement; for a Developer ID app with no
# ticket stapled, the system may look the ticket up online.
#
# An ad hoc build (the everyday one, which runs only on the Mac that built it) passes the signature, inside-signed,
# hardened runtime and no-debugging lines, and fails the Developer ID, timestamp, ticket and Gatekeeper lines: ad hoc
# signatures have no certificate, Apple adds no timestamp to them, and Apple notarizes only Developer ID software.
set -u
TARGET="${1:-}"
[ -n "$TARGET" ] || { echo "Usage: sh scripts/mac-release-check.sh <Shrugbit.app or Shrugbit.dmg>" >&2; exit 2; }
PASSED=0; FAILED=0
pass() { PASSED=$((PASSED + 1)); printf 'PASS  %s\n' "$*"; }
fail() { FAILED=$((FAILED + 1)); printf 'FAIL  %s\n' "$*"; }
# Apple's requirement for Developer ID Application signatures: Apple's root, its Developer ID intermediate, a Developer ID
# Application leaf. A self-made certificate that only copies the name does not meet it.
DEVID_REQ='anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists'
TMPD="$(mktemp -d "${TMPDIR:-/tmp}/shrugbit-check.XXXXXX")"
MOUNT=""
cleanup() { [ -n "$MOUNT" ] && hdiutil detach -quiet "$MOUNT" >/dev/null 2>&1; rm -rf "$TMPD"; }
trap cleanup EXIT INT TERM

# The first line of a command's output that says why, without the path in front.
why() { sed -e 's/^[^:]*: //' "$1" | grep -v '^$' | head -1; }
# Gatekeeper's verdict in words: spctl says only "rejected" for an ad hoc or unnotarized build.
gk_why() { R="$(why "$1")"; S="$(grep '^source=' "$1" | head -1 | sed 's/^source=//')"; printf '%s' "${R:-no answer}"; [ -n "$S" ] && printf ' (%s)' "$S"; [ "$R" = "rejected" ] && [ -z "$S" ] && printf ', so other Macs will refuse to open it'; return 0; }

# Who signed it, from codesign's description: "ad hoc", "Developer ID Application: ... (TEAM)", or another authority.
signer() {
  codesign -dvv "$1" >"$TMPD/desc" 2>&1 || { echo "not signed"; return; }
  if grep -q '^Signature=adhoc' "$TMPD/desc"; then echo "ad hoc"; return; fi
  A="$(grep '^Authority=' "$TMPD/desc" | head -1 | sed 's/^Authority=//')"
  echo "${A:-no certificate}"
}

developer_id() { # $1 path, $2 what it is
  S="$(signer "$1")"
  if codesign --verify --strict -R="$DEVID_REQ" "$1" >"$TMPD/req" 2>&1; then
    case "$S" in "Developer ID Application: "*) pass "$2 is signed with a Developer ID Application certificate ($S)"; return ;; esac
  fi
  case "$S" in
    "ad hoc") fail "$2 is signed with a Developer ID Application certificate: it is signed ad hoc, which only the Mac that built it accepts" ;;
    "not signed") fail "$2 is signed with a Developer ID Application certificate: it is not signed at all" ;;
    *) fail "$2 is signed with a Developer ID Application certificate: it is signed by \"$S\", which is not one" ;;
  esac
}

timestamp() { # $1 path, $2 what it is
  codesign -dvv "$1" >"$TMPD/ts" 2>&1 || { fail "$2 carries a secure timestamp from Apple: it is not signed"; return; }
  if grep -q '^Timestamp=' "$TMPD/ts"; then pass "$2 carries a secure timestamp from Apple ($(grep '^Timestamp=' "$TMPD/ts" | head -1 | sed 's/^Timestamp=//'))"
  elif grep -q '^Signature=adhoc' "$TMPD/ts"; then fail "$2 carries a secure timestamp from Apple: ad hoc signatures have none"
  else fail "$2 carries a secure timestamp from Apple: none (it was signed without --timestamp)"
  fi
}

ticket() { # $1 path, $2 what it is
  if xcrun stapler validate "$1" >"$TMPD/st" 2>&1; then pass "$2 has Apple's notarization ticket stapled to it"
  elif grep -qi 'does not have a ticket' "$TMPD/st"; then fail "$2 has Apple's notarization ticket stapled to it: there is none"
  else fail "$2 has Apple's notarization ticket stapled to it: $(why "$TMPD/st")"
  fi
}

# Every Mach-O file (programs and libraries) inside an app, found by its contents rather than its name.
machos() { find "$1" -type f -exec sh -c 'for f; do case "$(file -b "$f")" in Mach-O*) printf "%s\n" "$f";; esac; done' sh {} + 2>/dev/null; }

check_app() { # $1 app path, $2 prefix for each line
  APPP="$1"; P="$2"
  if codesign --verify --deep --strict "$APPP" >"$TMPD/v" 2>&1; then pass "${P}The app's signature is intact: no file was changed or added after signing"
  else fail "${P}The app's signature is intact: $(why "$TMPD/v")"; fi

  machos "$APPP" >"$TMPD/machos"
  TOTAL="$(grep -c . "$TMPD/machos" || true)"
  [ "$TOTAL" -gt 0 ] || { fail "${P}Every program and library inside is signed: no program was found inside"; return; }
  UNSIGNED=""; NO_RUNTIME=""; NO_TS=""; DEBUG=""; EXES=0; RUNTIME_OK=0; TS_OK=0
  while IFS= read -r f; do
    rel="${f#"$APPP"/}"
    codesign --verify --strict "$f" >/dev/null 2>&1 || UNSIGNED="$UNSIGNED $rel"
    codesign -dvv "$f" >"$TMPD/one" 2>&1 || true
    if grep -q '^Timestamp=' "$TMPD/one"; then TS_OK=$((TS_OK + 1)); else NO_TS="$NO_TS $rel"; fi
    case "$(file -b "$f")" in
      *executable*)
        EXES=$((EXES + 1))
        if grep -q '^CodeDirectory.*flags=.*runtime' "$TMPD/one"; then RUNTIME_OK=$((RUNTIME_OK + 1)); else NO_RUNTIME="$NO_RUNTIME $rel"; fi
        if codesign -d --entitlements - --xml "$f" 2>/dev/null | grep -q 'get-task-allow'; then DEBUG="$DEBUG $rel"; fi ;;
    esac
  done <"$TMPD/machos"
  if [ -z "$UNSIGNED" ]; then pass "${P}Every program and library inside is signed ($TOTAL of $TOTAL)"
  else fail "${P}Every program and library inside is signed: not signed:$UNSIGNED"; fi
  developer_id "$APPP" "${P}The app"
  if [ "$EXES" -gt 0 ] && [ -z "$NO_RUNTIME" ]; then pass "${P}The hardened runtime is on for every program inside ($RUNTIME_OK of $EXES)"
  else fail "${P}The hardened runtime is on for every program inside: off for$NO_RUNTIME"; fi
  if [ -z "$DEBUG" ]; then pass "${P}No program inside allows a debugger to attach (get-task-allow), which Apple's notary refuses"
  else fail "${P}No program inside allows a debugger to attach: get-task-allow is set on$DEBUG"; fi
  timestamp "$APPP" "${P}The app"
  if [ -n "$NO_TS" ]; then fail "${P}Every program and library inside carries a secure timestamp: $TS_OK of $TOTAL do (missing on$NO_TS)"
  else pass "${P}Every program and library inside carries a secure timestamp ($TOTAL of $TOTAL)"; fi
  ticket "$APPP" "${P}The app"
  if spctl --assess --type execute -vv "$APPP" >"$TMPD/gk" 2>&1; then pass "${P}Gatekeeper on this Mac accepts the app ($(grep '^source=' "$TMPD/gk" | sed 's/^source=//'))"
  else fail "${P}Gatekeeper on this Mac accepts the app: $(gk_why "$TMPD/gk")"; fi
}

if [ ! -e "$TARGET" ]; then fail "$TARGET exists"; echo "0 of 1 passed"; exit 1; fi
case "$TARGET" in
  *.app|*.app/)
    echo "Checking $TARGET"
    check_app "${TARGET%/}" "" ;;
  *.dmg)
    echo "Checking $TARGET"
    if codesign --verify --strict "$TARGET" >"$TMPD/v" 2>&1; then pass "The disk image's signature is intact"
    else fail "The disk image's signature is intact: $(why "$TMPD/v")"; fi
    developer_id "$TARGET" "The disk image"
    timestamp "$TARGET" "The disk image"
    ticket "$TARGET" "The disk image"
    if spctl --assess --type open --context context:primary-signature -vv "$TARGET" >"$TMPD/gk" 2>&1; then pass "Gatekeeper on this Mac accepts the disk image ($(grep '^source=' "$TMPD/gk" | sed 's/^source=//'))"
    else fail "Gatekeeper on this Mac accepts the disk image: $(gk_why "$TMPD/gk")"; fi
    MOUNT="$TMPD/mnt"; mkdir -p "$MOUNT"
    if hdiutil attach -quiet -nobrowse -readonly -noautoopen -mountpoint "$MOUNT" "$TARGET" >/dev/null 2>&1; then
      INNER="$(find "$MOUNT" -maxdepth 1 -name '*.app' -type d | head -1)"
      if [ -n "$INNER" ]; then check_app "$INNER" "Inside the disk image: "; else fail "The disk image holds an app: none found"; fi
    else
      MOUNT=""; fail "The disk image opens: hdiutil could not attach it"
    fi ;;
  *) echo "Give an .app or a .dmg (got $TARGET)" >&2; exit 2 ;;
esac
echo "$PASSED of $((PASSED + FAILED)) passed"
[ "$FAILED" -eq 0 ]
