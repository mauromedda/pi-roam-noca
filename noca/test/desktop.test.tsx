import assert from "node:assert/strict";
import { it } from "node:test";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { KindMake } from "@earendil-works/pi-roam/v1/web/kit";
import { waitFor, within } from "@testing-library/dom";
import { Target, TargetView } from "../contract.ts";
import { nocaPlugin } from "../plugin.ts";
import {
	activeAttempt,
	assertAliasBlocked,
	calls,
	desktopFixture,
	missingStart,
	screenDrop,
	screenEnd,
	screenFixture,
	screenInput,
	screenSeen,
	taskCalls,
	taskStatus,
} from "./desktop.node.ts";

/** The target's own page: what Elanor says for screen readers lies outside it, and would be found twice. */
const inPane = () => within(document.querySelector<HTMLElement>("[data-noca-pane]")!);
/** The card of the task at hand. */
const card = () => document.querySelector<HTMLElement>("[data-noca-card]");

it("opens without executing, keeps a refused task draft and withdraws controls on access loss", async () => {
	const page = await componentPage({ as: "editor" });
	const machine = (await page.things.placesIn(page.pi)).find((r) => r.kind === ThisDevice.name)!.thing;
	const id = await page.make(Target, {
		input: { machine, runtime: "native", sandbox: "pi-native", vm: "desk-1", agentStart: false },
	});
	page.show(id, TargetView);
	const start = await page.screen.findByRole("button", { name: "Start task" });
	await page.loaded();
	const acts = [
		"start",
		"pause",
		"resume",
		"inspect",
		"stop",
		"status",
		"openScreen",
		"setAskEveryStep",
		"refresh",
		"answer",
		"again",
	];
	assert.ok(!page.calls.log.some((c) => c.contract === Target.name && acts.includes(c.method)));
	assert.ok(card() === null, "no task before a press");
	assert.ok(inPane().getByText(/Check target.*desktop system/));
	const query = document.querySelector<HTMLTextAreaElement>("[data-noca-query]")!;
	await page.user.type(query, "Observe");
	await page.setViewport({ width: 390, height: 844, phone: true });
	page.calls.refuse(Target, "start", new Error("Target changed"));
	await page.user.click(start);
	await waitFor(() => assert.match(document.body.textContent ?? "", /Target changed/));
	assert.equal(query.value, "Observe");
	const starts = page.calls.log.filter((c) => c.method === "start" && c.contract === Target.name);
	assert.equal(starts.length, 1);
	await page.setRole("viewer");
	await waitFor(() => assert.equal(page.screen.queryByRole("button", { name: "Start task" }), null));
	await page.screen.findByText(/pi-native · Native/); // a viewer still sees what this target is
});

it("warns about Codex tool access before submitting and Escape preserves the draft", { timeout: 6000 }, async () => {
	const page = await componentPage({
		language: "it",
		colorScheme: "dark",
		expectErrors: "Pi 1.12.0 lacks two built-in Italian strings; check exact fallbacks below",
	});
	const machine = (await page.things.placesIn(page.pi)).find((r) => r.kind === ThisDevice.name)!.thing;
	const id = await page.make(Target, {
		input: { machine, runtime: "codex", sandbox: "sandbox-2", vm: "desk-1", agentStart: false },
	});
	page.show(id, TargetView);
	await page.screen.findByRole("button", { name: "Avvia attività" });
	const query = document.querySelector<HTMLTextAreaElement>("[data-noca-query]")!;
	await page.user.type(query, "Osserva");
	const start = page.screen.getByRole("button", { name: "Avvia attività" });
	start.focus();
	await page.user.keyboard("{Enter}");
	const go = await waitFor(() => {
		const found = document.querySelector<HTMLElement>("[data-things-confirm-go]");
		assert.ok(found);
		return found;
	});
	assert.match(go.closest("[role=dialog]")?.textContent ?? "", /Codex esegue strumenti senza chiedere approvazioni/);
	await page.user.keyboard("{Escape}");
	await waitFor(() => assert.ok(document.activeElement === start));
	assert.equal(query.value, "Osserva");
	for (const error of page.errors) {
		assert.ok(
			[
				JSON.stringify({ kind: "fallback", namespace: "pi.things", locale: "it", key: "notGiven" }),
				JSON.stringify({ kind: "fallback", namespace: "pi.things.page", locale: "it", key: "cancel" }),
			].includes(JSON.stringify(error)),
			JSON.stringify(error),
		);
	}

	assert.ok(!page.calls.log.some((c) => c.method === "start" && c.contract === Target.name));
});

