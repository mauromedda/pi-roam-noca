import { announce, Chip } from "@earendil-works/elanor-react";
import { type IdOf, idOf, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	ChevronRightIcon,
	ErrorLine,
	PersonIcon,
	useHeldEach,
	useLinks,
	useMessages,
	useThing,
	useThings,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import {
	type ComposerButtonProps,
	type EntryRendererProps,
	type ItemCall,
	ThingItem,
	useSessionSide,
	WorkingMark,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef } from "react";
import { hostLabel, type News, type Question, Target } from "./contract.ts";
import { messages } from "./messages.ts";
import { Screen } from "./screen.tsx";
import styles from "./target.module.css";
import { Ask, type CardHeld, phaseOf, TaskActions, TaskCard, useDelayedAnswer } from "./tasks.tsx";

type TargetId = IdOf<typeof Target>;
type Place = { session: SessionId; target: TargetId };
type Conversation = { session: SessionId; conversation: ConversationKey };

/** A session may show two conversations at once. Only jump within the one the person pressed in. */
const entryKey = (session: SessionId, conversation: string, target: TargetId, question: Question) =>
	JSON.stringify([session, conversation, target, question.task, question.id, question.asked]);

const IDENTITY = ["name", "profile", "connection"] as const;
/** View and Take control use today's connection. A task may belong to a previous one. */
function useDesktop(session: SessionId, { name, profile, connection }: CardHeld["data"]) {
	const { t } = useMessages(messages);
	const machines = useMachines(session);
	if (!profile) return "NOCA";
	const machine = machines.kind === "ready" ? machines.rows.find((row) => row.machine === profile.machine) : undefined;
	return [
		name,
		connection ? hostLabel(connection.address) : (machine?.name ?? t("unavailable")),
		profile.desktop?.system ?? t("unknownSystem"),
		profile.sandbox,
	].join(" · ");
}

function Jump({
	session,
	target,
	question,
	conversation,
	desktop,
}: Place & { question: Question; conversation?: ConversationKey; desktop?: string }) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const links = useLinks();
	const button = useRef<HTMLButtonElement>(null);
	const pending = conversation !== undefined;
	const title = desktop ? `${desktop} · ${t("askPending")}` : t("askPending");
	const preview = question.text.trim().split(/\s+/, 8).join(" ").slice(0, 80);
	useEffect(() => {
		if (pending && button.current) announce(title, button.current);
	}, [pending, title]);
	function jump(from: HTMLElement) {
		// A live tool card receives the session but not the conversation: look inside its own transcript.
		const transcript = from.closest<HTMLElement>("[data-transcript]");
		const key = entryKey(session, conversation ?? transcript?.dataset.transcript ?? "", target, question);
		const entry = (transcript ?? from.ownerDocument).querySelector<HTMLElement>(
			`[data-noca-entry="${CSS.escape(key)}"]`,
		);
		if (entry) {
			entry.focus({ preventScroll: true });
			entry.scrollIntoView({ block: "start" });
		} else if (side) side.open(target);
		else links.open({ kind: "thing", workspace: session, thing: target });
	}
	return (
		<Chip.Root
			className={pending ? styles.pending : styles.jump}
			semantic="warning"
			variant="soft"
			render={
				<button
					ref={button}
					type="button"
					aria-label={pending ? `${title} · ${preview}` : undefined}
					onClick={(event) => jump(event.currentTarget)}
				/>
			}
		>
			<Chip.Icon>
				<PersonIcon />
			</Chip.Icon>
			{desktop && <span className={styles.lead}>{desktop} · </span>}
			<Chip.Label>
				{t("askPending")}
				{pending && ` · ${preview}`}
			</Chip.Label>
			<Chip.Icon>
				<ChevronRightIcon />
			</Chip.Icon>
		</Chip.Root>
	);
}

/** The composer watches the session's targets even if there is no live card. A new session holds nothing. */
export function Pending({ where: { session, conversation } }: ComposerButtonProps) {
	return session && conversation ? <Targets session={session} conversation={conversation} /> : null;
}
function Targets({ session, conversation }: Conversation) {
	const list = useThings(session, { kind: Target });
	const targets =
		list.kind === "ready"
			? list.rows.flatMap((row) => {
					const thing = idOf(Target, row);
					return thing && !row.hidden && row.ticks.includes("manage") ? [{ workspace: session, thing }] : [];
				})
			: [];
	const holds = useHeldEach(Target.contract, targets, ["run"]);
	const pending = holds.flatMap((hold, i) => {
		if (hold.kind !== "ready" || !hold.held.can.manage) return [];
		const { run } = hold.held.data;
		return run?.here && run.question ? [{ target: targets[i]!.thing, label: run.label, question: run.question }] : [];
	});
	return pending.map(({ target, label, question }) => (
		<Jump
			key={`${target}:${question.task}:${question.id}`}
			session={session}
			conversation={conversation}
			desktop={pending.length > 1 ? label : undefined}
			target={target}
			question={question}
		/>
	));
}

