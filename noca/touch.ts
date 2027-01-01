import type { Channel, RFB } from "@novnc/novnc";

// noVNC 1.5 uses a document-wide capture proxy. Another live view can own it.
export const captured = () => (document as Document & { captureElement?: Element | null }).captureElement;

export type Remote = { rfb: RFB; channel: Channel };
export type TouchMode = "direct" | "trackpad";
export type Button = "right" | "drag";
type Point = { x: number; y: number };
const clamp = (n: number, max = 1) => Math.max(0, Math.min(n, max));
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const middle = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** Resize noVNC's *container*, never the VM. noVNC still scales its own mouse coordinates, including when zoomed. */
export function bindTouch(
	box: HTMLElement,
	canvas: HTMLCanvasElement,
	control: boolean,
	current: () => Remote | undefined,
	buttonChanged: (button?: Button) => void,
	zoomChanged: (zoomed: boolean) => void,
) {
	const surface = box.parentElement!;
	let zoom = 1;
	let center = { x: 0.5, y: 0.5 };
	let cursor = { ...center };
	let mode: TouchMode = "direct";
	let button: Button | undefined;
	let held = false;
	let mouse: MouseEventInit | undefined;
	const place = () => {
		const image = canvas.getBoundingClientRect();
		const frame = surface.getBoundingClientRect();
		surface.style.setProperty("--cursor-x", `${image.left - frame.left + cursor.x * image.width}px`);
		surface.style.setProperty("--cursor-y", `${image.top - frame.top + cursor.y * image.height}px`);
	};
	function layout(anchor = center, at?: Point) {
		const rect = surface.getBoundingClientRect();
		if (!rect.width || !rect.height || !canvas.width || !canvas.height) return;
		const scale = Math.min(rect.width / canvas.width, rect.height / canvas.height) * zoom;
		const axis = (length: number, pixels: number, fraction: number, point: number) => {
			const size = pixels * scale;
			const edge = Math.min(0.5, length / size / 2);
			return edge + clamp(fraction + (length / 2 - point) / size - edge, 1 - edge * 2);
		};
		center = {
			x: axis(rect.width, canvas.width, anchor.x, at ? at.x - rect.left : rect.width / 2),
			y: axis(rect.height, canvas.height, anchor.y, at ? at.y - rect.top : rect.height / 2),
		};
		box.style.width = box.style.height = `${zoom * 100}%`;
		box.style.left = `${((1 - zoom) * rect.width) / 2 + (0.5 - center.x) * canvas.width * scale}px`;
		box.style.top = `${((1 - zoom) * rect.height) / 2 + (0.5 - center.y) * canvas.height * scale}px`;
		const remote = current();
		if (remote) remote.rfb.scaleViewport = true;
		place();
		box.dispatchEvent(new Event("noca-viewport"));
		zoomChanged(zoom > 1);
	}
	const normalized = ({ x, y }: Point) => {
		const rect = canvas.getBoundingClientRect();
		return { x: (x - rect.left) / rect.width, y: (y - rect.top) / rect.height };
	};
	// 1.5 has no public sendPointer. Its synthetic mousedown would put capture over every button until mouseup.
	// Use RFC 6143 §7.5.5 on the very same authenticated channel. The relay checks every input independently.
	function send(mask: number) {
		const remote = current();
		if (!control || !remote || remote.rfb.viewOnly || !canvas.width || !canvas.height) return;
		const x = Math.min(canvas.width - 1, Math.floor(cursor.x * canvas.width));
		const y = Math.min(canvas.height - 1, Math.floor(cursor.y * canvas.height));
		remote.channel.send(Uint8Array.of(5, mask, x >> 8, x, y >> 8, y));
	}
	function move(p: Point) {
		cursor = { x: clamp(p.x), y: clamp(p.y) };
		place();
		box.dispatchEvent(new CustomEvent("noca-pointer", { bubbles: true, detail: { ...cursor } }));
	}
	function select(next?: Button) {
		if (held) send(0);
		held = false;
		button = next;
		buttonChanged(next);
	}

	const fingers = new Map<number, Point>();
	let single: { start: Point; anchor: Point; cursor: Point; moved: boolean } | undefined;
	let pair: { span: number; zoom: number; anchor: Point; from: Point; zooming: boolean } | undefined;
	let update = 0;
	function cancel() {
		cancelAnimationFrame(update);
		update = 0;
		fingers.clear();
		single = pair = undefined;
		select();
		// noVNC captures a physical drag on a page-wide layer. Let its own mouseup handler release it on blur.
		if (mouse) {
			const up = new MouseEvent("mouseup", mouse);
			if (captured() === canvas) window.dispatchEvent(up);
			if (mouse) canvas.dispatchEvent(up);
		}
	}
	function two() {
		update = 0;
		const [a, b] = fingers.values();
		if (!pair || !a || !b) return;
		const mid = middle(a, b);
		const span = distance(a, b);
		// Once pinching, moving the centre pans. Never fall through to scrolling, a click or a VM zoom shortcut.
		if (!control || pair.zooming || Math.abs(span - pair.span) > 10) {
			pair.zooming = true;
			zoom = Math.max(1, clamp((pair.zoom * span) / pair.span, 5));
			layout(pair.anchor, mid);
			return;
		}
		const dx = mid.x - pair.from.x;
		const dy = mid.y - pair.from.y;
		if (Math.max(Math.abs(dx), Math.abs(dy)) < 22) return;
		if (mode === "direct") move(pair.anchor);
		send(Math.abs(dy) >= Math.abs(dx) ? (dy > 0 ? 8 : 16) : dx > 0 ? 32 : 64);
		send(0);
		pair.from = mid;
	}
	function one(p: Point, up: boolean) {
		if (!single) return;
		const { start, anchor } = single;
		const pad = mode === "trackpad";
		if (!pad && (anchor.x < 0 || anchor.x > 1 || anchor.y < 0 || anchor.y > 1)) return;
		if (distance(p, start) > 6) single.moved = true;
		if (single.moved && zoom > 1 && !pad && button !== "drag") return layout(anchor, p);
		if (!single.moved && !up && button !== "drag") return;
		const here = normalized(p);
		if (!control || !pad) move(here);
		else if (single.moved) move({ x: single.cursor.x + here.x - anchor.x, y: single.cursor.y + here.y - anchor.y });
		else move(cursor);
		if (button === "drag") {
			held = true;
			send(1);
		} else if (single.moved) send(0);
		else if (up) {
			send(button === "right" ? 4 : 1);
			send(0);
			select();
		}
	}
	function pointer(event: PointerEvent) {
		if (event.pointerType !== "touch") return;
		event.preventDefault();
		const id = event.pointerId;
		const p = { x: event.clientX, y: event.clientY };
		if (event.type === "pointerdown") {
			if (event.isTrusted) surface.setPointerCapture(id);
			fingers.set(id, p);
			if (fingers.size === 1) {
				single = { start: p, anchor: normalized(p), cursor, moved: false };
				if (button === "drag") one(p, false);
			} else {
				single = pair = undefined;
				select();
				const [a, b] = fingers.values();
				if (fingers.size === 2 && a && b) {
					const from = middle(a, b);
					pair = { span: Math.max(1, distance(a, b)), zoom, anchor: normalized(from), from, zooming: false };
				}
			}
		} else if (fingers.has(id)) {
			if (event.type === "pointercancel" || event.type === "lostpointercapture") return cancel();
			fingers.set(id, p);
			if (pair) {
				// Browsers deliver each finger separately. Classifying half of a parallel scroll looks like a pinch.
				if (event.type === "pointerup") {
					cancelAnimationFrame(update);
					two();
				} else if (!update) update = requestAnimationFrame(two);
			} else one(p, event.type === "pointerup");
			if (event.type === "pointerup") {
				fingers.delete(id);
				single = pair = undefined;
			}
		}
	}
	const listeners = new AbortController();
	const options = { capture: true, signal: listeners.signal, passive: false };
	for (const name of ["pointerdown", "pointermove", "pointerup", "pointercancel", "lostpointercapture"] as const)
		surface.addEventListener(name, pointer, options);
	// noVNC's own touch recognizer translates pinch into Ctrl+wheel. Suppress it and compatibility mouse events.
	for (const name of [
		"touchstart",
		"touchmove",
		"touchend",
		"touchcancel",
		"gesturestart",
		"gesturechange",
		"gesturemove",
		"gestureend",
	])
		surface.addEventListener(
			name,
			(event) => {
				event.preventDefault();
				event.stopPropagation();
			},
			options,
		);
	function physical(event: MouseEvent) {
		if (event.type === "mousedown") {
			cancel();
			mouse = { button: event.button };
		} else if (event.type === "mouseup") mouse = undefined;
		if (mouse) {
			mouse.clientX = event.clientX;
			mouse.clientY = event.clientY;
		}
	}
	for (const name of ["mousedown", "mousemove", "mouseup"] as const) canvas.addEventListener(name, physical, options);
	if (!control) window.addEventListener("blur", cancel, { signal: listeners.signal });
	const resize = new ResizeObserver(() => layout());
	resize.observe(surface);
	return {
		cancel,
		select,
		mode(next: TouchMode) {
			cancel();
			mode = next;
			surface.dataset.touchMode = mode;
			place();
		},
		fit() {
			cancel();
			zoom = 1;
			layout();
		},
		destroy() {
			cancel();
			listeners.abort();
			resize.disconnect();
			delete surface.dataset.touchMode;
			box.style.width = box.style.height = box.style.left = box.style.top = "";
		},
	};
}
