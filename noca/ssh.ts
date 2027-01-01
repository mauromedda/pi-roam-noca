// The target's own SSH connection: one key per target, one pinned host key, and only the OpenSSH client.
// It never reads the server user's keys, agent or configuration, and never falls back to them.
import { execFile, spawn } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { Address } from "./contract.ts";

const HOST = "noca-orchestrator";
const ENV = { PATH: "/usr/bin:/bin:/usr/sbin:/usr/local/bin:/opt/homebrew/bin", HOME: homedir(), LC_ALL: "C" };
export type Outcome = { code: number | undefined; stdout: string; stderr: string };
export type PipeEvents = { data: (bytes: Uint8Array) => void; end: () => void };
export type Pipe = { write: (bytes: Uint8Array) => void; endInput?: () => void; close: () => void };
export type Pinned = { address: Address; hostKey: string };

const u32 = (n: number) => {
	const b = Buffer.alloc(4);
	b.writeUInt32BE(n);
	return b;
};
const wire = (b: Buffer) => Buffer.concat([u32(b.length), b]);

/** A new ed25519 pair, made in memory: OpenSSH private key bytes and the public key's `authorized_keys` form. */
export function makeKey(comment: string): { privateKey: Uint8Array; publicKey: string } {
	const jwk = generateKeyPairSync("ed25519").privateKey.export({ format: "jwk" });
	const seed = Buffer.from(jwk.d as string, "base64url");
	const pub = Buffer.from(jwk.x as string, "base64url");
	const type = Buffer.from("ssh-ed25519");
	const blob = Buffer.concat([wire(type), wire(pub)]);
	const check = randomBytes(4);
	const secret = Buffer.concat([seed, pub]);
	const plain = Buffer.concat([check, check, wire(type), wire(pub), wire(secret), wire(Buffer.from(comment))]);
	const pad = Buffer.from(Array.from({ length: (8 - (plain.length % 8)) % 8 }, (_, i) => i + 1));
	const none = wire(Buffer.from("none"));
	const body = Buffer.concat([
		Buffer.from("openssh-key-v1\0"),
		none,
		none,
		wire(Buffer.alloc(0)),
		u32(1),
		wire(blob),
		wire(Buffer.concat([plain, pad])),
	]);
	const lines = (body.toString("base64").match(/.{1,70}/g) ?? []).join("\n");
	const privateKey = new Uint8Array(
		Buffer.from(`-----BEGIN OPENSSH PRIVATE KEY-----\n${lines}\n-----END OPENSSH PRIVATE KEY-----\n`),
	);
	for (const b of [seed, secret, plain, body]) b.fill(0);
	return { privateKey, publicKey: `ssh-ed25519 ${blob.toString("base64")} ${comment}` };
}

/** A key's fingerprint as `ssh-keygen -l` shows it; `key` starts with `<type> <base64>`. */
export function fingerprint(key: string) {
	const blob = Buffer.from(key.split(" ")[1] ?? "", "base64");
	return `SHA256:${createHash("sha256").update(blob).digest("base64").replace(/=+$/, "")}`;
}

/** One word for the POSIX shell that sshd starts on the orchestrator. */
export const quote = (word: string) => `'${word.replaceAll("'", "'\\''")}'`;

function run(file: string, args: string[], timeout: number, maxBuffer = 4_194_304): Promise<Outcome> {
	return new Promise((resolve) => {
		const child = execFile(
			file,
			args,
			{ timeout, killSignal: "SIGKILL", maxBuffer, env: ENV },
			(error, stdout, stderr) =>
				resolve({ code: error ? (typeof error.code === "number" ? error.code : undefined) : 0, stdout, stderr }),
		);
		child.stdin?.end();
	});
}

const KEY = /^(ssh-ed25519|ecdsa-sha2-nistp(?:256|384|521)|ssh-rsa) [A-Za-z0-9+/]+={0,2}$/;
const ORDER = ["ssh-ed25519", "ecdsa", "ssh-rsa"];
/** The host key the address presents now, the strongest type first. Unauthenticated: a person compares it. */
export async function scanHost({ host, port }: Address): Promise<string | undefined> {
	const { stdout } = await run(
		"ssh-keyscan",
		["-T", "8", "-p", String(port), "-t", "ed25519,ecdsa,rsa", host],
		15_000,
	);
	const keys = stdout
		.split("\n")
		.filter((line) => !line.startsWith("#"))
		.map((line) => line.trim().split(/\s+/).slice(1, 3).join(" "))
		.filter((key) => KEY.test(key));
	return ORDER.flatMap((type) => keys.filter((key) => key.startsWith(type)))[0];
}

