import assert from "node:assert/strict";
import { it } from "node:test";
import { Presence } from "../presence.ts";
import { POINT_MS, PRESENCE, type Roster, type Update } from "../presence-wire.ts";
import { RfbRelay } from "../rfb.ts";

const view = { resource: "host/desk", thing: "target", workspace: "session", binding: "desktop", control: false };
function join(rooms: Presence, name: string, changes: Partial<typeof view> = {}) {
	const received: Update[] = [];
	const peer = rooms.connect({ ...view, ...changes, name }, (frame) => {
		assert.ok(frame.startsWith(PRESENCE));
		received.push(JSON.parse(frame.slice(PRESENCE.length)));
	});
	const send = (text: string) => peer.read(PRESENCE + text);
	send("join");
	return {
		received,
		send,
		close: peer.close,
		roster: () => received.findLast((update): update is Roster => "people" in update)!,
	};
}

it("exposes no presence until both RFB handshakes are complete", () => {
	const relay = new RfbRelay({ password: "test", toPage() {}, toVm() {}, control: () => false, end() {} });
	const version = Buffer.from("RFB 003.008\n");
	relay.fromVm(Buffer.concat([version, Uint8Array.of(1, 1, 0, 0, 0, 0)]));
	relay.fromPage(Buffer.concat([version, Uint8Array.of(1)]));
	assert.equal(relay.connected, false);
	relay.fromPage(Uint8Array.of(1));
	assert.equal(relay.connected, true);
	relay.fromPage(Uint8Array.of(255));
	assert.equal(relay.connected, false);
});

it("names only viewers through the same session, target and binding; hidden use is anonymous", () => {
	const rooms = new Presence();
	const one = join(rooms, "One");
	const otherHost = join(rooms, "Elsewhere", { resource: "different/desk", control: true });
	assert.equal(one.received.length, 1);
	const privateView = join(rooms, "Private", { workspace: "private", control: true });
	const alias = join(rooms, "Alias", { thing: "alias" });
	const rebound = join(rooms, "Changed", { binding: "changed" });
	assert.equal(one.received.length, 2, "no count of hidden viewers");
	assert.equal(one.roster().hidden, "control");
	for (const peer of [one, otherHost, privateView, alias, rebound]) {
		assert.equal(peer.roster().people.length, 1);
		assert.ok(peer.roster().people[0]!.self);
		peer.send("on");
		peer.received.length = 0;
	}
	privateView.send("500:700");
	one.send("0:10000");
	for (const peer of [one, otherHost, privateView, alias, rebound]) assert.equal(peer.received.length, 0);
	one.send("request");
	assert.deepEqual(
		privateView.roster().people.map((p) => p.name),
		["Private"],
	);
	assert.equal(privateView.roster().requested, true);
	assert.equal(one.roster().requested, true);
	assert.equal(otherHost.received.length, 0);
	assert.equal(alias.received.length, 0);
	assert.equal(rebound.received.length, 0);
	privateView.close();
	assert.equal(one.roster().requested, false);
	assert.equal(one.roster().hidden, "watch");
	alias.close();
	rebound.close();
	assert.equal(one.roster().hidden, undefined);
});

it("sends one anonymous request per watcher, never transfers control and withdraws on close", () => {
	const rooms = new Presence();
	const control = join(rooms, "A", { control: true });
	const first = join(rooms, "B");
	const second = join(rooms, "C");
	control.received.length = 0;
	first.send("request");
	first.send("request");
	second.send("request");
	control.send("request");
	assert.equal(control.received.length, 1);
	assert.equal(control.roster().requested, true);
	assert.deepEqual(
		control.roster().people.map((p) => [p.name, p.control]),
		[
			["A", true],
			["B", false],
			["C", false],
		],
	);
	first.close();
	assert.equal(control.roster().requested, true);
	second.close();
	assert.equal(control.roster().requested, false);
	second.send("request");
	assert.equal(control.roster().requested, false);
	control.close();
	const after = join(rooms, "After");
	assert.deepEqual(
		after.roster().people.map((p) => p.name),
		["After"],
	);
	after.send("request");
	assert.equal(after.roster().requested, false);
});

it("accepts only opt-in bounded coordinates, rate limits and never replays or forwards names from a client", (t) => {
	let now = 0;
	t.mock.method(performance, "now", () => now);
	const rooms = new Presence();
	const one = join(rooms, "Pi name");
	const two = join(rooms, "Another");
	const off = join(rooms, "Off");
	const id = two.roster().people.find((peer) => peer.name === "Pi name")!.id;
	two.send("on");
	two.received.length = off.received.length = 0;
	one.send("100:100");
	one.send("on");
	for (const text of ["Alice:100:100", "10100:2", "-1:0", "NaN:2", "1:Infinity", "0:0:1", "on".repeat(500)])
		one.send(text);
	one.send("10000:0");
	for (let i = 0; i < 100; i++) one.send("5000:5000");
	assert.deepEqual(two.received, [{ id, point: { x: 1, y: 0 } }]);
	assert.deepEqual(off.received, []);
	off.send("on");
	assert.deepEqual(off.received, [], "no saved coordinates for late arrivals");
	now += POINT_MS;
	one.send("2500:5000");
	one.send("off");
	one.send("clear");
	assert.deepEqual(off.received, [
		{ id, point: { x: 0.25, y: 0.5 } },
		{ id, point: null },
	]);
	one.close();
	one.send("on");
	now += POINT_MS;
	one.send("100:100");
	assert.ok(!two.roster().people.some((peer) => peer.id === id));
	assert.equal(two.received.at(-1), two.roster());
});

it("does not reintroduce a participant dropped while sending an update", () => {
	const rooms = new Presence();
	let slow = false;
	const viewer = rooms.connect({ ...view, name: "Behind" }, () => {
		if (slow) viewer.close();
	});
	viewer.read(`${PRESENCE}join`);
	const watching = join(rooms, "Still here");
	slow = true;
	join(rooms, "New");
	assert.deepEqual(
		watching.roster().people.map((peer) => peer.name),
		["Still here", "New"],
	);
});
