// The live desktop's sockets (`/x/hikma.noca/screen/<ticket>`). A person who may manage the target asks for one
// (`openScreen`) and gets a single-use address signed in for that path only. The ticket says whether they may only
// watch: `RfbRelay` enforces it. A socket ends as soon as they may not manage the target, or use its machine, any more.
import { createHash, randomBytes } from "node:crypto";
import {
	arr,
	type Context,
	type Ctx,
	contribute,
	EpochMs,
	epochOf,
	type FacetHost,
	type HandleOf,
	invalid,
	obj,
	type PiRoamPrincipal,
	str,
	ThingId,
} from "@earendil-works/pi-roam/v1";
import { Machines } from "@earendil-works/pi-roam/v1/environments";
import { abortWhenLost, Http, Things, type WebSocketHandle } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { identity, type Reading } from "./cli.ts";
import {
	SCREEN_AUTH,
	SCREEN_FORBIDDEN,
	SCREEN_GONE,
	SCREEN_TRANSPORT,
	SCREEN_UNAVAILABLE,
	START_CHECK_MS,
	Target,
} from "./contract.ts";
import { accountId, changing, controlAttempt } from "./handoff.ts";
import { handoffMessages } from "./handoff-messages.ts";
import { nocaPlugin } from "./plugin.ts";
import { Presence } from "./presence.ts";
import { PRESENCE } from "./presence-wire.ts";
import { pipeAt, runAt, type Tools, type Where } from "./reach.ts";
import { INPUT_DRAIN_MS, RfbRelay } from "./rfb.ts";
import type { Pipe } from "./ssh.ts";

// A successful task list can still be empty after dispatch. Guard aliases even if the original
// target is never opened again. Keep no command, reply, host details or authority to act.
const Launches = nocaPlugin.document("launches", {
	version: 1,
	schema: obj({ pending: arr(obj({ thing: ThingId, resource: str(), until: EpochMs })) }),
	initial: () => ({ pending: [] }),
	persist: true,
	checkpointWhen: () => true,
});
type LaunchStore = Pick<HandleOf<typeof Launches>, "value" | "change">;
const digest = (resource: string) => createHash("sha256").update(resource).digest("hex");

const PATH = nocaPlugin.route("screen");
const TICKET_MS = 60_000;
const RECHECK_MS = 15_000;
const OPEN_MAX = 4; // per target
const BEHIND_MAX = 32 * 1_048_576; // a page this far behind is dropped, not buffered
const LEASE_MS = 15 * 60_000;
type DesktopKey = { resource: string; object: string };
type Ticket = Where &
	DesktopKey & {
		binding: string;
		control: boolean;
		paused: string | null;
		person: string;
		signIn: string;
		until: number;
	};
type Channel = { ticket: Ticket; close: () => void };
const inUse = () =>
	invalid("args", "Release desktop control before continuing", { message: handoffMessages.message("inUse") });

/** A single server owns all grants. No queued mutation: a conflict must come back for a fresh decision.
 * The VM rather than the target or sandbox owns the input line, even while the pair is being replaced. */
export class Screens {
	readonly presence = new Presence();
	readonly #tickets = new Map<string, Ticket>();
	readonly #open = new Set<Channel>();
	readonly #writing = new Map<string, string>();
	readonly #unsafe = new Set<string>();
	#launches?: LaunchStore;
	#infrastructure: ReadonlySet<string> | "all" | undefined;
	#targets = 0;