it(
	"shows the desktop live inside Pi: watching sends no input, control does, and closing ends it",
	{
		timeout: 25000,
	},
	async () => {
		const page = await componentPage({ as: "editor" });
		const machine = (await page.things.placesIn(page.pi)).find((r) => r.kind === ThisDevice.name)!.thing;
		const id = await page.make(Target, {
			input: { machine, runtime: "native", sandbox: "pi-native", vm: "desk-1", agentStart: false },
		});
		await screenFixture("s3cret");
		page.show(id, TargetView);
		const view = await page.screen.findByRole("button", { name: "View desktop" });
		assert.equal(document.querySelector("[data-noca-screen]"), null);
		assert.equal((await screenSeen()).open, 0);
		await page.user.click(view);
		const live = () =>
			waitFor(
				() => {
					const found = document.querySelector<HTMLCanvasElement>('[data-noca-screen="live"] canvas');
					assert.ok(found);
					return found;
				},
				{ timeout: 9000 },
			);
		const canvas = await live();
		await inPane().findByText("Live, watching");
		await inPane().findByText(/nothing you press reaches the VM/);
		await waitFor(() => {
			assert.deepEqual([canvas.width, canvas.height], [16, 9]);
			assert.deepEqual([...canvas.getContext("2d")!.getImageData(3, 3, 1, 1).data], [0, 200, 0, 255]);
		});
		await page.user.click(canvas);
		await page.user.keyboard("a");
		await new Promise((r) => setTimeout(r, 300));
		assert.ok(!(await screenSeen()).types.some((type) => type === 4 || type === 5 || type === 255));

		await page.user.click(page.screen.getByRole("button", { name: "Take control" }));
		await inPane().findByText("Live, in control", {}, { timeout: 9000 });
		await inPane().findByText(/act on the VM/);
		await page.user.click(await live());
		await page.user.keyboard("a");
		await waitFor(async () => {
			const { types, open } = await screenSeen();
			assert.ok(types.includes(5) && types.includes(4));
			assert.equal(open, 1); // the watching connection ended
		});
		// Paste: typed as keys, never as the VM's clipboard, by the shortcut and by the button.
		const field = document.querySelector<HTMLTextAreaElement>("[data-noca-screen] textarea")!;
		(await live()).focus();
		await page.user.keyboard("{Control>}v{/Control}");
		const paste = async (text: string) => {
			const data = new DataTransfer();
			data.setData("text/plain", text);
			field.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
		};
		const before = (await screenSeen()).typed.length;
		await paste("P@ß\n");
		await waitFor(async () =>
			assert.deepEqual(
				(await screenSeen()).typed.slice(before).filter((k) => k < 0xfe00),
				[0x50, 0x40, 0xdf],
			),
		);
		await page.screen.findByText(/Check the special characters/);
		assert.equal(field.value, "");
		// Keys held or pressed while it types stay out of the VM, and it has the keyboard again afterwards.
		const typedBefore = (await screenSeen()).typed.length;
		await paste("xyz");
		assert.equal(document.activeElement, field);
		await page.user.keyboard("q");
		await waitFor(async () =>
			assert.deepEqual(
				(await screenSeen()).typed.slice(typedBefore).filter((k) => k < 0xfe00),
				[0x78, 0x79, 0x7a],
			),
		);
		await waitFor(() => assert.equal(document.activeElement?.tagName, "CANVAS"));
		assert.ok(!(await screenSeen()).types.includes(6));

		// Full screen fills the pane in place of the page; leaving it brings the page back as it was.
		await page.setViewport({ width: 700, height: 420, phone: false });
		const frame = document.querySelector<HTMLElement>("[data-noca-screen]")!;
		const pane = document.querySelector<HTMLElement>("[data-noca-pane]")!;
		const scroller = pane.firstElementChild as HTMLElement;
		const box = (at: HTMLElement) => {
			const { x, y, width, height } = at.getBoundingClientRect();
			return [x, y, width, height].map(Math.round);
		};
		// Settled first: the page is laid out again for the new window.
		await page.loaded();
		let height = 0;
		await waitFor(async () => {
			const last = height;
			await new Promise((r) => setTimeout(r, 200));
			height = scroller.scrollHeight;
			assert.equal(height, last);
		});
		scroller.scrollTop = scroller.scrollHeight; // the end: the first to move if the page got shorter
		const [scrolled, small] = [scroller.scrollTop, box(frame)];
		assert.ok(scrolled > 0);
		const press = (name: string) => page.screen.getByRole<HTMLButtonElement>("button", { name }).click();
		press("Full screen");
		await waitFor(() => assert.deepEqual(box(frame), box(pane)));
		assert.equal(page.screen.queryByRole("button", { name: "Check target" }), null);
		// The picture is scaled into the new space, whole.
		await waitFor(async () => {
			const [, , width, height] = box(await live()) as [number, number, number, number];
			assert.ok(width > 0 && width <= pane.clientWidth && height <= pane.clientHeight, `${width}x${height}`);
			assert.ok(Math.abs(width / height - 16 / 9) < 0.05);
		});
		press("Exit full screen");
		await page.screen.findByRole("button", { name: "Check target" });
		await new Promise((r) => setTimeout(r, 300));
		assert.deepEqual([scroller.scrollTop, box(frame), scroller.scrollHeight], [scrolled, small, height]);
		assert.equal((await screenSeen()).open, 1); // the same connection all along
		// Back at the size it connected at, the picture fills its frame again: noVNC alone keeps the last scale there.
		const filled = async () => {
			const [, , width] = box(await live());
			const [, , room] = box(frame.querySelector<HTMLElement>('[role="application"]')!);
			assert.ok(Math.abs((width ?? 0) - (room ?? 0)) <= 1, `${width} of ${room}`);
		};
		await waitFor(filled);
		await page.setViewport({ width: 1280, height: 900, phone: false });
		await page.loaded();
		await waitFor(filled);
		await page.setViewport({ width: 700, height: 420, phone: false });
		await page.loaded();
		press("Full screen");

		// The connection ends in the middle of a drag: nothing is left over the page.
		(await live()).dispatchEvent(
			new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, buttons: 1 }),
		);
		const layer = () => document.getElementById("noVNC_mouse_capture_elem");
		assert.notEqual(layer()?.style.display, "none");
		// A dropped connection is said, and opening again brings the picture back.
		await screenDrop();
		await inPane().findByText("The desktop connection ended. Open it again.");
		assert.equal(layer(), null);
		await page.screen.findByRole("button", { name: "Check target" }); // never stuck: the page is back
		await page.user.click(page.screen.getByRole("button", { name: "View desktop" }));
		await live();
		await page.screen.findByRole("button", { name: "Full screen" }); // small again
		await page.setRole("viewer");
		await waitFor(() => assert.equal(document.querySelector("[data-noca-screen]"), null));
		await waitFor(async () => assert.equal((await screenSeen()).open, 0), { timeout: 5000 });
		await screenEnd();
	},
);

