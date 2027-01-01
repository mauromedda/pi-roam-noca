import assert from "node:assert/strict";
import { it } from "node:test";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor, within } from "@testing-library/dom";
import { Target, TargetView } from "../contract.ts";
import { screenEnd, screenFixture, screenSeen } from "./desktop.node.ts";

// Two independently opened views of the registered target, like two tabs signed in as the same person.
function Pair() {
	const page = usePageView();
	return (
		<div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", height: "100%" }}>
			<PageView current page={page} />
			<PageView current page={page} />
		</div>
	);
}

async function showDesktop(page: Awaited<ReturnType<typeof componentPage>>) {
	const machine = (await page.things.placesIn(page.pi)).find((r) => r.kind === ThisDevice.name)!.thing;
	const id = await page.make(Target, {
		input: { machine, runtime: "native", sandbox: "pi-native", vm: "desk-1", agentStart: false },
	});
	await screenFixture("s3cret");
	page.show(id, TargetView);
}

it("shows named pointers and a request without passing spectator input to VNC, clears both on close", async () => {
	const page = await componentPage({ colorScheme: "dark", viewport: { width: 1100, height: 800, phone: false } });
	try {
		await showDesktop(page);
		await page.screen.findByRole("button", { name: "View desktop" });
		page.render(<Pair />);
		await waitFor(() => assert.equal(document.querySelectorAll("[data-noca-pane]").length, 2));
		const [left, right] = document.querySelectorAll<HTMLElement>("[data-noca-pane]");
		assert.ok(left && right);
		const watch = within(left);
		const drive = within(right);
		const button = (name: string) => ({ name });
		const share = button("Share pointers");
		assert.equal(document.querySelector("[data-noca-presence]"), null);
		assert.equal((await screenSeen()).open, 0);
		await page.user.click(watch.getByRole("button", button("View desktop")));
		const sharing = await watch.findByRole("button", share);
		assert.equal(sharing.getAttribute("aria-pressed"), "false");
		await page.user.click(drive.getByRole("button", button("Take control")));
		await drive.findByRole("button", share);
		await watch.findByRole("button", button("Request control"));
		assert.equal((await screenSeen()).open, 2);
		assert.equal(watch.getByText(page.name).parentElement?.textContent, `${page.name} · In control`);
		assert.equal(drive.getByText(page.name).parentElement?.textContent, `${page.name} · Watching`);
		await page.user.click(drive.getByRole("button", share));
		sharing.focus();
		await page.user.keyboard("{Enter}");
		await waitFor(() => assert.equal(sharing.getAttribute("aria-pressed"), "true"));
		const source = left.querySelector("canvas")!;
		const dest = right.querySelector("canvas")!;
		const marker = () => right.querySelector<HTMLElement>("[data-noca-pointer]");
		const aligned = (x: number, y: number) =>
			waitFor(() => {
				const pointer = marker();
				assert.equal(pointer?.textContent, page.name);
				assert.equal(getComputedStyle(pointer!).pointerEvents, "none");
				const dot = pointer!.getBoundingClientRect();
				const image = dest.getBoundingClientRect();
				assert.ok(Math.abs(dot.x + dot.width / 2 - (image.x + image.width * x)) < 2);
				assert.ok(Math.abs(dot.y + dot.height / 2 - (image.y + image.height * y)) < 2);
			});
		source.style.transform = "scale(0.75)"; // a margin inside the watching viewport is not part of the image
		const rect = source.getBoundingClientRect();
		source.dispatchEvent(
			new PointerEvent("pointermove", {
				pointerType: "mouse",
				clientX: rect.x + rect.width * 0.3,
				clientY: rect.y + rect.height * 0.6,
			}),
		);
		await aligned(0.3, 0.6);
		// Local zoom/pan, then a resized canvas on rotation. No additional pointer movement.
		const target = right.querySelector('[role="application"]')!;
		dest.style.transform = "translateX(120%)";
		target.dispatchEvent(new CustomEvent("noca-viewport"));
		await waitFor(() => assert.equal(marker(), null));
		dest.style.transform = "translate(16px, -12px) scale(1.25)";
		target.dispatchEvent(new CustomEvent("noca-viewport"));
		await aligned(0.3, 0.6);
		await page.setViewport({ width: 770, height: 1024, phone: false });
		await aligned(0.3, 0.6);
		const picture = source.getBoundingClientRect();
		source.dispatchEvent(
			new PointerEvent("pointermove", { pointerType: "mouse", clientX: picture.x - 4, clientY: picture.y + 8 }),
		);
		await waitFor(() => assert.equal(marker(), null));
		source.dispatchEvent(new CustomEvent("noca-pointer", { bubbles: true, detail: { x: 0.75, y: 0.4 } }));
		await aligned(0.75, 0.4);
		await page.user.click(watch.getByRole("button", button("Request control")));
		await drive.findByText(/Control requested\. Release control/);
		await watch.findByRole("button", button("Control requested"));
		assert.equal(
			(await screenSeen()).types.some((type) => type === 4 || type === 5 || type === 255),
			false,
		);
		source.dispatchEvent(new CustomEvent("noca-pointer", { bubbles: true, detail: { x: 0.5, y: 0.5 } }));
		await aligned(0.5, 0.5);
		// Closing the other view must not end the controller's physical drag.
		dest.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, buttons: 1 }));
		const capture = document.getElementById("noVNC_mouse_capture_elem");
		assert.ok(capture && capture.style.display !== "none");
		watch.getByRole("button", button("Close desktop")).click();
		await waitFor(() => {
			assert.equal(marker(), null);
			assert.equal(drive.queryByText(/Control requested/), null);
			assert.equal(drive.queryByText(page.name), null);
		});
		assert.ok(capture.isConnected && capture.style.display !== "none");
		window.dispatchEvent(new MouseEvent("mouseup"));
		await page.setRole("viewer");
		await waitFor(async () => assert.equal((await screenSeen()).open, 0));
	} finally {
		page.render(null);
		await screenEnd();
	}
});

for (const [language, view, toggle, close] of [
	["it", "Vedi desktop", "Condividi puntatori", "Chiudi desktop"],
	["de", "Desktop ansehen", "Zeiger teilen", "Desktop schließen"],
] as const) {
	it(`keeps presence and its opt-in usable on a narrow ${language} screen`, async () => {
		const page = await componentPage({
			language,
			colorScheme: "light",
			viewport: { width: 360, height: 800, phone: true },
			...(language === "it" ? { expectErrors: "Pi 1.12.0 lacks pi.things.notGiven in Italian" } : {}),
		});
		try {
			await showDesktop(page);
			await page.user.click(await page.screen.findByRole("button", { name: view }));
			const button = await page.screen.findByRole("button", { name: toggle });
			const bar = document.querySelector<HTMLElement>("[data-noca-presence]")!;
			assert.ok(bar.scrollWidth <= bar.clientWidth);
			button.focus();
			for (const pressed of ["true", "false"]) {
				await page.user.keyboard("{Enter}");
				await waitFor(() => assert.equal(button.getAttribute("aria-pressed"), pressed));
				assert.equal(document.activeElement, button);
			}
			await page.user.click(page.screen.getByRole("button", { name: close }));
			await waitFor(async () => assert.equal((await screenSeen()).open, 0));
			for (const error of page.errors)
				assert.deepEqual(error, {
					kind: "fallback",
					namespace: "pi.things",
					locale: "it",
					key: "notGiven",
					used: undefined,
				});
		} finally {
			page.render(null);
			await screenEnd();
		}
	});
}
