import { Button, EmptyState, Stack } from "@earendil-works/elanor-react";
import { compareNames, type IdOf, idOf, type SessionId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	NotAvailable,
	PickRow,
	RowList,
	RowNote,
	useHeldEach,
	useMessages,
	useThings,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { useSessionSide, WorkingMark } from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import { hostLabel, Target } from "./contract.ts";
import { messages } from "./messages.ts";
import { paneMessages } from "./pane-messages.ts";
import { Screen } from "./screen.tsx";
import styles from "./target.module.css";
import { type CardHeld, TaskCard } from "./tasks.tsx";

type Entry = { thing: IdOf<typeof Target>; name: string };

export function Progress() {
	const { t } = useMessages(messages);
	return (
		<output aria-label={t("loading")}>
			<WorkingMark working />
		</output>
	);
}

/** A session's visible targets, including inherited ones. Neither the route nor the target stores the pick. */
export function SessionDesktop({ session }: { session: SessionId }) {
	const list = useThings(session, { kind: Target });
	if (list.kind === "loading") return <Progress />;
	if (list.kind === "failed") return <ErrorLine text={list.error} />;
	if (list.kind !== "ready") return <NotAvailable />;
	const targets = [...list.rows].sort(compareNames).flatMap((row) => {
		const thing = idOf(Target, row);
		return thing && !row.hidden && row.ticks.includes("read") ? [{ thing, name: row.name }] : [];
	});
	return (
		<div className={styles.pane} data-noca-session="">
			<div className={styles.page}>
				<div className={styles.layout}>
					<Picker key={session} session={session} targets={targets} />
				</div>
			</div>
		</div>
	);
}

function Picker({ session, targets }: { session: SessionId; targets: Entry[] }) {
	const { t } = useMessages(messages);
	const { t: pane } = useMessages(paneMessages);
	const machines = useMachines(session);
	const side = useSessionSide();
	const holds = useHeldEach(
		Target.contract,
		targets.map(({ thing }) => ({ workspace: session, thing })),
		["name", "profile", "connection"],
	);
	// Never silently move to another desktop, even if the previous one disappears and only one remains.
	const [selected, pick] = useState<string>(targets.length === 1 ? targets[0]!.thing : "");
	if (!targets.length && !selected)
		return (
			<EmptyState.Root>
				<EmptyState.Body>
					<EmptyState.Copy>
						<EmptyState.Title level={2}>{pane("empty")}</EmptyState.Title>
						<EmptyState.Description>{pane("add")}</EmptyState.Description>
					</EmptyState.Copy>
				</EmptyState.Body>
			</EmptyState.Root>
		);
	if (machines.kind === "loading") return <Progress />;
	if (machines.kind === "failed") return <ErrorLine text={machines.error} />;
	if (machines.kind !== "ready") return <NotAvailable />;
	const options = targets.map(({ thing, name: listed }, index) => {
		const hold = holds[index]!;
		const data = hold.kind === "ready" ? hold.held.data : undefined;
		const name = data?.name ?? listed;
		const machine = machines.rows.find((row) => row.machine === data?.profile?.machine);
		const host = data?.connection ? hostLabel(data.connection.address) : (machine?.name ?? t("unavailable"));
		const system = data?.profile?.desktop?.system ?? t("unknownSystem");
		// The number also distinguishes aliases with the same name, machine and VM.
		const label = data?.profile ? `${index + 1}. ${name} · ${host} · ${data.profile.vm}` : `${index + 1}. ${name}`;
		return { value: thing, name, label, hold, host, system, access: machine?.access === "use" };
	});
	const choice = options.find((option) => option.value === selected);
	return (
		<>
			<Stack align="stretch" gap="medium" style={{ gridColumn: "1 / -1" }}>
				{(options.length > 1 || (!choice && options.length > 0)) && (
					<RowList>
						<PickRow
							label={pane("desktop")}
							options={options}
							value={choice?.value ?? ""}
							placeholder={pane("choose")}
							onPick={pick}
						/>
					</RowList>
				)}
				{choice?.hold.kind === "ready" && (
					<header className={styles.header}>
						<div className={styles.names} data-selectable="">
							<h2 className={styles.name}>{choice.name}</h2>
							<p className={styles.where}>
								{choice.host} · {choice.system}
							</p>
						</div>
						{side && (
							<Button hierarchy="tertiary" onClick={() => side.open(choice.value)}>
								{pane("open")}
							</Button>
						)}
					</header>
				)}
			</Stack>
			{!choice ? (
				selected && <RowNote>{pane("removed")}</RowNote>
			) : choice.hold.kind === "loading" ? (
				<Progress />
			) : choice.hold.kind === "failed" ? (
				<ErrorLine text={choice.hold.error} />
			) : choice.hold.kind !== "ready" ? (
				<NotAvailable />
			) : (
				<Selected key={choice.value} held={choice.hold.held} machine={choice} />
			)}
		</>
	);
}

/** Keyed by target: switching unmounts the viewer, not the server's task. Only the panel does stale-task refreshes. */
function Selected({ held, machine }: { held: CardHeld; machine: { host: string; system: string; access: boolean } }) {
	const { t } = useMessages(messages);
	const { t: pane } = useMessages(paneMessages);
	const { name, profile, connection } = held.data;
	const reachable = connection ? connection.tested : machine.access;
	const use = held.can.use;
	const run = useWatch(reachable ? use?.run : undefined);
	if (!profile) return <NotAvailable />;
	const current = [name, machine.host, machine.system, profile.sandbox].join(" · ");
	return (
		<>
			{!use ? (
				<RowNote>{pane("denied")}</RowNote>
			) : !reachable ? (
				<RowNote>{t(connection ? "unfinished" : "unavailable")}</RowNote>
			) : (
				<>
					<Screen held={held} running={run?.state === "running" && !run.question} />
					<section className={styles.tasks} aria-label={t("tasks")}>
						{run === undefined ? (
							<Progress />
						) : run === null ? (
							<RowNote>{t("noRun")}</RowNote>
						) : (
							<TaskCard
								embedded
								held={held}
								use={use}
								run={run}
								desktop={run.label === current ? undefined : run.label}
							/>
						)}
					</section>
				</>
			)}
			<details className={styles.timing}>
				<summary>{pane("details")}</summary>
				<RowList>
					<ValueRow
						label={t("sandbox")}
						value={`${profile.sandbox} · ${profile.runtime === "codex" ? "Codex" : "Native"}`}
					/>
					<ValueRow label={t("vm")} value={profile.vm} />
				</RowList>
			</details>
		</>
	);
}
