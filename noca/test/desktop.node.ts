import assert from "node:assert/strict";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { BACKGROUND_CONTEXT as ctx, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { caseServer, owner } from "@earendil-works/pi-roam/v1/testing";
import { Target } from "../contract.ts";
import { Runs } from "../server.ts";
import { cache } from "./cache.ts";
import { fakeVnc } from "./vnc.node.ts";

let vnc: Awaited<ReturnType<typeof fakeVnc>> | undefined;
export async function screenFixture(password: string) {
	vnc = await fakeVnc("s3cret");
	await desktopFixture(vnc.port, password);
}
export async function screenSeen() {
	return { types: vnc?.types() ?? [], open: vnc?.open.size ?? 0, typed: vnc?.typed() ?? [] };
}
export async function screenInput() {
	return vnc?.seen.filter(([type]) => type === 4 || type === 5) ?? [];
}
export async function screenDrop() {
	for (const socket of vnc?.open ?? []) socket.destroy();
}
export async function screenEnd() {
	vnc?.close();
}

/** A second person on the test Pi signs in separately. Never return their grant to the test page. */
export async function assertAliasBlocked(workspace: WorkspaceId, thing: string) {
	const server = caseServer();
	const person = await owner(server, ctx);
	const { signIn } = await server.host.root(
		async (c) =>
			(await c.get(SignIns, {})).issue(
				{
					person: person.person,
					name: person.name,
					provider: "test",
					subject: "second",
					label: "test",
					kind: "browser",
				},
				c,
			),
		ctx,
	);
	try {
		await server.host.root(
			async (c) => {
				const alias = await c.get(Target.contract, { workspace, thing: thing as never });
				await assert.rejects(alias.openScreen!({ control: true }, c), /Release desktop control/);
				await assert.rejects(alias.start!({ query: "Look" }, c), /Release desktop control/);
			},
			ctx,
			{ principal: { ...person, signIn } },
		);
	} finally {
		await server.host.root(async (c) => (await c.get(SignIns, {})).revoke({ person: person.person, signIn }, c), ctx);
	}
}

/** What NOCA says of the task from now on: its state, an open question (its ID and text) and its conclusion. */
export async function taskStatus(
	state: string,
	question?: readonly [string, string | object[]],
	conclusion?: string,
	step?: string,
) {
	const payload =
		typeof question?.[1] === "object"
			? { question: "Approve or deny these tool calls before continuing.", approvals: question[1] }
			: { question: question?.[1] };
	const answer = {
		state,
		task_id: "__ID__",
		requests: question ? [{ id: question[0], kind: "input", status: "pending", payload }] : [],
		...(conclusion ? { final: { conclusion } } : {}),
		...(step
			? {
					revision: 8,
					plan: { steps: [{ id: "s", description: step }] },
					steps: [{ step_id: "s", status: state === "failed" ? "completed" : "running" }],
				}
			: {}),
	};
	const file = `${caseServer().home}/.local/bin/status`;
	await writeFile(`${file}.tmp`, JSON.stringify(answer));
	await rename(`${file}.tmp`, file);
}
export async function activeAttempt(task_id: string, state: string) {
	await writeFile(`${caseServer().home}/.local/bin/tasks`, JSON.stringify({ tasks: [{ task_id, state }] }));
}

/** The commands that changed a task, in order. */
export async function taskCalls() {
	const log = await readFile(`${caseServer().home}/.local/bin/calls`, "utf8").catch(() => "");
	return log.split("\n").filter((line) => /^task (start|respond|stop|pause)/.test(line));
}

export async function desktopFixture(port = 1, password = "none", windows: boolean | "both" = false) {
	await cache(caseServer().home);
	const bin = `${caseServer().home}/.local/bin`;
	await mkdir(bin, { recursive: true });
	await taskStatus("running");
	await writeFile(
		`${bin}/noca`,
		`#!/bin/sh
dir=$(dirname "$0")
printf '%s\\n' "$*" >> "$dir/calls"
case "$1 $2 $3" in
 'vm list --output') if [ -e "$dir/slowView" ]; then sleep 1;fi; echo '{"vms":[{"id":"desk-1","display_name":"Travel","address":"192.0.2.1","created_at":"2026-12-27T18:00:00Z","os":"${windows ? "windows" : "linux-x86_64"}","kind":"${windows ? "byovm" : "multipass"}","status":"ready","linked_sandbox":"pi-native"},{"id":"mac","created_at":"2026-12-27T18:00:00Z","os":"${windows === "both" ? "windows" : "macos-arm64"}","kind":"local","status":"ready","linked_sandbox":"apple"},{"id":"other","created_at":"2026-12-27T18:00:00Z","os":"linux-x86_64","kind":"byovm","status":"ready"}]}';;
 'sandbox list --output') echo '{"sandboxes":[{"id":"pi-native","interface":"regular","agent_runtime":"native","state":"ready","linked_vm":"desk-1"},{"id":"apple","interface":"regular","agent_runtime":"codex","state":"ready","linked_vm":"mac"}]}';;
 'sandbox info apple') echo '{"sandbox":{"openshell_object_id":"original","id":"apple","interface":"regular","agent_runtime":"native","state":"ready","linked_vm":"mac"}}';;
 'sandbox info pi-native') echo '{"sandbox":{"openshell_object_id":"original","id":"pi-native","interface":"regular","agent_runtime":"native","state":"ready","linked_vm":"desk-1"}}';;
 'vm credentials desk-1') printf 'VNC  127.0.0.1:${port}\\nVNC_PASSWORD  ${password}\\n';;
 'vm services status') echo '{"vm":"desk-1","state":"running","services":[{"name":"browser","port":8001,"listening":true,"live":true,"ready":true,"owned":true}]}';;
 'task list pi-native'|'task list apple') if [ -e "$dir/tasks" ]; then cat "$dir/tasks"; else echo '{"tasks":[]}'; fi;;
 'task pause pi-native') if [ -e "$dir/onpause" ]; then mv "$dir/onpause" "$dir/status"; echo Paused; else echo Running;fi;;
 'task stop pi-native') echo 'Stopped';;
 'task respond pi-native')
   sed 's/"status":"pending"/"status":"answered"/g' "$dir/status" > "$dir/reply" && mv "$dir/reply" "$dir/status"
   if [ -e "$dir/slow" ]; then sleep 1; fi
   echo 'Responded';;
 'task start pi-native'|'task start apple')
   if [ "$#" = 5 ] || grep -q "recovery-" "$dir/status"; then
     if [ -e "$dir/slow" ]; then sleep 1; fi
     echo '{"state":"running","task_id":"__ID__","requests":[]}' > "$dir/reply" && mv "$dir/reply" "$dir/status"
   fi
   n=0; while [ -e "$dir/starting" ] && [ "$n" -lt 80 ]; do sleep .1; n=$((n+1)); done
   if [ -e "$dir/starting" ]; then echo delayed >> "$dir/calls"; exit 1;fi
   echo "Started harness task $5 in sandbox $3";;
 'task result pi-native') echo '{"state":"failed","revision":8,"task_id":"'"$5"'","requests":[],"steps":[{"step_id":"s","status":"completed","output":{"status":"completed","conclusion":"Found 106 € <b>one way</b>"},"observations":["private"]}]}';;
 'task status pi-native'|'task status apple') if [ "$5" = pi-missing ]; then echo 'Error: noca-agent: task_not_found: task_not_found' >&2; exit 1;fi; sed "s/__ID__/$5/" "$dir/status";;
 *) exit 1;;
esac\n`,
		{ mode: 0o700, flag: "wx" },
	);
}

export async function missingStart(target: string) {
	const at = Date.now() - 301_000;
	await caseServer().host.root(
		(c) =>
			Runs.start(
				target as never,
				{
					task: "pi-missing",
					state: "unconfirmed",
					goal: "Old goal",
					label: "Travel",
					started: at,
					at,
					binding: JSON.stringify(["original", "desk-1", "2026-12-27T18:00:00Z", "Ubuntu", true]),
					stages: [{ stage: "requested", at }],
					question: null,
					retries: 0,
					unattended: true,
					here: false,
					hadInput: false,
					answered: [],
					outbox: [],
					failures: [],
				},
				c,
			),
		ctx,
	);
}

export async function slowAnswer() {
	await writeFile(`${caseServer().home}/.local/bin/slow`, "");
}

export async function calls() {
	return readFile(`${caseServer().home}/.local/bin/calls`, "utf8").catch(() => "");
}

export async function holdStart(on: boolean) {
	const path = `${caseServer().home}/.local/bin/starting`;
	if (on) await writeFile(path, "");
	else await rm(path);
}

/** A new sandbox object behind the same names, desktop timestamp, password and address. */
export async function replaceSandbox() {
	const cli = `${caseServer().home}/.local/bin/noca`;
	const original = await readFile(cli, "utf8");
	await writeFile(cli, original.replaceAll('"openshell_object_id":"original"', '"openshell_object_id":"replacement"'));
}

export async function delayView() {
	await writeFile(`${caseServer().home}/.local/bin/slowView`, "");
}

export async function pauseWithQuestion() {
	await writeFile(
		`${caseServer().home}/.local/bin/onpause`,
		JSON.stringify({
			state: "paused",
			task_id: "__ID__",
			requests: [
				{
					id: "q",
					kind: "input",
					status: "pending",
					payload: { question: "[CONFIRM] Continue with the next page?" },
				},
			],
		}),
	);
}
