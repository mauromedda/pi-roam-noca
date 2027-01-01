import { invalid } from "@earendil-works/pi-roam/v1";
import { activeTask, type Cli, cliFailure, status } from "./cli.ts";
import type { Profile, Run } from "./contract.ts";
import { handoffMessages } from "./handoff-messages.ts";

export { activeTask };

/** runOn and dedicated SSH both start in the account's home. Resolve on the far end, independently
 * of any Pi machine ID, DNS alias or SSH key. Nothing identifying the host comes back in clear. */
const ACCOUNT = `import hashlib,json,os
home = os.stat('.')
account = [os.uname().nodename, os.getuid(), os.getcwd(), home.st_dev, home.st_ino]
print(hashlib.sha256(json.dumps(account).encode()).hexdigest())`;

export async function accountId(cli: Cli): Promise<string> {
	const id = (await cli(["-IB", "-c", ACCOUNT], "python3")).trim();
	if (!/^[\da-f]{64}$/.test(id)) throw cliFailure();
	return id;
}

export const changing = () =>
	invalid("args", "NOCA resource busy or change unconfirmed", { message: handoffMessages.message("changing") });

/** Never borrow a follower read or infer that a pause request stopped the runner. A fresh task list
 * covers other targets and clients; a pause must also match the full status of this exact attempt. */
export async function controlAttempt(profile: Profile, cli: Cli, open?: Pick<Run, "state" | "task" | "question">) {
	const busy = () =>
		invalid("args", "NOCA is not verified idle or paused", {
			message: handoffMessages.message(profile.runtime === "codex" ? "codexBusy" : "notIdle"),
		});
	const active = await activeTask(profile, cli);
	if (open && (open.state !== "paused" || open.question || active?.task !== open.task)) throw busy();
	if (!active) return null;
	if (profile.runtime !== "native" || active.state !== "paused") throw busy();
	const seen = await status(profile, cli, active.task);
	if (seen.state !== "paused" || seen.question || seen.recovery || seen.runner) throw busy();
	return active.task;
}
