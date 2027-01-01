import { announce, Button, Chip, Switch, TextArea } from "@earendil-works/elanor-react";
import type { Context } from "@earendil-works/pi-roam/v1";
import {
	ArrowUpwardIcon,
	CheckIcon,
	CloseIcon,
	ConfirmPopover,
	ErrorIcon,
	ErrorLine,
	PersonIcon,
	RefreshIcon,
	StopCircleIcon,
	TaskAltIcon,
	type ThingViewProps,
	useAction,
	useMessages,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import { WorkingMark } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactElement, useEffect, useId, useRef, useState } from "react";
import { type Question, type Run, START_CHECK_MS, type Target } from "./contract.ts";
import { handoffMessages } from "./handoff-messages.ts";
import { PauseIcon, ResumeIcon } from "./icons.tsx";
import { messages } from "./messages.ts";
import styles from "./target.module.css";

type Held = ThingViewProps<typeof Target, ["name", "profile", "connection", "askEveryStep"]>["held"];
/** What a card in a conversation reads: no more, or it draws again for nothing. */
export type CardHeld = ThingViewProps<typeof Target, ["name", "profile", "connection"]>["held"];
type Use = NonNullable<Held["can"]["use"]>;
type Act = "pause" | "resume" | "stop" | "setAside" | "again" | "refresh";

/** The server looks every few seconds; a working task nobody looked at for this long is read by the page once. */
const STALE_MS = 40_000;

/** What a state means to a person: its words, its mark, and what may be done with the task then. */
const phase = <L extends string, T extends string | undefined>(
	label: L,
	text: T,
	tone: "neutral" | "positive" | "warning" | "negative",
	icon: ReactElement,
	does: readonly Act[],
	works = false,
) => ({ label, text, tone, icon, does, works });
const starting = phase("stateSubmitted", undefined, "neutral", <WorkingMark working />, ["stop"], true);
const waiting = phase("askPending", undefined, "warning", <PersonIcon />, ["stop"]);
const PHASES = {
	moved: phase("moved", undefined, "warning", <WarningIcon />, []),
	busy: phase("occupied", "busy", "warning", <WarningIcon />, []),
	submitted: starting,
	starting,
	running: phase("stateRunning", undefined, "neutral", <WorkingMark working />, ["pause", "stop"], true),
	pause_requested: phase("statePausing", "textPausing", "neutral", <WorkingMark working />, ["stop"], true),
	paused: phase("statePaused", "textPaused", "neutral", <PauseIcon />, ["resume", "stop"]),
	interrupted: phase("stateInterrupted", "textInterrupted", "warning", <WarningIcon />, ["resume", "stop"]),
	awaiting_feedback: waiting,
	awaiting_input: waiting,
	answering: phase("stateAnswering", undefined, "neutral", <WorkingMark working />, []),
	resuming: phase("stateResuming", undefined, "neutral", <WorkingMark working />, []),
	answered: phase("stateAnswered", "textAnswered", "warning", <WarningIcon />, ["resume", "stop"]),
	stuck: phase("stateStuck", "textStuck", "warning", <WarningIcon />, ["again", "stop"]),
	unconfirmed: phase("stateNone", "textNone", "warning", <WarningIcon />, ["refresh"]),
	notReceived: phase("notReceived", undefined, "warning", <WarningIcon />, []),
	setAside: phase("stateAside", "textAside", "warning", <WarningIcon />, []),
	completed: phase("stateCompleted", undefined, "positive", <TaskAltIcon />, ["again"]),
	failed: phase("stateFailed", "textFailed", "negative", <ErrorIcon />, ["again"]),
	stopped: phase("stateStopped", "textStopped", "neutral", <StopCircleIcon />, ["again"]),
};
export const phaseOf = (state: string) =>
	Object.hasOwn(PHASES, state) ? PHASES[state as keyof typeof PHASES] : undefined;

const delayed = phase("stateDelayed", "textDelayed", "warning", <WarningIcon />, ["refresh", "stop"]);

const stalled = phase("stateStalled", "textStalled", "warning", <WarningIcon />, ["refresh", "stop"]);

function useAfter(since: number | undefined, ms: number) {
	const [late, setLate] = useState<number>();
	useEffect(() => {
		if (since === undefined) return;
		const timer = setTimeout(() => setLate(since), Math.max(0, since + ms - Date.now()));
		return () => clearTimeout(timer);
	}, [since, ms]);
	return since !== undefined && since === late;
}

/** A slow answer might have reached NOCA. Never invite the person to send it again on a timeout. */
export function useDelayedAnswer(run: Run | null | undefined) {
	const sent =
		run?.state === "resuming"
			? run.resumingSince
			: run?.state === "answering"
				? run.stages.findLast(({ stage }) => stage === "answered")?.at
				: undefined;
	if (!useAfter(sent, 90_000)) return;
	return run?.state === "resuming" ? stalled : delayed;
}