/** The desktop a `live` call shows: a question here is only a way to the one place to answer it. */
export function LiveCard({ call }: { call: ItemCall }) {
	const { t } = useMessages(messages);
	// Running scripts have final arguments but no subject yet. Once settled only the saved subject is authoritative.
	const target =
		call.subject === undefined && call.args.kind === "object" ? call.args.value.target : call.subject?.target;
	const hold = useThing(Target, call.session, typeof target === "string" ? (target as TargetId) : undefined, IDENTITY);
	if (typeof target !== "string") return null;
	return (
		<div className={styles.chat} data-noca-live={target}>
			<ThingItem session={call.session} thing={target as TargetId} said={t("liveSaid")} unseen={t("liveUnseen")} />
			{hold.kind === "ready" && <Live held={hold.held} session={call.session} target={target as TargetId} />}
		</div>
	);
}
function Live({ held, session, target }: Place & { held: CardHeld }) {
	const run = useWatch(held.can.use?.run);
	const desktop = useDesktop(session, held.data);
	return (
		<>
			<span className={styles.meta}>{desktop}</span>
			<Screen held={held} running={run?.state === "running" && !run.question} embedded />
			{run && held.can.use && (
				<TaskCard
					held={held}
					use={held.can.use}
					run={run}
					desktop={run.label === desktop ? undefined : run.label}
					embedded
					jump={run.question ? <Jump session={session} target={target} question={run.question} /> : undefined}
				/>
			)}
		</>
	);
}

/** Question bodies are for readers of the target, even though a conversation keeps the question's words. */
export function NewsBody({ entry, session, conversation }: EntryRendererProps<News>) {
	const { t } = useMessages(messages);
	const { target, task, goal, state, question, conclusion } = entry.data;
	const hold = useThing(Target, session, question ? target : undefined, []);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const desktop = entry.data.label ?? "NOCA";
	const run = useWatch(held?.can.use?.run);
	const late = useDelayedAnswer(run);
	const now = phaseOf(state);
	let label = now ? t(now.label) : state;
	if (question) {
		if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
		if (hold.kind === "loading") return <WorkingMark working />;
		if (!held?.can.use) return <p className={styles.say}>{t("askUnavailable")}</p>;
		const same = run && (run.first ?? run.task) === task;
		if (
			same &&
			run.task === question.task &&
			run.question?.task === question.task &&
			run.question.id === question.id
		) {
			const key = entryKey(session, conversation, target, run.question);
			return (
				<div className={styles.chat} data-noca-news="question">
					<Ask key={key} entry={key} desktop={desktop} held={held} question={run.question} />
				</div>
			);
		}
		const answer = same && run.answered.find((a) => a.task === question.task && a.question === question.id);
		label = t(answer ? "askAnswered" : "askClosed");
		if (answer && answer === run.answered.at(-1)) {
			if (late)
				return (
					<div className={styles.chat} data-noca-news="question">
						<span className={styles.meta}>{desktop}</span>
						<p className={styles.words}>{t(late.text)}</p>
						<TaskActions key={task} task={task} held={held} does={late.does} check />
					</div>
				);
			if (run.state === "answering" || run.state === "resuming")
				label = t(run.state === "answering" ? "stateAnswering" : "stateResuming");
		}
	}
	return (
		<div className={styles.chat} data-noca-news={question ? "question" : state}>
			<div className={styles.cardHead}>
				<span className={styles.meta}>{desktop}</span>
				<Chip.Root semantic={question ? "neutral" : (now?.tone ?? "neutral")} variant="soft">
					<Chip.Label>{label}</Chip.Label>
				</Chip.Root>
			</div>
			<p className={styles.words} data-selectable="">
				{question?.text ?? goal}
			</p>
			{conclusion && (
				<p className={styles.words} data-selectable="">
					{conclusion}
				</p>
			)}
		</div>
	);
}
