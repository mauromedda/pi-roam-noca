import { mkdir, writeFile } from "node:fs/promises";

/** A test home with the pinned CLI already cached. No installation or download. */
export async function cache(home: string) {
	const base = `${home}/.noca/openshell`;
	const dir = `${base}/v0.1.4/${process.platform}-${process.arch === "x64" ? "amd64" : process.arch}`;
	await mkdir(`${base}/gateway`, { recursive: true });
	await mkdir(dir, { recursive: true });
	await writeFile(`${base}/gateway/manifest.yaml`, "");
	await writeFile(`${dir}/openshell`, "#!/bin/sh\necho openshell 0.1.4\n", { mode: 0o700 });
}