it("says why a desktop can't be shown", { timeout: 30000 }, async () => {
	const page = await componentPage({ as: "editor" });
	const machine = (await page.things.placesIn(page.pi)).find((r) => r.kind === ThisDevice.name)!.thing;
	const id = await page.make(Target, {
		input: { machine, runtime: "native", sandbox: "pi-native", vm: "desk-1", agentStart: false },
	});
	await screenFixture("wrong");
	page.show(id, TargetView);
	await page.user.click(await page.screen.findByRole("button", { name: "View desktop" }));
	await inPane().findByText("The VM refused NOCA’s saved screen password.", {}, { timeout: 18000 });
	await screenEnd();
});

it(
	"sets the target's own SSH address without connecting, and shows the key to authorize",
	{ timeout: 15000 },
	async () => {
		const page = await componentPage({ as: "editor" });
		const machine = (await page.things.placesIn(page.pi)).find((r) => r.kind === ThisDevice.name)!.thing;
		const id = await page.make(Target, {
			input: { machine, runtime: "native", sandbox: "pi-native", vm: "desk-1", agentStart: false },
		});
		page.show(id, TargetView);
		const count = (method: string) =>
			page.calls.log.filter((c) => c.contract === Target.name && c.method === method).length;
		// Closed while nothing needs the person: the technical details are a press away.
		const details = await page.screen.findByRole("button", { name: "Connection and details" });
		await page.loaded();
		assert.ok(page.screen.queryByRole("button", { name: "Save connection" }) === null);
		await page.user.click(details);
		const save = await page.screen.findByRole<HTMLButtonElement>("button", { name: "Save connection" });
		assert.ok(save.disabled);
		const field = (name: string) => document.querySelector<HTMLInputElement>(`[data-noca-${name}]`)!;
		await page.user.type(field("host"), "127.0.0.1");
		await page.user.clear(field("port"));
		await page.user.type(field("port"), "1");
		await page.user.type(field("user"), "Tester");
		await page.screen.findByText("Linux user names are usually all lowercase.");
		await page.user.clear(field("user"));
		await page.user.type(field("user"), "tester");
		assert.equal(page.screen.queryByText("Linux user names are usually all lowercase."), null);
		await page.user.click(save);
		await page.screen.findByText("tester@127.0.0.1:1");
		assert.match(
			document.querySelector("[data-noca-authorize]")?.textContent ?? "",
			/echo 'restrict ssh-ed25519 [A-Za-z0-9+/=]+ pi-roam-noca' >> ~\/\.ssh\/authorized_keys$/,
		);
		assert.equal(count("checkConnection"), 0);
		// Not tested yet: nothing runs over it, and the machine isn't used behind the person's back.
		assert.ok(page.screen.queryByRole("button", { name: "Check target" }) === null);
		await inPane().findByText("SSH not tested");
		await inPane().findByText("Finish the SSH connection first: test it in this target.");
		// Drawn anew, the details open by themselves, as the connection needs the person: still nothing connects.
		page.render(null);
		page.show(id, TargetView);
		await page.screen.findByRole("button", { name: "Test connection" });
		assert.equal(count("checkConnection"), 0);
		await page.user.click(page.screen.getByRole("button", { name: "Test connection" }));
		await page.screen.findByText(/can’t be reached/);
		await page.user.click(page.screen.getByRole("button", { name: "Use the machine instead" }));
		await page.user.click(await page.screen.findByRole("button", { name: "Remove" }));
		await page.screen.findByRole("button", { name: "Check target" });
		await page.setRole("viewer");
		await waitFor(() => assert.equal(page.screen.queryByRole("button", { name: "Save connection" }), null));
	},
);

