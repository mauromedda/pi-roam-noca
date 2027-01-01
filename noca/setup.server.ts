import { randomUUID } from "node:crypto";
import {
	type AdmitSelf,
	allow,
	type Context,
	constant,
	deny,
	type FacetHost,
	forbidden,
	type PiRoamPrincipal,
	type WorkspaceId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { Machine, type MachineId } from "@earendil-works/pi-roam/v1/environments";
import { callerOfPrincipal, givesTo, Things } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, type MachineHost } from "@earendil-works/pi-roam/v1/server/environments";
import type { Cli } from "./cli.ts";
import { Target } from "./contract.ts";
import { checkStatus, routing, targetState } from "./diagnostics.ts";
import { listed } from "./listed.ts";
import { testModel } from "./model-test.ts";
import { runOn } from "./reach.ts";
import { freshFor, type Outcome, type Report, Setup, testRoutes } from "./setup.ts";

function admitSetup(
	{ workspace, machine }: { workspace: WorkspaceId; machine: MachineId },
	principal: PiRoamPrincipal,
	self: AdmitSelf,
) {
	const caller = callerOfPrincipal(principal);
	const no = deny("NOCA setup requires a person who can make targets and use this machine");
	if (caller.kind !== "person") return constant(no);
	const yes = allow({});
	return self.derive([givesTo(self, workspace, caller)], ([answers]) => {
		const answer = Object.hasOwn(answers, machine) ? answers[machine] : undefined;
		return answer?.implements === Machine.name &&
			answer.ticks.includes("use") &&
			Object.hasOwn(answers, workspace) &&
			answers[workspace]?.makes?.includes(Target.name)
			? yes
			: no;
	});
}

/** A preview belongs to this person's hold, this machine connection and this exact route table. No persistent state. */
export function serveSetup(host: FacetHost<PiRoamPrincipal>) {
	host.serve(
		Setup,
		(at, principal, _admitted, self) => {
			const { workspace, machine } = at;
			const caller = callerOfPrincipal(principal);
			const machines = self.registry(MachineConnections);
			const tools = { things: self.get(Things, {}), keep: () => machines.value };
			const access = admitSetup(at, principal, self);
			function guard() {
				if (access.value.kind !== "allow") throw forbidden("NOCA setup access lost");
			}
			function reach(ctx: Context, host?: MachineHost) {
				const where = { workspace, caller, profile: { machine }, host };
				const cli: Cli = (args, program) => {
					guard();
					return runOn(tools, where, args, ctx, program);
				};
				return { where, cli };
			}
			let offer:
				| { preview: string; at: number; routes: Report["routes"]; host: WeakRef<MachineHost>; router: string }
				| undefined;
			return {
				check: async (_, ctx) => {
					offer = undefined;
					const { where, cli } = reach(withAbortSignal(AbortSignal.timeout(45_000), ctx));
					const { report, router, v } = await checkStatus(cli);
					guard();
					// As in discovery, never show a hidden target or attribute a dedicated SSH account to a Pi machine.
					for (const { name, held } of await listed(workspace, ctx)) {
						const p = held.profile?.value;
						if (p?.machine === machine && held.connection?.value === null)
							report.targets.push({ name, sandbox: p.sandbox, vm: p.vm, state: targetState(p, report, v) });
					}
					guard();
					if (where.host && router?.router === "ready" && report.routes.some((r) => r.state === "ready")) {
						report.preview = randomUUID();
						offer = {
							preview: report.preview,
							at: report.at,
							routes: report.routes,
							host: new WeakRef(where.host),
							router: JSON.stringify(router),
						};
					}
					return report;
				},
				testModel: async ({ runtime, preview }, ctx) => {
					const shown = offer;
					const original = shown?.host.deref();
					if (!shown || shown.preview !== preview || !original) throw forbidden("Check NOCA status again");
					offer = undefined; // single-use, even on a lost response
					const { cli } = reach(ctx, original);
					const results: Outcome = [];
					const routes = testRoutes(shown, runtime);
					for (const route of routes) {
						let result: Outcome[number]["result"] = "changed";
						if (results.some((r) => r.result !== "passed")) result = "skipped";
						else if (routes.every((r) => r.state === "ready") && Date.now() - shown.at < freshFor) {
							const live = await routing(cli);
							if (JSON.stringify(live) === shown.router && Date.now() - shown.at < freshFor)
								result = await testModel(cli, runtime, route, live.pid);
						}
						results.push({ alias: route.alias, result });
					}
					guard();
					return results;
				},
			};
		},
		{ admit: admitSetup },
	);
}
