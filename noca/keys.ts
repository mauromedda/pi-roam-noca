// Pasted text as key presses. It is typed, never put on the VM's clipboard: NOCA's model can read that one.
export const TYPE_MAX = 10_000;
/** Shift, Control, Meta, Alt, Super and AltGr of both sides: let go before typing, as Cmd or Ctrl is held for the paste. */
export const MODIFIERS = [0xffe1, 0xffe2, 0xffe3, 0xffe4, 0xffe7, 0xffe8, 0xffe9, 0xffea, 0xffeb, 0xffec, 0xfe03];

/** The X11 keysym of each character. One final line break goes: copied passwords often carry it, and it would submit. */
export function keysyms(text: string): number[] {
	const keys: number[] = [];
	for (const char of text.replace(/\r\n?/g, "\n").replace(/\n$/, "")) {
		const code = char.codePointAt(0) ?? 0;
		if (char === "\n") keys.push(0xff0d);
		else if (char === "\t") keys.push(0xff09);
		else if (code < 0x20 || (code >= 0x7f && code < 0xa0)) continue;
		else keys.push(code <= 0xff ? code : 0x01000000 | code);
	}
	return keys;
}

/**
 * How long to wait around a key, in milliseconds. A character that isn't on the VM's keyboard is added to its layout
 * first; programs there lose keys that come before they read the new layout.
 */
export const pause = (key: number) => ((key >= 0x20 && key < 0x7f) || key === 0xff0d || key === 0xff09 ? 4 : 80);