/** A Native target on this device, its page shown, with a NOCA that answers. */
async function taskPage(language?: string, screen = false) {
	const page = await componentPage({ as: "editor", ...(language ? { language } : {}) });
	const machine = (await page.things.placesIn(page.pi)).find((r) => r.kind === ThisDevice.name)!.thing;
	const id = await page.make(Target, {
		name: "Travel · East",
		input: { machine, runtime: "native", sandbox: "pi-native", vm: "desk-1", agentStart: false },
	});
	if (screen) await screenFixture("s3cret");
	else await desktopFixture();
	page.show(id, TargetView);
	await page.screen.findByRole("button", { name: "Start task" });
	const state = (wanted: string) => waitFor(() => assert.equal(card()?.dataset.nocaState, wanted), { timeout: 12000 });
	const press = async (name: string) => page.user.click(await inPane().findByRole("button", { name }));
	const begin = async (goal: string) => {
		await page.screen.findByRole("button", { name: "Start task" });
		await page.user.type(document.querySelector<HTMLTextAreaElement>("[data-noca-query]")!, goal);
		await press("Start task");
		await waitFor(() => assert.equal(document.querySelector("[data-noca-query]"), null));
	};
	const offered = () =>
		["Pause", "Resume", "Stop task", "Start again"].filter((name) => inPane().queryByRole("button", { name }));
	return { page, id, state, press, begin, offered };
}
const question = () => document.querySelector<HTMLElement>("[data-noca-question]");

