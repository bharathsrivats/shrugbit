#!/usr/bin/env node
/**
 * Writes the file a person pastes into their server provider's "user data" box (deploy/cloud-init.yaml): the release to
 * install and its SHA-256 at the top, then deploy/setup-server.sh, which does the rest at first boot.
 *
 *   node scripts/render-cloud-init.mjs                                   the template (placeholders) to standard output
 *   node scripts/render-cloud-init.mjs --write-template                  rewrites deploy/cloud-init.yaml from the script
 *   node scripts/render-cloud-init.mjs --release URL --sha256 HEX [--domain NAME] [--out FILE]
 *
 * The release workflow runs the last form, so each release carries a ready-to-paste file. Refuses a checksum that is not
 * 64 hexadecimal characters and an address that is not plain https (the file is read by a shell on the server).
 * Node built-ins only.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PLACEHOLDER_RELEASE = 'https://github.com/OWNER/REPO/releases/download/vX/shrugbit.tar.gz';
export const PLACEHOLDER_SHA256 = '0'.repeat(64);
export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SCRIPT_PATH = path.join(REPO, 'deploy', 'setup-server.sh');
export const TEMPLATE_PATH = path.join(REPO, 'deploy', 'cloud-init.yaml');
/** The smallest "user data" limit among common providers (16 KB); the file must fit it. */
export const MAX_BYTES = 16 * 1024;

const URL_RE = /^https:\/\/[A-Za-z0-9.-]+(:[0-9]{1,5})?\/[A-Za-z0-9._~:/%+-]*$/;
const DOMAIN_RE = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/;

export function renderCloudInit({ release, sha256, domain = '', script = fs.readFileSync(SCRIPT_PATH, 'utf8') }) {
  if (typeof release !== 'string' || !URL_RE.test(release)) throw new Error('the release address must be a plain https:// URL (letters, digits and . _ ~ : / % + - only)');
  if (typeof sha256 !== 'string' || !/^[0-9a-fA-F]{64}$/.test(sha256)) throw new Error('the checksum must be a SHA-256: exactly 64 hexadecimal characters');
  if (typeof domain !== 'string' || (domain && !(DOMAIN_RE.test(domain) && domain.length <= 253))) throw new Error('the domain must be a host name such as vault.example.com (no https://)');
  if (script.includes('\t')) throw new Error('deploy/setup-server.sh must be indented with spaces (YAML)');
  const body = script.replace(/\n$/, '').split('\n').map(l => (l ? `      ${l}` : '')).join('\n');
  const out = `#cloud-config
# Shrugbit on a server you rent. Paste this whole file into the "user data" (cloud-init) box (Ubuntu 24.04, 2 vCPU, 2 to
# 4 GB). In 10 to 15 minutes the console shows your vault's address and a one-time setup code. What it installs and
# contacts: deploy/README.md. The release is checked against its SHA-256 first. Your own domain goes after SHRUGBIT_DOMAIN=.
write_files:
  - path: /etc/shrugbit/release.env
    permissions: "0600"
    content: |
      SHRUGBIT_RELEASE='${release}'
      SHRUGBIT_RELEASE_SHA256=${sha256.toLowerCase()}
      SHRUGBIT_DOMAIN=${domain}
  - path: /root/shrugbit-setup.sh
    permissions: "0700"
    content: |
${body}
runcmd:
  - [ sh, -c, "umask 077; /root/shrugbit-setup.sh >> /var/log/shrugbit-setup.log 2>&1" ]
final_message: "Shrugbit first-boot setup ended: the console above shows the address and setup code, or why it stopped."
`;
  if (Buffer.byteLength(out) > MAX_BYTES) throw new Error(`the cloud-init file is ${Buffer.byteLength(out)} bytes; providers accept 16 KB at least, so keep it under ${MAX_BYTES}`);
  return out;
}

export const renderTemplate = () => renderCloudInit({ release: PLACEHOLDER_RELEASE, sha256: PLACEHOLDER_SHA256 });

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const flag = k => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
  try {
    if (argv.includes('--write-template')) {
      fs.writeFileSync(TEMPLATE_PATH, renderTemplate());
      console.log(`Wrote ${path.relative(process.cwd(), TEMPLATE_PATH)}`);
    } else if (flag('--release') || flag('--sha256')) {
      const text = renderCloudInit({ release: flag('--release'), sha256: flag('--sha256'), domain: flag('--domain') ?? '' });
      const out = flag('--out');
      if (out) { fs.writeFileSync(out, text); console.log(`Wrote ${out}`); } else process.stdout.write(text);
    } else process.stdout.write(renderTemplate());
  } catch (e) {
    console.error(`render-cloud-init: ${e.message}. Nothing written.`);
    process.exit(1);
  }
}
