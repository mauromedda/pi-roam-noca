// All commands (including Python and Multipass) terminate here, before any process or network.
import assert from "node:assert/strict";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import type { TestServer } from "@earendil-works/pi-roam/v1/testing";

const gateway = "openshell";
const endpoint = "https://127.0.0.1:8009";
const created_at = "2026-10-15T10:01:00Z";
const box = (id: string) => ({
	id,
	name: id,
	created_at,
	gateway,
	gateway_endpoint: endpoint,
	workspace: "default",
	agent_runtime: "native",
	interface: "regular",
	state: "ready",
	image_verification_skipped: false,
	openshell_object_id: `private-${id}`,
	linked_vm: "",
	last_error: "PRIVATE",
});
const desktop = (id: string, address: string) => ({
	id,
	display_name: id,
	created_at,
	address,
	username: "PRIVATE",
	port: 22,
	kind: "multipass",
	os: "linux-amd64",
	status: "ready",
	linked_sandbox: "",
});
export async function resourceMachine(server: TestServer, machine: MachineId) {
	const host = await (await server.host.registry(MachineConnections, ctx)).value.reach(machine, ThisDevice.name, ctx);
	assert.ok(host);
	const previous = host.env.exec;
	const work = box("work");
	const desk = desktop("desk", "192.0.2.1");
	const services = ["computer", "browser", "terminal"].map((name, i) => ({
		name,
		port: 8000 + i,
		listening: true,
		owned: true,
		live: true,
		ready: true,
	}));
	const state = {
		work,
		desk,
		services,
		boxes: [work],
		desktops: [desk],
		cache: "ok",
		trusted: true,
		build: "0807956d52a0da2664259973ceb5d1e9122dd00f",
		base: false,
		account: "a".repeat(64),
		task: "",
		whenListing: undefined as (() => void | Promise<void>) | undefined,
		lose: false,
		hold: undefined as Promise<void> | undefined,
		calls: [] as string[],
		changes: [] as string[],
		restore() {
			host.env.exec = previous;
		},
	};
	async function reply(command: string) {
		state.calls.push(command);
		switch (command) {
			case "account":
				return state.account;
			case "platform":
				return "linux";
			case "trust":
				return state.trusted ? "ok" : "";
			case "cache":
				return state.cache;
			case "version":
				return `noca 0.0.2 (commit: ${state.build}, built: test)`;
			case "gateway status --output json":
				return { gateway, server: endpoint, status: "connected", ownership: "owned", lifecycle: "running" };
			case "sandbox list --output json":
				return { sandboxes: state.boxes };
			case "sandbox info work --output json":
				return { sandbox: work };
			case "vm list --output json":
				return { vms: state.desktops };
			case "vm services status desk --output json":
			case "vm services status vm-new --output json":
				return { vm: command.split(" ")[3], state: "running", services };
			case "task list work":
			case "task list lab":
				await state.whenListing?.();
				return { tasks: state.task ? [{ task_id: "PRIVATE", query: "PRIVATE", state: state.task }] : [] };
			case "multipass list --format json":
				return { list: state.base ? [{ name: "noca-vm-base" }] : [] };
			case "credentials doctor":
				return { status: "ready" };
		}
		state.changes.push(command);
		await state.hold;
		let result: unknown;
		switch (command) {
			case "sandbox link work desk":
				work.linked_vm = desk.id;
				desk.linked_sandbox = work.id;
				result = `Linked sandbox work to VM desk (${desk.address})`;
				break;
			case "sandbox unlink work":
				work.linked_vm = desk.linked_sandbox = "";
				result = `Unlinked sandbox work from VM desk (${desk.address})`;
				break;
			case "sandbox create --name lab --base-tag v0.0.2 --pull-policy always --output json": {
				const sandbox = box("lab");
				state.boxes.push(sandbox);
				result = { sandbox };
				break;
			}
			case "vm create --service-tag v0.0.2 --output json": {
				const vm = desktop("vm-new", "192.0.2.2");
				state.desktops.push(vm);
				result = { vm };
				break;
			}
			default:
				throw new Error("unexpected command");
		}
		if (state.lose) throw new Error("PRIVATE: answer lost");
		return result;
	}
	host.env.exec = async (argv, options, context) => {
		assert.ok(Array.isArray(argv));
		const [bin, ...args] = argv;
		assert.ok(bin === "python3" || bin === `${host.home}/.local/bin/noca` || bin === "multipass");
		let line = args.join(" ");
		if (bin === "multipass") line = argv.join(" ");
		if (bin === "python3") {
			if (args[3] === "task") line = args.slice(3).join(" ");
			else if (args[0] === "-ISB") line = args.length === 4 ? "trust" : "cache";
			else line = args[2].includes("sys.platform") ? "platform" : "account";
		}
		const answer = await reply(line);
		options?.onOutput?.(typeof answer === "string" ? answer : JSON.stringify(answer), context, { stream: "stdout" });
		return { ok: true, value: { exitCode: 0 } };
	};
	return state;
}