it(
	"works on its own by default, follows the task without a press, and still shows it when drawn anew",
	{
		timeout: 40000,
	},
	async () => {
		const { page, id, state, press, begin, offered } = await taskPage();
		await begin("Find flights");
		await state("running"); // the box closes before the start reaches NOCA
		assert.match(
			(await taskCalls())[0]!,
			/^task start pi-native --task-id pi-[a-z0-9-]+ --approve-tools --query=Find flights$/,
		);
		await inPane().findByText("Find flights");
		await taskStatus("running", undefined, undefined, "Read the results");
		await inPane().findByText("Step 1 of 1: Read the results", {}, { timeout: 15000 });
		await inPane().findByText("Running for less than a minute");
		assert.ok(inPane().getByText(/Pause any running task/));
		assert.equal(inPane().queryByRole("button", { name: "Start task" }), null);
		assert.deepEqual(offered(), ["Pause", "Stop task"]);
		page.render(null); // the panel closed: the server goes on looking
		await taskStatus("completed", undefined, "Three flights.\nNothing was booked.");
		await new Promise((done) => setTimeout(done, 7000));
		page.show(id, TargetView);
		await state("completed");
		assert.ok(inPane().getByText("Took less than a minute"));
		assert.equal(inPane().queryByText(/Pause any running task/), null);
		assert.ok(inPane().getByRole("button", { name: "Start task" }));
		const timing = within(card()!).getByText("Timing");
		assert.ok(timing.closest("details")?.textContent?.includes(card()!.dataset.nocaCard!));
		assert.equal(timing.closest("details")?.open, false);
		assert.ok(timing.getBoundingClientRect().height >= 24);
		timing.focus();
		await page.user.keyboard("{Enter}");
		assert.equal(timing.closest("details")?.open, true);
		assert.ok(within(card()!).getByText("Task requested"));
		assert.ok(timing.closest("details")?.querySelector("time")?.textContent);
		assert.equal(document.querySelector("[data-noca-result]")?.textContent, "Three flights.\nNothing was booked.");
		assert.deepEqual(offered(), ["Start again"]);
		await taskStatus("running");
		await press("Start again");
		await state("running");
		assert.equal((await taskCalls()).length, 2);
		// Stop asks first.
		await press("Stop task");
		await page.screen.findByText("Stop this task? Actions already performed will not be undone.");
		assert.equal((await taskCalls()).length, 2);
		await page.user.click(await waitFor(() => document.querySelector<HTMLElement>("[data-things-confirm-go]")!));
		await state("stopped");
		assert.match((await taskCalls())[2]!, /^task stop/);
	},
);

it("forwards held key and drag releases to VNC before the next controller takes over", async () => {
	const { page } = await taskPage(undefined, true);
	const take = async () => {
		// Role changes can replace the pane. Query the page afresh and use the keyboard so
		// opening the viewer doesn't leave a pointer over the newly mounted canvas.
		const trigger = await page.screen.findByRole("button", { name: "Take control" }, { timeout: 9000 });
		trigger.focus();
		await page.user.keyboard("{Enter}");
		await inPane().findByText("Live, in control", {}, { timeout: 9000 });
		return waitFor(
			() => {
				const canvas = document.querySelector<HTMLCanvasElement>('[data-noca-screen="live"] canvas');
				assert.ok(canvas && canvas.width === 16 && canvas.clientWidth > 0);
				return canvas;
			},
			{ timeout: 9000 },
		);
	};
	try {
		const first = await take();
		// Simulate a controller losing its outbound releases. Chrome may blur the canvas
		// during layout; never let the client's own cleanup stand in for the server's.
		const lost: number[] = [];
		const send = WebSocket.prototype.send;
		try {
			WebSocket.prototype.send = function (data) {
				if (
					data instanceof Uint8Array &&
					data[1] === 0 &&
					((data[0] === 4 && data.length === 8) || (data[0] === 5 && data.length === 6)) &&
					new URL(this.url).pathname.startsWith(`${nocaPlugin.route("screen")}/`)
				) {
					lost.push(data[0]);
					return;
				}
				send.call(this, data);
			};
			first.dispatchEvent(new KeyboardEvent("keydown", { key: "a", code: "KeyA", bubbles: true }));
			first.dispatchEvent(new MouseEvent("mousedown", { button: 0, buttons: 1, bubbles: true, cancelable: true }));
			window.dispatchEvent(new Event("blur"));
		} finally {
			WebSocket.prototype.send = send;
		}
		assert.deepEqual(lost.sort(), [4, 5]);
		const down = [
			[4, 1, 0, 0, 0, 0, 0, 97],
			[5, 1, 0, 0, 0, 0],
		];
		await waitFor(async () => assert.deepEqual(await screenInput(), down), { timeout: 5000 });
		// Only revocation on the server can release the held input at this point.
		await page.setRole("viewer");
		await waitFor(async () => assert.equal((await screenSeen()).open, 0), { timeout: 5000 });
		await waitFor(() => assert.equal(document.querySelector("[data-noca-screen]"), null), { timeout: 5000 });
		const released = await screenInput();
		assert.deepEqual(released.slice(2).sort(), [
			[4, 0, 0, 0, 0, 0, 0, 97],
			[5, 0, 0, 0, 0, 0],
		]);
		await page.setRole("editor");
		const next = await take();
		next.dispatchEvent(new KeyboardEvent("keydown", { key: "b", code: "KeyB", bubbles: true }));
		next.dispatchEvent(new KeyboardEvent("keyup", { key: "b", code: "KeyB", bubbles: true }));
		await waitFor(
			async () =>
				assert.deepEqual(await screenInput(), [...released, [4, 1, 0, 0, 0, 0, 0, 98], [4, 0, 0, 0, 0, 0, 0, 98]]),
			{ timeout: 5000 },
		);
	} finally {
		page.render(null);
		await screenEnd();
	}
});