/** Only these states let the server start a different task. */
const free = (state: string) =>
	["completed", "failed", "stopped", "stuck", "moved", "busy", "notReceived", "setAside"].includes(state);

export function Tasks({ held, run, machine }: { held: Held; run: Run | null | undefined; machine: string }) {
	const { t } = useMessages(messages);
	const use = held.can.use;
	const { name, profile } = held.data;
	if (!use || !profile) return null;
	const header = [name, machine, profile.desktop?.system ?? t("unknownSystem"), profile.sandbox].join(" · ");
	const desktop = run?.label === header ? undefined : run?.label;
	return (
		<section className={styles.tasks} aria-label={t("tasks")}>
			{run?.question && (
				<Ask
					key={`${run.task}:${run.question.id}:${run.question.asked}`}
					held={held}
					desktop={desktop}
					question={run.question}
				/>
			)}
			<Composer held={held} use={use} available={!run || (free(run.state) && !run.question)} />
			{run && <TaskCard held={held} use={use} run={run} desktop={desktop} />}
		</section>
	);
}

/** Only a press on a jump button focuses the question in chat. The panel has no such button. */
export function Ask({
	held,
	question,
	entry,
	desktop,
}: {
	held: ThingViewProps<typeof Target, []>["held"];
	question: Question;
	entry?: string;
	desktop?: string;
}) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const [text, setText] = useState("");
	const card = useRef<HTMLElement>(null);
	const manage = held.can.manage;
	const { task, id, kind } = question;
	const details = useId();
	const heading = t(kind === "answer" ? "askPending" : "askConfirm");
	useEffect(() => {
		if (!entry && card.current) announce(heading, card.current);
	}, [heading, entry]);
	const send = (reply: { agree: boolean } | { text: string }) =>
		action.run((ctx) => manage?.answer({ task, question: id, asked: question.asked, ...reply }, ctx));
	return (
		<article
			ref={card}
			className={`${styles.card} ${styles.ask}`}
			data-noca-question={kind}
			data-noca-entry={entry}
			tabIndex={entry ? -1 : undefined}
			aria-label={heading}
			aria-describedby={details}
		>
			{desktop && <span className={styles.meta}>{desktop}</span>}
			<header className={styles.askHead}>
				<PersonIcon />
				<h3 className={styles.label}>{heading}</h3>
			</header>
			<div id={details} className={styles.part}>
				{question.lost && <p className={styles.say}>{t("askLost")}</p>}
				<p className={styles.words} data-selectable="">
					{question.text || (kind === "steps" ? t("askSteps") : "")}
				</p>
				{question.steps.length > 0 && (
					<ul className={styles.requests} data-selectable="">
						{question.steps.map((line, at) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: the same step may be asked for twice; the list never changes
							<li key={at}>{line}</li>
						))}
					</ul>
				)}
			</div>
			{!manage ? (
				<p className={styles.say}>{t("askOthers")}</p>
			) : action.pending ? (
				<output className={styles.say}>{t("stateAnswering")}</output>
			) : kind === "answer" ? (
				<div className={styles.reply}>
					<TextArea
						data-noca-reply=""
						aria-label={t("askReply")}
						placeholder={t("askReply")}
						rows={2}
						maxLength={4000}
						value={text}
						onValueChange={setText}
					/>
					<Button
						hierarchy="primary"
						iconStart={<ArrowUpwardIcon />}
						disabled={!text.trim()}
						onClick={() => send({ text: text.trim() })}
					>
						{t("askSend")}
					</Button>
				</div>
			) : (
				<div className={styles.actions}>
					<Button hierarchy="primary" iconStart={<CheckIcon />} onClick={() => send({ agree: true })}>
						{t("askYes")}
					</Button>
					<Button hierarchy="secondary" iconStart={<CloseIcon />} onClick={() => send({ agree: false })}>
						{t("askNo")}
					</Button>
				</div>
			)}
			<ErrorLine text={action.error} />
		</article>
	);
}

