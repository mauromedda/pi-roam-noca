import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx, Workspace } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { owner, TEST_MODEL_PROVIDER, testHarness, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { keyLine, Target } from "../contract.ts";
import { fingerprint, makeKey, quote, sshProblem } from "../ssh.ts";

const SSHD = "/usr/sbin/sshd";

it("makes OpenSSH keys that ssh-keygen reads, and quotes every argument as one word", async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "noca-key-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const { privateKey, publicKey } = makeKey("pi-roam-noca");
	await writeFile(join(dir, "key"), privateKey, { mode: 0o600 });
	const read = execFileSync("ssh-keygen", ["-y", "-f", join(dir, "key")], { encoding: "utf8" }).trim();
	assert.equal(read.split(" ").slice(0, 2).join(" "), publicKey.split(" ").slice(0, 2).join(" "));
	assert.ok(
		execFileSync("ssh-keygen", ["-lf", join(dir, "key")], { encoding: "utf8" }).includes(fingerprint(publicKey)),
	);
	for (const word of ["a b", "it's", "$(id)", "`id`", "a\nb", "--x=;rm -rf ~", ""])
		assert.equal(execFileSync("sh", ["-c", `printf %s ${quote(word)}`], { encoding: "utf8" }), word);
});

it("tells connection failures from NOCA's own", () => {
	const at = (code: number | undefined, stderr = "") => sshProblem({ code, stderr, stdout: "" });
	assert.equal(at(0), undefined);
	assert.equal(at(1, "Permission denied"), undefined); // NOCA's own words, not ssh's
	assert.equal(at(127), "noNoca");
	assert.equal(at(255, "u@h: Permission denied (publickey)."), "refused");
	assert.equal(at(255, "Host key verification failed."), "hostKeyChanged");
	assert.equal(at(255, "connect to host h port 22: Connection refused"), "unreachable");
	assert.equal(at(undefined), "unreachable");
});

async function orchestrator(dir: string) {
	const port = await new Promise<number>((resolve) => {
		const s = createServer().listen(0, "127.0.0.1", () => {
			const { port } = s.address() as { port: number };
			s.close(() => resolve(port));
		});
	});
	await mkdir(join(dir, "home/.local/bin"), { recursive: true });
	await writeFile(
		join(dir, "home/.local/bin/noca"),
		`#!/bin/sh
printf '%s\\n' "$*" >> ${dir}/calls
case "$1 $2" in
 'version ') echo 'noca 0.0.2 (test)';;
 'sandbox info') echo '{"sandbox":{"openshell_object_id":"original","id":"pi-native","interface":"regular","agent_runtime":"native","state":"ready","linked_vm":"vm1"}}';;
 'vm list') echo '{"vms":[{"id":"vm1","created_at":"2026-12-27T18:00:00Z","os":"macos-arm64","kind":"local","status":"ready","linked_sandbox":"pi-native"}]}';;
 'task stop') echo Stopped;;
 'vm services') echo '{"vm":"vm1","state":"running","services":[{"name":"computer","port":8000,"listening":true,"live":true,"ready":true,"owned":true}]}';;
 'task list') echo '{"tasks":[]}' ;;
 'task start') echo "Started harness task $5 in sandbox $3";;
 *) exit 1;;
esac\n`,
		{ mode: 0o700 },
	);
	await writeFile(
		join(dir, "enter"),
		`#!/bin/sh\ncd ${dir}/home || exit 1\nHOME=${dir}/home exec sh -c "$SSH_ORIGINAL_COMMAND"\n`,
		{
			mode: 0o700,
		},
	);
	await writeFile(join(dir, "authorized"), "", { mode: 0o600 });
	const hostKey = async () => {
		await rm(join(dir, "host"), { force: true });
		await rm(join(dir, "host.pub"), { force: true });
		execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", join(dir, "host")]);
	};
	await hostKey();
	await writeFile(
		join(dir, "config"),
		`Port ${port}\nListenAddress 127.0.0.1\nHostKey ${dir}/host\nPidFile none\nAuthorizedKeysFile ${dir}/authorized\nStrictModes no\nPasswordAuthentication no\nKbdInteractiveAuthentication no\nUsePAM no\nPerSourcePenalties no\nForceCommand ${dir}/enter\n`,
	);
	let child: ChildProcess | undefined;
	const start = async () => {
		child = spawn(SSHD, ["-D", "-e", "-f", join(dir, "config")], { stdio: "ignore" });
		for (let i = 0; i < 50; i++) {
			try {
				if (
					execFileSync("ssh-keyscan", ["-T", "2", "-p", String(port), "127.0.0.1"], {
						stdio: ["ignore", "pipe", "ignore"],
					}).length
				)
					return;
			} catch {}
			await new Promise((r) => setTimeout(r, 100));
		}
		throw new Error("sshd did not start");
	};
	const stop = async () => {
		const gone = new Promise((r) => child?.once("exit", r));
		child?.kill();
		await gone;
	};
	await start();
	return { port, start, stop, hostKey };
}

