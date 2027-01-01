import { keysyms, MODIFIERS, pause, TYPE_MAX } from "./keys.ts";
import type { Remote } from "./touch.ts";

export type Paste = "typing" | "pasteHere" | "pasteLong" | "pasteCheck";
const delay = (key: number) => (key >= 0xff00 && key <= 0xffff ? 4 : pause(key));

/** A short-lived keyboard: no text, scheduled strokes or deferred clipboard reads outlive its focus or connection. */
export function bindKeys(
	frame: HTMLElement,
	canvas: HTMLCanvasElement,
	field: HTMLTextAreaElement,
	soft: HTMLInputElement,
	current: () => Remote | undefined,
	releaseDrag: () => void,
	status: (paste?: Paste) => void,
	modifiers: (keys: number[]) => void,
) {
	const listeners = new AbortController();
	const options = { signal: listeners.signal, capture: true };
	let generation = 0;
	let typing = false;
	let composing = false;
	let committed = "";
	let active: number[] = [];
	let timer: number | undefined;
	const physical = new Map<string, KeyboardEvent>();
	const pending: { key: number; held: number[] }[] = [];
	function modify(keys: number[]) {
		active = keys;
		modifiers(keys);
	}
	function cancelText() {
		generation++;
		window.clearTimeout(timer);
		timer = undefined;
		pending.length = 0;
		soft.value = "";
		composing = false;
		committed = "";
		if (typing) status();
		typing = false;
	}
	function cancel() {
		cancelText();
		modify([]);
		releaseDrag();
		// noVNC 1.5 releases physical keys on *window* blur only, not when focus leaves its canvas.
		for (const event of physical.values()) canvas.dispatchEvent(new KeyboardEvent("keyup", event));
		physical.clear();
	}
	const remote = () => {
		const rfb = current()?.rfb;
		return rfb && !rfb.viewOnly ? rfb : undefined;
	};
	const release = () => {
		for (const key of MODIFIERS) remote()?.sendKey(key, null, false);
	};
	function type(keys: number[], paste = false) {
		if (!remote() || !keys.length || typing) return;
		if (pending.length + keys.length > TYPE_MAX) return status("pasteLong");
		const mobile = document.activeElement === soft;
		if (paste) {
			if (!mobile) field.focus({ preventScroll: true });
			cancel();
			typing = true;
			status("typing");
		}
		for (const key of keys) {
			pending.push({ key, held: active });
			if (active.length) modify([]); // one-shot: no modifier left pressed while the person thinks
		}
		if (timer !== undefined) return;
		function next() {
			const rfb = remote();
			if (!rfb) return cancel();
			const stroke = pending.shift();
			if (!stroke) {
				timer = undefined;
				if (!typing) return;
				typing = false;
				status(keys.some((key) => pause(key) > 4) ? "pasteCheck" : undefined);
				if (!mobile) rfb.focus({ preventScroll: true });
				return;
			}
			const { key, held } = stroke;
			for (const modifier of held) rfb.sendKey(modifier, null, true);
			rfb.sendKey(key, null);
			for (const modifier of held.toReversed()) rfb.sendKey(modifier, null, false);
			// Leave room on *both* sides of an uncommon symbol for the VM to update its keyboard layout.
			timer = window.setTimeout(next, delay(key) + (pending[0] ? delay(pending[0].key) : 0));
		}
		if (paste) {
			// On Windows noVNC can defer Ctrl for 100 ms while detecting AltGr.
			timer = window.setTimeout(() => {
				release();
				next();
			}, 150);
		} else next();
	}
	function paste(event: ClipboardEvent) {
		event.preventDefault();
		type(keysyms(event.clipboardData?.getData("text/plain") ?? ""), true);
	}
	field.addEventListener("paste", paste, options);
	soft.addEventListener("paste", paste, options);
	frame.addEventListener(
		"keydown",
		(event) => {
			if (event.target === soft || event.target === field) return;
			if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "v") {
				event.stopImmediatePropagation();
				field.focus({ preventScroll: true });
			} else if (event.target === canvas) physical.set(event.code, event);
		},
		options,
	);
	// Touch suppresses native focus changes. Invalidate even a still-pending clipboard read before
	// a tap can redirect its text. Do not clear the touch gesture or a held physical modifier.
	frame.addEventListener("pointerdown", cancelText, options);
	canvas.addEventListener("keyup", (event) => physical.delete(event.code), options);
	field.addEventListener(
		"keyup",
		() => {
			if (!typing && field.tabIndex < 0) {
				release();
				remote()?.focus({ preventScroll: true });
			}
		},
		options,
	);
	// IMEs differ on whether the last input precedes or follows compositionend. Only the commit may type.
	soft.addEventListener(
		"compositionstart",
		() => {
			composing = true;
		},
		options,
	);
	soft.addEventListener(
		"compositionend",
		(event) => {
			soft.value = "";
			if (!composing) return;
			composing = false;
			committed = event.data ?? "";
			type(keysyms(committed));
			queueMicrotask(() => {
				committed = "";
			});
		},
		options,
	);
	soft.addEventListener(
		"input",
		(event) => {
			if (composing || event.isComposing) return;
			const text = soft.value;
			soft.value = "";
			if (text !== committed && document.activeElement === soft && !/Composition|Paste/.test(event.inputType))
				type(keysyms(text));
		},
		options,
	);
	// Backspace on an empty field may produce only beforeinput on a phone.
	soft.addEventListener(
		"beforeinput",
		(event) => {
			if (composing || event.isComposing) return;
			if (event.inputType === "deleteContentBackward" || event.inputType === "insertLineBreak") {
				event.preventDefault();
				type([event.inputType === "insertLineBreak" ? 0xff0d : 0xff08]);
			}
		},
		options,
	);
	soft.addEventListener(
		"keydown",
		(event) => {
			if (composing || event.isComposing || (event.key !== "Enter" && event.key !== "Backspace")) return;
			event.preventDefault();
			type([event.key === "Enter" ? 0xff0d : 0xff08]);
		},
		options,
	);
	frame.addEventListener(
		"focusout",
		(event) => {
			if (
				event.target === canvas ||
				event.target === field ||
				event.target === soft ||
				!frame.contains(event.relatedTarget as Node | null)
			)
				cancel();
		},
		options,
	);
	window.addEventListener("blur", cancel, { signal: listeners.signal });
	document.addEventListener("visibilitychange", cancel, options);
	return {
		cancel,
		key(key: number) {
			if (typing || composing) return;
			if (MODIFIERS.includes(key)) modify(active.includes(key) ? active.filter((k) => k !== key) : [...active, key]);
			else type([key]);
		},
		paste() {
			const before = generation;
			void (navigator.clipboard?.readText?.() ?? Promise.reject()).then(
				(text) => {
					if (generation === before) type(keysyms(text), true);
				},
				() => {
					if (generation !== before || !remote()) return;
					status("pasteHere");
					field.focus({ preventScroll: true });
				},
			);
		},
		destroy() {
			cancel();
			listeners.abort();
		},
	};
}
