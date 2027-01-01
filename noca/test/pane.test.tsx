// roam-test: server noca/test/chat.node.ts
import assert from "node:assert/strict";
import { it } from "node:test";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { SessionFrame } from "@earendil-works/pi-roam/v1/web/coding";
import { waitFor, within } from "@testing-library/dom";
import { Target, TargetView } from "../contract.ts";
import { chatFixture } from "./chat.node.ts";
import {
	calls,
	desktopFixture,
	pauseWithQuestion,
	screenDrop,
	screenEnd,
	screenFixture,
	screenSeen,
	taskCalls,
	taskStatus,
} from "./desktop.node.ts";

type Page = Awaited<ReturnType<typeof componentPage>>;
const inPane = () => within(document.querySelector<HTMLElement>("[data-noca-session]")!);
const viewport = { width: 1400, height: 900, phone: false };
const picker = () => inPane().getByRole("button", { name: /^Desktop/ });

async function make(page: Page, mac = false) {
	const machine = (await page.things.placesIn(page.pi)).find((r) => r.kind === ThisDevice.name)!.thing;
	return page.make(Target, {
		name: "Travel",
		input: {
			machine,
			runtime: "native",
			sandbox: mac ? "apple" : "pi-native",
			vm: mac ? "mac" : "desk-1",
			agentStart: false,
		},
	});
}

/** Coding's real session grid, including its registry, '+' menu, stored tabs, and conversation. */
async function open(page: Page, target = "unused") {
	const { session } = await chatFixture(page.team, target);
	page.render(<SessionFrame session={session} />);
	await page.loaded();
	await page.user.click(await page.screen.findByRole("button", { name: /^Add a view/ }));
	await page.user.click(await page.screen.findByRole("menuitem", { name: "NOCA Desktop" }));
	await page.loaded();
	return session;
}

it("opens an empty NOCA Desktop from Coding’s + menu, and only once", async () => {
	const page = await componentPage({ viewport });
	await desktopFixture();
	await open(page);
	assert.ok(inPane().getByRole("heading", { name: "No NOCA desktops in this session" }));
	await page.user.click(page.screen.getAllByRole("button", { name: /^Add a view/ })[0]!);
	await page.screen.findByRole("menuitem", { name: "Files" });
	assert.ok(!page.screen.queryByRole("menuitem", { name: "NOCA Desktop" }));
	await page.user.keyboard("{Escape}");
	assert.equal(await calls(), "");
});

it(
	"switches same-named desktops without moving a task, reconnecting or sharing the selection",
	{ timeout: 40000 },
	async () => {
		const page = await componentPage({ viewport: { ...viewport, width: 2200 } });
		const one = await make(page);
		await make(page, true);
		await screenFixture("s3cret");
		try {
			// The task was already running when the person opened the session pane.
			page.show(one, TargetView);
			await page.user.type(await page.screen.findByRole("textbox", { name: "New task" }), "Check the title");
			await page.user.click(page.screen.getByRole("button", { name: "Start task" }));
			await waitFor(() => assert.ok(document.querySelector('[data-noca-state="running"]')), { timeout: 10000 });
			page.render(null);
			const session = await open(page, one);
			const draft = document.querySelector<HTMLElement>("[contenteditable=true]")!;
			await page.user.type(draft, "Still writing");
			picker().focus();
			await page.user.keyboard("{Enter}{Escape}");
			await waitFor(() => assert.ok(document.activeElement === picker()));
			await page.user.keyboard("{Enter}");
			const desktop = await page.screen.findByRole("menuitemradio", { name: /Travel · This device · desk-1/ });
			assert.ok(page.screen.getByRole("menuitemradio", { name: /Travel · This device · mac/ }));
			await page.user.click(desktop);
			await page.loaded();
			assert.ok(inPane().getByText("This device · Ubuntu"));
			assert.ok(inPane().getByText("Running"));
			assert.ok(inPane().getByRole("button", { name: "Pause" }));
			assert.equal((await screenSeen()).open, 0);
			const view = inPane().getByRole("button", { name: "View desktop" });
			const heading = inPane().getByRole("heading", { name: "Travel" }).getBoundingClientRect();
			const active = inPane().getByRole("article", { name: "Task progress" }).getBoundingClientRect();
			assert.ok(heading.top > picker().getBoundingClientRect().bottom);
			assert.ok(view.getBoundingClientRect().top > heading.bottom);
			assert.ok(active.top > heading.bottom, `task at ${active.top}, heading at ${heading.bottom}`);
			await page.user.click(view);
			await inPane().findByText("Live, watching", {}, { timeout: 9000 });
			assert.equal((await screenSeen()).open, 1);
			await page.user.click(inPane().getByRole("button", { name: "Full screen" }));
			assert.ok(!inPane().queryByRole("button", { name: /^Desktop/ }));
			await page.user.click(inPane().getByRole("button", { name: "Exit full screen" }));
			await page.user.click(picker());
			await page.user.click(await page.screen.findByRole("menuitemradio", { name: /Travel · This device · mac/ }));
			await waitFor(async () => assert.equal((await screenSeen()).open, 0));
			assert.ok(!document.querySelector("[data-noca-screen]"));
			assert.ok(inPane().getByText("There is no task yet."));
			await taskStatus("completed", undefined, "Title found");
			await page.user.click(picker());
			await page.user.click(
				await page.screen.findByRole("menuitemradio", { name: /Travel · This device · desk-1/ }),
			);
			await inPane().findByText("Title found", {}, { timeout: 15000 });
			assert.equal((await taskCalls()).length, 1);
			assert.match(draft.textContent ?? "", /Still writing/);
			page.render(null);
			await page.loaded();
			page.render(<SessionFrame session={session} />);
			await page.loaded();
			assert.ok(inPane().getByText("Choose a desktop"));
			assert.equal(page.calls.log.filter((c) => c.method === "openScreen").length, 1);
		} finally {
			await screenEnd();
		}
	},
);

