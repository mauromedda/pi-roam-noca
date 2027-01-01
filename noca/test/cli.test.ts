import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { it } from "node:test";
import { promisify } from "node:util";
import { Machine } from "@earendil-works/pi-roam/v1/environments";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import {
	activeTask,
	desktopOf,
	desktops,
	pause,
	read,
	respond,
	resume,
	runnerBusy,
	services,
	start,
	status,
	stop,
	verify,
} from "../cli.ts";
import { sandboxName } from "../contract.ts";
import { Follower } from "../follower.ts";
import { goalOf, goesOn, type KeptRun, RETRIES } from "../goal.ts";
import { accountId, controlAttempt } from "../handoff.ts";
import { newsId, withNews } from "../news.ts";

const profile = {
	runtime: "native" as const,
	machine: ids.thing("operator", Machine),
	sandbox: "pi-native",
	vm: "vm-1",
	agentStart: false,
};
const codex = { ...profile, runtime: "codex" as const };
const sandbox = {
	id: profile.sandbox,
	openshell_object_id: "original",
	agent_runtime: "native",
	interface: "regular",
	linked_vm: profile.vm,
	state: "ready",
};
const info = JSON.stringify({ sandbox });
const task = "run-1";
const answering = (answer: string) => {
	const calls: string[][] = [];
	const cli = async (args: string[]) => {
		calls.push(args);
		return answer;
	};
	return { calls, cli };
};
const started = `Started harness task ${task} in sandbox ${profile.sandbox}\n`;

it("accepts only a complete task inventory, and recognizes a stopped legacy pause", async () => {
	const row = { task_id: task, state: "paused" };
	const inventory = (list: unknown) => activeTask(profile, async () => JSON.stringify(list));
	for (const list of [
		{},
		{ tasks: {} },
		{ tasks: [], next: "more" },
		{ tasks: [null] },
		{ tasks: [{}] },
		{ tasks: [row, row] },
		{ tasks: [row, { ...row, task_id: "other" }] },
	])
		await assert.rejects(inventory(list));
	await assert.rejects(activeTask(profile, async () => "noise"));
	await assert.rejects(accountId(async () => "unknown"));
	const terminal = ["completed", "stopped", "failed"].map((state) => ({ task_id: state, state }));
	const found = answering(JSON.stringify({ tasks: [...terminal, { ...row, reason: "stopped" }] }));
	assert.equal(await activeTask(profile, found.cli), undefined);
	assert.deepEqual(found.calls[0]?.slice(3), ["task", "list", profile.sandbox]);
	assert.equal(await activeTask(profile, found.cli, false), undefined);
	assert.deepEqual(found.calls[1], ["task", "list", profile.sandbox]);
	assert.deepEqual(await inventory({ tasks: [...terminal, row] }), { task, state: "paused" });
});

