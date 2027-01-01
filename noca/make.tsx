import { NAME_MAX } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import {
	ActionRow,
	CheckRow,
	ChoiceRow,
	ComputerIcon,
	ErrorLine,
	InputRow,
	type MakeProps,
	NotAvailable,
	PickRow,
	RowList,
	RowNote,
	useAction,
	useHeld,
	useMakeIn,
	useMakeState,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { useMemo, useState } from "react";
import { type Choice, Discovery, identifier, type Selection, sandboxName, Target } from "./contract.ts";
import { messages } from "./messages.ts";
import { ResourcePanel } from "./resources.tsx";
import { SetupGuide } from "./setup-guide.tsx";
import { setupMessages } from "./setup-messages.ts";

const INSTALL = "https://github.com/NVIDIA/NOCA/blob/v0.0.2/hosted_docs/docs/quickstart/installation.mdx";

/** A fresh form for each machine, so neither a late answer nor permission to start can cross machines. */
export function NewTarget(props: MakeProps<Selection>) {
	const { t } = useMessages(messages);
	const machines = useMachines(props.workspace);
	const [selected, pick] = useState<MachineId | undefined>(props.prefill?.machine);
	const [adding, setAdding] = useState(false);
	const usable = machines.kind === "ready" ? machines.rows.filter((m) => m.access === "use") : [];
	const options = usable.map((m) => ({
		value: m.machine,
		label: usable.some((other) => m !== other && m.name === other.name) ? `${m.name} · ${m.machine}` : m.name,
	}));
	const picked = selected ? options.find((m) => m.value === selected) : options.length === 1 ? options[0] : undefined;
	const machine = picked?.value;
	return (
		<>
			{machines.kind === "failed" ? (
				<ErrorLine text={machines.error} />
			) : !options.length && machines.kind !== "loading" ? (
				<NotAvailable />
			) : (
				<RowList>
					<PickRow
						presentation="dropdown"
						label={t("machine")}
						options={options}
						value={machine ?? ""}
						placeholder="—"
						onPick={
							props.blocked || adding ? undefined : (v) => pick(options.find((opt) => opt.value === v)?.value)
						}
					/>
				</RowList>
			)}
			<PickDesktop
				key={`${props.workspace}:${machine}`}
				{...props}
				machine={machine}
				machineName={picked?.label ?? ""}
				setAdding={setAdding}
			/>
		</>
	);
}

function PickDesktop({
	machine,
	machineName,
	workspace,
	blocked,
	prefill,
	onState,
	setAdding,
}: MakeProps<Selection> & {
	machine: MachineId | undefined;
	machineName: string;
	setAdding: (adding: boolean) => void;
}) {
	const { t } = useMessages(messages);
	const { t: setup } = useMessages(setupMessages);
	const draft = prefill?.machine === machine ? prefill : undefined;
	const [manual, setManual] = useState(!!(draft?.vm || draft?.sandbox));
	const [sandbox, setSandbox] = useState(draft?.sandbox ?? "");
	const [vm, setVm] = useState(draft?.vm ?? "");
	const [codex, setCodex] = useState(draft?.runtime === "codex");
	const [agentStart, setAgentStart] = useState(false);
	const [choices, setChoices] = useState<Choice[]>();
	const [choice, pick] = useState<Choice>();
	const [immediate, setImmediate] = useState("");
	const [install, setInstall] = useState<"Linux" | "Mac" | "Windows">();
	const discovery = useHeld(Discovery, machine ? { workspace, machine } : undefined, []);
	const held = discovery.kind === "ready" ? discovery.held : undefined;
	const action = useAction(held);
	const add = useAction();
	const make = useMakeIn();
	const busy = blocked || action.pending || add.pending;
	const named = manual && sandboxName.test(sandbox) && identifier.test(vm);
	const name = `NOCA · ${choice?.name || choice?.vm || vm}`.slice(0, NAME_MAX);
	const ready = useMemo<Selection | undefined>(() => {
		if (!machine || busy) return;
		if (named) return { machine, sandbox, vm, runtime: codex ? "codex" : "native", agentStart: !codex && agentStart };
		if (held && choice?.desktop && choice.runtime && !choice.reason) {
			const { sandbox, vm, runtime, desktop } = choice;
			return {
				machine,
				sandbox,
				vm,
				runtime,
				picked: desktop.created,
				agentStart: runtime === "native" && agentStart,
			};
		}
	}, [machine, busy, named, vm, sandbox, codex, agentStart, choice, held]);
	useMakeState<Selection>(onState, () => {
		return ready
			? { kind: "ready", name, input: ready }
			: busy
				? { kind: "waiting" }
				: { kind: "missing", line: t(manual ? "invalid" : "pickDesktop") };
	}, [ready, busy, manual, name, t]);
	if (!machine) return <RowNote>{t("help")}</RowNote>;
	function select(choice?: Choice) {
		pick(choice);
		setImmediate("");
		setAgentStart(false);
		setManual(false);
	}
	function find() {
		if (!held) return;
		select();
		setInstall(undefined);
		setChoices(undefined);
		void action.run(async (ctx) => {
			const { rows, install } = await held.plain.find({}, ctx);
			setChoices(rows);
			setInstall(install);
		});
	}
	async function another() {
		if (!ready || !immediate.trim()) return;
		setAdding(true);
		const result = await add.run((ctx) => make(workspace, Target, { name: immediate.trim(), input: ready }, ctx));
		setAdding(false);
		if (result.kind === "done") {
			setChoices(choices?.map((row) => (row === choice ? { ...row, reason: "added" } : row)));
			select();
		}
	}
	const runtime = manual ? (codex ? "codex" : "native") : choice?.runtime;
	return (
		<>
			<RowNote>{setup("existing")}</RowNote>
			<RowList>
				<ActionRow label={t(action.pending ? "loading" : "find")} disabled={!held || busy} onChoose={find} />
				{held &&
					!manual &&
					choices?.map((row) => {
						const info = [
							row.desktop?.system,
							row.sandbox,
							row.runtime === "codex" ? "Codex" : row.runtime === "native" ? "Native" : "",
							row.state,
							row.reason && t(row.reason),
						].filter(Boolean);
						return (
							<ChoiceRow
								key={`${row.vm}:${row.sandbox}`}
								Icon={ComputerIcon}
								name={row.name || row.vm || row.sandbox}
								description={info.join(" · ")}
								current={row === choice}
								disabled={busy || !!row.reason}
								onChoose={() => select(row)}
							/>
						);
					})}
				{!manual && (
					<ActionRow
						label={t("byHand")}
						disabled={busy}
						onChoose={() => {
							select();
							setManual(true);
						}}
					/>
				)}
				{manual && (
					<>
						<InputRow label={t("sandbox")} placeholder="pi-native" value={sandbox} onChange={setSandbox} />
						<InputRow label={t("vm")} value={vm} onChange={setVm} />
						<CheckRow
							label="Codex"
							checked={codex}
							disabled={busy}
							onChange={setCodex}
							description={t("codex")}
						/>
					</>
				)}
				{runtime === "native" && (
					<CheckRow label={t("agentStart")} checked={agentStart} disabled={busy} onChange={setAgentStart} />
				)}
				{choice && choices?.some((row) => !row.reason && row !== choice) && (
					<>
						<InputRow label={t("immediate")} placeholder={name} value={immediate} onChange={setImmediate} />
						<ActionRow
							label={t("another", immediate.trim() || name)}
							disabled={busy || !immediate.trim() || immediate.length > NAME_MAX}
							onChoose={() => void another()}
						/>
					</>
				)}
			</RowList>
			<ErrorLine text={action.error ?? add.error} />
			{install ? (
				<RowNote>
					{t(install)}{" "}
					<a href={INSTALL} target="_blank" rel="noreferrer">
						NVIDIA NOCA
					</a>
				</RowNote>
			) : (
				choices?.length === 0 && !manual && <RowNote>{t("empty")}</RowNote>
			)}
			{choice?.runtime === "codex" && <RowNote>{t("codex")}</RowNote>}
			{choice?.desktop?.live === false && <RowNote>{t("noView")}</RowNote>}
			<RowNote>{t("help")}</RowNote>
			<SetupGuide workspace={workspace} machine={machine} name={machineName} blocked={busy} />
			<ResourcePanel workspace={workspace} machine={machine} where={machineName} blocked={busy} />
		</>
	);
}
