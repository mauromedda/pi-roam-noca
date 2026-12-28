---
name: noca-install
description: Install and verify the official NVIDIA NOCA Native v0.0.2 CLI, its requirements, the OpenShell gateway and the noca-cli skill, on this computer or a remote one (Ubuntu, Apple Silicon macOS, or Windows through WSL2).
---

# Prepare the machine NOCA runs on

**Work on the machine that runs NOCA** (CLI, Docker, gateway, router and sandboxes), not on the desktop it controls. That can be the computer Pi runs on, without SSH, or another one. Agree on the machine, the account and every change with the person first, above all privileged ones. If you were only asked to check, install and start nothing. Never put passwords or keys into chat, arguments or logs.

## 1. Choose one machine

One Pi can use several NOCA installations. Use one Pi machine per account (one gateway and `~/.noca`), then one target per linked sandbox and desktop. Repeat setup separately for each account. Never assume a sandbox name identifies the machine.

- **This computer:** work in a session on *This device*. On a Mac, NOCA needs a signed-in graphical session and a native arm64 terminal, not Rosetta.
- **Remote Ubuntu, amd64 or arm64:** use an existing Radius machine or SSH host for that account. For SSH, the person adds or selects an *SSH host* in Pi's settings, presses *Test connection* and compares the fingerprint with the administrator. Work in a session on that host, in the agreed folder.
- **Windows:** the CLI runs only inside WSL2. Enable systemd there, give it a Linux Docker engine on a Unix socket and follow the Ubuntu steps in it. For Pi, that WSL2 is a machine of its own.

In Bash, check `hostname`, `id -un` and `uname -sm`. Stop if the host or user isn't the agreed one. Check `command -v noca`. Keep the same non-root user, a private home folder and a writable `~/.noca`. Repeat the `export` lines in every new shell. If a trusted CLI is there already, check `noca version`. Skip steps that are already met.

## 2. Requirements

**Ubuntu.** Check `systemctl --user status --no-pager` and `busctl --user list >/dev/null`: a systemd user session and D-Bus must work, also over SSH. Example for a clean host, only for what is missing:

```bash
sudo apt-get update
sudo apt-get install ca-certificates curl tar coreutils lsof dbus-user-session docker.io
sudo systemctl enable --now docker
export DOCKER_HOST=unix:///var/run/docker.sock
```

Don't mix Docker distributions. Access to the socket can equal root: it needs consent, no global permissions and no `sudo noca`. Follow [Sigstore](https://docs.sigstore.dev/cosign/system_config/installation/) to download and verify `cosign-linux-amd64` or `cosign-linux-arm64` (NVIDIA uses v3.1.3). Only after that: `sudo install -m 0755 ./cosign-linux-amd64 /usr/local/bin/cosign`, with your architecture. To create virtual desktops where virtualization is available: `sudo snap install multipass`.

**Mac.** Check `launchctl print "gui/$(id -u)" >/dev/null`. Example with Homebrew and Colima:

```bash
brew install docker colima cosign
colima start
export DOCKER_HOST="unix://$HOME/.colima/default/docker.sock"
```

To create virtual desktops: `brew install --cask multipass`.

**On both:** use the absolute `unix://` socket of the engine that really runs. A Docker context isn't enough, and the gateway keeps its first endpoint. Before you go on, check:

- `docker info --format '{{.OSType}} {{.Architecture}}'` → Linux amd64 or arm64, and `docker ps` without sudo;
- `lsof`, `curl`, `tar`, `sha256sum` or `shasum`, and `cosign version`. If Cosign isn't in `/usr/bin`, `/usr/local/bin` or `/opt/homebrew/bin`, set `export NOCA_COSIGN_BIN="$(command -v cosign)"`, only for a verified absolute path;
- `multipass version` and `multipass list`, only for desktops NOCA creates.

## 3. A verified CLI, without sudo

Don't overwrite an existing CLI without consent and a backup. This block checks the installer of [release v0.0.2](https://github.com/NVIDIA/NOCA/releases/tag/v0.0.2) against the SHA-256 of `scripts/install.sh` at that tag. The installer checks the archive against the same release's `checksums.txt`, which is no independent signature.

```bash
(
  set -eu
  test ! -L "$HOME/.local/bin/noca" || exit 1
  base=https://github.com/NVIDIA/NOCA
  tag=v0.0.2
  d=$(mktemp -d) || exit 1
  trap 'rm -f "$d/install.sh"; rmdir "$d"' EXIT
  curl -q -fsSL --proto '=https' "$base/releases/download/$tag/install.sh" -o "$d/install.sh" || exit 1
  digest=8aeeda74adc71209dc2b619c47e57c800145f18455fbc473744b0a83a3a16f1c
  if command -v sha256sum >/dev/null; then sha=(sha256sum); else sha=(shasum -a 256); fi
  printf '%s  %s\n' "$digest" "$d/install.sh" | "${sha[@]}" -c - || exit 1
  NOCA_INSTALL_BASE_URL="$base" NOCA_INSTALL_VERSION="$tag" \
    NOCA_INSTALL_DIR="$HOME/.local/bin" sh "$d/install.sh"
)
```

If it fails, **stop**: no `latest`, nothing unverified. Afterwards: `export PATH="$HOME/.local/bin:$PATH"`, `command -v noca`, `noca version`. Expect `noca 0.0.2`, commit `0807956d52a0da2664259973ceb5d1e9122dd00f`.

## 4. Credentials, gateway and NVIDIA's skill

1. **Linux:** keep an existing backend. For a new one choose `noca credentials configure --backend systemd` (headless; first check that `systemd-creds --user` works) **or** `noca credentials configure --backend secret-service` (an unlocked collection on the user bus). Require `noca credentials doctor` → `ready` and a private runtime folder on tmpfs or ramfs. On an error stop; never weaken the protection. On macOS protect the private files: NOCA doesn't use the Keychain by itself.
2. Check `noca gateway status`. If the gateway is missing or stopped, run `noca gateway start` with consent. It prepares OpenShell v0.1.4 and checks its checksums, and needs HTTPS to GitHub and the image registries. Run `noca gateway status` again and require the expected gateway, `Status: connected`, `Lifecycle: running` and no anomaly. The exit code isn't enough.
3. Preview `noca agent-skill install --agent agents --dry-run`. The folder `~/.agents/skills/noca-cli/` **is replaced**: keep changes made there and ask first. Then run `noca agent-skill install --agent agents` and `test -r "$HOME/.agents/skills/noca-cli/SKILL.md"`. In Pi, check *Skills* on the same machine, with the home folder's skills switched on.

Report versions, state and what you couldn't check, never confidential data. A ready gateway doesn't mean that the model or the desktop is ready. Go on with `noca-model` for the model and `noca-target` for the desktop. Don't configure a model provider here.
