import { announce, Button, Chip, IconButton, Tooltip } from "@earendil-works/elanor-react";
import {
	CloseIcon,
	CompressIcon,
	ErrorLine,
	KeyboardIcon,
	OpenInFullIcon,
	type ThingViewProps,
	useAction,
	useMessages,
	VisibilityIcon,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import { WorkingMark } from "@earendil-works/pi-roam/v1/web/transcript";
import novnc, { type Channel } from "@novnc/novnc";
import { type ReactElement, useEffect, useEffectEvent, useRef, useState } from "react";
import { SCREEN_AUTH, SCREEN_FORBIDDEN, type Target } from "./contract.ts";
import { keysyms, MODIFIERS, pause, TYPE_MAX } from "./keys.ts";
import { messages } from "./messages.ts";
import { Quality, type Stream } from "./quality.tsx";
import styles from "./target.module.css";
import { mayRecover, retryDelays, type View } from "./watch.ts";

// 1.5.0: later releases load with a top-level await, which Pi refuses in a page script.
const RFB = "default" in novnc ? novnc.default : novnc;

type Held = ThingViewProps<typeof Target, ["profile", "connection"]>["held"];
type State = "connecting" | "recovering" | "reconnect" | "live" | "screenLost" | "screenForbidden" | "screenAuth";

/** `socket` as noVNC takes it. The server's reason for an end goes to `ended`; noVNC only ever sees its own close. */
function channelOf(socket: WebSocket, ended: (code: number) => void): Channel {
	socket.binaryType = "arraybuffer";
	let closed = false;
	const channel: Channel = {
		binaryType: "arraybuffer",
		protocol: "",
		get readyState() {
			return closed ? WebSocket.CLOSED : socket.readyState;
		},
		onopen: null,
		onmessage: null,
		onerror: null,
		onclose: null,
		send: (bytes) => {
			if (!closed && socket.readyState === WebSocket.OPEN) socket.send(bytes);
		},
		close: () => {
			if (closed) return;
			closed = true;
			socket.close();
			queueMicrotask(() => channel.onclose?.({ code: 1000, reason: "", wasClean: true }));
		},
	};
	socket.addEventListener("open", () => channel.onopen?.());
	socket.addEventListener("message", ({ data }) => {
		if (!closed && data instanceof ArrayBuffer) channel.onmessage?.({ data });
	});
	socket.addEventListener("close", ({ code }) => {
		if (closed) return;
		ended(code);
		// With the raw socket already CLOSED noVNC skips channel.close(). Complete its disconnect too.
		channel.close();
	});
	return channel;
}

/** noVNC tells the VM about a Ctrl pressed on Windows only after 100 ms: let go of the keys after that. */
const SETTLE_MS = 150;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const isPaste = (event: KeyboardEvent) =>
	(event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "v";

/**
 * noVNC holds a drag with a layer over the whole page. One left from a viewer that ended meanwhile, or from this
 * plugin's code before an update, would swallow every click: the drag is ended and the layer goes.
 */
function dropDrag() {
	const layer = document.getElementById("noVNC_mouse_capture_elem");
	if (!layer) return;
	if (layer.style.display !== "none") window.dispatchEvent(new MouseEvent("mouseup"));
	layer.remove();
}

/** The VM's desktop, live, for people who manage the target. Nothing connects before a press. */
/** `embedded`: on a card, which has no pane to fill. */
type Props = { held: Held; running: boolean; embedded?: boolean };
export function Screen(props: Props) {
	const { t } = useMessages(messages);
	if (!props.held.can.manage) return null;
	if (props.held.data.profile?.desktop?.live === false) return <p className={styles.meta}>{t("noView")}</p>;
	// Learning the VM during a first opening must not unmount the call that asked for it.
	return <Viewer key={JSON.stringify(props.held.data.connection)} {...props} />;
}
function Viewer({ held, running, embedded = false }: Props) {
	const { t } = useMessages(messages);
	const manage = held.can.manage;
	const action = useAction(held);
	const [shown, show] = useState<View>();
	const [stream, setStream] = useState<Stream>();
	const [state, setState] = useState<State>("connecting");
	const frame = useRef<HTMLDivElement>(null);
	const box = useRef<HTMLDivElement>(null);
	const viewer = useRef<InstanceType<typeof RFB> | undefined>(undefined);
	const field = useRef<HTMLTextAreaElement>(null);
	const typing = useRef(false);
	/** The height the desktop had on the page while it fills the pane: its place stays, and so does the scroll. */
	const [large, setLarge] = useState<number>();
	const [paste, setPaste] = useState<"typing" | "pasteHere" | "pasteLong" | "pasteCheck">();
	const stage = useRef<HTMLElement>(null);
	const generation = useRef(0);

	useEffect(() => {
		const target = box.current;
		if (!shown || !target) return;
		dropDrag();
		const socket = new WebSocket(new URL(shown.url, location.href.replace(/^http/, "ws")));
		let left = false;
		let connected = false;
		const leave = () => {
			if (left) return;
			left = true;
			viewer.current = undefined;
			dropDrag();
			rfb.disconnect();
		};
		const channel = channelOf(socket, (code) => {
			if (left) return;
			leave();
			setStream(undefined);
			if (mayRecover(shown, connected, code)) {
				setState(shown.retries < retryDelays.length && !document.hidden ? "recovering" : "reconnect");
				return;
			}
			setState(code === SCREEN_FORBIDDEN ? "screenForbidden" : code === SCREEN_AUTH ? "screenAuth" : "screenLost");
		});
		const rfb = new RFB(target, channel, { shared: true });
		rfb.addEventListener("disconnect", () => {
			if (left) return; // our own end: said already
			left = true;
			viewer.current = undefined;
			setStream(undefined);
			setState("screenLost");
		});
		rfb.viewOnly = !shown.control; // the server enforces it too
		rfb.scaleViewport = true;
		rfb.resizeSession = false;
		rfb.background = "transparent";
		rfb.addEventListener("connect", () => {
			if (left) return;
			connected = true;
			viewer.current = rfb;
			setStream({ socket, rfb });
			setState("live");
			if (shown.control) rfb.focus({ preventScroll: true });
		});
		// noVNC keeps its scale when the frame comes back to the size it connected at (after full screen): set it again.
		const sized = new ResizeObserver(() => {
			if (viewer.current === rfb) rfb.scaleViewport = true;
		});
		sized.observe(target);
		return () => {
			sized.disconnect();
			leave();
		};
	}, [shown]);

	// Retain the original watch identity, not its ticket. A late reply cannot reopen a closed or switched view.
	const renew = useEffectEvent(async (retryOf: string) => {
		if (!manage) return;
		const answer = await action.run((ctx) => manage.openScreen({ control: false, retryOf }, ctx));
		if (answer.kind === "done" && answer.value.watchId === retryOf) return answer.value.url;
	});
	useEffect(() => {
		if (!shown || state !== "recovering" || !shown.watchId) return;
		const { watchId, retries } = shown;
		const visit = generation.current;
		let retired = false;
		const area = frame.current;
		const cancel = () => {
			if (document.hidden || !area?.getClientRects().length) {
				retired = true;
				setState("reconnect");
			}
		};
		const visibility = new ResizeObserver(cancel);
		if (area) visibility.observe(area);
		document.addEventListener("visibilitychange", cancel);
		cancel();
		const timer = setTimeout(async () => {
			if (retired || visit !== generation.current) return;
			const url = await renew(watchId);
			if (retired || visit !== generation.current) return;
			if (!url) return setState("screenLost");
			setState("connecting");
			show({ url, control: false, watchId, retries: retries + 1 });
		}, retryDelays[retries]);
		return () => {
			retired = true;
			clearTimeout(timer);
			visibility.disconnect();
			document.removeEventListener("visibilitychange", cancel);
		};
	}, [shown, state]);

	// Cmd+V or Ctrl+V: kept from the VM, whose own clipboard is another one, and given to a field that may receive it.
	const live = state === "live" && shown?.control === true;
	useEffect(() => {
		const at = frame.current;
		if (!at || !live) return;
		const down = (event: KeyboardEvent) => {
			if (!isPaste(event) || event.target === field.current) return;
			event.stopImmediatePropagation();
			field.current?.focus({ preventScroll: true });
		};
		at.addEventListener("keydown", down, true);
		return () => at.removeEventListener("keydown", down, true);
	}, [live]);

	// The keyboard's place follows the stage: to the desktop's frame as it opens, to the first button once it is gone.
	const ended = shown !== undefined && state !== "connecting" && state !== "recovering" && state !== "live";
	const framed = manage !== undefined && (action.pending || (shown !== undefined && !ended));
	const was = useRef(framed);
	useEffect(() => {
		if (was.current === framed) return;
		was.current = framed;
		if (document.activeElement !== document.body) return; // the person is elsewhere: nothing takes them away
		(framed ? frame.current : stage.current?.querySelector("button"))?.focus({ preventScroll: true });
	}, [framed]);

	// Said too, for those who don't see it: what the stage shows now. Nothing as the view opens.
	const watching = state === "live" && shown?.control === false;
	const says = framed
		? t(live ? "controlling" : watching ? "watching" : state === "recovering" ? "viewerRetry" : "screenOpening")
		: ended
			? t(state === "reconnect" ? "screenLost" : state)
			: undefined;
	useEffect(() => {
		if (says && stage.current) announce(says, stage.current);
	}, [says]);

	if (!manage) return null;

	/** Back to the VM, with the keys held for a paste let go: it saw them pressed, never released. */
	const back = () => {
		const rfb = viewer.current;
		if (!rfb) return;
		for (const key of MODIFIERS) rfb.sendKey(key, null, false);
		rfb.focus({ preventScroll: true });
	};
	/**
	 * Types `text` into the VM `rfb` shows: never on its clipboard, which NOCA's model can read. The field keeps the
	 * keyboard meanwhile, so a Ctrl still held for the shortcut can't turn letters into commands.
	 */
	const type = async (rfb: InstanceType<typeof RFB>, text: string) => {
		if (!text || typing.current || viewer.current !== rfb) return;
		const keys = keysyms(text);
		if (keys.length > TYPE_MAX) return setPaste("pasteLong");
		typing.current = true;
		setPaste("typing");
		field.current?.focus({ preventScroll: true });
		try {
			await wait(SETTLE_MS);
			for (const key of MODIFIERS) rfb.sendKey(key, null, false);
			for (const key of keys) {
				await wait(pause(key));
				if (viewer.current !== rfb) return setPaste(undefined); // ended, or another connection now
				rfb.sendKey(key, null, true);
				rfb.sendKey(key, null, false);
				await wait(pause(key));
			}
			setPaste(keys.some((key) => pause(key) > 4) ? "pasteCheck" : undefined);
		} finally {
			typing.current = false;
			if (viewer.current === rfb) back();
		}
	};
	const pasteNow = () => {
		const rfb = viewer.current;
		if (!rfb) return;
		// Where a page may not read the clipboard, the person pastes into the field instead.
		void (navigator.clipboard?.readText?.() ?? Promise.reject()).then(
			(text) => type(rfb, text),
			() => {
				setPaste("pasteHere");
				field.current?.focus({ preventScroll: true });
			},
		);
	};
	const open = (control: boolean) =>
		action.run(async (ctx) => {
			const visit = ++generation.current;
			// A refused takeover leaves the spectator connected and able to request control.
			if (!watching) {
				setLarge(undefined);
				show(undefined);
				setStream(undefined);
			}
			setPaste(undefined);
			const { url, watchId } = await manage.openScreen({ control }, ctx);
			if (!url || visit !== generation.current) return;
			setState("connecting"); // the last one may have ended: the frame comes back first
			show({ url, control, watchId, retries: 0 });
		});
	const close = () => {
		generation.current++;
		setLarge(undefined);
		setStream(undefined);
		show(undefined);
	};
	if (!framed)
		return (
			<section ref={stage} className={styles.stage}>
				<div className={styles.invite} data-noca-stage={ended ? state : "closed"}>
					{ended && <WarningIcon className={styles.inviteIcon} />}
					{!embedded && <h3 className={styles.inviteTitle}>{t("stageTitle")}</h3>}
					{ended ? (
						<p className={styles.inviteEnded}>{says}</p>
					) : running ? (
						<p className={styles.inviteText}>{t("stageText")}</p>
					) : null}
					<div className={styles.inviteActions}>
						<Button hierarchy="primary" iconStart={<VisibilityIcon />} onClick={() => open(false)}>
							{t(state === "reconnect" ? "viewerReconnect" : "view")}
						</Button>
						<Button hierarchy="secondary" iconStart={<KeyboardIcon />} onClick={() => open(true)}>
							{t("takeControl")}
						</Button>
					</div>
					<ErrorLine text={action.error} />
				</div>
			</section>
		);
	const full = large !== undefined;
	return (
		<section ref={stage} className={styles.stage}>
			<div style={{ height: large }}>
				<div
					ref={frame}
					className={full ? `${styles.screen} ${styles.large}` : styles.screen}
					data-noca-screen={shown ? state : "connecting"}
					data-control={live ? "" : undefined}
					tabIndex={-1}
				>
					{/* biome-ignore lint/a11y/useSemanticElements: a group of buttons, not a form's fieldset. */}
					<div className={styles.toolbar} role="group" aria-label={t("screenTools")}>
						<div className={styles.liveState}>
							<Chip.Root semantic={live ? "warning" : watching ? "positive" : "neutral"} variant="soft">
								<Chip.Icon
									className={styles.tone}
									data-tone={live ? "warning" : watching ? "positive" : undefined}
								>
									{live || watching ? <span className={styles.liveDot} /> : <WorkingMark working />}
								</Chip.Icon>
								<Chip.Label>{says}</Chip.Label>
							</Chip.Root>
						</div>
						{shown && (
							<>
								<div className={styles.modes}>
									{state === "live" && (
										<Button
											density="compact"
											hierarchy="tertiary"
											iconStart={shown.control ? <VisibilityIcon /> : <KeyboardIcon />}
											disabled={action.pending}
											onClick={() => open(!shown.control)}
										>
											{t(shown.control ? "justWatch" : "takeControl")}
										</Button>
									)}
									{live && (
										<Button
											density="compact"
											hierarchy="tertiary"
											disabled={paste === "typing"}
											onClick={pasteNow}
										>
											{t("paste")}
										</Button>
									)}
								</div>
								<div className={styles.ends}>
									{!embedded && (
										<Tool
											label={t(full ? "smallScreen" : "fullScreen")}
											onClick={() => setLarge(full ? undefined : frame.current?.offsetHeight)}
										>
											{full ? <CompressIcon /> : <OpenInFullIcon />}
										</Tool>
									)}
									<Tool label={t("closeScreen")} onClick={close}>
										<CloseIcon />
									</Tool>
								</div>
							</>
						)}
					</div>
					{live && (
						<textarea
							ref={field}
							className={paste === "pasteHere" ? styles.pasteField : styles.pasteHidden}
							aria-label={t("pasteHere")}
							placeholder={t("pasteHere")}
							autoComplete="off"
							rows={1}
							tabIndex={paste === "pasteHere" ? 0 : -1}
							value=""
							onChange={() => undefined}
							// The clipboard held no text: the field got the shortcut and nothing more.
							onKeyUp={() => {
								if (paste !== "pasteHere" && !typing.current) back();
							}}
							onPaste={(event) => {
								event.preventDefault();
								if (viewer.current) void type(viewer.current, event.clipboardData.getData("text/plain"));
							}}
						/>
					)}
					<output className={styles.pasteNote}>{paste && paste !== "pasteHere" ? t(paste) : null}</output>
					{watching && <ErrorLine text={action.error} />}
					{(watching || live) && stream && <Quality stream={stream} />}
					<div className={styles.viewport}>
						<div ref={box} className={styles.picture} role="application" aria-label={t("screenLabel")} />
						{!live && !watching && (
							<span className={styles.opening}>
								<WorkingMark working />
							</span>
						)}
					</div>
				</div>
			</div>
			<div className={styles.captions}>
				{(live || watching) && <p>{t(live ? "controllingNote" : "watchingNote")}</p>}
				<p>{t("privacy")}</p>
			</div>
		</section>
	);
}

/** A toolbar button that shows only its icon: `label` names it, also as its tooltip. */
function Tool({ label, onClick, children }: { label: string; onClick: () => void; children: ReactElement }) {
	return (
		<Tooltip.Root>
			<Tooltip.Trigger render={<IconButton aria-label={label} density="default" onClick={onClick} />}>
				{children}
			</Tooltip.Trigger>
			<Tooltip.Portal>
				<Tooltip.Positioner>
					<Tooltip.Popup>{label}</Tooltip.Popup>
				</Tooltip.Positioner>
			</Tooltip.Portal>
		</Tooltip.Root>
	);
}
