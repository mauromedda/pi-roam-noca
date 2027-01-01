import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx, Workspace } from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { MachineConnections, MachineHosts } from "@earendil-works/pi-roam/v1/server/environments";
import { ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import { SshHost } from "@earendil-works/pi-roam/v1/ssh";
import { owner, TEST_MODEL_PROVIDER, testHarness, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { Discovery, Target } from "../contract.ts";
import { cache } from "./cache.ts";

async function until(test: () => Promise<boolean>) {
	for (let i = 0; i < 100; i++) {
		if (await test()) return;
		await delay(50);
	}
	assert.fail("The other machine was held up");
}

it("two machines with the same sandbox and VM IDs: a stalled NOCA does not delay a read, news or an answer", async (t) => {
	const root = fileURLToPath(new URL("../", import.meta.url));
	const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, ctx);
	const slow = `${server.home}/slow`;
	t.after(async () => {
		await rm(`${slow}/hold`, { force: true });
		await server.close(ctx);
	});
	const h = await testHarness(server, { plugins: [root] }, ctx);
	const { session, workspace } = h;
	await h.close(ctx);
	const store = await thingsStore(server.host, ctx);
	const machine = (await store.placesIn(store.pi, ctx)).find((row) => row.kind === ThisDevice.name)!
		.thing as MachineId;
	const principal = await owner(server, ctx);
	const make = (name: string, kind: typeof Target.name | typeof SshHost.name, input: object) =>
		server.host.root(
			async (c) =>
				(await (await c.get(Workspace, { workspace: store.pi })).makeThing!({ name, kind, input }, c)).thing,
			ctx,
			{ principal },
		);
	const remote = (await make("Other", SshHost.name, {
		address: { host: "example.invalid" },
		hostKeys: [],
		signIn: { kind: "system" },
	})) as MachineId;
	// Use a real Pi machine and its permissions, but no SSH: two separate test homes, each with its own executable.
	const local = await (await server.host.registry(MachineConnections, ctx)).value.reach(machine, ThisDevice.name, ctx);
	assert.ok(local);
	const connector = (await server.host.registry(MachineHosts, ctx)).value.get(SshHost.name)!;
	t.mock.method(connector, "connect", async () => ({ host: { ...local, home: slow }, close() {} }));
	for (const home of [server.home, slow]) {
		await mkdir(`${home}/.local/bin`, { recursive: true });
		await writeFile(
			`${home}/.local/bin/noca`,
			`#!/bin/sh
printf '%s %s\\n' "$1" "$2" >>calls
case "$1 $2" in
 'sandbox info') echo '{"sandbox":{"openshell_object_id":"'"$(cat generation 2>/dev/null || echo original)"'","id":"work","linked_vm":"desk","agent_runtime":"native","state":"ready","interface":"regular"}}';;
 'vm list') echo '{"vms":[{"id":"desk","created_at":"'"$(cat created 2>/dev/null || echo 2026-12-27T18:00:00Z)"'","os":"${home === slow ? "macos-arm64" : "windows"}","kind":"byovm","status":"ready","linked_sandbox":"work"}]}';;
 'sandbox list') echo '{"sandboxes":[{"id":"work","linked_vm":"desk","agent_runtime":"native","state":"ready","interface":"regular"}]}';;
 'vm services') echo '{"vm":"desk","state":"running","services":[{"name":"browser","port":8001}]}';;
 'task list') echo '{"tasks":[]}' ;;
 'task start') if [ -f busy ]; then echo "Error: sandbox work already has active task other in state running; stop, destroy, or resume that task before starting $5" >&2; exit 1;fi;echo "Started harness task $5 in sandbox work";;
 'task status')
   if [ -f hold ]; then touch waiting; while [ -f hold ]; do sleep .1; done; fi
   if [ -f replied ]; then echo '{"task_id":"'"$5"'","state":"running","requests":[]}'
   else echo '{"task_id":"'"$5"'","state":"awaiting_feedback","requests":[{"kind":"input","id":"q","status":"pending","payload":{"question":"[CONFIRM] Go?"}}]}'; fi;;
 'task respond') touch replied; echo Responded;;
 'task stop') echo Stopped;;
 *) exit 1;;
esac\n`,
			{ mode: 0o700 },
		);
	}
	const worker = { kind: "worker" as const, session };
	const find = (machine: MachineId, asAgent = false) =>
		server.host.root(async (c) => (await c.get(Discovery, { workspace, machine })).find({}, c), ctx, {
			principal: asAgent ? worker : principal,
		});
	await assert.rejects(find(remote, true));
	assert.equal(existsSync(`${slow}/calls`), false);
	await mkdir(`${slow}/.noca/openshell/gateway`, { recursive: true });
	await writeFile(`${slow}/.noca/openshell/gateway/manifest.yaml`, "");
	await assert.rejects(find(remote));
	assert.equal(existsSync(`${slow}/calls`), false);
	await cache(slow, "0.1.3");
	await assert.rejects(find(remote));
	assert.equal(existsSync(`${slow}/calls`), false);
	await cache(slow);
	await cache(server.home);
	assert.equal((await find(remote)).rows[0]?.desktop?.system, "macOS");
	const target = (machine: MachineId, extra = {}) =>
		make("Desktop", Target.name, {
			machine,
			vm: "desk",
			sandbox: "work",
			runtime: "native",
			agentStart: true,
			...extra,
		});
	await assert.rejects(
		target(machine, { desktop: { system: "Ubuntu", live: true, created: "2026-12-27T18:00:00Z" } }),
	);
	await assert.rejects(target(machine, { picked: "2026-12-20T18:00:00Z" }), /Check target/);
	const one = await target(remote);
	assert.equal((await find(remote)).rows[0]?.reason, "added");
	assert.equal((await find(machine)).rows[0]?.reason, undefined);
	const two = await target(machine);
	const hold = (c: Parameters<Parameters<typeof server.host.root>[0]>[0], thing = two) =>
		c.get(Target.contract, { workspace, thing });
	const start = (thing: typeof two) =>
		server.host.root(async (c) => (await hold(c, thing)).start!({ query: "Look", conversation: ROOT_MAIN }, c), ctx, {
			principal: worker,
		});
	const run = () => server.host.root(async (c) => (await hold(c)).run!.value!, ctx, { principal });
	await writeFile(`${slow}/hold`, "");
	await start(one);
	await until(async () => existsSync(`${slow}/waiting`));
	await start(two);
	await until(async () => (await run()).stages.some((s) => s.stage === "told"));
	const q = (await run()).question!;
	await store.rename({ thing: two, name: "Renamed" }, ctx);
	assert.equal((await run()).label, "Desktop · This device · Windows · work");
	await server.host.root(
		async (c) => {
			const second = await hold(c);
			assert.equal((await second.status!({}, c)).question?.id, q.id);
			await second.answer!({ task: q.task, question: q.id, asked: q.asked, agree: false }, c);
			assert.equal(second.profile?.value?.desktop?.system, "Windows");
			assert.equal(existsSync(`${server.home}/replied`), true);
			assert.doesNotMatch(await readFile(`${slow}/calls`, "utf8"), /respond/);
			await second.stop!({ task: q.task }, c);
			const first = await hold(c, one);
			await first.stop!({ task: first.run!.value!.task }, c);
		},
		ctx,
		{ principal },
	);
	await rm(`${slow}/hold`);
	const duplicate = await target(machine);
	await writeFile(`${server.home}/busy`, "");
	await assert.rejects(start(duplicate), /busy|has not ended/);
	await server.host.root(async (c) => assert.equal((await hold(c, duplicate)).run!.value!.state, "busy"), ctx, {
		principal,
	});
	await rm(`${server.home}/busy`);
	const actions = async () =>
		(await readFile(`${server.home}/calls`, "utf8")).match(/task (?:start|stop|respond|pause)/g);
	const sent = await actions();
	await writeFile(`${server.home}/generation`, "replacement");
	await assert.rejects(
		server.host.root(async (c) => (await hold(c)).again!({ task: q.task }, c), ctx, { principal }),
		/another NOCA/,
	);
	assert.deepEqual(await actions(), sent);
	await writeFile(`${server.home}/created`, "2026-12-28T12:00:00Z");
	await assert.rejects(start(two), /Check target/);
	await server.host.root(async (c) => (await hold(c)).inspect!({}, c), ctx, { principal });
	await rm(`${server.home}/replied`);
	await start(two);
	await until(async () => !!(await run()).question);
	const next = (await run()).question!;
	assert.match((await run()).label!, /Renamed · This device · Windows · work/);
	const before = await actions();
	await writeFile(`${server.home}/generation`, "third");
	await assert.rejects(
		server.host.root(
			async (c) =>
				(await hold(c)).answer!({ task: next.task, question: next.id, asked: next.asked, agree: true }, c),
			ctx,
			{ principal },
		),
		/another NOCA/,
	);
	assert.equal((await run()).state, "moved");
	assert.equal((await run()).question, null);
	assert.deepEqual(await actions(), before);
	await store.remove({ workspace: store.pi, thing: duplicate }, ctx);
	await store.remove({ workspace: store.pi, thing: two }, ctx);
	assert.equal((await find(machine)).rows[0]?.reason, undefined);
	assert.notEqual(await target(machine), two);
	assert.equal((await find(remote)).rows[0]?.reason, "added");
});
