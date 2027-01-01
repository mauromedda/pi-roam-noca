import { Button, Stack } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import {
	CheckRow,
	ConfirmPopover,
	ErrorLine,
	NotAvailable,
	RowList,
	RowNote,
	useAction,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { messages } from "./messages.ts";
import styles from "./setup.module.css";
import { controllers, freshFor, type Outcome, prompt, type Report, Setup, testRoutes } from "./setup.ts";
import { setupMessages } from "./setup-messages.ts";

const steps = {
	install: "noca-install",
	gateway: "noca-install",
	routes: "noca-model",
	desktop: "noca-target",
	link: "noca-manage",
} as const;

function next(report?: Report) {
	if (!report) return "check";
	if (report.cli !== "ready") return "install";
	if (report.gateway !== "ready") return "gateway";
	if (report.inventory !== "ready") return "review";
	const available = report.desktops.filter((d) => d.state === "ready");
	const pairs = report.sandboxes.filter((s) => s.state === "ready" && available.some((d) => d.id === s.vm));
	const runtime = pairs.length && pairs.every((s) => s.runtime === "codex") ? "codex" : "native";
	if (report.router !== "ready" || testRoutes(report, runtime).some((r) => r.state !== "ready")) return "routes";
	if (!available.length) return "desktop";
	if (pairs.length) return "choose";
	return "link";
}

function Guide({ report }: { report?: Report }) {
	const { t } = useMessages(setupMessages);
	const step = next(report);
	return (
		<div data-selectable="">
			<RowNote>{t("intro")}</RowNote>
			<p>
				<strong>{t("next")}:</strong> {t(step)}
			</p>
			<details>
				<summary>{t("steps")}</summary>
				<ol>
					{(Object.keys(steps) as (keyof typeof steps)[]).map((key) => (
						<li key={key} aria-current={key === step ? "step" : undefined}>
							{t(key)}{" "}
							<a
								href={`https://github.com/mauromedda/pi-roam-noca/blob/v0.12.2/skills/${steps[key]}/SKILL.md`}
								target="_blank"
								rel="noreferrer"
							>
								{steps[key]}
							</a>
						</li>
					))}
				</ol>
			</details>
		</div>
	);
}

/** A single tree for the visual map and keyboard navigation. Unknown or inconsistent links never draw an edge. */
function Infrastructure({ report, name }: { report: Report; name: string }) {
	const { t } = useMessages(setupMessages);
	const box = (s: Report["sandboxes"][number]) => (
		<li key={s.id}>
			{s.state === "ready" && "OpenShell → "}
			{t("sandbox")} · {s.id} {s.runtime === "native" ? "Native" : s.runtime === "codex" ? "Codex" : ""} ·{" "}
			{t(s.state)} · {t(s.image)} · {t(s.link)} · {t(s.activity)}
			{s.state === "ready" &&
				s.runtime &&
				` → Router · ${testRoutes(report, s.runtime)
					.map((r) => r.alias)
					.join(", ")}`}
		</li>
	);
	return (
		<section data-selectable="" aria-label={t("map")}>
			<strong>{t("map")}</strong>
			<ul className={styles.tree}>
				{report.targets.map((target, i) => (
					<li key={`${target.name}:${target.sandbox}:${i}`}>
						{t("target")} · {target.name} → {name} · {target.sandbox} / {target.vm} · {t(target.state)}
					</li>
				))}
				<li>
					{name} → NOCA CLI {report.version} · {t(report.cli)}
				</li>
				<li>
					OpenShell {report.gatewayName} · {t(report.gateway)}
				</li>
				<li>
					Router · {t(report.router)}
					<ul>
						{report.routes.map((r) => (
							<li key={r.alias}>
								{r.alias} · {t(r.state === "ready" ? "configured" : r.state)}
								{r.provider && ` → ${r.provider} / ${r.model}`}
								{r.origin && ` · ${r.origin}`}
							</li>
						))}
					</ul>
				</li>
				<li>
					{t("inventory")} · {t(report.inventory)}
					{report.inventory === "ready" &&
						!report.desktops.length &&
						!report.sandboxes.length &&
						` · ${t("none")}`}
					<ul>{report.sandboxes.filter((s) => !s.vm).map(box)}</ul>
				</li>
				{report.desktops.map((d) => {
					const sandbox = report.sandboxes.find((s) => s.vm === d.id);
					return (
						<li key={d.id}>
							<details>
								<summary>
									{d.name}
									{d.name !== d.id && ` (${d.id})`} · {t(d.state)} · {t(d.link)}{" "}
									{sandbox && `↔ ${sandbox.id} · ${t(sandbox.activity)}`}
								</summary>
								<ul>
									{sandbox && box(sandbox)}
									{(["computer", "browser", "terminal"] as const).map((key) => (
										<li key={key}>
											{key} :{controllers[key]} · {t(d[key])}
										</li>
									))}
								</ul>
							</details>
						</li>
					);
				})}
			</ul>
			<RowNote>{t("services")}</RowNote>
		</section>
	);
}

type Props = { machine: MachineId; workspace: WorkspaceId; name: string; blocked: boolean };

/** Mounted within the machine-specific make form. Only the two presses below reach the machine. */
export function SetupGuide({ machine, workspace, name, blocked }: Props) {
	const { t } = useMessages(setupMessages);
	const { t: shared } = useMessages(messages);
	const hold = useHeld(Setup, { machine, workspace }, []);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	const [report, show] = useState<Report>();
	const [codex, setCodex] = useState(false);
	const [outcome, setOutcome] = useState<Outcome>();
	const [stale, setStale] = useState(false);
	useEffect(() => {
		if (!report) return;
		const timer = setTimeout(() => setStale(true), Math.max(0, report.at + freshFor - Date.now()));
		return () => clearTimeout(timer);
	}, [report]);
	const runtime = codex ? "codex" : "native";
	const routes = report ? testRoutes(report, runtime) : [];
	const busy = blocked || action.pending;
	const check = () =>
		action.run(async (ctx) => {
			if (!held) return;
			show(undefined);
			setOutcome(undefined);
			setStale(false);
			show(await held.plain.check({}, ctx));
		});
	const test = async () => {
		const preview = report?.preview;
		if (!held || !preview || stale || busy || outcome) return;
		void action.run(async (ctx) => {
			setOutcome([]);
			setOutcome(await held.plain.testModel({ runtime, preview }, ctx));
		});
	};
	return (
		<details className={styles.guide}>
			<summary>{t("setup")}</summary>
			<Stack gap="small" align="stretch">
				<Guide report={held && !stale ? report : undefined} />
				{!held ? (
					hold.kind === "loading" ? (
						<RowNote>{shared("loading")}</RowNote>
					) : (
						<NotAvailable />
					)
				) : (
					<>
						<RowNote>{t("note")}</RowNote>
						<Button hierarchy="secondary" disabled={busy} pending={action.pending && !outcome} onClick={check}>
							{t("check")}
						</Button>
						<ErrorLine text={outcome ? undefined : action.error} />
						{report && (
							<>
								<output>
									{t("sampled", new Date(report.at).toLocaleString())}
									{stale && ` · ${t("stale")}`}
								</output>
								<Infrastructure report={report} name={name} />
								<RowNote>{t("notTested")}</RowNote>
								{report.preview && !outcome && !stale && (
									<>
										<RowList>
											<CheckRow
												label="Codex · Responses"
												description="Native · Chat Completions"
												checked={codex}
												disabled={busy}
												onChange={setCodex}
											/>
										</RowList>
										<ConfirmPopover
											trigger={
												<Button
													hierarchy="secondary"
													disabled={busy || routes.some((r) => r.state !== "ready")}
												>
													{t("test")}
												</Button>
											}
											title={`${t("test")} · ${codex ? "Codex" : "Native"}`}
											text={
												<span className={styles.preview} data-selectable="">
													{t("cost", routes.length)}
													<br />“{prompt}”<br />
													{name} · http://127.0.0.1:8090/v1/{codex ? "responses" : "chat/completions"}
													{routes.map((r) => (
														<span key={r.alias}>
															<br />
															{t(r.color)} · {r.alias} → {r.provider} / {r.model} · {r.origin}
														</span>
													))}
												</span>
											}
											act={t("run")}
											onConfirm={test}
										/>
									</>
								)}
								{outcome && (
									<output>
										{action.pending ? (
											shared("loading")
										) : outcome.length === 0 ? (
											t("uncertain")
										) : (
											<>
												{outcome.map(({ alias, result }) => (
													<div key={alias}>
														{alias} · {t(result === "unknown" ? "uncertain" : result)}
													</div>
												))}
												{t("recheck")}
											</>
										)}
									</output>
								)}
							</>
						)}
					</>
				)}
			</Stack>
		</details>
	);
}
