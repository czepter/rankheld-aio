# ADR-013: Teams (mehrere pro Person, Properties zuordnen)

## Status

**Akzeptiert** (2026-12-22, Christian: „go“, T1–T4 wie empfohlen). Ergänzt ADR-012, ersetzt daraus „kein Team-Wechsler nötig“ und die zurückgestellte Org-Ebene.

## Context

ADR-012 hängt Mitglieder an einzelne Properties. Wer jemanden für 30 Properties einladen will, lädt 30-mal ein. Gewünscht: Jede Person kann ein oder mehrere Teams anlegen und ihnen Properties zuordnen.

Der verworfene erste Entwurf (Organisationen) war groß, weil jede Property einer Organisation gehören musste: Datenmigration aller Projekte, neuer Eigentümer-Begriff, Umbau aller Aufrufer. Das entfällt hier. Der Besitzer bleibt `projects.user_id`, und seit ADR-012 läuft jeder Zugriff durch eine Tür.

## Decision

Ein Team ist eine zusätzliche Quelle von Rollen, kein neuer Eigentümer.

### Modell

- `teams (id, cuid, name, user_id, created_at, updated_at)`: `user_id` ist der Team-Besitzer.
- `team_members (id, cuid, team_id, user_id, role, invited_by, created_at)`: unique `(team_id, user_id)`, Rollen `editor` und `viewer` wie in `project_members`.
- `team_invitations`: Aufbau und Regeln wie `project_invitations` (nur Token-Hash, einmalig, 7 Tage, an die Adresse gebunden, 20 pro Tag).
- `projects.team_id`: nullable, `ON DELETE SET NULL`. Eine Property ist in höchstens einem Team (T1).

Alles additiv, kein Backfill. Ohne Team ändert sich für niemanden etwas.

### Zugriff

Rolle in einer Property, die höchste gilt:

1. Besitzer, wenn `projects.user_id` die Person ist
2. sonst die höhere aus `project_members` und `team_members` (über `projects.team_id`)
3. sonst kein Zugriff (404)

Die Rechte-Tabelle in `shared/utils/project-capabilities.ts` bleibt unverändert. Betroffen sind die Abfragen in `project.repo.ts` (`findAccessByCuid`, `listForMember`, `listForMemberAfterId`). Sie bekommen einen gemeinsamen Baustein für die Rolle, damit Einzelzugriff und Liste nie auseinanderlaufen. Gelesen wird weiter pro Anfrage, nie gecacht.

Für das Team selbst gibt es eine zweite Tür `requireTeamAccess(userId, teamCuid, capability)` mit `team.read` (alle im Team) und `team.manage` (nur Team-Besitzer: umbenennen, einladen, Rollen, entfernen, Properties zuordnen, löschen).

### Zuordnen und Herausnehmen

- Zuordnen darf, wem Property **und** Team gehören (T2). Der Dialog nennt, wie viele Personen dadurch Zugriff bekommen.
- Herausnehmen beendet den Zugriff aller, die ihn nur über das Team hatten.
- Eine Property direkt mit Einzelnen zu teilen, geht weiter wie bisher, auch zusätzlich zum Team.
- Eigentumsübergabe nach ADR-012 nimmt die Property aus dem Team, weil der neue Besitzer das Team nicht besitzt. Wer sie danach noch sehen soll, wird neu eingeladen; der Dialog sagt das vorher.

### Wenn Zugriff endet

Vier Wege: Person entfernen, Team verlassen, Property herausnehmen, Team löschen. Alle laufen durch dieselbe Aufräum-Routine wie heute (`project-member-removal.repo.ts`), je Person und Property und nur, wenn kein anderer Zugriff bleibt: API-Schlüssel-Auswahl kürzen, eigene Provider-Verbindungen lösen, Event-Streams schließen, Agenten-Zugänge widerrufen, wenn die Person nirgends mehr Zugriff hat.

`keepsAccess` in dieser Routine prüft heute nur Besitz und `project_members`. Ohne Anpassung würde ein reines Team-Mitglied seine Agenten-Zugänge verlieren, sobald es aus irgendeiner anderen Property entfernt wird. Das gehört in dieselbe Etappe wie die Zugriffsabfrage.

