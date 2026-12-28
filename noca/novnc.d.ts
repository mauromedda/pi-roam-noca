declare module "@novnc/novnc" {
	/** What noVNC takes instead of an address: the parts of a WebSocket it uses. */
	export type Channel = {
		binaryType: string;
		readonly protocol: string;
		readonly readyState: number;
		onopen: (() => void) | null;
		onmessage: ((event: { data: ArrayBuffer }) => void) | null;
		onerror: ((event: unknown) => void) | null;
		onclose: ((event: { code: number; reason: string; wasClean: boolean }) => void) | null;
		send(bytes: Uint8Array<ArrayBuffer>): void;
		close(): void;
	};
	export class RFB extends EventTarget {
		constructor(target: HTMLElement, channel: Channel, options?: { shared?: boolean });
		viewOnly: boolean;
		scaleViewport: boolean;
		resizeSession: boolean;
		background: string;
		sendKey(keysym: number, code: string | null, down?: boolean): void;
		disconnect(): void;
		focus(options?: FocusOptions): void;
	}
	/** A CommonJS package: a build hands over the class itself, or the module around it. */
	const module: typeof RFB | { default: typeof RFB };
	export default module;
}
