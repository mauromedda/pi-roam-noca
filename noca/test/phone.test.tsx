import assert from "node:assert/strict";
import { it } from "node:test";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import { Target, TargetView } from "../contract.ts";
import { endPhone, inputSeen, phoneFixture, phoneOpen } from "./phone.node.ts";

async function phone(options: { watch?: boolean; italian?: boolean } = {}) {
	const { watch, italian } = options;
	const page = await componentPage({
		colorScheme: watch ? "dark" : "light",
		...(italian ? { expectErrors: "Pi 1.12.0 lacks pi.things.notGiven in Italian" } : {}),
	});
	await page.setViewport({ width: 390, height: 844, phone: true });
	const machine = (await page.things.placesIn(page.pi)).find((r) => r.kind === ThisDevice.name)!.thing;
	const id = await page.make(Target, {
		input: { machine, runtime: "native", sandbox: "pi-native", vm: "desk-1", agentStart: false },
	});
	await phoneFixture();
	page.show(id, TargetView);
	const button = (name: string) => page.screen.getByRole<HTMLButtonElement>("button", { name });
	const press = async (name: string) =>
		page.user.click(await page.screen.findByRole("button", { name }, { timeout: 9000 }));
	const live = () =>
		waitFor(
			() => {
				const canvas = document.querySelector<HTMLCanvasElement>("[data-noca-screen] canvas");
				assert.ok(canvas && canvas.width === 16 && canvas.clientWidth > 0);
				return canvas;
			},
			{ timeout: 9000 },
		);
	await press(watch ? "View desktop" : "Take control");
	const canvas = await live();
	return { page, button, press, canvas, live };
}

/** A finger's coordinates relative to the original visible frame, including through a pan. */
function fingers(canvas: HTMLCanvasElement) {
	const rect = canvas.getBoundingClientRect();
	function point(type: string, id: number, x: number, y: number) {
		canvas.dispatchEvent(
			new PointerEvent(`pointer${type}`, {
				pointerType: "touch",
				pointerId: id,
				bubbles: true,
				cancelable: true,
				clientX: rect.left + rect.width * x,
				clientY: rect.top + rect.height * y,
			}),
		);
	}
	return {
		point,
		tap(x: number, y: number) {
			point("down", 1, x, y);
			point("up", 1, x, y);
		},
		pinch() {
			point("down", 1, 0.35, 0.5);
			point("down", 2, 0.65, 0.5);
			point("move", 1, 0.2, 0.5);
			point("move", 2, 0.8, 0.5);
			point("up", 2, 0.8, 0.5);
			point("up", 1, 0.2, 0.5);
			assert.ok(
				Math.abs(canvas.getBoundingClientRect().width - 2 * rect.width) < 1,
				`${canvas.getBoundingClientRect().width} of ${rect.width}`,
			);
		},
	};
}

it("pinches and pans locally, maps direct touch through zoom and never drives a watched desktop", async () => {
	const { page, canvas, press, live } = await phone({ watch: true });
	try {
		assert.ok(!page.screen.queryByRole("button", { name: "Keyboard" }));
		await page.loaded();
		const watch = fingers(canvas);
		watch.tap(0.7, 0.4);
		watch.pinch();
		await press("Fit screen");
		await press("Take control");
		await page.screen.findByRole("button", { name: "Keyboard" }, { timeout: 9000 });
		const desktop = await live();
		assert.deepEqual(await inputSeen(), { pointers: [], up: [], down: [] });
		const { point, pinch, tap } = fingers(desktop);
		let moves = 0;
		desktop.closest("[role=application]")!.addEventListener("noca-viewport", () => moves++);
		pinch();
		assert.equal(
			desktop.dispatchEvent(new CustomEvent("gesturestart", { cancelable: true, detail: { type: "pinch" } })),
			false,
		);
		const before = desktop.getBoundingClientRect();
		point("down", 1, 0.5, 0.5);
		point("move", 1, 0.7, 0.5);
		point("up", 1, 0.7, 0.5);
		assert.ok(moves >= 2 && desktop.getBoundingClientRect().left > before.left);
		tap(0.5, 0.5);
		await waitFor(async () =>
			assert.deepEqual(await inputSeen(), {
				pointers: [
					[1, 6, 4],
					[0, 6, 4],
				],
				down: [],
				up: [],
			}),
		);
		await press("Fit screen");
		await press("Full screen");
		await page.setViewport({ width: 844, height: 390, phone: true });
		await page.loaded();
		await waitFor(() => {
			const rect = desktop.getBoundingClientRect();
			assert.ok(rect.height > 0 && rect.height < 390 && Math.abs(rect.width / rect.height - 16 / 9) < 0.01);
		});
		fingers(desktop).tap(0.8, 0.4);
		await waitFor(async () =>
			assert.deepEqual((await inputSeen()).pointers.slice(-2), [
				[1, 12, 3],
				[0, 12, 3],
			]),
		);
		await press("Close desktop");
	} finally {
		await endPhone();
	}
});

