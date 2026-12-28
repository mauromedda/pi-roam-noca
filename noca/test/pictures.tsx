// roam-test: server noca/test/camera.ts
import assert from "node:assert/strict";
import { it } from "node:test";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { KindMake } from "@earendil-works/pi-roam/v1/web/kit";
import { SessionComposer, Transcript, TranscriptDock } from "@earendil-works/pi-roam/v1/web/transcript";
import { waitFor } from "@testing-library/dom";
import { Target, TargetView } from "../contract.ts";
import { chatFixture } from "./chat.node.ts";
import { taskStatus } from "./desktop.node.ts";
import { begin, capture, end } from "./pictures.node.ts";

it("the desktop, picker and chat for the README", async () => {
	const page = await componentPage({ as: "editor", viewport: { width: 525, height: 556, phone: false } });
	const click = async (name: string) => page.user.click(await page.screen.findByRole("button", { name }));
	async function pictures(name: string) {
		await page.loaded();
		(document.activeElement as HTMLElement)?.blur();
		await page.user.mouse.move({ x: 1, y: 1 });
		await document.fonts.ready;
		for (const theme of ["light", "dark"]) {
			document.documentElement.dataset.colorScheme = theme;
			await new Promise((r) => setTimeout(r, 450));
			await capture(`${name}-${theme}`);
		}
	}
	await begin();
	try {
		page.render(
			<div style={{ padding: 16 }}>
				<KindMake kind={Target.name} workspace={page.team} blocked={false} onState={() => {}} />
			</div>,
		);
		await page.loaded();
		await click("Find desktops");
		await page.user.click(await page.screen.findByText("Travel"));
		await page.user.type(page.screen.getByPlaceholderText("NOCA · Travel"), "Office desktop");
		await pictures("pick");

		const machine = (await page.things.placesIn(page.pi)).find((r) => r.kind === ThisDevice.name)!.thing;
		const make = (name: string) =>
			page.make(Target, {
				name,
				input: { machine, runtime: "native", sandbox: "pi-native", vm: "desk-1", agentStart: true },
			});
		const desk = await make("Office desktop");
		await page.setViewport({ width: 1060, height: 535, phone: false });
		page.show(desk, TargetView);
		await taskStatus("running", undefined, undefined, "Read IANA’s page on example domains");
		await page.user.type(
			await page.screen.findByRole("textbox", { name: "New task" }),
			"Why can I use example.com in a manual? Check the IANA website.",
		);
		await click("Start task");
		await waitFor(() => assert.ok(document.querySelector('[data-noca-state="running"]')), { timeout: 15000 });
		await page.loaded();
		await click("View desktop");
		await waitFor(
			() => {
				const canvas = document.querySelector<HTMLCanvasElement>('[data-noca-screen="live"] canvas');
				assert.ok(canvas?.getContext("2d")?.getImageData(5, 5, 1, 1).data[0]);
			},
			{ timeout: 15000 },
		);
		await pictures("desktop");
		await click("Close desktop");
		await taskStatus("completed", undefined, "IANA reserves example.com for documentation.");
		await page.screen.findByText(/IANA reserves/, {}, { timeout: 15000 });

		const travel = await make("Travel");
		const chat = await chatFixture(page.team, travel);
		await taskStatus("running");
		await page.setViewport({ width: 860, height: 454, phone: false });
		page.render(
			<div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
				<Transcript {...chat} />
				<TranscriptDock>
					<SessionComposer {...chat} />
				</TranscriptDock>
			</div>,
		);
		await page.loaded();
		await page.user.click(document.querySelector<HTMLElement>("[contenteditable=true]")!);
		await page.user.keyboard(
			"Find me a morning flight from Milan to Berlin on 3 June under 120 euros. Ask before booking.{Enter}",
		);
		await waitFor(
			() =>
				assert.match(document.querySelector("[data-transcript-scroller]")?.textContent ?? "", /looking at flights/),
			{ timeout: 30000 },
		);
		await taskStatus("awaiting_feedback", [
			"request-1",
			"[CONFIRM] Book the 08:35 flight from Milan to Berlin on 3 June for €106 on example.com? This is a one-way fare for one adult. It includes a small bag. The ticket is non-refundable.",
		]);
		await waitFor(
			() =>
				assert.ok(
					document.querySelector("[data-noca-question]") && document.querySelector("[data-composer-below] button"),
				),
			{ timeout: 30000 },
		);
		await pictures("question");
		await page.setViewport({ width: 390, height: 794, phone: true });
		page.show(travel, TargetView);
		await page.loaded();
		await pictures("phone");
		// Return the fixture to idle, so the phone page renders the approval setting too.
		await click("Stop task");
		await page.screen.findByText("Stop this task? Actions already performed will not be undone.");
		await page.user.click(document.querySelector<HTMLElement>("[data-things-confirm-go]")!);
		await page.screen.findByRole("button", { name: "Start task" }, { timeout: 5000 });
	} finally {
		await end();
	}
});
