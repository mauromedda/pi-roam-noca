import assert from "node:assert/strict";
import { it } from "node:test";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import { Target, TargetView } from "../contract.ts";
import {
	delayView,
	replaceSandbox,
	screenDrop,
	screenEnd,
	screenFixture,
	screenSeen,
	taskCalls,
} from "./desktop.node.ts";

async function watch(run: (page: Awaited<ReturnType<typeof componentPage>>, opened: () => number) => Promise<void>) {
	const page = await componentPage({ as: "editor" });
	const machine = (await page.things.placesIn(page.pi)).find((r) => r.kind === ThisDevice.name)!.thing;
	const id = await page.make(Target, {
		input: { machine, runtime: "native", sandbox: "pi-native", vm: "desk-1", agentStart: false },
	});
	await screenFixture("s3cret");
	try {
		page.show(id, TargetView);
		await page.user.click(await page.screen.findByRole("button", { name: "View desktop" }));
		await waitFor(() => assert.ok(document.querySelector('[data-noca-screen="live"]')), { timeout: 8000 });
		await run(page, () => page.calls.log.filter((c) => c.method === "openScreen").length);
	} finally {
		await screenEnd();
	}
}
const state = (value: string) =>
	waitFor(() => assert.ok(document.querySelector(`[data-noca-screen="${value}"]`)), { timeout: 9000 });

it("measures the live stream, reconnects once and cancels a scheduled retry on close", { timeout: 30000 }, () =>
	watch(async (page, opened) => {
		await page.user.click(await page.screen.findByText("Connection quality"));
		await waitFor(
			() =>
				assert.match(
					document.querySelector("[data-noca-quality]")?.textContent ?? "",
					/\d+ ms .*\d+ B\/s .*\d+ FPS/,
				),
			{ timeout: 5000 },
		);
		assert.equal(opened(), 1);
		await screenDrop();
		await state("recovering");
		await state("live");
		assert.equal(opened(), 2);
		assert.equal((await screenSeen()).open, 1);
		assert.ok(!(await screenSeen()).types.some((type) => type === 4 || type === 5));
		await screenDrop();
		await state("recovering");
		await page.user.click(page.screen.getByRole("button", { name: "Close desktop" }));
		await new Promise((r) => setTimeout(r, 2200));
		assert.equal(opened(), 2);
		assert.equal((await screenSeen()).open, 0);
		assert.deepEqual(await taskCalls(), []);
	}),
);

it("does not recover a watch on a different sandbox behind the same target", { timeout: 25000 }, () =>
	watch(async (_, opened) => {
		await replaceSandbox();
		await screenDrop();
		await waitFor(() => assert.ok(document.querySelector('[data-noca-stage="screenLost"]')), { timeout: 8000 });
		assert.equal(opened(), 2);
		assert.equal((await screenSeen()).open, 0);
		assert.deepEqual(await taskCalls(), []);
	}),
);

it("ignores a late ticket when closed during a retry", { timeout: 25000 }, () =>
	watch(async (page, opened) => {
		await delayView();
		await screenDrop();
		await waitFor(() => assert.equal(opened(), 2), { timeout: 5000 });
		await page.user.click(page.screen.getByRole("button", { name: "Close desktop" }));
		await page.screen.findByRole("button", { name: "View desktop" }, { timeout: 5000 });
		assert.equal((await screenSeen()).open, 0);
		assert.equal(opened(), 2);
	}),
);

it("retires an in-flight recovery handshake on visibility loss and never silently reopens it", { timeout: 20000 }, () =>
	watch(async (page, opened) => {
		await delayView(); // delay both the fresh ticket and the socket's independent recheck
		await screenDrop();
		await state("recovering");
		await state("connecting");
		const area = document.querySelector<HTMLElement>('[data-noca-screen="connecting"]')!;
		area.style.display = "none";
		await page.screen.findByRole("button", { name: "Reconnect" });
		await new Promise((r) => setTimeout(r, 2300));
		assert.equal(opened(), 2);
		assert.equal((await screenSeen()).open, 0);
		assert.deepEqual(await taskCalls(), []);
	}),
);

it("exhausts three automatic retries and waits for a new press", { timeout: 35000 }, () =>
	watch(async (page, opened) => {
		for (let i = 1; i <= 3; i++) {
			await screenDrop();
			await state("recovering");
			await state("live");
			assert.equal(opened(), 1 + i);
			assert.equal((await screenSeen()).open, 1);
		}
		await screenDrop();
		await page.user.click(await page.screen.findByRole("button", { name: "Reconnect" }));
		await state("live");
		assert.equal(opened(), 5);
		assert.deepEqual(await taskCalls(), []);
	}),
);
