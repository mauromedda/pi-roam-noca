import {
	BACKGROUND_CONTEXT as ctx,
	type SessionId,
	sessionOf,
	uuidv7,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { ModelId } from "@earendil-works/pi-roam/v1/providers";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	caseServer,
	owner,
	ROOT_CONVERSATION,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";

import { type News, NocaNews, Target } from "../contract.ts";
import { nocaPlugin } from "../plugin.ts";

export function server() {
	return { options: { plugins: [TEST_MODEL_PROVIDER] } };
}

/** A session with a scripted agent. Its real live tool, the plugin's news and the next message share a transcript. */
export async function chatFixture(workspace: WorkspaceId, target: string, second?: string) {
	const pi = caseServer();
	const by = await owner(pi, ctx);
	const provider = await testModelProvider(
		pi,
		{
			workspace,
			by,
			script: [
				callAnswer("codemode", {
					code: `const target = "${target}";
				return await Promise.all([tools.hikma__noca__target__live({target}),tools.hikma__noca__target__start({target, query: "Find flights"})])`,
				}),
				callAnswer("codemode", {
					code: second
						? `const target = "${second}";
				return await Promise.all([tools.hikma__noca__target__live({target}),tools.hikma__noca__target__start({target, query: "Find trains"})])`
						: `return await tools.hikma__noca__target__live({target:"${target}"})`,
				}),
				"I’m looking at flights.",
				"Noted.",
				"Understood.",
				"All right.",
			],
		},
		ctx,
	);
	const make = (name: string) =>
		pi.host.root(async (c) => {
			const made = await makeWorkspace(
				await c.get(Things, {}),
				SessionWorkspace,
				{
					workspace,
					name,
					input: { shared: true, model: { provider, model: "faux-1" as ModelId, thinking: "off" } },
					by: { kind: "person", person: by.person },
				},
				c,
			);
			return sessionOf(made.workspace);
		}, ctx);
	return { session: await make("Flights"), other: await make("Unrelated"), conversation: ROOT_CONVERSATION };
}

export async function postNews(session: SessionId, data: News) {
	await caseServer().host.root(
		async (c) =>
			(await c.get(SessionControl, { session })).send(
				{
					conversation: ROOT_CONVERSATION,
					text: "News",
					author: { kind: "plugin", plugin: nocaPlugin.name, name: "NOCA" },
					entry: { kind: NocaNews.kind, data },
					requestId: uuidv7(),
					whenBusy: "followUp",
				},
				c,
			),
		ctx,
	);
}

/** Change the viewer's account without connecting. The completed task belongs to the old one. */
export async function switchAccount(workspace: WorkspaceId, thing: News["target"]) {
	const server = caseServer();
	const principal = await owner(server, ctx);
	await server.host.root(
		async (c) =>
			(await c.get(Target.contract, { workspace, thing })).setConnection!(
				{ address: { user: "owner", host: "other.invalid", port: 22 } },
				c,
			),
		ctx,
		{ principal },
	);
}
