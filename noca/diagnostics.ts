import { randomInt } from "node:crypto";
import type { Cli } from "./cli.ts";
import { identifier, type Profile, sandboxName } from "./contract.ts";
import { aliases, controllers, type Report, type Route, type State } from "./setup.ts";

type Row = Record<string, unknown>;
const row = (value: unknown): value is Row => typeof value === "object" && value !== null && !Array.isArray(value);
const id = (value: unknown): value is string => typeof value === "string" && identifier.test(value);

/** A missing or malformed response leaves a gap, never an empty inventory or a healthy service. */
async function read(cli: Cli, ...args: string[]) {
	try {
		const data: unknown = JSON.parse(await cli(args[0] === "task" ? args : [...args, "--output", "json"]));
		if (row(data)) return data;
	} catch {
		// No CLI errors, logs, request history or credentials in the report.
	}
}
function records(value: unknown) {
	return Array.isArray(value) && value.every(row) ? value : undefined;
}
function index(value: unknown, pattern: RegExp) {
	if (!Array.isArray(value)) return;
	const all = new Map<string, Row>();
	const seen = new Set<string>();
	for (const item of value) {
		if (!row(item) || typeof item.id !== "string" || !pattern.test(item.id)) continue;
		if (seen.has(item.id))
			all.delete(item.id); // neither record is safe to address
		else all.set(item.id, item);
		seen.add(item.id);
	}
	return { all, incomplete: all.size !== value.length };
}

/** Only an origin, never userinfo, path, query or key reference. The plugin never connects to this URL. */
function originOf(provider: Row) {
	const defaults = new Map([
		["openai", "https://api.openai.com"],
		["nvidia", "https://integrate.api.nvidia.com"],
		["anthropic", "https://api.anthropic.com"],
		["nvcf", "https://api.nvcf.nvidia.com"],
	]);
	if (!id(provider.type) || !(defaults.has(provider.type) || provider.type === "local")) return;
	const url = provider.endpoint ?? defaults.get(provider.type);
	if (typeof url !== "string" || url.length > 255 || !URL.canParse(url)) return;
	const { protocol, hostname, origin } = new URL(url);
	if (origin === url && (protocol === "https:" || (protocol === "http:" && hostname === "127.0.0.1"))) return origin;
}

export async function routing(cli: Cli) {
	const [health, mappings, sources] = await Promise.all([
		read(cli, "router", "status"),
		read(cli, "router", "route", "list"),
		read(cli, "router", "provider", "list"),
	]);
	const routes = records(mappings?.routes);
	const providers = records(sources?.providers);
	const pid = typeof health?.pid === "number" && Number.isSafeInteger(health.pid) && health.pid > 0 ? health.pid : 0;
	const router: State = !health
		? "unreachable"
		: health.healthy !== true
			? "notReady"
			: health.listen !== "127.0.0.1:8090" ||
					!pid ||
					health.routes !== routes?.length ||
					health.providers !== providers?.length
				? "mismatch"
				: "ready";
	const assignments = aliases.map((alias): Omit<Route, "color"> => {
		const matches = routes?.filter((item) => item.alias === alias);
		if (!matches?.length) return { alias, state: matches ? "missing" : "unknown" };
		const [mapping] = matches;
		if (!mapping || matches.length !== 1 || mapping.capability !== "chat") return { alias, state: "mismatch" };
		const { model, provider } = mapping;
		if (!id(provider) || typeof model !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9/_.:-]{0,159}$/.test(model))
			return { alias, state: "unsupported" };
		const source = providers?.filter((p) => p.name === provider);
		const origin = source?.length === 1 && source[0] ? originOf(source[0]) : undefined;
		return {
			alias,
			provider,
			model,
			...(origin ? { origin } : {}),
			state: !providers ? "unknown" : !origin || source?.[0]?.status !== "ok" ? "unverified" : "ready",
		};
	});
	return { router, assignments, pid };
}

