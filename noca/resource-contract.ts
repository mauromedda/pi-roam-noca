// A separate human-only admission. No target, SSH settings, command strings or agent tools.
import {
	arr,
	int,
	method,
	obj,
	oneOf,
	opt,
	Server,
	type Static,
	str,
	union,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { identifier, sandboxName } from "./contract.ts";
import { nocaPlugin } from "./plugin.ts";

const sandbox = str({ pattern: sandboxName.source });
const vm = str({ pattern: identifier.source });
const Action = union([
	obj({ kind: oneOf("create"), sandbox }),
	obj({ kind: oneOf("prepare") }),
	obj({ kind: oneOf("link", "unlink"), sandbox, vm }),
]);
export type Action = Static<typeof Action>;
const Inventory = obj({
	at: int(),
	gateway: str(),
	sandboxes: arr(obj({ id: sandbox, runtime: oneOf("native", "codex"), vm: opt(vm) })),
	desktops: arr(obj({ id: vm, kind: oneOf("multipass", "byovm", "local"), sandbox: opt(sandbox) })),
});
export type Inventory = Static<typeof Inventory>;
const Job = obj({
	action: Action,
	started: int(),
	state: oneOf("running", "blocked", "verified", "unknown", "inspected"),
	created: opt(vm),
});
export type Job = Static<typeof Job>;
const stamp = str({ pattern: "^[a-f0-9]{32}$" });
const Reading = obj({ inventory: opt(Inventory), job: opt(Job), stamp: opt(stamp) });
export type Reading = Static<typeof Reading>;
export const Resources = nocaPlugin.remote("resources", {
	version: 1,
	params: { workspace: WorkspaceId, machine: MachineId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		inventory: method(obj({}), Reading),
		preview: method(obj({ stamp, action: Action }), obj({ stamp, action: Action })),
		confirm: method(obj({ stamp }), Job),
		// A separate human decision after private inspection. It never issues a change.
		inspected: method(obj({ stamp }), Job),
	},
});
