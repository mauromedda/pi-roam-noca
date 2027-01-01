import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { caseServer } from "@earendil-works/pi-roam/v1/testing";
import { resourceMachine } from "./resource-fixture.ts";

let mock: Awaited<ReturnType<typeof resourceMachine>>;
export async function begin(machine: MachineId) {
	mock = await resourceMachine(caseServer(), machine);
}
export async function calls() {
	return { calls: mock.calls, changes: mock.changes };
}
export async function end() {
	mock.restore();
}
