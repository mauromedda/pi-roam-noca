import { Button, Stack } from "@earendil-works/elanor-react";
import type { Context, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import {
	ActionRow,
	ConfirmPopover,
	ErrorLine,
	InputRow,
	PickRow,
	RowList,
	RowNote,
	useAction,
	useHeld,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { useState } from "react";
import { sandboxName } from "./contract.ts";
import { type Action, type Reading, Resources } from "./resource-contract.ts";
import { resourceMessages } from "./resource-messages.ts";

type Props = { machine: MachineId; workspace: WorkspaceId; blocked?: boolean };
const summary = (action: Action) =>
	["sandbox" in action && action.sandbox, "vm" in action && action.vm].filter(Boolean).join(" ↔ ");
const option = ({ id }: { id: string }) => ({ value: id, label: id });

/** Holding a form does not contact NOCA. Never carry a review or draft over to another account. */
export function ResourcePanel(props: Props) {
	return <Management key={`${props.workspace}:${props.machine}`} {...props} />;
}

function Management({ workspace, machine, blocked }: Props) {
	const { t } = useMessages(resourceMessages);
	const access = useHeld(Resources, { workspace, machine }, []);
	const machines = useMachines(workspace);
	const held = access.kind === "ready" ? access.held : undefined;
	const action = useAction(held);
	const [reading, show] = useState<Reading>();
	const [review, freeze] = useState<{ action: Action; stamp: string }>();
	const [name, rename] = useState("");
	const [kind, pick] = useState<Action["kind"]>("create");
	const [box, select] = useState("");
	const [vm, choose] = useState("");
	const [lost, uncertain] = useState(false);
	if (access.kind === "failed") return <ErrorLine text={t("unavailable")} />;
	if (!held) return access.kind === "loading" ? null : <RowNote>{t("admin")}</RowNote>;
	const api = held.plain;
	const busy = blocked || action.pending;
	const { inventory, stamp, job } = reading ?? {};
	const canReview = stamp && inventory && !review && job?.state !== "unknown";
	const boxes = inventory?.sandboxes.filter((s) => s.runtime === "native" && !!s.vm === (kind === "unlink")) ?? [];
	const desktops = inventory?.desktops.filter((v) => !v.sandbox) ?? [];
	const selected = boxes.find((s) => s.id === box);
	const desktop = kind === "unlink" ? selected?.vm : desktops.find((v) => v.id === vm)?.id;
	const next: Action | undefined =
		kind === "prepare"
			? { kind }
			: kind === "create"
				? sandboxName.test(name) && !inventory?.sandboxes.some((s) => s.id === name)
					? { kind, sandbox: name }
					: undefined
				: selected && desktop
					? { kind, sandbox: box, vm: desktop }
					: undefined;
	const hosts = machines.kind === "ready" ? machines.rows : [];
	const label = hosts.find((h) => h.machine === machine)?.name;
	const where = label && hosts.filter((h) => h.name === label).length === 1 ? label : machine;
	function read() {
		freeze(undefined);
		show(undefined);
		void action.run(async (ctx) => {
			show(await api.inventory({}, ctx));
			uncertain(false);
		});
	}
	function preview() {
		if (!stamp || !next) return;
		void action.run(async (ctx) => {
			show({ inventory, job });
			freeze(await api.preview({ stamp, action: next }, ctx));
		});
	}
	async function confirm(ctx: Context) {
		try {
			if (review) show({ job: await api.confirm({ stamp: review.stamp }, ctx) });
			else if (stamp && job?.state === "unknown") show({ job: await api.inspected({ stamp }, ctx) });
		} catch {
			show(undefined);
			uncertain(true);
		} finally {
			freeze(undefined);
		}
	}
	const title = review
		? `${t(review.action.kind)} · ${where} · ${inventory?.gateway} ${summary(review.action)}`
		: t("inspect");
	const impact = review ? t(`${review.action.kind}Impact` as const) : t("ack");
	return (
		<Stack gap="small" align="stretch">
			<RowList>
				<ActionRow label={t(action.pending ? "checking" : "inventory")} disabled={busy} onChoose={read} />
			</RowList>
			{action.error && <ErrorLine text={t("unavailable")} />}
			{lost && <ErrorLine text={t("unknown")} />}
			{job && (
				<RowNote>
					<output data-selectable="">
						{[
							t(job.action.kind),
							summary(job.action),
							job.action.kind === "prepare" && job.created,
							new Date(job.started).toLocaleString(),
						]
							.filter(Boolean)
							.join(" · ")}{" "}
						— {t(job.state === "running" ? "working" : job.state)}
					</output>
				</RowNote>
			)}
			{inventory && (
				<>
					<RowNote>
						<span data-selectable="">
							{where} · {inventory.gateway} · {new Date(inventory.at).toLocaleString()}
						</span>
					</RowNote>
					{inventory.desktops.length || inventory.sandboxes.length ? (
						<RowList>
							{inventory.desktops.map((v) => (
								<ValueRow
									key={v.id}
									label={<span data-selectable="">{v.id}</span>}
									description={`${v.kind} · ${v.sandbox ?? t("free")}`}
								/>
							))}
							{inventory.sandboxes.map((s) => (
								<ValueRow
									key={`sandbox:${s.id}`}
									label={<span data-selectable="">{s.id}</span>}
									description={`${s.runtime === "native" ? "Native" : "Codex"} · ${s.vm ?? t("free")}`}
								/>
							))}
						</RowList>
					) : (
						<RowNote>{t("empty")}</RowNote>
					)}
				</>
			)}
			{canReview && (
				<>
					<RowList>
						<PickRow
							presentation="dropdown"
							label={t("change")}
							options={(["create", "prepare", "link", "unlink"] as const).map((value) => ({
								value,
								label: t(value),
							}))}
							value={kind}
							onPick={busy ? undefined : pick}
						/>
						{kind === "create" && (
							<InputRow
								label={t("name")}
								description={t("format")}
								placeholder="lab-native"
								value={name}
								onChange={rename}
							/>
						)}
						{(kind === "link" || kind === "unlink") && (
							<PickRow
								presentation="dropdown"
								label={t("sandbox")}
								options={boxes.map(option)}
								value={selected?.id ?? ""}
								placeholder="—"
								onPick={busy || !boxes.length ? undefined : select}
							/>
						)}
						{kind === "link" && (
							<PickRow
								presentation="dropdown"
								label={t("vm")}
								options={desktops.map(option)}
								value={desktop ?? ""}
								placeholder="—"
								onPick={busy || !desktops.length ? undefined : choose}
							/>
						)}
						{kind === "unlink" && desktop && <ValueRow label={t("vm")} value={desktop} />}
						<ActionRow label={t("preview")} onChoose={preview} disabled={busy || !next} />
					</RowList>
					{inventory.sandboxes.some((s) => s.runtime === "codex") && <RowNote>{t("localImage")}</RowNote>}
					{kind === "prepare" && <RowNote>{t("prepareNote")}</RowNote>}
					<details>
						<summary>{t("register")}</summary>
						<RowNote>
							<span data-selectable="">
								{t("private")} <code>noca vm add --service-tag v0.0.2</code> · {t("password")}
							</span>
						</RowNote>
					</details>
				</>
			)}
			{(review || (stamp && job?.state === "unknown")) && (
				<>
					<RowNote>
						<span data-selectable="">
							{title} — {impact}
						</span>
					</RowNote>
					<ConfirmPopover
						trigger={<Button disabled={busy}>{t(review ? "confirm" : "inspect")}</Button>}
						title={title}
						text={impact}
						act={t(review ? "confirm" : "inspect")}
						onConfirm={confirm}
					/>
				</>
			)}
		</Stack>
	);
}
