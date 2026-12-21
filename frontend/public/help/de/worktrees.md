Ein Worktree ist eine zweite Arbeitskopie desselben Repositorys, ausgecheckt auf einem
**anderen Branch**, in einem **eigenen Ordner** – mit gemeinsamem Verlauf des Repositorys. Damit kannst du
(oder ein Agent) an einem Feature-Branch arbeiten, ohne deinen Haupt-Checkout anzufassen.

In TwiCC erscheint ein Worktree als **eigenes** [Projekt](help/projects),
automatisch mit dem Haupt-Repository verknüpft. Seine Sitzungen, Kosten und Aktivität **fließen in die Ansicht des
übergeordneten Projekts ein**, sodass du alles zusammen siehst statt getrennt.

### Wo Worktrees erstellt werden

Die Einstellung **Worktree-Verzeichnis** legt fest, wo TwiCC neue Worktrees erstellt,
und füllt den Pfad vor, wenn du einen erstellst. Die globale Einstellung ist ein **Template**
mit Platzhaltern, die pro Projekt aufgelöst werden – `{git_root}` (sein Git-Stammverzeichnis),
`{project_name}` (sein Name oder, falls unbenannt, der Ordnername) und `{project_basedir}`
(sein Ordnername) –, sodass `{git_root}/.worktrees` die Worktrees in jedem Repository hält,
während `/home/me/worktrees/{project_name}` alle an einem Ort sammelt. Jedes
Projekt kann sie mit einem eigenen absoluten Pfad überschreiben. Lege die globale Vorlage unter
**Einstellungen → Projekte** fest. Lege den Pfad eines Projekts in dessen Bearbeiten-Dialog fest.

### Einen erstellen

Du erstellst einen Worktree, während du eine neue Sitzung darin startest. In einem Menü **Neue Sitzung**
hat jede Projektzeile rechts eine Worktree-Schaltfläche – ein Branch mit einem **+**.
Klicke darauf, um den Worktree-Dialog zu öffnen. (Die Schaltfläche erscheint nur bei
Projekten, die Git-Repositorys sind.)

Im Dialog:

- **Neuer Worktree**: TwiCC erstellt den Worktree und seinen Branch am gewählten
  Ort.
- **Vorhandener Worktree**: übernimmt einen Worktree, der bereits auf der Festplatte liegt und den TwiCC noch
  nicht kennt (der Tab „Vorhandener Worktree“).

In beiden Fällen kannst du sofort eine Entwurfssitzung im neuen Worktree starten.

### Aufräumen

**Archivieren** blendet einen Worktree in der Projektauswahl und den Menüs
„Neue Sitzung“ aus. Seine Dateien bleiben auf der Festplatte.

Öffne **Worktrees** direkt unter **Artefakte** in der linken Seitenleiste.
Wähle ein Repository und dann **Aktualisieren**, um die aktuelle Liste
anzuzeigen. Das Repository bleibt in der URL erhalten. Die Liste enthält
auch außerhalb von TwiCC erstellte Arbeitskopien und archivierte Projekte.
Suche nach Branch oder Pfad, filtere nach Status oder sortiere nach Branch,
Status oder letzter sichtbarer Chataktivität.

Unter **Prüfdetails** findest du Git-Vorgangsmarkierungen, Prüfprobleme und
eine Auswahl geänderter Pfade. Wahrscheinlich generierte Pfade und lokale
Entwicklungsdaten sind getrennt gekennzeichnet. Die üblichen Schutzprüfungen
für das Entfernen gelten weiterhin.

**Mit Agent besprechen** öffnet einen bearbeitbaren, ungesendeten Entwurf
für eine reine Leseprüfung in dieser Arbeitskopie. TwiCC kann eine externe
Arbeitskopie registrieren und fragt vor dem Aufheben einer Archivierung nach.
Die Arbeitskopie muss weiterhin vorhanden sein und zur Liste passen.

Bei einem geeigneten Checkout zeigt **Worktree entfernen** vor dem Bestätigen
Pfad und Branch an. Schließe zuerst externe Editoren oder Werkzeuge, die den
Ordner verwenden. TwiCC prüft den Checkout erneut und entfernt den Ordner.
Branch, Commits und Chatverlauf bleiben erhalten.
