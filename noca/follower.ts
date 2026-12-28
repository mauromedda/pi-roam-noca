// Each target waits on its own host, as whoever last acted there. Sending news never holds up a read (or a change).
import { setTimeout as delay } from "node:timers/promises";
import {
	BACKGROUND_CONTEXT,
	type Context,
	contribute,
	type FacetHost,
	type IdOf,
	type PiRoamPrincipal,
	type WorkspaceId,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import type { Reading } from "./cli.ts";
import { Target } from "./contract.ts";
import { nocaPlugin } from "./plugin.ts";

export const WAITING = new Set(["awaiting_feedback", "awaiting_input"]);
export const ENDED = new Set(["completed", "failed", "stopped", "busy", "moved", "notReceived", "setAside"]);
const FAILURES = 10;

type At = { workspace: WorkspaceId; thing: IdOf<typeof Target>; principal: PiRoamPrincipal };
/** Internal calls use the same permission checks as Refresh. A page refresh never waits for a change. */
export const job = { token: Symbol("hikma.noca.follower") };
function following(context: Context): Context {
	return {
		abortSignal: context.abortSignal,
		telemetry: context.telemetry,
		value<T>(key: { readonly token: symbol }) {
			return key.token === job.token ? (true as T) : context.value<T>(key);
		},
	};
}

export class Follower {
	readonly #active = new Map<string, At>();
	readonly #backoff = new Map<string, number>();
	readonly #turns = new Map<string, Promise<unknown>>();
	readonly #reads = new Map<string, Promise<Reading>>();
	readonly #readers = new Map<string, { count: number; promise: Promise<void>; resolve: () => void }>();
	readonly life = withCancel(BACKGROUND_CONTEXT);
	look?: (at: At) => Promise<boolean>;

	follow(at: At, replace = false) {
		const key = at.thing;
		if (!replace && this.#active.has(key)) return;
		this.#active.set(key, at);
		void this.#loop(at);
	}
	leave(thing: string) {
		this.#backoff.delete(thing);
		this.#active.delete(thing);
	}
	close() {
		this.life.cancel();
		this.#active.clear();
		this.look = undefined;
	}
	async #loop(at: At) {
		const key = at.thing;
		let failures = 0;
		while (this.#active.get(key) === at && this.look) {
			try {
				if (!(await this.look(at))) break;
				failures = 0;
			} catch {
				if (++failures >= FAILURES) break;
				await delay(Math.min(30_000, 500 * 2 ** (failures - 1)), undefined, { ref: false });
			}
		}
		if (this.#active.get(key) === at) this.#active.delete(key);
	}
	/** A host without the waiting read may have a very quick CLI. Back off there only, counting its runtime. */
	async fallback(thing: string, elapsed: number, signal?: AbortSignal) {
		const ms = Math.min(3000, (this.#backoff.get(thing) ?? 125) * 2);
		this.#backoff.set(thing, ms);
		if (ms > elapsed) await delay(ms - elapsed, undefined, { signal });
	}
	/** Equal reads as the same caller share the command, not the decision about what to do next. */
	read(key: string, work: () => Promise<Reading>) {
		const pending = this.#reads.get(key);
		if (pending) return pending;
		const result = work().finally(() => this.#reads.delete(key));
		this.#reads.set(key, result);
		return result;
	}
	/** Don't announce an end while its starter is reading it. A question never waits on these readers. */
	reading(thing: string, task: string) {
		const key = JSON.stringify([thing, task]);
		const group = this.#readers.get(key) ?? { count: 0, ...Promise.withResolvers<void>() };
		if (!group.count++) this.#readers.set(key, group);
		return () => {
			if (--group.count) return;
			this.#readers.delete(key);
			group.resolve();
		};
	}
	readers(thing: string, task: string) {
		return this.#readers.get(JSON.stringify([thing, task]))?.promise;
	}
	/** Changes on one target take turns. No slow read or delivery on this line. */
	inTurn<T>(thing: string, work: () => Promise<T>): Promise<T> {
		const before = this.#turns.get(thing) ?? Promise.resolve();
		const now = before.then(work, work);
		this.#turns.set(thing, now);
		const done = () => {
			if (this.#turns.get(thing) === now) this.#turns.delete(thing);
		};
		now.then(done, done);
		return now;
	}
}

export function serveFollower(host: FacetHost<PiRoamPrincipal>, follower: Follower) {
	contribute(host, nocaPlugin.id("follower"), (self) => {
		const runtime = self.registry(ServerRuntime);
		self.open(
			async () => {
				follower.look = ({ workspace, thing, principal }) =>
					runtime.value.host.root(
						async (ctx) => {
							const target = await ctx.get(Target.contract, { workspace, thing });
							if (!target.refresh) return false;
							await target.refresh({}, ctx);
							return true;
						},
						following(follower.life.context),
						{ principal },
					);
				return () => follower.close();
			},
			(stop) => stop(),
		);
	});
}
