import { arr, int, method, obj, oneOf, opt, Server, type Static, str, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { nocaPlugin } from "./plugin.ts";

export const controllers = { computer: 8000, browser: 8001, terminal: 8002 } as const;
export const aliases = ["noca/planning", "noca/general"] as const;
export const prompt = "Report the solid color in this image using report_color exactly once.";
export const freshFor = 120_000;

const State = oneOf("ready", "missing", "notReady", "unknown", "unreachable", "mismatch", "unverified", "unsupported");
export type State = Static<typeof State>;
const Link = oneOf("mutual", "unlinked", "mismatch", "unknown");
const Runtime = oneOf("native", "codex");
export type Runtime = Static<typeof Runtime>;
const Route = obj({
	alias: oneOf(...aliases),
	state: State,
	provider: opt(str()),
	model: opt(str()),
	origin: opt(str()),
	color: oneOf("red", "green", "blue"),
});
export type Route = Static<typeof Route>;
const Report = obj({
	at: int(),
	cli: State,
	version: opt(str()),
	gateway: State,
	gatewayName: opt(str()),
	router: State,
	routes: arr(Route),
	inventory: oneOf("ready", "unreachable", "incomplete", "unknown"),
	desktops: arr(
		obj({ id: str(), name: str(), state: State, computer: State, browser: State, terminal: State, link: Link }),
	),
	sandboxes: arr(
		obj({
			id: str(),
			runtime: opt(Runtime),
			state: State,
			image: oneOf("operatorImage", "imageSkipped", "imageRecorded", "unknown"),
			activity: oneOf("busy", "idle", "unknown"),
			link: Link,
			vm: opt(str()),
		}),
	),
	targets: arr(obj({ name: str(), sandbox: str(), vm: str(), state: State })),
	preview: opt(str()),
});
export type Report = Static<typeof Report>;
const Outcome = arr(
	obj({ alias: oneOf(...aliases), result: oneOf("passed", "failed", "unknown", "changed", "skipped") }),
);
export type Outcome = Static<typeof Outcome>;

/** Only people with target creation and machine Use; no CLI argument, URL, text or image from the page. */
export const Setup = nocaPlugin.remote(
	"setup",
	{
		version: 1,
		params: { workspace: WorkspaceId, machine: MachineId },
		hostAddress: () => Server(),
		admission: obj({}),
		methods: {
			check: method(obj({}), Report),
			testModel: method(obj({ runtime: Runtime, preview: str({ min: 36, max: 36 }) }), Outcome),
		},
	},
	{ linger: false },
);

export function testRoutes(report: Pick<Report, "routes">, runtime: Runtime) {
	return report.routes.filter((route) => runtime === "native" || route.alias === "noca/general");
}