// v0.0.2 can fetch OpenShell from a *status* command. Require the installed cache and its expected version first.
// A clean machine needs the operator, not an unattended installation. Never run an arbitrary manifest path.
const cached = `
import os, platform, subprocess, sys
from pathlib import Path
arch = {'arm64':'arm64','aarch64':'arm64','x86_64':'amd64'}[platform.machine()]
root = Path(os.getenv('NOCA_CREDENTIAL_ROOT') or Path.home()/'.noca')/'openshell'
if not (root/'gateway/manifest.yaml').is_file():
    print('missing')
else:
    binary = root/'v0.1.4'/(sys.platform+'-'+arch)/'openshell'
    version = subprocess.check_output([binary,'--version'], stderr=subprocess.STDOUT, timeout=5).split()[-1]
    print('ok' if version in (b'0.1.4',b'v0.1.4') else 'unsupported')
`;
export async function openShellCache(cli: Cli): Promise<"ready" | "missing" | "unverified"> {
	const cache = (await cli(["-ISB", "-c", cached], "python3").catch(() => "")).trim();
	return cache === "ok" ? "ready" : cache === "missing" ? "missing" : "unverified";
}
async function gateway(cli: Cli): Promise<{ state: State; name?: string; server?: string }> {
	const state = await openShellCache(cli);
	if (state !== "ready") return { state };
	const g = await read(cli, "gateway", "status");
	if (!g) return { state: "unreachable" };
	if (g.status === "not_configured") return { state: "missing" };
	if (!id(g.gateway) || typeof g.server !== "string" || !/^https:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(g.server))
		return { state: "unknown" };
	const ready =
		g.status === "connected" &&
		g.lifecycle === "running" &&
		!g.diagnostic &&
		!g.destroy_stage &&
		(!g.service_state || g.service_state === "running");
	return { state: ready ? "ready" : "notReady", name: g.gateway, server: g.server };
}

function controller(data: Row | undefined, vm: string, name: string, service: keyof typeof controllers): State {
	if (!data) return "unreachable";
	if (data.vm !== vm && data.vm !== name) return "mismatch";
	const port = controllers[service];
	const matches = records(data.services)?.filter((s) => s.name === service || s.port === port);
	if (!matches) return "unknown";
	const [s] = matches;
	if (!s) return "missing";
	if (matches.length !== 1 || s.name !== service || s.port !== port) return "mismatch";
	return s.listening === true && s.owned === true && s.live === true && s.ready === true ? "ready" : "notReady";
}

/** No goals, IDs or answers leave this non-authoritative activity indicator. Never used as permission to act. */
async function activity(cli: Cli, sandbox: string): Promise<"busy" | "idle" | "unknown"> {
	const tasks = records((await read(cli, "task", "list", sandbox))?.tasks);
	if (!tasks) return "unknown";
	for (const { state, task_id } of tasks) {
		if (!id(task_id) || !id(state)) return "unknown";
		if (!["completed", "failed", "stopped"].includes(state)) return "busy";
	}
	return "idle";
}

/** No guessed edges: even a one-sided or duplicate claim is a mismatch on both ends. */
function link(id: string, peer: unknown, others: Map<string, Row> | undefined, reverse: string) {
	if (!others) return "unknown";
	const claims = [...others.values()].filter((item) => item[reverse] === id);
	if (peer === undefined || peer === "") return claims.length ? "mismatch" : "unlinked";
	return claims.length === 1 && claims[0]?.id === peer ? "mutual" : "mismatch";
}