it("unmounts a live view when access is revoked and never substitutes another target", { timeout: 25000 }, async () => {
	const page = await componentPage({ viewport });
	const id = await make(page);
	await screenFixture("s3cret");
	try {
		const session = await open(page, id);
		assert.ok(inPane().getByText("This device · System not checked"));
		assert.ok(inPane().getByText("There is no task yet."));
		const machine = (await page.things.placesIn(page.pi)).find((r) => r.kind === ThisDevice.name)!.thing;
		await page.things.setSwitch({ workspace: session, item: { kind: "thing", thing: machine }, shown: false });
		await inPane().findByText("Orchestrator unavailable");
		assert.ok(!inPane().queryByRole("button", { name: "Take control" }));
		await page.things.setSwitch({ workspace: session, item: { kind: "thing", thing: machine } });
		await page.loaded();
		assert.equal(await calls(), "");
		await page.user.click(inPane().getByRole("button", { name: "Take control" }));
		await inPane().findByText("Live, in control", {}, { timeout: 9000 });
		await page.setRole("viewer");
		await inPane().findByText(/don’t have permission to use/);
		await waitFor(async () => assert.equal((await screenSeen()).open, 0));
		assert.ok(!inPane().queryByRole("button", { name: "View desktop" }));
		await page.setRole("editor");
		await make(page, true);
		await page.things.setSwitch({ workspace: session, item: { kind: "thing", thing: id }, shown: false });
		await inPane().findByText(/no longer available/);
		assert.ok(!inPane().queryByRole("button", { name: "View desktop" }));
		assert.equal(page.calls.log.filter((c) => c.method === "openScreen").length, 1);
	} finally {
		await screenEnd();
	}
});

it("shows the machine, OS and manual fallback for a desktop without a stream", async () => {
	const page = await componentPage({ viewport, colorScheme: "dark" });
	await desktopFixture(1, "none", true);
	const id = await make(page);
	await open(page, id);
	await page.user.click(inPane().getByRole("button", { name: "View desktop" }));
	await inPane().findByText(/No live view here/);
	assert.ok(inPane().getByText("This device · Windows"));
	assert.ok(!inPane().queryByRole("button", { name: "Take control" }));
	assert.doesNotMatch(await calls(), /credentials/);
	await page.user.click(inPane().getByText("Desktop details"));
	assert.ok(inPane().getByText("pi-native · Native"));
	await page.user.click(inPane().getByRole("button", { name: "Open target" }));
	await page.screen.findByRole("button", { name: "Start task" });
});

