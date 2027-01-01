import { nocaPlugin } from "./plugin.ts";

export const resourceMessages = nocaPlugin.messages(
	{
		en: {
			inventory: "Check resources",
			localImage:
				"NOCA does not verify local Codex images. Manage those links privately using the noca-manage guide.",
			admin: "Infrastructure changes require a workspace Admin with Use on this machine.",
			checking: "Checking resources…",
			unavailable:
				"Could not verify an idle, unchanged setup. Check access, NOCA 0.0.2, Python 3, gateway, links, controllers and tasks. Check resources again before any change.",
			empty: "No sandboxes or desktops yet.",
			free: "Unlinked",
			sandbox: "Sandbox",
			vm: "Desktop",
			change: "Infrastructure change",
			create: "Create a Native sandbox",
			prepare: "Prepare an Ubuntu desktop",
			link: "Link a free pair",
			unlink: "Unlink an idle pair",
			name: "New sandbox name",
			format: "1–19 lowercase letters, digits or internal hyphens.",
			prepareNote:
				"First Multipass base only. For an existing base, verify its origin and stopped state privately with the noca-target guide. Linux to Linux provisioning may not work.",
			register: "Register an existing Linux desktop",
			private:
				"In a private terminal on this machine, follow noca-target. Use a free name and an isolated, idle X11 desktop without existing controllers. Confirm installation as the desktop user. Verify and pin the host key independently with noca vm trust before connecting.",
			password:
				"Choose byovm. Enter the password only at the hidden prompt. Check the three controllers, then check resources again. Never share credentials with Pi.",
			preview: "Preview change",
			createImpact:
				"Pull the signed Native v0.0.2 image and allocate a sandbox on this gateway. It stays unlinked. This can take several minutes.",
			prepareImpact:
				"Download and provision the Multipass base and a new Ubuntu VM with controllers v0.0.2. Allow 6 CPUs, 8 GB RAM and 40 GB disk plus base storage. A failed setup may leave resources behind. On Linux, credential checks write a temporary test credential.",
			linkImpact:
				"Grant this sandbox access to the desktop, browser, terminal and signed-in accounts. NOCA changes policy, delivers credentials and installs a persistent host relay for VM transfers and configured host MCP servers.",
			unlinkImpact:
				"Remove this sandbox’s desktop access. Saved targets that use this pair will stop working. NOCA removes the managed host relay, not the sandbox or desktop.",
			confirm: "Confirm change",
			working: "In progress. Closing this form does not stop the command. Check resources to follow it here.",
			verified: "Change verified. Find desktops again to refresh the picker.",
			blocked: "No change sent. The setup may have changed or a viewer, task or other operation is active.",
			unknown:
				"Outcome unknown. Do not retry. Check resources and inspect NOCA and Multipass privately for changes or unfinished work.",
			inspect: "Record private inspection",
			ack: "I verified the original machine, the command has ended and the gateway, credentials, policy and any partial resources are consistent. Allow new work without resending the command?",
			inspected: "Inspection recorded. Nothing resent. Check resources before another change.",
		},
		it: {
			inventory: "Verifica risorse",
			localImage:
				"NOCA non verifica le immagini Codex locali. Gestisci i loro collegamenti in privato con la guida noca-manage.",
			admin: "Per modificare l’infrastruttura devi essere amministratore dello spazio di lavoro e poter usare la macchina.",
			checking: "Verifica risorse…",
			unavailable:
				"Impossibile verificare che la configurazione sia libera e invariata. Controlla accesso, NOCA 0.0.2, Python 3, gateway, collegamenti, controller e attività. Verifica di nuovo le risorse prima di modificare.",
			empty: "Ancora nessuna sandbox o desktop.",
			free: "Senza collegamento",
			sandbox: "Sandbox",
			vm: "Desktop",
			change: "Modifica infrastruttura",
			create: "Crea una sandbox Native",
			prepare: "Prepara un desktop Ubuntu",
			link: "Collega una coppia libera",
			unlink: "Scollega una coppia inattiva",
			name: "Nome nuova sandbox",
			format: "Da 1 a 19 lettere minuscole, cifre o trattini interni.",
			prepareNote:
				"Solo per la prima base Multipass. Per una base esistente, verificane in privato l’origine e lo stato di arresto con la guida noca-target. Da Linux a Linux la preparazione potrebbe non funzionare.",
			register: "Registra un desktop Linux esistente",
			private:
				"In un terminale privato su questa macchina, segui noca-target. Scegli un nome libero e un desktop X11 isolato e inattivo senza controller. Conferma l’installazione come utente del desktop. Verifica separatamente la chiave host e fissala con noca vm trust prima di collegarti.",
			password:
				"Scegli byovm. Inserisci la password solo quando viene richiesta a caratteri nascosti. Controlla i tre controller e verifica di nuovo le risorse. Non condividere mai credenziali con Pi.",
			preview: "Anteprima modifica",
			createImpact:
				"Scarica l’immagine Native firmata v0.0.2 e alloca una sandbox su questo gateway. Resterà scollegata. Potrebbero servire diversi minuti.",
			prepareImpact:
				"Scarica e prepara la base Multipass e una nuova VM Ubuntu con i controller v0.0.2. Servono 6 CPU, 8 GB di RAM e 40 GB di disco oltre allo spazio per la base. In caso di errore potrebbero rimanere risorse parziali. Su Linux il controllo scrive una credenziale di prova temporanea.",
			linkImpact:
				"Consenti a questa sandbox di accedere a desktop, browser, terminale e account connessi. NOCA cambia le regole e consegna le credenziali. Installa un relay persistente sull’host per i trasferimenti di file e i server MCP configurati.",
			unlinkImpact:
				"Rimuovi l’accesso della sandbox al desktop. Le destinazioni salvate che usano la coppia smetteranno di funzionare. NOCA rimuove il relay gestito sull’host, non la sandbox o il desktop.",
			confirm: "Conferma modifica",
			working: "In corso. Chiudere questo modulo non ferma il comando. Verifica le risorse per seguirlo qui.",
			verified: "Modifica verificata. Cerca di nuovo i desktop per aggiornare la selezione.",
			blocked:
				"Nessuna modifica inviata. La configurazione potrebbe essere cambiata o potrebbe esserci una vista, un’attività o un’operazione in corso.",
			unknown:
				"Esito incerto. Non riprovare. Verifica le risorse e controlla in privato NOCA e Multipass per modifiche o operazioni incomplete.",
			inspect: "Registra verifica privata",
			ack: "Ho verificato la macchina originale, la fine del comando e la coerenza di gateway, credenziali, regole ed eventuali risorse parziali. Su Linux il controllo scrive una credenziale di prova temporanea. Consentire nuove attività senza reinviare il comando?",
			inspected: "Verifica registrata. Nessun comando reinviato. Verifica le risorse prima di altre modifiche.",
		},
		de: {
			inventory: "Ressourcen prüfen",
			localImage:
				"NOCA prüft lokale Codex-Images nicht. Verwalte diese Verknüpfungen privat mit der Anleitung noca-manage.",
			admin: "Für Änderungen an der Infrastruktur brauchst du Admin-Rechte im Arbeitsbereich und das Recht, diesen Rechner zu nutzen.",
			checking: "Ressourcen werden geprüft…",
			unavailable:
				"Keine freie, unveränderte Einrichtung bestätigt. Prüfe Zugriff, NOCA 0.0.2, Python 3, Gateway, Verknüpfungen, Controller und Aufgaben. Prüfe die Ressourcen vor jeder Änderung erneut.",
			empty: "Noch keine Sandboxes oder Desktops.",
			free: "Nicht verknüpft",
			sandbox: "Sandbox",
			vm: "Desktop",
			change: "Infrastruktur ändern",
			create: "Native-Sandbox erstellen",
			prepare: "Ubuntu-Desktop vorbereiten",
			link: "Freies Paar verknüpfen",
			unlink: "Verknüpfung eines inaktiven Paars lösen",
			name: "Neuer Sandbox-Name",
			format: "1–19 Kleinbuchstaben, Ziffern oder Bindestriche im Inneren.",
			prepareNote:
				"Nur für die erste Multipass-Basis. Prüfe bei einer vorhandenen Basis anhand von noca-target privat ihre Herkunft und ob sie gestoppt ist. Von Linux zu Linux kann die Einrichtung fehlschlagen.",
			register: "Vorhandenen Linux-Desktop registrieren",
			private:
				"Folge noca-target in einem privaten Terminal auf diesem Rechner. Wähle einen freien Namen und einen isolierten, inaktiven X11-Desktop ohne Controller. Bestätige die Installation als Desktop-Benutzer. Prüfe den Hostschlüssel unabhängig und hinterlege ihn vor dem Verbinden mit noca vm trust.",
			password:
				"Wähle byovm. Gib das Passwort nur verdeckt an der Eingabeaufforderung ein. Prüfe die drei Controller und danach erneut die Ressourcen. Teile niemals Zugangsdaten mit Pi.",
			preview: "Änderung prüfen",
			createImpact:
				"Das signierte Native-Image v0.0.2 herunterladen und eine Sandbox auf diesem Gateway erstellen. Sie bleibt unverknüpft. Dies kann mehrere Minuten dauern.",
			prepareImpact:
				"Multipass-Basis und neue Ubuntu-VM mit Controllern v0.0.2 herunterladen und einrichten. Plane 6 CPUs, 8 GB RAM und 40 GB Speicher plus Platz für die Basis ein. Bei Fehlern können Ressourcen zurückbleiben. Unter Linux wird ein temporärer Testzugang angelegt.",
			linkImpact:
				"Dieser Sandbox Zugriff auf Desktop, Browser, Terminal und angemeldete Konten geben. NOCA ändert die Richtlinie, überträgt Zugangsdaten und installiert einen dauerhaften Host-Relay für VM-Transfers und konfigurierte MCP-Server.",
			unlinkImpact:
				"Der Sandbox den Desktop-Zugriff entziehen. Gespeicherte Ziele mit diesem Paar funktionieren dann nicht mehr. NOCA entfernt den verwalteten Host-Relay, nicht die Sandbox oder den Desktop.",
			confirm: "Änderung bestätigen",
			working:
				"In Arbeit. Schließen des Formulars stoppt den Befehl nicht. Prüfe die Ressourcen, um den Stand zu sehen.",
			verified: "Änderung bestätigt. Suche erneut nach Desktops, um die Auswahl zu aktualisieren.",
			blocked:
				"Keine Änderung gesendet. Die Einrichtung wurde geändert oder eine Ansicht, Aufgabe oder ein Vorgang ist aktiv.",
			unknown:
				"Ergebnis unklar. Nicht erneut versuchen. Prüfe die Ressourcen und untersuche NOCA und Multipass privat auf Änderungen und unvollständige Vorgänge.",
			inspect: "Private Prüfung vermerken",
			ack: "Ich habe den ursprünglichen Rechner, das Ende des Befehls sowie Gateway, Zugangsdaten, Richtlinie und etwaige Teilressourcen geprüft. Neue Arbeit zulassen, ohne den Befehl erneut zu senden?",
			inspected: "Prüfung vermerkt. Nichts erneut gesendet. Prüfe die Ressourcen vor weiteren Änderungen.",
		},
	},
	"lifecycle",
);
