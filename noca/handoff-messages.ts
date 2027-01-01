import { nocaPlugin } from "./plugin.ts";

export const handoffMessages = nocaPlugin.messages(
	{
		en: {
			release: "Release control",
			inUse: "Someone has control. Ask them to release it before continuing.",
			notIdle: "Pause Native and wait for Paused, or wait for the task to finish. Resolve any open question first.",
			codexBusy: "Codex cannot pause. Wait for the task to finish before taking control.",
			changing: "The desktop is busy or a change is unconfirmed. Check its status before trying again.",
			viewers: "Close all desktop views and wait for pending changes before managing resources.",
			pausedNote: "Release control before resuming. Closing a view never resumes a task.",
			lease: "Your mouse and keyboard act on the VM. Control expires after 15 minutes. Release control to keep watching or let someone else take over.",
		},
		it: {
			release: "Cedi il controllo",
			inUse: "Qualcuno ha il controllo. Chiedi di cederlo prima di continuare.",
			notIdle:
				"Metti Native in pausa e attendi la conferma, oppure attendi la fine dell’attività. Risolvi prima le domande in sospeso.",
			codexBusy: "Codex non si può mettere in pausa. Attendi la fine dell’attività prima di prendere il controllo.",
			changing: "Il desktop è occupato o una modifica non è confermata. Controlla lo stato prima di riprovare.",
			viewers: "Chiudi tutte le viste dei desktop e attendi la fine delle modifiche prima di gestire le risorse.",
			pausedNote: "Cedi il controllo prima di riprendere. Chiudere la vista non riavvia l’attività.",
			lease: "Mouse e tastiera agiscono sulla VM. Il controllo scade dopo 15 minuti. Cedilo per continuare a guardare o lasciare il controllo ad altri.",
		},
		de: {
			release: "Steuerung abgeben",
			inUse: "Eine andere Person steuert den Desktop. Bitte sie zuerst, die Steuerung abzugeben.",
			notIdle:
				"Pausiere Native und warte auf die Bestätigung oder das Ende der Aufgabe. Kläre zuerst alle offenen Fragen.",
			codexBusy: "Codex kann nicht pausieren. Warte auf das Ende der Aufgabe, bevor du die Steuerung übernimmst.",
			changing:
				"Der Desktop ist belegt oder eine Änderung ist unbestätigt. Prüfe vor dem nächsten Versuch den Status.",
			viewers: "Schließe alle Desktopansichten und warte laufende Änderungen ab, bevor du Ressourcen verwaltest.",
			pausedNote: "Gib die Steuerung vor dem Fortsetzen ab. Das Schließen der Ansicht setzt keine Aufgabe fort.",
			lease: "Maus und Tastatur steuern die VM. Die Steuerung endet nach 15 Minuten. Gib sie ab, um weiter zuzusehen oder anderen die Steuerung zu überlassen.",
		},
	},
	"lock",
);
