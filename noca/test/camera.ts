import { mock } from "node:test";
import { Browser } from "@earendil-works/pi-roam/v1/testing";
import { server as chatServer } from "./chat.node.ts";

// Component tests run inside Chrome. Keep the driver's handle in Node so we can save its screenshots.
export let camera: Browser;
export function server() {
	const start = Browser.start.bind(Browser);
	mock.method(
		Browser,
		"start",
		async () => {
			camera = await start();
			return camera;
		},
		{ times: 1 },
	);
	return chatServer();
}
