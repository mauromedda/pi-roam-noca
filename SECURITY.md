# Security

## Report privately

Use **Security → Report a vulnerability** on this GitHub repository, not a public issue or pull request.
Include the plugin, Pi Roam and NOCA versions, who has which permissions, what they could do and how to
reproduce it with made-up data. Leave out keys, tokens, hostnames, raw logs and pictures of real work.
If the button is missing, ask in an issue only for a private reporting channel. Don't describe the problem there.

## What the plugin checks

- **People decide.** Only a person with Manage on the target (Editor or above) can answer through the plugin,
  change the approval setting, pause, stop or resume, or open the live desktop. That can be someone other than
  the person who asked for the task. The server checks the current attempt and question before sending an answer.
  It won't automatically send an unconfirmed answer again.
- **Agents have separate rights.** They can list targets they can read. Use lets them inspect and follow a task.
  They can start only on a Native target made with **Allow agents to start tasks**. The plugin checks machine
  access for each command on a Pi machine. A target with its own SSH connection uses the target's permissions
  instead. Limit who can talk to an agent with access. Sharing a workspace can give more sessions access.
- **Watching isn't control.** The server rejects input in watch mode. It admits a viewer through Pi with a
  single-use ticket. The server reads the VNC password from NOCA, not from chat. It doesn't send it to the browser.
  Protect the network between the machine running NOCA and the desktop: VNC itself need not encrypt the screen.
- **One controller per desktop on this server.** A control grant belongs to one signed-in connection. Automatic
  watch retries never restore it. A control request is only a notice. Names and optional cursor positions are
  scoped to a shared viewing context. Other contexts can still see anonymous use. This is not a lock against
  other Pi installations, the local user, direct VNC, shell commands or external clients. After a lost task
  dispatch, a server-only record of the target ID, resource digest and absolute deadline protects against
  duplicate work through aliases for up to five minutes, including across restart. No tickets or input are saved.
- **Setup and management.** People who can make targets and use a machine can check that account's inventory
  and routes, and can explicitly run a potentially billable synthetic model test. Restrict machine access.
  Resource changes need a signed-in workspace Admin with machine Use, a fresh preview and confirmation. A link
  grants the sandbox access to applications and accounts and installs a persistent host relay for VM transfers
  and configured host MCP servers. Infrastructure job status does not survive a Pi restart. After an interruption,
  verify actual tasks, links, policy and any partial creation privately before allowing another change.
- **A target's own SSH key** is encrypted in Pi's vault. Only its public part and the address are shown. The server
  uses a private temporary file during the connection. Compare the host fingerprint independently before trusting it.
  A changed host key blocks commands. People with Editor and agents with Admin can change the connection.
  `restrict` in `authorized_keys` still permits commands as that user. Use a dedicated account. Remove old lines
  from the host when you replace or retire a key.

## What it cannot guarantee

**The default is a rule for the model, not a lock.** Native runs with `--approve-tools`. NOCA is told to ask
before a lasting action, such as a booking or a message. The model can misunderstand or ignore this. A website,
document or tool result may try to give it instructions. Even a search can send personal data. For Native,
**Ask before every step** uses NOCA's own checks on browser calls and changes. Read the actual steps. Codex
runs without tool approvals. Only a person can start it here, but a single start gives it that power.

- **The model can see the desktop.** Assume that NOCA's model provider can receive goals, answers, screenshots,
  browser contents, clipboard data and tool output. The CLI receives task text as arguments and NOCA stores work.
  Pi keeps task state. Questions and results can stay in a conversation, including an unverified finding from a
  failed task's last completed step. Results and findings may reach a Pi agent's model. Never enter secrets in
  chat, tasks or answers. Configure model credentials in NOCA, not this plugin.
- **Use a separate desktop.** A signed-in browser gives NOCA that account's powers, including access to Pi if
  signed in there. Avoid payment methods, private files and privileged accounts. People with control can also type
  and click as that user. Pause and wait for **Paused** before taking over. Sign out when finished.
- **Check the real outcome before trying again.** A lost reply doesn't mean a click failed. Recovery can start
  a new attempt before a person has answered. Stopping a task cannot recall a message or undo an order.
- **The plugin governs only its own tools.** A shell, another plugin, NOCA's CLI and other programs on either
  machine have their own permissions. Don't grant shell access to someone you wouldn't trust with the NOCA account.

See the [operator guide](noca/README.md) for permissions, recovery and the SSH and screen paths.
