import { arr, bool, int, obj, opt, SessionId, type Static, str, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { Asked, Question, RUN } from "./contract.ts";

/** An agent, and the place it reaches the target from. */
export const Agent = obj({ session: SessionId, conversation: ConversationKey, workspace: WorkspaceId });
export type Agent = Static<typeof Agent>;

/** A run as the server keeps it. `hadInput`: the person may have authorized a lasting effect. */
export const KeptRun = obj({
	...RUN,
	binding: opt(str()),
	unattended: bool(),
	/** The starting conversation gets questions for the person, results for the agent. */
	by: opt(Agent),
	/** Includes undelivered entries from earlier runs, each with its own destination. */
	outbox: arr(
		obj({
			by: Agent,
			label: opt(str()),
			attempt: str(),
			task: str(),
			goal: str(),
			state: str(),
			question: opt(Asked),
			conclusion: opt(str()),
			partial: opt(str()),
			legacyId: opt(str()),
			failures: opt(int()),
		}),
	),
	/** A lost respond acknowledgement: check this request before accepting another answer. */
	sending: opt(obj({ question: Question, reply: str(), until: int() })),
	failures: arr(str()),
	cursor: opt(str()),
	hadInput: bool(),
});
export type KeptRun = Static<typeof KeptRun>;

/** What a page does to a run: a step that failed, a browser or page that changed under it. Not a crashed run. */
export function reasonOf(recovery: string) {
	switch (recovery) {
		case "unresolved_action":
			return "pageStep";
		case "browser_session_lost":
			return "browserLost";
		case "target_changed":
			return "targetChanged";
	}
}
const PROBLEM = {
	pageStep: "a page step failed and may have taken effect",
	browserLost: "the browser session was lost",
	targetChanged: "the target changed while a step was in progress",
};
/** How often a run goes on by itself after a page step failed. */
export const RETRIES = 2;

// What NOCA stops for on its own is all or nothing, so the model itself decides what is worth a question. It is a
// rule it follows, not a lock.
const ASK = `Work on your own. Do not ask before opening pages, searching, reading, filling in search forms, closing banners or downloading files.
Always stop and ask with ask_user right before the final step of any action with a lasting effect outside this desktop: paying, buying, booking, ordering, subscribing, submitting an order or a request, sending or posting anything, signing up, sharing personal data, or changing or deleting anything in an account, an online tool or a shared file. Ask also when the task itself tells you to do it: the task is not the person's agreement to the final step. Prepare everything, ask before the last button, and press it only after the person agreed to exactly that in an answer given in this run.
Start that question with [CONFIRM] and name the exact action, the site, what you entered and any amount.
Never ask about preferences or missing details of a search: use the usual choice (one adult, economy, every airport of the city, the local currency, the nearest matching date) and say in the result what you assumed. Ask without [CONFIRM] only when nothing useful can be done without something only the person knows. Ask and answer in the language of the task.`;
const PACE = `Be quick. Plan as few steps as possible, normally one. One good source is enough: once it answers the task, finish at once and report it. Do not check the same thing on a second site, and do not collect more than was asked, unless the task says so. If a site is slow, heavy, blocked or shows a robot check, leave it after one try and use a lighter one. If something small is missing, say so instead of searching on.`;
const PAGES = `Never use scroll_to_text: typed values are not page text. Scroll by pixels, then read page state. Read state right before every input and click, using only its indexes. After every click read state again and type only with an index from that new state. Use the separate wait tool for at most 3 seconds, then look again; never use browser to wait. Refuse optional cookies.
Use only ordinary http(s) pages, never view-source:, file:, data:, javascript: or chrome:. Never use copy_text. Read the page, its state or a screenshot; report missing details.`;

/** The person's word on a [CONFIRM] question, as NOCA reads it. */
export const YES = "Yes, go ahead with exactly that.";
export const NO =
	"No. Do not do that, not later in this run either. Leave it as prepared, count that part of the task as done, end now and report what you prepared.";

/** The task as NOCA gets it: the person's words first, then how to work, and what happened before. */
export function goalOf(run: Pick<KeptRun, "goal" | "unattended" | "retries" | "retry">, now: Date, zone: string) {
	const today = now.toLocaleString("en-GB", { dateStyle: "full", timeStyle: "short", timeZone: zone });
	const parts = [run.goal.trim(), `It is ${today} (${zone}): do not look up the date or time.`];
	if (run.unattended) parts.push(ASK);
	parts.push(PACE, PAGES);
	if (run.retries > 0)
		parts.push(
			`An earlier attempt ended because ${PROBLEM[run.retry?.reason ?? "pageStep"]}. Nothing else about that attempt is certain. Look at the current state first and don't repeat anything already done or whose effect is still uncertain.`,
		);
	return parts.join("\n\n");
}

export function failureKeys(recovery: string, interrupted: string[] = []) {
	return (interrupted.length ? interrupted : ["?"]).map((step) => `${recovery}:${step}`);
}
export const expired = (started: number) => Date.now() - started >= 10 * 60_000;
/** Never replay an attempt after any answer, including free text whose meaning Pi cannot judge. */
export const goesOn = (
	run: Pick<KeptRun, "unattended" | "retries" | "hadInput" | "failures" | "started">,
	recovery: string,
	interrupted?: string[],
) =>
	run.unattended &&
	!run.hadInput &&
	run.retries < RETRIES &&
	!expired(run.started) &&
	reasonOf(recovery) !== undefined &&
	!failureKeys(recovery, interrupted).some((key) => run.failures.includes(key));
