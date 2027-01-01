import { desktopFixture } from "./desktop.node.ts";
import { fakeVnc } from "./vnc.node.ts";

let desktop: Awaited<ReturnType<typeof fakeVnc>>;
export async function phoneFixture() {
	desktop = await fakeVnc("fixture");
	await desktopFixture(desktop.port, "fixture");
}
export async function inputSeen() {
	return {
		pointers: desktop.seen.filter((m) => m[0] === 5).map((m) => [m[1], m[3], m[5]]), // 16 × 9
		down: desktop.typed(),
		up: desktop.seen.filter((m) => m[0] === 4 && !m[1]).map((m) => Buffer.from(m.slice(4)).readUInt32BE()),
	};
}
export async function phoneOpen() {
	return desktop.open.size;
}
export async function endPhone() {
	desktop.close();
}
