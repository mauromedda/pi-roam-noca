// roam-test: server noca/test/chat.node.ts
import assert from "node:assert/strict";
import { it } from "node:test";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import {
	Composer,
	SessionComposer,
	SessionSideProvider,
	Transcript,
	TranscriptDock,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { waitFor, within } from "@testing-library/dom";
import { Target } from "../contract.ts";
import { chatFixture, postNews, switchAccount } from "./chat.node.ts";
import { calls, desktopFixture, holdStart, slowAnswer, taskCalls, taskStatus } from "./desktop.node.ts";

const details = `Book the 106 € flight from Milan to Berlin on example.com? The outbound flight departs at 08:35 on 3 June. It arrives at 10:15, local time. No flight back is included. This fare is for one adult travelling in economy class with one small bag only. Adding luggage or changing the date costs extra. The booking will use the details in your saved profile and the card ending in 1234. The fare includes all taxes.\n\nBooking reference: `;
const last = "\n\nThis ticket is non-refundable. Shall I buy it now?";
const confirmation = details.padEnd(614 - last.length, "AB34") + last;
const scroller = () => document.querySelector<HTMLElement>("[data-transcript-scroller]")!;
const question = () => document.querySelector<HTMLElement>("[data-noca-question]");
const below = () => document.querySelector<HTMLButtonElement>("[data-composer-below] button");
const card = () => document.querySelector<HTMLElement>("[data-noca-live] [data-noca-card]");
const timeout = 15000;

async function conversation(colorScheme: "light" | "dark") {
	const page = await componentPage({ as: "editor", colorScheme, viewport: { width: 768, height: 600, phone: false } });
	const machine = (await page.things.placesIn(page.pi)).find((r) => r.kind === ThisDevice.name)!.thing;
	const id = await page.make(Target, {
		name: "Flights desktop",
		input: { machine, runtime: "native", sandbox: "pi-native", vm: "desk-1", agentStart: true },
	});
	await desktopFixture();
	await taskStatus("submitted");
	await holdStart(true);
	const chat = await chatFixture(page.team, id);
	const opened: unknown[] = [];
	const open = (thing: unknown) => {
		opened.push(thing);
	};
	const show = (withTranscript = true) =>
		page.render(
			<SessionSideProvider value={{ area: "chat", open }}>
				<div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
					{withTranscript && <Transcript {...chat} />}
					<TranscriptDock>
						<SessionComposer {...chat} />
					</TranscriptDock>
				</div>
			</SessionSideProvider>,
		);
	show();
	await page.loaded();
	// Use the reader’s explicit theme: Pi’s system choice follows the test device.
	document.documentElement.dataset.colorScheme = colorScheme;
	const field = document.querySelector<HTMLElement>("[contenteditable=true]")!;
	await page.user.click(field);
	await page.user.keyboard("Find flights{Enter}");
	// The first tool call also starts Pi’s worker on a cold machine.
	await waitFor(() => assert.equal(card()?.dataset.nocaState, "submitted"), { timeout: 30000 });
	const task = card()!.dataset.nocaCard!;
	assert.ok(within(card()!).getByText("Starting"));
	// The live card is already on screen before NOCA acknowledges the start.
	await holdStart(false);
	assert.ok(!(await calls()).includes("delayed"), "live card waited for the start");
	await waitFor(() => assert.equal(page.screen.getAllByRole("button", { name: "View desktop" }).length, 2), {
		timeout: 5000,
	});
	// Wait for the end of the scripted turn before scrolling up to read history.
	await waitFor(() => assert.match(scroller().textContent ?? "", /looking at flights/), { timeout: 5000 });
	await page.loaded();
	await page.user.mouse.move(scroller());
	await page.user.mouse.wheel(-5000);
	await waitFor(() => assert.ok(scroller().scrollTop <= 1), { timeout: 3000 });
	const earlier = scroller().scrollTop;
	assert.ok(!page.calls.log.some((c) => c.method === "openScreen"));
	assert.equal(below(), null);
	await taskStatus("awaiting_feedback", ["request-1", `[CONFIRM] ${confirmation}`]);
	await waitFor(() => assert.ok(question()), { timeout });
	assert.ok(within(question()!).getByRole("heading", { name: "NOCA asks for your OK" }));
	// Later traffic can push the question out of view, even when it didn't wake the agent.
	await postNews(chat.session, {
		target: id,
		task: "another-task",
		label: "Previous desktop · Mac · Windows · old",
		goal: "The details are ready.",
		state: "completed",
		conclusion: "Additional information about the flight.\n\n".repeat(40),
	});
	await page.screen.findByText("The details are ready.", {}, { timeout: 5000 });
	assert.ok(page.screen.getByText("Previous desktop · Mac · Windows · old"));
	await page.loaded();
	assert.equal(document.activeElement, field);
	assert.ok(Math.abs(scroller().scrollTop - earlier) <= 1);
	return { page, chat, task, id, opened, show };
}

for (const color of ["light", "dark"] as const)
	it(`one actionable question in the registered transcript (${color})`, { timeout: 50000 }, async () => {
		const { page, chat, task, id, opened, show } = await conversation(color);
		assert.equal(document.querySelectorAll("[data-noca-question]").length, 1);
		assert.equal(page.screen.getAllByRole("button", { name: "Yes, go ahead" }).length, 1);
		assert.equal(page.screen.getAllByRole("button", { name: "No, don't do it" }).length, 1);
		const pending = await page.screen.findByRole("button", {
			name: /^NOCA needs your answer · Book the/,
		});
		assert.equal(pending, below());
		assert.ok(within(question()!).getByText("Flights desktop · This device · Ubuntu · pi-native"));
		for (const live of document.querySelectorAll<HTMLElement>("[data-noca-live]")) {
			assert.equal(within(live).getAllByText(/Flights desktop · This device/).length, 1);
			assert.ok(within(live).getByText("Flights desktop · This device · Ubuntu · pi-native"));
		}
		const jump = within(card()!).getByRole("button", { name: "NOCA needs your answer" });
		assert.ok(jump.getBoundingClientRect().height >= 24);
		jump.focus();
		await page.user.keyboard("{Enter}");
		assert.equal(document.activeElement, question());
		assert.deepEqual(opened, []);
		for (const width of [320, 390, 480, 1200]) {
			await page.setViewport({ width, height: 844, phone: width < 700 });
			await page.loaded();
			scroller().scrollTop = scroller().scrollHeight;
			await waitFor(() => assert.ok(question()!.getBoundingClientRect().bottom < 0));
			const viewport = pending.getBoundingClientRect();
			assert.ok(viewport.top > 0 && viewport.bottom <= innerHeight);
			pending.focus();
			await page.user.keyboard("{Enter}");
			const ask = question()!;
			assert.equal(document.activeElement, ask);
			await waitFor(() => assert.ok(ask.getBoundingClientRect().top >= 0 && ask.getBoundingClientRect().top < 70));
			const words = ask.querySelector("p")!;
			assert.equal(words.textContent, confirmation);
			assert.ok(
				within(ask.parentElement!).getByRole("article", {
					description: /Book the 106 € flight.*Shall I buy it now/,
				}),
			);
			assert.ok(words.scrollHeight <= words.clientHeight + 1);
			assert.ok(words.scrollWidth <= words.clientWidth + 1);
			assert.ok(ask.getBoundingClientRect().right <= innerWidth && ask.getBoundingClientRect().left >= 0);
			assert.ok(ask.querySelector("button")!.getBoundingClientRect().top >= words.getBoundingClientRect().bottom);
			assert.equal(getComputedStyle(document.documentElement).colorScheme, color);
		}
		await postNews(chat.session, {
			target: id,
			task,
			goal: "Find flights",
			state: "awaiting_feedback",
			question: { task: "another-attempt", id: "request-1", text: "A previous question" },
		});
		await page.screen.findByText("Question no longer open");
		page.render(null);
		if (color === "dark") {
			for (const where of [
				{ workspace: page.team },
				{ workspace: chat.other, session: chat.other, conversation: chat.conversation },
			]) {
				page.render(<Composer draft="unrelated" where={where} send={async () => {}} />);
				await page.loaded();
				assert.equal(page.screen.queryByRole("button", { name: /^NOCA needs your answer/ }), null);
			}
		}
		show(false);
		await page.loaded();
		await page.user.click(below()!);
		assert.deepEqual(opened, [id]);
		show();
		await page.loaded();
		await waitFor(() => assert.ok(question()));
		assert.equal(document.querySelectorAll("[data-noca-question]").length, 1);
		if (color === "dark") {
			await page.setRole("viewer");
			await page.screen.findAllByText(/no longer have access to this question/);
			await page.loaded();
			assert.equal(question(), null);
			assert.equal(below(), null);
			assert.ok(!document.body.textContent?.includes(confirmation));
			assert.equal(page.screen.queryByRole("button", { name: "View desktop" }), null);
			return;
		}
		await slowAnswer();
		below()!.focus();
		await page.user.keyboard("{Enter}{Tab}");
		assert.equal(document.activeElement, page.screen.getByRole("button", { name: "Yes, go ahead" }));
		await page.user.keyboard("{Tab}");
		assert.equal(document.activeElement, page.screen.getByRole("button", { name: "No, don't do it" }));
		const hold = page.calls.hold(Target, "answer");
		await page.user.keyboard("{Enter}{Enter}");
		const reply = (await hold.made).args[0] as { asked: number };
		assert.ok(reply.asked > 0);
		assert.deepEqual(reply, { task, question: "request-1", asked: reply.asked, agree: false });
		assert.equal(page.calls.log.filter((c) => c.method === "answer").length, 1);
		hold.release();
		for (const state of ["answering", "resuming"]) {
			await waitFor(() => assert.equal(card()?.dataset.nocaState, state), { timeout: 5000 });
			assert.equal(below(), null);
			assert.equal(question(), null);
			assert.equal(page.screen.queryByRole("button", { name: "Resume" }), null);
		}
		await page.loaded();
		await page.screen.findByText("Answered");
		page.render(null);
		show();
		await page.loaded();
		await page.screen.findByText("Answered");
		assert.equal(question(), null);
		assert.equal(below(), null);
		assert.equal((await taskCalls()).filter((l) => l.startsWith("task respond")).length, 1);
		assert.equal((await taskCalls()).filter((l) => l.startsWith("task start")).length, 2);
		await taskStatus("completed", undefined, "Done");
		await waitFor(() => assert.equal(card()?.dataset.nocaState, "completed"), { timeout });
		await switchAccount(page.team, id);
		await page.loaded();
		const live = card()!.closest<HTMLElement>("[data-noca-live]")!;
		assert.ok(within(live).getByText("Flights desktop · owner@other.invalid · System not checked · pi-native"));
		assert.ok(within(card()!).getByText("Flights desktop · This device · Ubuntu · pi-native"));
		assert.ok(within(live).getByRole("button", { name: "View desktop" }));
	});

it("distinguishes identically named desktops asking the same question by sandbox", { timeout: 40000 }, async () => {
	const page = await componentPage({ as: "editor", viewport: { width: 768, height: 800, phone: false } });
	const machine = (await page.things.placesIn(page.pi)).find((r) => r.kind === ThisDevice.name)!.thing;
	const one = await page.make(Target, {
		name: "Travel",
		input: { machine, runtime: "native", sandbox: "pi-native", vm: "desk-1", agentStart: true },
	});
	const two = await page.make(Target, {
		name: "Travel",
		input: {
			machine,
			runtime: "native",
			sandbox: "apple",
			vm: "mac",
			agentStart: true,
		},
	});
	await desktopFixture(1, "none", "both");
	await taskStatus("awaiting_feedback", ["request-1", "[CONFIRM] Book now?"]);
	const chat = await chatFixture(page.team, one, two);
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
	await page.user.keyboard("Compare{Enter}");
	const pending = () => Array.from(document.querySelectorAll<HTMLButtonElement>("[data-composer-below] button"));
	await waitFor(() => assert.equal(pending().length, 2), { timeout: 30000 });
	await waitFor(() => assert.equal(document.querySelectorAll("[data-noca-question]").length, 2));
	await page.setViewport({ width: 390, height: 844, phone: true });
	await page.loaded();
	// The computer was renamed under the live viewer. Its two questions still name the original computer.
	await page.things.rename({ thing: machine, name: "Lab" });
	await page.loaded();
	for (const sandbox of ["pi-native", "apple"]) {
		const label = `Travel · This device · Windows · ${sandbox}`;
		const button = pending().find((b) => b.textContent?.includes(label));
		assert.ok(button);
		await page.user.click(button);
		assert.equal(document.activeElement?.getAttribute("data-noca-question"), "confirm");
		assert.ok(within(document.activeElement as HTMLElement).getByText(label));
		const live = page.screen
			.getByText(`Travel · Lab · Windows · ${sandbox}`)
			.closest<HTMLElement>("[data-noca-live]")!;
		assert.ok(within(live).getByText(label));
	}
	assert.equal(page.screen.queryByRole("button", { name: "View desktop" }), null);
	assert.equal(page.screen.queryByRole("button", { name: "Take control" }), null);
});

it("shows a failed task's unchecked finding separately in the live card and the news", { timeout: 40000 }, async () => {
	const page = await componentPage({ as: "editor" });
	const machine = (await page.things.placesIn(page.pi)).find((r) => r.kind === ThisDevice.name)!.thing;
	const id = await page.make(Target, {
		name: "Travel",
		input: { machine, runtime: "native", sandbox: "pi-native", vm: "desk-1", agentStart: true },
	});
	await desktopFixture();
	await taskStatus("failed", undefined, "model_http_400", "Look up fare");
	const chat = await chatFixture(page.team, id);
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
	await page.user.keyboard("Find flights{Enter}");
	const news = () => document.querySelector<HTMLElement>('[data-noca-news="failed"]');
	await waitFor(() => assert.ok(news()), { timeout: 30000 });
	assert.equal(card()?.dataset.nocaState, "failed");
	for (const el of [news()!, card()!]) {
		assert.ok(within(el).getByText("The model rejected a request (HTTP 400). The input may have been too large."));
		assert.ok(within(el).getByText("NOCA found this but could not finish its own check."));
		assert.ok(within(el).getByText("Found 106 € <b>one way</b>"));
		assert.doesNotMatch(el.textContent ?? "", /model_http_400|private/);
	}
	assert.equal((await taskCalls()).length, 1);
});
