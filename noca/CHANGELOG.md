# Changelog

## Unreleased

- Open a NOCA Desktop pane next to chat. Watch-only recovery rechecks the desktop and access. Inspect connection quality, use touch or trackpad mode and type with a soft keyboard.
- Control is exclusive on a Pi server. Pause Native and wait for confirmation before taking over. Release control before resuming. See who's watching and optionally share pointers.
- The new-target form adds operator steps, diagnostics, a map and separately authorized synthetic model tests. Admins can preview, confirm and verify supported sandbox, Multipass and link changes.
- A new server-only record keeps pending dispatch guards across restarts. Saved targets and task history are unchanged. Control, tickets, cursor positions and infrastructure jobs are not restored.
- Requires Python 3 on the NOCA machine for discovery, setup and live desktop checks. No change of automation engine. Live qualification remains open; see [PR #1](https://github.com/mauromedda/pi-roam-noca/pull/1).

## [0.12.2]

- When a task fails, the card and chat can show an unverified finding from the last completed step separately from the error. The task stays failed. Pi omits the finding if it cannot tell which step finished last.
- Common model, planning and service errors are explained in plain language. An HTTP 400 can have more than one cause.

## [0.12.1]

- After a lost start reply or restart, Pi checks the original task ID without reading the full task list. Late questions still reach the person. After five minutes only a verified Native database read can confirm absence. If the start is still uncertain, a person can **Set aside** the attempt without stopping or repeating it. Both outcomes tell the starter and reopen the task box.
- Pi checks the sandbox and desktop again between stopping a failed attempt and starting another. A busy retry tells the starter. Codex runner conflicts also show as busy.
- Task and question labels stay with the original desktop. A live viewer shows its current connection. The panel omits repeated labels, and question markers name the desktop only when several ask at once.
- `desktops` and `status` identify the desktop where the task ran. The panel explains how to check an unknown system.
- macOS uses the NOCA CLI for task status. The Native fast read is Linux-only.

## [0.12.0]

- Pick one or more NOCA desktops on each Pi machine with **Find desktops**. Manual entry and existing targets still work.
- The same sandbox name works on different machines. When two targets share one sandbox, NOCA reports that it is busy rather than starting a second task.
- Chat cards, questions and the panel identify the desktop, machine and system. The new `desktops` tool and updated commands help agents choose without waiting for each machine to answer.
- Tasks keep their original names and stay tied to the same sandbox and desktop. Finish or stop older tasks before updating: tasks from before 0.12 cannot be resumed or started again. Changing the connection closes open views. Agents show the card while NOCA is still starting.
- Desktops without a NOCA screen say where to watch instead. This version introduced a Native fast read for Apple Silicon, removed in 0.12.1.

## [0.11.0]

- A question from NOCA appears once, in the chat that started the task, with its full text, and is answered there or in the panel. Older cards only point to it. It no longer starts an agent's turn, so it stays the newest message.
- A marker under the message box stays while the question is open and leads to it.
- The state is read in under a second instead of 9 to 12, and arrives as soon as it changes. A slow target doesn't hold up the others. Where the fast read isn't safe, the plugin uses `noca task status`.
- Every answer counts for one question of one attempt. Before it is sent, the plugin checks that NOCA still waits for it. An unconfirmed answer is never sent again.
- **Resume** appears only if NOCA has the answer and didn't go on. **Check again** and **Stop task** are there whenever a wait takes long.
- Fewer restarts: at most two, never after ten minutes, after the same failure twice or after an answer from a person. NOCA no longer uses `scroll_to_text`, and reads the page again after every click.
- The card says which step NOCA is at, why it started again and, once the task is over, how long each stage took.
- News for an agent isn't lost if its session doesn't answer or Pi restarts, and doesn't arrive twice.
- All documentation, the skills and the skill installer are in English.

## [0.10.0]

- An agent that starts a task no longer has to poll it: when the task ends, stops or asks something, NOCA writes to that session's conversation and its agent goes on from there.
- New tool `live`: shows the live desktop, the current task and its questions on a card in the conversation. The desktop opens only when the person presses the button.
- Questions can also be answered in the conversation, always by people only.
- `status` accepts `wait`, for subagents and scripts that need the result.
- Commands `/noca`, `/noca-sessions` and `/noca-live [name]`, and the skill `noca` for other agents. `npm run skills -- --user` installs them for all sessions of this Pi.

## [0.9.0]

- NOCA stops at the first source that answers the request, without checking again elsewhere, and leaves slow sites.
- The card shows the current step and how long NOCA has been working.

## [0.8.1]

- An interrupted drag in the desktop no longer leaves an invisible layer that blocks clicks.

## [0.8.0]

- NOCA works on its own by default and asks only before actions with a lasting effect: paying, booking, sending, signing up, changing or deleting something elsewhere. **Ask before every step** stays available, and is off.
- NOCA's questions appear at the top of the panel and are answered there: Yes, No or a text. Only people can answer.
- A failed page step no longer stops the task: the server goes on by itself, up to five times, never after a person has allowed a lasting action.
- The server follows the current task also with the panel closed. The panel always shows it, whoever started it. Removed the search by ID.
- NOCA is told the current date and time.

## [0.7.0]

- Redesigned panel. At the top the live desktop in 16:9, with an invitation to open it and a bar with the state, the mode, **Paste**, **Full screen** and **Close desktop**. Below it the tasks and **Check target**; in a wide panel the two stand side by side.
- New tasks go into a text box with **Start task**. The panel makes the task's ID and shows it as a detail. **Find an earlier task** reads a task by its ID.
- A task card with the state in words, open requests, the result and only the actions that fit the state. After **Start task** or **Resume** the state refreshes by itself every 4 seconds until the task ends or waits for a person. It stops at the first error and while the panel is hidden.
- **Run without asking** beside the box, always with its consequence and highlighted while it is on.
- **SSH connection** and technical data under **Connection and details**, closed unless the connection needs attention.
- After full screen the picture fills its frame again, also in a wide panel.
- Removed the required **Task ID** field and the need to empty the goal before **Resume**.

## [0.6.1]

- **Full screen** fills the side panel in place of the NOCA page and leaves the chat visible. **Exit full screen** brings the page back as it was, on the same connection.

## [0.6.0]

- Removed pre-approved tasks, the initial ones and the approval cards. One switch per target replaces them, **Run without asking**, for people only and off at first.
- Full screen also in the Pi app for Mac and on iPhone, where pages have no browser full screen: the desktop fills the window.
- Paste into the VM with ⌘V, Ctrl+V or the button. The text is typed and doesn't pass through the VM's clipboard.
- Keys arrive as characters, so keyboards other than US ones write the right symbols.

## [0.5.0]

- The VM's live desktop inside Pi, to watch or control, with full screen. It replaces the manual tunnel. The server filters the input of people who only watch, and the VNC password never reaches the page.
- Pre-approved tasks from the conversation: the agent proposes (`propose`), a person approves on the card in the chat. `forget` removes one. The form in the panel is gone.
- New dependency: `@novnc/novnc` 1.5.0 (MPL-2.0).

## [0.4.0]

- A target's own SSH connection: address, user and a dedicated ed25519 key, without Pi's general SSH host. The private key stays encrypted in Pi's vault.
- The host key is pinned after confirmation, a test is required before use, and nothing falls back silently to another machine.
- Tools for agents: `connection`, `connect`, `check_connection`, `trust_host`. Changes need Admin.

## [0.3.0]

- Pre-approved tasks: a person saves a goal once, then runs it with a click or lets an agent run it without a confirmation at every step. Six initial tasks that only search.
- An option, for people only, to run a single new task without confirmations.
- Tools for agents: `saved` and `run`. Agents can't create or change pre-approved tasks.

## [0.2.0]

- Optional Native desktop for people who may use it: a check of the target, a guide to the SSH tunnel and noVNC on loopback in a separate tab. The viewer sends Pi no credential and no picture.
- Cooperative pause of Native tasks, telling a request from a confirmed pause.
- Installation from a folder with one command, and instructions for signing in to sites by hand.

## [0.1.0]

- NOCA Native and Codex targets, a local orchestrator or one over Pi's SSH, task control and configuration skills.
