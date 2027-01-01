import { createHash } from "node:crypto";
import { invalid } from "@earendil-works/pi-roam/v1";
import {
	type Choice,
	type Desktop,
	identifier,
	type Profile,
	type Question,
	type Report,
	sandboxName,
} from "./contract.ts";
import { messages } from "./messages.ts";

/** One command on the orchestrator. Python helpers also run there, never in the browser. */
export type Cli = (args: string[], program?: "python3") => Promise<string>;
export type Reading = {
	hadInput: boolean;
	/** The CLI omits ownership. Only a snapshot can prove there is no runner. */
	runner?: boolean;
	state: string;
	step?: string;
	conclusion?: string;
	/** A failed task's last completed step, not a checked final result. */
	partial?: string;
	question?: Question;
	recovery?: string;
	interrupted?: string[];
	/** Only for an unacknowledged answer, never shown to readers. */
	receipt?: string;
	response?: string;
	/** A fingerprint of what the sandbox showed: wait until it changes. */
	cursor?: string;
};

export const cliFailure = () =>
	invalid("args", "NOCA command failed or did not return the expected response; inspect status before retrying", {
		message: messages.message("failed"),
	});
function record(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}
function decode(raw: string) {
	let value: unknown;
	try {
		value = JSON.parse(raw);
	} catch {
		throw cliFailure();
	}
	if (!record(value)) throw cliFailure();
	return value;
}
function label(value: unknown) {
	if (typeof value !== "string" || !identifier.test(value)) throw cliFailure();
	return value;
}

// A modest history of long goals exceeds the relay's 1 MiB limit. Keep goals and responses on
// the orchestrator. Project the entire list or fail; never accept an idle prefix of a truncated list.
const taskStates = `
import json, subprocess, sys
with subprocess.Popen(['./.local/bin/noca', *sys.argv[1:]], stdout=subprocess.PIPE) as proc:
    try:
        limit = 32 * 1024 * 1024
        raw = proc.stdout.read(limit+1)
        if len(raw) > limit or proc.wait() != 0: sys.exit(1)
    finally:
        if proc.poll() is None: proc.kill()
data = json.loads(raw)
if not isinstance(data, dict) or set(data) != {'tasks'} or not isinstance(data['tasks'],list): sys.exit(1)
rows = []
for t in data['tasks']:
    row = {'task_id':t['task_id'], 'state':t['state']}
    if t['state']=='paused' and str(t.get('reason')).strip().lower()=='stopped': row['reason']='stopped'
    rows.append(row)
print(json.dumps({'tasks':rows}, separators=(',',':')))
`;

/** v0.0.2 cmd/task.go:runTaskList and internal/harnesscli:{ActiveTask,normalizeNativeTask}.
 * No pagination. Never infer idle from a missing array, an unfamiliar state or two active rows. */
export async function activeTask({ sandbox }: Pick<Profile, "sandbox">, cli: Cli, project = true) {
	const args = ["task", "list", sandbox];
	// Non-live legacy starts do not require host Python. They keep the normal output limit.
	const list = decode(project ? await cli(["-ISB", "-c", taskStates, ...args], "python3") : await cli(args));
	if (Object.keys(list).length !== 1 || !Array.isArray(list.tasks)) throw cliFailure();
	const ids = new Set<string>();
	let active: { task: string; state: string } | undefined;
	for (const row of list.tasks) {
		if (!record(row)) throw cliFailure();
		const task = label(row.task_id);
		const state = label(row.state);
		if (ids.has(task)) throw cliFailure();
		ids.add(task);
		if (["completed", "stopped", "failed"].includes(state)) continue;
		// isActiveTaskState excludes the older stopped representation, not an ordinary pause.
		if (state === "paused" && typeof row.reason === "string" && row.reason.trim().toLowerCase() === "stopped")
			continue;
		if (active) throw cliFailure();
		active = { task, state };
	}
	return active;
}

/** The first planned step that isn't done, with its place: what NOCA works on. */
function currentStep({ plan, steps }: Record<string, unknown>) {
	if (!record(plan) || !Array.isArray(plan.steps)) return undefined;
	const done = new Set(
		(Array.isArray(steps) ? steps : []).filter((s) => record(s) && s.status === "completed").map((s) => s.step_id),
	);
	const at = plan.steps.findIndex((s) => record(s) && !done.has(s.id));
	const now = plan.steps[at];
	if (!record(now) || typeof now.description !== "string") return undefined;
	const text = now.description.replace(/\s+/g, " ").trim();
	return `${at + 1}/${plan.steps.length} ${text.length > 160 ? `${text.slice(0, 159)}…` : text}`;
}

