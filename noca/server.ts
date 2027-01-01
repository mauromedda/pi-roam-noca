import { createHash, randomBytes } from "node:crypto";
import {
	bool,
	type Ctx as CallCtx,
	defineFacet,
	forbidden,
	invalid,
	nul,
	type PiRoamPrincipal,
	union,
} from "@earendil-works/pi-roam/v1";
import { callerOf, givesTo, ServerRuntime, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { account, Connections } from "./account.ts";
import {
	type Cli,
	cliFailure,
	identity,
	pause,
	type Reading,
	replaced,
	respond,
	resume,
	services,
	start,
	status,
	stop,
	TaskNotFound,
} from "./cli.ts";
import {
	hostLabel,
	type Profile,
	RUN,
	type Run,
	START_CHECK_MS,
	type Stage,
	Stored,
	Target,
	WORKING,
} from "./contract.ts";
import { openShellCache } from "./diagnostics.ts";
import { Prepare, serveDiscovery } from "./discovery.ts";
import { ENDED, Follower, job, serveFollower, WAITING } from "./follower.ts";
import { type Agent, expired, failureKeys, goalOf, goesOn, KeptRun, NO, reasonOf, YES } from "./goal.ts";
import { accountId, activeTask, changing, controlAttempt } from "./handoff.ts";
import { messages } from "./messages.ts";
import { type Pending, serveNews, withNews } from "./news.ts";
import { nocaPlugin } from "./plugin.ts";
import { Occupied, runAt, type Tools, type Where } from "./reach.ts";
import { serveResources } from "./resource-server.ts";
import { Screens, serveScreens } from "./screens.ts";
import { serveSetup } from "./setup.server.ts";

const Profiles = nocaPlugin.thingValue(Target, "profiles", {
	version: 2,
	schema: Stored,
	empty: null,
	migrate: (old) => old as Profile | null,
});
type Ctx = CallCtx<PiRoamPrincipal>;
const AskEveryStep = nocaPlugin.thingValue(Target, "ask-every-step", { version: 1, schema: bool(), empty: false });
const TIME_LIMIT = "A page step failed. NOCA does not start another attempt after 10 minutes.";
const findings = ({ state, conclusion, partial }: Pick<Reading, "state" | "conclusion" | "partial">) => ({
	...(conclusion ? { conclusion } : {}),
	...(state === "failed" && partial ? { partial } : {}),
});
const askable = (state: string) => WAITING.has(state) || state === "paused" || state === "interrupted";
const sameRequest = (q: NonNullable<Run["question"]>, other?: Run["question"]) =>
	q.id === other?.id &&
	q.kind === other.kind &&
	q.text === other.text &&
	JSON.stringify(q.steps) === JSON.stringify(other.steps);
const FREE = new Set([...ENDED, "stuck"]);
const ended = (state: string) => FREE.has(state) || state === "interrupted";
// Ownership can be missing or stale. After five minutes a manual resume sends no decision and NOCA's lock rejects a second runner.
const canResume = (since: number | undefined, seen: Reading, observed = Date.now()) =>
	since !== undefined && observed - since > (seen.runner === false ? 90_000 : 300_000);
const unaccepted = (run: KeptRun) =>
	run.state === "submitted" &&
	run.stages.findLast((s) => s.stage === "requested" || s.stage === "accepted")?.stage !== "accepted";
const uncertain = (run: KeptRun) => run.state === "unconfirmed" || unaccepted(run);
const watching = (run: KeptRun) =>
	!!run.binding &&
	(run.state === "unconfirmed" ||
		WORKING.has(run.state) ||
		run.state === "answering" ||
		run.state === "resuming" ||
		(WAITING.has(run.state) && !run.question));
const stage = (stage: Stage["stage"]): Stage => ({ stage, at: Date.now() });
export const Runs = nocaPlugin.thingValue(Target, "run", {
	version: 6,
	schema: union([KeptRun, nul()]),
	empty: null,
	migrate: (old, from) => {
		if (!old) return null;
		if (from === 5) return old as KeptRun; // Existing runs and pending news have no partial result.
		// No original sandbox ID before 0.12. Preserve results but never invite an answer or resume.
		if (from === 4) return { ...(old as KeptRun), question: null };
		const { news, answers, agreed, ...run } = old as KeptRun & {
			agreed?: boolean;
			answers?: unknown[];
			news?: { id: string; state: string; question?: { id: string; text: string }; conclusion?: string };
		};
		const outbox: KeptRun["outbox"] = [];
		if (news && run.by)
			outbox.push({
				legacyId: news.id,
				by: run.by,
				attempt: run.task,
				task: run.first ?? run.task,
				goal: run.goal,
				state: news.state,
				...(news.question ? { question: { ...news.question, task: run.task } } : {}),
				...(news.conclusion ? { conclusion: news.conclusion } : {}),
			});
		// Old questions may be truncated: never invite approval of the old text.
		return {
			...run,
			started: run.started ?? run.at,
			hadInput: !!(agreed || answers?.length),
			question: null,
			answered: [],
			here: false,
			stages: [],
			failures: [],
			outbox,
		};
	},
});
export default defineFacet((host) => {
	const follower = new Follower();
	serveFollower(host, follower);
	const deliver = serveNews(host, follower, Runs);
	const screens = new Screens();
	serveScreens(host, screens);
	serveDiscovery(host);
	serveSetup(host);
	serveResources(host, screens.withInfrastructure.bind(screens), {
		accountId,
		activeTask,
		openShellCache,
		setUnsafe: screens.setUnsafe.bind(screens),
	});
	thingServer(host, Target, {
		values: [Profiles, AskEveryStep, Runs, Connections],
		making: async ({ thing, input, by, workspace }, ctx) => {
			const profile = await (await ctx.get(Prepare, {})).profile({ workspace, caller: callerOf(by), input }, ctx);
			await Profiles.start(thing, profile, ctx);
		},
		deleted: async (thing) => screens.drop(thing),
		implement: ({ thing, caller, workspace, self }) => {
			const profiles = Profiles.at(self, thing);
			const saved = profiles.value;
			const careful = AskEveryStep.at(self, thing);
			const kept = Runs.at(self, thing);
			const connection = Connections.at(self, thing);
			const secrets = self.get(Secrets, {});
			const machines = self.registry(MachineConnections);
			const tools: Tools = { things: self.get(Things, {}), keep: () => machines.value, secrets };
			const signIns = self.get(SignIns, {});
			const runtime = self.registry(ServerRuntime);
			const rights = givesTo(self, workspace, caller);
			function where(profile: Profile): Where {
				return { workspace, thing, caller, profile, own: connection.value.value };
			}
			/** The target and NOCA's CLI for it, as this caller may use them now. */
			function reach(ctx: Ctx, tick: "use" | "manage" = "use") {
				const profile = saved.value;
				if (!profile) throw cliFailure();
				const at = where(profile);
				const cli: Cli = (args, program) => {
					// Another caller's pending command or a slow status read may have outlived this role.
					if (!rights.value[thing]?.ticks.includes(tick) || ctx.abortSignal?.aborted) throw cliFailure();
					if (at.own !== connection.value.value) throw cliFailure();
					return runAt(tools, at, args, ctx, program);
				};
				return { profile, cli, where: at };
			}
			// Check and act through one connection. Only a person's Check target accepts a replacement VM.
			async function checked(ctx: Ctx, run?: KeptRun, route = reach(ctx), accept = false) {
				const { where, profile, cli } = route;
				const { object, desktop, binding, resource } = await identity(profile, cli)
					.then(async (pair) => {
						// Only Multipass pairs support a relay. Existing non-live targets can still use the CLI
						// without host Python; there is no control lease to reconcile on those desktops.
						const account = pair.desktop.live
							? await accountId(cli)
							: where.own
								? [where.own.hostKey, where.own.address.user]
								: profile.machine;
						return { ...pair, resource: JSON.stringify([account, profile.vm]) };
					})
					.catch((error) => {
						screens.drop(thing);
						throw error;
					});
				if (where.own !== connection.value.value) throw cliFailure();
				screens.drop(thing, binding, resource);
				// Check target and View can discover a move while the old task is awaiting input.
				const open = kept.value.value;
				if (!run && open?.binding && !ENDED.has(open.state)) run = open;
				if (run && run.binding !== binding) {
					if (run.binding && same(run)) {
						const { sending: _, partial: _partial, ...rest } = run;
						const moved = { ...rest, state: "moved", question: null };
						await save(ENDED.has(run.state) ? moved : withNews(moved), ctx);
						follow(ctx);
					}
					throw invalid("args", "This task belongs to another NOCA", { message: messages.message("moved") });
				}
				const prior = saved.value?.desktop;
				if (prior?.created !== desktop.created || prior.live !== desktop.live || prior.system !== desktop.system) {
					if (prior && !accept) throw replaced();
					await profiles.update((p) => p && { ...p, desktop }, ctx);
				}
				return { ...route, binding, desktop, resource, object };
			}
			// An open task, especially an unanswered question, must stay on the original account.
			function mayMove() {
				const run = kept.value.value;
				if (run && !ENDED.has(run.state)) throw busy();
			}
			async function changedAccount(ctx: Ctx) {
				if (saved.value?.desktop)
					await profiles.update((p) => {
						if (p) delete p.desktop;
						return p;
					}, ctx);
			}
			const inTurn = <T>(work: () => Promise<T>) => follower.inTurn(thing, work);
			const modifying = <T>(work: () => Promise<T>) => inTurn(() => screens.withTarget(work));
			const mayStart = () =>
				caller.kind !== "agent" || (saved.value?.runtime === "native" && saved.value.agentStart === true);
			const unattended = () => saved.value?.runtime === "native" && !careful.value.value;
			function current(shown?: string) {
				const run = kept.value.value;
				if (!run) throw invalid("args", "There is no current task", { message: messages.message("noRun") });
				if (shown !== undefined && shown !== (run.first ?? run.task)) throw busy();
				return run;
			}
			const same = (run: KeptRun) => run.task === current().task && run.at === current().at;
			const guard = (run?: KeptRun) => ({
				binding: run?.binding,
				current: () => !!run && same(run) && run.binding === current().binding,
			});
			const agentOf = (ctx: Ctx, conversation?: Agent["conversation"]): Agent | undefined =>
				ctx.principal?.kind === "worker" && conversation
					? { session: ctx.principal.session, conversation, workspace }
					: undefined;
			const held = (run: KeptRun | null) =>
				run && !ENDED.has(run.state) && run.state !== "unconfirmed" ? run.task : undefined;
			const busy = () =>
				invalid("args", "The target's current task has not ended", { message: messages.message("busy") });
			const noQuestion = () =>
				invalid("args", "This question is not open any more", { message: messages.message("noQuestion") });

			/** The first target hold after a restart also wakes the starter's undelivered news. */
			self.onLive(async (ctx) => {
				let run = kept.value.value;
				if (!run) return;
				// A crash can leave only the request. Wait behind any live Start; a previous attempt's acceptance doesn't count.
				if (run.binding && unaccepted(run)) {
					await inTurn(async () => {
						if (unaccepted(current())) await kept.update((now) => now && { ...now, state: "unconfirmed" }, ctx);
					});
					run = current();
				}
				deliver(runtime.value.host, thing, run.outbox);
				if (run.by && watching(run))
					follower.follow({
						workspace: run.by.workspace,
						thing,
						principal: { kind: "worker", session: run.by.session },
					});
				else if (!run.by && run.binding && run.state === "unconfirmed" && caller.kind === "person")
					follower.follow({ workspace, thing, principal: { ...caller, name: "" } });
			});
			function follow(ctx: Ctx, acted = false) {
				const run = current();
				if (ctx.principal && watching(run)) follower.follow({ workspace, thing, principal: ctx.principal }, acted);
				else follower.leave(thing);
				deliver(runtime.value.host, thing, run.outbox, !!ctx.value<boolean>(job));
			}
			/** Only mutations and recording a changed snapshot run on the target's line. */
			const save = async (run: KeptRun, ctx: Ctx) => {
				await kept.update(() => ({ ...run, at: Math.max(run.at + 1, Date.now()) }), ctx);
				if (!["submitted", "unconfirmed", "answering", "resuming"].includes(run.state)) screens.observed(thing);
			};
			async function begin(
				goal: string,
				by: Agent | undefined,
				before: string | undefined,
				at: Awaited<ReturnType<typeof checked>>,
				ctx: Ctx,
				retry?: KeptRun,
			) {
				return screens.change(thing, at, async () => {
					const {
						profile,
						cli,
						where: { own },
					} = at;
					const name = await tools.things.nameOf({ thing }, ctx);
					const machine = own
						? hostLabel(own.address)
						: await tools.things.nameOf({ thing: profile.machine }, ctx);
					const label = retry?.label ?? [name, machine, at.desktop.system, profile.sandbox].join(" · ");
					if (before) {
						await stop(profile, cli, before);
						await checked(ctx, current(), at);
					}
					if (retry && expired(retry.started)) {
						const run = current();
						await save(
							withNews({
								...run,
								state: "stuck",
								question: null,
								conclusion: TIME_LIMIT,
								stages: [...run.stages, stage("ended")],
							}),
							ctx,
						);
						return { state: "stuck", details: run.first ?? run.task };
					}
					if (await activeTask(profile, cli)) throw busy();
					const now = await checked(ctx, retry, at);
					if (now.binding !== at.binding || now.resource !== at.resource) throw changing();
					const task = `pi-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
					const requested = stage("requested");
					const next: KeptRun = {
						label,
						binding: at.binding,
						task,
						goal,
						unattended: unattended(),
						hadInput: false,
						here: false,
						retries: retry?.retries ?? 0,
						failures: retry?.failures ?? [],
						answered: retry?.answered ?? [],
						outbox: kept.value.value?.outbox ?? [],
						question: null,
						state: "submitted",
						at: requested.at,
						started: retry?.started ?? requested.at,
						stages: [...(retry?.stages ?? []), requested],
						...(by ? { by } : {}),
						...(retry ? { first: retry.first ?? retry.task, retry: retry.retry! } : {}),
					};
					// Record the ID before asking NOCA. Never retry a write on a lost acknowledgement.
					await kept.update(() => next, ctx);
					screens.launch(thing, at.resource);
					try {
						const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
						await start(profile, cli, task, goalOf(next, new Date(), zone), next.unattended);
					} catch (error) {
						if (error instanceof Occupied) {
							const refused = { ...next, state: "busy" };
							await save(retry ? withNews(refused) : refused, ctx);
							follow(ctx);
							throw invalid("args", "NOCA is busy with another task", { message: messages.message("busy") });
						}
						await save({ ...next, state: "unconfirmed" }, ctx);
						follow(ctx);
						throw error;
					}
					await save({ ...next, state: "submitted", stages: [...next.stages, stage("accepted")] }, ctx);
					follow(ctx, true);
					return { state: "submitted", details: task };
				});
			}
			/** The deadline limits negative evidence, never a successful read. Never replay a lost start. */
			async function reconcile(run: KeptRun, ctx: Ctx, wait: boolean) {
				const at = await inTurn(async () => (same(run) ? checked(ctx, run) : undefined));
				if (!at || !same(run)) return;
				const started = Date.now();
				const final = started - run.at >= START_CHECK_MS;
				const seen = await status(at.profile, at.cli, run.task, guard(run)).catch((error) => {
					if (final && error instanceof TaskNotFound) return { state: "notReceived", hadInput: false };
				});
				if (!seen) {
					if (final && same(run)) follower.leave(thing);
					if (!wait)
						throw invalid("args", "Could not verify the original task", { message: messages.message("unclear") });
					if (!final) await follower.fallback(thing, Date.now() - started, ctx.abortSignal);
					return;
				}
				await inTurn(async () => {
					if (!same(run)) return;
					await checked(ctx, run, at);
					screens.observe(at, run.task, seen);
					await record(current(), seen, ctx);
					follow(ctx);
				});
			}
			async function checkInstead(run: KeptRun, ctx: Ctx): Promise<never> {
				await reconcile(run, ctx, false);
				throw invalid("args", "Check the original task. No new task was started.", {
					message: messages.message(current().state === "notReceived" ? "notReceived" : "original"),
				});
			}
			function snapshot(task: string, ctx: Ctx, run?: KeptRun, wait = false, route = reach(ctx)) {
				const { profile, cli } = route;
				const cursor = wait ? run?.cursor : undefined;
				const sending = run?.sending;
				const request = sending?.question.id;
				// A later reader must not borrow a pending snapshot started before the uncertainty deadline.
				const later = sending && Date.now() > sending.until;
				const key = JSON.stringify([where(profile), task, run?.binding, run?.at, cursor, request, later]);
				return follower.read(key, () => status(profile, cli, task, { cursor, request, ...guard(run) }));
			}
			async function stopped(run: KeptRun, ctx: Ctx, tick: "use" | "manage" = "use") {
				if (run.binding) {
					const at = await checked(ctx, run, reach(ctx, tick));
					await screens.change(thing, at, () => stop(at.profile, at.cli, run.task));
				} else {
					// Legacy runs have no verified binding. Preserve Stop, but only on a quiet server.
					const { profile, cli } = reach(ctx, tick);
					await screens.withInfrastructure(profile.machine, () => stop(profile, cli, run.task));
				}
				const { sending, ...rest } = run;
				if (sending) rest.answered = run.answered.slice(0, -1);
				await save(
					withNews({ ...rest, state: "stopped", question: null, stages: [...run.stages, stage("ended")] }),
					ctx,
				);
				follow(ctx);
			}
			async function receipt(run: KeptRun, seen: Reading, ctx: Ctx, observed?: number) {
				const { sending, ...rest } = run;
				const { question, reply, until } = sending!;
				if (seen.receipt === "pending" && seen.question?.id === question.id && (observed ?? 0) > until) {
					const asked = Math.max(question.asked + 1, seen.question.asked);
					const reopened = { ...seen.question, asked, lost: true };
					await save({ ...rest, state: seen.state, question: reopened, answered: run.answered.slice(0, -1) }, ctx);
				} else if (seen.receipt === "answered" || seen.receipt === "consumed") {
					if (seen.response !== reply) {
						// The person's latest decision conflicts with the one NOCA holds. Never resume the earlier one.
						await stopped(run, ctx);
					} else if (observed === undefined && seen.receipt === "answered") {
						// Only the original answer call can send the first resume. A later receipt only observes.
						return true;
					} else await record(rest, seen, ctx);
				} else if (seen.receipt === "superseded" || ENDED.has(seen.state))
					await record({ ...rest, answered: run.answered.slice(0, -1) }, seen, ctx);
				else if (seen.cursor && seen.cursor !== run.cursor) await save({ ...run, cursor: seen.cursor }, ctx);
				return false;
			}
			async function record(run: KeptRun, seen: Reading, ctx: Ctx, observed = Date.now()) {
				if (seen.hadInput) run = { ...run, hadInput: true };
				if (
					seen.recovery &&
					!uncertain(run) &&
					mayStart() &&
					unattended() &&
					goesOn(run, seen.recovery, seen.interrupted)
				) {
					const at = await checked(ctx, run);
					const retried = stage("retried");
					await begin(run.goal, run.by, run.task, at, ctx, {
						...run,
						retry: { reason: reasonOf(seen.recovery)!, at: retried.at },
						retries: run.retries + 1,
						failures: [...run.failures, ...failureKeys(seen.recovery, seen.interrupted)],
						stages: [...run.stages, retried],
					});
					return;
				}
				const { conclusion: _, partial: _partial, step: __, cursor: ___, ...rest } = run;
				const { step, cursor } = seen;
				const conclusion = seen.recovery && expired(run.started) ? TIME_LIMIT : seen.conclusion;
				// A delayed snapshot after a successful respond must not reopen an answered question.
				if (seen.question && run.answered.some((a) => a.task === run.task && a.question === seen.question?.id)) {
					if (cursor && cursor !== run.cursor) await save({ ...run, cursor }, ctx);
					return;
				}
				let question = seen.question ?? null;
				const asked = question && !sameRequest(question, run.question);
				if (question && !asked) question = run.question;
				let state = seen.recovery ? "stuck" : seen.state;
				// An acknowledgement precedes the runner leaving the waiting state. Neither it nor a timeout proves idleness.
				if (
					!question &&
					((WAITING.has(state) && (seen.hadInput || run.resumingSince)) ||
						(run.resumingSince && (state === "paused" || state === "interrupted")))
				) {
					rest.resumingSince ??= Date.now();
					if (!canResume(rest.resumingSince, seen, observed)) state = "resuming";
					else if (WAITING.has(state)) state = "answered";
				}
				if (state !== "resuming" && state !== "answered") delete rest.resumingSince;
				const over = state !== run.state && ended(state);
				const mark = asked
					? stage("asked")
					: over
						? stage("ended")
						: state === "running" && state !== run.state
							? stage("running")
							: null;
				const next = {
					...rest,
					state,
					question,
					stages: mark ? [...run.stages, mark] : run.stages,
					...(cursor ? { cursor } : {}),
					...(step && !ENDED.has(state) ? { step } : {}),
					...(conclusion ? { conclusion } : {}),
					...(state === "failed" && seen.partial ? { partial: seen.partial } : {}),
				};
				await save(asked || over ? withNews(next) : next, ctx);
			}
			/** A late answer from the host must never undo a person's action or replace a newer attempt. */
			async function look(run: KeptRun, ctx: Ctx, wait = false) {
				if (run.binding && !ENDED.has(run.state)) {
					if (uncertain(run)) return reconcile(run, ctx, wait);
					const route = reach(ctx);
					const started = Date.now();
					const seen = await snapshot(run.task, ctx, run, wait, route).catch(async (error) => {
						await inTurn(async () => {
							if (same(run)) await checked(ctx, run, route);
						});
						throw error;
					});
					if (route.where.own !== connection.value.value) throw cliFailure();
					const changed = seen.cursor
						? seen.cursor !== run.cursor
						: (seen.hadInput && !run.hadInput) ||
							seen.state !== run.state ||
							seen.question?.id !== run.question?.id ||
							seen.step !== run.step ||
							seen.conclusion !== run.conclusion ||
							seen.partial !== run.partial ||
							seen.recovery;
					if (
						same(run) &&
						(changed || run.sending || (run.state === "resuming" && canResume(run.resumingSince, seen, started)))
					) {
						await inTurn(async () => {
							if (!same(run)) return;
							const latest = current();
							const at = await checked(ctx, latest, route);
							screens.observe(at, latest.task, seen);
							if (latest.sending) await receipt(latest, seen, ctx, started);
							else await record(latest, seen, ctx, started);
						});
					}
					if (wait && !seen.cursor && watching(current()))
						await follower.fallback(thing, Date.now() - started, ctx.abortSignal);
				}
				follow(ctx);
			}
			async function restart({ profile, cli, resource }: Awaited<ReturnType<typeof checked>>, ctx: Ctx) {
				const { sending: _, cursor: __, ...run } = current();
				await save({ ...run, state: "resuming", resumingSince: Date.now() }, ctx);
				screens.launch(thing, resource);
				try {
					await resume(profile, cli, run.task);
					await save({ ...current(), stages: [...run.stages, stage("resumed")] }, ctx);
				} finally {
					follow(ctx, true);
				}
			}
			function open(task: string, question: string, asked: number, agree?: boolean, text?: string) {
				const run = current();
				const q = run.question;
				if (
					!q ||
					task !== run.task ||
					task !== q.task ||
					question !== q.id ||
					asked !== q.asked ||
					!askable(run.state) ||
					(q.kind === "answer"
						? text === undefined || agree !== undefined
						: agree === undefined || text !== undefined)
				)
					throw noQuestion();
				return q;
			}
			return {
				profile: () => saved,
				run: () =>
					self.derive([kept.value], ([run]) => {
						if (!run) return null;
						// Allowlist the public fields so a new private field cannot accidentally reach a page.
						const shown = Object.fromEntries(
							Object.entries(run).filter(([key]) => Object.hasOwn(RUN, key)),
						) as Run;
						return { ...shown, here: run.by?.session === workspace };
					}),
				askEveryStep: () => careful.value,
				setAskEveryStep: async ({ on }, ctx) => {
					await careful.update(() => on, ctx);
					return {};
				},
				inspect: async (_args, ctx) => {
					const at = await inTurn(() => checked(ctx, undefined, reach(ctx), caller.kind === "person"));
					return services(at.profile, at.cli);
				},
				start: async ({ query, conversation }, ctx) => {
					if (!mayStart())
						throw forbidden("Agent submission is disabled for this target", {
							message: messages.message("noStart"),
						});
					const last = kept.value.value;
					const by = agentOf(ctx, conversation);
					if (last && uncertain(last)) return checkInstead(last, ctx);
					const route = reach(ctx);
					const active = last && !ENDED.has(last.state) ? last : undefined;
					const seen =
						active?.binding && active.state !== "stuck"
							? await snapshot(active.task, ctx, active, false, route)
							: null;
					return modifying(async () => {
						if (last?.task !== kept.value.value?.task) throw busy();
						const at = await checked(ctx, active, route);
						if (last && seen && same(last) && ENDED.has(seen.state)) await record(current(), seen, ctx);
						const now = kept.value.value;
						if (now && !FREE.has(now.state)) throw busy();
						return begin(query, by, held(now), at, ctx);
					});
				},
				again: ({ task }, ctx) => {
					const last = current(task);
					if (!last.binding) throw busy();
					if (uncertain(last)) return checkInstead(last, ctx);
					return modifying(async () => {
						if (!same(last) || !["completed", "stopped", "failed", "stuck"].includes(last.state)) throw busy();
						return begin(last.goal, last.by, held(last), await checked(ctx, last, reach(ctx, "manage")), ctx);
					});
				},
				refresh: async (_args, ctx) => {
					const wait = !!ctx.value<boolean>(job);
					const run = kept.value.value;
					if (run && (!wait || watching(run))) await look(run, ctx, wait);
					else follower.leave(thing);
					return {};
				},
				status: async ({ task, conversation, wait }, ctx) => {
					const run = kept.value.value;
					if (!run && task === undefined) return { state: "idle", details: "" };
					if (task !== undefined && task !== run?.task && task !== run?.first) {
						const route = await inTurn(() => checked(ctx, run ?? undefined));
						const seen = await snapshot(task, ctx, undefined, false, route);
						screens.observe(route, task, seen);
						return { state: seen.state, details: task, ...findings(seen) };
					}
					const before = current();
					const first = before.first ?? before.task;
					// An older active task can still be stopped, but never refresh it on an unverified account.
					if (!before.binding && !ENDED.has(before.state)) return { state: "unverified", details: first };
					const reader = agentOf(ctx, conversation);
					const starter =
						reader && reader.session === before.by?.session && reader.conversation === before.by.conversation;
					const done = starter ? follower.reading(thing, first) : undefined;
					try {
						await look(before, ctx, !!wait && watching(before));
						const now = current();
						const replaced = (now.first ?? now.task) !== first;
						const attempt = replaced
							? (now.outbox.findLast((item) => item.task === first && !item.question)?.attempt ?? before.task)
							: now.task;
						const seen = replaced
							? await snapshot(attempt, ctx, undefined, false, await inTurn(() => checked(ctx, before)))
							: now;
						const { state } = seen;
						if (starter && ended(state) && state !== "notReceived" && state !== "setAside")
							await inTurn(async () => {
								const run = current();
								// A historical reread has no finding. Leave richer news for the starter.
								const read = (item: Pending) =>
									item.task === first &&
									item.attempt === attempt &&
									!item.question &&
									item.state === state &&
									(!item.partial || item.partial === seen.partial);
								if (run.outbox.some(read))
									await kept.update(() => ({ ...run, outbox: run.outbox.filter((item) => !read(item)) }), ctx);
							});
						if (replaced) return { state, details: first, ...findings(seen) };
						const { goal, label, step, question, stages } = now;
						return {
							state,
							details: first,
							goal,
							...(label ? { label } : {}),
							stages,
							...(step ? { step } : {}),
							...findings(seen),
							...(question ? { question } : {}),
						};
					} finally {
						done?.();
					}
				},
				answer: async ({ task, question, asked, agree, text }, ctx) => {
					open(task, question, asked, agree, text);
					return modifying(async () => {
						const q = open(task, question, asked, agree, text);
						const run = current();
						const at = await checked(ctx, run, reach(ctx, "manage"));
						return screens.change(thing, at, async () => {
							// NOCA also acknowledges a repeat of an already consumed answer. Never send that repeat.
							const live = await status(at.profile, at.cli, task, { request: question, ...guard(run) });
							await checked(ctx, run, at);
							if (live.receipt !== "pending" || !askable(live.state) || !sameRequest(q, live.question)) {
								await record(run, live, ctx);
								follow(ctx);
								throw noQuestion();
							}
							const reply =
								q.kind === "steps"
									? `--decision=${agree ? "approve" : "deny"}`
									: `--message=${text ?? (agree ? YES : NO)}`;
							const answered = stage("answered");
							// A disconnected CLI may still be running: allow its command timeout, both sandbox exec timeouts and margin.
							const sending = { question: q, reply, until: answered.at + 180_000 };
							await save(
								{
									...run,
									state: "answering",
									question: null,
									sending,
									hadInput: true,
									answered: [...run.answered, { task, question }].slice(-20),
									stages: [...run.stages, answered],
								},
								ctx,
							);
							screens.launch(thing, at.resource);
							try {
								const failed = await respond(at.profile, at.cli, task, question, reply).then(
									() => false,
									() => true,
								);
								const after = await status(at.profile, at.cli, task, {
									request: failed ? question : undefined,
									...guard(current()),
								});
								await checked(ctx, current(), at);
								if (failed && !(await receipt(current(), after, ctx))) throw cliFailure();
								const { sending: _, ...rest } = current();
								// A pause or interruption at either read belongs to the person, even after a successful respond.
								if (WAITING.has(live.state) && WAITING.has(after.state) && !after.question && !after.recovery)
									await restart(at, ctx);
								else await record(rest, after, ctx);
							} finally {
								follow(ctx);
							}
							return {};
						});
					});
				},
				pause: ({ task }, ctx) =>
					modifying(async () => {
						const run = current(task);
						if (!run.binding || run.state !== "running") throw busy();
						const at = await checked(ctx, run, reach(ctx, "manage"));
						await screens.change(thing, at, () => pause(at.profile, at.cli, run.task));
						// Even an immediate “Paused” contains no requests. The follower must record the
						// fresh status (including a question saved concurrently) before handoff.
						const { cursor: _, ...rest } = run;
						await save({ ...rest, state: "pause_requested" }, ctx);
						follow(ctx, true);
						return {};
					}),
				resume: async ({ task }, ctx) => {
					const run = current(task);
					if (!run.binding || !["answered", "paused", "interrupted"].includes(run.state) || run.question)
						throw busy();
					// An unacknowledged resume may actually have succeeded. Check before sending another one.
					return modifying(async () => {
						if (!same(run)) throw busy();
						const at = await checked(ctx, run, reach(ctx, "manage"));
						return screens.change(thing, at, async () => {
							const seen = await status(at.profile, at.cli, run.task, guard(run));
							await checked(ctx, run, at);
							if (
								seen.question ||
								seen.recovery ||
								(run.state === "answered"
									? !WAITING.has(seen.state) || !canResume(run.resumingSince, seen)
									: seen.state !== run.state)
							) {
								await record(current(), seen, ctx);
								follow(ctx);
								throw busy();
							}
							await restart(at, ctx);
							return {};
						});
					});
				},
				setAside: ({ task }, ctx) =>
					inTurn(async () => {
						const run = current();
						if (run.task !== task || run.state !== "unconfirmed" || Date.now() - run.at < START_CHECK_MS)
							throw busy();
						await record(run, { state: "setAside", hadInput: false }, ctx);
						follow(ctx);
						return {};
					}),
				stop: ({ task }, ctx) =>
					inTurn(async () => {
						const run = current(task);
						if (!ENDED.has(run.state)) await stopped(run, ctx, "manage");
						return {};
					}),
				...account(self, thing, connection, screens, modifying, mayMove, changedAccount),
				openScreen: async ({ control, retryOf }, ctx) => {
					const person = ctx.principal;
					if (person?.kind !== "person" || person.signIn === undefined) throw cliFailure();
					// The sandbox is still linked to this VM, and the caller may reach the orchestrator.
					const signIn = person.signIn;
					const admission = await modifying(async () => {
						const at = await checked(ctx, undefined, reach(ctx, "manage"));
						const { where, desktop, binding, resource, object } = at;
						if (!desktop.live) return null;
						const ticket = { ...where, binding, resource, object, control, person: person.person, signIn };
						// This comparison key gives no access. Each retry still needs a fresh grant.
						if (!control) {
							const watchId = createHash("sha256")
								.update(JSON.stringify([thing, where.workspace, signIn, resource, binding]))
								.digest("hex");
							if (retryOf !== undefined && retryOf !== watchId) throw replaced();
							return { path: screens.admit({ ...ticket, paused: null }), watchId };
						}
						if (retryOf !== undefined) throw replaced();
						return screens.change(thing, at, async () => {
							const run = kept.value.value;
							const open = run && !ENDED.has(run.state) ? run : undefined;
							if (open && (!open.binding || open.sending || open.resumingSince)) throw changing();
							const paused = await controlAttempt(at.profile, at.cli, open);
							const now = await checked(ctx, open, at);
							if (now.binding !== binding || now.resource !== resource) throw changing();
							return { path: screens.admit({ ...ticket, paused }) };
						});
					});
					if (!admission) return { url: null };
					const { path } = admission;
					try {
						const { url } = await signIns.urlToken({ signIn, path }, ctx);
						return "watchId" in admission ? { url, watchId: admission.watchId } : { url };
					} catch (error) {
						screens.cancel(path);
						throw error;
					}
				},
			};
		},
	});
});
