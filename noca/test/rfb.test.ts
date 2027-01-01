import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { keysyms, pause } from "../keys.ts";
import { INPUT_DRAIN_MS, type RelayEnd, RfbRelay, vncResponse } from "../rfb.ts";
import { Screens, screenOf } from "../screens.ts";

const VERSION = Buffer.from("RFB 003.008\n");
function relay(control: boolean | (() => boolean)) {
	const vm: Buffer[] = [];
	const page: Buffer[] = [];
	const ends: RelayEnd[] = [];
	const at = new RfbRelay({
		password: "secret-long",
		control: typeof control === "function" ? control : () => control,
		toVm: (b) => vm.push(Buffer.from(b)),
		toPage: (b) => page.push(Buffer.from(b)),
		end: (why) => ends.push(why),
	});
	const drain = (from: Buffer[]) => Buffer.concat(from.splice(0));
	return { at, ends, vm: () => drain(vm), page: () => drain(page) };
}
function opened(control: boolean | (() => boolean)) {
	const r = relay(control);
	r.at.fromVm(VERSION);
	r.at.fromVm(Uint8Array.of(2, 1, 2));
	r.at.fromVm(Buffer.alloc(16, 7));
	r.at.fromVm(Buffer.alloc(4));
	r.at.fromPage(VERSION);
	r.at.fromPage(Uint8Array.of(1));
	r.at.fromPage(Uint8Array.of(0)); // asks for an exclusive session
	return r;
}

it("answers VNC's challenge as the reference DES vector does", () => {
	// VNC reverses each key byte's bits: this password is DES key 0x0123456789abcdef.
	const password = Buffer.from([0x80, 0xc4, 0xa2, 0xe6, 0x91, 0xd5, 0xb3, 0xf7]).toString("latin1");
	assert.equal(vncResponse(Buffer.from("4e6f772069732074", "hex"), password).toString("hex"), "3fa40e8a984d4815");
});

it("signs in itself: the page sees no challenge, and a wrong password ends before the page starts", () => {
	const r = opened(false);
	assert.deepEqual(r.ends, []);
	assert.deepEqual(
		r.vm(),
		Buffer.concat([VERSION, Uint8Array.of(2), vncResponse(Buffer.alloc(16, 7), "secret-long"), Uint8Array.of(1)]),
	);
	assert.deepEqual(r.page(), Buffer.concat([VERSION, Uint8Array.of(1, 1), Buffer.alloc(4)]));
	const bad = relay(false);
	bad.at.fromVm(Buffer.concat([VERSION, Uint8Array.of(1, 2), Buffer.alloc(16), Uint8Array.of(0, 0, 0, 1)]));
	assert.deepEqual(bad.ends, ["auth"]);
	assert.equal(bad.page().length, 0);
});

it("passes input only to someone in control, whatever way the page cuts its messages", () => {
	const key = Buffer.from([4, 1, 0, 0, 0, 0, 0, 97]);
	const click = Buffer.from([5, 1, 0, 9, 0, 9]);
	const update = Buffer.from([3, 1, 0, 0, 0, 0, 0, 16, 0, 9]);
	const text = Buffer.concat([Buffer.from([6, 0, 0, 0, 0, 0, 0, 3]), Buffer.from("abc")]);
	const size = Buffer.concat([Buffer.from([251, 0, 4, 0, 3, 0, 1, 0]), Buffer.alloc(16)]);
	const power = Buffer.from([250, 0, 1, 2]);
	// Tight, then wider pointers, clipboards and keys by position: only the first is offered to the VM.
	const encodings = Buffer.from([
		2, 0, 0, 4, 0, 0, 0, 7, 0xff, 0xff, 0xfe, 0xc4, 0xc0, 0xa1, 0xe5, 0xce, 0xff, 0xff, 0xfe, 0xfe,
	]);
	const all = Buffer.concat([key, text, click, size, update, power, encodings]);
	const tight = Buffer.from([2, 0, 0, 1, 0, 0, 0, 7]);
	for (const step of [1, 5, all.length]) {
		for (const [control, expected] of [
			[false, Buffer.concat([update, tight])],
			[true, Buffer.concat([key, click, update, tight])],
		] as const) {
			const r = opened(control);
			r.vm();
			for (let i = 0; i < all.length; i += step) r.at.fromPage(all.subarray(i, i + step));
			assert.deepEqual(r.vm(), expected);
			assert.deepEqual(r.ends, []);
		}
	}
	for (const message of [[7], [255, 0], [6, 0, 0, 0, 0x7f, 0, 0, 0], [2, 0, 0xff, 0xff]]) {
		const r = opened(true);
		r.vm();
		r.at.fromPage(Buffer.from(message));
		r.at.fromPage(key);
		assert.deepEqual([r.ends, r.vm().length], [["protocol"], 0]);
	}
});

