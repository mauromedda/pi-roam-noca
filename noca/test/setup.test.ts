import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { owner, TEST_MODEL_PROVIDER, testHarness, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import type { Cli } from "../cli.ts";
import { checkStatus } from "../diagnostics.ts";
import { testModel } from "../model-test.ts";
import { aliases, Setup } from "../setup.ts";
import { inventory, setupMachine } from "./setup-fixture.ts";

it("reports only known fields, rejects missing flags, controllers, duplicate links and unverified sandboxes", async () => {
	const { cli, calls, answers, services, box, vm, provider } = inventory();
	const check = async () => (await checkStatus(cli)).report;
	const report = await check();
	assert.doesNotMatch(JSON.stringify(report), /PRIVATE/);
	assert.equal(report.desktops[0]?.state, "ready");
	assert.equal(report.sandboxes[0]?.link, "mutual");
	assert.equal(report.sandboxes[0]?.activity, "busy");
	assert.equal(report.routes[0]?.origin, "https://model.example");
	assert.notEqual(report.routes[0]?.color, report.routes[1]?.color);
	assert.deepEqual([...calls].sort(), [...answers.keys()].sort());
	for (const flag of ["owned", "live", "ready", "listening"] as const) {
		services[1]![flag] = false;
		const desktop = (await check()).desktops[0];
		assert.equal(desktop?.browser, "notReady");
		assert.equal(desktop?.state, "notReady");
		services[1]![flag] = true;
	}
	services.pop();
	box.image_verification_skipped = true;
	provider.endpoint = "https://name:PRIVATE@model.example/v1?PRIVATE";
	const missing = await check();
	assert.equal(missing.desktops[0]?.terminal, "missing");
	assert.equal(missing.desktops[0]?.state, "notReady");
	assert.equal(missing.sandboxes[0]?.state, "unverified");
	assert.equal(missing.routes[0]?.state, "unverified");
	assert.doesNotMatch(JSON.stringify(missing), /PRIVATE/);
	answers.set("vm list", { vms: [vm, { ...vm, id: "other" }] });
	const ambiguous = await check();
	assert.equal(ambiguous.sandboxes[0]?.link, "mismatch");
	assert.equal(ambiguous.desktops[0]?.link, "mismatch");
	assert.equal(ambiguous.sandboxes[0]?.vm, undefined);
	assert.equal(ambiguous.desktops[1]?.state, "unreachable");
	answers.set("vm list", { vms: [vm, vm] });
	assert.equal((await check()).inventory, "unreachable");
});

it("does not run gateway or sandbox commands when the OpenShell cache is missing; a bad CLI stops discovery", async () => {
	const { cli, calls, answers } = inventory();
	answers.set("cache", "missing");
	assert.equal((await checkStatus(cli)).report.gateway, "missing");
	assert.ok(!calls.some((line) => /gateway|sandbox|task/.test(line)));
	calls.length = 0;
	answers.set("version", "noca 0.0.2 (commit: OTHER, built: test)");
	assert.equal((await checkStatus(cli)).report.cli, "unverified");
	assert.deepEqual(calls, ["version"]);
	calls.length = 0;
	answers.delete("version");
	assert.equal((await checkStatus(cli)).report.cli, "unreachable");
	assert.deepEqual(calls, ["version"]);
});

it("admits only makers using a machine and binds each model test to the connection and previewed routes once", async (t) => {
	const root = fileURLToPath(new URL("../", import.meta.url));
	const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, ctx);
	t.after(() => server.close(ctx));
	const h = await testHarness(server, { plugins: [root] }, ctx);
	const { session, workspace } = h;
	await h.close(ctx);
	const store = await thingsStore(server.host, ctx);
	const machine = (await store.placesIn(store.pi, ctx)).find((r) => r.kind === ThisDevice.name)!.thing as MachineId;
	const principal = await owner(server, ctx);
	const fixture = await setupMachine(server, machine);
	try {
		const params = { workspace, machine };
		await assert.rejects(
			server.host.root(async (c) => (await c.get(Setup, params)).check({}, c), ctx, {
				principal: { kind: "worker", session },
			}),
		);
		await assert.rejects(
			server.host.root(
				async (c) => (await c.get(Setup, { workspace, machine: workspace as unknown as MachineId })).check({}, c),
				ctx,
				{ principal },
			),
		);
		assert.deepEqual(fixture.calls, []);
		await server.host.root(
			async (c) => {
				const setup = await c.get(Setup, params);
				const check = async () => (await setup.check({}, c)).preview!;
				const preview = await check();
				assert.ok(preview);
				fixture.provider.endpoint = "https://changed.example";
				assert.equal((await setup.testModel({ runtime: "native", preview }, c))[0]?.result, "changed");
				await assert.rejects(setup.testModel({ runtime: "native", preview }, c));
				assert.ok(!fixture.calls.some((line) => line.startsWith("post")));
				const fresh = await check();
				const results = await setup.testModel({ runtime: "native", preview: fresh }, c);
				assert.deepEqual(
					results.map((r) => r.result),
					["passed", "passed"],
				);
				await assert.rejects(setup.testModel({ runtime: "native", preview: fresh }, c));
				await setup.testModel({ runtime: "codex", preview: await check() }, c);
				assert.deepEqual(
					fixture.calls.filter((line) => line.startsWith("post")),
					["post native noca/planning", "post native noca/general", "post codex noca/general"],
				);
				fixture.answers.set("post native noca/planning", "");
				const uncertain = await check();
				const stopped = await setup.testModel({ runtime: "native", preview: uncertain }, c);
				assert.deepEqual(
					stopped.map((r) => r.result),
					["unknown", "skipped"],
				);
				await assert.rejects(setup.testModel({ runtime: "native", preview: uncertain }, c));
				assert.equal(fixture.calls.filter((line) => line.startsWith("post")).length, 4);
			},
			ctx,
			{ principal },
		);
	} finally {
		fixture.restore();
	}
});