it("moves a relative pointer, right-clicks, scrolls and releases drag lock on blur or mode change", async () => {
	const { page, canvas, press, button } = await phone({ italian: true });
	try {
		await press("Touch controls");
		await press("Trackpad");
		const { point, tap } = fingers(canvas);
		point("down", 1, 0.1, 0.4);
		point("move", 1, 0.31, 0.4);
		point("up", 1, 0.31, 0.4);
		await press("Right click");
		tap(0.1, 0.1);
		await waitFor(async () =>
			assert.deepEqual((await inputSeen()).pointers.slice(-2), [
				[4, 11, 4],
				[0, 11, 4],
			]),
		);
		point("down", 1, 0.2, 0.65);
		point("down", 2, 0.8, 0.65);
		point("move", 1, 0.2, 0.47);
		point("move", 2, 0.8, 0.47);
		point("up", 1, 0.2, 0.47);
		point("up", 2, 0.8, 0.47);
		await waitFor(async () =>
			assert.deepEqual((await inputSeen()).pointers.slice(-2), [
				[16, 11, 4],
				[0, 11, 4],
			]),
		);
		// The first finger alone would appear to be a pinch. With both, it is a horizontal scroll.
		point("down", 1, 0.2, 0.5);
		point("down", 2, 0.7, 0.5);
		point("move", 1, 0.3, 0.5);
		point("move", 2, 0.8, 0.5);
		point("up", 1, 0.3, 0.5);
		point("up", 2, 0.8, 0.5);
		await waitFor(async () => assert.deepEqual((await inputSeen()).pointers.at(-2), [32, 11, 4]));
		for (const leave of [() => window.dispatchEvent(new Event("blur")), () => press("Direct touch")]) {
			await press("Drag lock");
			tap(0.4, 0.4);
			await waitFor(async () => assert.deepEqual((await inputSeen()).pointers.at(-1), [1, 11, 4]));
			await leave();
			await waitFor(async () => assert.deepEqual((await inputSeen()).pointers.at(-1), [0, 11, 4]));
			assert.equal(button("Drag lock").getAttribute("aria-pressed"), "false");
		}
		canvas.dispatchEvent(new MouseEvent("mousedown", { button: 0, buttons: 1, bubbles: true }));
		window.dispatchEvent(new Event("blur"));
		await waitFor(async () =>
			assert.deepEqual((await inputSeen()).pointers.slice(-2), [
				[1, 0, 0],
				[0, 0, 0],
			]),
		);
		assert.equal(document.getElementById("noVNC_mouse_capture_elem")?.style.display, "none");
		await page.setLanguage("de");
		await page.screen.findByRole("button", { name: "Rechtsklick" });
		await page.setLanguage("it");
		await page.screen.findByRole("button", { name: "Clic destro" });
		await press("Chiudi desktop");
		for (const error of page.errors)
			assert.deepEqual(error, {
				kind: "fallback",
				namespace: "pi.things",
				locale: "it",
				key: "notGiven",
				used: undefined,
			});
	} finally {
		await endPhone();
	}
});

function paste(input: HTMLInputElement, text: string) {
	const clipboardData = new DataTransfer();
	clipboardData.setData("text/plain", text);
	input.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
}

it("commits accented input once, keeps the keyboard on rotation and cancels held keys and queued paste", async () => {
	const { page, canvas, press, button } = await phone();
	try {
		canvas.focus();
		await page.user.keyboard("{Shift>}");
		await press("Keyboard");
		await page.user.keyboard("{/Shift}");
		const field = page.screen.getByRole<HTMLInputElement>("textbox", { name: "Type on the desktop" });
		assert.ok(document.activeElement === field);
		await waitFor(async () => assert.ok((await inputSeen()).up.includes(0xffe1)));
		field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
		field.value = "e";
		field.dispatchEvent(new InputEvent("input", { isComposing: true, bubbles: true }));
		await page.setViewport({ width: 844, height: 390, phone: true });
		await page.loaded();
		await waitFor(() => {
			const rect = field.getBoundingClientRect();
			assert.ok(rect.bottom <= innerHeight && rect.top >= 0 && rect.height > 0);
		});
		assert.ok(document.activeElement === field);
		field.dispatchEvent(new CompositionEvent("compositionend", { data: "é", bubbles: true }));
		field.value = "é";
		field.dispatchEvent(new InputEvent("input", { inputType: "insertFromComposition", bubbles: true }));
		assert.equal(field.value, "");
		await press("Ctrl");
		await press("Left arrow");
		assert.equal(button("Ctrl").getAttribute("aria-pressed"), "false");
		await press("Tab");
		await press("Escape");
		await press("Enter");
		const expected = [0xffe1, 0xe9, 0xffe3, 0xff51, 0xff09, 0xff1b, 0xff0d];
		await waitFor(async () => assert.deepEqual((await inputSeen()).down, expected));
		assert.ok(document.activeElement === field);
		paste(field, "àB\n");
		await page.screen.findByText(/Check the special characters/);
		expected.push(0xe0, 0x42);
		assert.deepEqual((await inputSeen()).down, expected);
		paste(field, "€€€€€€");
		await waitFor(async () => assert.ok((await inputSeen()).down.includes(0x010020ac)));
		fingers(canvas).tap(0.7, 0.5);
		const interrupted = (await inputSeen()).down;
		await new Promise((r) => setTimeout(r, 350));
		assert.deepEqual((await inputSeen()).down, interrupted);
		assert.ok(interrupted.length < expected.length + 6);
		expected.push(...interrupted.slice(expected.length));
		paste(field, "not sent");
		window.dispatchEvent(new Event("blur"));
		await page.user.keyboard("{Escape}");
		await waitFor(() => assert.ok(document.activeElement === button("Keyboard")));
		await press("Keyboard");
		paste(field, "C");
		await waitFor(async () => assert.deepEqual((await inputSeen()).down, [...expected, 0x43]));
		await waitFor(() => assert.ok(!button("Paste").disabled));
		paste(field, "not replayed");
		button("Close desktop").click();
		// The previous controller still reserves the pipe while key releases drain. Wait for
		// the VNC endpoint, not a timer or an automatic retry of the control request.
		await waitFor(async () => assert.equal(await phoneOpen(), 0), { timeout: 5000 });
		await press("Take control");
		await press("Keyboard");
		await page.user.keyboard("d");
		await waitFor(async () => assert.deepEqual((await inputSeen()).down, [...expected, 0x43, 0x64]));
		await press("Close desktop");
	} finally {
		await endPhone();
	}
});
