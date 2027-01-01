// The actual registered make form, with no process or provisioner behind the machine fixture.
import assert from "node:assert/strict";
import { it } from "node:test";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { KindMake } from "@earendil-works/pi-roam/v1/web/kit";
import { waitFor } from "@testing-library/dom";
import { Target } from "../contract.ts";
import { begin, calls, end } from "./management.node.ts";

it("management requires an inventory and explicit confirmation; Escape preserves the reviewed operation", async () => {
	const page = await componentPage({
		as: "admin",
		colorScheme: "dark",
		expectErrors: "Pi 1.12.0 lacks the built-in Italian notGiven string; check exact fallback below",
	});
	const machine = (await page.things.placesIn(page.pi)).find((r) => r.kind === ThisDevice.name)!.thing as MachineId;
	await begin(machine);
	try {
		const open = () =>
			page.render(<KindMake kind={Target.name} workspace={page.team} blocked={false} onState={() => {}} />);
		const button = (name: string) => page.screen.findByRole("button", { name });
		open();
		const read = await button("Check resources");
		await page.loaded();
		assert.equal((await calls()).calls.length, 0);
		await page.user.click(read);
		const input = await page.screen.findByPlaceholderText("lab-native");
		await page.user.type(input, "lab");
		page.setLanguage("it");
		await button("Anteprima modifica");
		page.setLanguage("de");
		await button("Änderung prüfen");
		assert.equal((input as HTMLInputElement).value, "lab");
		page.setLanguage("en");
		await page.setViewport({ width: 390, height: 844, phone: true });
		await page.user.click(await button("Preview change"));
		const confirm = await button("Confirm change");
		await page.loaded();
		assert.match(document.body.textContent ?? "", /Create a Native sandbox.*This device.*openshell.*lab/);
		assert.doesNotMatch(document.body.textContent ?? "", /PRIVATE|private-work|192\.0\.2/);
		assert.equal((await calls()).changes.length, 0);
		confirm.focus();
		await page.user.keyboard("{Enter}");
		await waitFor(() => assert.ok(document.querySelector("[data-things-confirm-go]")));
		await page.user.keyboard("{Escape}");
		await waitFor(() => assert.ok(document.activeElement === confirm));
		assert.equal((await calls()).changes.length, 0);
		await page.user.click(confirm);
		const go = await waitFor(() => {
			const found = document.querySelector<HTMLElement>("[data-things-confirm-go]");
			assert.ok(found);
			return found;
		});
		await page.user.click(go);
		await waitFor(() => assert.match(document.body.textContent ?? "", /In progress|Change verified/));
		await page.loaded();
		page.render(null);
		await page.loaded();
		open();
		await page.user.click(await button("Check resources"));
		await waitFor(() => assert.match(document.body.textContent ?? "", /Change verified/));
		assert.deepEqual((await calls()).changes, [
			"sandbox create --name lab --base-tag v0.0.2 --pull-policy always --output json",
		]);
		await page.setRole("editor");
		await page.screen.findByText(/Infrastructure changes require a workspace Admin/);
		assert.ok(page.screen.queryByRole("button", { name: "Check resources" }) === null);
		for (const error of page.errors)
			assert.equal(
				JSON.stringify(error),
				JSON.stringify({ kind: "fallback", namespace: "pi.things", locale: "it", key: "notGiven" }),
			);
	} finally {
		await end();
	}
});

it(
	"discloses credentials, policy and the persistent host relay before a link can be confirmed",
	{ timeout: 20000 },
	async () => {
		const page = await componentPage({ as: "admin" });
		const machine = (await page.things.placesIn(page.pi)).find((r) => r.kind === ThisDevice.name)!.thing as MachineId;
		await begin(machine);
		try {
			page.render(<KindMake kind={Target.name} workspace={page.team} blocked={false} onState={() => {}} />);
			const press = async (name: string | RegExp) =>
				page.user.click(await page.screen.findByRole("button", { name }));
			const pick = async (name: RegExp, option: string) => {
				await page.user.click(await page.screen.findByRole("combobox", { name }, { timeout: 3000 }));
				await page.user.click(await page.screen.findByRole("option", { name: option }, { timeout: 3000 }));
			};
			await press("Check resources");
			await pick(/^Infrastructure change/, "Link a free pair");
			await pick(/^Sandbox/, "work");
			await pick(/^Desktop/, "desk");
			await press("Preview change");
			await press("Confirm change");
			await waitFor(() => assert.ok(document.querySelector("[data-things-confirm-go]")));
			assert.equal(
				page.screen.getAllByText(
					/policy, delivers credentials and installs a persistent host relay for VM transfers and configured host MCP servers/,
				).length,
				2,
			);
			await page.user.keyboard("{Escape}");
			assert.deepEqual((await calls()).changes, []);
		} finally {
			await end();
		}
	},
);
