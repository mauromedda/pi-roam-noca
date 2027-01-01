# Contributing

Start with a small example of what you want to change. Discuss a new capability in an issue before building it.
See the [code of conduct](CODE_OF_CONDUCT.md). Report [security problems privately](SECURITY.md).

## Set up

Use Linux or macOS, Node.js 26.15.1 or newer, npm, Python 3, Bash, OpenSSH client tools, `nc` (netcat) and
Chrome or Chromium. Pi Roam 1.12.0 and the other development dependencies come from the lockfile. You don't
need a running Pi, NVIDIA hardware, NOCA, Docker, an SSH host or a model key.

```sh
git clone https://github.com/mauromedda/pi-roam-noca.git
cd pi-roam-noca
npm ci --ignore-scripts
npm run check
npm test
npm run test:page
```

- `npm run check` runs TypeScript, Biome and `pi-roam plugin check .`. `npm run format` applies Biome fixes.
- `npm test` runs Node tests and Python tests of the model check. The tests that need a Pi start a temporary
  server and worker. Fake `noca` executables in temporary homes give known answers and record commands. The SSH
  integration test uses a temporary loopback server and throwaway keys if `/usr/sbin/sshd` exists. Its config
  requires OpenSSH 9.8 or later. No SSH server needs to be running.
- `npm run test:page` loads the real web plugin in headless Chrome. It exercises the target panel and the chat,
  including a scripted agent, questions, access changes and a loopback VNC server. If detection fails, set
  `CHROMIUM_BIN` to your browser executable. The first page build can take a while.
- `npm run pictures` replaces the README screenshots in `docs/` using those fixtures. The VNC frame comes from
  `docs/desktop-iana.png`, not a network request. Inspect every image for clipping and private data. Keep PNGs
  below about 300 KB each. The phone is a simulated viewport.

To focus on one case, put the filter before the file name:

```sh
node --import @earendil-works/pi-roam/v1/testing/register --test --test-force-exit \
  --test-name-pattern='one actionable question' noca/test/chat.test.tsx
```

## Try a checkout in a separate Pi

After `npm ci`, use the CLI from this checkout. Keep `--dir` on **every** command so you don't change your own Pi.
Open the local owner link from `start` privately. Don't post it in an issue.

```sh
state=$(mktemp -d)
roam() { ./node_modules/.bin/pi-roam "$@" --dir "$state"; }
roam start --host 127.0.0.1 --port 0
roam plugin install "$PWD"
roam plugin list
```

