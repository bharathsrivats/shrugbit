#!/bin/sh
# Build Shrugbit.app: a menu-bar app with its own Node.js and the compiled Shrugbit inside, so nothing has to be installed.
#
#   sh scripts/build-mac-app.sh              # build/mac/Shrugbit.app, signed ad hoc (runs on this Mac only)
#   sh scripts/build-mac-app.sh --dmg        # also build/mac/Shrugbit.dmg
#   sh scripts/build-mac-app.sh --release    # for other people's Macs: signed with your Developer ID, notarized by Apple,
#                                            # the ticket stapled to the app and the disk image, then every line of
#                                            # scripts/mac-release-check.sh must say PASS
#
# --release needs two things made once (docs/MAC-SIGNING.md has the steps): a "Developer ID Application" certificate in
# this Mac's keychain, and a notary profile saved with `xcrun notarytool store-credentials shrugbit ...`. It uses the only
# Developer ID Application certificate in the keychain (set SIGN_IDENTITY if there are several) and the profile "shrugbit"
# (set NOTARY_PROFILE for another name). SIGN_IDENTITY and NOTARY_PROFILE with --dmg, the older way to ask, mean --release.
#
# Every build, ad hoc too, is signed with the hardened runtime, so what runs here behaves as it will on other Macs. Only
# Node gets entitlements, only the ones measured to be needed (step 6); the menu-bar program and the SQLite module get
# none. Ad hoc builds never ask Apple's timestamp server (--timestamp=none); Developer ID builds always do.
# A build whose Node cannot start, load SQLite, compile JavaScript or WebAssembly under those rules stops, as does a
# notarization Apple did not accept. Nothing here is downloaded: npm runs offline. Before anything is signed, the Node and the SQLite
# module that go into the app must match packaging/node-sha256.txt and packaging/native-sha256.txt.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/build/mac"
APP="$OUT/Shrugbit.app"
DMG=0
RELEASE=0
for a in "$@"; do
  case "$a" in
    --dmg) DMG=1 ;;
    --release) RELEASE=1; DMG=1 ;;
    *) echo "Unknown option: $a (use --dmg or --release)" >&2; exit 2 ;;
  esac
done
fail() { echo "STOP: $*" >&2; exit 1; }
[ -n "${SIGN_IDENTITY:-}" ] && [ -n "${NOTARY_PROFILE:-}" ] && [ "$DMG" = 1 ] && RELEASE=1

# Who signs. A release refuses to start without a Developer ID Application certificate, before anything is built.
ID="-"
if [ "$RELEASE" = 1 ] && [ -z "${SIGN_IDENTITY:-}" ]; then
  FOUND="$(security find-identity -v -p codesigning 2>/dev/null | grep '"Developer ID Application: ' || true)"
  COUNT="$(printf '%s' "$FOUND" | grep -c . || true)"
  [ "$COUNT" = 1 ] || fail "a release needs exactly one \"Developer ID Application\" certificate in this Mac's keychain; found $COUNT. Make one as docs/MAC-SIGNING.md says, or set SIGN_IDENTITY to the one to use."
  SIGN_IDENTITY="$(printf '%s' "$FOUND" | sed 's/.*"\(Developer ID Application: .*\)"/\1/')"
fi
if [ -n "${SIGN_IDENTITY:-}" ]; then
  case "$SIGN_IDENTITY" in "Developer ID Application: "*) ;; *) [ "$RELEASE" = 1 ] && fail "SIGN_IDENTITY must be a \"Developer ID Application: ...\" certificate for a release (other Macs refuse anything else)." ;; esac
  ID="$SIGN_IDENTITY"
fi
[ "$RELEASE" = 1 ] && NOTARY_PROFILE="${NOTARY_PROFILE:-shrugbit}"

NODE_BIN="${SHRUGBIT_NODE:-$(node -p 'process.execPath')}"
VERSION="$(node -p "require('$ROOT/package.json').version")"
ARCH="$(file "$NODE_BIN" | grep -q arm64 && echo arm64 || echo x86_64)"

echo "1/9 Compiling Shrugbit"
(cd "$ROOT" && npm run build --silent)

