import {
	admin,
	agentTool,
	arr,
	bool,
	editor,
	type IdOf,
	int,
	method,
	nul,
	obj,
	oneOf,
	opt,
	participant,
	Server,
	Session,
	SessionId,
	type Static,
	str,
	union,
	viewer,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { nocaPlugin } from "./plugin.ts";

export const sandboxName = /^[a-z0-9](?:[a-z0-9-]{0,17}[a-z0-9])?$/;
export const identifier = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
/** Only the server derives these fields from the VM record. */
export const Desktop = obj({ created: str(), system: oneOf("Ubuntu", "Linux", "Windows", "macOS", "?"), live: bool() });
export type Desktop = Static<typeof Desktop>;
const Choice = obj({
	name: str(),
	vm: str(),
	sandbox: str(),
	runtime: oneOf("native", "codex", ""),
	state: str(),
	desktop: opt(Desktop),
	reason: opt(oneOf("unlinked", "notReady", "lite", "unverified", "unsupported", "added")),
});
export type Choice = Static<typeof Choice>;
export const Discovery = nocaPlugin.remote("discovery", {
	version: 1,
	params: { workspace: WorkspaceId, machine: MachineId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { find: method(obj({}), obj({ rows: arr(Choice), install: opt(oneOf("Linux", "Mac", "Windows")) })) },
});
const Pair = {
	machine: MachineId,
	runtime: oneOf("native", "codex"),
	sandbox: str({ pattern: sandboxName.source }),
	vm: str({ pattern: identifier.source }),
	agentStart: bool(),
};
// A pick carries the timestamp for comparison, never a system or permission to view.
export const Selection = obj({ ...Pair, picked: opt(str({ min: 1 })) });
export type Selection = Static<typeof Selection>;
export const Profile = obj({ ...Pair, desktop: opt(Desktop) });
export type Profile = Static<typeof Profile>;
export const Stored = union([Profile, nul()]);
export const TaskId = str({ pattern: identifier.source });
export const Query = str({ min: 1, max: 4096, pattern: "^[^\\x00]*[^\\s\\x00][^\\x00]*$" });
/**
 * What NOCA asks the person. `confirm`: before something with a lasting effect. `answer`: something only they know.
 * `steps`: each step to approve, where the target asks before every one.
 */
export const Question = obj({
	id: TaskId,
	/** NOCA's own task that asks: an answer is for exactly this one, never for a later attempt. */
	task: TaskId,
	/** Which presentation of this request the person is answering. Changes if reopened. */
	asked: int(),
	/** After an uncertain answer, NOCA still showed this request as pending. */
	lost: opt(bool()),
	kind: oneOf("confirm", "answer", "steps"),
	text: str(),
	steps: arr(str()),
});
export type Question = Static<typeof Question>;
/** What a conversation keeps of a question: its steps, with what they enter, stay on the target. */
export const Asked = obj({ id: TaskId, task: TaskId, text: str() });
/** Why NOCA went on under a new attempt, in the plugin's words: never NOCA's own error text. */
export const Retry = obj({ reason: oneOf("pageStep", "browserLost", "targetChanged"), at: int() });
/** Moments of a task, in order, for measuring where its time goes. */
export const Stage = obj({
	stage: oneOf("requested", "accepted", "running", "asked", "told", "answered", "resumed", "retried", "ended"),
	at: int(),
});
export type Stage = Static<typeof Stage>;
/**
 * The target's current task, followed by the server until it ends. `state`: as NOCA names it, or `unconfirmed` (its
 * start), `notReceived` (absent from the task store), `setAside` (a person ended tracking, not the task),
 * `answering` (the person's answer is on its way to NOCA), `resuming` (NOCA has it and starts again),
 * `answered` (NOCA has it but didn't go on: only then a person resumes) and `stuck` (after a failed step it didn't go
 * on from).
 */
export const RUN = {
	label: opt(str()),
	resumingSince: opt(int()),
	task: TaskId,
	/** The first of its tasks, where NOCA went on under a new one: what whoever started it knows it by. */
	first: opt(TaskId),
	goal: str(),
	state: str(),
	conclusion: opt(str()),
	/** Only a failed task: an unchecked finding from its last completed step. */
	partial: opt(str()),
	question: union([Question, nul()]),
	/** Questions of this task the person answered, each with the attempt that asked, the newest last: what an entry in a chat became. */
	answered: arr(obj({ task: TaskId, question: TaskId })),
	/** What NOCA works on now, in its own words: `2/3 Read the results`. */
	step: opt(str()),
	/** How many attempts came before this one, and why the last of them ended. */
	retries: int(),
	retry: opt(Retry),
	/** Started from the place it is looked at from: its questions belong to that conversation. */
	here: bool(),
	stages: arr(Stage),
	started: int(),
	at: int(),
};
export const Run = obj(RUN);
export type Run = Static<typeof Run>;
/** How long to keep checking an uncertain start before accepting absence or letting a person set it aside. */
export const START_CHECK_MS = 300_000;
/** States NOCA works in: worth another look. */
export const WORKING = new Set(["submitted", "starting", "running", "pause_requested"]);
export const Report = obj({
	label: opt(str()),
	state: str(),
	details: str(),
	goal: opt(str()),
	step: opt(str()),
	conclusion: opt(str()),
	partial: opt(str()),
	question: opt(Question),
	stages: opt(arr(Stage)),
});
export type Report = Static<typeof Report>;
export const Reply = str({ min: 1, max: 4000, pattern: "^[^\\x00]*[^\\s\\x00][^\\x00]*$" });
/** The orchestrator's address. A target with one reaches NOCA over its own SSH key instead of a Pi machine. */
export const Address = obj({
	host: str({ min: 1, max: 253, pattern: "^[A-Za-z0-9](?:[A-Za-z0-9.:_-]*[A-Za-z0-9])?$" }),
	port: int({ min: 1, max: 65535 }),
	user: str({ min: 1, max: 32, pattern: "^[A-Za-z_][A-Za-z0-9_.-]*$" }),
});
export type Address = Static<typeof Address>;
export const hostLabel = ({ user, host, port }: Address) => `${user}@${host}${port === 22 ? "" : `:${port}`}`;
/** What people see of it: never the private key. `hostKey` is the trusted fingerprint; `tested` since the last change. */
export const Connection = obj({
	address: Address,
	publicKey: str(),
	keyFingerprint: str(),
	hostKey: union([str(), nul()]),
	tested: bool(),
});
export type Connection = Static<typeof Connection>;
export const Fingerprint = str({ pattern: "^SHA256:[A-Za-z0-9+/]{43}$" });
/** `known`: the new host key is also in the Pi server user's own `~/.ssh/known_hosts`. */
export const Check = obj({
	state: oneOf("ready", "newHostKey", "hostKeyChanged", "refused", "unreachable", "noNoca"),
	fingerprint: opt(Fingerprint),
	known: opt(bool()),
});
export type Check = Static<typeof Check>;
/** The line that lets this key in: any command as that user, but no terminal or forwarding. */
export const keyLine = (publicKey: string) => `restrict ${publicKey}`;
const Shown = obj({ task: TaskId });
export const TargetView = nocaPlugin.view("target");
/**
 * A NOCA desktop. It runs one task at a time (`run`). By default NOCA works on its own and asks only before something
 * with a lasting effect; `askEveryStep` makes it ask before each step instead. Only people answer.
 * `openScreen`: a single-use socket address, or null when NOCA has no live view; `control: false` only watches.
 */
export const Target = nocaPlugin.thing("target", {
	version: 15,
	make: { atLeast: editor, for: "people" },
	input: Selection,
	state: {
		profile: Stored,
		connection: union([Connection, nul()]),
		askEveryStep: bool(),
		run: union([Run, nul()]),
	},
	methods: {
		inspect: method(obj({}), Report),
		/** `conversation`: the agent's own. `wait`: it reads again shortly, so what it reads need not be told. */
		status: method(obj({ task: opt(TaskId), conversation: opt(ConversationKey), wait: opt(bool()) }), Report),
		start: method(obj({ query: Query, conversation: opt(ConversationKey) }), Report),
		/** Reads the current task now; goes on after a failed step as the server does by itself. */
		refresh: method(obj({}), obj({})),
		pause: method(Shown, obj({})),
		resume: method(Shown, obj({})),
		stop: method(Shown, obj({})),
		/** Stop tracking this exact unconfirmed attempt without sending anything to NOCA. */
		setAside: method(Shown, obj({})),
		/** The person's word on the open question of attempt `task`: `agree` for `confirm` and `steps`, `text` for `answer`. */
		answer: method(
			obj({ task: TaskId, question: TaskId, asked: int(), agree: opt(bool()), text: opt(Reply) }),
			obj({}),
		),
		/** The same task again, after it ended or got stuck. */
		again: method(Shown, Report),
		setAskEveryStep: method(obj({ on: bool() }), obj({})),
		openScreen: method(
			obj({ control: bool(), retryOf: opt(str({ min: 64, max: 64 })) }),
			obj({ url: union([str(), nul()]), watchId: opt(str()) }),
		),
		setConnection: method(obj({ address: Address }), obj({})),
		replaceKey: method(obj({}), obj({})),
		trustHost: method(obj({ fingerprint: Fingerprint }), obj({})),
		checkConnection: method(obj({}), Check),
		removeConnection: method(obj({}), obj({})),
	},
	ticks: {
		read: { label: messages.message("read"), atLeast: viewer, gives: ["profile", "connection", "askEveryStep"] },
		use: {
			label: messages.message("use"),
			atLeast: { people: editor, agents: participant },
			gives: ["read", "run", "inspect", "status", "start", "refresh"],
		},
		manage: {
			label: messages.message("manage"),
			atLeast: editor,
			for: "people",
			gives: ["use", "pause", "resume", "stop", "setAside", "answer", "again", "setAskEveryStep", "openScreen"],
		},
		connect: {
			label: messages.message("connect"),
			atLeast: { people: editor, agents: admin },
			gives: ["read", "setConnection", "replaceKey", "trustHost", "checkConnection", "removeConnection"],
		},
	},
});
/** Why the server closed a screen's socket. */
export const SCREEN_FORBIDDEN = 4403;
export const SCREEN_GONE = 4404;
export const SCREEN_AUTH = 4401;
export const SCREEN_UNAVAILABLE = 4503;
export const SCREEN_TRANSPORT = 4504;
export const TargetId = str<IdOf<typeof Target>>();

/** What NOCA tells the session whose agent started a task: its end, or a question only a person answers. */
const NEWS = { label: opt(str()), target: TargetId, task: TaskId, goal: str(), state: str(), conclusion: opt(str()) };
const News = obj({ ...NEWS, partial: opt(str()), question: opt(Asked) });
export type News = Static<typeof News>;
export const NocaNews = nocaPlugin.entry<News>("news");
/** Server to the session worker: place a question without sending anything to the model. */
export const QuestionDelivery = nocaPlugin.remote("questions", {
	version: 2,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		place: method(
			obj({
				conversation: ConversationKey,
				requestId: str({ min: 1, max: 200 }),
				news: obj({ ...NEWS, question: Asked }),
			}),
			oneOf("placed", "gone"),
		),
	},
});
/** The agents' tool that shows a desktop in the conversation. */
export const LIVE_TOOL = agentTool(Target.name, "live");
