import assert from "node:assert/strict";
import { it } from "node:test";
import { SCREEN_AUTH, SCREEN_FORBIDDEN, SCREEN_GONE, SCREEN_TRANSPORT, SCREEN_UNAVAILABLE } from "../contract.ts";
import { mayRecover, retryDelays, Sample } from "../watch.ts";

it("only retries a lost watch, never a rejection or an attempt to control", () => {
	const watch = { url: "unused", control: false, watchId: "original", retries: 0 };
	assert.deepEqual(retryDelays, [1000, 2000, 4000]);
	for (const code of [1006, SCREEN_TRANSPORT]) {
		assert.ok(mayRecover(watch, true, code));
		assert.equal(mayRecover({ ...watch, retries: 1 }, false, code), code === SCREEN_TRANSPORT);
		assert.equal(mayRecover(watch, false, code), false);
		assert.equal(mayRecover({ ...watch, control: true }, true, code), false);
		assert.equal(mayRecover({ ...watch, watchId: undefined }, true, code), false);
	}
	for (const code of [1000, 1008, 1011, SCREEN_AUTH, SCREEN_FORBIDDEN, SCREEN_GONE, SCREEN_UNAVAILABLE, 4999])
		assert.equal(mayRecover(watch, true, code), false);
});

it("samples bytes and completed frames independently, ignores late pongs and leaves stale readings blank", () => {
	const sample = new Sample(300);
	assert.equal(sample.ping(), "ping:1");
	sample.bytes = 4000;
	sample.frames = 50;
	sample.answer("pong:1", 317);
	sample.answer("pong:1", 419);
	assert.deepEqual(sample.finish(2300, true), { bytes: 2000, frames: 25, latency: 17 });
	assert.equal(sample.ping(), "ping:2");
	sample.answer("pong:1", 2510);
	assert.deepEqual(sample.finish(4300, false), { bytes: 0, frames: undefined, latency: undefined });
	sample.bytes = 120;
	assert.deepEqual(sample.finish(17000, true), { bytes: undefined, frames: undefined, latency: undefined });
});
