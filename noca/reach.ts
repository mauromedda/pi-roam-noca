// How the server reaches the orchestrator: the target's own SSH connection when it has one, else its Pi machine, as the
// caller and checked again for every use. Never both, and never a command string.
import {
	type Caller,
	type Context,
	type IdOf,
	invalid,
	type Reference,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { Things } from "@earendil-works/pi-roam/v1/server";
import {
	checkMachine,
	type MachineHost,
	type MachineKeep,
	machineAnswer,
	reachMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import { type Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { cliFailure, desktops, runnerBusy } from "./cli.ts";
import type { Address, Profile, Target } from "./contract.ts";
import { messages } from "./messages.ts";
import { openShellCache } from "./prerequisites.ts";
import { type Pipe, type PipeEvents, pipeOver, runNoca, sshProblem } from "./ssh.ts";

const MAX_OUTPUT = 1_048_576;
export type Own = { address: Address; hostKey: string | null; token: string; tested: boolean };
export type Tools = { things: Reference<typeof Things>; keep: () => MachineKeep; secrets: Reference<typeof Secrets> };
export type Where = {
	workspace: WorkspaceId;
	thing: IdOf<typeof Target>;
	caller: Caller;
	profile: Profile;
	own: Own | null;
	host?: MachineHost;
};
export const unfinished = () =>
	invalid("args", "The target's SSH connection is not finished: test it first", {
		message: messages.message("unfinished"),
	});

function pinned(own: Own) {
	const { hostKey } = own;
	if (hostKey === null || !own.tested) throw unfinished();
	return { ...own, hostKey };
}

type Machine = Pick<Where, "workspace" | "caller" | "host"> & { profile: Pick<Profile, "machine"> };
type Access = Pick<Tools, "things" | "keep">;

/** The machine as the caller may use it now: their Use (people) or Work (agents) is read at every call. */
async function machineOf(tools: Access, where: Machine, ctx: Context) {
	const {
		workspace,
		caller,
		profile: { machine },
	} = where;
	checkMachine(machine, caller, await machineAnswer(tools.things, workspace, machine, caller, ctx));
	const at = await reachMachine(tools.things, tools.keep(), workspace, machine, ctx);
	// Reacquire on every call, but never execute on a replacement connection after verifying the previous one.
	if (!at || (where.host && where.host !== at)) throw cliFailure();
	where.host = at;
	return at;
}

export class Occupied extends Error {}
// Only the explicit conflict for this start proves that NOCA refused it. Never propagate stderr.
function refused(args: string[], stderr: string): never {
	const [kind, action, sandbox, flag, id] = args;
	if (kind === "task" && action === "start" && flag === "--task-id" && args.length > 5) {
		if (
			stderr.includes(`sandbox ${sandbox} already has active task `) &&
			stderr.trimEnd().endsWith(`; stop, destroy, or resume that task before starting ${id}`)
		)
			throw new Occupied();
		if (id && runnerBusy(stderr, id)) throw new Occupied();
	}
	throw cliFailure();
}

/** Runs one NOCA command and answers its stdout. */
export async function runAt(
	tools: Tools,
	where: Where,
	args: string[],
	ctx: Context,
	program?: "python3",
): Promise<string> {
	const timeout = program ? 35 : 90;
	if (where.own) {
		// The target's own key reaches only this target's NOCA, so its ticks decide; no Pi machine is used.
		const to = pinned(where.own);
		const secret = { thing: where.thing, token: to.token };
		const result = await withSecret(
			tools.secrets,
			secret,
			(key) => runNoca(to, key, args, timeout * 1000, program),
			ctx,
		);
		const problem = sshProblem(result);
		if (problem)
			throw invalid("args", `NOCA's SSH connection failed (${problem}); check task status before retrying`, {
				message: messages.message(problem),
			});
		if (result.code !== 0) refused(args, result.stderr);
		if (result.stdout.length > MAX_OUTPUT) throw cliFailure();
		return result.stdout;
	}
	return runOn(tools, where, args, ctx, program);
}
export async function runOn(tools: Access, where: Machine, args: string[], ctx: Context, program?: "python3") {
	const at = await machineOf(tools, where, ctx);
	return execute(at, [program ?? binary(at), ...args], program ? 35 : 90, ctx);
}

const binary = (at: MachineHost) => `${at.home}/.local/bin/noca`;

/** Infrastructure has no target connection. Ask Multipass only for its inventory, never to change anything. */
export async function multipassList(tools: Access, where: Machine, ctx: Context) {
	const at = await machineOf(tools, where, ctx);
	return execute(at, ["multipass", "list", "--format", "json"], 30, ctx);
}

/** Keep the same host as the preflight. NOCA itself allows 20 minutes just for VM launch. */
export async function changeResource(
	tools: Access,
	where: Machine,
	args: string[],
	ctx: Context,
	dispatch: () => void,
) {
	if (!where.host) throw cliFailure();
	const at = await machineOf(tools, where, ctx);
	dispatch();
	return execute(at, [binary(at), ...args], args[1] === "create" ? 1800 : 90, ctx);
}

/** Distinguish an absent CLI from an offline machine or a refusal by NOCA. Never run a Windows shell. */
export async function findAt(tools: Access, where: Machine, ctx: Context) {
	const at = await machineOf(tools, where, ctx);
	if (at.platform === "windows") return { install: "Windows" as const, rows: [] };
	const check = await execute(at, ["/bin/sh", "-c", 'if [ ! -x "$1" ]; then uname -s; fi', "sh", binary(at)], 10, ctx);
	if (check.trim()) return { install: check.trim() === "Darwin" ? ("Mac" as const) : ("Linux" as const), rows: [] };
	if ((await openShellCache((args, program) => runOn(tools, where, args, ctx, program))) !== "ready")
		throw cliFailure();
	const rows = await desktops(async (args) => {
		const host = await machineOf(tools, where, ctx);
		return execute(host, [binary(host), ...args], 30, ctx);
	});
	return { rows };
}

async function execute(at: MachineHost, argv: string[], timeout: number, ctx: Context) {
	let output = "";
	let stderr = "";
	const result = await at.env
		.exec(
			argv,
			{
				cwd: at.home,
				timeout,
				onOutput: (text, _ctx, info) => {
					if (info.stream === "stderr" && stderr.length < 4096) stderr += text.slice(0, 4096);
					if (info.stream === "stdout" && output.length <= MAX_OUTPUT)
						output += text.slice(0, MAX_OUTPUT + 1 - output.length);
				},
			},
			ctx,
		)
		.catch(() => {
			throw cliFailure();
		});
	if (!result.ok || output.length > MAX_OUTPUT) throw cliFailure();
	if (result.value.exitCode !== 0) refused(argv.slice(1), stderr);
	return output;
}

/** Opens a byte pipe from the orchestrator to `host`:`port` (the VM's screen). */
export async function pipeAt(
	tools: Tools,
	where: Where,
	host: string,
	port: number,
	on: PipeEvents,
	ctx: Context,
): Promise<Pipe> {
	if (where.own) {
		const to = pinned(where.own);
		const secret = { thing: where.thing, token: to.token };
		return withSecret(tools.secrets, secret, (key) => pipeOver(to, key, host, port, on), ctx);
	}
	const at = await machineOf(tools, where, ctx);
	if (!at.terminals) throw cliFailure();
	// A machine offers no plain pipes to the server: a raw terminal carries every byte unchanged. The VM speaks
	// first, so nothing is written before the terminal is raw.
	const terminal = await at.terminals.open({
		cwd: at.home,
		argv: ["/bin/sh", "-c", 'stty raw -echo && exec nc "$1" "$2"', "sh", host, String(port)],
		cols: 80,
		rows: 24,
		onData: (bytes) => on.data(bytes),
	});
	terminal.exited.then(on.end, on.end);
	return { write: (bytes) => terminal.write(bytes), close: () => terminal.close() };
}
