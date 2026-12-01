# Signing the Mac app for other people's Macs

**Date:** 2026-10-27. **For:** the maintainer, once the Apple Developer account exists. **Status:** the pipeline is built and tested with stand-ins for Apple's tools; it has not yet run against Apple, because no account exists yet (nothing in this work contacted Apple).

Today `sh scripts/build-mac-app.sh` makes an app signed "ad hoc": it runs on the Mac that built it and nowhere else. Another Mac's Gatekeeper refuses it, because it is not signed by an identified developer and Apple has not checked it. Four steps fix that. Steps 1 to 3 happen once; step 4 is the one command for every release.

## 1. Enrol in the Apple Developer Program

Go to [developer.apple.com/programs/enroll](https://developer.apple.com/programs/enroll/), sign in with the Apple ID that will own the account, and enrol. Apple lists the yearly fee on that page.

An individual enrolment shows the person's legal name in the app's signature, while an organization enrolment shows the organization's name and needs a legal entity and a D-U-N-S number.

Apple reviews the enrolment; it can take a day or more. The steps below need it to be active.

## 2. Make the "Developer ID Application" certificate

This certificate is what other Macs recognise. Only the account holder can make one.

1. On this Mac, open **Keychain Access**. From its menu choose **Keychain Access > Certificate Assistant > Request a Certificate From a Certificate Authority**. Type the account's email address, choose **Saved to disk**, and save the file.
2. Go to [developer.apple.com/account/resources/certificates](https://developer.apple.com/account/resources/certificates/list), press **+**, choose **Developer ID Application**, and upload the file from step 1.
3. Download the certificate Apple gives back and double-click it. It goes into the login keychain, next to the private key made in step 1 (that key never leaves this Mac).
4. Check it is there. In Terminal:

   ```
   security find-identity -v -p codesigning
   ```

   One line must read `"Developer ID Application: <the name> (<TEAM ID>)"`. The ten characters in brackets are the Team ID; step 3 needs them.

Back up the certificate with its private key (Keychain Access, right-click it, **Export**, a `.p12` file with a strong password) to somewhere safe and offline. Without the key, a lost Mac means a new certificate.

## 3. Save a notary profile

Apple's notary service checks each release for malware and issues a ticket. The build talks to it with a saved profile, so no password is ever typed into a script or a chat.

1. At [account.apple.com](https://account.apple.com), under **Sign-In and Security > App-Specific Passwords**, make a password named "Shrugbit notary". Do not paste it anywhere but the prompt below.
2. In Terminal, with the Apple ID and the Team ID from step 2:

   ```
   xcrun notarytool store-credentials shrugbit --apple-id <the Apple ID email> --team-id <TEAM ID>
   ```

   It asks for the app-specific password and keeps it in the login keychain under the name `shrugbit`.

## 4. Build, sign, notarize, staple and check: one command

From the Shrugbit folder:

```
sh scripts/build-mac-app.sh --release
```

It refuses to start unless exactly one Developer ID Application certificate is in the keychain (set `SIGN_IDENTITY` to choose if there are several), then:

1. compiles Shrugbit and lays out the app with its own Node.js, offline;
2. signs every program inside, from the inside out, with the hardened runtime and Apple's secure timestamp, and gives Node only the entitlement it needs (below);
3. runs the app's own Node under those rules: Shrugbit starts, SQLite loads, JavaScript and WebAssembly compile. If not, it stops here, before anything is sent to Apple;
4. writes the bill of materials, `build/mac/Shrugbit.sbom.cdx.json` (every package inside, with the Node.js version), and stops if it does not match what is in the app;
5. sends the app to Apple's notary service and waits; anything but the status "Accepted" stops the build and prints Apple's log;
6. staples the ticket to the app, builds the disk image from it, signs the disk image, notarizes and staples that too;
7. runs `scripts/mac-release-check.sh` on the app and on the disk image. Every line must say PASS, or the build fails.

The last lines it prints, when everything is right:

```
PASS  The app's signature is intact: no file was changed or added after signing
PASS  Every program and library inside is signed (3 of 3)
PASS  The app is signed with a Developer ID Application certificate (Developer ID Application: <the name> (<TEAM ID>))
PASS  The hardened runtime is on for every program inside (2 of 2)
PASS  No program inside allows a debugger to attach (get-task-allow), which Apple's notary refuses
PASS  The app carries a secure timestamp from Apple (<date>)
PASS  Every program and library inside carries a secure timestamp (3 of 3)
PASS  The app has Apple's notarization ticket stapled to it
PASS  Gatekeeper on this Mac accepts the app (Notarized Developer ID)
9 of 9 passed
...
14 of 14 passed
Ready for other Macs: build/mac/Shrugbit.dmg (with its bill of materials, build/mac/Shrugbit.sbom.cdx.json)
```

Publishing the disk image (attaching it to a GitHub release with its SHA-256 and bill of materials) is a separate step, and the maintainer's to approve.

### If it stops

| It says | What to do |
|---|---|
| needs exactly one "Developer ID Application" certificate ... found 0 | Step 2 is not done, or the certificate went into another keychain. Run the `security find-identity` line again |
| ... found 2 | Set the one to use: `SIGN_IDENTITY="Developer ID Application: <the name> (<TEAM ID>)" sh scripts/build-mac-app.sh --release` |
| the notary service could not take ... check the profile | Step 3 again; the profile name must be `shrugbit` (or set `NOTARY_PROFILE`) |
| Apple did not accept ... Apple's log: | The log names the file and the reason. Send it to whoever maintains the build |
| the app's Node could not load SQLite ... "different Team IDs" | Run again with `MAC_DISABLE_LIBRARY_VALIDATION=1` in front, and tell the maintainers: it means the reasoning in the next section did not hold on a real certificate |

## Why these entitlements

Measured on 2026-10-27 on this Mac (macOS 26.5.2, Apple silicon, Node 22.23.2): each choice below re-signed a fresh copy of the app (ad hoc, hardened runtime) and ran five checks, the last one the whole menu-bar journey (the app starts Shrugbit, the browser key link opens it, a note is saved, the Me page shows it, the Ask page reads the SQLite index, quitting leaves no server running).

| Node signed with | Node starts | Shrugbit runs | SQLite loads | Compiled JavaScript and WebAssembly | Whole journey |
|---|---|---|---|---|---|
| nothing | no | no | no | no | no |
| allow-jit | yes | yes | no (ad hoc: "different Team IDs") | yes | no |
| allow-jit, allow-unsigned-executable-memory | yes | yes | no (same) | yes | no |
| allow-jit, disable-library-validation | yes | yes | yes | yes | yes |
| all three (the build before this change) | yes | yes | yes | yes | yes |
| allow-unsigned-executable-memory, disable-library-validation | yes | yes | yes | yes | yes |

- **allow-jit: kept.** Without it Node stops before running a line. The broader allow-unsigned-executable-memory also lets it start, but it allows any unsigned executable memory, where allow-jit allows only the memory V8 maps for compiled code.
- **allow-unsigned-executable-memory: removed.** Nothing needed it once allow-jit was there.
- **disable-library-validation: ad hoc builds only.** Library validation lets a program load only libraries signed by Apple or by the same team. An ad hoc signature has no team, so the SQLite module is refused. With a Developer ID, the build signs the SQLite module with the same certificate as Node, which is what library validation allows, so a release goes without the exemption and a swapped-in module from anyone else would not load. This last point follows from Apple's rule and is **not yet measured**: there was no certificate here. Step 3 of the build measures it on the first real release, before anything reaches Apple.
- **The menu-bar program and the SQLite module: no entitlements.** The journey above ran with none on them.
- **Removed as well:** Node.js's own release carries get-task-allow (it lets a debugger attach), which Apple's notary refuses; re-signing drops it, and the check confirms it is gone.

## What was checked here, and what was not

| Checked | How |
|---|---|
| The ad hoc build, built offline with the new script (130 MB app, 52 MB disk image) | `sh scripts/build-mac-app.sh --dmg`; Node, SQLite 3.49.2, JavaScript and WebAssembly ran under the hardened runtime |
| The release check on that build | 4 of 9 lines PASS (signature intact, every program signed, hardened runtime, no debugging entitlement); FAIL on Developer ID, the app's timestamp, the timestamps inside, the ticket and Gatekeeper. The disk image: 4 of 14 (it is unsigned, as ad hoc disk images are). Run with the network shut off for the check's own commands |
| The release path with stand-ins that print what Apple's tools print | `tests/enterprise-mac.test.ts`: accepted, invalid and unreadable notarization answers, zero or two certificates, a certificate that only copies the name, a missing ticket, the older `SIGN_IDENTITY` way of asking; 10 of 10 deliberate breaks of the scripts caught |

Note on the ad hoc check: an ad hoc build fails the timestamp lines as well as the Developer ID, ticket and Gatekeeper lines. That is correct, not a fault of the check: Apple's timestamp server serves only certificate signatures, and the build never asks it for an ad hoc one.

Not checked, because each needs the account: a real submission to the notary service (the shape of its answer is taken from Apple's documentation, and the build accepts only the exact status "Accepted"); library validation with a real Developer ID (above); Gatekeeper on a second Mac opening a downloaded copy. The first real release should end with that last test: download the disk image on another Mac, open it, and start Shrugbit without any warning.
