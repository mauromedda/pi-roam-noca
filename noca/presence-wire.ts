// Text frames on an open screen. Binary is reserved for RFB. IDs last one connection; never Pi or ticket IDs.
export const PRESENCE = "presence:";
export const POINT_MS = 80;
export type Point = { x: number; y: number };
export type Roster = {
	people: { id: string; name: string; control: boolean; self: boolean }[];
	hidden?: "watch" | "control";
	requested: boolean;
};
export type Update = Roster | { id: string; point: Point | null };
