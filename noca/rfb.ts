// The server's side of a live desktop: it signs in to the VM's VNC server, so its password never reaches a page, and
// reads every message a page sends, so a page that may only watch can't type or click whatever its script does.
// RFC 6143 (RFB 3.8); anything unknown ends the connection.
import { createCipheriv } from "node:crypto";

export type RelayEnd = "auth" | "protocol";
type Out = (bytes: Uint8Array) => void;

/** VNC authentication: DES with each password byte's bits reversed. Three equal keys make triple DES plain DES. */
export function vncResponse(challenge: Uint8Array, password: string) {
	const key = Buffer.alloc(8);
	Buffer.from(password, "latin1").copy(key, 0, 0, 8);
	for (let i = 0; i < 8; i++) {
		let bits = 0;
		for (let b = 0; b < 8; b++) if ((key[i] ?? 0) & (1 << b)) bits |= 0x80 >> b;
		key[i] = bits;
	}
	const cipher = createCipheriv("des-ede3-ecb", Buffer.concat([key, key, key]), null).setAutoPadding(false);
	const response = Buffer.concat([cipher.update(challenge), cipher.final()]);
	key.fill(0);
	return response;
}

const VERSION = Buffer.from("RFB 003.008\n");
const NONE = 1;
const VNC = 2;
// Not offered to the VM: its wider pointer messages, clipboards of either side, and keys by their place on the
// keyboard: the VM would read them in its own layout, so a person's "@" could arrive as another character.
const DROPPED_ENCODINGS = new Set([-316, 0xc0a1e5ce | 0, -258]);
const TEXT_MAX = 1_048_576;
// RFB has no acknowledgement for key or pointer events. Give the last releases time to leave the pipe.
export const INPUT_DRAIN_MS = 250;

// Each step is recorded before its answer goes out, so a reply that comes back at once meets the next step.
export class RfbRelay {
	readonly #password: string;
	readonly #control: () => boolean;
	readonly #held = new Map<number, Buffer>();
	#drag?: Buffer;
	#lastUp = -Infinity;
	readonly #toVm: Out;
	readonly #toPage: Out;
	readonly #end: (why: RelayEnd) => void;
	#vm = Buffer.alloc(0);
	#page = Buffer.alloc(0);
	#vmStep: "version" | "types" | "challenge" | "result" | "open" | "ended" = "version";
	#pageStep: "waiting" | "version" | "type" | "init" | "open" | "ended" = "waiting";

	constructor(at: { password: string; control: () => boolean; toVm: Out; toPage: Out; end: (why: RelayEnd) => void }) {
		this.#password = at.password;
		this.#control = at.control;
		this.#toVm = at.toVm;
		this.#toPage = at.toPage;
		this.#end = at.end;
	}

	/** Retire input first. Release only keys and buttons we actually forwarded, never queued page data. */
	release() {
		this.#pageStep = this.#vmStep = "ended";
		this.#page = Buffer.alloc(0);
		// noVNC may have sent its own key/button ups just before closing the socket.
		const drain = this.#held.size > 0 || !!this.#drag || Date.now() - this.#lastUp < INPUT_DRAIN_MS;
		this.#lastUp = -Infinity;
		for (const down of this.#held.values()) {
			down[1] = 0;
			this.#toVm(down);
		}
		this.#held.clear();
		if (this.#drag) {
			this.#drag[1] = 0;
			this.#toVm(this.#drag);
			this.#drag = undefined;
		}
		return drain;
	}

	#fail(why: RelayEnd) {
		if (this.#vmStep === "ended") return;
		this.#vmStep = "ended";
		this.#pageStep = "ended";
		this.#end(why);
	}

