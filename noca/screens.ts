// The live desktop's sockets (`/x/hikma.noca/screen/<ticket>`). A person who may manage the target asks for one
// (`openScreen`) and gets a single-use address signed in for that path only. The ticket says whether they may only
// watch: `RfbRelay` enforces it. A socket ends as soon as they may not manage the target, or use its machine, any more.
import { randomBytes } from "node:crypto";
import { type Ctx, contribute, type FacetHost, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { abortWhenLost, Http, Things, type WebSocketHandle } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { identity } from "./cli.ts";
import {
	SCREEN_AUTH,
	SCREEN_FORBIDDEN,
	SCREEN_GONE,
	SCREEN_TRANSPORT,
	SCREEN_UNAVAILABLE,
	Target,
} from "./contract.ts";
import { nocaPlugin } from "./plugin.ts";
import { Presence } from "./presence.ts";
import { PRESENCE } from "./presence-wire.ts";
import { pipeAt, runAt, type Tools, type Where } from "./reach.ts";
import { RfbRelay } from "./rfb.ts";
import type { Pipe } from "./ssh.ts";

const PATH = nocaPlugin.route("screen");
const TICKET_MS = 60_000;
const RECHECK_MS = 15_000;
const OPEN_MAX = 4; // per target
const BEHIND_MAX = 32 * 1_048_576; // a page this far behind is dropped, not buffered
type Ticket = Where & { binding: string; control: boolean; person: string; until: number };

export class Screens {
	readonly presence = new Presence();
	readonly #tickets = new Map<string, Ticket>();
	readonly #open = new Map<string, Set<{ binding: string; close: () => void }>>();
	/** Invalidate even unused tickets. An open control channel must never outlive its binding. */
	drop(thing: string, keep?: string) {
		for (const [id, ticket] of this.#tickets)
			if (ticket.thing === thing && ticket.binding !== keep) this.#tickets.delete(id);
		for (const active of this.#open.get(thing) ?? []) if (active.binding !== keep) active.close();
	}

	admit(ticket: Omit<Ticket, "until">) {
		const now = Date.now();
		for (const [id, { until }] of this.#tickets) if (until < now) this.#tickets.delete(id);
		const id = randomBytes(24).toString("base64url");
		this.#tickets.set(id, { ...ticket, until: now + TICKET_MS });
		return `${PATH}/${id}`;
	}
	take(id: string) {
		const ticket = this.#tickets.get(id);
		this.#tickets.delete(id);
		return ticket && ticket.until >= Date.now() ? ticket : undefined;
	}
	enter(thing: string, binding: string, close: () => void) {
		const open = this.#open.get(thing) ?? new Set();
		if (open.size >= OPEN_MAX) return;
		const active = { binding, close };
		open.add(active);
		this.#open.set(thing, open);
		return () => {
			open.delete(active);
			if (!open.size) this.#open.delete(thing);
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
	const ticket = screens.take(id);
	const person = ctx.principal;
	if (
		!ticket ||
		person?.kind !== "person" ||
		typeof person.signIn !== "string" ||
		person.person !== ticket.person ||
		typeof person.name !== "string"
	)
		return socket.close(SCREEN_GONE, "gone");
	const name = person.name;
	const lost = new AbortController();
	const ends: (() => void)[] = [];
	let pipe: Pipe | undefined;
	let over = false;
	const finish = (code: number, why: string) => {
		if (over) return;
		over = true;
		pipe?.close();
		for (const end of ends.splice(0)) end();
		socket.close(code, why);
	};
	const leave = screens.enter(ticket.thing, ticket.binding, () => finish(SCREEN_FORBIDDEN, "changed"));
	if (!leave) return finish(SCREEN_UNAVAILABLE, "busy");
	ends.push(leave);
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
		const valid = async () => {
			const live = await identity(ticket.profile, (args) => runAt(tools, ticket, args, ctx));
			return live.desktop.live && live.binding === ticket.binding;
		};
		if (!(await valid()) || over) return finish(SCREEN_FORBIDDEN, "changed");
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
		const relay = new RfbRelay({
			password: vm.password,
			control: ticket.control,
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
			relay.fromPage(bytes);
			if (over || peer || !relay.connected) return;
			peer = screens.presence.connect(
				{ ...ticket, resource: JSON.stringify([ticket.thing, ticket.binding]), name },
				(frame) => {
					if (over || socket.readyState !== socket.OPEN) return;
					if (socket.bufferedAmount > BEHIND_MAX) return finish(SCREEN_UNAVAILABLE, "behind");
					socket.send(frame, { binary: false });
				},
			);
			undo(peer.close);
		});
		const opened = await pipeAt(
			tools,
			ticket,
			vm.host,
			vm.port,
			{ data: (bytes) => relay.fromVm(bytes), end: () => finish(SCREEN_TRANSPORT, "ended") },
			ctx,
		);
		if (over) return opened.close();
		pipe = opened;
		for (const bytes of early.splice(0)) opened.write(bytes);
	} catch {
		finish(SCREEN_UNAVAILABLE, "unavailable"); // never the cause: it may name the orchestrator or the VM
	}
}
