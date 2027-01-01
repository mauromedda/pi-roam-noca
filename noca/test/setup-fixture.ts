import assert from "node:assert/strict";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import type { TestServer } from "@earendil-works/pi-roam/v1/testing";
import type { Cli } from "../cli.ts";
import { aliases, controllers } from "../setup.ts";

export function inventory() {
	const gateway = "openshell";
	const server = "https://127.0.0.1:8009";
	const box = {
		id: "work",
		agent_runtime: "native",
		interface: "regular",
		state: "ready",
		openshell_object_id: "original",
		gateway,
		gateway_endpoint: server,
		linked_vm: "desk",
		image_verification_skipped: false,
	};
	const vm = {
		id: "desk",
		kind: "local",
		status: "ready",
		display_name: "Travel",
		linked_sandbox: "work",
		username: "PRIVATE",
	};
	const services = Object.entries(controllers).map(([name, port]) => ({
		name,
		port,
		listening: true,
		owned: true,
		live: true,
		ready: true,
	}));
	const provider = {
		name: "lab",
		type: "local",
		endpoint: "https://model.example",
		status: "ok",
		key_label: "PRIVATE",
	};
	const answers = new Map<string, unknown>([
		["version", "noca 0.0.2 (commit: 0807956d52a0da2664259973ceb5d1e9122dd00f, built: test)"],
		["cache", "ok"],
		["gateway status", { gateway, server, status: "connected", lifecycle: "running" }],
		[
			"router status",
			{ healthy: true, listen: "127.0.0.1:8090", pid: 42, routes: 2, providers: 1, recent: ["PRIVATE"] },
		],
		[
			"router route list",
			{ routes: aliases.map((alias) => ({ alias, capability: "chat", provider: "lab", model: "example/vision" })) },
		],
		["router provider list", { providers: [provider] }],
		["vm list", { vms: [vm] }],
		["sandbox list", { sandboxes: [box] }],
		["vm services status desk", { vm: "Travel", state: "running", services }],
		["task list work", { tasks: [{ task_id: "PRIVATE", query: "PRIVATE", state: "paused" }] }],
	]);
	const calls: string[] = [];
	const cli: Cli = async (args, program) => {
		const line = program
			? args[3] === "task"
				? args.slice(3).join(" ")
				: args.length === 3
					? "cache"
					: `post ${args.slice(3, 5).join(" ")}`
			: args.join(" ").replace(/ --output json$/, "");
		calls.push(line);
		if (line.startsWith("post ")) return String(answers.get(line) ?? "ok");
		const answer = answers.get(line);
		if (!answer) throw new Error("PRIVATE");
		return typeof answer === "string" ? answer : JSON.stringify(answer);
	};
	return { answers, box, vm, services, provider, cli, calls };
}

/** No process or network: fake the machine's exec boundary for both NOCA and isolated Python. */
export async function setupMachine(server: TestServer, machine: MachineId) {
	const host = await (await server.host.registry(MachineConnections, ctx)).value.reach(machine, ThisDevice.name, ctx);
	assert.ok(host);
	const previous = host.env.exec;
	const fixture = inventory();
	host.env.exec = async (argv, options, context) => {
		assert.notEqual(typeof argv, "string");
		const [bin, ...args] = argv;
		assert.ok(bin === "python3" || bin === `${host.home}/.local/bin/noca`);
		const stdout = await fixture.cli(args, bin === "python3" ? bin : undefined);
		options?.onOutput?.(stdout, context, { stream: "stdout" });
		return { ok: true, value: { exitCode: 0 } };
	};
	return {
		...fixture,
		restore: () => {
			host.env.exec = previous;
		},
	};
}
