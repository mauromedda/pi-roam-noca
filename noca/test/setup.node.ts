import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { caseServer } from "@earendil-works/pi-roam/v1/testing";
import { setupMachine } from "./setup-fixture.ts";

let machine: Awaited<ReturnType<typeof setupMachine>>;
export async function beginSetup(id: MachineId) {
	machine = await setupMachine(caseServer(), id);
}
export async function setupCalls() {
	return machine.calls;
}
export async function endSetup() {
	machine.restore();
}
