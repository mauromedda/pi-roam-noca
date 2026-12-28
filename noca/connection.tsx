import { Button, Stack } from "@earendil-works/elanor-react";
import {
	ConfirmPopover,
	ErrorLine,
	InputRow,
	RowList,
	RowNote,
	type ThingViewProps,
	useAction,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { type Address, type Check, keyLine, type Target } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./target.module.css";

type Held = ThingViewProps<typeof Target, ["name", "profile", "connection", "askEveryStep"]>["held"];

const HOST = /^[A-Za-z0-9](?:[A-Za-z0-9.:_-]{0,251}[A-Za-z0-9])?$/;
const USER = /^[A-Za-z_][A-Za-z0-9_.-]{0,31}$/;
function address(host: string, port: string, user: string): Address | undefined {
	const at = { host: host.trim(), port: Number(port.trim() || "22"), user: user.trim() };
	const valid =
		HOST.test(at.host) && USER.test(at.user) && Number.isInteger(at.port) && at.port > 0 && at.port < 65536;
	return valid ? at : undefined;
}

/** The target's own SSH key and address: nothing connects until a person tests it. */
export function ConnectionSection({ held }: { held: Held }) {
	const { t } = useMessages(messages);
	const own = held.data.connection;
	const connect = held.can.connect;
	const action = useAction(held);
	const [host, setHost] = useState<string>();
	const [port, setPort] = useState<string>();
	const [user, setUser] = useState<string>();
	const [check, setCheck] = useState<Check>();
	if (!connect) return null;
	const shown = {
		host: host ?? own?.address.host ?? "",
		port: port ?? String(own?.address.port ?? 22),
		user: user ?? own?.address.user ?? "",
	};
	const next = address(shown.host, shown.port, shown.user);
	const changed =
		!own || next?.host !== own.address.host || next.port !== own.address.port || next.user !== own.address.user;
	const command = own && `mkdir -p -m 700 ~/.ssh && echo '${keyLine(own.publicKey)}' >> ~/.ssh/authorized_keys`;
	const test = () =>
		action.run(async (ctx) => {
			setCheck(undefined);
			setCheck(await connect.checkConnection({}, ctx));
		});
	return (
		<Stack gap="small" align="stretch">
			<h3 className={styles.label}>{t("connTitle")}</h3>
			<RowNote>{t(own ? "connNote" : "connNone")}</RowNote>
			<RowList>
				<InputRow data={{ "data-noca-host": "" }} label={t("host")} value={shown.host} onChange={setHost} />
				<InputRow data={{ "data-noca-port": "" }} label={t("port")} value={shown.port} onChange={setPort} />
				<InputRow data={{ "data-noca-user": "" }} label={t("user")} value={shown.user} onChange={setUser} />
				{own?.hostKey && <ValueRow label={t("hostKey")} value={own.hostKey} />}
			</RowList>
			{/[A-Z]/.test(shown.user) && <RowNote>{t("userCase")}</RowNote>}
			<div className={styles.actions}>
				{changed && (
					<Button
						hierarchy="secondary"
						disabled={action.pending || !next}
						onClick={() =>
							action.run(async (ctx) => {
								if (!next) return;
								await connect.setConnection({ address: next }, ctx);
								setCheck(undefined);
								setHost(undefined);
								setPort(undefined);
								setUser(undefined);
							})
						}
					>
						{t("saveConn")}
					</Button>
				)}
				{own && !changed && (
					<Button hierarchy="secondary" disabled={action.pending} onClick={test}>
						{t("testConn")}
					</Button>
				)}
				{own && (
					<ConfirmPopover
						trigger={<Button hierarchy="tertiary">{t("replaceKey")}</Button>}
						title={t("replaceKey")}
						text={t("replaceText")}
						act={t("replaceKey")}
						onConfirm={async (ctx) => {
							await connect.replaceKey({}, ctx);
							setCheck(undefined);
						}}
					/>
				)}
				{own && (
					<ConfirmPopover
						trigger={<Button hierarchy="tertiary">{t("removeConn")}</Button>}
						title={t("removeConn")}
						text={t("removeConnText")}
						act={t("remove")}
						onConfirm={async (ctx) => {
							await connect.removeConnection({}, ctx);
							setCheck(undefined);
						}}
					/>
				)}
			</div>
			{check && check.state !== "newHostKey" && check.state !== "ready" && <ErrorLine text={t(check.state)} />}
			{check?.fingerprint && !changed && (
				<Stack gap="small" align="stretch">
					{check.state === "newHostKey" && <RowNote>{t("newHostKey")}</RowNote>}
					<code data-selectable="" className={styles.output}>
						{check.fingerprint}
					</code>
					{check.known && <RowNote>{t("known")}</RowNote>}
					<div className={styles.actions}>
						<Button
							disabled={action.pending}
							onClick={() =>
								action.run(async (ctx) => {
									if (!check.fingerprint) return;
									await connect.trustHost({ fingerprint: check.fingerprint }, ctx);
									setCheck(await connect.checkConnection({}, ctx));
								})
							}
						>
							{t("trust")}
						</Button>
					</div>
				</Stack>
			)}
			<ErrorLine text={action.error} />
			{own && command && !own.tested && (
				<Stack gap="small" align="stretch">
					<h4 className={styles.label}>{t("keyTitle")}</h4>
					<RowNote>{t("keyNote")}</RowNote>
					<code data-selectable="" data-noca-authorize="" className={styles.output}>
						{command}
					</code>
					<div className={styles.actions}>
						<Button hierarchy="secondary" onClick={() => navigator.clipboard.writeText(command)}>
							{t("copy")}
						</Button>
					</div>
				</Stack>
			)}
		</Stack>
	);
}
