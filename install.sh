#!/bin/sh
# Install Shrugbit on this computer (macOS or Linux) and make a double-click launcher.
#
# What it does, in order, and nothing else: checks for Node.js 20.19 or newer; takes the Shrugbit folder from a release archive
# (a local file, or a URL whose SHA-256 you pass, so a tampered download is refused) or from the folder next to this script (when
# that folder is the install folder, or sits inside it, it is built where it is and nothing is copied); installs its dependencies;
# builds it; on a Mac with the Xcode command line tools, builds the Touch ID helper; writes three small files in the install folder
# (the launcher "Start Shrugbit.command", the demo launcher "Start Shrugbit demo.command" and the command "bin/shrugbit"); runs
# "shrugbit doctor" and shows the report. It never asks for a password, never changes your PATH or shell files, never touches
# other folders, and reads the internet only for the packages in package-lock.json, for a download you asked for, and for the
# SQLite module's prebuilt file, which is kept only when its SHA-256 is the one in packaging/native-sha256.txt (a computer with
# no line there builds that module from its source, with the prebuilt download switched off; that build reads Node's header
# files from nodejs.org).
#
# Usage:
#   sh install.sh                                    # from the folder this script is in (a checkout)
#   sh install.sh --from shrugbit-VERSION.tar.gz          # from a local archive
#   sh install.sh --from https://.../shrugbit-VERSION.tar.gz --sha256 <64 hex characters>
#   SHRUGBIT_INSTALL_DIR=/path/to/dir sh install.sh     # somewhere other than ~/Shrugbit
set -eu

say() { printf '%s\n' "$*"; }
TMP=""; LOCK=""; NEW=""
# Whatever ends the run: the temporary folder, a half-built new folder (never the working install) and the lock are removed.
cleanup() {
  if [ -n "$TMP" ]; then rm -rf "$TMP"; TMP=""; fi
  if [ -n "$NEW" ]; then rm -rf "$NEW"; NEW=""; fi
  if [ -n "$LOCK" ]; then rm -rf "$LOCK"; LOCK=""; fi
}
# A refusal removes the temporary folder it made (an archive that was not verified must not stay behind).
die() { printf 'install: %s\n' "$*" >&2; cleanup; exit 1; }

trap cleanup EXIT   # also on a failed download, unpack or build
trap 'exit 1' HUP INT TERM
FROM=""; SHA=""
while [ $# -gt 0 ]; do
  case "$1" in
    --from) FROM="$2"; shift 2 ;;
    --sha256) SHA="$2"; shift 2 ;;
    -h|--help) sed -n '2,18p' "$0"; exit 0 ;;
    *) die "unknown option: $1" ;;
  esac
done

DEST="${SHRUGBIT_INSTALL_DIR:-$HOME/Shrugbit}"
HERE="$(cd "$(dirname "$0")" && pwd)"

# Is folder $1 the same folder as $2, or inside it? Compared by identity (-ef), not by spelling: on a Mac the disk ignores capital
# letters, so ~/shrugbit and ~/Shrugbit are one folder, and a copy of one into the other would never end. $1 need not exist yet.
same_or_inside() {
  _d="$1"
  while :; do
    [ "$_d" -ef "$2" ] && return 0
    _p="$(dirname "$_d")"
    [ "$_p" = "$_d" ] && return 1
    _d="$_p"
  done
}

# 1. Node.js 20.19 or newer (the packages Shrugbit uses need 20.19; Touch ID needs 20.11).
NODE=""
for c in "$(command -v node 2>/dev/null || true)" "$HOME/.local/bin/node" /opt/homebrew/bin/node /usr/local/bin/node; do
  [ -n "$c" ] && [ -x "$c" ] && { NODE="$c"; break; }
done
[ -n "$NODE" ] || die "Node.js was not found. Install it from https://nodejs.org (version 20.19 or newer), then run this again."
NODE_VER="$("$NODE" -p 'process.versions.node' 2>/dev/null || true)"
case "$NODE_VER" in [0-9]*.[0-9]*) ;; *) NODE_VER="0.0.0" ;; esac
NODE_MAJOR="${NODE_VER%%.*}"; NODE_MINOR="${NODE_VER#*.}"; NODE_MINOR="${NODE_MINOR%%.*}"
{ [ "$NODE_MAJOR" -gt 20 ] || { [ "$NODE_MAJOR" -eq 20 ] && [ "$NODE_MINOR" -ge 19 ]; }; } || die "Node.js v$NODE_VER is too old; Shrugbit needs 20.19 or newer. Install the current version from https://nodejs.org, then run this again."
export PATH="$(dirname "$NODE"):$PATH"

