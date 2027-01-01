# NOCA Desktop for Pi Roam

Give [NVIDIA NOCA](https://github.com/NVIDIA/NOCA) a task in Pi Roam and follow it as it uses a desktop and browser.
You can answer questions in chat, watch a virtual desktop and take over when needed.

**Community project.** Not affiliated with or endorsed by NVIDIA or Earendil. NOCA is NVIDIA's computer-use agent.
This plugin (`hikma.noca`) works with **NOCA 0.0.2** and **Pi Roam 1.12**.

The [roadmap implementation](ROADMAP.md#implementation-and-evidence) is under review. The latest released version is **0.12.2**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/desktop-dark.png">
  <img src="docs/desktop-light.png" alt="Office desktop in Pi: the live browser shows IANA's Example Domains page beside the running task.">
</picture>

*These pictures show the plugin in Pi's test pages. The names, tasks and flight details are made up.
The simulated live view serves a still from NOCA's browser on IANA's public site.*

## What you need

- A running Pi Roam, its owner account and `pi-roam` on your path. Pi needs Git and npm to install from GitHub.
- A machine running NOCA's CLI in `~/.local/bin/noca`. It can be the Pi server itself. NOCA needs a Linux
  Docker engine, an OpenShell gateway, a model and a sandbox linked to a desktop. The plugin uses the CLI directly.
- For a first task, use **Native**, a model with vision and tool calls over OpenAI-compatible Chat Completions,
  and a desktop without personal files or signed-in accounts. **Asking before a lasting action is a rule for
  the model, not a lock.** Read [Security](SECURITY.md) before sharing access.

The machine running NOCA and the desktop it controls need not be the same computer. The table lists NVIDIA's
platform requirements. We [tested the plugin with real NOCA on Ubuntu](#tested-and-not-tested).

| System | Can run the NOCA CLI | Can be the desktop |
| --- | --- | --- |
| Linux | amd64 or arm64, systemd user session | amd64 or arm64, X11; includes virtual Ubuntu 24.04 |
| macOS | Apple Silicon, signed in | Apple Silicon, unlocked, with Screen Recording and Accessibility |
| Windows | inside WSL2 with systemd, not directly on Windows | amd64, signed in and unlocked |

See [NVIDIA's requirements](https://github.com/NVIDIA/NOCA/blob/v0.0.2/hosted_docs/docs/quickstart/requirements.mdx).
NVIDIA notes a [Linux-to-Linux setup limitation](https://github.com/NVIDIA/NOCA/blob/v0.0.2/hosted_docs/docs/quickstart/requirements.mdx#managed-deployment-availability)
with the protected VM store. Check this before provisioning a new desktop. It doesn't preclude using an existing pair.

## Install

```sh
pi-roam plugin install git:github.com/mauromedda/pi-roam-noca
```

Check the preview and confirm. Or paste the `git:…` source into **Plugins → Add plugin**. Pi fetches the source,
installs noVNC and loads **NOCA Desktop**. No separate checkout or build is needed for the plugin. It doesn't install NOCA,
copy credentials or start a desktop. For updates, run `pi-roam plugin update git:github.com/mauromedda/pi-roam-noca`.
Finish or stop tasks from before 0.12 first. See the [changelog](noca/CHANGELOG.md).

## First task

### 1. Choose where NOCA runs

| Where | What to do in Pi |
| --- | --- |
| On the computer that runs Pi | Choose **This device**. No SSH needed. |
| On another computer | In workspace **Settings → New here**, add an **SSH host** for the account running NOCA. Test the connection and verify the host fingerprint independently. Choose that host. An existing Radius machine works too. |
| On several computers | Add each account once as a Pi machine. Repeat the next steps for each. Two machines can both have a sandbox named `work`. Give the targets different names. |

A Pi SSH host can also give agents shell and file access. If you only want the plugin to run commands there,
use [a target's own SSH connection](noca/README.md#a-targets-own-ssh-connection) instead. For WSL2, add the Linux system
as a machine, not the Windows host.

### 2. Prepare one desktop

Already have a ready sandbox and desktop? Check `noca version`, `noca router status`, `noca vm list` and
`noca sandbox list` as the account above. If the pair is linked and ready, skip to step 3. Otherwise follow these
guides in order on that machine. You can read them without installing any skills.

1. [Install the CLI and start the gateway](skills/noca-install/SKILL.md). Check Docker and Cosign first.
2. [Connect the model](skills/noca-model/SKILL.md). Configure NOCA's router for `noca/planning` and `noca/general`.
   Verify both routes. Keep keys out of tasks and chat.
3. [Prepare a desktop](skills/noca-target/SKILL.md). Use a virtual Ubuntu desktop with Multipass and hardware
   virtualization, or a spare computer. A local desktop gives NOCA the real mouse, keyboard and accounts.
4. [Create a regular Native sandbox and link it](skills/noca-manage/SKILL.md). Check the link with
   `noca sandbox info <sandbox>` and the services with `noca vm services status <desktop>`.

### 3. Add a target and try it

A **target** in Pi points to one machine, runtime, sandbox and desktop.

1. In the workspace's **Settings → New here**, choose **NOCA desktop target**.
2. Under **Orchestrator**, choose the machine from step 1. Press **Find desktops**. Pick a ready desktop by
   system and sandbox. Leave **Allow agents to start tasks** off until you want that access.
3. Set the name at the top, for example **Office desktop**, and press **Make**. To add several in one pass,
   use **Name for this addition only** and **Add … and pick another** for each but the last.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pick-dark.png">
  <img src="docs/pick-light.png" width="525" alt="A selected Ubuntu desktop, a Mac and an unlinked Linux desktop. The next addition will be called Office desktop.">
</picture>

4. In Coding, open **Office desktop** from the list of things, not its Settings page. Press **Check target**.
   All three services should be ready. This checks the desktop, not the model.
5. In **New task**, enter *Read https://www.iana.org/help/example-domains and tell me why example.com can be
   used in a manual. Don't change anything.* Press **Start task**. Follow the step and read the result in the card.
6. On a virtual Ubuntu desktop, press **View desktop** to watch. To use the mouse or keyboard yourself,
   press **Pause**, wait for **Paused**, then press **Take control**. [How the live view works](noca/README.md#the-live-desktop).

## Beside chat (unreleased)

In Coding, choose **+ → NOCA Desktop**. Pick a target and press **View desktop**. Opening the pane doesn't
connect, and changing the selection closes only your view. If the picture drops, Pi can reconnect a watcher,
not a controller. Use **Connection quality** to check the path to Pi and the incoming picture.

Only one person at a time can control a desktop through this Pi. Ask the controller to **Release control**,
then choose **Take control** yourself. To give it back to NOCA, release control and explicitly **Resume**
the paused task. An active Codex task can't pause. [Touch controls and presence](noca/README.md#the-live-desktop).

The candidate needs Python 3 on the NOCA machine for discovery, setup and live control checks.
Use **Find desktops** first. For a new installation or a missing pair, see
[guided setup, diagnostics and resource changes](noca/README.md#guided-setup-and-diagnostics).

## When NOCA asks

Native normally searches, types and downloads without asking. The plugin tells it to ask before the last step of a
booking, payment, post or other lasting change. **The model can get this wrong.** For checks enforced by Native on
browser calls and changes, turn on **Ask before every step** before starting. This is slower.

If a session's agent started the task, the question appears once in that chat. The marker under the message box
leads back to it. You can also answer in the target panel. For tasks started in the panel, look there.
Only people who may manage the target can answer, never agents. Check the details before deciding.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/question-dark.png">
  <img src="docs/question-light.png" alt="A flight question in chat with Yes and No buttons and the pending question marker below the message box.">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/phone-dark.png">
  <img src="docs/phone-light.png" width="320" alt="The same flight question in the target panel at phone width.">
</picture>

## Commands and agents

The plugin provides agent tools. The five skills and three slash commands are **optional**. To add them to one
project, run this on the machine where the session works, replacing the last path with an existing project:

```sh
git clone https://github.com/mauromedda/pi-roam-noca.git
cd pi-roam-noca
npm run skills -- /path/to/project
```

Use `npm run skills -- --user` instead for all your sessions on that machine. This copies files and refuses to
overwrite existing ones. Updating the plugin doesn't update the copies. [Skills and commands](noca/README.md#skills-and-commands).

| In chat | What happens |
| --- | --- |
| `/noca-sessions` | List desktops and last known tasks. |
| `/noca-live Office desktop` | Show the task card and viewing controls. No task starts. |
| `/noca On Office desktop, read IANA's page about example domains` | Start a task if the target allows it. |

Agents use `hikma__noca__target__desktops` to choose a target, `inspect` to check it, `live` and `start` together,
and `status` to check a task. Ask which desktop if several fit. `submitted` means the start was accepted, not that
the task finished. In chat the agent ends its turn and gets the result later. [Agent instructions](skills/noca/SKILL.md).

## Tested and not tested

**Live test with plugin 0.12.2:** An agent in Pi Roam started a task from chat. NOCA opened a browser on
an Ubuntu desktop, read a public site's Home, Platform and Use Cases pages, and returned an Italian summary
to the same conversation. This run used real NOCA, not the simulated desktop shown in the screenshots.

| Setup | How we tested it |
| --- | --- |
| NOCA Native on an Ubuntu host reached over SSH, controlling a virtual Ubuntu desktop | **Live**, from task submission to the result in chat |
| Multiple hosts, including a stalled host; macOS and Windows desktops | **Simulated only** in automated tests |
| NOCA on the Pi server itself, Radius, WSL2 or the Codex runtime | **No live test** |
| Unreleased session pane, reconnect, touch, handoff, presence, setup and management | **Simulated only**. See the [outstanding live checks](ROADMAP.md). |

The automated suite uses a temporary Pi, a fake NOCA CLI, a scripted chat agent and a local VNC server.
[Run the tests](CONTRIBUTING.md#set-up) or [try a read-only task on your own desktop](#first-task).

**Limits:** one task per sandbox. No Lite. Codex requires a separate sandbox and Responses; only a person can
start it here and it runs without tool approvals. Only NOCA's Multipass desktops offer live view here. Use HTTPS
or localhost and install `nc` on the NOCA machine. The new on-screen keyboard is not in 0.12.2.

## Help and contributions

If a start or answer is unconfirmed, check the desktop and task state before retrying. Stopping cannot undo an action.
See [recovery](noca/README.md#when-noca-asks), [rights and errors](noca/README.md#rights-and-errors) and the
[operator guide](noca/README.md). For plugin bugs or ideas, use this repository's **Issues** tab. Report
[security problems privately](SECURITY.md).

[Contributing](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [MIT license](LICENSE) · [Notices, including noVNC](NOTICE.md)
