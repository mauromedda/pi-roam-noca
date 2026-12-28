import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";

const install = fileURLToPath(new URL("../../bin/install-skills.mjs", import.meta.url));
it("installs the project skills and commands explicitly without overwriting existing skills or following links", async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "pi-noca-skills-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const dest = join(dir, ".pi", "skills");
	const run = (...args: string[]) => spawnSync(process.execPath, [install, ...args], { cwd: dir });
	assert.equal(run().status, 2);
	assert.equal(run(dir).status, 0);
	const names = (await readdir(dest)).sort();
	assert.deepEqual(names, ["noca", "noca-install", "noca-manage", "noca-model", "noca-target"]);
	for (const name of names) {
		const skill = await readFile(join(dest, name, "SKILL.md"), "utf8");
		assert.ok(skill.startsWith(`---\nname: ${name}\ndescription: `));
		for (const block of skill.matchAll(/```bash\n([\s\S]*?)```/g))
			assert.equal(spawnSync("bash", ["-n"], { input: block[1] }).status, 0);
	}
	const commands = join(dir, ".pi", "prompts");
	assert.deepEqual((await readdir(commands)).sort(), ["noca-live.md", "noca-sessions.md", "noca.md"]);
	for (const name of await readdir(commands))
		assert.match(
			await readFile(join(commands, name), "utf8"),
			/^---\ndescription: .+\n(argument-hint: ".+"\n)?---\n/,
		);
	assert.equal(spawnSync("python3", [join(dest, "noca-model", "smoke.py")]).status, 2);
	assert.equal(run(dir).status, 1);
	await rm(join(dir, ".pi"), { recursive: true });
	await symlink(dir, join(dir, ".pi"));
	assert.equal(run(dir).status, 1);
	assert.deepEqual(await readdir(dir), [".pi"]);
	const home = join(dir, "home");
	await mkdir(home);
	assert.equal(spawnSync(process.execPath, [install, "--user"], { env: { ...process.env, HOME: home } }).status, 0);
	assert.deepEqual((await readdir(join(home, ".config", "pi"))).sort(), ["prompts", "skills"]);
});