it(
	"reaches NOCA over its own key only: pinned host, tested before use, agents need Admin to change it",
	{
		skip: !existsSync(SSHD) && "no sshd here",
	},
	async (t) => {
		const dir = await realpath(await mkdtemp(join(tmpdir(), "noca-sshd-")));
		const remote = await orchestrator(dir);
		t.after(async () => {
			await remote.stop();
			await rm(dir, { recursive: true, force: true });
		});
		const root = fileURLToPath(new URL("../", import.meta.url));
		const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, ctx);
		try {
			const h = await testHarness(server, { plugins: [root] }, ctx);
			try {
				const store = await thingsStore(server.host, ctx);
				const machine = (await store.placesIn(store.pi, ctx)).find((row) => row.kind === ThisDevice.name)!.thing;
				const principal = await owner(server, ctx);
				const thing = await server.host.root(
					async (c) =>
						(
							await (
								await c.get(Workspace, { workspace: h.workspace })
							).makeThing!(
								{
									name: "Desktop",
									kind: Target.name,
									input: { machine, vm: "vm1", sandbox: "pi-native", runtime: "native", agentStart: true },
								},
								c,
							)
						).thing,
					ctx,
					{ principal },
				);
				type Held = Awaited<ReturnType<typeof hold>>;
				const hold = (c: Parameters<Parameters<typeof server.host.root>[0]>[0]) =>
					c.get(Target.contract, { workspace: h.workspace, thing });
				const as = <T>(work: (held: Held, c: typeof ctx) => Promise<T>) =>
					server.host.root(async (c) => work(await hold(c), c), ctx, { principal });
				const ask = async (code: string) => {
					h.respond([
						fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
						fauxAssistantMessage([fauxText("Done")]),
					]);
					await h.ask("Call NOCA.", ctx);
					return h.results().at(-1)!.text;
				};
				const address = { host: "127.0.0.1", port: remote.port, user: userInfo().username };
				const call = (name: string, args: object = {}) =>
					ask(`return await tools.hikma__noca__target__${name}(${JSON.stringify({ target: thing, ...args })})`);

				// The session's agents (Editor of it) read it, but change nothing.
				assert.match(await call("connection"), /"connection":null/);
				assert.match(await call("connect", { address }), /Admin|may not|elevation/i);
				assert.equal(await as(async (held) => held.connection!.value), null);

				await as((held, c) => held.setConnection!({ address }, c));
				assert.match(await call("inspect"), /not finished|Finish/);
				const first = await as((held, c) => held.checkConnection!({}, c));
				assert.equal(first.state, "newHostKey");
				assert.equal(first.known, false);
				assert.equal(first.fingerprint, fingerprint(await readFile(join(dir, "host.pub"), "utf8")));
				await assert.rejects(
					as((held, c) => held.trustHost!({ fingerprint: `SHA256:${"A".repeat(43)}` }, c)),
					/another key/,
				);
				await as((held, c) => held.trustHost!({ fingerprint: first.fingerprint! }, c));
				// The server user's own keys are never tried: refused until this very key is authorized.
				assert.equal((await as((held, c) => held.checkConnection!({}, c))).state, "refused");
				const { publicKey } = (await as(async (held) => held.connection!.value))!;
				assert.ok((await call("connection")).includes(publicKey));
				await writeFile(join(dir, "authorized"), `${keyLine(publicKey)}\n`);
				assert.equal((await as((held, c) => held.checkConnection!({}, c))).state, "ready");
				assert.match(await call("inspect"), /computer :8000 · ready/);
				assert.match(await call("start", { query: "It's $(touch pwned); `id`" }), /submitted/);
				assert.match(
					await readFile(join(dir, "calls"), "utf8"),
					/^task start pi-native --task-id pi-[a-z0-9-]+ --approve-tools --query=It's \$\(touch pwned\); `id`$/m,
				);

				// A task (and its answers) must not follow the target to a different NOCA account.
				const move = () => as((held, c) => held.setConnection!({ address: { ...address, user: "Tester" } }, c));
				await assert.rejects(move(), /has not ended/);
				await assert.rejects(
					as((held, c) => held.removeConnection!({}, c)),
					/has not ended/,
				);
				await as((held, c) => held.stop!({ task: held.run!.value!.task }, c));
				const desktop = () => as(async (held) => held.profile!.value?.desktop);
				assert.equal((await desktop())?.system, "macOS");
				// Another user name keeps the trusted host but needs a new test; another port needs both.
				await move();
				assert.equal(await desktop(), undefined);
				let now = (await as(async (held) => held.connection!.value))!;
				assert.deepEqual([now.tested, now.hostKey, now.publicKey], [false, first.fingerprint, publicKey]);
				assert.equal((await as((held, c) => held.checkConnection!({}, c))).state, "refused");
				await as((held, c) => held.setConnection!({ address: { ...address, port: 1 } }, c));
				now = (await as(async (held) => held.connection!.value))!;
				assert.deepEqual([now.tested, now.hostKey], [false, null]);
				assert.equal((await as((held, c) => held.checkConnection!({}, c))).state, "unreachable");
				await as((held, c) => held.setConnection!({ address }, c));
				await as((held, c) => held.trustHost!({ fingerprint: first.fingerprint! }, c));
				assert.equal((await as((held, c) => held.checkConnection!({}, c))).state, "ready");

				// A host that changed its key is never used, and both sides are told.
				await remote.stop();
				await remote.hostKey();
				await remote.start();
				assert.match(await call("inspect"), /hostKeyChanged|another host key/);
				const changed = await as((held, c) => held.checkConnection!({}, c));
				assert.equal(changed.state, "hostKeyChanged");
				assert.notEqual(changed.fingerprint, first.fingerprint);
				assert.match(await call("inspect"), /not finished|Finish/);
				await as((held, c) => held.trustHost!({ fingerprint: changed.fingerprint! }, c));

				await as((held, c) => held.replaceKey!({}, c));
				assert.equal((await as((held, c) => held.checkConnection!({}, c))).state, "refused");
				await as((held, c) => held.removeConnection!({}, c));
				assert.equal(await as(async (held) => held.connection!.value), null);
				assert.ok(!(await readdir(tmpdir())).some((name) => name.startsWith("pi-noca-")));
				assert.deepEqual(h.errors, []);
			} finally {
				await h.close(ctx);
			}
		} finally {
			await server.close(ctx);
		}
	},
);
