import { nocaPlugin } from "./plugin.ts";

export const presenceMessages = nocaPlugin.messages(
	{
		en: {
			people: "People here",
			self: "You",
			watch: "Watching",
			control: "In control",
			hidden: "In use",
			noca: "NOCA · Running",
			pointers: "Share pointers",
			request: "Request control",
			sent: "Control requested",
			notice: "Control requested. Release control to let another person take over.",
		},
		it: {
			people: "Persone presenti",
			self: "Tu",
			watch: "In osservazione",
			control: "Al controllo",
			hidden: "In uso",
			noca: "NOCA · In esecuzione",
			pointers: "Condividi puntatori",
			request: "Richiedi il controllo",
			sent: "Controllo richiesto",
			notice: "Controllo richiesto. Rilascia il controllo per consentire a un’altra persona di subentrare.",
		},
		de: {
			people: "Anwesende Personen",
			self: "Du",
			watch: "Zuschauend",
			control: "Am Steuer",
			hidden: "In Verwendung",
			noca: "NOCA · Läuft",
			pointers: "Zeiger teilen",
			request: "Steuerung anfordern",
			sent: "Steuerung angefordert",
			notice: "Steuerung angefordert. Gib die Steuerung frei, damit jemand anderes übernehmen kann.",
		},
	},
	"presence",
);
