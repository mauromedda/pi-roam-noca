# NOCA Desktop

`hikma.noca` lets people and agents in Pi Roam 1.12 use [NVIDIA NOCA](https://github.com/NVIDIA/NOCA) v0.0.2, an agent that works on a real desktop: it opens pages, clicks, types and reads the screen. The plugin runs NOCA's own CLI. There is no MCP server in between. This is a community project, not affiliated with or endorsed by NVIDIA or Earendil.

You add one **target** per NOCA desktop. A target names four things: the machine NOCA runs on, the runtime (Native or Codex), the sandbox and the desktop.

## Do I need SSH?

**No.** SSH is only one way to reach the machine NOCA runs on.

| NOCA runs on | Machine to choose in the target | SSH |
| --- | --- | --- |
| the computer Pi Roam runs on | **This device** | no |
| another computer | an SSH host or Radius machine of your Pi | only for the SSH host |
| another computer, reached only by this target | a machine you can use, then **Enter names by hand** and **Connection and details → SSH connection** | yes, with a key of its own |

**Several NOCAs on one Pi:** use one Pi machine per account running NOCA. For example, choose **This device** for your Mac and an **SSH host** for an Ubuntu server. On a Windows PC, add the Linux system inside WSL2 as a separate Pi machine, not the Windows host. Two machines can both have a sandbox named `work`. Two targets may refer to one sandbox, but NOCA only runs one task there at a time. If it is busy, wait for that task to end. Prefer one machine name. The plugin checks the remote account and VM, not the label, when coordinating control. Have `python3` on that machine’s PATH for discovery, setup and the Multipass account and task checks. Non-live targets can still start work via the CLI alone.

The desktop is a separate choice, made in NOCA:

- **On the same computer:** a virtual Ubuntu desktop that NOCA creates (`noca vm create`), or the computer's own desktop (`noca vm add local`).
- **Elsewhere:** an existing computer that NOCA adds with `noca vm add`. NOCA sets that one up over SSH itself, whatever Pi uses.

`noca vm add local` gives NOCA the real mouse, keyboard and signed-in accounts of that computer. Prefer a virtual desktop or a spare machine.

| | NOCA's CLI runs on it | NOCA can control it |
| --- | --- | --- |
| Linux | amd64 or arm64, with a systemd user session | with an X11 desktop |
| macOS | Apple Silicon | Apple Silicon, signed in and unlocked |
| Windows | only inside WSL2 | amd64, signed in and unlocked |

**Tested with real NOCA:** Native on Ubuntu over SSH, controlling a virtual Ubuntu desktop on the same host. In a live test with plugin 0.12.2, NOCA browsed a public site and returned an Italian summary to the Pi chat that started the task.

The table lists [NVIDIA's requirements](https://github.com/NVIDIA/NOCA/blob/v0.0.2/hosted_docs/docs/quickstart/requirements.mdx). Automated tests simulate multiple hosts and Windows and macOS desktops. See [which setups we tested](https://github.com/mauromedda/pi-roam-noca#tested-and-not-tested) before choosing a configuration.

**Can I watch?** NOCA sets up VNC on the virtual Ubuntu desktops it creates. For an existing computer, including a local desktop, watch and take control at that computer instead. Pause any running task first. You can still follow the task, answer questions and stop it in Pi.

## Install

With Pi Roam 1.12 running, as its owner:

```bash
pi-roam plugin install git:github.com/mauromedda/pi-roam-noca
```

Review the preview and confirm. Or paste the `git:…` source into **Plugins → Add plugin**. Pi needs Git and npm and installs noVNC itself. To update this source, run `pi-roam plugin update git:github.com/mauromedda/pi-roam-noca`. Finish or stop any running tasks before upgrading from a version older than 0.12. If you linked a local checkout instead, update that folder, run `npm ci --ignore-scripts` there and press **Apply**. Don't install both copies.

Installing doesn't create an SSH host, copy keys, install skills or start Docker or a desktop. See the [first task guide](https://github.com/mauromedda/pi-roam-noca#first-task) for the order of setup.

## How it fits together

```text
Pi Roam → the machine you choose → ~/.local/bin/noca
                                   ├─ Docker / OpenShell → sandbox with the agent (Native or Codex)
                                   ├─ router on 127.0.0.1:8090 → your model
                                   └─ desktop: virtual, local or remote
sandbox → authenticated HTTPS → the desktop's controllers on ports 8000, 8001 and 8002
```

- **NOCA on a server:** the desktop, model access and credentials stay there and keep working while your laptop sleeps. The account needs a working systemd user session, Docker, access to the model and, for virtual desktops, hardware virtualization.
- **NOCA on your own computer:** fewer steps, but it stops when the computer sleeps. A Mac needs a Linux Docker engine and a signed-in graphical session.
- **Linux controlling Linux:** [NVIDIA says](https://github.com/NVIDIA/NOCA/blob/v0.0.2/hosted_docs/docs/quickstart/requirements.mdx#managed-deployment-availability) the current packages cannot complete managed controller deployment from Linux to Linux with the protected VM store. This is a provisioning limit, not a ban on using an existing setup.

## Skills and commands

Optional. In a separate checkout of [this repository](https://github.com/mauromedda/pi-roam-noca), `npm run skills -- --user` copies the skills and commands to `~/.config/pi/`, for all sessions of this Pi. With a project's path instead of `--user` they apply to that project only. Existing files are never overwritten. Run it on the machine where the sessions work. For a remote machine, copy `skills/`, `prompts/` and `bin/install-skills.mjs` there and run `node bin/install-skills.mjs <project>`.

1. `noca-install`: requirements, the CLI and the gateway. It also installs [NVIDIA's own skill](https://github.com/NVIDIA/NOCA/blob/v0.0.2/agent_skills/noca-cli/SKILL.md).
2. `noca-model`: the model's credential, router and tests with images and function calls. Never put a key into a field of this plugin. The router adds `/v1/…` itself, so give it the server's origin.
3. `noca-target`: the desktop, with SSH trust, TLS, services and access from the sandbox.
4. `noca-manage`: sandboxes, links, tasks, approvals and recovery from the command line. A desktop belongs to one sandbox at a time.
5. `noca`: how any agent hands work to NOCA.

## Use it

1. In a workspace's **Settings → New here**, choose **NOCA desktop target**. Choose the machine running NOCA and press **Find desktops**. This lists desktops and sandboxes as you. Adding a pick reads the desktop record again. The plugin also checks NOCA’s records when you use a target. If the CLI is missing, install it at `~/.local/bin/noca` on that machine.
2. Pick a ready desktop by name, system and sandbox. The list explains unavailable choices, including Lite, missing links and targets already added here. Give the target a distinctive name. To add several, fill in **Name for this addition only** and press **Add … and pick another** for each but the last. Each press adds that target immediately. The name at the top is for the last one. Press **Make**, then open the target in Coding. Its Settings page is for sharing, not for running tasks.
3. If you already know the IDs, choose **Enter names by hand** and use the exact sandbox and desktop IDs from `noca sandbox info <name> -o json`. For a dedicated SSH connection, save its address before using or sharing the target: until then the selected Pi machine is used. **Check target** learns the desktop system and viewing support for older or hand-entered targets. Don't relink a desktop while it's in use.

- **Native** is the default. It uses the model aliases `noca/planning` and `noca/general` through Chat Completions. Whether agents may start tasks is decided when you add the target.
- **Codex** needs its own sandbox made with `--codex`, a local image you have verified and `noca/general` through Responses. It doesn't use a ChatGPT subscription. NVIDIA's Codex runtime runs tools without asking. Only a person can start or resume it here, after a confirmation.

Opening an idle panel starts no task or live view. Opening a session or panel can restart delivery of pending news and, for unfinished work, status checks and recovery as described below.

- **New task:** describe the goal and press **Start task**. While NOCA works, the box is hidden and keeps your draft. Never include secrets: the goal becomes a command argument and NOCA stores it.
- **The task's card** shows the state in words, the current step and the result (up to 8,000 characters). **Timing** holds the task's ID and how long each stage took. Logs, screenshots and model messages are not imported. A result can still contain what was on the desktop, so treat it as untrusted and share the target only with people who may read it.
- **Failed:** the card and chat explain common errors. When Pi can identify the last completed step, it can show that step's finding separately (up to 8,000 characters). The task still counts as failed. Verify the finding before relying on it.
- **Pause, Resume, Stop task and Start again** appear when they apply. Stopping doesn't undo what was already done.
- **Not confirmed** means Pi lost the reply or restarted during submission. Pi checks the original task ID for five minutes and again on reopening. If it finds the task, it follows it, including any question. Use **Refresh** to check again. After five minutes only a successful read of the Native task database on Linux can prove **NOCA never received this task**. A CLI error cannot: the database itself may be missing.
- **Set aside** is available after five minutes if the start is still uncertain. Check the desktop first: NOCA may still be working. Only a person who can manage the target can confirm this. Pi stops tracking the task without sending anything to NOCA. Both setting it aside and proving it absent notify the starting agent and open the new task box. Neither resends the goal.
- **Check target** verifies the pair and the desktop's three services. All three must be **Ready**. This doesn't test the model.

**If the computer changes:** a task stays with the sandbox and desktop it started on, even if a replacement has the same name. Use **Check target** to accept a replacement desktop, then write a new task. Check the original computer first: work may still be running there. Tasks from before 0.12 lack this identity, so you can still stop one but cannot answer it, resume it or start it again.

## Guided setup and diagnostics

In the new-target form, select the Pi machine that runs NOCA. **Find desktops** is still the shortest path to an existing pair: no installation, linking or model call. **Enter names by hand** still works. The setup tools below use that Pi machine's account, not a target's dedicated SSH connection. Discovery checks for an existing gateway manifest and the pinned OpenShell v0.1.4 cache before asking NOCA to list sandboxes: NOCA can otherwise download it during a read. If the check fails, verify installation privately or enter a known pair by hand.

- Open **Guided setup and diagnostics** for the operator steps. Do installation, trust decisions, gateway and credential setup privately using the [skills](#skills-and-commands). Work as the non-root NOCA user. Recheck after each change. Don't run `noca router probe` as a read: it can start services and change policy.
- Press **Check status** for a dated snapshot and the infrastructure map. It reads NOCA's inventory, routes, tasks and controller health. NOCA may refresh its own metadata. A missing or unverified component is not a pass. The three desktop controllers must each be listening, owned, live and ready. The sandbox runs the agent, not the browser. The desktop runs the apps. A recorded link is not a connectivity test. Verify Codex images separately. For a remote desktop, pin the host key independently in NOCA's trust store first; the setup checks skip service probes without a matching address and port. Unsupported or duplicated IDs can leave the map incomplete. Readings go stale after two minutes.
- Routing is not proof of inference. Only after reviewing the destination and possible cost, choose the runtime and **Run a test**. A generated solid-colour image, a fixed prompt and a `report_color` tool schema go through the local router. No desktop capture, goal or actual tool execution. Native tests Chat Completions on `noca/planning` and `noca/general`; Codex tests Responses on `noca/general`. A pass is not an end-to-end task. After a lost reply check privately before considering another billable request.
- Model tests require the managed router on `127.0.0.1:8090`, `lsof`, an account-owned daemon and unchanged configuration since startup. A foreground server, a pending reload, an unverified origin or a failed process check can prevent a test. Use `noca-model` privately instead; don’t change a shared service to clear the warning.

### Manage resources

A signed-in workspace Admin with machine Use can choose **Check resources**. Use the official NOCA 0.0.2 build with an existing managed gateway and verified OpenShell installation. This workflow requires a complete, unambiguous inventory of ready resources, regular sandboxes and desktop display names matching their IDs. Preview a change, check the exact machine, resources and impact, then explicitly confirm. This is separate from making a target.

1. Create a regular Native sandbox or prepare the first Multipass Ubuntu desktop. Allow for image downloads, storage and controller installation. Preparing a VM on Linux runs a credential check that writes a temporary test credential. For existing bases or interactive registration, follow `noca-target` privately. Don't paste passwords into Pi.
2. Link only an idle, free Native pair. Linking changes policy, delivers credentials, grants access to signed-in accounts and installs a persistent host relay for VM transfers and configured host MCP servers. Unlinking removes the relay and breaks saved targets for that pair. Manage Codex links privately. There's no automatic relink. Close **all** Pi desktop views, allow unused tickets to expire (one minute), and wait for pending launches and other changes. The plugin takes a server-wide lock for the change and checks tasks across the account. You can still stop or pause verified unrelated tasks. Coordinate other Pi servers and outside clients separately.
3. Reopen **Check resources** to follow a long operation, even after leaving the form. After verification use **Find desktops** again. If the outcome is unknown, inspect the gateway, NOCA inventory, both links and any partial VM or sandbox in a private terminal. Wait for the command to finish. Reconcile before acknowledging inspection; acknowledgement does not run or undo a command. **Never repeat a write because a reply was lost.** The job record lives on this Pi server, not across a server restart. Always inspect externally after an interruption.

Deleting a target doesn't remove infrastructure. Stop work and follow `noca-manage` privately for destruction, gateway or other shared service changes. Do not remove a resource just to clear a warning.

## From agents

| Who | How |
| --- | --- |
| A person in chat | `/noca <what to do>`, `/noca-sessions`, `/noca-live [name]`, or an ordinary request |
| A session's agent | `live` and `start` together with `Promise.all` so the card appears while NOCA is starting. Then it ends its turn. `submitted` means it was started. NOCA writes to the conversation when the task ends |
| A subagent or script | `start`, then `status` with `wait: true`, which answers within 9 minutes |
| Another skill | points to the skill `noca` |

`desktops` lists the targets the session can read, with machine, desktop system and last known task, without waiting on NOCA. For **not checked yet**, press **Check target** or have the agent use `inspect`. Both `desktops` and `status` include the original desktop label with a task’s goal, even after a rename. Ask for a desktop by name or by the system the work needs. If several fit, the agent should ask you which one. `live` puts the task and, where available, a live view into the chat. Results reach the agent as untrusted content, never as the person's words. A task started from the panel notifies no agent.

**Other sessions:** a target serves the sessions that receive it. To share it, move it to a project or to Global, together with its machine if that is an SSH host. Agents with permission to start can then use it, one task at a time.

## When NOCA asks

By default NOCA works on its own: it opens pages, searches, reads, fills in search forms and downloads without asking. It is told to stop **before the last step** of anything with a lasting effect elsewhere: paying, booking, ordering, signing up, sending, publishing, sharing personal data, or changing and deleting things in an account, an online tool or a shared file. It asks even if the task itself orders that step.

- The question appears once in the chat that started the task, with its full text, and at the top of the panel. A marker under the message box stays until it is answered and leads to it. Older cards only point to it.
- Only a person who may manage the target can answer. Agents can read the question, but can't answer it and aren't woken by it.
- An answer counts for that one question of that one attempt. If NOCA doesn't confirm it, it is not sent again: the card says so and offers **Check again** and **Stop task**. NOCA needs about half a minute to continue after an answer. **Resume** appears only if it doesn't.
- **This is a rule the model follows, not a lock.** NOCA 0.0.2 only knows "approve everything" and "approve every step". The plugin uses `--approve-tools` and writes the rule into the task. A model can be wrong and a page can try to mislead it, so keep no accounts with saved payment methods on that desktop.
- **Ask before every step** uses NOCA's own approvals for every browser call and every change. It is a real check, and much slower. Only people can switch it.

**Failed steps.** Pages change while NOCA works, and a click may miss its element. NOCA 0.0.2 then stops, because it can't tell whether the action happened, and can't go on without asking before every step. So the plugin starts the same task again as a new attempt, at most twice. It doesn't do so after ten minutes, when the same step fails twice in the same way, or after **any** answer from a person, including one given outside Pi: the failed step might be the one that was allowed. The task is then **Stuck** and a person decides.

**Following a task.** On Linux with Native, the plugin reads the state with a read-only SQLite query inside the sandbox, through NOCA's OpenShell gateway, and waits there for a change. On the tested Ubuntu server that took under a second, against 9 to 12 for `noca task status`. On macOS or with Codex, the plugin uses NOCA’s CLI. Missing Python 3, another database schema or any doubt also means using the CLI. Starting, answering, pausing, resuming and stopping always use the CLI and its confirmations. Every target is followed on its own, also with the panel closed. After a restart of Pi this continues once someone opens a session or panel that shows the target. One task runs at a time per target; the plugin can't prevent another NOCA client from starting one at the same moment.

**Unchecked findings.** For a failed task, the Native SQLite reader uses step revisions to identify the last completed step. The CLI lists steps by ID instead. Pi reads `task result` only if `task status` shows exactly one completed step on the current attempt. It keeps only that step’s conclusion, and only if the task revision, step ID and original desktop still match. If several steps completed, the CLI cannot tell which finished last, so Pi omits the finding.

## The live desktop

Open the target, use the card in chat, or choose **+ → NOCA Desktop** in a Coding session. The pane has its own target picker. Switching or closing it closes the view, not the task. Only people who may manage the target can open a screen, and the first connection requires a press.

- **View desktop** only watches: the relay drops all keys and clicks. A lost watch may retry after 1, 2 and 4 seconds with fresh checks and one-use tickets, then offers **Reconnect**. Hiding or closing the view cancels pending recovery. A changed binding or denial stops recovery. A dropped controller never reconnects automatically. No typing or task is replayed.
- **Connection quality** samples incoming bytes/s, decoded framebuffer updates/s and browser-to-Pi round-trip milliseconds, not desktop latency. The sample time and last observed framebuffer update are separate. A dash means unavailable. Measurements run only while expanded.
- **Take control** requires a verified idle desktop or a confirmed Native pause. Resolve questions separately. Wait for active Codex work to end. Only one controller across targets on this Pi; control expires after 15 minutes. A watcher can **Request control**. The controller must **Release control** or disconnect before a new takeover. Release does not resume a task. Choose **Resume** separately. If disconnected mid-drag or mid-keystroke, verify the input state: Pi sends releases but VNC cannot acknowledge them.
- **People here** uses Pi names within the same target and workspace. Other contexts show only anonymous usage. **Share pointers** opts in to short-lived cursors. A watcher's cursor is a local overlay, not remote input.
- In **Touch controls**, choose **Direct touch** or **Trackpad**. Tap to click, use **Right click** for the next tap and **Drag lock** to drag. Use two fingers to scroll or pinch to zoom the local image. **Fit screen** resets the view. **Keyboard** provides text entry and special keys. Refocus before continuing after an interruption; check what arrived before typing more.

- **Full screen** fills the side panel in place of the NOCA page. **Exit full screen** brings the page back as it was. The picture keeps its proportions, so widen the panel to enlarge it.
- **Paste** with ⌘V, Ctrl+V or the button. The text, at most 10,000 characters, is typed as keys and never enters the desktop's clipboard, which NOCA's model can read. A final line break is removed; others become Enter. Letters, digits, ASCII symbols and Italian accents were tested. Rare characters can go missing, so check them.
- The path is browser → Pi's authenticated socket → Pi's server → the machine → the desktop's VNC. There is no new port and no tunnel to start. The server reads the VNC password from `noca vm credentials` for each opening, and it never reaches the page. The machine needs `nc`.
- Each address works once, for one minute. Changing the target’s SSH connection closes its views. While a view is open, Pi checks the machine and desktop again every 15 seconds and closes the view if the check fails. At most four views per target. The clipboard, screen size and power commands don't pass.
- The page needs HTTPS or localhost. Test your phone and input method on a disposable desktop before relying on them.

**Signing in to a site** such as Booking.com: use a desktop kept for that, take control while no task is running, check the address and sign in on the site itself, with MFA if it offers it. Never put passwords, codes or tokens into the chat or a task, and don't save them in the browser. Pausing is cooperative: **Pause requested** is not yet **Paused**. The browser can stay signed in after the task, so the model may see what is on the screen and the agent can act with that account. Sign out when you are done. Don't use it for financial accounts.

## A target's own SSH connection

Optional. Wait for a task to end or stop it before switching accounts. This gives a target an address and a key of its own, so that you don't need an SSH host in Pi, which would also give agents a terminal and files there. Find it under **Connection and details**; it opens by itself while something is left to do.

1. Enter host, port and user (on Linux usually lowercase) and press **Save connection**. Pi makes an ed25519 key for this target only.
2. Run the command shown on that machine. `restrict` rules out terminals and forwarding, but the key can still run **any** command as that user, also `sudo` where that asks for no password. The plugin uses it for NOCA only.
3. **Test connection** shows the host's fingerprint. Compare it with `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` run on that machine, then press **Trust this key**. The target uses the connection only after a successful test.

- The private key is encrypted in Pi's vault and never reaches pages, agents or logs. During a command it is in a private temporary file (0600), deleted afterwards. Your own SSH keys, agent and settings are not used.
- With its own connection the **target's** rights decide: whoever may use it runs the plugin's NOCA commands there, without access to a machine of your Pi. Whoever sees the target sees the address and the public key.
- People with Editor can change it. Agents need Admin in the session, which a person grants and can take back.
- If the host key changes, commands stop until the new one is accepted. An error never falls back to the machine; press **Use the machine instead** for that. After **Replace key** or a removal, delete the old line from `~/.ssh/authorized_keys`.

## Rights and errors

People who can make targets and use the machine can find desktops on it. People who may read a target see its profile; Editors can operate it. Agents list visible targets with `hikma__noca__target__desktops`. Agents with `use` on the target and `work` on the machine have the tools `hikma__noca__target__inspect`, `__status`, `__start` and `__live`; `start` only for a Native target that allows it. Pi checks the machine's rights again at every command. Rights on Pi's other tools, such as the shell, are separate, and the plugin doesn't replace the machine's own policies.

Most NOCA commands allow 90 seconds; confirmed creation can run for 30 minutes. Command output is limited to 1,048,576 characters. For live and infrastructure checks the machine reduces up to 32 MiB of task history to IDs and states before that limit applies. A missing, oversized or ambiguous task list cannot prove idle. After an error or timeout, check the state before trying again: a start can have worked although its answer was lost. The plugin retries reads and delivery of news, and can start a new attempt after a failed step as described above. It never resends an answer or repeats a start just because its confirmation was lost. States, names and confirmations are checked against the NOCA version above. Never switch off signature checks to get past an error.

## Back out safely

Close the pane or leave the optional setup sections closed to stop using them. Before changing versions, stop or finish work, close all views and wait for infrastructure commands. Back up Pi state before upgrading. Disable the plugin to remove its surfaces, or restore a compatible plugin and matching Pi backup while stopped. Pi's backup does not restore NOCA or undo remote actions. Verify the actual tasks, questions and resources before reconnecting; never replay an uncertain start, answer or infrastructure change.

## Develop

Node 26.15.1 or newer, Python 3 and Pi Roam 1.12.0:

```bash
npm ci --ignore-scripts
npm run check
npm test
npm run test:page
```

The tests use a temporary Pi server, a simulated NOCA and Chrome or Chromium (`CHROMIUM_BIN` if it isn't found).
