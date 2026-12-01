/**
 * What the rented backup server is told to be at first start (2026-11-20, `docs/DECISIONS.md` D-BYO). Made here, from the person's own
 * public key and a host key made on their Mac, so the Mac knows the server's key before it connects and never has to trust a first sight.
 *
 * The server runs nothing of Shrugbit: no engine, no vault, no web server, no Docker. One user with no password and no sudo, SSH with
 * keys only, the firewall (rate-limited SSH, everything else closed), and a folder that holds sealed files it cannot read.
 */
export const BACKUP_USER = 'shrugbit-backup';
export const BACKUP_DIR = 'backups';

export interface InitKeys { authorizedKey: string; hostPrivate: string; hostPublic: string }

const indent = (text: string, n: number): string => text.trimEnd().split('\n').map(l => `${' '.repeat(n)}${l}`).join('\n');
const oneLine = (s: string, what: string): string => {
  const t = s.trim();
  if (!t || /[\r\n]/.test(t)) throw new Error(`${what} is not a single line.`);
  return t;
};

export function buildCloudInit(k: InitKeys): string {
  const authorized = oneLine(k.authorizedKey, 'The public key');
  const hostPublic = oneLine(k.hostPublic, 'The host public key');
  if (!/^ssh-ed25519 [A-Za-z0-9+/=]+( [^\r\n]*)?$/.test(authorized) || !/^ssh-ed25519 [A-Za-z0-9+/=]+( [^\r\n]*)?$/.test(hostPublic)) throw new Error('A key is not an ed25519 public key.');
  if (!/^-----BEGIN OPENSSH PRIVATE KEY-{5}\n[A-Za-z0-9+/=\n]+-----END OPENSSH PRIVATE KEY-{5}\s*$/.test(k.hostPrivate)) throw new Error('The host key is not an OpenSSH private key.');
  return `#cloud-config
# A Shrugbit backup server: it keeps sealed backup files and nothing else. SSH with keys only, rate-limited; no other port is open;
# Shrugbit itself is not installed. The files it holds are ciphertext: the key that opens them never leaves the owner's Mac.
users:
  - name: ${BACKUP_USER}
    shell: /bin/bash
    lock_passwd: true
    ssh_authorized_keys:
      - ${authorized}
disable_root: true
ssh_pwauth: false
ssh_genkeytypes: [ed25519]
ssh_keys:
  ed25519_private: |
${indent(k.hostPrivate, 4)}
  ed25519_public: ${hostPublic}
write_files:
  - path: /etc/ssh/sshd_config.d/00-shrugbit-backup.conf
    permissions: "0644"
    content: |
      HostKey /etc/ssh/ssh_host_ed25519_key
      PasswordAuthentication no
      KbdInteractiveAuthentication no
      PubkeyAuthentication yes
      PermitRootLogin no
      AllowUsers ${BACKUP_USER}
      MaxAuthTries 3
      LoginGraceTime 20
      MaxStartups 4:50:10
      AllowTcpForwarding no
      AllowAgentForwarding no
      X11Forwarding no
      PermitTunnel no
runcmd:
  - [ install, -d, -m, "0700", -o, ${BACKUP_USER}, -g, ${BACKUP_USER}, /home/${BACKUP_USER}/${BACKUP_DIR} ]
  - [ ufw, default, deny, incoming ]
  - [ ufw, default, allow, outgoing ]
  - [ ufw, limit, 22/tcp ]
  - [ ufw, --force, enable ]
  - [ sh, -c, "ufw status | grep -q '^Status: active' || systemctl stop ssh.socket ssh" ]
  - [ systemctl, restart, ssh ]
`;
}
