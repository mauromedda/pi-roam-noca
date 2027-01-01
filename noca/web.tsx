import { Button, Chip, Collapsible, Notice, Stack } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	CheckIcon,
	CheckRow,
	ComputerIcon,
	ErrorIcon,
	ErrorLine,
	ExpandLessIcon,
	ExpandMoreIcon,
	LanIcon,
	MonitoringIcon,
	NotAvailable,
	plugin,
	RowList,
	type ThingViewProps,
	thingPage,
	useAction,
	useMessages,
	useWatch,
	ValueRow,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import {
	composerPart,
	entryRenderer,
	SessionParts,
	sidePart,
	toolCard,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import { LiveCard, NewsBody, Pending } from "./chat.tsx";
import { ConnectionSection } from "./connection.tsx";
import { hostLabel, LIVE_TOOL, NocaNews, type Report, Target, TargetView } from "./contract.ts";
import { handoffMessages } from "./handoff-messages.ts";
import { NewTarget } from "./make.tsx";
import { messages } from "./messages.ts";
import { Progress, SessionDesktop } from "./pane.tsx";
import { paneMessages } from "./pane-messages.ts";
import { phoneMessages } from "./phone-messages.ts";
import { nocaPlugin } from "./plugin.ts";
import { presenceMessages } from "./presence-messages.ts";
import { resourceMessages } from "./resource-messages.ts";
import { Screen } from "./screen.tsx";
import { setupMessages } from "./setup-messages.ts";
import styles from "./target.module.css";
import { Tasks } from "./tasks.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, Target, {
		title: messages.message("title"),
		icon: ComputerIcon,
		make: { component: NewTarget },
		views: [
			{
				id: TargetView,
				title: messages.message("title"),
				area: "main",
				component: Desktop,
				read: ["name", "profile", "connection", "askEveryStep"],
				keepMounted: true,
			},
		],
	});
	toolCard(self, LIVE_TOOL, {
		describe: () => ({ kind: "tool", verb: messages.message("liveSaid") }),
		summary: (count) => ({ message: messages.message("liveSaid"), count }),
		standalone: true,
		item: LiveCard,
	});
	entryRenderer(self, NocaNews, NewsBody);
	composerPart(self, { slot: "below", part: nocaPlugin.id("pending"), component: Pending });
	self.contribute(SessionParts, [
		sidePart({
			token: plugin(nocaPlugin.name).sidePart<undefined>("desktop"),
			title: paneMessages.message("title"),
			icon: ComputerIcon,
			component: SessionDesktop,
		}),
	]);
	self.contribute(Translations, [
		...messages.translations,
		...resourceMessages.translations,
		...setupMessages.translations,
		...handoffMessages.translations,
		...paneMessages.translations,
		...phoneMessages.translations,
		...presenceMessages.translations,
	]);
});