/** The prompt box: the task, how NOCA asks, and Start. */
function Composer({ held, use, available }: { held: Held; use: Use; available: boolean }) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const toggle = useAction(held);
	const [query, setQuery] = useState("");
	const note = useId();
	// Keep an unfinished draft if another person or an agent starts a task.
	if (!available) return null;
	const native = held.data.profile?.runtime === "native";
	const manager = native ? held.can.manage : undefined;
	const careful = held.data.askEveryStep;
	const start = async (ctx: Context) => {
		await use.start({ query }, ctx);
		setQuery((now) => (now === query ? "" : now)); // what was written meanwhile stays
	};
	const button = (
		<Button
			hierarchy="primary"
			iconStart={<ArrowUpwardIcon />}
			disabled={!query.trim()}
			pending={action.pending}
			onClick={native ? () => action.run(start) : undefined}
		>
			{t("start")}
		</Button>
	);
	return (
		<div className={styles.compose}>
			<div className={styles.composer}>
				<TextArea
					className={styles.prompt}
					data-noca-query=""
					aria-label={t("query")}
					aria-describedby={note}
					placeholder={t("queryHint")}
					rows={3}
					maxLength={4096}
					value={query}
					onValueChange={setQuery}
				/>
				<div className={styles.composerFoot}>
					{native && (
						<label className={styles.unattended} htmlFor={`${note}-switch`}>
							<Switch.Root
								id={`${note}-switch`}
								aria-describedby={note}
								checked={careful}
								disabled={!manager || toggle.pending}
								onCheckedChange={(on) => {
									if (manager) void toggle.run((ctx) => manager.setAskEveryStep({ on }, ctx));
								}}
							>
								<Switch.Thumb />
							</Switch.Root>
							<span>{t("askEveryStep")}</span>
						</label>
					)}
					{native ? (
						button
					) : (
						<ConfirmPopover
							trigger={button}
							title={t("start")}
							text={t("codex")}
							act={t("start")}
							onConfirm={start}
						/>
					)}
				</div>
			</div>
			<ErrorLine text={action.error ?? toggle.error} />
			<p className={styles.hint} id={note}>
				{t(!native ? "codex" : careful ? "carefulNote" : "freeNote")} {t("note")}
			</p>
		</div>
	);
}

/** The server only publishes changes. Keep time between updates, not after the task ended. */
function Elapsed({ run }: { run: Run }) {
	const { t } = useMessages(messages);
	const { started, at, state } = run;
	const over = free(state) || state === "interrupted";
	const [now, setNow] = useState(Date.now);
	const minutes = Math.floor(((over ? at : Math.max(at, now)) - started) / 60_000);
	useEffect(() => {
		if (over) return;
		const timer = setTimeout(() => setNow(Date.now()), Math.max(0, started + (minutes + 1) * 60_000 - Date.now()));
		return () => clearTimeout(timer);
	}, [over, started, minutes]);
	return (
		<span className={styles.meta}>
			{t("duration", minutes, over ? "over" : state === "running" && !run.question ? "running" : "elapsed")}
		</span>
	);
}

/**
 * The task at hand: its state in plain words, what NOCA concluded, and what may be done with it now. `embedded`: on a
 * card in a conversation, however old: it only shows, and reads nothing by itself.
 */
export function TaskCard({
	held,
	use,
	run,
	embedded,
	desktop,
	jump,
}: {
	held: CardHeld;
	use: Use;
	run: Run;
	embedded?: boolean;
	desktop?: string | undefined;
	jump?: ReactElement | undefined;
}) {
	const { t, locale } = useMessages(messages);
	const reading = useAction(held);
	const card = useRef<HTMLElement>(null);
	const { task, goal, step, retries, retry, at } = run;
	const part = step?.match(/^(\d+)\/(\d+) (.+)$/);
	const late = useDelayedAnswer(run);
	const maySetAside = useAfter(run.state === "unconfirmed" ? run.at : undefined, START_CHECK_MS);
	const now = run.question ? waiting : (late ?? phaseOf(run.state));
	const state = now ? t(now.label) : run.state;
	// The server follows a task by itself; after its restart nobody does until someone looks.
	const read = reading.overlap;
	const works =
		!!run.label && !embedded && (now?.works === true || run.state === "answering" || run.state === "resuming");
	useEffect(() => {
		if (!works) return;
		const timer = setTimeout(() => void read((ctx) => use.refresh({}, ctx)), Math.max(0, at + STALE_MS - Date.now()));
		return () => clearTimeout(timer);
	}, [works, at, read, use]);
	useEffect(() => {
		if (!embedded && !run.question && card.current) announce(state, card.current);
	}, [state, embedded, run.question]);
	return (
		<article
			ref={card}
			className={styles.card}
			data-noca-card={task}
			data-noca-state={run.state}
			aria-label={t("task")}
		>
			<header className={styles.cardHead}>
				{jump ?? (
					<Chip.Root semantic={now?.tone ?? "neutral"} variant="soft">
						<Chip.Icon className={styles.tone} data-tone={now?.tone}>
							{now?.icon}
						</Chip.Icon>
						<Chip.Label>{state}</Chip.Label>
					</Chip.Root>
				)}
				<Elapsed run={run} />
			</header>
			{(desktop || !run.label) && <span className={styles.meta}>{desktop ?? t("legacy")}</span>}
			<p className={styles.words} data-selectable="">
				{goal}
			</p>
			{step && now?.works ? (
				<p className={styles.say} data-noca-step="">
					{part ? t("step", part[1]!, part[2]!, part[3]!) : step}
				</p>
			) : (
				now?.text && !(run.state === "failed" && run.conclusion) && <p className={styles.say}>{t(now.text)}</p>
			)}
			{retries > 0 && (
				<p className={styles.say}>
					{t("attempt", retries + 1)}
					{retry && (
						<>
							{" "}
							·{" "}
							<time>
								{new Date(retry.at).toLocaleString(locale, { dateStyle: "short", timeStyle: "medium" })}
							</time>{" "}
							· {t(retry.reason)}
						</>
					)}
				</p>
			)}
			<Result run={run} heading />
			<TaskActions
				key={run.task}
				task={maySetAside ? run.task : (run.first ?? run.task)}
				held={held}
				does={
					maySetAside
						? ["refresh", "setAside"]
						: run.label
							? (now?.does ?? ["refresh", "stop"])
							: free(run.state) && run.state !== "stuck"
								? []
								: ["stop"]
				}
				codex={held.data.profile?.runtime === "codex"}
				check={!!late}
			/>
			<ErrorLine text={reading.error} />
			<details className={styles.timing}>
				<summary>{t("timing")}</summary>
				<p className={styles.id}>
					{t("taskId")} <code data-selectable="">{task}</code>
				</p>
				<ol>
					{run.stages.map(({ stage, at }, i) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: ordered history of the task
						<li key={i}>
							<span>{t(stage)}</span>
							<time>{new Date(at).toLocaleTimeString(locale)}</time>
						</li>
					))}
				</ol>
			</details>
		</article>
	);
}