echo "2/9 Laying out the app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/app"
cp "$NODE_BIN" "$APP/Contents/Resources/node"
cp -R "$ROOT/dist" "$APP/Contents/Resources/app/dist"
cp "$ROOT/package.json" "$ROOT/package-lock.json" "$APP/Contents/Resources/app/"
# The real folder, never a link to it: a checkout whose node_modules is a link (a git worktree sharing another checkout's
# packages) would otherwise put the link in the app, and the prune below would delete the development tools of the
# checkout it points to.
NM_REAL="$(cd "$ROOT/node_modules" && pwd -P)" || fail "no node_modules: run npm ci first"
cp -R "$NM_REAL" "$APP/Contents/Resources/app/node_modules"
[ -d "$APP/Contents/Resources/app/node_modules" ] && [ ! -L "$APP/Contents/Resources/app/node_modules" ] || fail "node_modules in the app is not a folder of its own; nothing was pruned"
# Only what runs: development tools are removed (offline; nothing is downloaded).
(cd "$APP/Contents/Resources/app" && npm prune --omit=dev --ignore-scripts --no-audit --no-fund --offline --silent)

# What gets signed is checked first (2026-11-28, release audit): the app's copy of Node must be one pinned in packaging/node-sha256.txt, and
# its copy of the SQLite module (loaded into the process that holds the open vault) must have the SHA-256 recorded for it in
# packaging/native-sha256.txt, the same table install.sh uses. A missing table, a missing line or another file stops the build before
# anything is signed, and the half-made app is removed. Node is hashed before it is ever run from the app.
refuse() { rm -rf "$APP"; fail "$*"; }
sha_of() { shasum -a 256 "$1" | cut -d' ' -f1; }
NODE_TABLE="$ROOT/packaging/node-sha256.txt"
NATIVE_TABLE="$ROOT/packaging/native-sha256.txt"
[ -f "$NODE_TABLE" ] && [ -f "$NATIVE_TABLE" ] || refuse "packaging/node-sha256.txt or packaging/native-sha256.txt is missing, so what goes into the app cannot be checked."
NODE_GOT="$(sha_of "$APP/Contents/Resources/node")"
awk -v a="$ARCH" -v s="$NODE_GOT" '!/^#/ && NF == 3 && $2 == a && $3 == s && length($3) == 64 { found = 1 } END { exit !found }' "$NODE_TABLE" || refuse "the Node at $NODE_BIN is not one pinned in packaging/node-sha256.txt for $ARCH (its SHA-256 is $NODE_GOT). Use the pinned Node (SHRUGBIT_NODE), or add its line after checking where it came from."
NATIVE_BIN="$APP/Contents/Resources/app/node_modules/better-sqlite3/build/Release/better_sqlite3.node"
[ -f "$NATIVE_BIN" ] || refuse "the SQLite module is not in node_modules, so there is nothing to check: run sh install.sh or npm ci first."
NATIVE_KEY="$(cd "$APP/Contents/Resources/app" && "$APP/Contents/Resources/node" -p '[require("./node_modules/better-sqlite3/package.json").version, process.platform, process.arch, process.versions.modules].join(" ")')" || refuse "could not tell which SQLite module the app needs."
NATIVE_WANT="$(awk -v k="$NATIVE_KEY" '!/^#/ && NF == 5 && ($1 " " $2 " " $3 " " $4) == k && length($5) == 64 { print $5; exit }' "$NATIVE_TABLE")"
[ -n "$NATIVE_WANT" ] || refuse "packaging/native-sha256.txt has no line for this SQLite module ($NATIVE_KEY)."
NATIVE_GOT="$(sha_of "$NATIVE_BIN")"
[ "$NATIVE_GOT" = "$NATIVE_WANT" ] || refuse "the SQLite module in node_modules is not the recorded one (its SHA-256 is $NATIVE_GOT; recorded for $NATIVE_KEY: $NATIVE_WANT). Nothing was signed."
echo "   Node and the SQLite module match their recorded checksums"

echo "3/9 Compiling the menu-bar app"
swiftc -swift-version 5 -O -o "$APP/Contents/MacOS/Shrugbit" "$ROOT/mac/ShrugbitApp.swift" -framework AppKit
# The Touch ID helper sits beside the app's own Node (src/secure/touchid.ts looks there).
swiftc -swift-version 5 -O -o "$APP/Contents/Resources/shrugbit-touchid" "$ROOT/mac/shrugbit-touchid.swift"

echo "4/9 Drawing the icon"
ICONSET="$OUT/AppIcon.iconset"
rm -rf "$ICONSET"
swift "$ROOT/mac/make-icon.swift" "$ICONSET" >/dev/null
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/AppIcon.icns"
rm -rf "$ICONSET"

