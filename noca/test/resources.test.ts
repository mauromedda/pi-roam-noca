// Real admission, holds, method validation and server-side tracking, with the machine's exec boundary faked.
import assert from "node:assert/strict";
import { it } from "node:test";
import { setImmediate } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as ctx,
	type PiRoamPrincipal,
	type SessionId,
	type SignInId,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { owner, person, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { Target } from "../contract.ts";
import { type Action, Resources } from "../resource-contract.ts";
import { resourceMachine } from "./resource-fixture.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const link = { kind: "link", sandbox: "work", vm: "desk" } as const;
const unlink = { ...link, kind: "unlink" } as const;

it("requires a signed-in Admin, freezes one change per review and rechecks on dispatch and recovery", async (t) => {
	const server = await testServer({ plugins: [root] }, ctx);
	const store = await thingsStore(server.host, ctx);
	const workspace = store.pi;
	const machine = (await store.placesIn(workspace, ctx)).find((r) => r.kind === ThisDevice.name)!.thing as MachineId;
	const scope = { workspace, machine };
	const mock = await resourceMachine(server, machine);
	const slow = Promise.withResolvers<void>();
	t.after(async () => {
		slow.resolve();
		mock.restore();
		await server.close(ctx);
	});
	const user = await owner(server, ctx);
	const editor = await person(server, { name: "Editor", in: [workspace], role: "editor" }, ctx);
	const principal = { ...user, signIn: "main" as SignInId };
	const inventory = (principal: PiRoamPrincipal) =>
		server.host.root(async (c) => (await c.get(Resources, scope)).inventory({}, c), ctx, { principal });
	await assert.rejects(inventory({ ...editor, signIn: "editor" as SignInId }));
	await assert.rejects(inventory({ kind: "worker", session: "other" as SessionId }));
	await assert.rejects(inventory(user));
	assert.equal(mock.calls.length, 0);
	const elevated = await person(server, { name: "Admin", in: [workspace], role: "admin" }, ctx);
	await server.host.root(
		async (c) => {
			const held = await c.get(Resources, scope);
			const reading = await held.inventory({}, c);
			const { stamp } = await held.preview({ stamp: reading.stamp!, action: link }, c);
			mock.whenListing = async () => {
				await store.setRole(
					{
						workspace,
						party: { kind: "person", person: elevated.person },
						role: "editor",
						source: { kind: "manual" },
						by: { kind: "person", person: user.person },
					},
					ctx,
				);
			};
			// Losing Admin during the last task check can close the caller's hold before the guard answers.
			await held.confirm({ stamp }, c).catch(() => undefined);
		},
		ctx,
		{ principal: { ...elevated, signIn: "elevated" as SignInId } },
	);
	mock.whenListing = undefined;
	await assert.rejects(inventory({ ...elevated, signIn: "elevated" as SignInId }));
	assert.equal(mock.changes.length, 0);
	assert.equal((await inventory(principal)).job?.state, "blocked");
	await server.host.root(
		async (c) => {
			const held = await c.get(Resources, scope);
			mock.calls.length = 0;
			const read = () => held.inventory({}, c);
			async function preview(action: Action) {
				const result = await read();
				assert.doesNotMatch(JSON.stringify(result), /PRIVATE|private-work|192\.0\.2/);
				return held.preview({ stamp: result.stamp!, action }, c);
			}
			const pinned = mock.build;
			mock.build = "other";
			await assert.rejects(read());
			mock.build = pinned;
			mock.cache = "missing";
			await assert.rejects(read());
			assert.ok(!mock.calls.some((line) => line.startsWith("gateway")));
			mock.cache = "ok";
			mock.work.image_verification_skipped = true;
			await assert.rejects(read());
			mock.work.image_verification_skipped = false;
			mock.work.agent_runtime = "codex";
			await assert.rejects(preview(link));
			mock.work.agent_runtime = "native";
			mock.desktops.push({ ...mock.desk });
			await assert.rejects(read());
			mock.desktops.pop();
			mock.desk.linked_sandbox = "work";
			await assert.rejects(read());
			mock.desk.linked_sandbox = "";
			await assert.rejects(preview(unlink));
			await assert.rejects(preview({ kind: "create", sandbox: "work" }));
			await assert.rejects(preview({ kind: "create", sandbox: "--name" }));
			mock.trusted = false;
			const before = mock.calls.length;
			await assert.rejects(preview(link));
			assert.ok(!mock.calls.slice(before).some((line) => line.startsWith("vm services")));
			mock.trusted = true;
			await preview({ kind: "prepare" });
			assert.ok(!mock.calls.includes("credentials doctor"));
			mock.services[2]!.owned = false;
			await assert.rejects(preview(link));
			mock.services[2]!.owned = true;
			mock.base = true;
			await assert.rejects(preview({ kind: "prepare" }));
			mock.base = false;
			const busy = await preview(link);
			mock.task = "paused";
			assert.equal((await held.confirm({ stamp: busy.stamp }, c)).state, "blocked");
			mock.task = "";
			const stale = await preview(link);
			mock.whenListing = () => {
				mock.desk.address = "192.0.2.3";
			};
			assert.equal((await held.confirm({ stamp: stale.stamp }, c)).state, "blocked");
			mock.whenListing = undefined;
			const moved = await preview(link);
			mock.work.openshell_object_id = "new";
			assert.equal((await held.confirm({ stamp: moved.stamp }, c)).state, "blocked");
			const switched = await preview(link);
			mock.account = "b".repeat(64);
			assert.equal((await held.confirm({ stamp: switched.stamp }, c)).state, "blocked");
			mock.account = "a".repeat(64);
			const { stamp } = await preview(link);
			await assert.rejects(
				server.host.root(async (other) => (await other.get(Resources, scope)).confirm({ stamp }, other), ctx, {
					principal: { ...user, signIn: "other" as SignInId },
				}),
			);
			assert.equal(mock.changes.length, 0);
			mock.hold = slow.promise;
			const results = await Promise.allSettled([held.confirm({ stamp }, c), held.confirm({ stamp }, c)]);
			assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
			assert.deepEqual(mock.changes, ["sandbox link work desk"]);
		},
		ctx,
		{ principal },
	);
	// The initiating hold is gone. A new one reads the same job; no implicit change, even after a lost reply.
	assert.equal((await inventory(principal)).job?.state, "running");
	slow.resolve();
	await server.host.root(
		async (c) => {
			const held = await c.get(Resources, scope);
			async function ended() {
				for (;;) {
					const result = await held.inventory({}, c);
					if (result.job?.state !== "running") return result;
					await setImmediate();
				}
			}
			let result = await ended();
			assert.equal(result.job?.state, "verified");
			assert.equal(result.inventory?.desktops[0]?.sandbox, "work");
			await assert.rejects(held.preview({ stamp: result.stamp!, action: link }, c));
			async function change(action: Action) {
				const { stamp } = await held.inventory({}, c);
				const review = await held.preview({ stamp: stamp!, action }, c);
				await held.confirm({ stamp: review.stamp }, c);
				return ended();
			}
			// Hold the actual unlink between dispatch and acknowledgement. Another target for the
			// pair cannot launch, admit a controller or race another change through a second hold.
			const alias = (
				await (
					await c.get(Workspace, { workspace })
				).makeThing!(
					{
						name: "Another target",
						kind: Target.name,
						input: { machine, runtime: "native", sandbox: "work", vm: "desk", agentStart: false },
					},
					c,
				)
			).thing;
			const target = await c.get(Target.contract, { workspace, thing: alias });
			const wait = Promise.withResolvers<void>();
			mock.hold = wait.promise;
			mock.lose = true;
			const inventory = await held.inventory({}, c);
			const confirm = await held.preview({ stamp: inventory.stamp!, action: unlink }, c);
			try {
				assert.equal((await held.confirm({ stamp: confirm.stamp }, c)).state, "running");
				await assert.rejects(target.start!({ query: "Look" }, c), /resource busy/);
				await assert.rejects(target.openScreen!({ control: true }, c), /resource busy/);
				assert.ok(!mock.calls.some((line) => line.startsWith("task start")));
			} finally {
				wait.resolve();
			}
			result = await ended();
			assert.equal(result.job?.state, "unknown");
			assert.equal(result.inventory?.desktops[0]?.sandbox, undefined);
			await assert.rejects(held.preview({ stamp: result.stamp!, action: link }, c));
			mock.work.openshell_object_id = "replacement";
			const replacement = await ended();
			await assert.rejects(held.inspected({ stamp: replacement.stamp! }, c));
			mock.work.openshell_object_id = "new";
			const after = await ended();
			assert.equal((await held.inspected({ stamp: after.stamp! }, c)).state, "inspected");
			mock.lose = false;
			assert.equal((await change({ kind: "prepare" })).job?.created, "vm-new");
			mock.lose = true;
			result = await change({ kind: "create", sandbox: "lab" });
			assert.equal(result.job?.state, "unknown");
			assert.equal(result.inventory?.sandboxes[0]?.id, "lab");
			assert.doesNotMatch(JSON.stringify(result), /PRIVATE|192\.0\.2/);
			assert.deepEqual(mock.changes, [
				"sandbox link work desk",
				"sandbox unlink work",
				"vm create --service-tag v0.0.2 --output json",
				"sandbox create --name lab --base-tag v0.0.2 --pull-policy always --output json",
			]);
		},
		ctx,
		{ principal },
	);
});