Team löschen löscht keine Property. Sie bleiben beim Besitzer, `team_id` wird leer.

### Kosten

Wie D5: Kosten zählen immer auf den Besitzer der Property (T3).

### Oberfläche

- Seitenleiste oben: Team-Wechsler, darunter der Property-Wechsler. Der Team-Wechsler erscheint erst, wenn die Person in mindestens einem Team ist. Einträge: „Alle Properties“, die Teams mit eigener Rolle, „Neues Team anlegen“.
- Das gewählte Team filtert die Property-Liste und wird pro Person gemerkt. Links auf eine Property funktionieren unabhängig davon.
- Bei „Alle Properties“ bleibt die Gruppierung nach Besitzer.
- Team-Seite: Mitglieder, Einladungen, Properties, umbenennen, löschen. Einstieg für alle ohne Team: „Team anlegen“ im Konto-Menü.
- Mitglieder-Seite einer Property: Personen aus dem Team stehen mit dem Vermerk „über Team {Name}“ und sind dort nicht änderbar.

Vorlage sind die Team-Boards im Design-Canvas (Mitglieder, Dialoge, Zustände, 390 px, Seitenleiste). Abweichung: genau ein Team-Besitzer, kein „weiterer Besitzer“.

Alles hinter `teams.enabled`.

## Entscheidungen (alle wie empfohlen)

| Nr. | Frage                                        | Empfehlung                                         | Alternative                                                                                                                                   |
| --- | -------------------------------------------- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| T1  | In wie vielen Teams kann eine Property sein? | In höchstens einem. Der Wechsler bleibt eindeutig. | Mehrere: Zwischentabelle, dieselbe Property taucht in mehreren Teams auf, Entfernen wird schwerer zu überblicken                              |
| T2  | Wer ordnet Properties zu?                    | Nur der Team-Besitzer, eigene Properties.          | Auch Mitglieder mit eigenen Properties: Der Team-Besitzer bestimmt dann mit, wer fremde Properties sieht und deren Besitzer Kosten verursacht |
| T3  | Wer trägt die Kosten?                        | Der Besitzer der Property, wie heute.              | Team-Budget: eigene Limits und Auswertung, späterer Ausbau                                                                                    |
| T4  | Kann ein Team den Besitzer wechseln?         | Vorerst nein.                                      | Übergabe des Teams samt Properties                                                                                                            |

## Etappen

Je ein PR auf `dev`:

1. **Zugriff und Daten:** Migration, Rollen-Baustein, `keepsAccess`, Zugriffsmatrix um Team-Bearbeiter, Team-Leser, fremdes Team und entferntes Team-Mitglied erweitert. Nichts sichtbar.
2. **Teams-Backend:** anlegen, umbenennen, löschen, einladen und annehmen, Rollen, entfernen, verlassen, Properties zuordnen.
3. **Oberfläche:** Team-Seite, Team-Wechsler, „über Team“ auf der Mitglieder-Seite, de/en, 390 px. Vor dem Merge im Browser geprüft.

## Nachweise

- Zugriffsmatrix: jede Route und jedes MCP-Tool mit den neuen Akteuren.
- Direkte Rolle und Team-Rolle zugleich: die höhere gilt, nach Wegfall der einen bleibt die andere.
- Jeder der vier Wege endet mit 404 bei der nächsten Anfrage, außer es bleibt ein anderer Zugriff.
- Gleichzeitig: Einladung annehmen und Team löschen, Property zuordnen und übertragen.
- Ohne Teams liefern Liste und Einzelzugriff dasselbe wie vorher.

## Rollback

Vorheriges Image. Die neuen Tabellen und die Spalte werden ignoriert. Team-Mitglieder verlieren den Zugriff, Besitzer und direkt Eingeladene nicht.

## Verworfen

- **Properties gehören dem Team statt einer Person:** Migration aller Projekte, Kosten- und Verbindungslogik neu, kein einfacher Rollback.
- **Einladung ins Team legt Zeilen in `project_members` an:** Kein Umbau der Abfrage, aber jede Zuordnung und jedes Entfernen müsste Kopien nachziehen. Ein Fehler dabei lässt Zugriff stehen.
- **Team-Funktion der Auth-Bibliothek:** hängt an der Session und passt nicht zu MCP und Workern (siehe ADR-012).