echo "5/9 Writing Info.plist"
cat > "$APP/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Shrugbit</string>
  <key>CFBundleDisplayName</key><string>Shrugbit</string>
  <key>CFBundleIdentifier</key><string>app.shrugbit.vault</string>
  <key>CFBundleExecutable</key><string>Shrugbit</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>$VERSION</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSUIElement</key><true/>
  <key>NSHumanReadableCopyright</key><string>Runs on this Mac. Nothing leaves it unless you grant it.</string>
</dict>
</plist>
EOF

echo "6/9 Signing ($([ "$ID" = "-" ] && echo "ad hoc, this Mac only" || echo "$ID"), hardened runtime)"
# Node's entitlements, measured 2026-10-27 by re-signing copies of this app each way and running Node, SQLite, compiled
# JavaScript, WebAssembly and the whole menu-bar journey (docs/MAC-SIGNING.md, "Why these entitlements"):
#  - allow-jit: needed. Without it Node stops before running a line. allow-unsigned-executable-memory also starts it, but
#    it allows any unsigned executable memory; allow-jit allows only the memory V8 maps for compiled code, so it is the one.
#  - allow-unsigned-executable-memory: not needed once allow-jit is there (everything above passed without it).
#  - disable-library-validation: needed ad hoc only. An ad hoc signature has no team, so the hardened runtime refuses to
#    load the SQLite module into Node ("different Team IDs"). With a Developer ID, the module is signed by the same team as
#    Node, which library validation allows, so a release goes without it; step 7 proves it before anything is notarized.
#    MAC_DISABLE_LIBRARY_VALIDATION=1 puts it back for a Developer ID build, should step 7 ever say otherwise.
NODE_ENT="$OUT/node.entitlements.plist"
LV=""
if [ "$ID" = "-" ] || [ "${MAC_DISABLE_LIBRARY_VALIDATION:-}" = 1 ]; then LV='  <key>com.apple.security.cs.disable-library-validation</key><true/>'; fi
cat > "$NODE_ENT" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>com.apple.security.cs.allow-jit</key><true/>
$LV
</dict>
</plist>
EOF
if [ "$ID" = "-" ]; then TS="--timestamp=none"; else TS="--timestamp"; fi
# Every Mach-O file under Resources/app (the SQLite module and anything else a package brought), found by its contents.
machos() { find "$APP/Contents/Resources/app" -type f -exec sh -c 'for f; do case "$(file -b "$f")" in Mach-O*) printf "%s\n" "$f";; esac; done' sh {} +; }
# Inside out: native modules, then Node, then the app itself (its program and the seal over every file).
machos | while IFS= read -r f; do codesign --force --options runtime $TS --sign "$ID" "$f"; done
codesign --force --options runtime $TS --sign "$ID" "$APP/Contents/Resources/shrugbit-touchid"
codesign --force --options runtime $TS --entitlements "$NODE_ENT" --sign "$ID" "$APP/Contents/Resources/node"
codesign --force --options runtime $TS --sign "$ID" "$APP"
codesign --verify --deep --strict "$APP"
echo "   signature verified"