# 2. The Shrugbit folder: from an archive (verified) or from the folder next to this script.
# The install folder is made only after every check has passed, so a refused install leaves nothing behind.
make_dest() {
  mkdir -p "$DEST"
  DEST="$(cd "$DEST" && pwd)"
  APP="$DEST/shrugbit"   # the folder Shrugbit ends up in; with a checkout that is the install folder itself, it is the checkout
  # One install at a time in one folder: mkdir either makes the lock or fails, so two runs cannot share the new folder.
  mkdir "$DEST/.install.lock" 2>/dev/null || die "another install is already running in $DEST, so this one stops and changes nothing. Wait for it to finish; if none is running (it was cut off), remove the folder $DEST/.install.lock and run this again."
  LOCK="$DEST/.install.lock"
}
# A new copy is unpacked and built in its own folder; the working install is replaced only after every step succeeded.
make_new() {
  NEW="$DEST/shrugbit.new"
  rm -rf "$NEW"; mkdir -p "$NEW"
  BUILD="$NEW"
}
if [ -n "$FROM" ]; then
  TMP="$(mktemp -d)"
  ARCHIVE="$TMP/shrugbit.tar.gz"
  case "$FROM" in
    http://*|https://*)
      [ -n "$SHA" ] || die "a download needs --sha256 <checksum from the release page>, so a changed file is refused"
      say "Downloading $FROM"
      curl -fsSL --proto '=https' --tlsv1.2 -o "$ARCHIVE" "$FROM" ;;
    *) [ -f "$FROM" ] || die "the archive file was not found: $FROM. Check the name and the folder, then run this again; nothing was installed."
       cp "$FROM" "$ARCHIVE" || die "the archive file $FROM could not be read; nothing was installed." ;;
  esac
  if [ -n "$SHA" ]; then
    GOT="$( (shasum -a 256 "$ARCHIVE" 2>/dev/null || sha256sum "$ARCHIVE") | cut -d' ' -f1)"
    [ "$GOT" = "$SHA" ] || die "checksum mismatch: expected $SHA, got $GOT. The file is not the release it claims to be; nothing was installed."
    say "Checksum verified."
  fi
  make_dest
  # The archive holds one top-level folder; its contents become $DEST/shrugbit.
  make_new
  tar -xzf "$ARCHIVE" -C "$NEW" --strip-components=1 || die "the archive could not be unpacked; nothing was changed."
  rm -rf "$TMP"; TMP=""
elif [ -f "$HERE/package.json" ] && grep -q '"name": "shrugbit"' "$HERE/package.json"; then
  make_dest
  if same_or_inside "$DEST/shrugbit" "$HERE" || same_or_inside "$HERE" "$DEST/shrugbit"; then
    # The folder to build is, or holds, or sits inside the one to build into: a copy would run into itself, or delete its own source.
    APP="$HERE"; BUILD="$HERE"
    say "This folder is the install folder (or is inside it), so Shrugbit is built where it is and nothing is copied."
  else
    say "Copying Shrugbit from $HERE"
    if same_or_inside "$HERE" "$DEST/shrugbit.new"; then die "this folder is the one the installer builds in ($DEST/shrugbit.new); run install.sh from another copy. Nothing was changed."; fi
    make_new
    # Two steps with a file between them, not a pipe: a failure of the first tar must stop the install.
    TMP="$(mktemp -d)"
    (cd "$HERE" && tar -cf "$TMP/copy.tar" --exclude node_modules --exclude dist --exclude .demo --exclude '.shrugbit*' .) || die "this folder could not be copied; nothing was changed."
    tar -xf "$TMP/copy.tar" -C "$NEW" || die "this folder could not be copied; nothing was changed."
    rm -rf "$TMP"; TMP=""
  fi
else
  die "no Shrugbit folder next to this script and no --from archive"
fi

