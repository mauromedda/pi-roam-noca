---
name: noca-target
description: Create and verify the Ubuntu 24.04 desktop of NOCA Native v0.0.2 with Multipass, or register an existing Linux machine over SSH (BYOVM). Check trust, network, services and the link to the sandbox.
---

# Prepare the desktop NOCA controls

Run the commands **on the machine that runs NOCA**, chosen in `noca-install`, with the same non-root account: this computer or a remote one. Not in the VM and not in the sandbox. Don't assume that Pi runs on that machine. Agree on host, resources and privileges: the controllers act as the desktop's user. Use isolated, authorized environments only. For a diagnosis skip every change. Never read or print secrets, not even through `vm credentials`.

This skill covers Ubuntu desktops. NOCA can also control Windows (amd64) and macOS (Apple Silicon), or the machine it runs on (`noca vm add local`): follow [NVIDIA's guide](https://github.com/NVIDIA/NOCA/blob/v0.0.2/hosted_docs/docs/docs/vm-byovm.mdx) for those. They use that computer's real mouse, keyboard and accounts, need someone signed in with the screen unlocked, and have no live view in Pi.

## 1. Before you choose A or B

- `noca version` → `0.0.2`; `noca gateway status` → `connected`. Check `noca vm list` and `noca sandbox list`. If the target exists, go to the tests; don't register it again.
- Private network: this machine → target over SSH, TCP 22 or the agreed port; this machine **and the sandbox** → target over HTTPS, TCP 8000 computer, 8001 browser, 8002 terminal. Check the routing from Docker or Colima too. Don't publish these ports: the desktop tunnel doesn't carry these APIs. Ubuntu images, packages and NVIDIA's releases must be reachable.
- The target needs `noca-controllers-linux-x86_64-v0.0.2.tar.gz` or `noca-controllers-linux-arm64-v0.0.2.tar.gz` with its `.manifest.json`. The CLI checks signature and integrity; it looks for `services-v0.0.2` and then, on 404, for `v0.0.2`. `--service-tag v0.0.2` wins over `NOCA_SERVICES_VERSION` and `noca_services_version` in `~/.noca/config.yaml` or `--config`. Without a version you can get a prerelease.

**Linux controlling Linux, BYOVM included.** The [requirements](https://github.com/NVIDIA/NOCA/blob/v0.0.2/hosted_docs/docs/quickstart/requirements.mdx#managed-deployment-availability) say that managed deployment isn't available. The [v0.0.2 builder](https://github.com/NVIDIA/NOCA/blob/v0.0.2/controllers/scripts/stage_package.py) does include the contract that the [code](https://github.com/NVIDIA/NOCA/blob/v0.0.2/internal/vm/remote_credentials.go) asks for. That proves nothing about the published file. Require:

1. `noca credentials doctor` → `ready` on this machine;
2. in the signed archive actually used, `credential-contract.json` with `version: 1`, `token_format: sha256-v1`, `runtime_tls: true`;
3. on the target, systemd 250 or newer, `systemd-creds`, Bash, curl, GNU coreutils and sudo without a prompt (`sudo -n`).

If 2 and 3 can only be checked by provisioning, explain that and get consent to one isolated attempt: the CLI can create resources before its checks. On an error or an unclear result, stop. Never work around the protected backend, the signature or TLS.

## 2A. A new Multipass VM

1. Check `multipass version`, `multipass list`, `multipass help clone`, `noca vm create --help`. The daemon must be reachable and hardware virtualization available (KVM on Linux, nested if need be). Plan **6 vCPUs, 8G of RAM and a 40G disk** per VM, room for the base image and a margin for Docker. `vm create` asks nothing: name `vm-…`, user `ubuntu`, Ubuntu 24.04, a 20-minute launch timeout. There is no option for name, image or size; for other sizes use B.
2. If `noca-vm-base` exists, check `multipass info noca-vm-base`: it must be **Stopped** and of known origin and version. The clone inherits its controllers; the tag neither updates them nor validates the base again. If it is running or you are unsure, stop, without deleting or halting it.
3. With consent, run this **once**:

```bash
noca vm create --service-tag v0.0.2
```

4. The first time, NOCA prepares the base (cloud-init, Xfce/X11, TigerVNC/noVNC, Chromium and controllers), halts it, clones and starts the target, and sets up SSH and TLS. Wait for `created vm …`, then compare `multipass list` with `noca vm list`. Use the **clone's** name. After a timeout check both lists, because the cleanup can be partial.
5. `View desktop` points to `127.0.0.1` **on this machine**. In Pi you don't need it: the plugin shows the desktop itself. Go on with step 3.

## 2B. An existing Linux machine over SSH

1. Require an active, unlocked X11 session (not Wayland alone), the right DISPLAY, X authority and D-Bus, Chrome or Chromium installed or installable, SSH with a password for the desktop's user, and sudo. Registration installs no desktop and no noVNC. If controllers exist already, stop: it can replace the credentials and restart services.
2. Before the first contact get **a public host key** from the console or a trusted administrator. Set `HOST` and `PORT` (for example `22`), compare the fingerprint of `ssh-keygen -lf ./vm-host.pub` over another channel, then pin the key with consent:

```bash
noca vm trust --host "$HOST" --port "$PORT" --host-key-file ./vm-host.pub
```

3. Without a pin NOCA trusts the first contact. Don't trust an unverified scan. On a mismatch stop; don't delete the pin.
4. Have the person run `noca vm add --service-tag v0.0.2` in a private terminal on this machine. With the tag alone it stays interactive. Answers: `byovm`, a free name, the same host, the same port (Enter = 22), the user, and the password at the hidden prompt. Without prompts it needs `--password-stdin` from a protected source, never a password on the command line. `--kind multipass` sets up the desktop only, not the controllers.

## 3. Tests

Set `VM` to the exact name from `noca vm list`; for Multipass also compare the IPv4 address in `multipass info "$VM"`.

```bash
noca vm test "$VM" --ssh-details
noca vm services status "$VM"
```

- Check SSH and the fingerprint (in JSON look at `ok`, not only the exit code). Require `running` services, the expected version, and `LISTENING`, `OWNED`, `LIVE` and `READY` true for all three. On `conflict` don't end other people's processes; on `partial` or `degraded` check the diagnostics, X11 and Chromium.
- Only without active tasks and with consent: `noca vm services start "$VM"`, `noca vm services restart "$VM"` **or** `noca vm services stop "$VM"`. Read the state again; a restart invalidates sessions. To stop or start just the clone use `multipass stop "$VM"` or `multipass start "$VM"`, then check IP, trust and services again.
- With `noca-manage` find a free sandbox of the chosen runtime (`SB`). Only after consent: `noca sandbox link "$SB" "$VM"`, then `noca sandbox info "$SB"` and `noca vm list`. Check the one-to-one link. If the CA, token, policy or a connection is missing, stop. Only an authorized task that just looks proves the path from sandbox to desktop.

In Pi, have the person add **NOCA Desktop**, choose the account's machine and press **Find desktops**. Choose the linked pair, not just the first row. Use **Add … and pick another** for additional desktops on that machine. For existing Linux, Windows or macOS desktops, watch and take control on that computer, not in Pi.