it("reads the screen's address from NOCA's record, and nothing shaped like an option or a command", () => {
	const record = (vnc: string) =>
		`NAME          vm1\nSSH_PASSWORD  other\nVNC           ${vnc}\nVNC_PASSWORD  s3cret\nNOVNC  x\n`;
	assert.deepEqual(screenOf(record("192.0.2.8:5901")), { host: "192.0.2.8", port: 5901, password: "s3cret" });
	for (const vnc of ["-oProxy:1", "host", "$(id):1", "a b:1"]) assert.equal(screenOf(record(vnc)), undefined);
});

it("turns pasted text into keys: characters, line breaks and tabs, without a final line break", () => {
	assert.deepEqual(keysyms("aZ9@\r\n\tè€\n"), [0x61, 0x5a, 0x39, 0x40, 0xff0d, 0xff09, 0xe8, 0x010020ac]);
	assert.deepEqual(keysyms("\u0000\u001b\u007f\u0085"), []); // no control characters
	assert.deepEqual(keysyms("𝒳"), [0x0101d4b3]);
	assert.ok(pause(0x61) < pause(0xe8));
});

it("checks each event separately and releases only forwarded keys and drag on retirement", () => {
	let remaining = 2;
	const r = opened(() => --remaining >= 0);
	r.vm();
	const key = Buffer.from([4, 1, 0, 0, 0, 0, 0, 97]);
	const drag = Buffer.from([5, 1, 0, 3, 0, 4]);
	r.at.fromPage(Buffer.concat([key, drag, key, key, drag]));
	assert.deepEqual(r.vm(), Buffer.concat([key, drag]));
	assert.equal(r.at.release(), true);
	assert.equal(r.at.release(), false);
	remaining = 1;
	r.at.fromPage(key);
	assert.deepEqual(r.vm(), Buffer.from([4, 0, 0, 0, 0, 0, 0, 97, 5, 0, 0, 3, 0, 4]));
});

function bindLaunches(screens: Screens) {
	const value = { pending: [] };
	return screens.bindLaunches({ value, change: async (fn) => fn(value) });
}

const ticket = (thing: string, resource: string, control = false) =>
	({ thing, resource, object: "box", binding: "a", control, person: "first", signIn: "browser" }) as Parameters<
		Screens["admit"]
	>[0];
const principal = { kind: "person", person: "first", signIn: "browser" } as never;
const token = (path: string) => path.split("/").at(-1)!;

it("retires only the changed desktop's live sockets and outstanding tickets", () => {
	const screens = new Screens();
	const first = ticket("first", "1");
	const id = token(screens.admit(first));
	const closed: string[] = [];
	const enter = (thing: string, resource: string) => {
		const open = screens.take(token(screens.admit(ticket(thing, resource))), principal)!;
		const channel = screens.enter(open, () => {
			closed.push(thing);
			channel!.leave();
		});
	};
	enter("first", "1");
	enter("alias", "1");
	enter("second", "2");
	screens.drop("first", "a", "1");
	assert.deepEqual(closed, []);
	screens.drop("first", "b", "1");
	assert.equal(screens.take(id, principal), undefined);
	assert.deepEqual(closed, ["first", "alias"]);
	screens.drop("second");
	assert.deepEqual(closed, ["first", "alias", "second"]);
});

it("excludes aliases from grant through expiry, before and after the single-use ticket opens", async (t) => {
	const screens = new Screens();
	bindLaunches(screens);
	let now = 0;
	t.mock.method(Date, "now", () => now);
	const first = ticket("first", "host1/vm1", true);
	const other = ticket("second", "host1/vm1", true);
	const grant = (at: typeof first) => screens.change(at.thing, at, async () => token(screens.admit(at)));
	const late = await grant(first);
	assert.equal(screens.take(late, { kind: "person", person: "first", signIn: "other" } as never), undefined);
	assert.equal(screens.take(late, principal), undefined);
	const unsigned = await screens.change(first.thing, first, async () => screens.admit(first));
	screens.cancel(unsigned);
	assert.equal(screens.take(token(unsigned), principal), undefined);
	const pending = await grant(first);
	await assert.rejects(grant(first));
	await assert.rejects(grant(other));
	await assert.rejects(
		screens.change(other.thing, other, async () => assert.fail("mutation during a grant")),
		/control/,
	);
	assert.equal(new Screens().take(pending, principal), undefined, "a restart cannot restore a grant");
	now = 60_001;
	assert.equal(screens.take(pending, principal), undefined);
	const id = await grant(other);
	const connection = screens.enter(screens.take(id, principal)!, () => connection!.leave())!;
	assert.equal(screens.take(id, principal), undefined);
	await assert.rejects(grant(first));
	assert.equal(connection.controls(), true);
	const otherHost = ticket("third", "host2/vm1", true);
	const independent = screens.enter(screens.take(await grant(otherHost), principal)!, () => independent!.leave())!;
	connection.leave();
	const replacement = screens.enter(screens.take(await grant(first), principal)!, () => replacement!.leave())!;
	assert.equal(connection.controls(), false);
	assert.equal(replacement.controls(), true);
	screens.observe(other, "different", { state: "running", hadInput: false });
	assert.equal(replacement.controls(), false);
	assert.equal(independent.controls(), true);
	now += 15 * 60_000;
	assert.equal(independent.controls(), false);
	await grant(otherHost);
});

