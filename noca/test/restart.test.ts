import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx, type SignInId, Workspace } from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { owner, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { START_CHECK_MS, Target } from "../contract.ts";
import { resourceMachine } from "./resource-fixture.ts";

it("protects a desktop alias after a lost dispatch and Pi restart, before the original target reopens", async (t) => {
	let server = await testServer({ plugins: [fileURLToPath(new URL("../", import.meta.url))] }, ctx);
	const store = await thingsStore(server.host, ctx);
	const workspace = store.pi;
	const machine = (await store.placesIn(workspace, ctx)).find((r) => r.kind === ThisDevice.name)!.thing as MachineId;
	const principal = { ...(await owner(server, ctx)), signIn: "main" as SignInId };
	const linked = async () => {
		const mock = await resourceMachine(server, machine);
		mock.work.linked_vm = mock.desk.id;
		mock.desk.linked_sandbox = mock.work.id;
		return mock;
	};
	let mock = await linked();
	t.after(async () => {
		await server.close(ctx);
		mock.restore();
	});
	const input = { machine, vm: "desk", sandbox: "work", runtime: "native", agentStart: false };
	const make = (name: string) =>
		server.host.root(
			async (c) => {
				const here = await c.get(Workspace, { workspace });
				return (await here.makeThing!({ name, kind: Target.name, input }, c)).thing;
			},
			ctx,
			{ principal },
		);
	const first = await make("First");
	const alias = await make("Second");
	const independent = await make("Other host");
	// The mock records task writes but rejects them, and keeps reporting an empty task list.
	await server.host.root(
		async (c) => {
			const target = await c.get(Target.contract, { workspace, thing: first });
			await assert.rejects(target.start!({ query: "Look" }, c));
			assert.equal(target.run!.value!.state, "unconfirmed");
		},
		ctx,
		{ principal },
	);
	assert.equal(mock.calls.filter((line) => line.startsWith("task start ")).length, 1);
	const clock = Date.now;
	let offset = START_CHECK_MS / 2;
	t.mock.method(Date, "now", () => clock() + offset);
	server = await server.restart(ctx);
	mock.restore();
	mock = await linked();
	await server.host.root(
		async (c) => {
			const target = await c.get(Target.contract, { workspace, thing: alias });
			const start = () => target.start!({ query: "Again" }, c);
			await assert.rejects(start(), /resource busy/);
			await assert.rejects(target.openScreen!({ control: true }, c), /resource busy/);
			assert.equal(target.run!.value, null);
			assert.ok(!mock.calls.some((line) => line.startsWith("task ")));
			// An unrelated host is independent. On expiry the original host must also pass the live busy check.
			mock.task = "running";
			mock.account = "b".repeat(64);
			const other = await c.get(Target.contract, { workspace, thing: independent });
			await assert.rejects(other.start!({ query: "Look" }, c), /has not ended/);
			mock.account = "a".repeat(64);
			await assert.rejects(start(), /resource busy/);
			offset = START_CHECK_MS; // Measured from dispatch, not from the restart.
			await assert.rejects(start(), /has not ended/);
			assert.deepEqual(
				mock.calls.filter((line) => line.startsWith("task ")),
				["task list work", "task list work"],
			);
		},
		ctx,
		{ principal },
	);
});