/** Whether the server user already trusts `key` for this address: a hint for the person, never trust by itself. */
export async function isKnown({ host, port }: Address, key: string) {
	const name = port === 22 ? host : `[${host}]:${port}`;
	const { stdout } = await run("ssh-keygen", ["-F", name, "-f", join(homedir(), ".ssh", "known_hosts")], 5_000);
	return stdout
		.split("\n")
		.some((line) => !line.startsWith("#") && line.trim().split(/\s+/).slice(1, 3).join(" ") === key);
}

/** The ssh call for `words` on the orchestrator, its key and pinned host key in a private folder until `clean`. */
async function prepare(to: Pinned, privateKey: Uint8Array, program: string, words: string[]) {
	const dir = await mkdtemp(join(tmpdir(), "pi-noca-")); // 0700
	const clean = () => rm(dir, { recursive: true, force: true });
	try {
		const key = join(dir, "key");
		const known = join(dir, "known_hosts");
		await writeFile(key, privateKey, { mode: 0o600, flag: "wx" });
		await writeFile(known, `${HOST} ${to.hostKey}\n`, { mode: 0o600, flag: "wx" });
		const options = [
			"BatchMode=yes",
			"StrictHostKeyChecking=yes",
			`HostKeyAlias=${HOST}`,
			`UserKnownHostsFile="${known}"`,
			"GlobalKnownHostsFile=/dev/null",
			"UpdateHostKeys=no",
			"IdentitiesOnly=yes",
			"IdentityAgent=none",
			"PreferredAuthentications=publickey",
			"ForwardAgent=no",
			"ClearAllForwardings=yes",
			"ConnectTimeout=10",
			"ServerAliveInterval=15",
		].flatMap((option) => ["-o", option]);
		const command = [program, ...words.map(quote)].join(" ");
		const { host, port, user } = to.address;
		const args = [
			"-F",
			"/dev/null",
			"-T",
			...options,
			"-i",
			key,
			"-p",
			String(port),
			"-l",
			user,
			"--",
			host,
			command,
		];
		return { args, clean };
	} catch (error) {
		await clean();
		throw error;
	}
}

/** Runs the official NOCA CLI on the orchestrator. `args` are words, never a command line. */
export async function runNoca(
	to: Pinned,
	privateKey: Uint8Array,
	args: string[],
	timeout: number,
	program?: "python3",
): Promise<Outcome> {
	const call = await prepare(to, privateKey, program ?? "~/.local/bin/noca", args);
	try {
		return await run("ssh", ["-n", ...call.args], timeout);
	} finally {
		await call.clean();
	}
}

/** A byte pipe from the orchestrator to `host`:`port`, over the target's own connection. */
export async function pipeOver(
	to: Pinned,
	privateKey: Uint8Array,
	host: string,
	port: number,
	on: PipeEvents,
): Promise<Pipe> {
	const call = await prepare(to, privateKey, "nc", [host, String(port)]);
	let cleaned: Promise<void> | undefined;
	const clean = () => {
		cleaned ??= call.clean().catch(() => undefined);
		return cleaned;
	};
	let ended = false;
	const end = () => {
		void clean();
		if (ended) return;
		ended = true;
		on.end();
	};
	try {
		const child = spawn("ssh", call.args, { env: ENV, stdio: ["pipe", "pipe", "ignore"] });
		child.stdout.once("data", () => void clean()); // signed in: the files are not needed any more
		child.stdout.on("data", (bytes: Buffer) => on.data(bytes));
		child.stdin.on("error", end);
		child.once("error", end);
		child.once("close", end);
		return {
			write: (bytes) => void child.stdin.write(bytes),
			// Flush queued input and send EOF. Some nc versions keep reading the VM until forced closed.
			endInput: () => void child.stdin.end(),
			close: () => {
				if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
			},
		};
	} catch (error) {
		await clean();
		throw error;
	}
}

/** What went wrong with the connection itself; `undefined`: ssh worked and NOCA answered or failed by itself. */
export function sshProblem({ code, stderr }: Outcome) {
	if (code === 0) return undefined;
	if (code === 127) return "noNoca" as const;
	if (code !== 255 && code !== undefined) return undefined;
	if (/Host key verification failed|IDENTIFICATION HAS CHANGED/i.test(stderr)) return "hostKeyChanged" as const;
	if (/Permission denied/i.test(stderr)) return "refused" as const;
	return "unreachable" as const;
}