/** A step a person is asked to allow, whole: the tool, what it does, where or with what, and every other argument. */
function step(value: unknown) {
	if (!record(value) || typeof value.tool !== "string") throw cliFailure();
	if (value.args != null && !record(value.args)) throw cliFailure();
	const words = [value.tool];
	const rest = record(value.args) ? { ...value.args } : {};
	for (const key of ["command", "action", "url", "text", "path"]) {
		if (typeof rest[key] !== "string") continue;
		words.push(rest[key]);
		delete rest[key];
	}
	for (const [key, other] of Object.entries(rest)) if (other === null) delete rest[key];
	if (Object.keys(rest).length > 0) words.push(JSON.stringify(rest));
	return words.join(" · ");
}

const bounded = (value: unknown) => (typeof value === "string" ? value.slice(0, 8000) : undefined);
const CONFIRM = /^\s*\[CONFIRM\]\s*/i;
/**
 * A task's status: only what a person or the plugin acts on. NOCA's answer also holds queries, tool arguments, earlier
 * answers and private checkpoints, which stay here.
 */
export function read(raw: string, task: string, requestId?: string): Reading {
	return reading(decode(raw), task, requestId);
}
function reading(data: Record<string, unknown>, task: string, requestId?: string): Reading {
	if (data.task_id !== task || !Array.isArray(data.requests)) throw cliFailure();
	const state = label(data.state);
	if (state === "notReceived" || state === "setAside") throw cliFailure(); // These decisions belong to Pi alone.
	const conclusion = record(data.final) ? bounded(data.final.conclusion) : undefined;
	const doing = currentStep(data);
	// Inspect all rows, not just those before the first pending request. Answers may come from outside Pi.
	const hadInput = data.requests.some(
		(r) =>
			record(r) &&
			r.kind === "input" &&
			(r.status === "answered" || r.status === "consumed") &&
			!label(r.id).startsWith("recovery-"),
	);
	const answer: Reading = {
		state,
		hadInput,
		...(doing ? { step: doing } : {}),
		...(conclusion ? { conclusion } : {}),
	};
	if (requestId) {
		const item = data.requests.find((r) => record(r) && r.kind === "input" && r.id === requestId);
		if (item) {
			answer.receipt = label(item.status);
			if (record(item.response)) {
				const { decision, answer: words } = item.response;
				if (typeof decision === "string") answer.response = `--decision=${decision}`;
				else if (typeof words === "string") answer.response = `--message=${words}`;
			}
		}
	}
	// A stale pending request on a failed task must not prompt the person or trigger another attempt.
	if (state === "failed") return answer;
	for (const request of data.requests) {
		if (!record(request)) throw cliFailure();
		if (request.status !== "pending" || request.kind !== "input") continue;
		const id = label(request.id);
		const payload = request.payload;
		if (!record(payload) || typeof payload.question !== "string") throw cliFailure();
		const text = payload.question;
		if (id.startsWith("recovery-")) {
			const match = /^Recovery required \((\w+)\)\. Interrupted steps: (.+?)\.(?: Inspect |$)/.exec(text);
			const interrupted = match?.[2]?.split(", ").filter((id) => identifier.test(id)) ?? [];
			return { ...answer, recovery: match?.[1] ?? "unknown", interrupted };
		}
		if (payload.approvals != null && !Array.isArray(payload.approvals)) throw cliFailure();
		const steps = Array.isArray(payload.approvals) ? payload.approvals.map(step) : [];
		const kind = steps.length > 0 ? "steps" : CONFIRM.test(text) ? "confirm" : "answer";
		return { ...answer, question: { id, task, asked: Date.now(), kind, text: text.replace(CONFIRM, ""), steps } };
	}
	return answer;
}

type Row = Record<string, unknown>;
async function list(cli: Cli, what: "vm" | "sandbox") {
	const data = decode(await cli([what, "list", "--output", "json"]))[what === "vm" ? "vms" : "sandboxes"];
	if (!Array.isArray(data)) throw cliFailure();
	const rows = new Map<string, Row>();
	for (const row of data) {
		if (!record(row) || typeof row.id !== "string" || !row.id || rows.has(row.id)) throw cliFailure();
		rows.set(row.id, row);
	}
	return rows;
}