it("requires a fresh pause and explicit release before a human resume", { timeout: 45000 }, async () => {
	const { page, state, begin, press } = await taskPage(undefined, true);
	try {
		await begin("Look");
		await state("running");
		const task = card()!.dataset.nocaCard!;
		await activeAttempt(task, "running");
		await press("Take control");
		await inPane().findByText(/Pause Native/, {}, { timeout: 8000 });
		assert.equal((await screenSeen()).open, 0);
		await press("Pause");
		await waitFor(async () => assert.equal((await taskCalls()).length, 2));
		await activeAttempt(task, "paused");
		await taskStatus("paused");
		await state("paused");
		await press("Take control");
		await inPane().findByText("Live, in control", {}, { timeout: 9000 });
		const machine = (await page.things.placesIn(page.pi)).find((r) => r.kind === ThisDevice.name)!.thing;
		const alias = await page.make(Target, {
			input: { machine, runtime: "native", sandbox: "pi-native", vm: "desk-1", agentStart: false },
		});
		await assertAliasBlocked(page.team, alias);
		await press("Resume");
		await inPane().findByText(/Someone has control/, {}, { timeout: 8000 });
		assert.equal((await taskCalls()).length, 2);
		const release = await inPane().findByRole("button", { name: "Release control" });
		release.focus();
		await page.user.keyboard("{Enter}");
		await inPane().findByText("Live, watching", {}, { timeout: 9000 });
		assert.equal((await taskCalls()).length, 2);
		await press("Resume");
		await state("running");
		assert.deepEqual((await taskCalls()).slice(1), [
			`task pause pi-native --task-id ${task}`,
			`task start pi-native --task-id ${task}`,
		]);
		page.render(null);
		await waitFor(async () => assert.equal((await screenSeen()).open, 0));
	} finally {
		await screenEnd();
	}
});

it("goes on after a failed page step, says so, and asks nothing of the person", { timeout: 40000 }, async () => {
	const { state, begin, offered } = await taskPage();
	await begin("Find flights");
	await state("running");
	const task = card()?.dataset.nocaCard;
	await taskStatus("awaiting_feedback", [
		"recovery-1",
		"Recovery required (unresolved_action). Interrupted steps: s.",
	]);
	await waitFor(() => assert.notEqual(card()?.dataset.nocaCard, task), { timeout: 12000 });
	await taskStatus("running");
	await waitFor(() => assert.match(card()?.textContent ?? "", /Attempt 2 .*\d+:\d+.*A page step failed/), {
		timeout: 9000,
	});
	assert.equal(question(), null);
	await state("running");
	assert.deepEqual(offered(), ["Pause", "Stop task"]);
});

