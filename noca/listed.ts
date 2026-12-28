import { type Ctx, idOf, type PiRoamPrincipal, ThingsList, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Machines } from "@earendil-works/pi-roam/v1/environments";
import { Target } from "./contract.ts";

/** Only what the caller can read here, including inherited desktops. No calls to the machines. */
export async function listed(workspace: WorkspaceId, ctx: Ctx<PiRoamPrincipal>) {
	const list = await ctx.get(ThingsList, { workspace, kind: Target.name, from: "" });
	const watch = await list.list.watch(ctx);
	const rows = watch.value.rows;
	await watch.stop();
	return Promise.all(
		rows.flatMap((row) => {
			const target = idOf(Target, row);
			if (!target || row.hidden || !row.ticks.includes("read")) return [];
			return ctx
				.get(Target.contract, { workspace, thing: target })
				.then((held) => ({ target, name: row.name, held }));
		}),
	);
}

/** Labels and access from Pi, not a connection test. */
export async function machinesIn(workspace: WorkspaceId, ctx: Ctx<PiRoamPrincipal>) {
	const machines = await (await ctx.get(Machines, { workspace })).machines.watch(ctx);
	const rows = machines.value.rows;
	await machines.stop();
	return rows;
}