/** NOCA provisions VNC on Multipass desktops, not on existing (local or BYOVM) systems. */
function desktop({ os, kind, created_at }: Row): Desktop {
	const created = typeof created_at === "string" && Number.isFinite(Date.parse(created_at)) ? created_at : "";
	const platform = typeof os === "string" ? os.toLowerCase().split("-")[0] : "";
	if (platform === "windows") return { created, system: "Windows", live: false };
	if (platform === "macos" || platform === "darwin") return { created, system: "macOS", live: false };
	if (platform === "ubuntu" || (platform === "linux" && kind === "multipass"))
		return { created, system: "Ubuntu", live: kind === "multipass" };
	return { created, system: platform === "linux" ? "Linux" : "?", live: false };
}
// A Multipass instance can be registered under two VM names. Never grant a second input
// path through another record for the same address, even when both links look mutual.
function uniqueDesktop(rows: Map<string, Row>, row: Row) {
	const address = (r: Row) => (typeof r.address === "string" ? r.address.trim().toLowerCase() : "");
	const host = address(row);
	if (row.kind === "multipass" && !host) return false;
	for (const other of rows.values()) {
		if (other === row) continue;
		if (row.linked_sandbox && other.linked_sandbox === row.linked_sandbox) return false;
		if (host && (row.kind === "multipass" || other.kind === "multipass") && address(other) === host) return false;
	}
	return true;
}
export async function desktopOf({ vm, sandbox }: Profile, cli: Cli) {
	const rows = await list(cli, "vm");
	const row = rows.get(vm);
	if (row?.linked_sandbox !== sandbox || row.status !== "ready") return;
	if (!uniqueDesktop(rows, row)) return;
	const info = desktop(row);
	return info.created && info.system !== "?" ? info : undefined;
}
function sandboxIssue(box: Row) {
	if (box.interface === "lite") return "lite";
	if (box.state !== "ready") return "notReady";
	if (box.image_verification_skipped !== undefined && box.image_verification_skipped !== false) return "unverified";
	if (box.interface !== "regular" || (box.agent_runtime !== "native" && box.agent_runtime !== "codex"))
		return "unsupported";
}

/** Join only mutual links. Nothing else from either record (addresses, errors, usernames) leaves the server. */
export async function desktops(cli: Cli) {
	const [vms, boxes] = await Promise.all([list(cli, "vm"), list(cli, "sandbox")]);
	const rows: Choice[] = [];
	function add(vm: string, sandbox: string) {
		const target = vms.get(vm);
		const box = boxes.get(sandbox);
		const name = typeof target?.display_name === "string" ? target.display_name : vm;
		const runtime = box?.agent_runtime;
		const state = [
			...new Set(
				[target?.status, box?.state].filter((s): s is string => typeof s === "string" && identifier.test(s)),
			),
		].join(" / ");
		const info = target && desktop(target);
		let reason: Choice["reason"] = box && sandboxIssue(box);
		if (!box || !target || target.linked_sandbox !== sandbox || box.linked_vm !== vm) reason ??= "unlinked";
		else if (!uniqueDesktop(vms, target)) reason ??= "unverified";
		else if (target.status !== "ready") reason ??= "notReady";
		else if (!sandboxName.test(sandbox) || !identifier.test(vm) || !info?.created || info.system === "?")
			reason ??= "unsupported";
		rows.push({
			vm,
			name,
			sandbox,
			state,
			runtime: runtime === "native" || runtime === "codex" ? runtime : "",
			...(info ? { desktop: info } : {}),
			...(reason ? { reason } : {}),
		});
	}
	for (const [vm, row] of vms) add(vm, typeof row.linked_sandbox === "string" ? row.linked_sandbox : "");
	for (const [sandbox, row] of boxes) {
		if (typeof row.linked_vm !== "string" || vms.get(row.linked_vm)?.linked_sandbox !== sandbox) add("", sandbox);
	}
	return rows;
}

/** Refuses a sandbox that isn't the one this target names, linked to its VM and verified. */
export async function verify({ sandbox, vm, runtime }: Profile, cli: Cli) {
	const info = decode(await cli(["sandbox", "info", sandbox, "--output", "json"])).sandbox;
	if (
		!record(info) ||
		info.id !== sandbox ||
		typeof info.openshell_object_id !== "string" ||
		!info.openshell_object_id.trim() ||
		info.agent_runtime !== runtime ||
		info.linked_vm !== vm ||
		sandboxIssue(info)
	) {
		throw invalid("args", "NOCA target mismatch: check sandbox runtime, readiness, verification and VM binding", {
			message: messages.message("mismatch"),
		});
	}
	return info.openshell_object_id;
}