# 3. Dependencies and build. npm installs only what package-lock.json names, with every package's install script switched off.
# Then exactly one package script runs, on purpose: better-sqlite3's install step ("prebuild-install || node-gyp rebuild"), which
# fetches the SQLite module's prebuilt file from the package's GitHub release, or else builds it from source. That file is loaded
# into the process that holds the open vault, and prebuild-install checks no checksum, so its result is checked here:
#   - this computer has a line in packaging/native-sha256.txt (package version, platform, processor, Node ABI): the file is kept
#     only when its SHA-256 is the recorded one; any other file is deleted and the install stops;
#   - it has no line: the module is built from its source here, with the download switched off.
# Settings from the environment that would move where the file comes from (a download host or mirror, a download address, a folder
# of prebuilt files, another platform or Node) are dropped for this step.
cd "$BUILD"
say "Installing dependencies (this reads the internet once, for the packages in package-lock.json)"
if [ -f package-lock.json ]; then npm ci --ignore-scripts --no-audit --no-fund --silent; else npm install --ignore-scripts --no-audit --no-fund --silent; fi
NATIVE_TABLE="packaging/native-sha256.txt"
NATIVE_BIN="node_modules/better-sqlite3/build/Release/better_sqlite3.node"
[ -f "$NATIVE_TABLE" ] || die "the list of accepted SQLite module checksums ($NATIVE_TABLE) is missing from this copy of Shrugbit, so the module cannot be checked; nothing was started. Take Shrugbit again from its release, then run this again."
# Which line applies: the same expression as packaging/homebrew/shrugbit.rb and the table's own header (tests/distribution-files.test.ts).
NATIVE_KEY="$("$NODE" -p 'let v; try { v = require("./node_modules/better-sqlite3/package.json").version } catch { v = require("./package-lock.json").packages["node_modules/better-sqlite3"].version }; [v, process.platform === "linux" && !process.report.getReport().header.glibcVersionRuntime ? "linuxmusl" : process.platform, process.arch, process.versions.modules].join(" ")' 2>/dev/null || true)"
case "$NATIVE_KEY" in [0-9]*' '[a-z]*' '[a-z0-9]*' '[0-9]*) ;; *) die "could not tell which SQLite module this computer needs, so none was taken; nothing was started." ;; esac
NATIVE_WANT="$(awk -v k="$NATIVE_KEY" '!/^#/ && NF == 5 && ($1 " " $2 " " $3 " " $4) == k && $5 ~ /^[0-9a-f]+$/ && length($5) == 64 { print $5; exit }' "$NATIVE_TABLE")"
# Every variable npm or prebuild-install would read to move the download, in any capital letters, removed from this step's environment.
NATIVE_DROP=""
for _n in $(env | sed -n 's/^\([A-Za-z_][A-Za-z0-9_-]*\)=.*/\1/p' | grep -i -E '^(npm_config_.*(binary_host|mirror|download|prebuild|build_from_source)|npm_config_(platform|arch|target|runtime|libc|disturl|nodedir)$|prebuild-install_|prebuild_install_|libc$)' || true); do
  NATIVE_DROP="$NATIVE_DROP -u $_n"
done
rm -f "$NATIVE_BIN"
if [ -n "$NATIVE_WANT" ]; then
  # shellcheck disable=SC2086
  env $NATIVE_DROP npm rebuild better-sqlite3 --silent 2>/dev/null || env $NATIVE_DROP npm rebuild better-sqlite3 || true
  [ -f "$NATIVE_BIN" ] || die "the SQLite module could not be fetched (no file arrived), so nothing was started. Check the internet connection, then run this again."
  NATIVE_GOT="$( (shasum -a 256 "$NATIVE_BIN" 2>/dev/null || sha256sum "$NATIVE_BIN") | cut -d' ' -f1)"
  if [ "$NATIVE_GOT" != "$NATIVE_WANT" ]; then
    rm -f "$NATIVE_BIN"
    die "the SQLite module this computer received is not the one Shrugbit accepts (its SHA-256 is $NATIVE_GOT; the one recorded for $NATIVE_KEY in $NATIVE_TABLE is $NATIVE_WANT). It was deleted and nothing was started. If you set a download mirror for it (for example in .npmrc), remove that, then run this again."
  fi
  say "The SQLite module matches its recorded checksum."
else
  say "No recorded checksum for this computer's SQLite module ($NATIVE_KEY), so it is built here from its source, with the download switched off."
  # shellcheck disable=SC2086
  env $NATIVE_DROP npm_config_build_from_source=true npm_config_better_sqlite3_binary_host=https://source-build-only.invalid \
    npm rebuild better-sqlite3 || die "the SQLite module could not be built from its source here (it needs a C++ compiler and Python: on a Mac, xcode-select --install; on Linux, the build-essential and python3 packages), so nothing was started. Install those, then run this again."
  [ -f "$NATIVE_BIN" ] || die "the SQLite module was not built (no file was made), so nothing was started."
fi
say "Building"
npm run build --silent

