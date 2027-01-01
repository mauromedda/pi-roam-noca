import { Button, Input, SegmentedControl } from "@earendil-works/elanor-react";
import { useMessages, useNarrowViewport } from "@earendil-works/pi-roam/v1/web";
import { type Ref, type RefObject, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { messages } from "./messages.ts";
import styles from "./phone.module.css";
import { bindKeys, type Paste } from "./phone-keys.ts";
import { phoneMessages } from "./phone-messages.ts";
import screen from "./target.module.css";
import { bindTouch, type Remote, type Button as TouchButton, type TouchMode } from "./touch.ts";

const modifiers = [
	[0xffe3, "ctrl"],
	[0xffe9, "alt"],
	[0xffe1, "shift"],
	[0xffeb, "super"],
] as const;
const special = [
	[0xff51, "left", "←"],
	[0xff52, "up", "↑"],
	[0xff54, "down", "↓"],
	[0xff53, "arrowRight", "→"],
	[0xff09, "tab", "Tab"],
	[0xff1b, "escape", "Esc"],
	[0xff0d, "enter", "↵"],
] as const;

type Element = RefObject<HTMLDivElement | null>;
export type InputHandle = { paste(): void };
type Props = {
	ref: Ref<InputHandle>;
	frame: Element;
	box: Element;
	viewer: RefObject<Remote | undefined>;
	control: boolean;
	setTyping: (typing: boolean) => void;
};

/** Keep the field in reach even where rotation and the OS keyboard change the visual viewport, not the layout. */
function keepVisible(frame: HTMLElement, input: HTMLInputElement) {
	const viewport = window.visualViewport;
	const resize = () => {
		if (document.activeElement !== input) return;
		if (getComputedStyle(frame).position === "absolute") {
			const bottom = viewport ? viewport.offsetTop + viewport.height : innerHeight;
			frame.style.maxHeight = `${Math.max(0, bottom - frame.getBoundingClientRect().top)}px`;
			frame.style.overflowY = "auto";
		}
		input.scrollIntoView({ block: "nearest" });
	};
	const reset = () => {
		frame.style.maxHeight = frame.style.overflowY = "";
	};
	input.addEventListener("focus", resize);
	input.addEventListener("blur", reset);
	window.addEventListener("resize", resize);
	viewport?.addEventListener("resize", resize);
	return () => {
		input.removeEventListener("focus", resize);
		input.removeEventListener("blur", reset);
		window.removeEventListener("resize", resize);
		viewport?.removeEventListener("resize", resize);
		reset();
	};
}

/** Mounted only for a connected view. Touch choices and input queues belong to this viewer, never the target. */
export function ScreenInput({ ref, frame, box, viewer, control, setTyping }: Props) {
	const { t } = useMessages(phoneMessages);
	const { t: label } = useMessages(messages);
	const narrow = useNarrowViewport();
	const [paste, setPaste] = useState<Paste>();
	const [open, setOpen] = useState<"touch" | "keyboard">();
	const [mode, setMode] = useState<TouchMode>("direct");
	const [button, setButton] = useState<TouchButton>();
	const [held, setHeld] = useState<number[]>([]);
	const [zoom, setZoom] = useState(false);
	const field = useRef<HTMLTextAreaElement>(null);
	const soft = useRef<HTMLInputElement>(null);
	const trigger = useRef<HTMLButtonElement>(null);
	const keys = useRef<ReturnType<typeof bindKeys>>(undefined);
	const touch = useRef<ReturnType<typeof bindTouch>>(undefined);
	useImperativeHandle(ref, () => ({ paste: () => keys.current?.paste() }), []);
	useLayoutEffect(() => {
		const root = frame.current;
		const host = box.current;
		const canvas = host?.querySelector("canvas");
		const owner = viewer.current;
		if (!root || !host || !canvas || !owner) return;
		const current = () => (viewer.current === owner ? owner : undefined);
		const gestures = bindTouch(host, canvas, control, current, setButton, setZoom);
		touch.current = gestures;
		const input = soft.current;
		const keyboard =
			control && field.current && input
				? bindKeys(
						root,
						canvas,
						field.current,
						input,
						current,
						gestures.cancel,
						(state) => {
							setTyping(state === "typing");
							setPaste(state);
						},
						setHeld,
					)
				: undefined;
		keys.current = keyboard;
		const stop = input && keepVisible(root, input);
		return () => {
			stop?.();
			keyboard?.destroy();
			gestures.destroy();
			keys.current = touch.current = undefined;
		};
	}, [box, frame, viewer, control, setTyping]);
	useLayoutEffect(() => {
		if (open === "keyboard") soft.current?.focus();
	}, [open]);
	const toggle = (tool: typeof open) => {
		keys.current?.cancel();
		setOpen(open === tool ? undefined : tool);
	};
	const phone = narrow || navigator.maxTouchPoints > 0 || open !== undefined;
	return (
		<>
			{control && (
				<textarea
					ref={field}
					className={paste === "pasteHere" ? screen.pasteField : screen.pasteHidden}
					aria-label={label("pasteHere")}
					placeholder={label("pasteHere")}
					autoComplete="off"
					rows={1}
					tabIndex={paste === "pasteHere" ? 0 : -1}
					value=""
					onChange={() => undefined}
				/>
			)}
			<output className={screen.pasteNote}>{paste && paste !== "pasteHere" ? label(paste) : null}</output>
			{(zoom || (control && phone)) && (
				<div className={styles.row}>
					{control && phone && (
						<>
							<Button aria-expanded={open === "touch"} hierarchy="tertiary" onClick={() => toggle("touch")}>
								{t("touch")}
							</Button>
							<Button
								ref={trigger}
								aria-expanded={open === "keyboard"}
								hierarchy="tertiary"
								onClick={() => toggle("keyboard")}
							>
								{t("keyboard")}
							</Button>
						</>
					)}
					{zoom && (
						<Button hierarchy="tertiary" onClick={() => touch.current?.fit()}>
							{t("fit")}
						</Button>
					)}
				</div>
			)}
			{control && open === "touch" && (
				<div className={styles.row}>
					<SegmentedControl.Root<TouchMode>
						aria-label={t("mode")}
						value={[mode]}
						onValueChange={([next]) => {
							if (!next) return;
							keys.current?.cancel();
							touch.current?.mode(next);
							setMode(next);
						}}
					>
						<SegmentedControl.Item value="direct">{t("direct")}</SegmentedControl.Item>
						<SegmentedControl.Item value="trackpad">{t("trackpad")}</SegmentedControl.Item>
					</SegmentedControl.Root>
					{(["right", "drag"] as const).map((id) => (
						<Button
							key={id}
							aria-pressed={button === id}
							hierarchy={button === id ? "primary" : "secondary"}
							onClick={() => touch.current?.select(button === id ? undefined : id)}
						>
							{t(id)}
						</Button>
					))}
					<p className={screen.hint} data-selectable="">
						{t(
							button === "right"
								? "rightHint"
								: button === "drag"
									? "dragHint"
									: mode === "direct"
										? "directHint"
										: "padHint",
						)}
					</p>
				</div>
			)}
			{control && (
				<div hidden={open !== "keyboard"} className={styles.board}>
					<div className={styles.keys}>
						{modifiers.map(([key, name]) => (
							<Button
								key={key}
								aria-pressed={held.includes(key)}
								hierarchy={held.includes(key) ? "primary" : "secondary"}
								onPointerDown={(event) => event.preventDefault()}
								onClick={() => keys.current?.key(key)}
							>
								{t(name)}
							</Button>
						))}
						{special.map(([key, name, glyph]) => (
							<Button
								key={key}
								aria-label={t(name)}
								hierarchy="secondary"
								onPointerDown={(event) => event.preventDefault()}
								onClick={() => keys.current?.key(key)}
							>
								{glyph}
							</Button>
						))}
					</div>
					<Input
						ref={soft}
						aria-label={t("type")}
						placeholder={t("type")}
						autoCapitalize="none"
						autoCorrect="off"
						autoComplete="off"
						spellCheck={false}
						onKeyDown={(event) => {
							if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
							event.stopPropagation();
							toggle("keyboard");
							trigger.current?.focus();
						}}
					/>
				</div>
			)}
		</>
	);
}