export const replaced = () =>
	invalid("args", "The desktop changed. Use Check target before using it again.", {
		message: messages.message("replaced"),
	});
export async function identity(profile: Profile, cli: Cli) {
	const [object, desktop] = await Promise.all([verify(profile, cli), desktopOf(profile, cli)]);
	if (!desktop) throw replaced();
	return {
		object,
		desktop,
		binding: JSON.stringify([object, profile.vm, desktop.created, desktop.system, desktop.live]),
	};
}

export async function services({ vm }: Profile, cli: Cli): Promise<Report> {
	const data = decode(await cli(["vm", "services", "status", vm, "--output", "json"]));
	if (data.vm !== vm || !Array.isArray(data.services) || !data.services.length) throw cliFailure();
	return {
		state: label(data.state),
		details: data.services
			.map((s) => {
				if (!record(s) || !Number.isInteger(s.port)) throw cliFailure();
				return `${label(s.name)} :${s.port} · ${s.listening === true && s.live === true && s.ready === true && s.owned === true ? "ready" : "not ready"}`;
			})
			.join("\n"),
	};
}

/** Codex can lose the runner lock after the active-task check. Match the failed run, never just stderr text. */
export function runnerBusy(stderr: string, task: string) {
	const line = /agent failed to start: (?:runner_active\s+)?(\{[^\n]+\})(?:\s+runner_active)?\s*$/.exec(stderr)?.[1];
	if (!line) return false;
	const data = decode(line);
	return (
		data.command === "run" &&
		data.task_id === task &&
		data.ok === false &&
		record(data.error) &&
		data.error.code === "runner_active"
	);
}

/** Only the checked SQLite read can prove absence. The CLI also reports task_not_found for a missing store. */
export class TaskNotFound extends Error {
	constructor() {
		super("NOCA task not found");
	}
}

/** Runs a command that changes a task and requires NOCA's own words for it: never replayed, never assumed. */
async function change(cli: Cli, args: string[], expected: string) {
	if ((await cli(args)).trim() !== expected) throw cliFailure();
}
const started = (sandbox: string, task: string) => `Started harness task ${task} in sandbox ${sandbox}`;

export async function start(at: Profile, cli: Cli, task: string, query: string, unattended: boolean) {
	if (unattended && at.runtime !== "native") throw cliFailure();
	const args = ["task", "start", at.sandbox, "--task-id", task];
	if (unattended) args.push("--approve-tools");
	await change(cli, [...args, `--query=${query}`], started(at.sandbox, task));
}
export const resume = (at: Profile, cli: Cli, task: string) =>
	change(cli, ["task", "start", at.sandbox, "--task-id", task], started(at.sandbox, task));
export const stop = (at: Profile, cli: Cli, task: string) =>
	change(cli, ["task", "stop", at.sandbox, "--task-id", task], "Stopped");
/** v0.0.2 prints the observed status: Native maps pausing to Running. */
export async function pause(at: Profile, cli: Cli, task: string) {
	if (at.runtime !== "native") throw cliFailure();
	const state = (await cli(["task", "pause", at.sandbox, "--task-id", task])).trim();
	if (state === "Paused") return "paused";
	if (state === "Running" || state === "Starting") return "pause_requested";
	throw cliFailure();
}
export const respond = (at: Profile, cli: Cli, task: string, request: string, reply: string) =>
	change(cli, ["task", "respond", at.sandbox, "--task-id", task, "--request-id", request, reply], "Responded");

