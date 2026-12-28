// The two task icons Pi's own set lacks, drawn as its icons are: 20 px, in the text's colour, decorative.
import type { ReactNode } from "react";

function Icon({ children }: { children: ReactNode }) {
	return (
		<svg aria-hidden="true" fill="currentColor" focusable="false" height="20" viewBox="0 0 20 20" width="20">
			{children}
		</svg>
	);
}
export function PauseIcon() {
	return (
		<Icon>
			<rect height="11" rx="1" width="3.5" x="5" y="4.5" />
			<rect height="11" rx="1" width="3.5" x="11.5" y="4.5" />
		</Icon>
	);
}
export function ResumeIcon() {
	return (
		<Icon>
			<path d="M7 4.6v10.8a.6.6 0 0 0 .92.5l8.3-5.4a.6.6 0 0 0 0-1L7.92 4.1a.6.6 0 0 0-.92.5Z" />
		</Icon>
	);
}
