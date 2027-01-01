import { nocaPlugin } from "./plugin.ts";

export const paneMessages = nocaPlugin.messages(
	{
		en: {
			title: "NOCA Desktop",
			desktop: "Desktop",
			choose: "Choose a desktop",
			empty: "No NOCA desktops in this session",
			add: "Add a NOCA desktop target here or share one from a workspace above.",
			removed: "This desktop is no longer available in this session.",
			denied: "You can see this target but don’t have permission to use it.",
			details: "Desktop details",
			open: "Open target",
		},
		it: {
			title: "NOCA Desktop",
			desktop: "Desktop",
			choose: "Scegli un desktop",
			empty: "Nessun desktop NOCA in questa sessione",
			add: "Aggiungi qui un target desktop NOCA o condividine uno da uno spazio di lavoro superiore.",
			removed: "Questo desktop non è più disponibile in questa sessione.",
			denied: "Puoi vedere questo target ma non hai il permesso di usarlo.",
			details: "Dettagli del desktop",
			open: "Apri target",
		},
		de: {
			title: "NOCA Desktop",
			desktop: "Desktop",
			choose: "Desktop auswählen",
			empty: "Keine NOCA-Desktops in dieser Sitzung",
			add: "Füge hier ein NOCA-Desktop-Ziel hinzu oder teile eines aus einem übergeordneten Arbeitsbereich.",
			removed: "Dieser Desktop ist in dieser Sitzung nicht mehr verfügbar.",
			denied: "Du darfst dieses Ziel sehen, aber nicht benutzen.",
			details: "Desktop-Details",
			open: "Ziel öffnen",
		},
	},
	"pane",
);