// Only the plain scalar fields NOCA 0.0.2 writes. A missing, quoted or ambiguous binding means use the CLI.
// Like managedgateway.ScopedRuntime, never select a gateway from the user's current OpenShell context.
const NATIVE = String.raw`
import hashlib, os, re, subprocess, sys
from pathlib import Path
if sys.platform != 'linux': sys.exit(1)
sandbox, vm, task, known, script = sys.argv[1:]
root = Path(os.getenv('NOCA_CREDENTIAL_ROOT') or Path.home()/'.noca')

def fields(text, indent):
    found = re.findall('^' + indent + r'([a-z_0-9]+): (\S+)$', text, re.M)
    if len(found) != len(dict(found)): sys.exit(1)
    return dict(found)

gateway = root/'openshell/gateway'
g = fields((gateway/'manifest.yaml').read_text(), '')
rows = (root/'sandboxes.yaml').read_text().split('\n    - ')[1:]
s, = [r for r in (fields('      '+row, '      ') for row in rows) if r.get('id') == sandbox]
if (g['openshell_version'] != 'v0.1.4'
    or g['gateway_root_sha256'] != hashlib.sha256(os.fsencode(gateway.resolve())).hexdigest()
    or g['schema_version'] != '1' or g['ownership'] != 'owned' or g['lifecycle'] != 'running'
    or g['endpoint'] != 'https://127.0.0.1:'+g['port'] or not g['port'].isdigit()
    or s['gateway_endpoint'] != g['endpoint'] or s['gateway_name'] != g['name']
    or s['openshell_version'] != g['openshell_version'] or s['noca_version'] != '0.0.2'
    or s['state'] != 'ready' or s['agent_runtime'] != 'native' or s['linked_vm'] != vm
    or s.get('lite','false') != 'false' or s.get('image_verification_skipped','false') != 'false'
    or s['host_platform'] not in ('linux-amd64','linux-arm64')
    or not all(re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9._-]*', v) for v in
        [s['workspace'],g['name'],g['openshell_version']])): sys.exit(1)
cli = root/'openshell'/g['openshell_version']/s['host_platform']/'openshell'
if str(cli) != g['cli_path'] or hashlib.sha256(cli.read_bytes()).hexdigest() != g['cli_sha256']: sys.exit(1)
runs = s.get('active_task_runs_dir','/app/.noca_runs')
if not re.fullmatch(r'/[a-zA-Z0-9_./-]+', runs): sys.exit(1)
subprocess.run([cli,'--gateway',g['name'],'--gateway-endpoint',g['endpoint'],'--workspace',s['workspace'],
    'sandbox','exec','-n',sandbox,'--no-tty','--timeout','26','--','python3','-IB','-c',script,runs,task,known],
    stdin=subprocess.DEVNULL, check=True, timeout=30)
`;

// One snapshot per look, including requests (which can change independently). Never hold a transaction while asleep.
// Projection of Store.read_task and harnesscli.normalizeNativeTask, without events, histories or answers.
const snapshot = (bound: boolean) => `
import hashlib, json, signal, sqlite3, sys, time
from pathlib import Path
signal.alarm(24)
runs, task, known = sys.argv[1:]
db = sqlite3.connect((Path(runs)/'tasks.sqlite3').as_uri()+'?mode=ro', uri=True, timeout=1)
sql = """
WITH latest AS (
 SELECT rowid AS seq, id, revision, json_extract(result,'$.status') AS state
 FROM steps s WHERE task_id=?1 AND revision=(SELECT max(revision) FROM steps WHERE task_id=?1 AND id=s.id)
)
SELECT tasks.id, status, plan, final, revision, owner, used_requests,
 (SELECT json_group_array(json_object('step_id',id,'status',state)) FROM (SELECT * FROM latest ORDER BY id)),
 CASE WHEN ${bound ? 1 : 0} AND status='failed' AND typeof(tasks.revision)='integer' THEN (
    SELECT CASE WHEN typeof(steps.revision)='integer' AND steps.revision BETWEEN 0 AND tasks.revision
        AND json_type(result,'$.output.conclusion')='text' AND json_extract(result,'$.output.status')='completed'
        THEN substr(json_extract(result,'$.output.conclusion'),1,8000) END
    FROM steps WHERE rowid=(SELECT seq FROM latest WHERE state='completed' ORDER BY revision DESC,seq DESC LIMIT 1)) END,
 (SELECT json_group_array(json_object('id',id,'kind',kind,'status',status,'payload',
        json(CASE WHEN kind='input' AND status='pending' THEN payload ELSE '{}' END)))
    FROM (SELECT id,kind,status,payload FROM requests WHERE task_id=?1 ORDER BY rowid))
FROM pragma_user_version LEFT JOIN tasks ON tasks.id=?1 WHERE user_version=1
"""
states = dict(planning='starting',pausing='running',awaiting_input='awaiting_feedback',succeeded='completed')
until = time.monotonic()+20
previous = None
while True:
    row = db.execute(sql,(task,)).fetchone()
    if not row: sys.exit(1)
    if row[0] is None:
        print(json.dumps(dict(absent=task)))
        sys.exit(0)
    if row != previous:
        _, state, plan, final, _, owner, _, steps, partial, requests = row
        data = dict(task_id=task,state=states.get(state,state),runner=owner is not None,plan=json.loads(plan),
            steps=json.loads(steps),requests=json.loads(requests),final=json.loads(final) if final else None)
        if partial: data['partial'] = partial
        text = json.dumps(data,separators=(',',':'),allow_nan=False)
        if previous is not None or hashlib.sha256(text.encode()).hexdigest() != known: break
        previous = row
    if time.monotonic() >= until: break
    time.sleep(.25)
print(text)
`;

