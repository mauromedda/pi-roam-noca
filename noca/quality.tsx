import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { RFB } from "@novnc/novnc";
import { useEffect, useState } from "react";
import { messages } from "./messages.ts";
import styles from "./target.module.css";
import { Sample } from "./watch.ts";

export type Stream = { socket: WebSocket; rfb: RFB };
type Reading = ReturnType<Sample["finish"]> & { time: Date; updated?: Date };

// noVNC 1.5.0 has no public frame event. A true return from this instance's decoder marks one
// complete framebuffer update, including continuous mode. Never count packets, rectangles or paints.
function countFrames(rfb: RFB, completed: () => void) {
	const instance = rfb as RFB & { _framebufferUpdate?: () => boolean };
	const decode = instance._framebufferUpdate;
	if (typeof decode !== "function" || !Object.isExtensible(instance)) return;
	instance._framebufferUpdate = () => {
		const complete = decode.call(rfb);
		if (complete) completed();
		return complete;
	};
	return () => {
		instance._framebufferUpdate = decode;
	};
}

/** Only while the person has the details open. RTT ends at Pi's relay, not at the VM. */
function Readings({ stream: { socket, rfb } }: { stream: Stream }) {
	const { t, locale } = useMessages(messages);
	const [reading, set] = useState<Reading>();
	useEffect(() => {
		const sample = new Sample(performance.now());
		let lastFrame: number | undefined;
		const restore = countFrames(rfb, () => {
			sample.frames++;
			lastFrame = Date.now();
		});
		const receive = ({ data }: MessageEvent) => {
			if (typeof data === "string") sample.answer(data, performance.now());
			else sample.bytes += data.byteLength;
		};
		const probe = () => {
			if (socket.readyState === WebSocket.OPEN) socket.send(sample.ping());
		};
		socket.addEventListener("message", receive);
		probe();
		const id = setInterval(() => {
			set({
				...sample.finish(performance.now(), !!restore),
				time: new Date(),
				...(lastFrame && { updated: new Date(lastFrame) }),
			});
			probe();
		}, 2000);
		return () => {
			clearInterval(id);
			socket.removeEventListener("message", receive);
			restore?.();
		};
	}, [socket, rfb]);
	const format = (n?: number) => (n === undefined ? "—" : Math.round(n).toLocaleString(locale));
	return (
		<div data-selectable="" data-noca-quality="">
			{t("viewerRtt")}: {format(reading?.latency)} ms · {t("viewerIncoming")}: {format(reading?.bytes)} B/s ·{" "}
			{t("viewerFrames")}: {format(reading?.frames)} FPS · {t("viewerSample")}:{" "}
			{reading?.time.toLocaleTimeString(locale) ?? "—"} · {t("lastFrame")}:{" "}
			{reading?.updated?.toLocaleTimeString(locale) ?? "—"}
		</div>
	);
}

export function Quality({ stream }: { stream: Stream }) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	return (
		<details className={styles.quality} onToggle={(event) => setOpen(event.currentTarget.open)}>
			<summary>{t("viewerQuality")}</summary>
			{open && <Readings stream={stream} />}
		</details>
	);
}
