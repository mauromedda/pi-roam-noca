import assert from "node:assert/strict";
import { it } from "node:test";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import { Target, TargetView } from "../contract.ts";
import { replaceSandbox, screenDrop, screenEnd, screenFixture, screenSeen, taskCalls } from "./desktop.node.ts";

it(
	"samples a real watch, recovers over a fresh ticket, and cancels the next retry on close",
	{ timeout: 30000 },
	async () => {
		const page = await componentPage({ as: "editor" });
		const machine = (await page.things.placesIn(page.pi)).find((r) => r.kind === ThisDevice.name)!.thing;
		const id = await page.make(Target, {
			input: { machine, runtime: "native", sandbox: "pi-native", vm: "desk-1", agentStart: false },
		});
		await screenFixture("s3cret");
		try {
			page.show(id, TargetView);
			await page.user.click(await page.screen.findByRole("button", { name: "View desktop" }));
			const state = (value: string) =>
				waitFor(() => assert.ok(document.querySelector(`[data-noca-screen="${value}"]`)), { timeout: 8000 });
			const opened = () => page.calls.log.filter((c) => c.method === "openScreen").length;
			await state("live");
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
		} finally {
			await screenEnd();
		}
	},
);

it("does not recover a watch on a different sandbox behind the same target", { timeout: 25000 }, async () => {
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
		await replaceSandbox();
		await screenDrop();
		await waitFor(() => assert.ok(document.querySelector('[data-noca-stage="screenLost"]')), { timeout: 8000 });
		assert.equal(page.calls.log.filter((c) => c.method === "openScreen").length, 2);
		assert.equal((await screenSeen()).open, 0);
		assert.deepEqual(await taskCalls(), []);
	} finally {
		await screenEnd();
	}
});
