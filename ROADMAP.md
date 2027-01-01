# NOCA Desktop roadmap

**Plan, not release notes.** The baseline is [0.12.2](noca/CHANGELOG.md). The versions below are targets, not
promises of availability. Keep NVIDIA NOCA as the only automation engine. Pi Roam lets people choose a desktop,
follow a task, answer questions and take over. NOCA decides how to do the task.

| Milestone | What a person should be able to do | Depends on |
| --- | --- | --- |
| [0.13 — Remote desktop](#013-remote-desktop) | Open a desktop beside chat, recover a dropped view and use it from a phone. | Existing Multipass viewer and Pi Roam 1.12 |
| [0.14 — Collaboration](#014-collaboration) | See who is present and safely pass control between people and NOCA. | One viewer and input path across all entry points |
| [0.15 — Setup and management](#015-setup-and-management) | Connect an existing installation or prepare a new one, diagnose it and manage the pair. | Verified resource identity and busy checks from 0.14 |

## Implementation and evidence

[PR #1](https://github.com/mauromedda/pi-roam-noca/pull/1) implements all eleven items as an **unreleased
candidate**. Its [checks](https://github.com/mauromedda/pi-roam-noca/pull/1/checks) and description track the
revision and results. The boxes below are **release gates**, not an implementation backlog. Keep them open
until the corresponding live checks and any remaining acceptance work are recorded.

| Items | Automated coverage with isolated fixtures | Still needs live acceptance |
| --- | --- | --- |
| 13.1–13.4 | [Coding pane and chat](noca/test/pane.test.tsx), [recovery](noca/test/recovery.test.tsx), [timing](noca/test/watch.test.ts), [touch and keyboard](noca/test/phone.test.tsx) | Interrupt a real watch during a read-only task. Check physical phone, keyboard and mouse. |
| 14.1–14.3 | [Relay and leases](noca/test/rfb.test.ts), [handoff](noca/test/desktop.test.tsx), [restart](noca/test/restart.test.ts), [privacy](noca/test/presence.test.ts), [pointers](noca/test/presence.component.test.tsx) | Separate people, sessions and devices on an isolated Ubuntu desktop, including Native pause through explicit resume. |
| 15.1–15.4 | [Setup](noca/test/setup.component.test.tsx), [diagnostics and synthetic responses](noca/test/setup.test.ts), [permissions and recovery](noca/test/resources.test.ts), [confirmation](noca/test/management.test.tsx) | Consented clean setup, real router/model and resource changes, then a read-only task. |

Use [the operator guide](noca/README.md#guided-setup-and-diagnostics) for the limits of the supported workflows.
The 0.12.2 live run is baseline evidence only, not a pass for this candidate.

## Ground rules

- Keep the existing target, task card, agent tools and [human approvals](noca/README.md#when-noca-asks).
  One active task per sandbox, including while paused or waiting. Never switch desktops to get around a busy one.
- Build on the authenticated noVNC relay. Only NOCA-managed Multipass desktops currently have live view.
  Other targets keep their task controls and say where to work in person. No second desktop driver or Pi agent
  tools that bypass NOCA to read the stream, type or click.
- Opening a new pane or restoring its route must not start a task, connect a screen, run a diagnostic or change
  infrastructure. Keep existing task tracking and pending notifications independent of the viewer.
- Enforce permissions and identity on the server, not just in the UI. Never put credentials, screen contents,
  pasted text, raw command output or connection tickets in telemetry, pane URLs or public test evidence.

## 0.13: Remote desktop

**Goal:** A person can watch the same task from chat, the target page or a session pane without learning a new UI.

- [ ] **13.1 — Session pane.** Register **+ → NOCA Desktop** in Coding with `SessionParts` and `sidePart`.
  Reuse the target list and `Screen` viewer. Start with one switchable pane per session on Pi Roam 1.12.
  Show the target name, machine, desktop OS and task state; put runtime and sandbox under details. Disambiguate
  identical names. The first connection requires **View desktop** or **Take control**. Switching targets closes the
  old view, not its task. Keep target selection in the pane, not in the shared target configuration.
  Preserve the panel, chat card, fullscreen, paste and manual controls. Test empty, unavailable and revoked targets.
- [ ] **13.2 — Watch-only recovery.** Distinguish connecting, watching, controlling, reconnecting and disconnected.
  Give the relay distinct, safe failure codes: `SCREEN_UNAVAILABLE` alone also covers busy and protocol errors.
  Retry a known transport loss on an established watch at most three times (1, 2 and 4 seconds), then offer
  **Reconnect**. Verify access and the original desktop binding before issuing each new single-use ticket.
  Cancel on close, target change or loss of visibility. Stop on denied access, changed binding, authentication
  failure, busy or unknown cause. Losing control requires an explicit new connection. Never replay input, an
  approval or a task. Test late replies from the previous view and one connection per attempt.
- [ ] **13.3 — Connection quality.** Show last update, round-trip time, incoming bytes/s and frame rate in a
  collapsible panel. First verify what the pinned noVNC version exposes. Label the measured path and units;
  don't call WebSocket messages frames or Pi-to-browser latency desktop latency. Show unavailable or stale values
  as such. Test with known traffic, idle periods, throttling and disconnects. Keep measurements local and bounded.
- [ ] **13.4 — Phone controls.** Offer direct touch and a relative trackpad, right click, drag lock, two-finger
  scrolling and local pinch-to-zoom/pan. Add a soft keyboard with modifiers, arrows, Tab, Escape and Enter.
  Keep the input area visible on rotation. Test accented text, composition and paste. Cancel held keys, drag and
  queued input on blur, disconnect or mode change. Local zoom must not send a shortcut to the VM. Watching sends
  no input, even if a client tries. Keep physical keyboard and mouse behavior intact.

**Where:** [web entry](noca/web.tsx), [chat](noca/chat.tsx), [viewer](noca/screen.tsx), [keys](noca/keys.ts),
[sockets](noca/screens.ts) and [input filter](noca/rfb.ts). Land 13.1 first; test 13.2 before adding gestures.

**Release check:** Open from the real **+** menu, interrupt only the viewer connection during a read-only task,
recover the same view and receive exactly one result. Verify the watch-only input count is zero. Exercise both
touch modes on a real phone and check mouse and keyboard on desktop. Record browser and OS versions separately.

## 0.14: Collaboration

**Goal:** Several authorized people can watch, but only one person or NOCA can drive through Pi at a time.

- [ ] **14.1 — One controller.** Replace independent control grants with one server-owned, expiring control lease
  per verified desktop across tabs, sessions and target aliases. Bind it to one person, sign-in and live connection.
  Resolve the machine/account and actual desktop identity, not display names. Refuse ambiguous bindings.
  Check ownership at the relay for every input, not just at connection time. Preserve the four-view limit per
  target. This coordinates clients of one Pi server, not other NOCA or VNC clients.
- [ ] **14.2 — Safe handoff.** Serialize control changes and task transitions against the same resource. Apply the
  rules below to every entry point, including retries, answers that would restart work, and commands from agents.
  Release input and invalidate old grants on disconnect, expiry, sign-out, revoked rights, rebinding or restart.
  Never restore control automatically. Do not lose or answer a pending human question during a handoff.
- [ ] **14.3 — Presence and named pointers.** Show authorized participants, their roles and who has control.
  Draw optional, rate-limited pointer overlays relative to the desktop image, accounting for letterboxing, zoom
  and rotation. A spectator's pointer never moves the VM mouse. Use Pi identities, not client-supplied names.
  Do not persist coordinates or disclose names across private sessions; show **In use** when identity is hidden.

| Transition | Required behavior |
| --- | --- |
| NOCA → person | A person requests **Pause** for Native. Require a fresh `paused` state for that attempt or verified idle before granting control. `pause_requested`, waiting, uncertain or stale is not enough. Active Codex has no pause: wait for it to end. |
| Person → person | Request, then explicit release or transfer. Retire the old grant before accepting new input. A late ticket, key or paste from the old controller has no effect. |
| Person → NOCA | Release control first. Recheck the task, desktop and rights. A person explicitly chooses **Resume** for a paused task. Closing a tab is not permission to resume. |

**Where:** [target contract](noca/contract.ts), [task transitions](noca/server.ts), [viewer connections](noca/screens.ts)
and [task actions](noca/tasks.tsx). Prove the server rules before exposing transfer controls.

**Release check:** Race two people, two tabs and two aliases against starts, retries and resumes. Exactly one input
source wins; the others remain read-only. Same-named desktops on separate hosts remain independent. Verify that
spectator pointers send zero VM input, stay aligned after zoom and rotation, and disappear on disconnect. Test
private sessions, expiry, an interrupted drag, revocation during paste and a server restart. On isolated Ubuntu, run
Native pause → human input → transfer → release → explicit resume, with one result in the original conversation.

## 0.15: Setup and management

**Goal:** A person can tell what runs where, what is missing and which action will change it.

```text
Pi target → machine/account running NOCA → OpenShell gateway → sandbox ↔ desktop
                                                               │
                                                               └→ router → model provider
```

A **sandbox** runs the agent. The **desktop** runs the browser and apps. The **target** is Pi's saved choice of
machine, runtime, sandbox and desktop. Show the desktop name first, with these details available on demand.

- [ ] **15.1 — Guided setup.** Extend **Find desktops**. Offer **Use an existing pair** first, with no provisioning.
  For a new setup, guide the operator through [requirements and verified installation](skills/noca-install/SKILL.md),
  gateway, [model routes](skills/noca-model/SKILL.md), [desktop](skills/noca-target/SKILL.md) and
  [sandbox linking](skills/noca-manage/SKILL.md). Show the next action and recheck after each step. Leave privileged
  installation, passwords, trust decisions and model credentials with the operator. Preserve manual setup and
  explain provisioning limits without rejecting working pairs. Keep agent starts opt-in.
- [ ] **15.2 — Diagnostics.** Separate **Check status** from **Run a test**. Report CLI/version, gateway, router,
  configured aliases, sandbox verification, mutual links and all three desktop controllers individually. A missing
  controller is not green. Require listening, owned, live and ready for each. A route is not proof of inference.
  Keep `router probe` in the operator guide: it can start services and change policy. Before an opt-in model test,
  show the synthetic input, destination and possible cost. Check vision and tool calls over Chat Completions on
  both Native aliases (`noca/planning`, `noca/general`); use Responses on `noca/general` for Codex. Never send a
  real screenshot as a diagnostic.
- [ ] **15.3 — Infrastructure map.** Render the relationships above from the same authorized readings as the
  diagnostics, with an equivalent keyboard-accessible list. Show timestamps, busy, unlinked, mismatched,
  unreachable, stale and unknown states. Filter by access before drawing edges. A stalled host must not block others.
- [ ] **15.4 — Manage resources.** Inventory first. Then support creating a Native sandbox, preparing or registering
  a desktop, linking a free pair and explicitly unlinking an idle pair. Use supported NOCA operations only. Require
  a human-only infrastructure permission distinct from managing a target. Preview resources and impact, then ask
  for confirmation. Serialize changes with starts, control grants and other changes across aliases. Recheck access,
  identity, tasks, viewers and links before acting. Refuse ambiguous, busy or unverified resources. Never silently
  relink. Track long operations beyond the pane lifetime. A 90-second CLI timeout does not mean creation failed.
  Check NOCA's state before offering another action. Leave destruction and shared service
  changes in the operator guide. Removing a Pi target must not delete its sandbox or desktop.

**Where:** [picker](noca/make.tsx), [discovery](noca/discovery.ts), [CLI](noca/cli.ts) and [machine access](noca/reach.ts).
Build 15.1–15.3 without infrastructure writes. Ship 15.4 only after permission and recovery tests pass.

**Release check:** Test an existing pair, clean setup, duplicate names, missing services, denied access, partial
creation and a lost reply. Race unlink against a task start through another alias. Verify no hidden provisioning,
model request, repeated write or secret in output. With explicit consent, use an isolated installation to link a
new pair and complete a read-only task.

## Release checklist for every milestone

1. Review the integrated diff and preserve existing chat, panel, permissions, recovery and approval behavior.
   Version stored changes and test upgrades from the previous release, including a pending question. Document
   how to disable the new surface or restore a compatible backup without replaying work.
2. Follow [Contributing](CONTRIBUTING.md#set-up). On the final revision run `npm run check`, `npm test` and
   `npm run test:page`. Add automated failure cases alongside the happy path. Exercise registered entry points
   with the fake CLI and loopback VNC server, not just standalone components.
3. Check narrow and wide layouts, light and dark themes, keyboard-only use, Escape, focus and draft preservation.
   Cover English, Italian and German. Distinguish unavailable, loading, empty and denied states.
4. Record the exact revision, versions, CI link, simulated coverage, live checks and untested boundaries.
   Use approved throwaway resources only. If a required live check is missing, keep the item open. Update the
   [operator guide](noca/README.md), [security notes](SECURITY.md), changelog and [test matrix](README.md#tested-and-not-tested)
   as behavior ships. Never mark a planned feature as tested.