it("fails closed without the server's launch store, including while it reopens", async () => {
	const screens = new Screens();
	const a = ticket("one", "one");
	const change = () => screens.change(a.thing, a, async () => 1);
	await assert.rejects(change(), /resource busy/);
	const unbind = bindLaunches(screens);
	assert.equal(await change(), 1);
	unbind();
	await assert.rejects(change(), /resource busy/);
	await assert.rejects(
		screens.withInfrastructure("all", async () => 1),
		/resource busy/,
	);
});

it("retires input immediately but excludes controllers and writers until the release pipe closes", async (t) => {
	t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
	const screens = new Screens();
	bindLaunches(screens);
	const first = ticket("first", "vm", true);
	const next = ticket("alias", "vm", true);
	const grant = (at: typeof first) => screens.change(at.thing, at, async () => token(screens.admit(at)));
	const r = opened(() => channel.controls());
	const events: (string | Buffer)[] = [];
	const pipe = {
		write: () => assert.fail("unexpected write"),
		endInput: () => events.push(r.vm(), "eof"),
		close: () => events.push("close"),
	};
	const channel = screens.enter(screens.take(await grant(first), principal)!, () => channel.leave(r.at, pipe))!;
	const drag = Buffer.from([5, 1, 0, 3, 0, 4]);
	r.vm();
	r.at.fromPage(drag);
	assert.deepEqual(r.vm(), drag);
	screens.drop(first.thing);
	assert.equal(channel.controls(), false);
	r.at.fromPage(drag);
	assert.equal(r.vm().length, 0);
	t.mock.timers.tick(INPUT_DRAIN_MS - 1);
	channel.leave(); // a second teardown must not free or extend the reservation
	const up = Buffer.from([5, 0, 0, 3, 0, 4]);
	assert.deepEqual(events, [up, "eof"]);
	await assert.rejects(grant(next), /control/);
	await assert.rejects(
		screens.change(first.thing, first, async () => assert.fail("task ran")),
		/control/,
	);
	await assert.rejects(
		screens.withInfrastructure("all", async () => assert.fail("resource changed")),
		/views/,
	);
	t.mock.timers.tick(1);
	assert.deepEqual(events, [up, "eof", "close"]);
	const replacement = screens.enter(screens.take(await grant(next), principal)!, () => replacement.leave())!;
	assert.equal(replacement.controls(), true);
	assert.equal(channel.controls(), false);
	replacement.leave();
});

it("drains a final page key-up too, but not a watch or idle controller", (t) => {
	t.mock.timers.enable({ apis: ["Date"] });
	const up = Buffer.from([4, 1, 0, 0, 0, 0, 0, 97, 4, 0, 0, 0, 0, 0, 0, 97]);
	for (const control of [false, true]) {
		const r = opened(control);
		r.at.fromPage(up);
		assert.equal(r.at.release(), control);
	}
	const idle = opened(true);
	idle.at.fromPage(up);
	t.mock.timers.tick(INPUT_DRAIN_MS);
	assert.equal(idle.at.release(), false);
});

it("keeps four views per target and refuses infrastructure changes while any view or mutation is pending", async () => {
	const screens = new Screens();
	bindLaunches(screens);
	const a = ticket("one", "one");
	const work = async () => 1;
	const change = () => screens.withInfrastructure("all", work);
	await screens.withInfrastructure(new Set([a.object]), async () => {
		const independent = { ...a, object: "other-host-box", resource: "other-host-vm" };
		await assert.rejects(screens.change(a.thing, a, work, "interrupt"));
		await assert.rejects(screens.change(a.thing, independent, work));
		assert.equal(await screens.change(a.thing, independent, work, "interrupt"), 1);
	});
	const pending = screens.admit(a);
	await assert.rejects(change());
	screens.take(token(pending), principal);
	const watch = (at = a) => screens.enter(screens.take(token(screens.admit(at)), principal)!, () => {});
	const views = Array.from({ length: 4 }, () => watch()!);
	for (const view of views) assert.equal(view.controls(), false);
	assert.equal(watch(), undefined);
	const alias = watch(ticket("two", "one"))!;
	for (const view of views) view.leave();
	await assert.rejects(change());
	alias.leave();
	await screens.withInfrastructure("all", async () => {
		await assert.rejects(change());
		await assert.rejects(screens.withTarget(work));
		await assert.rejects(screens.change(a.thing, a, work));
		assert.throws(() => screens.admit(a));
	});
	const slow = Promise.withResolvers<void>();
	const writing = screens.change(a.thing, a, () => slow.promise);
	await assert.rejects(change());
	await assert.rejects(screens.change("alias", a, work));
	slow.resolve();
	await writing;
	await screens.launch(a.thing, a.resource, ctx);
	await assert.rejects(change());
	await assert.rejects(screens.change("alias", a, work));
	await screens.observed(a.thing, ctx);
	screens.setUnsafe(a.object, true);
	await assert.rejects(screens.change(a.thing, a, work));
	assert.throws(() => screens.admit(a));
	screens.setUnsafe(a.object, false);
	assert.equal(await change(), 1);
});
