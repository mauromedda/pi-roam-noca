import { readFile } from "node:fs/promises";
import { camera } from "./camera.ts";
import { desktopFixture } from "./desktop.node.ts";
import { fakeVnc } from "./vnc.node.ts";

let screen: Awaited<ReturnType<typeof fakeVnc>>;
export async function begin() {
	screen = await fakeVnc("example", await readFile("docs/desktop-iana.png"));
	await desktopFixture(screen.port, "example");
}
export async function end() {
	screen.close();
}
export async function capture(name: string) {
	if (!/^[a-z-]+$/.test(name)) throw new Error("Invalid file name");
	await camera.screenshot(`docs/${name}.png`);
}