const NATIVE_STATES = new Set([
	"starting",
	"running",
	"awaiting_feedback",
	"completed",
	"failed",
	"stopped",
	"paused",
	"interrupted",
]);
// Native lists steps by ID, not completion time. Without SQLite revisions, never guess which finished last.
function onlyCompleted({ steps }: Record<string, unknown>) {
	if (!Array.isArray(steps)) return;
	let completed: Record<string, unknown> | undefined;
	for (const step of steps) {
		if (!record(step) || typeof step.step_id !== "string" || !step.step_id || typeof step.status !== "string") return;
		if (step.status !== "completed") continue;
		if (completed) return;
		completed = step;
	}
	return completed;
}

type ReadOptions = {
	cursor?: string;
	request?: string;
	binding?: string;
	/** Synchronous: the caller may already hold the target's line. Never read a result for a superseded attempt. */
	current?: () => boolean;
};
export async function status(
	at: Profile,
	cli: Cli,
	task: string,
	{ cursor = "", request, binding, current }: ReadOptions = {},
): Promise<Reading> {
	if (at.runtime === "native") {
		try {
			const script = snapshot(!!binding && !!current?.());
			const raw = (await cli(["-IB", "-c", NATIVE, at.sandbox, at.vm, task, cursor, script], "python3")).trim();
			const data = decode(raw);
			if (data.absent === task && Object.keys(data).length === 1) throw new TaskNotFound();
			// The CLI's host broker can replace an approval's payload. Never present one straight from SQLite.
			if (
				!NATIVE_STATES.has(label(data.state)) ||
				!(record(data.plan) || Array.isArray(data.plan)) ||
				!(data.final === null || record(data.final)) ||
				!Array.isArray(data.steps) ||
				!data.steps.every((s) => record(s) && typeof s.step_id === "string" && typeof s.status === "string") ||
				!Array.isArray(data.requests) ||
				!data.requests.every(
					(r) =>
						record(r) &&
						typeof r.id === "string" &&
						typeof r.kind === "string" &&
						typeof r.status === "string" &&
						record(r.payload) &&
						(r.payload.approvals == null ||
							(Array.isArray(r.payload.approvals) && r.payload.approvals.length === 0)),
				)
			)
				throw cliFailure();
			const result = reading(data, task, request);
			const partial = result.state === "failed" && binding && current?.() && bounded(data.partial);
			if (partial) result.partial = partial;
			if (result.receipt !== "answered" && result.receipt !== "consumed")
				return {
					...result,
					...(typeof data.runner === "boolean" ? { runner: data.runner } : {}),
					cursor: createHash("sha256").update(raw).digest("hex"),
				};
		} catch (error) {
			if (error instanceof TaskNotFound) throw error;
			/* The CLI remains the reference. */
		}
	}
	const data = decode(await cli(["task", "status", at.sandbox, "--task-id", task]));
	const seen = reading(data, task, request);
	// Status omits outputs. The result must describe the same failed task, revision and sole completed step.
	const { revision } = data;
	if (
		seen.state !== "failed" ||
		!binding ||
		!current?.() ||
		typeof revision !== "number" ||
		!Number.isSafeInteger(revision) ||
		revision < 0
	)
		return seen;
	const step = onlyCompleted(data);
	if (!step) return seen;
	if ((await identity(at, cli)).binding !== binding) throw replaced();
	if (!current()) return seen;
	let partial: string | undefined;
	try {
		const full = decode(await cli(["task", "result", at.sandbox, "--task-id", task]));
		if (full.task_id === task && full.state === "failed" && full.revision === revision) {
			const result = onlyCompleted(full);
			if (result && result.step_id === step.step_id && record(result.output) && result.output.status === "completed")
				partial = bounded(result.output.conclusion);
		}
	} catch {
		// An unreadable or oversized result must not hide the failure itself.
	}
	if (!partial || !current()) return seen;
	if ((await identity(at, cli)).binding !== binding) throw replaced();
	if (current()) seen.partial = partial;
	return seen;
}