it("runs the actual isolated model script against fake HTTP, checks the PNG, protocol and exact structured call", async () => {
	// Never open a socket, even if a future regression switches libraries or follows a redirect.
	const mock = String.raw`
import base64, http.client, json, socket, sys, zlib
socket.socket = None
class Fake:
    def __init__(self, host, port, timeout):
        assert (host,port)==('127.0.0.1',8090)
        self.status = 200
    def request(self, method, path, text=None, headers=None):
        self.method = method
        if method == 'GET':
            assert path == '/health'
            return
        assert ANSWER not in ('pending','newPID')
        body = json.loads(text)
        chat = sys.argv[1] == 'native'
        assert method == 'POST' and path == ('/v1/chat/completions' if chat else '/v1/responses')
        assert body['tool_choice']=='required' and body['model']==sys.argv[2] and body['stream']!=chat
        parts = body['messages' if chat else 'input'][0]['content']
        assert 'red' not in parts[0]['text']
        encoded = parts[1]['image_url']
        png = base64.b64decode((encoded['url'] if chat else encoded).split(',')[1])
        assert zlib.decompress(png[41:]) == (b'\0'+b'\xff\0\0'*256)*256
    def getresponse(self): return self
    def read(self, size):
        if self.method == 'GET':
            return json.dumps({'pid':41 if ANSWER=='newPID' else 42,'status':'ok','credential_reload_pending':ANSWER=='pending'}).encode()
        fn = {'name':'report_color', 'arguments':json.dumps({'color':ANSWER})}
        if sys.argv[1]=='native':
            call = {'type':'function','id':'tool','function':fn}
            return json.dumps({'choices':[{'message':{'tool_calls':[call]}}]}).encode()
        call = {'type':'function_call','call_id':'tool',**fn}
        response = {'status':'completed','output':[call]}
        return b'data: '+json.dumps({'type':'response.completed','response':response}).encode()
    def close(self): pass
http.client.HTTPConnection = Fake
`;
	for (const runtime of ["native", "codex"] as const)
		for (const [answer, result] of Object.entries({
			red: "passed",
			blue: "failed",
			pending: "changed",
			newPID: "changed",
		})) {
			const cli: Cli = async (args, program) => {
				assert.equal(program, "python3");
				return execFileSync(
					"python3",
					[...args.slice(0, 2), `ANSWER='${answer}'\n${mock}\n${args[2]}`, ...args.slice(3)],
					{ encoding: "utf8" },
				);
			};
			assert.equal(await testModel(cli, runtime, { alias: aliases[1], color: "red", state: "ready" }, 42), result);
		}
});