	fromVm(bytes: Uint8Array) {
		if (this.#vmStep === "ended") return;
		if (this.#vmStep === "open") {
			this.#toPage(bytes);
			return;
		}
		this.#vm = Buffer.concat([this.#vm, bytes]);
		const take = (n: number) => {
			const part = this.#vm.subarray(0, n);
			this.#vm = this.#vm.subarray(n);
			return part;
		};
		if (this.#vmStep === "version") {
			if (this.#vm.length < 12) return;
			if (!/^RFB 003\.(?:008|889)\n$/.test(take(12).toString("latin1"))) return this.#fail("protocol");
			this.#vmStep = "types";
			this.#toVm(VERSION);
		}
		if (this.#vmStep === "types") {
			const count = this.#vm[0];
			if (count === undefined || this.#vm.length < 1 + count) return;
			const types = take(1 + count).subarray(1);
			const type = types.includes(VNC) ? VNC : types.includes(NONE) ? NONE : undefined;
			if (type === undefined) return this.#fail("protocol");
			this.#vmStep = type === VNC ? "challenge" : "result";
			this.#toVm(Uint8Array.of(type));
		}
		if (this.#vmStep === "challenge") {
			if (this.#vm.length < 16) return;
			const response = vncResponse(take(16), this.#password);
			this.#vmStep = "result";
			this.#toVm(response);
		}
		if (this.#vmStep === "result") {
			if (this.#vm.length < 4) return;
			if (take(4).readUInt32BE() !== 0) return this.#fail("auth");
			this.#vmStep = "open";
			this.#pageStep = "version";
			this.#toPage(VERSION);
		}
	}

	fromPage(bytes: Uint8Array) {
		if (this.#pageStep === "ended") return;
		if (this.#pageStep === "waiting") return this.#fail("protocol");
		this.#page = Buffer.concat([this.#page, bytes]);
		if (this.#pageStep === "version") {
			if (this.#page.length < 12) return;
			this.#page = this.#page.subarray(12);
			this.#pageStep = "type";
			this.#toPage(Uint8Array.of(1, NONE));
		}
		if (this.#pageStep === "type") {
			if (this.#page.length < 1) return;
			if (this.#page[0] !== NONE) return this.#fail("protocol");
			this.#page = this.#page.subarray(1);
			this.#pageStep = "init";
			this.#toPage(Buffer.alloc(4)); // signed in: Pi admitted this person already
		}
		if (this.#pageStep === "init") {
			if (this.#page.length < 1) return;
			this.#page = this.#page.subarray(1);
			this.#pageStep = "open";
			this.#toVm(Uint8Array.of(1)); // always shared: never disconnects another viewer
		}
		while (this.#page.length > 0) {
			const size = this.#size();
			if (size === undefined) return this.#fail("protocol");
			if (this.#page.length < size) return;
			const message = Buffer.from(this.#page.subarray(0, size));
			this.#page = this.#page.subarray(size);
			const passed = this.#pass(message);
			if (passed) this.#toVm(passed);
		}
	}

	/** Both sides have signed in and the page has initialized its shared view. */
	get connected() {
		return this.#pageStep === "open";
	}

	/** The next page message's length; Infinity while its head is incomplete, undefined for one not allowed. */
	#size(): number | undefined {
		const at = this.#page;
		const has = (n: number) => at.length >= n;
		switch (at[0]) {
			case 0:
				return 20;
			case 2:
				if (!has(4)) return Infinity;
				return at.readUInt16BE(2) <= 256 ? 4 + 4 * at.readUInt16BE(2) : undefined;
			case 3:
			case 150:
				return 10;
			case 4:
				return 8;
			case 5:
				return 6;
			case 6: {
				if (!has(8)) return Infinity;
				const length = Math.abs(at.readInt32BE(4));
				return length <= TEXT_MAX ? 8 + length : undefined;
			}
			case 248:
				return has(9) ? 9 + (at[8] ?? 0) : Infinity;
			case 250:
				return 4;
			case 251:
				return has(7) ? 8 + 16 * (at[6] ?? 0) : Infinity;
			default:
				return undefined;
		}
	}

	#pass(message: Buffer): Buffer | undefined {
		switch (message[0]) {
			case 0:
			case 3:
			case 150:
			case 248:
				return message;
			case 2: {
				const kept: Buffer[] = [];
				for (let i = 4; i < message.length; i += 4)
					if (!DROPPED_ENCODINGS.has(message.readInt32BE(i))) kept.push(message.subarray(i, i + 4));
				const head = Buffer.from(message.subarray(0, 4));
				head.writeUInt16BE(kept.length, 2);
				return Buffer.concat([head, ...kept]);
			}
			case 4: {
				if (!this.#control()) return;
				const key = message.readUInt32BE(4);
				if (message[1]) {
					if (this.#held.size >= 256 && !this.#held.has(key)) {
						this.#fail("protocol");
						return;
					}
					this.#held.set(key, Buffer.from(message));
				} else if (this.#held.delete(key)) this.#lastUp = Date.now();
				return message;
			}
			case 5:
				if (!this.#control()) return;
				if (this.#drag && !message[1]) this.#lastUp = Date.now();
				this.#drag = message[1] ? Buffer.from(message) : undefined;
				return message;
			default:
				// Clipboard, power and screen size: NOCA's tasks rely on the size staying as it is.
				return undefined;
		}
	}
}