it(
	"shows what NOCA asks before something lasting, and sends the person's own answer once",
	{ timeout: 40000 },
	async () => {
		const { page, id, state, press, begin } = await taskPage();
		await begin("Find flights");
		await state("running");
		await taskStatus("awaiting_feedback", ["request-1", "[CONFIRM] Book the 106 € flight on example.com?"]);
		await waitFor(() => assert.equal(question()?.dataset.nocaQuestion, "confirm"), { timeout: 12000 });
		await inPane().findByText("NOCA asks for your OK");
		await inPane().findByText("Book the 106 € flight on example.com?");
		await state("awaiting_feedback");
		assert.ok(!(await taskCalls()).some((line) => line.startsWith("task respond")));
		assert.ok(within(card()!).getByText("NOCA needs your answer"));
		for (const el of [card(), question()]) assert.doesNotMatch(el!.textContent!, /Travel · East/);
		await page.things.rename({ thing: id, name: "Renamed" });
		await inPane().findByText("Renamed");
		for (const el of [card(), question()])
			assert.ok(within(el!).getByText("Travel · East · This device · Ubuntu · pi-native"));
		assert.equal(document.querySelector("[data-noca-query]"), null);
		await press("No, don't do it");
		await waitFor(() => assert.equal(question(), null));
		await page.loaded();
		const replies = async () => (await taskCalls()).filter((line) => line.startsWith("task respond"));
		assert.match(
			(await replies())[0]!,
			/--request-id request-1 --message=No\. Do not do that, not later in this run either\./,
		);
		await state("running");

		// Something only the person knows gets words.
		await taskStatus("awaiting_feedback", ["request-2", "Quale aeroporto?"]);
		await inPane().findByText("Quale aeroporto?", {}, { timeout: 12000 });
		const send = inPane().getByRole<HTMLButtonElement>("button", { name: "Send answer" });
		assert.ok(send.disabled);
		await page.user.type(document.querySelector<HTMLTextAreaElement>("[data-noca-reply]")!, "Linate");
		await page.user.click(send);
		await waitFor(() => assert.equal(question(), null));
		await state("running");
		assert.match((await replies())[1]!, /--request-id request-2 --message=Linate$/);
		// Someone without Manage neither answers nor sees it.
		await taskStatus("awaiting_feedback", ["request-3", "Another?"]);
		await inPane().findByText("Another?", {}, { timeout: 12000 });
		await page.setRole("viewer");
		await waitFor(() => assert.equal(question(), null));
	},
);

it("asks before every step only where a person switched that on, and names each step", { timeout: 40000 }, async () => {
	const { page, state, press, begin } = await taskPage();
	await inPane().findByText(/NOCA is told to ask before actions with lasting effects.*not a lock/);
	await page.user.click(await inPane().findByRole("switch", { name: "Ask before every step", checked: false }));
	await inPane().findByRole("switch", { name: "Ask before every step", checked: true });
	await inPane().findByText(/before each browser step and each change/);
	await begin("Open a page");
	await state("running");
	assert.doesNotMatch((await taskCalls())[0]!, /approve-tools/);
	const value = "A".repeat(320);
	await page.setViewport({ width: 320, height: 844, phone: true });
	await taskStatus("awaiting_feedback", [
		"request-1",
		[
			{ tool: "browser", args: { command: "navigate", url: "https://example.com" } },
			{ tool: "browser", args: { command: "input", text: value } },
		],
	]);
	await inPane().findByText("browser · navigate · https://example.com", {}, { timeout: 12000 });
	const ask = question()!;
	assert.ok(within(ask).getByText("Approve or deny these tool calls before continuing."));
	const last = within(ask).getByText(`browser · input · ${value}`);
	assert.ok(last.scrollWidth <= last.clientWidth + 1 && last.scrollHeight <= last.clientHeight + 1);
	assert.ok(last.getBoundingClientRect().right <= innerWidth);
	assert.ok(last.getBoundingClientRect().bottom <= ask.querySelector("button")!.getBoundingClientRect().top);
	await press("Yes, go ahead");
	await waitFor(async () => assert.match((await taskCalls()).join("\n"), /--request-id request-1 --decision=approve/));
	await state("running");
});

