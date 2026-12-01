#!/bin/sh
# Make the release archive that install.sh and deploy/cloud-init.yaml take, and print its SHA-256.
#   sh scripts/package-release.sh            -> build/release/shrugbit-<version>.tar.gz
# The archive holds the source, the lockfile and the deploy kit; not node_modules, builds, demo data or test results, and not
# the files that exist only for the tools that built the project (scripts/export-rules.sh). A benchmark set file loses any field
# that names the model or tool that wrote it, in the exported copy only (scripts/export-filter.mjs).
# Reproducible (2026-10-27): the same commit gives the same archive, byte for byte, on the same kind of system. Every
# entry carries the commit's time (or SOURCE_DATE_EPOCH), owner 0 and no owner names, and no extended attributes (a Mac
# adds com.apple.provenance to every file); entries are in byte order of their names; gzip stores no time. Until then two
# builds of one commit differed in every entry's time and in the gzip header (scripts/reproducible-build-check.sh).
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
. "$ROOT/scripts/export-rules.sh"
VERSION="$(node -p "require('$ROOT/package.json').version")"
EPOCH="${SOURCE_DATE_EPOCH:-$(git -C "$ROOT" log -1 --format=%ct 2>/dev/null || echo 315532800)}"
STAMP="$(node -e 'const d = new Date(Number(process.argv[1]) * 1000); const p = n => String(n).padStart(2, "0"); process.stdout.write(`${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}.${p(d.getUTCSeconds())}`)' "$EPOCH")"
# The list of tracked files comes first and must not be empty: a folder that is not a git checkout used to give an empty archive and a
# normal-looking checksum (git's failure inside a pipe is not seen by set -e).
FILES="$(mktemp)"
(cd "$ROOT" && exported_files) > "$FILES" || true
if [ ! -s "$FILES" ]; then rm -f "$FILES"; echo "release: no tracked files were found in $ROOT (is it a git checkout?). No archive was made." >&2; exit 1; fi
# A release is cut from a clean commit: a tracked file that is edited, deleted or staged-but-uncommitted stops the build, so nobody believes
# the archive holds what is on disk. SHRUGBIT_RELEASE_ALLOW_DIRTY=1 (development only) builds anyway, still from the commit, never the disk.
DIRTY="$(git -C "$ROOT" status --porcelain --untracked-files=no)" || { rm -f "$FILES"; echo "release: git status failed in $ROOT. No archive was made." >&2; exit 1; }
if [ -n "$DIRTY" ] && [ "${SHRUGBIT_RELEASE_ALLOW_DIRTY:-}" != 1 ]; then
  rm -f "$FILES"
  echo "release: the working tree has uncommitted changes to tracked files, so a release cannot be cut from it. No archive was made. Commit or discard:" >&2
  printf '%s\n' "$DIRTY" | head -10 >&2
  exit 1
fi
OUT="$ROOT/build/release"
mkdir -p "$OUT"
NAME="shrugbit-$VERSION"
ARCHIVE="$OUT/$NAME.tar.gz"
STAGE="$(mktemp -d)"
mkdir -p "$STAGE/$NAME"
# Cut from the COMMITTED tree (2026-11-28, release audit): `git archive HEAD` unpacked into a scratch folder, then the listed files taken from
# there. Not from the working tree (an edited uncommitted file used to ship edited) and with no pipe between the two tars (a pipe hid the
# first one's failure: a deleted tracked file gave an archive without it and exit 0). Any step failing stops the script (set -e).
FULL="$(mktemp -d)"
trap 'rm -rf "$STAGE" "$FULL" "$FILES"' EXIT
git -C "$ROOT" archive --format=tar -o "$FULL.tar" HEAD
tar -xf "$FULL.tar" -C "$FULL"; rm -f "$FULL.tar"
(cd "$FULL" && tar -T "$FILES" -cf "$STAGE/.pre.tar")
tar -xf "$STAGE/.pre.tar" -C "$STAGE/$NAME"; rm -f "$STAGE/.pre.tar"
rm -rf "$FULL"; rm -f "$FILES"
node "$ROOT/scripts/export-filter.mjs" "$STAGE/$NAME"
# The filter's own work is checked, never taken on its word: an author field left in a benchmark set stops the release.
# (Imported, not run as a command, so it does not depend on how the checkout's path is spelled.)
node --input-type=module -e 'const { leftoverAuthorFields } = await import(process.argv[1]); const left = leftoverAuthorFields(process.argv[2]); if (left.length) { console.error("release: the filter left author fields in the exported copy: " + left.join("; ")); process.exit(1); }' "file://$ROOT/scripts/export-filter.mjs" "$STAGE/$NAME" || { rm -rf "$STAGE"; exit 1; }
find "$STAGE/$NAME" -exec env TZ=UTC touch -h -t "$STAMP" {} +
(cd "$STAGE" && find "$NAME" -print | LC_ALL=C sort > "$STAGE/.list")
if tar --version 2>/dev/null | grep -q 'GNU tar'; then
  (cd "$STAGE" && tar --format=ustar --no-recursion --owner=0 --group=0 --numeric-owner -cf "$STAGE/.tar" -T "$STAGE/.list")
else
  (cd "$STAGE" && COPYFILE_DISABLE=1 tar --format=ustar -n --uid 0 --gid 0 --uname '' --gname '' --no-xattrs --no-mac-metadata --no-acls --no-fflags -cf "$STAGE/.tar" -T "$STAGE/.list")
fi
# Written beside the final name and renamed into place: a reader never sees half an archive, even while a second build runs.
gzip -n -9 -c "$STAGE/.tar" > "$ARCHIVE.part.$$"
mv -f "$ARCHIVE.part.$$" "$ARCHIVE"
rm -rf "$STAGE"
SHA="$( (shasum -a 256 "$ARCHIVE" 2>/dev/null || sha256sum "$ARCHIVE") | cut -d' ' -f1)"
echo "$SHA  $NAME.tar.gz" > "$ARCHIVE.sha256"
echo "Release: $ARCHIVE ($(du -h "$ARCHIVE" | cut -f1))"
echo "SHA-256: $SHA"
