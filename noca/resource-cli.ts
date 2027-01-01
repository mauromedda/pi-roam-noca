// NOCA 0.0.2 cmd/{sandbox,vm,gateway_managed,version}.go. Only the public projection leaves the server.
import { createHash } from "node:crypto";
import { activeTask, type Cli, cliFailure } from "./cli.ts";
import { identifier, sandboxName } from "./contract.ts";
import { openShellCache, pinnedBuild, trustsDesktop } from "./prerequisites.ts";
import type { Action, Inventory } from "./resource-contract.ts";

export type Commands = {
	cli: Cli;
	multipass: () => Promise<string>;
	write: (args: string[]) => Promise<string>;
};
const json = ["--output", "json"];
function check(condition: unknown): asserts condition {
	if (!condition) throw cliFailure();
}
function row(value: unknown): Record<string, unknown> {
	check(value && typeof value === "object" && !Array.isArray(value));
	return value as Record<string, unknown>;
}
function decode(raw: string) {
	try {
		return row(JSON.parse(raw));
	} catch {
		throw cliFailure();
	}
}
function name(value: unknown, pattern = identifier) {
	check(typeof value === "string" && pattern.test(value));
	return value;
}
function created(value: unknown) {
	check(typeof value === "string" && Date.parse(value) > 0);
	return value;
}
function digest(...values: unknown[]) {
	return createHash("sha256").update(JSON.stringify(values)).digest("hex");
}
function unique<T extends { id: string }>(rows: T[], key: (r: T) => string) {
	check(new Set(rows.map(key)).size === rows.length);
	return rows.sort((a, b) => a.id.localeCompare(b.id));
}
function sandbox(value: unknown, gateway: string, endpoint: string) {
	const r = row(value);
	const id = name(r.id, sandboxName);
	const runtime = r.agent_runtime;
	check(
		r.name === id &&
			r.state === "ready" &&
			r.interface === "regular" &&
			(runtime === "native" || runtime === "codex"),
	);
	check(r.image_verification_skipped === undefined || r.image_verification_skipped === false);
	check(r.gateway === gateway && r.gateway_endpoint === endpoint && r.workspace === "default");
	return {
		id,
		runtime,
		object: name(r.openshell_object_id),
		created: created(r.created_at),
		...(r.linked_vm === undefined || r.linked_vm === "" ? {} : { vm: name(r.linked_vm) }),
	} as const;
}
function desktop(value: unknown) {
	const r = row(value);
	const id = name(r.id);
	const kind = r.kind;
	check(
		r.display_name === id && r.status === "ready" && (kind === "multipass" || kind === "byovm" || kind === "local"),
	);
	check(
		typeof r.address === "string" && r.address.trim() && typeof r.username === "string" && Number.isInteger(r.port),
	);
	check(typeof r.os === "string" && /^(?:ubuntu|linux|windows|darwin|macos)(?:-|$)/i.test(r.os));
	return {
		id,
		kind,
		host: digest(r.address.trim().toLowerCase()),
		identity: digest(r.address, r.port, r.username, r.os, created(r.created_at)),
		...(r.linked_sandbox === "" ? {} : { sandbox: name(r.linked_sandbox, sandboxName) }),
	} as const;
}

/** A complete, unambiguous reading. A missing reverse link is *not* a free desktop. */
export async function resources(cli: Cli) {
	check(pinnedBuild(await cli(["version"])));
	check((await openShellCache(cli)) === "ready");
	const g = decode(await cli(["gateway", "status", ...json]));
	const gateway = name(g.gateway);
	const endpoint = g.server;
	check(typeof endpoint === "string" && /^https:\/\/127\.0\.0\.1:\d+$/.test(endpoint));
	check(
		g.status === "connected" &&
			g.ownership === "owned" &&
			g.lifecycle === "running" &&
			!g.destroy_stage &&
			!g.diagnostic,
	);
	check(g.service_state === undefined || g.service_state === "running");
	const boxes = decode(await cli(["sandbox", "list", ...json])).sandboxes;
	const vms = decode(await cli(["vm", "list", ...json])).vms;
	check(Array.isArray(boxes) && Array.isArray(vms));
	const sandboxes = unique(
		boxes.map((b) => sandbox(b, gateway, endpoint)),
		(s) => s.object,
	);
	const desktops = unique(vms.map(desktop), (v) => v.host);
	const byBox = new Map(sandboxes.map((s) => [s.id, s]));
	const byVM = new Map(desktops.map((v) => [v.id, v]));
	check(byBox.size === sandboxes.length && byVM.size === desktops.length);
	for (const s of sandboxes) if (s.vm) check(byVM.get(s.vm)?.sandbox === s.id);
	for (const v of desktops) if (v.sandbox) check(byBox.get(v.sandbox)?.vm === v.id);
	const inventory: Inventory = {
		at: Date.now(),
		gateway,
		sandboxes: sandboxes.map(({ object: _, created: __, ...s }) => s),
		desktops: desktops.map(({ host: _, identity: __, ...v }) => v),
	};
	return { inventory, gateway, endpoint, byBox, byVM, binding: digest(gateway, endpoint, sandboxes, desktops) };
}
export type Snapshot = Awaited<ReturnType<typeof resources>>;

