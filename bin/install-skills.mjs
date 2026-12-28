import { constants } from "node:fs";
import { copyFile, lstat, mkdir, readdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Install only in a project explicitly chosen by the operator, or with --user for every session of this Pi.
// Never follow a link or merge with an existing skill or command of the same name.
async function install(base, folders) {
	const root = fileURLToPath(new URL("..", import.meta.url));
	let dest = await realpath(base);
	const folder = async (at) => {
		await mkdir(at, { recursive: true });
		if (!(await lstat(at)).isDirectory()) throw new Error(`Not a local folder: ${at}`);
		return at;
	};
	for (const name of folders) dest = await folder(join(dest, name));
	const present = {};
	for (const kind of ["skills", "prompts"]) present[kind] = await readdir(await folder(join(dest, kind)));
	for (const file of files) {
		const [kind, name] = file.split("/");
		if (!(await lstat(join(root, file))).isFile()) throw new Error(`Not a file of this package: ${file}`);
		if (present[kind].includes(name))
			throw new Error(`${join(dest, kind, name)} exists already: nothing was overwritten.`);
	}
	for (const file of files) {
		await mkdir(dirname(join(dest, file)), { recursive: true });
		await copyFile(join(root, file), join(dest, file), constants.COPYFILE_EXCL);
		console.log(join(dest, file));
	}
}
const files = [
	...["noca", "noca-install", "noca-model", "noca-target", "noca-manage"].map((name) => `skills/${name}/SKILL.md`),
	"skills/noca-model/smoke.py",
	...["noca", "noca-live", "noca-sessions"].map((name) => `prompts/${name}.md`),
];
const user = process.argv[2] === "--user";
if (process.argv.length !== 3 || !process.argv[2] || (user === false && process.argv[2].startsWith("-"))) {
	console.error("Usage: npm run skills -- <project folder> | --user");
	process.exitCode = 2;
} else {
	try {
		await (user ? install(homedir(), [".config", "pi"]) : install(process.argv[2], [".pi"]));
	} catch (error) {
		console.error(error.message);
		process.exitCode = 1;
	}
}