type View = ThingViewProps<typeof Target, ["name", "profile", "connection", "askEveryStep"]>;
/** The target's page: its name and connection, the live desktop, its tasks, a check, and the technical details. */
function Desktop({ held, workspace }: View) {
	const { t } = useMessages(messages);
	const machines = useMachines(workspace);
	const run = useWatch(held.can.use?.run);
	// The details open by themselves only while the connection needs the person; their press decides from then on.
	const [opened, setOpened] = useState<boolean>();
	const p = held.data.profile;
	if (machines.kind === "loading") return <Progress />;
	if (machines.kind === "failed") return <ErrorLine text={machines.error} />;
	if (!p || machines.kind !== "ready") return <NotAvailable />;
	const machine = machines.rows.find((row) => row.machine === p.machine);
	const own = held.data.connection; // its own SSH connection replaces the machine
	const unfinished = own !== null && !own.tested;
	const details = opened ?? unfinished;
	const runtime = p.runtime === "codex" ? "Codex" : "Native";
	const chip = own
		? own.tested
			? ({ tone: "positive", icon: <CheckIcon />, label: t("chipReady") } as const)
			: ({ tone: "warning", icon: <WarningIcon />, label: t("chipUntested") } as const)
		: machine
			? ({ tone: "neutral", icon: <LanIcon />, label: machine.name } as const)
			: ({ tone: "negative", icon: <ErrorIcon />, label: t("unavailable") } as const);
	return (
		<div className={styles.pane} data-noca-pane="">
			<div className={styles.page}>
				<div className={styles.layout}>
					<header className={styles.header}>
						<span className={styles.mark}>
							<ComputerIcon />
						</span>
						<div className={styles.names}>
							<h2 className={styles.name}>{held.data.name}</h2>
							<p className={styles.where}>
								{p.sandbox} · {runtime} · {p.desktop?.system ?? t("unknownSystem")}
								{own && ` · ${hostLabel(own.address)}`}
							</p>
						</div>
						<Chip.Root data-noca-connection={chip.tone} semantic={chip.tone} variant="soft">
							<Chip.Icon className={styles.tone} data-tone={chip.tone}>
								{chip.icon}
							</Chip.Icon>
							<Chip.Label>{chip.label}</Chip.Label>
						</Chip.Root>
					</header>
					{unfinished ? (
						<Notice.Root live={false} semantic="warning">
							<Notice.Icon />
							<Notice.Title>{t("unfinished")}</Notice.Title>
						</Notice.Root>
					) : held.can.use && (own || machine?.access === "use") ? (
						<>
							{!p.desktop && <p className={styles.meta}>{t("learnSystem")}</p>}
							<Screen held={held} running={run?.state === "running" && !run.question} />
							<Tasks held={held} run={run} machine={own ? hostLabel(own.address) : chip.label} />
							<Health held={held} />
						</>
					) : (
						<NotAvailable />
					)}
					<Collapsible.Root className={styles.details} open={details} onOpenChange={setOpened}>
						<Collapsible.Trigger
							render={
								<Button hierarchy="tertiary" iconEnd={details ? <ExpandLessIcon /> : <ExpandMoreIcon />} />
							}
						>
							{t("details")}
						</Collapsible.Trigger>
						<Collapsible.Panel>
							<Stack gap="medium" align="stretch">
								<RowList>
									<ValueRow
										label={t("machine")}
										value={own ? hostLabel(own.address) : (machine?.name ?? t("unavailable"))}
									/>
									<ValueRow label={t("sandbox")} value={`${p.sandbox} · ${runtime}`} />
									<ValueRow label={t("vm")} value={p.vm} />
									{p.runtime === "native" && (
										<CheckRow label={t("agentStart")} checked={p.agentStart} disabled />
									)}
								</RowList>
								<ConnectionSection held={held} />
							</Stack>
						</Collapsible.Panel>
					</Collapsible.Root>
				</div>
			</div>
		</div>
	);
}

/** One line of a check, as the server writes it: a service, its port and whether it is ready. */
const SERVICE = /^(.+) :(\d+) · (ready|not ready)$/;

/** Check target: the sandbox's link to the VM and the VM's services, read on a press. */
function Health({ held }: Pick<View, "held">) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const [sample, show] = useState<{ data: Report; time: string }>();
	const use = held.can.use;
	if (!use) return null;
	return (
		<section className={`${styles.card} ${styles.health}`}>
			<div className={styles.cardHead}>
				<div>
					<h3 className={styles.label}>{t("health")}</h3>
					<p className={styles.meta}>{sample ? `${t("sample")} · ${sample.time}` : t("healthNone")}</p>
				</div>
				<Button
					hierarchy="secondary"
					iconStart={<MonitoringIcon />}
					pending={action.pending}
					onClick={() => {
						show(undefined);
						void action.run(async (ctx) =>
							show({ data: await use.inspect({}, ctx), time: new Date().toLocaleTimeString() }),
						);
					}}
				>
					{t("inspect")}
				</Button>
			</div>
			<ErrorLine text={action.error} />
			<output className={styles.checked} data-noca-health="" data-selectable="">
				{sample && (
					<>
						<Chip.Root variant="outline">
							<Chip.Label>
								{t("vm")} · {sample.data.state}
							</Chip.Label>
						</Chip.Root>
						<ul className={styles.services}>
							{sample.data.details.split("\n").map((line) => {
								const [, name, port, state] = SERVICE.exec(line) ?? [];
								const ready = state === "ready";
								return (
									<li key={line} data-ready={ready ? "" : undefined}>
										{name ? (
											<>
												{ready ? <CheckIcon /> : <WarningIcon />}
												<span>{name}</span>
												<span className={styles.port}>:{port}</span>
												<span className={styles.readiness}>{t(ready ? "ready" : "notReady")}</span>
											</>
										) : (
											line
										)}
									</li>
								);
							})}
						</ul>
					</>
				)}
			</output>
		</section>
	);
}
