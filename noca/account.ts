import {
	bool,
	type Context,
	type Ctx,
	type IdOf,
	type Implementation,
	invalid,
	nul,
	obj,
	type PiRoamPrincipal,
	type Self,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { Address, type Check, Target } from "./contract.ts";
import { messages } from "./messages.ts";
import { nocaPlugin } from "./plugin.ts";
import { unfinished } from "./reach.ts";
import type { Screens } from "./screens.ts";
import { fingerprint, isKnown, makeKey, runNoca, scanHost, sshProblem } from "./ssh.ts";

/** The target's own connection. The private key is in Pi's vault under `token`; `hostKey` is the pinned key itself. */
const Kept = obj({
	address: Address,
	publicKey: str(),
	token: str(),
	hostKey: union([str(), nul()]),
	tested: bool(),
});
export const Connections = nocaPlugin.thingValue(Target, "connection", {
	version: 1,
	schema: union([Kept, nul()]),
	empty: null,
});

type Methods = Pick<
	Implementation<typeof Target.contract, Ctx<PiRoamPrincipal>>,
	"connection" | "setConnection" | "removeConnection" | "replaceKey" | "trustHost" | "checkConnection"
>;

/** A dedicated SSH connection. All key flows take turns with task and infrastructure changes. */
export function account(
	self: Self<PiRoamPrincipal>,
	thing: IdOf<typeof Target>,
	connection: ReturnType<typeof Connections.at>,
	screens: Screens,
	inTurn: <T>(work: () => Promise<T>) => Promise<T>,
	mayMove: () => void,
	changedAccount: (ctx: Ctx<PiRoamPrincipal>) => Promise<void>,
): Methods {
	const secrets = self.get(Secrets, {});
	const changeConnection: typeof connection.update = async (change, ctx) => {
		await connection.update(change, ctx);
		screens.drop(thing);
		return null;
	};
	/** Keeps a new private key in the vault for `keep`; one that `keep` couldn't record leaves the vault again. */
	async function withNewKey(ctx: Context, keep: (made: { publicKey: string; token: string }) => Promise<unknown>) {
		const { privateKey, publicKey } = makeKey("pi-roam-noca");
		let token = "";
		try {
			token = await secrets.put({ thing, value: privateKey }, ctx);
			await keep({ publicKey, token });
		} catch (error) {
			if (token) await secrets.remove({ thing, token }, ctx).catch(() => undefined);
			throw error;
		} finally {
			privateKey.fill(0);
		}
	}

	return {
		connection: () =>
			self.derive([connection.value], ([own]) =>
				own === null
					? null
					: {
							address: own.address,
							publicKey: own.publicKey,
							keyFingerprint: fingerprint(own.publicKey),
							hostKey: own.hostKey === null ? null : fingerprint(own.hostKey),
							tested: own.tested,
						},
			),
		setConnection: ({ address }, ctx) =>
			inTurn(async () => {
				const before = connection.value.value?.address;
				if (before && before.host === address.host && before.port === address.port && before.user === address.user)
					return {};
				mayMove();
				if (before) {
					// The same key; a new place needs its host key trusted again, any change a new test.
					await changeConnection((own) => {
						if (own === null) throw unfinished();
						const moved = own.address.host !== address.host || own.address.port !== address.port;
						return { ...own, address, hostKey: moved ? null : own.hostKey, tested: false };
					}, ctx);
				} else
					await withNewKey(ctx, (made) =>
						changeConnection((own) => {
							if (own !== null) throw unfinished(); // someone else made one meanwhile: theirs stays
							return { address, ...made, hostKey: null, tested: false };
						}, ctx),
					);
				await changedAccount(ctx);
				return {};
			}),
		replaceKey: (_args, ctx) =>
			inTurn(async () => {
				if (!connection.value.value) throw unfinished();
				let old = "";
				await withNewKey(ctx, (made) =>
					changeConnection((own) => {
						if (own === null) throw unfinished();
						old = own.token;
						return { ...own, ...made, tested: false };
					}, ctx),
				);
				await secrets.remove({ thing, token: old }, ctx);
				return {};
			}),
		trustHost: ({ fingerprint: expected }, ctx) =>
			inTurn(async () => {
				const own = connection.value.value;
				if (!own) throw unfinished();
				// Read again and compare with what the person saw: only that key is ever kept.
				const key = await scanHost(own.address);
				if (!key || fingerprint(key) !== expected)
					throw invalid("args", "The host presented another key", {
						message: messages.message("hostKeyChanged"),
					});
				await changeConnection((now) => {
					if (now === null || now.address.host !== own.address.host || now.address.port !== own.address.port)
						throw unfinished();
					return { ...now, hostKey: key, tested: false };
				}, ctx);
				return {};
			}),
		checkConnection: (_args, ctx) =>
			inTurn(async (): Promise<Check> => {
				const own = connection.value.value;
				if (!own) throw unfinished();
				const { hostKey } = own;
				if (hostKey === null) {
					const key = await scanHost(own.address);
					if (!key) return { state: "unreachable" };
					return { state: "newHostKey", fingerprint: fingerprint(key), known: await isKnown(own.address, key) };
				}
				const result = await withSecret(
					secrets,
					{ thing, token: own.token },
					(key) => runNoca({ ...own, hostKey }, key, ["version"], 30_000),
					ctx,
				);
				const answered = result.code === 0 && /^noca \d/.test(result.stdout);
				const state = sshProblem(result) ?? (answered ? "ready" : "noNoca");
				await changeConnection((now) => {
					// A change made during the test needs a test of its own: never answer "ready" for it.
					const same = now?.token === own.token && now.hostKey === hostKey;
					if (!same || JSON.stringify(now.address) !== JSON.stringify(own.address)) throw unfinished();
					return { ...now, tested: state === "ready" };
				}, ctx);
				if (state !== "hostKeyChanged") return { state };
				const now = await scanHost(own.address); // what to compare before a person trusts the new one
				return now ? { state, fingerprint: fingerprint(now), known: await isKnown(own.address, now) } : { state };
			}),
		removeConnection: (_args, ctx) =>
			inTurn(async () => {
				if (connection.value.value) {
					mayMove();
					await changeConnection(() => null, ctx);
					await changedAccount(ctx);
				}
				await secrets.keepOnly({ thing, tokens: [] }, ctx); // also one an interrupted change left
				return {};
			}),
	};
}