it("keeps controls usable on a phone when language and theme change", async () => {
	const page = await componentPage({ viewport, expectErrors: "Pi 1.12 built-in translation fallbacks" });
	await desktopFixture();
	const id = await make(page);
	await open(page, id);
	await page.setViewport({ width: 320, height: 844, phone: true });
	for (const [locale, theme, view, details] of [
		["de", "light", "Desktop ansehen", "Desktop-Details"],
		["it", "dark", "Vedi desktop", "Dettagli del desktop"],
	] as const) {
		page.setLanguage(locale);
		document.documentElement.dataset.colorScheme = theme;
		await page.loaded();
		assert.equal(getComputedStyle(document.documentElement).colorScheme, theme);
		const trigger = await inPane().findByText(details);
		trigger.focus();
		await page.user.keyboard("{Enter}");
		assert.ok(trigger.closest("details")!.open);
		await page.user.keyboard("{Enter}");
		const button = inPane().getByRole("button", { name: view });
		assert.ok(button.getBoundingClientRect().right <= innerWidth);
		assert.ok(button.getBoundingClientRect().left >= 0);
	}
	assert.equal(await calls(), "");
	// Pi 1.12 itself falls back to English in the surrounding session frame. No plugin fallback is expected.
	for (const failure of page.errors)
		assert.match(
			JSON.stringify(failure),
			/^\{"kind":"fallback","namespace":"pi\.[^"]+","locale":"it","key":"[^"]+"\}$/,
		);
});

async function runningChat() {
	const page = await componentPage({ viewport: { ...viewport, width: 2000 }, as: "editor" });
	const machine = (await page.things.placesIn(page.pi)).find((r) => r.kind === ThisDevice.name)!.thing;
	const id = await page.make(Target, {
		name: "Travel",
		input: { machine, runtime: "native", sandbox: "pi-native", vm: "desk-1", agentStart: true },
	});
	return {
		page,
		start: async () => {
			await taskStatus("running");
			await open(page, id);
			assert.equal(await calls(), "");
			await page.user.click(document.querySelector<HTMLElement>("[contenteditable=true]")!);
			await page.user.keyboard("Find flights{Enter}");
			await inPane().findByText("Running", {}, { timeout: 30000 });
		},
	};
}

it(
	"reports a simultaneous human question once even if Pause immediately returns Paused",
	{ timeout: 50000 },
	async () => {
		const { page, start } = await runningChat();
		await desktopFixture();
		await start();
		await pauseWithQuestion();
		await page.user.click(inPane().getByRole("button", { name: "Pause" }));
		await waitFor(() => assert.equal(document.querySelectorAll('[data-noca-news="question"]').length, 1), {
			timeout: 12000,
		});
		assert.ok(page.screen.getByText("Continue with the next page?"));
		assert.ok(!inPane().queryByRole("button", { name: "Resume" }));
		assert.deepEqual(
			(await taskCalls()).map((line) => line.split(" ")[1]),
			["start", "pause"],
		);
	},
);

it("recovers only the pane's watch during a chat task and delivers one result", { timeout: 60000 }, async () => {
	const { page, start } = await runningChat();
	await screenFixture("s3cret");
	try {
		await start();
		await page.user.click(inPane().getByRole("button", { name: "View desktop" }));
		await inPane().findByText("Live, watching", {}, { timeout: 9000 });
		await screenDrop();
		await waitFor(() => assert.ok(document.querySelector('[data-noca-session] [data-noca-screen="recovering"]')));
		await inPane().findByText("Live, watching", {}, { timeout: 9000 });
		await taskStatus("completed", undefined, "Three flights found");
		await inPane().findByText("Three flights found", {}, { timeout: 15000 });
		await waitFor(() => assert.equal(document.querySelectorAll('[data-noca-news="completed"]').length, 1), {
			timeout: 8000,
		});
		assert.match(document.querySelector('[data-noca-news="completed"]')!.textContent!, /Three flights found/);
		assert.equal((await taskCalls()).length, 1);
		assert.equal(page.calls.log.filter((c) => c.method === "openScreen").length, 2);
		const seen = await screenSeen();
		assert.equal(seen.open, 1);
		assert.ok(!seen.types.some((type) => type === 4 || type === 5));
	} finally {
		await screenEnd();
	}
});