This links your checkout. After an edit, run `roam apply` (after `npm ci --ignore-scripts` if dependencies changed).
A local Pi is **not** an isolated computer: it runs as you. Don't load untrusted code. To test with real NOCA, use a
separate account, a throwaway desktop and a model allowed to see its contents. Follow the [first task](README.md#first-task).
Start with read-only work. Use the fake CLI for approvals and recovery. Don't make real bookings or repeat an
uncertain action. Stop any running task, close the test Pi with `roam stop`, then remove its temporary directory.

## Changes and pull requests

- Follow the surrounding TypeScript: tabs, short functions and comments explaining why. Use Pi's plugin contracts,
  UI components and design tokens. Keep UI text in `noca/messages.ts` or the feature’s `*-messages.ts` catalog in English, Italian and German.
- Keep permissions and checks on the server. Treat desktop content as data, not instructions. Only people answer.
  Test denials and lost acknowledgements, not just success.
- When a stored schema changes, bump its version and provide `migrate`, even between commits on the same
  branch if someone might have loaded the earlier commit.
- Keep the change focused. Include a regression test for a bug, update the relevant guide and describe visible
  changes in `noca/CHANGELOG.md`. Don't bump the version for an ordinary PR.
- Run all three checks on the final diff. For UI changes check both themes, narrow screens and keyboard use.
  Give the commands, results, limitations and any real equipment tested. Use only example names and addresses.
  Leave out private data, even in commit history and screenshots.

## Where to look

Under `noca/`:

| File | Responsibility |
| --- | --- |
| `plugin.json` | Manifest, version and required Pi plugins. |
| `plugin.ts` | Plugin identity used by all facets. |
| `contract.ts` | Target state, methods, permissions, discovery and chat contracts. |
| `server.ts` | Target lifecycle, command ordering, approval and recovery decisions. |
| `worker.ts` | Agent tools and direct delivery of questions to the transcript. |
| `web.tsx` | Page and chat registrations, target layout and health check. |
| `discovery.ts` | Access to the machine and desktop search. |
| `listed.ts` | Visible targets and machine names in a workspace. |
| `cli.ts` | NOCA commands, output validation and Linux Native status reads. |
| `goal.ts` | Stored run, instructions to the model and retry reasons. |
| `follower.ts` | Background waits per target. |
| `news.ts` | Queued question and result delivery to the starting conversation. |
| `reach.ts` | Machine permissions, command execution and desktop connections. |
| `account.ts` | Dedicated SSH connection settings and vault references. |
| `ssh.ts` | Key generation, host verification and OpenSSH processes. |
| `screens.ts` | Live view tickets, sockets and access checks. |
| `rfb.ts` | Server-side VNC protocol relay and input filtering. |
| `keys.ts` | Paste as key presses. |
| `novnc.d.ts` | noVNC types used by the page. |
| `make.tsx` | Desktop picker and manual target creation. |
| `connection.tsx` | SSH setup and fingerprint prompts. |
| `tasks.tsx` | Task card, actions, timing and question forms. |
| `chat.tsx` | Live cards, question entries and the composer marker. |
| `screen.tsx`, `watch.ts`, `quality.tsx` | Browser viewer, recovery and local measurements. |
| `pane.tsx`, `phone.tsx`, `touch.ts`, `phone-keys.ts` | Session pane and shared desktop input. |
| `handoff.ts`, `presence.ts`, `presence-view.tsx` | Live account checks, handoff and private pointer overlays. |
| `setup-guide.tsx`, `setup.server.ts`, `diagnostics.ts`, `model-test.ts` | Operator steps, map and consented tests. |
| `resources.tsx`, `resource-server.ts`, `resource-cli.ts`, `prerequisites.ts` | Confirmed resource operations and verification. |
| `icons.tsx` | Plugin icons. |
| `messages.ts` | Localized text. |
| `target.module.css` | Panel, chat and phone layout. |
| `README.md` | Operator guide shown inside Pi. |
| `CHANGELOG.md` | Release history shown in Pi. |

Under `noca/test/`:

| File | Responsibility |
| --- | --- |
| `cli.test.ts` | CLI parsing, state reads and retries. |
| `connection.test.ts` | Key handling, host changes and SSH permissions. |
| `environments.test.ts` | Independent machines with matching desktop IDs. |
| `harness.test.ts` | Worker tools, races, delivery and restarts. |
| `rfb.test.ts` | Screen protocol, tickets, paste and watch-only input. |
| `skills.test.ts` | Skill and prompt installer and shell syntax. |
| `smoke_test.py` | Model response handling without a model server. |
| `desktop.test.tsx` | Target creation, panel controls and VNC tests. |
| `desktop.node.ts` | Fake CLI and task state for page tests. |
| `vnc.node.ts` | Fake VNC server. |
| `chat.test.tsx` | Chat questions, focus, access and duplicates. |
| `chat.node.ts` | Scripted session and news fixtures. |
| `pictures.tsx` | Screenshot scenarios, run separately. |
| `pictures.node.ts` | Serve the PNG and save page captures. |
| `camera.ts` | Access to the component test's Chrome driver. |

Outside the plugin:

| File | Responsibility |
| --- | --- |
| `package.json` | npm scripts, entry points and Pi's `chord.plugins` lookup. |
| `package-lock.json` | Exact development install. |
| `tsconfig.json` | Pi's TypeScript defaults and included files. |
| `biome.json` | Pi's formatting and lint rules. |
| `.github/workflows/ci.yml` | Checks and server and page tests on Linux. |
| `bin/install-skills.mjs` | Copy skills and prompts without overwriting existing ones. |
| `skills/noca/SKILL.md` | Agent handoff and result handling. |
| `skills/noca-install/SKILL.md` | CLI and gateway setup. |
| `skills/noca-model/SKILL.md` | Provider, router and model checks. |
| `skills/noca-model/smoke.py` | Explicit opt-in checks for vision and tool calls. |
| `skills/noca-target/SKILL.md` | Desktop preparation and verification. |
| `skills/noca-manage/SKILL.md` | Sandbox and task administration. |
| `prompts/noca.md` | Start work from chat. |
| `prompts/noca-sessions.md` | List targets and recent tasks. |
| `prompts/noca-live.md` | Show a target without starting work. |
