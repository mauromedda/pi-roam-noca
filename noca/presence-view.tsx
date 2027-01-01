import { Button } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { type RefObject, useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import styles from "./presence.module.css";
import { presenceMessages } from "./presence-messages.ts";
import { POINT_MS, type Point, PRESENCE, type Roster, type Update } from "./presence-wire.ts";

type Props = {
	socket: RefObject<WebSocket | null>;
	box: RefObject<HTMLDivElement | null>;
	viewport: RefObject<HTMLDivElement | null>;
	running: boolean;
};

function send(socket: WebSocket | null, command: string) {
	if (socket?.readyState === WebSocket.OPEN) socket.send(PRESENCE + command);
}

/** A live screen's own channel, never a new address, call or permission. No coordinates before opt-in. */
export function PresenceView({ socket, box, viewport, running }: Props) {
	const { t } = useMessages(presenceMessages);
	const [roster, setRoster] = useState<Roster>();
	const [surface, setSurface] = useState<HTMLDivElement | null>(null);
	const [points, setPoints] = useState<Record<string, Point>>({});
	useEffect(() => {
		const wire = socket.current;
		if (!wire) return;
		const expiry = new Map<string, number>();
		const clear = (id: string) => {
			window.clearTimeout(expiry.get(id));
			expiry.delete(id);
			setPoints(({ [id]: _, ...rest }) => rest);
		};
		const receive = ({ data }: MessageEvent) => {
			if (typeof data !== "string" || !data.startsWith(PRESENCE)) return;
			const update: Update = JSON.parse(data.slice(PRESENCE.length));
			if ("people" in update) {
				for (const id of expiry.keys()) if (!update.people.some((peer) => peer.id === id)) clear(id);
				return setRoster(update);
			}
			const { id, point } = update;
			if (!point) return clear(id);
			window.clearTimeout(expiry.get(id));
			expiry.set(
				id,
				window.setTimeout(() => clear(id), 3000),
			);
			setPoints((points) => ({ ...points, [id]: point }));
		};
		wire.addEventListener("message", receive);
		send(wire, "join");
		return () => {
			wire.removeEventListener("message", receive);
			for (const timer of expiry.values()) window.clearTimeout(timer);
		};
	}, [socket]);

	if (!roster) return null;
	const controlling = roster.people.some((peer) => peer.control && peer.self);
	const busy = roster.hidden === "control" || roster.people.some((peer) => peer.control);
	return (
		<div className={styles.bar} data-noca-presence="">
			<ul className={styles.people} aria-label={t("people")} data-selectable="">
				{running && !busy && <li>{t("noca")}</li>}
				{roster.people.map(({ id, name, control, self }) => (
					<li key={id}>
						<bdi>{self ? t("self") : name || t("hidden")}</bdi> · {t(control ? "control" : "watch")}
					</li>
				))}
				{roster.hidden && (
					<li>
						{t("hidden")} · {t(roster.hidden)}
					</li>
				)}
			</ul>
			<Button
				density="compact"
				hierarchy={surface ? "secondary" : "tertiary"}
				aria-pressed={!!surface}
				onClick={() => {
					setPoints({});
					setSurface(surface ? null : viewport.current);
				}}
			>
				{t("pointers")}
			</Button>
			{busy && !controlling && (
				<Button
					density="compact"
					hierarchy="secondary"
					disabled={roster.requested}
					onClick={() => send(socket.current, "request")}
				>
					{t(roster.requested ? "sent" : "request")}
				</Button>
			)}
			{controlling && roster.requested && <output>{t("notice")}</output>}
			{surface && createPortal(<Pointers {...{ socket, box, surface, roster, points }} />, surface)}
		</div>
	);
}

type Layer = Pick<Props, "socket" | "box"> & { surface: HTMLDivElement; roster: Roster; points: Record<string, Point> };

/** The actual canvas, not the pane: noVNC letterboxes it, and local zoom may pan it outside the viewport. */
function Pointers({ socket, box, surface, roster, points }: Layer) {
	const [image, setImage] = useState<{ canvas: DOMRect; frame: DOMRect }>();
	useLayoutEffect(() => {
		const target = box.current;
		const canvas = target?.querySelector("canvas");
		const wire = socket.current;
		if (!target || !canvas || !wire) return;
		const measure = () =>
			setImage({ canvas: canvas.getBoundingClientRect(), frame: surface.getBoundingClientRect() });
		const observer = new ResizeObserver(measure);
		observer.observe(canvas);
		observer.observe(surface);
		target.addEventListener("noca-viewport", measure);
		measure();
		const stop = share(wire, target, canvas);
		return () => {
			stop();
			observer.disconnect();
			target.removeEventListener("noca-viewport", measure);
		};
	}, [socket, box, surface]);
	return (
		<div className={styles.overlay} aria-hidden="true">
			{image &&
				roster.people.map(({ name, id }) => {
					const point = points[id];
					if (!name || !point) return null;
					const { canvas, frame } = image;
					const left = canvas.x - frame.x + canvas.width * point.x;
					const top = canvas.y - frame.y + canvas.height * point.y;
					if (left < 0 || left > frame.width || top < 0 || top > frame.height) return null;
					return (
						<span key={id} className={styles.pointer} data-noca-pointer="" style={{ left, top }}>
							<bdi data-left={left > frame.width / 2 || undefined} data-up={top > frame.height / 2 || undefined}>
								{name}
							</bdi>
						</span>
					);
				})}
		</div>
	);
}

/** Observe, never intercept or synthesize input. Touch controls publish their own normalized pointer. */
function share(wire: WebSocket, box: HTMLElement, canvas: HTMLCanvasElement) {
	let timer: number | undefined;
	let pending: string | undefined;
	let visible = false;
	const clear = () => {
		window.clearTimeout(timer);
		timer = pending = undefined;
		if (visible) send(wire, "clear");
		visible = false;
	};
	const offer = ({ x, y }: Point) => {
		if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return clear();
		pending = `${Math.round(x * 10000)}:${Math.round(y * 10000)}`;
		if (timer !== undefined) return;
		timer = window.setTimeout(() => {
			if (pending) send(wire, pending);
			visible = true;
			timer = pending = undefined;
		}, POINT_MS + 20);
	};
	const events = new AbortController();
	const options = { signal: events.signal, capture: true, passive: true };
	box.addEventListener(
		"pointermove",
		(event) => {
			if (event.pointerType === "touch") return;
			const rect = canvas.getBoundingClientRect();
			offer({ x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height });
		},
		options,
	);
	box.addEventListener("noca-pointer", (event) => offer((event as CustomEvent<Point>).detail), options);
	box.addEventListener(
		"pointerleave",
		(event) => {
			if (event.pointerType !== "touch") clear();
		},
		options,
	);
	box.addEventListener("pointercancel", clear, options);
	window.addEventListener("blur", clear, options);
	document.addEventListener("visibilitychange", clear, options);
	send(wire, "on");
	return () => {
		events.abort();
		window.clearTimeout(timer);
		send(wire, "off");
	};
}
