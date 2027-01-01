import assert from "node:assert/strict";
import { it } from "node:test";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { KindMake } from "@earendil-works/pi-roam/v1/web/kit";
import { waitFor } from "@testing-library/dom";
import { Target } from "../contract.ts";
import { beginSetup, endSetup, setupCalls } from "./setup.node.ts";

it(
	"the make form checks one account on demand, confirms synthetic inputs and keeps a manual draft",
	{ timeout: 20000 },
	async () => {
		const page = await componentPage({ as: "editor" });
		const machine = (await page.things.placesIn(page.pi)).find((r) => r.kind === ThisDevice.name)!.thing as MachineId;
		await beginSetup(machine);
		try {
			await page.make(Target, {
				name: "My travel desktop",
				input: { machine, runtime: "native", sandbox: "work", vm: "desk", agentStart: false },
			});
			page.render(<KindMake kind={Target.name} workspace={page.team} blocked={false} onState={() => {}} />);
			await page.loaded();
			await page.user.click(page.screen.getByRole("button", { name: "Enter names by hand" }));
			const sandbox = page.screen.getByPlaceholderText<HTMLInputElement>("pi-native");
			await page.user.type(sandbox, "test-draft");
			const guide = page.screen.getByText("Guided setup and diagnostics");
			guide.focus();
			await page.user.keyboard("{Enter}");
			await page.loaded();
			assert.deepEqual(await setupCalls(), []);
			const check = page.screen.getByRole("button", { name: "Check status" });
			check.focus();
			await page.user.keyboard("{Enter}");
			await page.screen.findByText(/My travel desktop/);
			await page.user.click(page.screen.getByText(/Travel \(desk\)/));
			await page.screen.findByText(/terminal :8002 · Ready/);
			assert.match(document.body.textContent ?? "", /Link recorded by NOCA · Busy/);
			assert.doesNotMatch(document.body.textContent ?? "", /PRIVATE/);
			await page.setViewport({ width: 390, height: 844, phone: true });
			const run = page.screen.getByRole("button", { name: "Run a test" });
			assert.ok(guide.closest("details")!.scrollWidth <= 390);
			await page.user.click(run);
			await page.screen.findByText(/billable requests/);
			const preview = document.querySelector("[role=dialog]")!.textContent ?? "";
			assert.match(preview, /report_color/);
			assert.match(preview, /127\.0\.0\.1:8090\/v1\/chat\/completions/);
			assert.match(preview, /noca\/planning .*model.example.*noca\/general .*model.example/);
			await page.user.keyboard("{Escape}");
			await waitFor(() => assert.ok(document.activeElement === run));
			assert.ok(!(await setupCalls()).some((c) => c.startsWith("post")));
			await page.user.click(run);
			await page.user.click(await page.screen.findByRole("button", { name: "Send test" }));
			await page.screen.findByText(/noca\/general · Correct color and tool call/);
			assert.equal(sandbox.value, "test-draft");
			assert.deepEqual(
				(await setupCalls()).filter((c) => c.startsWith("post")),
				["post native noca/planning", "post native noca/general"],
			);
			await page.setRole("viewer");
			await waitFor(() => assert.ok(!document.body.textContent?.includes("My travel desktop")));
		} finally {
			page.render(null);
			await endSetup();
		}
	},
);

it("localizes setup without a command on open or a language change", async () => {
	const page = await componentPage({
		as: "editor",
		colorScheme: "dark",
		language: "de",
		expectErrors: "Pi 1.12.0 lacks the built-in Italian notGiven string",
	});
	page.render(<KindMake kind={Target.name} workspace={page.team} blocked={false} onState={() => {}} />);
	await page.user.click(await page.screen.findByText("Einrichtung und Diagnose"));
	await page.screen.findByRole("button", { name: "Status prüfen" });
	page.setLanguage("it");
	await page.screen.findByRole("button", { name: "Verifica stato" });
	assert.ok(!page.calls.log.some((c) => c.method === "check" || c.method === "testModel"));
	for (const error of page.errors)
		assert.deepEqual(error, {
			kind: "fallback",
			namespace: "pi.things",
			locale: "it",
			key: "notGiven",
			used: undefined,
		});
});