it("projects every row, not goals or a prefix, when history exceeds the relay limit", async (t) => {
	const cwd = await mkdtemp(join(tmpdir(), "noca-list-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));
	await mkdir(join(cwd, ".local/bin"), { recursive: true });
	await writeFile(
		join(cwd, ".local/bin/noca"),
		`#!/bin/sh
[ "$*" = "task list pi-native" ] && cat history
`,
		{ mode: 0o700 },
	);
	const cli = async (args: string[]) => {
		const { stdout } = await promisify(execFile)("python3", args, { cwd });
		assert.doesNotMatch(stdout, /PRIVATE/);
		return stdout;
	};
	const history = Array.from({ length: 300 }, (_, i) => ({
		task_id: `old-${i}`,
		state: "completed",
		query: "PRIVATE".repeat(800),
	}));
	const read = async (tail: unknown[], extra = {}) => {
		await writeFile(join(cwd, "history"), JSON.stringify({ tasks: [...history, ...tail], ...extra }));
		return activeTask(profile, cli);
	};
	assert.equal(await read([]), undefined);
	assert.deepEqual(await read([{ task_id: task, state: "running" }]), { task, state: "running" });
	await assert.rejects(read([null]));
	await assert.rejects(read([], { next: "more" }));
});

it("reserves control only for verified idle or a fresh matching Native pause without a question", async () => {
	const paused = { state: "paused", task, question: null };
	const list = (state: string) => JSON.stringify({ tasks: state ? [{ task_id: task, state }] : [] });
	const idle = async () => list("");
	assert.equal(await controlAttempt(codex, idle), null);
	await assert.rejects(controlAttempt(profile, idle, paused));
	for (const state of [
		"waiting",
		"awaiting_feedback",
		"interrupted",
		"unknown",
		"pause_requested",
		"running",
		"paused",
	]) {
		await assert.rejects(controlAttempt(codex, async () => list(state)));
		if (state !== "paused") await assert.rejects(controlAttempt(profile, async () => list(state)));
	}
	const fresh =
		(state: string, requests: object[] = []) =>
		async (args: string[]) => {
			if (args[0] === "-ISB") return list("paused");
			if (args[1] !== "status") throw new Error("no fast reader");
			assert.deepEqual(args, ["task", "status", profile.sandbox, "--task-id", task]);
			return JSON.stringify({ task_id: task, state, requests });
		};
	assert.equal(await controlAttempt(profile, fresh("paused"), paused), task);
	await assert.rejects(controlAttempt(profile, fresh("paused"), { ...paused, task: "stale" }));
	await assert.rejects(controlAttempt(profile, fresh("paused"), { ...paused, state: "unconfirmed" }));
	await assert.rejects(controlAttempt(profile, fresh("running"), paused));
	await assert.rejects(
		controlAttempt(
			profile,
			fresh("paused", [{ id: "q", status: "pending", kind: "input", payload: { question: "Now?" } }]),
			paused,
		),
	);
});

it("refuses an unlinked, different, unsigned or other runtime's sandbox", async () => {
	assert.equal(await verify(profile, async () => info), "original");
	for (const change of [
		{ openshell_object_id: undefined },
		{ linked_vm: null },
		{ linked_vm: "other" },
		{ id: "other" },
		{ interface: "lite" },
		{ agent_runtime: "codex" },
		{ state: "missing" },
		{ image_verification_skipped: true },
		{ image_verification_skipped: "false" },
	])
		await assert.rejects(
			verify(profile, async () => JSON.stringify({ sandbox: { ...sandbox, ...change } })),
			/target mismatch/,
		);
	await assert.rejects(
		verify(codex, async () => info),
		/target mismatch/,
	);
});

it("keeps the person's words one argument, and lets only a Native task work on its own", async () => {
	const query = "inspect 'the screen'\n--approve-tools";
	const { calls, cli } = answering(started);
	await start(profile, cli, task, query, false);
	await start(profile, cli, task, query, true);
	await resume(profile, cli, task);
	const base = ["task", "start", profile.sandbox, "--task-id", task];
	assert.deepEqual(calls, [[...base, `--query=${query}`], [...base, "--approve-tools", `--query=${query}`], base]);
	await assert.rejects(
		start(codex, async () => assert.fail("not Native"), task, query, true),
		/NOCA command failed/,
	);
	await assert.rejects(
		pause(codex, async () => assert.fail("not Native"), task),
		/NOCA command failed/,
	);
	const reply = answering("Responded\n");
	await respond(profile, reply.cli, task, "request-1", "--message=--decision approve");
	assert.deepEqual(reply.calls[0]?.slice(-3), ["--request-id", "request-1", "--message=--decision approve"]);
});

it("never takes a missing or unrelated acknowledgement for a done change, and asks once", async () => {
	for (const said of ["", "Started harness task other in sandbox pi-native", "private"]) {
		const { calls, cli } = answering(said);
		for (const change of [
			start(profile, cli, task, "Look", true),
			resume(profile, cli, task),
			stop(profile, cli, task),
			pause(profile, cli, task),
			respond(profile, cli, task, "request-1", "--message=x"),
		])
			await assert.rejects(change, /NOCA command failed/);
		assert.equal(calls.length, 5);
	}
	for (const [said, state] of [
		["Paused", "paused"],
		["Running\n", "pause_requested"],
		["Starting", "pause_requested"],
	] as const)
		assert.equal(await pause(profile, answering(said).cli, task), state);
});

const says = (more: object) => JSON.stringify({ task_id: task, state: "awaiting_feedback", requests: [], ...more });
const asks = (id: string, payload: object, status = "pending") => ({ id, kind: "input", status, payload });
it("reads the state, the conclusion and the open question, never NOCA's private parts", () => {
	assert.deepEqual(
		read(
			says({ state: "completed", checkpoint: "private", final: { conclusion: "done", requirements: ["private"] } }),
			task,
		),
		{ state: "completed", conclusion: "done", hadInput: false },
	);
	const plan = {
		steps: [
			{ id: "a", description: "Open  the site" },
			{ id: "b", description: "x".repeat(200) },
		],
	};
	const steps_ = (status: string) => [{ step_id: "a", status }];
	assert.equal(read(says({ state: "running", plan, steps: steps_("running") }), task).step, "1/2 Open the site");
	assert.match(read(says({ state: "running", plan, steps: steps_("completed") }), task).step ?? "", /^2\/2 x{159}…$/);
	const confirm = read(
		says({
			requests: [
				asks("request-0", { question: "private" }, "consumed"),
				asks("request-1", { question: "[CONFIRM] Pay 106 € on example.com?" }),
			],
		}),
		task,
	);
	assert.deepEqual(confirm, {
		hadInput: true,
		state: "awaiting_feedback",
		question: {
			id: "request-1",
			task,
			asked: confirm.question?.asked,
			kind: "confirm",
			text: "Pay 106 € on example.com?",
			steps: [],
		},
	});
	assert.equal(
		read(says({ requests: [asks("request-1", { question: "Which date?" })] }), task).question?.kind,
		"answer",
	);
	const steps = read(
		says({
			requests: [
				asks("request-2", {
					question: "Approve or deny these tool calls before continuing.",
					approvals: [
						{ tool: "browser", args: { command: "navigate", url: "https://example.com" }, call_id: "private" },
						{ tool: "terminal", args: { command: "rm -r build", timeout: 5, cwd: null } },
						{ tool: "computer", args: { action: "click", x: 3, y: 4 } },
					],
				}),
			],
		}),
		task,
	).question;
	assert.equal(steps?.kind, "steps");
	assert.deepEqual(steps?.steps, [
		"browser · navigate · https://example.com",
		'terminal · rm -r build · {"timeout":5}',
		'computer · click · {"x":3,"y":4}',
	]);
	const recovery = asks("recovery-1", { question: "Recovery required (unresolved_action). Interrupted steps: s1." });
	assert.deepEqual(read(says({ requests: [recovery] }), task), {
		hadInput: false,
		state: "awaiting_feedback",
		recovery: "unresolved_action",
		interrupted: ["s1"],
	});
	for (const bad of [
		"private",
		"null",
		JSON.stringify({ task_id: "other", state: "running", requests: [] }),
		JSON.stringify({ task_id: task, state: "running", requests: [1] }),
	])
		assert.throws(() => read(bad, task), /NOCA command failed/);
});

it("recognizes the Codex runner refusal only for this new task", () => {
	const error = JSON.stringify({
		command: "run",
		task_id: task,
		ok: false,
		error: { code: "runner_active", retryable: true },
	});
	for (const log of [`runner_active\n${error}`, `${error}\nrunner_active`]) {
		const failure = `Error: agent failed to start: ${log}\n`;
		assert.ok(runnerBusy(failure, task));
		assert.ok(!runnerBusy(failure, "another"));
		assert.ok(!runnerBusy(failure.replace('"run"', '"resume"'), task));
	}
	assert.ok(!runnerBusy("agent failed to start: runner_active", task));
});

it("uses OpenShell sandbox names and never marks an unowned or inactive listener ready", async () => {
	for (const name of ["a-", "-a", "a".repeat(20), "A", "a b"]) assert.ok(!sandboxName.test(name));
	assert.ok(sandboxName.test("a".repeat(19)));
	const service = { name: "browser", port: 8001, live: true, listening: true, owned: true, ready: true };
	const of = (change: object) =>
		services(profile, async () =>
			JSON.stringify({ vm: profile.vm, state: "running", services: [{ ...service, ...change }] }),
		);
	assert.equal((await of({})).details, "browser :8001 · ready");
	for (const flag of ["live", "listening", "owned", "ready"])
		assert.equal((await of({ [flag]: false })).details, "browser :8001 · not ready");
});

it("shows the entire question, binds it to the attempt, and distinguishes pending, answered and missing", () => {
	const text = `${"X".repeat(4100)} including a second charge`;
	const raw = says({ requests: [asks("q", { question: `[CONFIRM] ${text}` })] });
	const q = read(raw, task).question!;
	assert.equal(q.text, text);
	assert.equal(q.task, task);
	assert.ok(q.asked > 0);
	assert.equal(read(raw, task, "q").receipt, "pending");
	assert.equal(read(raw, task, "other").receipt, undefined);
	assert.equal(read(says({ requests: [asks("q", {}, "answered")] }), task, "q").receipt, "answered");
});

const bound = {
	binding: JSON.stringify(["original", profile.vm, "2026-12-27T18:00:00Z", "Windows", false]),
	current: () => true,
};

it("uses task result only for a single completed step on the same failed attempt and revision", async () => {
	const step = {
		step_id: "two",
		status: "completed",
		output: { status: "completed", conclusion: `${"x".repeat(8000)}private`, facts: ["private"] },
		observations: ["private"],
	};
	const other = { ...step, step_id: "one" };
	const failed = {
		state: "failed",
		revision: 8,
		final: { conclusion: "model_http_400" },
		steps: [step, { ...other, status: "failed" }],
	};
	const bare = { state: "failed", hadInput: false, conclusion: "model_http_400" };
	const expected = { ...bare, partial: "x".repeat(8000) };
	const stale = asks("recovery-1", { question: "Recovery required (unresolved_action). Interrupted steps: two." });
	assert.deepEqual(read(says({ ...failed, requests: [stale] }), task), bare);
	const stripped = { ...failed, steps: failed.steps.map(({ step_id, status }) => ({ step_id, status })) };
	const calls: string[][] = [];
	let summary = says(stripped);
	let result = says(failed);
	let linked = info;
	const cli = async (args: string[], program?: string) => {
		if (program) throw new Error("no snapshot");
		if (args[0] === "sandbox") return linked;
		if (args[0] === "vm")
			return JSON.stringify({
				vms: [
					{
						id: profile.vm,
						linked_sandbox: profile.sandbox,
						created_at: "2026-12-27T18:00:00Z",
						os: "windows",
						status: "ready",
					},
				],
			});
		calls.push(args);
		return args[1] === "status" ? summary : result;
	};
	assert.deepEqual(await status(profile, cli, task, bound), expected);
	assert.deepEqual(
		calls,
		["status", "result"].map((action) => ["task", action, profile.sandbox, "--task-id", task]),
	);
	for (result of [
		"bad",
		says({ ...failed, task_id: "different" }),
		says({ ...failed, state: "completed" }),
		says({ ...failed, revision: 9 }),
		says({ ...failed, steps: [other] }),
		says({ ...failed, steps: [other, step] }),
		says({ ...failed, steps: [{ ...step, output: { conclusion: "private" } }] }),
		says({ ...failed, steps: [{ ...step, output: { status: "failed", conclusion: "private" } }] }),
	])
		assert.deepEqual(await status(profile, cli, task, bound), bare);
	calls.length = 0;
	for (const change of [
		{ steps: [] },
		{ steps: [other, step] },
		...[undefined, null, "8", -1, 0.1].map((revision) => ({ revision })),
	]) {
		summary = result = says({ ...failed, ...change });
		assert.deepEqual(await status(profile, cli, task, bound), bare);
	}
	summary = result = says(failed);
	assert.deepEqual(await status(profile, cli, task), bare);
	summary = says(stripped);
	await assert.rejects(status(profile, cli, task, { ...bound, binding: "a different account" }));
	await assert.rejects(
		status(
			profile,
			async (args, program) => {
				if (args[0] === "sandbox") throw new Error("no access");
				return cli(args, program);
			},
			task,
			bound,
		),
		/no access/,
	);
	// The same desktop can have a new task by the time the identity check returns.
	let current = true;
	const guarded = { ...bound, current: () => current };
	assert.deepEqual(
		await status(
			profile,
			async (args, program) => {
				if (args[0] === "vm") current = false;
				return cli(args, program);
			},
			task,
			guarded,
		),
		bare,
	);
	assert.ok(calls.every((args) => args[1] === "status"));
	current = true;
	assert.deepEqual(
		await status(
			profile,
			async (args, program) => {
				if (args[1] === "result") current = false;
				return cli(args, program);
			},
			task,
			guarded,
		),
		bare,
	);
	assert.equal(current, false);
	await assert.rejects(
		status(
			profile,
			async (args, program) => {
				if (args[1] === "result")
					linked = JSON.stringify({ sandbox: { ...sandbox, openshell_object_id: "replacement" } });
				return cli(args, program);
			},
			task,
			bound,
		),
		/desktop changed/,
	);
});

it("does not borrow a step result from a running task or replace a real completed result", async () => {
	for (const state of ["running", "awaiting_feedback", "completed", "stopped"]) {
		const answer = answering(
			says({
				state,
				revision: 8,
				final: { conclusion: "Verified" },
				steps: [{ step_id: "a", status: "completed", output: { status: "completed", conclusion: "unchecked" } }],
			}),
		);
		assert.deepEqual(await status(codex, answer.cli, task, bound), {
			state,
			conclusion: "Verified",
			hadInput: false,
		});
		assert.equal(answer.calls.length, 1);
	}
});

it("waits on the Native read-only store, reads latest steps and notices an input without a task revision", async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "noca-read-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const db = new DatabaseSync(join(dir, "tasks.sqlite3"));
	t.after(() => db.close());
	db.exec(`PRAGMA user_version=1;
 CREATE TABLE tasks(id,status,plan,final,revision,owner,used_requests);
 CREATE TABLE steps(task_id,id,revision,result);
 CREATE TABLE requests(task_id,id,kind,payload,status,response);
 INSERT INTO tasks VALUES ('run-1','planning','{"steps":[{"id":"a","description":"Step A"},{"id":"b","description":"Step B"}]}',null,1,null,0);
 INSERT INTO steps VALUES ('run-1','a',2,'{"status":"completed","history":"private"}'),('run-1','a',1,'{"status":"failed"}');`);
	const calls: string[][] = [];
	const cli = async (args: string[], program?: string) => {
		if (program !== "python3") {
			calls.push(args);
			return says({ state: "stopped" });
		}
		assert.doesNotMatch(args[2]!, /darwin/);
		const [sandbox, vm, id, known, script] = args.slice(-5);
		assert.deepEqual([sandbox, vm, id], [profile.sandbox, profile.vm, task]);
		const { stdout } = await promisify(execFile)("python3", ["-IB", "-c", script!, dir, id!, known!], {
			timeout: 3000,
		});
		assert.doesNotMatch(stdout, /private|response/);
		if (JSON.parse(stdout).state !== "failed") assert.doesNotMatch(stdout, /x{10}/);
		return stdout;
	};
	const first = await status(profile, cli, task);
	assert.equal(first.state, "starting");
	assert.equal(first.step, "2/2 Step B");
	assert.ok(first.cursor);
	const pending = status(profile, cli, task, { cursor: first.cursor });
	const wait = setTimeout(
		() => db.exec(`INSERT INTO requests VALUES ('run-1','q1','input','{"question":"Which?"}','pending','private')`),
		300,
	);
	t.after(() => clearTimeout(wait));
	assert.equal((await pending).question?.id, "q1");
	db.exec(`UPDATE requests SET status='answered';UPDATE tasks SET status='awaiting_input'`);
	const answered = await status(profile, cli, task);
	assert.equal(answered.state, "awaiting_feedback");
	assert.equal(answered.runner, false);
	assert.equal(answered.hadInput, true);
	db.exec("UPDATE tasks SET owner='private'");
	const active = await status(profile, cli, task, { cursor: answered.cursor });
	assert.equal(active.runner, true);
	assert.notEqual(active.cursor, answered.cursor);
	assert.equal(read(says({}), task).runner, undefined);

	for (const [stored, expected] of [
		["pausing", "running"],
		["succeeded", "completed"],
		["paused", "paused"],
		["failed", "failed"],
		["interrupted", "interrupted"],
	]) {
		db.exec(`UPDATE tasks SET status='${stored}'`);
		assert.equal((await status(profile, cli, task)).state, expected);
	}
	// Step IDs are not times. A later superseded result and another task's output must stay private.
	db.exec(`INSERT INTO steps VALUES
	('run-1','a',3,'{"status":"completed","output":{"status":"completed","conclusion":"private earlier"}}'),
	('run-1','0',4,'{"status":"completed","output":{"status":"completed","conclusion":"${"x".repeat(8000)}private tail","facts":["private"]}}'),
	('run-1','b',5,'{"status":"completed","output":{"status":"completed","conclusion":"private stale"}}'),
	('run-1','b',6,'{"status":"failed"}'),
	('other','c',7,'{"status":"completed","output":{"status":"completed","conclusion":"private other"}}');
	UPDATE tasks SET status='failed',revision=9,final='{"conclusion":"model_http_400"}'`);
	assert.equal((await status(profile, cli, task)).partial, undefined);
	assert.equal((await status(profile, cli, task, { ...bound, current: () => false })).partial, undefined);
	const failed = await status(profile, cli, task, bound);
	assert.equal(failed.state, "failed");
	assert.equal(failed.conclusion, "model_http_400");
	assert.equal(failed.partial?.length, 8000);
	assert.equal(failed.partial, "x".repeat(8000));
	db.exec(`UPDATE tasks SET revision='bad'`);
	assert.equal((await status(profile, cli, task, bound)).partial, undefined);
	db.exec(
		`UPDATE tasks SET revision=9; INSERT INTO steps VALUES('run-1','c',7,'{"status":"completed","output":{"status":"failed","conclusion":"private contradiction"}}')`,
	);
	assert.equal((await status(profile, cli, task, bound)).partial, undefined);
	db.exec(`UPDATE tasks SET status='succeeded'`);
	assert.equal((await status(profile, cli, task, bound)).partial, undefined);
	db.exec(
		`UPDATE tasks SET status='failed';INSERT INTO steps VALUES('run-1','c',8,'{"status":"completed","output":{"conclusion":"missing status"}}')`,
	);
	assert.equal((await status(profile, cli, task, bound)).partial, undefined);
	db.exec("DELETE FROM tasks");
	await assert.rejects(status(profile, cli, task), /NOCA task not found/);
	assert.equal(calls.length, 0);
	db.exec("PRAGMA user_version=2");
	assert.equal((await status(profile, cli, task)).state, "stopped");
	assert.equal((await status(codex, cli, task)).state, "stopped");
	await rm(join(dir, "tasks.sqlite3"));
	assert.equal((await status(profile, cli, task)).state, "stopped");
	assert.deepEqual(calls, Array(3).fill(["task", "status", profile.sandbox, "--task-id", task]));
});

it("uses the CLI for malformed or surprising fast answers and host-mediated approvals", async () => {
	for (const state of ["notReceived", "setAside"]) assert.throws(() => read(says({ state }), task));
	for (const raw of [
		"",
		"{}",
		says({ state: "odd" }),
		JSON.stringify({ absent: "another" }),
		says({
			state: "running",
			plan: [],
			steps: [],
			final: null,
			requests: [asks("q", { approvals: [{ tool: "mcp" }] })],
		}),
	]) {
		let count = 0;
		const result = await status(
			profile,
			async (_args, program) => {
				count++;
				return program ? raw : says({ state: "failed" });
			},
			task,
		);
		assert.equal(result.state, "failed");
		assert.equal(count, 2);
	}
});

const run: KeptRun = {
	task,
	goal: "Find flights. Do not book.",
	unattended: true,
	state: "running",
	question: null,
	answered: [],
	here: false,
	stages: [],
	outbox: [],
	failures: [],
	hadInput: false,
	retries: 0,
	started: Date.now(),
	at: 0,
};
it("tells NOCA the date, when to ask, and after a failed step what is known", () => {
	const at = new Date("2026-12-27T15:38:00Z");
	const free = goalOf(run, at, "Europe/Rome");
	assert.ok(free.startsWith("Find flights. Do not book.\n\nIt is Sunday"));
	assert.match(free, /27 December 2026.*16:38 \(Europe\/Rome\): do not look up the date/);
	assert.match(free, /Always stop and ask.*paying.*sending.*also when the task itself tells you.*\[CONFIRM\]/s);
	assert.match(free, /Never ask about preferences/);
	assert.match(free, /Never use scroll_to_text.*pixels.*state/);
	assert.match(free, /right before.*input.*click.*only.*indexes/);
	assert.match(free, /After every click.*read.*state again.*type only.*index.*new state/);
	assert.match(free, /separate wait tool.*3 seconds.*look.*again.*never.*browser/);
	assert.match(free, /One good source is enough.*Do not check the same thing on a second site/s);
	assert.doesNotMatch(free, /earlier attempt/);
	const careful = goalOf({ ...run, unattended: false }, at, "Europe/Rome");
	assert.doesNotMatch(careful, /CONFIRM/); // NOCA asks for each step itself
	const again = goalOf({ ...run, retries: 1 }, at, "UTC");
	assert.match(again, /earlier attempt ended.*don't repeat/s);
});

it("goes on by itself after a failed step, but never once something lasting was allowed", () => {
	assert.equal(RETRIES, 2);
	assert.ok(!goesOn({ ...run, started: Date.now() - 600_000 }, "unresolved_action"));
	assert.ok(goesOn(run, "unresolved_action"));
	assert.ok(!goesOn({ ...run, failures: ["unresolved_action:s1"] }, "unresolved_action", ["s1"]));
	assert.ok(goesOn({ ...run, failures: ["unresolved_action:s1"] }, "unresolved_action", ["s2"]));
	assert.ok(goesOn({ ...run, retries: RETRIES - 1 }, "unresolved_action"));
	assert.ok(!goesOn({ ...run, retries: RETRIES }, "unresolved_action"));
	assert.ok(!goesOn({ ...run, unattended: false }, "unresolved_action"));
	assert.ok(!goesOn({ ...run, hadInput: true }, "unresolved_action"));
	for (const crash of ["interrupted_execution", "unknown"]) assert.ok(!goesOn(run, crash));
});

it("blocks another attempt after any input, even outside Pi and after the recovery row", () => {
	const recovery = asks("recovery-1", { question: "Recovery required (unresolved_action). Interrupted steps: s." });
	for (const status of ["answered", "consumed"]) {
		const seen = read(says({ requests: [recovery, asks("r", {}, status)] }), task);
		assert.equal(seen.hadInput, true);
		assert.ok(!goesOn({ ...run, hadInput: seen.hadInput }, seen.recovery!));
		assert.ok(!read(says({ requests: [asks("recovery-0", {}, status), recovery] }), task).hadInput);
	}
	assert.ok(!goesOn({ ...run, hadInput: true }, "unresolved_action"));
});

it("distinguishes a later completion from an interruption and coalesces identical end states", () => {
	const interrupted = withNews({
		...run,
		by: { session: "s", workspace: "w", conversation: "1" } as never,
		state: "interrupted",
	});
	const completed = withNews({ ...interrupted, state: "completed" });
	assert.equal(withNews(completed).outbox.length, 2);
	const ids = completed.outbox.map((item) => newsId("target", item));
	assert.notEqual(ids[0], ids[1]);
});

it("keeps one barrier for all overlapping readers of a task", async () => {
	const follower = new Follower();
	const first = follower.reading("desk", "a");
	const barrier = follower.readers("desk", "a");
	const second = follower.reading("desk", "a");
	assert.equal(follower.readers("other", "a"), undefined);
	first();
	assert.equal(follower.readers("desk", "a"), barrier);
	second();
	await barrier;
	assert.equal(follower.readers("desk", "a"), undefined);
});

it("lists only desktop labels and eligibility, never credentials, host addresses or CLI errors", async () => {
	const vm = {
		id: "vm-1",
		display_name: "Travel",
		created_at: "2026-12-27T18:00:00Z",
		os: "linux-aarch64",
		kind: "multipass",
		status: "ready",
		linked_sandbox: sandbox.id,
		username: "private",
		address: "private",
	};
	const vms = [
		vm,
		{ ...vm, address: "other-mac", id: "mac", os: "macos-arm64", kind: "local", linked_sandbox: "lite" },
		{ ...vm, address: "other-pc", id: "pc", os: "windows", kind: "byovm", linked_sandbox: "work" },
		{ ...vm, address: "other-vm", id: "detached", linked_sandbox: "" },
	];
	const sandboxes = [
		{ ...sandbox, last_error: "private" },
		{ id: "lite", linked_vm: "mac", interface: "lite", state: "ready" },
		{ ...sandbox, id: "work", linked_vm: "pc", agent_runtime: "codex" },
		{ ...sandbox, id: "alone", linked_vm: undefined },
	];
	const cli = async (args: string[]) => {
		assert.deepEqual(args.slice(1), ["list", "--output", "json"]);
		return JSON.stringify(args[0] === "vm" ? { vms } : { sandboxes });
	};
	const rows = await desktops(cli);
	assert.doesNotMatch(JSON.stringify(rows), /private/);
	assert.deepEqual(
		rows.map(({ vm, sandbox, runtime, desktop, reason }) => [
			vm,
			sandbox,
			runtime,
			desktop?.system,
			desktop?.live,
			reason,
		]),
		[
			["vm-1", "pi-native", "native", "Ubuntu", true, undefined],
			["mac", "lite", "", "macOS", false, "lite"],
			["pc", "work", "codex", "Windows", false, undefined],
			["detached", "", "", "Ubuntu", true, "unlinked"],
			["", "alone", "native", undefined, undefined, "unlinked"],
		],
	);
	assert.equal((await desktopOf({ ...profile, vm: "pc", sandbox: "work" }, cli))?.live, false);
	assert.equal(await desktopOf({ ...profile, sandbox: "mismatch" }, cli), undefined);
	assert.equal(
		await desktopOf(profile, async () => JSON.stringify({ vms: [vm, { ...vm, id: "ambiguous" }] })),
		undefined,
	);
	const alias = { ...vm, id: "second-name", linked_sandbox: "different", address: "PRIVATE" };
	assert.equal(await desktopOf(profile, async () => JSON.stringify({ vms: [vm, alias] })), undefined);
	assert.equal((await desktops(async () => JSON.stringify({ vms: [vm, alias], sandboxes })))[0]?.reason, "unverified");
	for (const [desk, box, issue] of [
		[{ status: "unreachable" }, {}, "notReady"],
		[{}, { state: "starting" }, "notReady"],
		[{}, { image_verification_skipped: true }, "unverified"],
		[{}, { linked_vm: "another" }, "unlinked"],
		[{ kind: "byovm", os: "ubuntu-24.04" }, {}, undefined],
		[{}, { agent_runtime: "future" }, "unsupported"],
	] as const) {
		const [row] = await desktops(async () =>
			JSON.stringify({ vms: [{ ...vm, ...desk }], sandboxes: [{ ...sandbox, ...box }] }),
		);
		assert.equal(row?.reason, issue);
		if (!issue) assert.equal(row?.desktop?.live, false);
	}
	await assert.rejects(
		desktops(async () => JSON.stringify({ vms: [vm, vm], sandboxes })),
		/NOCA command failed/,
	);
});