export async function checkStatus(cli: Cli) {
	const at = Date.now();
	const build = (await cli(["version"]).catch(() => "")).trim();
	const version = /^noca (\d{1,4}\.\d{1,4}\.\d{1,4})(?: |$)/.exec(build)?.[1];
	const pinned = build.startsWith("noca 0.0.2 (commit: 0807956d52a0da2664259973ceb5d1e9122dd00f, built: ");
	const report: Report = {
		at,
		...(version ? { version } : {}),
		cli: !version ? "unreachable" : pinned ? "ready" : version === "0.0.2" ? "unverified" : "unsupported",
		gateway: "unknown",
		router: "unknown",
		inventory: "unknown",
		routes: [],
		desktops: [],
		sandboxes: [],
		targets: [],
	};
	if (report.cli !== "ready") return { report };
	const [g, router, vms] = await Promise.all([gateway(cli), routing(cli), read(cli, "vm", "list")]);
	report.gateway = g.state;
	if (g.name) report.gatewayName = g.name;
	report.router = router.router;
	const colors = ["red", "green", "blue"] as const;
	const start = randomInt(colors.length);
	report.routes = router.assignments.map((r, i) => ({ ...r, color: colors[(i + start) % colors.length]! }));
	const desktops = index(vms?.vms, identifier);
	const boxes = g.state === "ready" ? index((await read(cli, "sandbox", "list"))?.sandboxes, sandboxName) : undefined;
	const v = desktops?.all;
	const b = boxes?.all;
	report.inventory =
		!desktops && !boxes
			? "unreachable"
			: !desktops || !boxes || desktops.incomplete || boxes.incomplete
				? "incomplete"
				: "ready";
	const probes: (() => Promise<void>)[] = [];
	for (const [vm, record] of v ?? []) {
		const name =
			typeof record.display_name === "string" && /^[\p{L}\p{N} ._()-]{1,80}$/u.test(record.display_name)
				? record.display_name
				: vm;
		const item: Report["desktops"][number] = {
			id: vm,
			name,
			link: report.inventory === "ready" ? link(vm, record.linked_sandbox, b, "linked_vm") : "unknown",
			state: "unknown",
			computer: "unknown",
			browser: "unknown",
			terminal: "unknown",
		};
		report.desktops.push(item);
		probes.push(async () => {
			const services = await read(cli, "vm", "services", "status", vm);
			for (const key of ["computer", "browser", "terminal"] as const)
				item[key] = controller(services, vm, name, key);
			item.state = !services
				? "unreachable"
				: record.status === "ready" &&
						services.state === "running" &&
						!services.error &&
						item.computer === "ready" &&
						item.browser === "ready" &&
						item.terminal === "ready"
					? "ready"
					: "notReady";
		});
	}
	for (const [sandbox, box] of b ?? []) {
		const runtime = box.agent_runtime;
		const vm = report.desktops.find((d) => d.id === box.linked_vm);
		let binding: Report["sandboxes"][number]["link"] =
			report.inventory === "ready" ? link(sandbox, box.linked_vm, v, "linked_sandbox") : "unknown";
		if (binding === "mutual" && vm?.link !== "mutual") binding = "mismatch";
		if (binding === "mismatch" && vm) vm.link = "mismatch";
		const skipped = box.image_verification_skipped !== undefined && box.image_verification_skipped !== false;
		const item: Report["sandboxes"][number] = {
			id: sandbox,
			image:
				runtime === "codex"
					? "operatorImage"
					: runtime !== "native"
						? "unknown"
						: skipped
							? "imageSkipped"
							: "imageRecorded",
			activity: "unknown",
			link: binding,
			...(binding === "mutual" && vm ? { vm: vm.id } : {}),
			...(runtime === "native" || runtime === "codex" ? { runtime } : {}),
			state:
				box.gateway !== g.name || box.gateway_endpoint !== g.server
					? "mismatch"
					: box.interface !== "regular" || (runtime !== "native" && runtime !== "codex")
						? "unsupported"
						: !id(box.openshell_object_id) || (runtime === "native" && skipped)
							? "unverified"
							: box.state === "ready"
								? "ready"
								: "notReady",
		};
		report.sandboxes.push(item);
		if (item.state === "ready")
			probes.push(async () => {
				item.activity = await activity(cli, sandbox);
			});
	}
	// Bound fan-out and the number of remote diagnostics. Unchecked resources stay unknown.
	for (let i = 0; i < Math.min(probes.length, 32); i += 4)
		await Promise.all(probes.slice(i, i + 4).map((probe) => probe()));
	return { report, router, v };
}

export function targetState(p: Profile, report: Report, v?: Map<string, Row>): State {
	if (report.inventory !== "ready") return "unknown";
	const box = report.sandboxes.find((b) => b.id === p.sandbox);
	if (box?.vm !== p.vm || box.runtime !== p.runtime || (p.desktop && p.desktop.created !== v?.get(p.vm)?.created_at))
		return "mismatch";
	if (box.state !== "ready") return box.state;
	return report.desktops.find((desktop) => desktop.id === p.vm)?.state ?? "unknown";
}