async function controllers(desktopRecord: ReturnType<typeof desktop>, cli: Cli) {
	const vm = desktopRecord.id;
	const rows = decode(await cli(["vm", "list", ...json])).vms;
	check(Array.isArray(rows));
	const matches = rows.filter((v) => row(v).id === vm);
	check(
		matches.length === 1 &&
			desktop(matches[0]).identity === desktopRecord.identity &&
			(await trustsDesktop(cli, row(matches[0]))),
	);
	const status = decode(await cli(["vm", "services", "status", vm, ...json]));
	const services = status.services;
	check(status.vm === vm && status.state === "running" && Array.isArray(services) && services.length === 3);
	for (const [i, role] of ["computer", "browser", "terminal"].entries()) {
		const service = services.map(row).find((s) => s.name === role && s.port === 8000 + i);
		check(service?.listening === true && service.owned === true && service.live === true && service.ready === true);
	}
}

/** Creation shares this gateway's registry. Never take a partial task list or a command error for idle. */
export async function idle(at: Snapshot, cli: Cli, expires: number) {
	for (const sandbox of at.byBox.keys()) {
		check(Date.now() < expires && !(await activeTask({ sandbox }, cli)));
	}
	check(Date.now() < expires);
}

/** Only these four fixed commands can reach the write path. JSON mode skips create's optional link prompt. */
export async function plan(at: Snapshot, action: Action, commands: Commands, confirmed = false) {
	const { cli } = commands;
	switch (action.kind) {
		case "create": {
			const id = name(action.sandbox, sandboxName);
			check(!at.byBox.has(id));
			return ["sandbox", "create", "--name", id, "--base-tag", "v0.0.2", "--pull-policy", "always", ...json];
		}
		case "prepare": {
			// Cloning a pre-existing base does not reverify its controllers. Leave this trust decision outside Pi.
			const list = decode(await commands.multipass()).list;
			check(Array.isArray(list) && list.every((v) => name(row(v).name) !== "noca-vm-base"));
			const os = (await cli(["-IB", "-c", "import sys; print(sys.platform)"], "python3")).trim();
			check(
				os === "darwin" ||
					(os === "linux" && (!confirmed || decode(await cli(["credentials", "doctor"])).status === "ready")),
			);
			return ["vm", "create", "--service-tag", "v0.0.2", ...json];
		}
		case "link":
		case "unlink": {
			const box = at.byBox.get(action.sandbox);
			const vm = at.byVM.get(action.vm);
			// NOCA does not verify local Codex images or mark them as skipped (store_create.go).
			check(box?.runtime === "native" && vm);
			if (action.kind === "link") check(!box.vm && !vm.sandbox);
			else check(box.vm === vm.id && vm.sandbox === box.id);
			const info = decode(await cli(["sandbox", "info", box.id, ...json])).sandbox;
			check(digest(sandbox(info, at.gateway, at.endpoint)) === digest(box));
			await controllers(vm, cli);
			return action.kind === "link" ? ["sandbox", "link", box.id, vm.id] : ["sandbox", "unlink", box.id];
		}
	}
}

/** Link can persist metadata before policy/credentials succeed. A matching list alone is not proof of success. */
export function receipt(at: Snapshot, action: Action, raw: string) {
	if (action.kind === "prepare") {
		const vm = desktop(decode(raw).vm);
		check(vm.kind === "multipass" && !vm.sandbox && !at.byVM.has(vm.id));
		return { created: vm.id, identity: vm.identity };
	}
	if (action.kind === "create") {
		const box = sandbox(decode(raw).sandbox, at.gateway, at.endpoint);
		check(box.id === action.sandbox && box.runtime === "native" && !box.vm);
		return { created: box.id, identity: box.object };
	}
	const prefix =
		action.kind === "link" ? `Linked sandbox ${action.sandbox} to VM` : `Unlinked sandbox ${action.sandbox} from VM`;
	const header = `${prefix} ${action.vm} (`;
	const answer = raw.trim();
	check(answer.startsWith(header) && answer.endsWith(")"));
	check(digest(answer.slice(header.length, -1).toLowerCase()) === at.byVM.get(action.vm)?.host);
	return { identity: "" };
}

/** Compare the entire expected inventory, including old objects, after one change. */
export async function verified(
	before: Snapshot,
	after: Snapshot,
	action: Action,
	ack: ReturnType<typeof receipt>,
	cli: Cli,
) {
	check(before.gateway === after.gateway && before.endpoint === after.endpoint);
	const boxes = new Map(after.byBox);
	const vms = new Map(after.byVM);
	if (action.kind === "create") {
		const s = boxes.get(action.sandbox);
		check(s?.object === ack.identity && s.runtime === "native" && !s.vm);
		boxes.delete(s.id);
	} else if (action.kind === "prepare") {
		const v = ack.created && vms.get(ack.created);
		check(v && v.identity === ack.identity && v.kind === "multipass" && !v.sandbox);
		await controllers(v, cli);
		vms.delete(v.id);
	} else {
		const s = boxes.get(action.sandbox);
		const v = vms.get(action.vm);
		check(s && v && (action.kind === "link" ? s.vm === v.id && v.sandbox === s.id : !s.vm && !v.sandbox));
		boxes.set(s.id, { ...s, vm: before.byBox.get(s.id)?.vm });
		vms.set(v.id, { ...v, sandbox: before.byVM.get(v.id)?.sandbox });
	}
	check(digest(after.gateway, after.endpoint, [...boxes.values()], [...vms.values()]) === before.binding);
}