echo "7/9 Checking that it runs under these rules"
GOT="$(cd "$APP/Contents/Resources/app" && "$APP/Contents/Resources/node" dist/index.js --version)" || fail "the app's Node could not run Shrugbit"
[ "$GOT" = "$VERSION" ] || fail "the app's Shrugbit says version $GOT, not $VERSION"
(cd "$APP/Contents/Resources/app" && "$APP/Contents/Resources/node" -e '
const Database = require("better-sqlite3");
const row = new Database(":memory:").prepare("select sqlite_version() as v, 6 * 7 as x").get();
if (row.x !== 42) throw new Error("SQLite answered " + row.x);
let s = 0; const f = i => (i * 31) ^ (i >>> 3);
for (let i = 0; i < 2e7; i++) s = (s + f(i)) | 0;
const wasm = new Uint8Array([0,97,115,109,1,0,0,0,1,7,1,96,2,127,127,1,127,3,2,1,0,7,7,1,3,97,100,100,0,0,10,9,1,7,0,32,0,32,1,106,11]);
if (new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports.add(2, 40) !== 42) throw new Error("WebAssembly answered wrong");
console.log("   Node " + process.version + ", SQLite " + row.v + ", compiled JavaScript and WebAssembly: all run");
') || fail "the app's Node could not load SQLite or compile code under the hardened runtime$([ "$ID" != "-" ] && [ "${MAC_DISABLE_LIBRARY_VALIDATION:-}" != 1 ] && echo " (if the message above says \"different Team IDs\", run again with MAC_DISABLE_LIBRARY_VALIDATION=1 and tell the maintainers)")"

echo "8/9 Bill of materials"
rm -f "$OUT/Shrugbit.sbom.cdx.json"
node "$ROOT/scripts/sbom.mjs" --runtime "$APP/Contents/Resources/node" --installed "$APP/Contents/Resources/app" --out "$OUT/Shrugbit.sbom.cdx.json" || fail "the bill of materials does not match what is inside the app"
[ -s "$OUT/Shrugbit.sbom.cdx.json" ] || fail "no bill of materials was written"

# Apple's notary service: submit, wait, and accept only the status "Accepted" (the tool's own exit code is not trusted).
notarize() {
  RESULT="$(xcrun notarytool submit "$1" --keychain-profile "$NOTARY_PROFILE" --wait --output-format json)" || fail "the notary service could not take $(basename "$1"): check the profile \"$NOTARY_PROFILE\" (docs/MAC-SIGNING.md, step 3)"
  FIELD() { printf '%s' "$RESULT" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const a=s.indexOf("{"),b=s.lastIndexOf("}");let v="";try{v=String(JSON.parse(s.slice(a,b+1))[process.argv[1]]??"")}catch{}process.stdout.write(v)})' "$1"; }
  STATUS="$(FIELD status)"; SUBMISSION="$(FIELD id)"
  if [ "$STATUS" != "Accepted" ]; then
    echo "Apple did not accept $(basename "$1") (status: ${STATUS:-not readable}). Apple's log:" >&2
    [ -n "$SUBMISSION" ] && xcrun notarytool log "$SUBMISSION" --keychain-profile "$NOTARY_PROFILE" >&2 || true
    fail "notarization of $(basename "$1") was not accepted"
  fi
  echo "   Apple accepted $(basename "$1") (submission $SUBMISSION)"
}

echo "9/9 Packaging"
if [ "$RELEASE" = 1 ]; then
  ZIP="$OUT/Shrugbit-for-notary.zip"
  rm -f "$ZIP"
  ditto -c -k --keepParent "$APP" "$ZIP"
  notarize "$ZIP"
  rm -f "$ZIP"
  xcrun stapler staple "$APP" >/dev/null || fail "the ticket could not be stapled to the app"
fi
if [ "$DMG" = 1 ]; then
  rm -f "$OUT/Shrugbit.dmg"
  STAGE="$OUT/dmg"; rm -rf "$STAGE"; mkdir -p "$STAGE"
  cp -R "$APP" "$STAGE/"
  ln -s /Applications "$STAGE/Applications"
  hdiutil create -quiet -volname "Shrugbit" -srcfolder "$STAGE" -ov -format UDZO "$OUT/Shrugbit.dmg"
  rm -rf "$STAGE"
  [ "$ID" != "-" ] && codesign --force $TS --sign "$ID" "$OUT/Shrugbit.dmg"
  if [ "$RELEASE" = 1 ]; then
    notarize "$OUT/Shrugbit.dmg"
    xcrun stapler staple "$OUT/Shrugbit.dmg" >/dev/null || fail "the ticket could not be stapled to the disk image"
  fi
  echo "   $OUT/Shrugbit.dmg ($(du -h "$OUT/Shrugbit.dmg" | cut -f1))"
fi
echo "Built $APP ($(du -sh "$APP" | cut -f1), $ARCH, version $VERSION)"
if [ "$RELEASE" = 1 ]; then
  echo "Checking what other Macs will see"
  sh "$ROOT/scripts/mac-release-check.sh" "$APP" || fail "the app did not pass every check above"
  sh "$ROOT/scripts/mac-release-check.sh" "$OUT/Shrugbit.dmg" || fail "the disk image did not pass every check above"
  echo "Ready for other Macs: $OUT/Shrugbit.dmg (with its bill of materials, $OUT/Shrugbit.sbom.cdx.json)"
else
  echo "Signed ad hoc: it runs on this Mac only. What other Macs would say: sh scripts/mac-release-check.sh $APP"
fi