# Touch ID (a Mac only): the helper is built here from its source when the Xcode command line tools are present, into build/mac/, where
# src/secure/touchid.ts looks for it. Without it the vault still opens, with the passphrase; this says so in one sentence.
if [ "$(uname)" = Darwin ]; then
  if xcode-select -p >/dev/null 2>&1 && command -v swiftc >/dev/null 2>&1 && [ -f mac/shrugbit-touchid.swift ]; then
    mkdir -p build/mac
    if swiftc -swift-version 5 -O -o build/mac/shrugbit-touchid mac/shrugbit-touchid.swift >/dev/null 2>&1; then
      say "Touch ID: its helper is built, so the vault can open with your finger."
    else
      rm -f build/mac/shrugbit-touchid
      say "Touch ID: its helper could not be built here, so the vault opens with your passphrase."
    fi
  else
    say "Touch ID needs the Xcode command line tools, which this Mac does not have, so the vault opens with your passphrase (xcode-select --install adds them; then run sh install.sh again)."
  fi
fi

# The swap: only now, with everything installed and built, does the new folder take the working install's place. The old one is moved
# aside first and put back if the move fails.
if [ -n "$NEW" ]; then
  cd "$DEST"
  rm -rf "$DEST/shrugbit.old"
  if [ -e "$APP" ]; then mv "$APP" "$DEST/shrugbit.old" || die "the old install could not be moved aside; it is unchanged."; fi
  if ! mv "$NEW" "$APP"; then
    [ -e "$DEST/shrugbit.old" ] && mv "$DEST/shrugbit.old" "$APP"
    die "the new install could not be put in place; the old one is back."
  fi
  NEW=""
  rm -rf "$DEST/shrugbit.old"
fi
cd "$APP"

# 4. The launchers: files to double-click (macOS) or run (Linux), and the command, all in the install folder. Nothing outside it is
# written: your PATH and shell files are left alone.
LAUNCH="$DEST/Start Shrugbit.command"
cat > "$LAUNCH" <<EOF
#!/bin/sh
# Double-click to start Shrugbit on this computer. To stop it, close this window.
export PATH="$(dirname "$NODE"):\$PATH"
cd "$APP" || exit 1
PORT="\${SHRUGBIT_PORT:-3456}"
# Where this Node has the flag, no signal from another program can open a debugger into a process holding an open vault.
NODE_HARDEN="\$(node -p 'const [a, b] = process.versions.node.split(".").map(Number); a > 23 || (a === 23 && b >= 7) || (a === 22 && b >= 14) ? "--disable-sigusr1" : ""')"
# The browser needs this computer's key once, so open the link that carries it, never the bare address:
# the bare address shows "not let in".
show() { LINK="\$(node dist/index.js open "\$PORT" --print 2>/dev/null | tail -1)"; case "\$LINK" in http://localhost:*) ;; *) LINK="http://localhost:\$PORT/";; esac; command -v open >/dev/null && open "\$LINK" || echo "Open \$LINK in your browser"; }
if curl -s --max-time 2 "http://localhost:\$PORT/" | grep -q Shrugbit; then echo "Shrugbit is already running on port \$PORT."; show; exit 0; fi
node dist/index.js doctor "\$PORT" || { echo; echo "Fix the lines marked STOP, then double-click again. Press Return to close."; read -r _; exit 1; }
( for _ in \$(seq 1 40); do sleep 0.5; curl -s -o /dev/null --max-time 1 "http://localhost:\$PORT/" && { show; break; }; done ) &
exec node \$NODE_HARDEN dist/index.js serve "\$PORT"
EOF
chmod +x "$LAUNCH"

# The demo launcher, in the same folder: it starts the demo from the built folder wherever that is (a checkout that was built where
# it is, or the copy in $DEST/shrugbit). A checkout that is the install folder already holds a file of that name, which is left alone.
DEMO="$DEST/Start Shrugbit demo.command"
if ! [ "$DEST" -ef "$APP" ]; then
  cat > "$DEMO" <<EOF
#!/bin/sh
# Double-click to try the Shrugbit demo: a simulated person and four simulated apps, on this computer only.
export PATH="$(dirname "$NODE"):\$PATH"
exec sh "$APP/Start Shrugbit demo.command" "\$@"
EOF
  chmod +x "$DEMO"
fi

# The command: "$DEST/bin/shrugbit <command>", from any folder. It runs this install with the Node that installed it.
mkdir -p "$DEST/bin"
CMD="$DEST/bin/shrugbit"
cat > "$CMD" <<EOF
#!/bin/sh
exec "$NODE" "$APP/dist/index.js" "\$@"
EOF
chmod +x "$CMD"

say ""
say "Installed to $APP"
say "To see the demo, double-click: $DEMO"
say "To start Shrugbit every day, double-click: $LAUNCH"
say "To type a command (for example: shrugbit demo), use: $CMD"
say ""
node dist/index.js doctor || true