it("confirms setting an uncertain start aside without stopping it or replaying the old goal", async () => {
	const page = await componentPage({ as: "editor" });
	const machine = (await page.things.placesIn(page.pi)).find((r) => r.kind === ThisDevice.name)!.thing;
	const id = await page.make(Target, {
		input: { machine, runtime: "native", sandbox: "pi-native", vm: "desk-1", agentStart: false },
	});
	await desktopFixture();
	await missingStart(id);
	page.show(id, TargetView);
	const aside = await page.screen.findByRole("button", { name: "Set aside" });
	assert.equal(inPane().queryByRole("button", { name: "Start task" }), null);
	await page.user.click(aside);
	await page.screen.findByText(/NOCA may still have received this task.*desktop first/);
	await page.user.keyboard("{Escape}");
	await waitFor(() => assert.ok(document.activeElement === aside));
	assert.equal(card()?.dataset.nocaState, "unconfirmed");
	await page.user.click(aside);
	await page.user.click(await waitFor(() => document.querySelector<HTMLElement>("[data-things-confirm-go]")!));
	await waitFor(() => assert.equal(card()?.dataset.nocaState, "setAside"));
	assert.ok(inPane().getByRole("button", { name: "Start task" }));
	assert.equal(inPane().queryByRole("button", { name: "Start again" }), null);
	assert.equal(document.querySelector<HTMLTextAreaElement>("[data-noca-query]")!.value, "");
	assert.deepEqual(await taskCalls(), []);
});

it("learns an old target has no live view and never requests its credentials", async () => {
	const page = await componentPage({ as: "editor" });
	const machine = (await page.things.placesIn(page.pi)).find((r) => r.kind === ThisDevice.name)!.thing;
	const id = await page.make(Target, {
		input: { machine, runtime: "native", sandbox: "pi-native", vm: "desk-1", agentStart: false },
	});
	await desktopFixture(1, "none", true);
	page.show(id, TargetView);
	await page.user.click(await page.screen.findByRole("button", { name: "View desktop" }));
	await inPane().findByText(/No live view here/);
	page.render(null);
	page.show(id, TargetView);
	await inPane().findByText(/No live view here/);
	assert.equal(page.screen.queryByRole("button", { name: "Take control" }), null);
	assert.equal(page.screen.queryByRole("button", { name: "View desktop" }), null);
	assert.ok(page.screen.getByRole("button", { name: "Start task" }));
	assert.doesNotMatch(await calls(), /credentials/);
});

it("finds desktops only on demand, picks more than one and leaves a manual fallback", async () => {
	const page = await componentPage({ as: "editor" });
	const machine = (await page.things.placesIn(page.pi)).find((r) => r.kind === ThisDevice.name)!.thing;
	let current: unknown;
	page.render(
		<KindMake
			kind={Target.name}
			workspace={page.team}
			blocked={false}
			onState={(state) => {
				current = state;
			}}
		/>,
	);
	const find = () => page.screen.getByRole("button", { name: "Find desktops" });
	await page.loaded();
	assert.ok(!page.calls.log.some((c) => c.method === "find"));
	await page.user.click(find());
	await page.screen.findByRole("link", { name: "NVIDIA NOCA" });
	await desktopFixture(1, "none", true);
	await page.user.click(find());
	await page.screen.findByText(/Windows .*pi-native .*Native .*ready/);
	assert.match(document.body.textContent ?? "", /Not linked/);
	assert.match(document.body.textContent ?? "", /macOS .*apple .*Codex/);
	const travel = () => page.screen.getByText("Travel");
	await page.user.click(travel());
	await page.screen.findByText(/No live view here/);
	assert.deepEqual(current, {
		kind: "ready",
		name: "NOCA · Travel",
		input: {
			machine,
			runtime: "native",
			sandbox: "pi-native",
			vm: "desk-1",
			agentStart: false,
			picked: "2026-12-27T18:00:00Z",
		},
	});
	await page.user.type(page.screen.getByPlaceholderText("NOCA · Travel"), "Business travel");
	await page.user.click(page.screen.getByRole("button", { name: "Add Business travel and pick another" }));
	await waitFor(async () =>
		assert.ok((await page.things.placesIn(page.team)).some((r) => r.name === "Business travel")),
	);
	await page.screen.findByText(/Already added here/);
	await page.user.click(find());
	await page.screen.findByText(/Already added here/);
	await page.user.click(page.screen.getByText("mac"));
	assert.deepEqual(current, {
		kind: "ready",
		name: "NOCA · mac",
		input: {
			machine,
			runtime: "codex",
			sandbox: "apple",
			vm: "mac",
			agentStart: false,
			picked: "2026-12-27T18:00:00Z",
		},
	});
	assert.equal(page.screen.queryByText("Allow agents to start tasks"), null);
	await page.user.click(page.screen.getByRole("button", { name: "Enter names by hand" }));
	await page.screen.findByText("Target VM");
	assert.doesNotMatch(await calls(), /credentials|task |sandbox info/);
});
