import { SCREEN_TRANSPORT } from "./contract.ts";

// A fresh ticket per attempt. An abnormal WebSocket end is eligible only after a watch was live.
export type View = { url: string; control: boolean; watchId?: string; retries: number };
export const retryDelays = [1000, 2000, 4000];
export function mayRecover(view: View, connected: boolean, code: number) {
	return (
		!view.control &&
		!!view.watchId &&
		((connected && code === 1006) || (code === SCREEN_TRANSPORT && (connected || view.retries > 0)))
	);
}

/** A short local sample, not remote desktop input or a record of what was on screen. */
export class Sample {
	bytes = 0;
	frames = 0;
	#sequence = 0;
	#started: number;
	#roundTrip?: number;
	constructor(now: number) {
		this.#started = now;
	}
	ping() {
		return `ping:${++this.#sequence}`;
	}
	answer(data: string, now: number) {
		if (data === `pong:${this.#sequence}` && this.#roundTrip === undefined) this.#roundTrip = now - this.#started;
	}
	finish(now: number, counting: boolean) {
		const ms = now - this.#started;
		const rate = (n: number) => (ms > 0 && ms < 6000 ? Math.round((1000 * n) / ms) : undefined);
		const reading = {
			bytes: rate(this.bytes),
			frames: counting ? rate(this.frames) : undefined,
			latency: ms < 6000 ? this.#roundTrip : undefined,
		};
		this.#started = now;
		this.bytes = this.frames = 0;
		this.#roundTrip = undefined;
		return reading;
	}
}