	#expire() {
		const now = Date.now();
		for (const [id, ticket] of this.#tickets) if (ticket.until <= now) this.#tickets.delete(id);
		for (const { ticket, close } of this.#open) if (ticket.control && ticket.until <= now) close();
	}

	#retire(matches: (ticket: Ticket) => boolean) {
		for (const [id, ticket] of this.#tickets) if (matches(ticket)) this.#tickets.delete(id);
		for (const { ticket, close } of this.#open) if (matches(ticket)) close();
	}

	/** Status can notice a change made outside Pi. Never keep driving against a contradictory reading. */
	observe({ resource }: DesktopKey, task: string, seen: Reading) {
		if (["completed", "failed", "stopped"].includes(seen.state)) return;
		const paused = seen.state === "paused" && !seen.question && !seen.recovery && !seen.runner;
		this.#retire((ticket) => ticket.control && ticket.resource === resource && (!paused || ticket.paused !== task));
	}

	/** Invalidate even unused tickets. An open control channel must never outlive its binding. */
	drop(thing: string, keep?: string, resource?: string) {
		this.#retire(
			(ticket) =>
				(ticket.thing === thing &&
					(ticket.binding !== keep || (resource !== undefined && ticket.resource !== resource))) ||
				(ticket.resource === resource && ticket.binding !== keep),
		);
	}

	/** Called only by the confirmed lifecycle path. Unknown Pi/SSH machine aliases are possible, so
	 * require a quiet server during this bounded operation; unrelated task reads still proceed. */
	async withInfrastructure<T>(objects: ReadonlySet<string> | "all", operation: () => Promise<T>): Promise<T> {
		this.#expire();
		if (this.#infrastructure || this.#targets || this.#open.size || this.#tickets.size || this.#pending().length)
			throw invalid("args", "Close desktop views and wait for pending changes", {
				message: handoffMessages.message("viewers"),
			});
		this.#infrastructure = objects;
		try {
			return await operation();
		} finally {
			this.#infrastructure = undefined;
		}
	}

	setUnsafe(object: string, unsafe: boolean) {
		if (unsafe) {
			this.#unsafe.add(object);
			this.#retire((ticket) => ticket.object === object);
		} else this.#unsafe.delete(object);
	}

	async withTarget<T>(operation: () => Promise<T>, interrupt?: string): Promise<T> {
		// A long provisioning job must not prevent a human from stopping or pausing a task
		// outside its verified inventory. This exception never starts or resumes work.
		if (this.#infrastructure && (!interrupt || this.#infrastructure === "all" || this.#infrastructure.has(interrupt)))
			throw changing();
		this.#targets++;
		try {
			return await operation();
		} finally {
			this.#targets--;
		}
	}

	bindLaunches(launches: LaunchStore) {
		this.#launches = launches;
		return () => {
			if (this.#launches === launches) this.#launches = undefined;
		};
	}

	#store() {
		if (!this.#launches) throw changing();
		return this.#launches;
	}

	#pending() {
		const now = Date.now();
		return this.#store().value.pending.filter((entry) => entry.until > now);
	}

	/** Commit before dispatch. Prune expired guards on write; restarting never extends the deadline. */
	launch(thing: ThingId, resource: string, ctx: Context) {
		return this.#store().change((draft) => {
			const now = Date.now();
			draft.pending = draft.pending.filter((entry) => entry.thing !== thing && entry.until > now);
			draft.pending.push({ thing, resource: digest(resource), until: epochOf(now + START_CHECK_MS) });
		}, ctx);
	}
	async observed(thing: ThingId, ctx: Context) {
		const store = this.#store();
		if (!store.value.pending.some((entry) => entry.thing === thing)) return;
		await store.change((draft) => {
			draft.pending = draft.pending.filter((entry) => entry.thing !== thing);
		}, ctx);
	}

	/** Inside a single follower.inTurn for this target. Nested receipts and retries share its line. */
	async change<T>(
		thing: string,
		{ resource, object }: DesktopKey,
		operation: () => Promise<T>,
		kind?: "interrupt",
	): Promise<T> {
		this.#expire();
		if (this.#unsafe.has(object)) throw changing();
		const held = this.#writing.get(resource);
		if (held === thing) return operation();
		if (held) throw changing();
		const key = digest(resource);
		if (this.#pending().some((entry) => entry.thing !== thing && entry.resource === key)) throw changing();
		for (const ticket of this.#tickets.values()) if (ticket.resource === resource && ticket.control) throw inUse();
		for (const { ticket } of this.#open) if (ticket.resource === resource && ticket.control) throw inUse();
		this.#writing.set(resource, thing);
		try {
			return await this.withTarget(operation, kind === "interrupt" ? object : undefined);
		} finally {
			this.#writing.delete(resource);
		}
	}

	admit(ticket: Omit<Ticket, "until">) {
		this.#expire();
		if (this.#infrastructure || this.#unsafe.has(ticket.object)) throw changing();
		if (
			ticket.control &&
			(this.#writing.get(ticket.resource) !== ticket.thing ||
				this.#pending().some((entry) => entry.thing === ticket.thing))
		)
			throw changing();
		const id = randomBytes(24).toString("base64url");
		this.#tickets.set(id, { ...ticket, until: Date.now() + TICKET_MS });
		return `${PATH}/${id}`;
	}
	cancel(path: string) {
		this.#tickets.delete(path.slice(PATH.length + 1));
	}
	take(id: string, principal: Ctx["principal"]) {
		const ticket = this.#tickets.get(id);
		this.#tickets.delete(id);
		if (
			!ticket ||
			ticket.until <= Date.now() ||
			principal?.kind !== "person" ||
			principal.person !== ticket.person ||
			principal.signIn !== ticket.signIn
		)
			return;
		return ticket;
	}
	enter(ticket: Ticket, close: () => void) {
		this.#expire();
		if (this.#infrastructure || ticket.until <= Date.now() || this.#unsafe.has(ticket.object)) return;
		let count = 0;
		for (const other of this.#open) {
			if (other.ticket.thing === ticket.thing) count++;
			if (ticket.control && other.ticket.control && ticket.resource === other.ticket.resource) return;
		}
		if (count >= OPEN_MAX) return;
		const active = { ticket, close };
		this.#open.add(active);
		const expiry = ticket.control ? setTimeout(close, LEASE_MS).unref() : undefined;
		if (ticket.control) ticket.until = Date.now() + LEASE_MS;
		let retired = false;
		return {
			controls: () => ticket.control && !retired && ticket.until > Date.now(),
			leave: (relay?: RfbRelay, pipe?: Pipe) => {
				if (retired) return;
				retired = true;
				clearTimeout(expiry);
				let drain = false;
				try {
					drain = relay?.release() ?? false;
					if (drain) pipe?.endInput?.();
				} catch {
					// A later write or EOF may fail after some releases were sent.
					drain = true;
				}
				const finish = () => {
					try {
						pipe?.close();
					} catch {
						/* The VM may already have disconnected. */
					}
					this.#open.delete(active);
				};
				// Keep the reservation, not the grant. Pi's raw terminal has no half-close;
				// both it and SSH get a bounded chance to forward releases before being killed.
				if (drain && pipe) setTimeout(finish, INPUT_DRAIN_MS).unref();
				else finish();
			},
		};
	}
}

/** The VM's VNC address and password, from NOCA's own record. They stay in this process. */
export function screenOf(credentials: string) {
	const field = (name: string) => credentials.match(new RegExp(`^${name}[ \\t]+(\\S+)[ \\t]*$`, "m"))?.[1];
	const at = field("VNC")?.match(/^([A-Za-z0-9][A-Za-z0-9.-]*):(\d{1,5})$/);
	const password = field("VNC_PASSWORD");
	return at?.[1] && at[2] && password ? { host: at[1], port: Number(at[2]), password } : undefined;
}

export function serveScreens(host: FacetHost<PiRoamPrincipal>, screens: Screens) {
	contribute(host, nocaPlugin.id("screen"), (self) => {
		const launches = self.document(Launches);
		self.open(
			async () => screens.bindLaunches(launches),
			(unbind) => unbind(),
		);
		const machines = self.registry(MachineConnections);
		const tools: Tools = {
			things: self.get(Things, {}),
			keep: () => machines.value,
			secrets: self.get(Secrets, {}),
		};
		self.contribute(Http, {
			sockets: {
				[`${PATH}/:ticket`]: (socket, request, ctx) =>
					show(socket, screens, request.params.ticket ?? "", tools, ctx),
			},
			maxPayload: 65_536,
		});
	});
}

async function show(socket: WebSocketHandle, screens: Screens, id: string, tools: Tools, ctx: Ctx) {
	const ticket = screens.take(id, ctx.principal);
	if (!ticket || ctx.principal?.kind !== "person" || typeof ctx.principal.name !== "string")
		return socket.close(SCREEN_GONE, "gone");
	const name = ctx.principal.name;
	const lost = new AbortController();
	const ends: (() => void)[] = [];
	let pipe: Pipe | undefined;
	let relay: RfbRelay | undefined;
	let over = false;
	const finish = (code: number, why: string) => {
		if (over) return;
		over = true;
		channel?.leave(relay, pipe);
		for (const end of ends.splice(0)) end();
		socket.close(code, why);
	};
	const channel = screens.enter(ticket, () => finish(SCREEN_FORBIDDEN, "changed"));
	if (!channel) return finish(SCREEN_UNAVAILABLE, "busy");
	/** Undone when the screen ends, or at once where it ended while something was still opening. */
	const undo = (end: () => void) => {
		if (over) end();
		else ends.push(end);
	};
	socket.once("close", () => finish(1000, ""));
	socket.on("error", () => finish(1011, ""));
	try {
		const target = await ctx.get(Target.contract, { workspace: ticket.workspace, thing: ticket.thing });
		undo(() => target.release());
		if (over) return;
		if (!target.openScreen) return finish(SCREEN_FORBIDDEN, "forbidden");
		lost.signal.addEventListener("abort", () => finish(SCREEN_FORBIDDEN, "forbidden"), { once: true });
		abortWhenLost(target, "openScreen", lost, ctx);
		// Like Pi's terminal attachment, follow machine Use continuously. A dedicated SSH key
		// is governed by the target hold alone, never by the selected fallback machine.
		if (!ticket.own) {
			const machines = await ctx.get(Machines, { workspace: ticket.workspace });
			undo(() => machines.release());
			if (over) return;
			abortWhenLost(machines, "machines", lost, ctx);
			const watch = await machines.machines.watch(ctx);
			undo(() => void watch.stop());
			const allowed = (value: typeof watch.value) =>
				value.rows.some((row) => row.machine === ticket.profile.machine && row.access === "use");
			if (!allowed(watch.value) || over) return finish(SCREEN_FORBIDDEN, "forbidden");
			watch.start(async (call) => {
				if (call.kind === "failed" || !allowed(call.value)) lost.abort();
			});
			void watch.closed.then((end) => {
				if (end.kind !== "stopped") lost.abort();
			});
		}
		const cli = (args: string[], program?: "python3") => runAt(tools, ticket, args, ctx, program);
		const valid = async () => {
			const [live, account] = await Promise.all([identity(ticket.profile, cli), accountId(cli)]);
			return (
				live.desktop.live &&
				live.binding === ticket.binding &&
				ticket.resource === JSON.stringify([account, ticket.profile.vm])
			);
		};
		if (!(await valid()) || over) return finish(SCREEN_FORBIDDEN, "changed");
		if (ticket.control) {
			const paused = await controlAttempt(ticket.profile, cli);
			if (paused !== ticket.paused || !(await valid())) return finish(SCREEN_FORBIDDEN, "changed");
		}
		if (over) return;
		let checking = false;
		const recheck = setInterval(async () => {
			if (checking) return finish(SCREEN_FORBIDDEN, "timeout");
			checking = true;
			if (!(await valid().catch(() => false))) finish(SCREEN_FORBIDDEN, "changed");
			checking = false;
		}, RECHECK_MS);
		undo(() => clearInterval(recheck));
		const vm = screenOf(await runAt(tools, ticket, ["vm", "credentials", ticket.profile.vm], ctx));
		if (!vm) return finish(SCREEN_UNAVAILABLE, "no screen");
		if (over) return;
		const early: Uint8Array[] = [];
		relay = new RfbRelay({
			password: vm.password,
			control: () => !over && !lost.signal.aborted && socket.readyState === socket.OPEN && channel.controls(),
			toVm: (bytes) => (pipe ? pipe.write(bytes) : early.push(bytes)),
			toPage: (bytes) => {
				if (over) return;
				if (socket.bufferedAmount > BEHIND_MAX) return finish(SCREEN_UNAVAILABLE, "behind");
				socket.send(bytes, { binary: true });
			},
			end: (why) => finish(why === "auth" ? SCREEN_AUTH : SCREEN_UNAVAILABLE, why),
		});
		let peer: ReturnType<Presence["connect"]> | undefined;
		socket.on("message", (data: Buffer | ArrayBuffer | Buffer[], binary: boolean) => {
			if (over) return;
			const bytes = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as Buffer);
			if (!binary) {
				if (bytes.length > 32) return finish(SCREEN_UNAVAILABLE, "protocol");
				const text = bytes.toString();
				if (peer && /^ping:[0-9]{1,10}$/.test(text)) {
					socket.send(`pong:${text.slice(5)}`);
					return;
				}
				if (peer && text.startsWith(PRESENCE)) return peer.read(text);
				return finish(SCREEN_UNAVAILABLE, "protocol");
			}
			relay?.fromPage(bytes);
			if (over || peer || !relay?.connected) return;
			peer = screens.presence.connect({ ...ticket, name }, (frame) => {
				if (over || socket.readyState !== socket.OPEN) return;
				if (socket.bufferedAmount > BEHIND_MAX) return finish(SCREEN_UNAVAILABLE, "behind");
				socket.send(frame, { binary: false });
			});
			undo(peer.close);
		});
		const opened = await pipeAt(
			tools,
			ticket,
			vm.host,
			vm.port,
			{ data: (bytes) => relay?.fromVm(bytes), end: () => finish(SCREEN_TRANSPORT, "ended") },
			ctx,
		);
		if (over) return opened.close();
		pipe = opened;
		for (const bytes of early.splice(0)) opened.write(bytes);
	} catch {
		finish(SCREEN_UNAVAILABLE, "unavailable"); // never the cause: it may name the orchestrator or the VM
	}
}
