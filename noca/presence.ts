import { randomUUID } from "node:crypto";
import { POINT_MS, type Point, PRESENCE, type Roster, type Update } from "./presence-wire.ts";

type View = {
	resource: string;
	thing: string;
	workspace: string;
	binding: string;
	name: string;
	control: boolean;
};
type Peer = {
	id: string;
	context: string;
	name: string;
	control: boolean;
	requested: boolean;
	pointers: boolean;
	last?: string;
	send: (frame: string) => void;
};

const encode = (update: Update) => PRESENCE + JSON.stringify(update);

/** Never name people through another target or place. Nor send changes that would let someone count them. */
function refresh(room: Set<Peer>) {
	for (const me of room) {
		if (me.last === undefined) continue; // wait for the page to subscribe
		const roster: Roster = { people: [], requested: me.requested };
		// A send can drop a slow connection. Always iterate the still-live set.
		for (const peer of room) {
			if (me.control && peer.requested) roster.requested = true;
			if (me.context !== peer.context) {
				if (peer.control) roster.hidden = "control";
				else roster.hidden ??= "watch";
			} else {
				roster.people.push({ id: peer.id, name: peer.name, control: peer.control, self: peer === me });
			}
		}
		const frame = encode(roster);
		if (me.last === frame) continue;
		me.last = frame;
		me.send(frame);
	}
}

/** One per Screens. Only authenticated, established views join. Closing a screen withdraws its requests too. */
export class Presence {
	readonly #rooms = new Map<string, Set<Peer>>();

	connect({ resource, workspace, thing, binding, name, control }: View, send: Peer["send"]) {
		const room = this.#rooms.get(resource) ?? new Set<Peer>();
		this.#rooms.set(resource, room);
		const me: Peer = {
			id: randomUUID(),
			context: JSON.stringify([workspace, thing, binding]),
			name: name.trim().slice(0, 100),
			control,
			requested: false,
			pointers: false,
			send,
		};
		room.add(me);
		refresh(room);

		// No pointer history, not even for a newly joined viewer. One clear per visible pointer at most.
		let visible = false;
		let next = 0;
		const move = (point: Point | null) => {
			if (!visible && !point) return;
			visible = !!point;
			const frame = encode({ id: me.id, point });
			for (const peer of room) {
				if (peer !== me && peer.context === me.context && peer.pointers) peer.send(frame);
			}
		};
		return {
			read(text: string) {
				if (!room.has(me) || !text.startsWith(PRESENCE) || text.length > 32) return;
				const command = text.slice(PRESENCE.length);
				if (me.last === undefined) {
					if (command !== "join") return;
					me.last = "";
					return refresh(room);
				}
				if (command === "request") {
					// A notice, never a grant. A requester has to stay connected until release.
					if (control || me.requested || ![...room].some((peer) => peer.control)) return;
					me.requested = true;
					return refresh(room);
				}
				if (command === "on" || command === "off") {
					me.pointers = command === "on";
					if (!me.pointers) move(null);
					return;
				}
				if (!me.pointers) return;
				if (command === "clear") return move(null);
				const now = performance.now();
				if (now < next) return;
				const match = /^(\d{1,5}):(\d{1,5})$/.exec(command);
				if (!match) return;
				const x = Number(match[1]) / 10000;
				const y = Number(match[2]) / 10000;
				if (x > 1 || y > 1) return;
				next = now + POINT_MS;
				move({ x, y });
			},
			close: () => {
				if (!room.delete(me)) return;
				if (!room.size) this.#rooms.delete(resource);
				if (control) for (const peer of room) peer.requested = false;
				refresh(room);
			},
		};
	}
}
