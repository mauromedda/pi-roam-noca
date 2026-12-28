// A small VNC server for the tests: it checks the password, draws one colour or a still PNG and keeps what it is sent.
import { createServer, type Socket } from "node:net";
import { vncResponse } from "../rfb.ts";

export async function fakeVnc(password: string, png?: Buffer) {
	const width = png?.readUInt32BE(16) ?? 16;
	const height = png?.readUInt32BE(20) ?? 9;
	const head = Buffer.alloc(16);
	head.writeUInt16BE(1, 2);
	head.writeUInt16BE(width, 8);
	head.writeUInt16BE(height, 10);
	let frame: Buffer;
	if (png) {
		// TightPNG: PNG subencoding, then a compact length in three bytes.
		if (png.length >= 1 << 22) throw new Error("PNG too large");
		head.writeInt32BE(-260, 12);
		const size = Buffer.from([0xa0, png.length | 128, (png.length >> 7) | 128, png.length >> 14]);
		frame = Buffer.concat([head, size, png]);
	} else {
		frame = Buffer.concat([head, Buffer.alloc(width * height * 4, Buffer.from([0, 200, 0, 255]))]);
	}
	const seen: number[][] = [];
	const open = new Set<Socket>();
	const server = createServer((socket) => {
		open.add(socket);
		socket.on("close", () => open.delete(socket));
		socket.on("error", () => undefined);
		const challenge = Buffer.from("0123456789abcdef");
		let at = Buffer.alloc(0);
		let step = 0;
		socket.write("RFB 003.008\n");
		socket.on("data", (data) => {
			at = Buffer.concat([at, data]);
			const take = (n: number) => {
				const part = at.subarray(0, n);
				at = at.subarray(n);
				return part;
			};
			for (;;) {
				if (step === 0 && at.length >= 12) {
					take(12);
					socket.write(Uint8Array.of(1, 2));
				} else if (step === 1 && at.length >= 1) {
					take(1);
					socket.write(challenge);
				} else if (step === 2 && at.length >= 16) {
					const ok = take(16).equals(vncResponse(challenge, password));
					socket.write(Uint8Array.of(0, 0, 0, ok ? 0 : 1));
					if (!ok) return void socket.end();
				} else if (step === 3 && at.length >= 1) {
					seen.push([-1, take(1)[0] ?? 0]); // shared
					const name = Buffer.from("test");
					const init = Buffer.alloc(24);
					init.writeUInt16BE(width, 0);
					init.writeUInt16BE(height, 2);
					Buffer.from([32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 16, 8, 0]).copy(init, 4);
					init.writeUInt32BE(name.length, 20);
					socket.write(Buffer.concat([init, name]));
				} else if (step >= 4 && at.length > 0) {
					const type = at[0] ?? 0;
					const size =
						type === 0
							? 20
							: type === 2
								? at.length >= 4
									? 4 + 4 * at.readUInt16BE(2)
									: 1e9
								: type === 3
									? 10
									: type === 4
										? 8
										: type === 5
											? 6
											: type === 255
												? 12
												: -1;
					if (size < 0) throw new Error(`unexpected message ${type}`);
					if (at.length < size) return;
					const message = take(size);
					seen.push([...message]);
					if (type === 3 && (!png || !message[1])) socket.write(frame);
				} else return;
				step++;
			}
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address() as { port: number };
	const close = () => {
		for (const socket of open) socket.destroy();
		server.close();
	};
	return {
		port,
		seen,
		open,
		close,
		types: () => seen.map((m) => m[0]),
		/** The keysyms pressed, in order. */
		typed: () => seen.filter((m) => m[0] === 4 && m[1] === 1).map((m) => Buffer.from(m.slice(4)).readUInt32BE()),
	};
}
