import {
	allow,
	Caller,
	type Ctx,
	constant,
	deny,
	type FacetHost,
	method,
	obj,
	type PiRoamPrincipal,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { callerKey, callerOfPrincipal, givesTo, Things } from "@earendil-works/pi-roam/v1/server";
import { checkMachine, MachineConnections, machineAnswer } from "@earendil-works/pi-roam/v1/server/environments";
import { Connections } from "./account.ts";
import { desktopOf, replaced } from "./cli.ts";
import { Discovery, Profile, Selection, Stored, Target, TargetId } from "./contract.ts";
import { visibleTargets } from "./listed.ts";
import { nocaPlugin } from "./plugin.ts";
import { findAt, runOn } from "./reach.ts";

export const Profiles = nocaPlugin.thingValue(Target, "profiles", {
	version: 2,
	schema: Stored,
	empty: null,
	migrate: (old) => old as Profile | null,
});
// Opening a Target contract can wake a follower and pending news. Passive inventory reads only
// its saved profile, and never returns a profile backed by the target's private SSH account.
const Saved = nocaPlugin.local("saved-pair", {
	version: 1,
	params: { thing: TargetId },
	members: { read: method(obj({ workspace: WorkspaceId }), Stored) },
});
export async function savedPairs(workspace: WorkspaceId, ctx: Ctx<PiRoamPrincipal>) {
	return Promise.all(
		(await visibleTargets(workspace, ctx)).map(async ({ target, name }) => ({
			name,
			profile: await (await ctx.get(Saved, { thing: target })).read({ workspace }, ctx),
		})),
	);
}

/** The make hook runs on the server. Re-read a pick as the maker; manual targets can be offline. */
export const Prepare = nocaPlugin.local("prepare", {
	version: 1,
	params: {},
	members: { profile: method(obj({ workspace: WorkspaceId, caller: Caller, input: Selection }), Profile) },
});

/** A make form only. Holding it does not connect to a machine. Each command checks Use again. */
export function serveDiscovery(host: FacetHost<PiRoamPrincipal>) {
	host.serve(Saved, ({ thing }, self) => {
		const profile = Profiles.at(self, thing);
		const connection = Connections.at(self, thing);
		const things = self.get(Things, {});
		return {
			read: async ({ workspace }, ctx) => {
				if (ctx.principal?.kind !== "person") return null;
				const answer = await things.answerOf({ workspace, thing, callerKey: callerKey(ctx.principal) }, ctx);
				return answer?.ticks.includes("read") && !connection.value.value ? profile.value.value : null;
			},
		};
	});
	host.serve(Prepare, (_params, self) => {
		const machines = self.registry(MachineConnections);
		const things = self.get(Things, {});
		return {
			profile: async ({ workspace, caller, input }, ctx) => {
				const { picked, ...profile } = input;
				const { machine } = profile;
				if (!picked) {
					checkMachine(machine, caller, await machineAnswer(things, workspace, machine, caller, ctx));
					return profile;
				}
				const desktop = await desktopOf(profile, (args) =>
					runOn({ things, keep: () => machines.value }, { workspace, caller, profile }, args, ctx),
				);
				if (!desktop || desktop.created !== picked) throw replaced();
				return { ...profile, desktop };
			},
		};
	});
	host.serve(
		Discovery,
		({ workspace, machine }, principal, _admitted, self) => {
			const machines = self.registry(MachineConnections);
			const tools = { things: self.get(Things, {}), keep: () => machines.value };
			const caller = callerOfPrincipal(principal);
			return {
				find: async (_args, ctx) => {
					const found = await findAt(tools, { workspace, caller, profile: { machine } }, ctx);
					if (found.install) return found;
					const added = new Set<string>();
					for (const { profile: p } of await savedPairs(workspace, ctx)) {
						if (p?.machine === machine) added.add(p.sandbox);
					}
					for (const row of found.rows) if (added.has(row.sandbox)) row.reason = "added";
					return found;
				},
			};
		},
		{
			admit: ({ workspace, machine }, principal, self) => {
				const caller = callerOfPrincipal(principal);
				const no = deny("NOCA: only a person making a target may find desktops on a machine they can use");
				if (caller.kind !== "person") return constant(no);
				const yes = allow({});
				return self.derive([givesTo(self, workspace, caller)], ([answers]) =>
					Object.hasOwn(answers, workspace) &&
					answers[workspace]?.makes?.includes(Target.name) &&
					Object.hasOwn(answers, machine) &&
					answers[machine]?.ticks.includes("use")
						? yes
						: no,
				);
			},
		},
	);
}
