import { randomBytes } from "node:crypto";
import {
	allow,
	BACKGROUND_CONTEXT,
	type Ctx,
	constant,
	contribute,
	deny,
	type FacetHost,
	forbidden,
	type PiRoamPrincipal,
	type WorkspaceId,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import { Machine, type MachineId } from "@earendil-works/pi-roam/v1/environments";
import { callerKey, callerOfPrincipal, givesTo, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, type MachineKeep } from "@earendil-works/pi-roam/v1/server/environments";
import { cliFailure } from "./cli.ts";
import { nocaPlugin } from "./plugin.ts";
import { changeResource, multipassList, runOn } from "./reach.ts";
import {
	type Commands,
	idle,
	plan,
	type ResourceChecks,
	receipt,
	resources,
	type Snapshot,
	verified,
} from "./resource-cli.ts";
import { type Action, type Job, type Reading, Resources } from "./resource-contract.ts";

type Scope = { machine: MachineId; workspace: WorkspaceId };
type Context = Ctx<PiRoamPrincipal>;
type Guard = <T>(machine: string, operation: () => Promise<T>) => Promise<T>;
type RecordOfJob = { status: Job; uncertain?: Snapshot };
type Review = {
	stamp: string;
	expires: number;
	signIn: string;
	account: string;
	at: Snapshot;
	previous?: RecordOfJob;
	action?: Action;
};
const nonce = () => randomBytes(16).toString("hex");
const denied = () => forbidden("NOCA infrastructure requires a signed-in workspace Admin with machine Use");

// The person on this call, not the principal that first held the object (shared by several tabs/sign-ins).
function person(ctx: Context) {
	const principal = ctx.principal;
	if (principal?.kind !== "person" || !principal.signIn) throw denied();
	return { ...principal, signIn: principal.signIn };
}

async function commands(
	ctx: Context,
	{ workspace, machine }: Scope,
	keep: () => MachineKeep,
	dispatch?: () => void,
): Promise<Commands> {
	const principal = person(ctx);
	const tools = { things: await ctx.get(Things, {}), keep };
	const where = { workspace, profile: { machine }, caller: callerOfPrincipal(principal) };
	// Share is the workspace Admin-only tick. runOn and the two fixed infrastructure paths also re-read Use.
	async function admin() {
		const answer = await tools.things.answerOf({ workspace, thing: workspace, callerKey: callerKey(principal) }, ctx);
		if (!answer?.ticks.includes("share")) throw denied();
	}
	return {
		cli: async (args, program) => {
			await admin();
			return runOn(tools, where, args, ctx, program);
		},
		multipass: async () => {
			await admin();
			return multipassList(tools, where, ctx);
		},
		write: async (args) => {
			if (!dispatch) throw denied();
			await admin();
			return changeResource(tools, where, args, ctx, dispatch);
		},
	};
}

/** A lease on one inventory, bound to its principal/sign-in and this particular make form's machine. */
async function recheck(review: Review, cmd: Commands, checks: ResourceChecks) {
	if ((await checks.accountId(cmd.cli)) !== review.account) throw cliFailure();
	const now = await resources(cmd.cli, checks);
	if (review.at.binding !== now.binding || Date.now() >= review.expires) throw cliFailure();
	return now;
}

/** Jobs belong to this Pi server, not a held object. No polling, restart or retry ever replays a mutation. */
export function serveResources(host: FacetHost<PiRoamPrincipal>, guard: Guard, checks: ResourceChecks) {
	const jobs = new Map<string, RecordOfJob>(); // actual account, across places and machine aliases
	const life = withCancel(BACKGROUND_CONTEXT);
	contribute(host, nocaPlugin.id("resource-jobs"), (self) => {
		self.open(
			async () => life.cancel,
			(stop) => stop(),
		);
	});

	// The original RPC waits for dispatch. A server-owned root then holds both the command and its
	// verification under the same guard, even if the initiating form or its connection disappears.
	async function start(server: ServerRuntime["host"], scope: Scope, ctx: Context, review: Review) {
		const { action, account } = review;
		if (!action) throw cliFailure();
		const principal = person(ctx);
		const job: RecordOfJob = { status: { action, started: Date.now(), state: "running" } };
		jobs.set(account, job);
		const dispatched = Promise.withResolvers<void>();
		let sent = false;
		const run = async (root: Context) => {
			const connections = await server.registry(MachineConnections, root);
			const cmd = await commands(
				root,
				scope,
				() => connections.value,
				() => {
					ctx.abortSignal?.throwIfAborted();
					root.abortSignal?.throwIfAborted();
					if (sent || Date.now() >= review.expires) throw cliFailure();
					sent = true;
					dispatched.resolve();
				},
			);
			await guard(scope.machine, async () => {
				const at = await recheck(review, cmd, checks);
				await idle(at, cmd.cli, checks, review.expires);
				// Task lists can be slow. The original host, identities and links must still match.
				await recheck(review, cmd, checks);
				const args = await plan(at, action, cmd);
				try {
					const ack = receipt(at, action, await cmd.write(args));
					await verified(at, await resources(cmd.cli, checks), action, ack, cmd.cli);
					job.status = { ...job.status, state: "verified", created: ack.created };
				} catch {
					if (!sent) throw cliFailure();
					job.status = { ...job.status, state: "unknown" };
					job.uncertain = at;
					if ("vm" in action) checks.setUnsafe(at.byBox.get(action.sandbox)!.object, true);
				}
			});
		};
		const work = server.root(run, life.context, { principal }).catch(() => {
			if (!sent) job.status = { ...job.status, state: "blocked" };
		});
		await Promise.race([dispatched.promise, work]);
		return job.status;
	}

	host.serve(
		Resources,
		(scope, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			const machines = self.registry(MachineConnections);
			const connect = (ctx: Context) => commands(ctx, scope, () => machines.value);
			let held: Review | undefined;
			function take(stamp: string, ctx: Context) {
				const review = held;
				if (!review || review.stamp !== stamp || review.signIn !== person(ctx).signIn) throw cliFailure();
				held = undefined;
				if (Date.now() >= review.expires || jobs.get(review.account) !== review.previous) throw cliFailure();
				return review;
			}
			return {
				inventory: async (_args, ctx): Promise<Reading> => {
					held = undefined;
					const cmd = await connect(ctx);
					const account = await checks.accountId(cmd.cli);
					const previous = jobs.get(account);
					const job = previous?.status;
					if (job?.state === "running") return { job };
					let at: Snapshot;
					try {
						at = await resources(cmd.cli, checks);
					} catch {
						if (job?.state === "unknown") return { job };
						throw cliFailure();
					}
					if (jobs.get(account) !== previous) throw cliFailure();
					held = {
						stamp: nonce(),
						signIn: person(ctx).signIn,
						expires: Date.now() + 300_000,
						account,
						at,
						previous,
					};
					return { stamp: held.stamp, inventory: at.inventory, job };
				},
				preview: async ({ stamp, action }, ctx) => {
					const review = take(stamp, ctx);
					if (review.action || review.previous?.status.state === "unknown") throw cliFailure();
					const cmd = await connect(ctx);
					const at = await recheck(review, cmd, checks);
					await plan(at, action, cmd);
					await idle(at, cmd.cli, checks, review.expires);
					held = { ...review, stamp: nonce(), action, expires: Date.now() + 120_000 };
					return { stamp: held.stamp, action };
				},
				confirm: ({ stamp }, ctx) => start(runtime.value.host, scope, ctx, take(stamp, ctx)),
				inspected: async ({ stamp }, ctx) => {
					const review = take(stamp, ctx);
					const job = review.previous;
					const before = job?.uncertain;
					if (review.action || job?.status.state !== "unknown" || !before) throw cliFailure();
					return guard(scope.machine, async () => {
						const cmd = await connect(ctx);
						const at = await recheck(review, cmd, checks);
						await idle(at, cmd.cli, checks, review.expires);
						await recheck(review, cmd, checks);
						if (
							jobs.get(review.account) !== job ||
							before.gateway !== at.gateway ||
							before.endpoint !== at.endpoint
						)
							throw cliFailure();
						const { action } = job.status;
						if ("vm" in action) {
							const object = before.byBox.get(action.sandbox)!.object;
							if (
								object !== at.byBox.get(action.sandbox)?.object ||
								before.byVM.get(action.vm)?.identity !== at.byVM.get(action.vm)?.identity
							)
								throw cliFailure();
							checks.setUnsafe(object, false);
						}
						const status: Job = { ...job.status, state: "inspected" };
						jobs.set(review.account, { status });
						return status;
					});
				},
			};
		},
		{
			admit: ({ workspace, machine }, principal, self) => {
				const caller = callerOfPrincipal(principal);
				const no = deny("NOCA infrastructure requires a workspace Admin with machine Use");
				if (caller.kind !== "person") return constant(no);
				const yes = allow({});
				return self.derive([givesTo(self, workspace, caller)], ([answers]) =>
					Object.hasOwn(answers, workspace) &&
					answers[workspace]?.ticks.includes("share") &&
					Object.hasOwn(answers, machine) &&
					answers[machine]?.implements === Machine.name &&
					answers[machine]?.ticks.includes("use")
						? yes
						: no,
				);
			},
		},
	);
}