/** The last step of a failed task is not a checked result. Render both as plain desktop text. */
export function Result({ run, heading }: { run: Pick<Run, "state" | "conclusion" | "partial">; heading?: boolean }) {
	const { t } = useMessages(messages);
	const { state, conclusion, partial } = run;
	const failed = state === "failed";
	return (
		<>
			{conclusion && (
				<div className={styles.part}>
					{heading && !failed && <h4 className={styles.label}>{t("result")}</h4>}
					<p className={styles.words} data-noca-result="" data-selectable="">
						{failed ? t("explainFailure", conclusion) : conclusion}
					</p>
				</div>
			)}
			{failed && partial && (
				<div className={styles.part}>
					<h4 className={styles.label}>{t("partialNotice")}</h4>
					<p className={styles.words} data-selectable="">
						{partial}
					</p>
				</div>
			)}
		</>
	);
}

/** The same actions and confirmations in the panel, live cards and a question whose answer is uncertain. */
export function TaskActions({
	task,
	held,
	does,
	codex,
	check,
}: {
	held: ThingViewProps<typeof Target, []>["held"];
	does: readonly Act[];
	task: string;
	codex?: boolean;
	check?: boolean;
}) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const manage = held.can.manage;
	const use = held.can.use;
	const { t: handoff } = useMessages(handoffMessages);
	const calls: Record<Act, ((ctx: Context) => Promise<unknown>) | undefined> = {
		pause: codex ? undefined : manage && ((ctx) => manage.pause({ task }, ctx)),
		resume: manage && ((ctx) => manage.resume({ task }, ctx)),
		stop: manage && ((ctx) => manage.stop({ task }, ctx)),
		setAside: manage && ((ctx) => manage.setAside({ task }, ctx)),
		again: manage && ((ctx) => manage.again({ task }, ctx)),
		refresh: use && ((ctx) => use.refresh({}, ctx)),
	};
	const icons: Record<Act, ReactElement> = {
		pause: <PauseIcon />,
		resume: <ResumeIcon />,
		stop: <StopCircleIcon />,
		setAside: <CloseIcon />,
		again: <RefreshIcon />,
		refresh: <RefreshIcon />,
	};
	const act = (kind: Act) => {
		const call = calls[kind];
		if (!call) return null;
		const confirm =
			kind === "setAside"
				? "confirmAside"
				: kind === "stop"
					? "confirm"
					: codex && kind !== "refresh"
						? "codex"
						: undefined;
		const button = (
			<Button
				key={kind}
				hierarchy="secondary"
				semantic={kind === "stop" ? "negative" : undefined}
				iconStart={icons[kind]}
				disabled={action.pending}
				onClick={confirm ? undefined : () => action.run(call)}
			>
				{t(kind === "refresh" && check ? "checkAgain" : kind)}
			</Button>
		);
		if (!confirm) return button;
		return (
			<ConfirmPopover
				key={kind}
				trigger={button}
				title={t(kind)}
				text={t(confirm)}
				act={t(kind)}
				onConfirm={async (ctx) => {
					await call(ctx);
				}}
			/>
		);
	};
	return (
		<>
			{manage && does.includes("resume") && !codex && <p className={styles.meta}>{handoff("pausedNote")}</p>}
			<div className={styles.actions}>{does.map(act)}</div>
			<ErrorLine text={action.error} />
		</>
	);
}
