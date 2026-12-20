# ADR-012: Projekt-Mitglieder, Rollen und Einladungen (RANKH-81, v2, Variante A, akzeptiert)

## Status

Status: **Akzeptiert** (2026-12-20, Christian: „Go“, D1–D6 wie empfohlen). v2.3, Bruno. Ersetzt v1 (Organisationen, 42–52 d). Variante A: Mitglieder pro Projekt. Ticket: RANKH-81. Etappe 1 gemergt (PR #195, `dev`, Merge-Commit `ce4f4aac`).

> **Entscheidungen (Christian, 2026-12-20, alle wie empfohlen):** D1 Bearbeiter ohne Löschen/Mitgliederverwaltung · D2 Leser-Rolle jetzt · D3 Consents/Tokens beim Entfernen widerrufen · D4 Google-Verbindung bei Besitzerwechsel neu verbinden · D5 DataForSEO ohne neues Limit, Kosten auf Besitzer, UI-Hinweis · D6 Etappe 2a hinter Flag `teams.enabled`. Merge/Deploy nur mit Christians OK.

> **Evidenz.** Das Repo ist in meiner Umgebung nicht gemountet. Ist-Zustand stammt aus dem Ticket (`6b0bd51`), nicht aus eigener Code-Lektüre. Schritt 0 von Etappe 1 (Finn) war ein grep über `requireOwnedProject` und alle Aufrufer, MCP-Tools und BullMQ-Jobs. Aufwände ±30 %.

> **Korrektur v2.3 (2026-12-20): Anzahl der Aufrufer, Aufwand, Ablageort.** Statt ca. 80 gibt es rund 280 Aufrufer. (a) Bau-Thread (Finn), Schritt 0: **52 in `server/api` + 227 in `server/services` = 279**. (b) Bruno, Nachzählung per grep am rebasierten Branch (`1f3c033f`): **52 in `server/api` + 226 in `server/services` = 278; alle Treffer in `server/` zusammen 274**, jeweils ohne Tests, Importe, `server/services/projects/access.ts` und `server/test`. Die Differenz entsteht durch Zählmethode (Definitionen, Mehrfachtreffer pro Zeile, Dateiumfang). Für Planung gilt „rund 280“ (Zählregel: Treffer in `server/` ohne Tests und Importe); die exakte Zahl liefert die Compiler-Umstellung. „279“ im Dokument heißt „ca. 279 (Zählung Bau-Thread)“. **Aufwand:** Etappe 1 war mit 8–10 d (80 Aufrufer) geschätzt, ist mit rund 280 Aufrufern als L–XL (10–14 d Entwicklertage) zu rechnen gewesen, tatsächlich lief sie als ein Bau-Thread an einem Tag durch und ist gemergt. Die Restschätzung (2a, 2b, 3) bleibt unverändert und gilt als konservativ. **Ablage:** Dieses ADR wird als ADR-012 nach `docs/architecture/decisions/` in git übernommen (Orbit bleibt Arbeitsfassung). PR-Ziel ist `dev`, nicht `main`.

**Korrektur zu v1:** v1 folgte dem Ticket-Text (Organisationen) statt Christians Entscheidung. Das war ein Fehler von mir. v1 bleibt in der Doc-Historie.

## Context

Projekte gehören genau einem User (`projects.user_id`), `requireOwnedProject` ist die einzige Tür (rund 280 Aufrufer, siehe Korrektur v2.3). Gewünscht: weitere Personen per Einladung, Rollen Besitzer / Bearbeiter / Leser.

## Decision

### 1. Modell

- `project_members (project_id, user_id, role, invited_by, created_at)`, unique `(project_id, user_id)`, Rollen in der DB: `editor`, `viewer`. Nicht `admin` (Kollision mit instanzweitem `user.role = 'admin'`).
- **Besitzer = `projects.user_id`.** Keine Datenmigration, kein Backfill, Bestandsverhalten identisch. Nur eine additive Tabelle.
- `project_invitations (id, project_id, email, role, token_sha256, expires_at, used_at, revoked_at, invited_by)`.
- UI-Labels: Besitzer, Bearbeiter, Leser. Rechte-Tabelle liegt im Code (Rolle → Capabilities), nicht in der DB.
- Org-Ebene später additiv möglich (`projects.organization_id` nullable); heute nicht gebaut.

### 2. Rechte-Matrix (D1 entschieden)

| Capability                                                   | Besitzer | Bearbeiter | Leser |
| ------------------------------------------------------------ | -------- | ---------- | ----- |
| `project.read`                                               | ja       | ja         | ja    |
| `project.write` (Keywords, Gruppen, Notizen, Settings, Sync) | ja       | ja         | nein  |
| `project.spend` (Aktionen mit Kosten-Confirm, DataForSEO)    | ja       | ja         | nein  |
| `google.connect`                                             | ja       | nein       | nein  |
| `members.manage` (einladen, Rolle ändern, entfernen)         | ja       | nein       | nein  |
| `project.delete`, Eigentum übergeben                         | ja       | nein       | nein  |
| Projekt verlassen                                            | –        | ja         | ja    |

### 3. Eine Tür

`requireProjectAccess(actor, cuid, capability)`: Eine Query `projects p LEFT JOIN project_members m ON m.project_id = p.id AND m.user_id = $actor WHERE p.cuid = $cuid`. Rolle = owner wenn `p.user_id = $actor`, sonst `m.role`. Keine Zeile: 404 wie heute. Zeile ohne Capability: 403 `forbidden_role`.

- API, MCP-Tools und BullMQ-Jobs (User-Actor) gehen durch dieselbe Funktion. `asSystem` bleibt unverändert.
- Mitgliedschaft wird pro Request gelesen, nie gecacht, nie in Session/Token. Daran hängt „Zugriff endet mit dem Commit der Entfernung".
- `requireOwnedProject`, `findOwnedProjectOrNull`, `resolveOwnedProject` werden gelöscht, nicht aliased; ESLint verbietet die Namen. Ein Aufrufer ohne Capability kompiliert nicht.
- `listByUser*` → `listForMember(userId)` (eigene + geteilte Projekte, mit Rolle).
- Isolations-Test: Registry Route/MCP-Tool → Capability; generierter Test je Eintrag für Besitzer, Bearbeiter, Leser, Fremder, entferntes Mitglied, ausgeloggt. Eintrag fehlt = Build bricht.

### 4. Einladungen

Token 256 Bit, nur sha256 gespeichert, einmalig, 7 Tage, an E-Mail gebunden (Adressabgleich beim Annehmen; anderes Konto → klare Meldung), widerrufbar. Kopierbarer Link ohne SMTP. Tageslimit (Konstante 20). Bei ausgeschalteter E-Mail-Verifizierung ist der Adressabgleich die einzige Prüfung (akzeptiert).

### 5. Entfernen / Verlassen

Eine Transaktion: Membership löschen, Consents und Refresh-Tokens der Person für dieses Projekt widerrufen (D3), Google-Verbindungen der Person am Projekt lösen (D4, `gsc_connection_id = null`), offene Event-Streams des Projekts für diese Person schließen. Besitzer ist nie entfernbar; Eigentumsübergabe tauscht `projects.user_id` und macht den alten Besitzer zum Bearbeiter (Transaktion, Besitzer-Zeile `FOR UPDATE`). `deleteUser` bleibt wie heute blockiert, solange die Person Projekte besitzt.

### 6. OAuth-Tokens (GSC/Bing) und Kosten

- **Tokens:** Verbindungen hängen heute an der Person, die sie angelegt hat (im Code zu bestätigen, Schritt 0). Nur der Besitzer verbindet. Dadurch bricht der Sync nie, weil ein Bearbeiter geht. Bei Eigentumsübergabe muss der neue Besitzer neu verbinden (D4): Hinweis in der UI.
- **Kosten (D5):** DataForSEO-Kosten zählen immer auf das Kontingent des Projekt-Besitzers; die UI zeigt „zählt auf das Kontingent von \<Besitzer\>". Kein neues Limit.

## Etappen (Entwicklertage inkl. Review, ±30 %)

Gesamt ursprünglich ca. 24–31 d (L–XL), statt 42–52 d bei Organisationen. Neu mit rund 280 Aufrufern: Etappe 1 10–14 d, damit gesamt **ca. 26–35 d (XL)**. Etappe 1 ist erledigt; **Rest ca. 16–21 d** (2a, 2b, 3).

| Etappe                                                            | Inhalt                                                                                                                                                                                                                                                                           | Aufwand                                                | Sichtbar |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | -------- |
| 1 Tür + Tabelle (dunkel)                                          | **Erledigt**, PR #195 in `dev` (`ce4f4aac`). Schritt 0 grep; additive Migration `project_members`; `requireProjectAccess` + Capability-Tabelle; rund 280 Aufrufer umstellen; alte Namen löschen + ESLint; `listForMember`; MCP/Worker; Matrix-Test (Besitzer/Fremder/ausgeloggt) | neu geschätzt L–XL, 10–14 d; real ca. 1 Tag Bau-Thread | nichts   |
| 2a Einladungen + Mitglieder-Backend (hinter Flag `teams.enabled`) | Einladungstabelle, Token, Annahme-Flow inkl. Registrierung, Rolle ändern, entfernen/verlassen, Besitzer-Schutz, Entfernen-Nebenwirkungen, MCP-Rolle in `list_projects`, Mail-Template de/en, Matrix mit allen sechs Akteuren                                                     | L, 8–10 d                                              | nichts   |
| 2b Mitglieder-UI                                                  | Projekt · Mitglieder in den Projekteinstellungen, `/invite/[token]` mit Zuständen, Leser „Nur Lesezugriff", Kosten-Hinweis, i18n, 390 px, Tastatur; Flag an. Vorlage: Idas Canvas                                                                                                | M–L, 6–8 d                                             | **ja**   |
| 3 Politur                                                         | Mail-Opt-out, Eigentum-übergeben-Dialog, Dialog mit Auswirkungen beim Entfernen                                                                                                                                                                                                  | S–M, 2–3 d                                             | glatter  |

MVP = 1, 2a, 2b. Nicht streichbar: Capability-Durchsetzung auf API **und** MCP, Widerruf beim Entfernen, Besitzer-Schutz, Adressabgleich. Der Leser darf erst vergebbar sein, wenn die MCP-Prüfung steht (2a enthält beides).

## Migration und Rollback

Nur additive DDL, kein Backfill. Rollback = vorheriges Image; neue Tabellen werden ignoriert, Besitzer-Zugriff ist unverändert. Mitglieder sehen dann das geteilte Projekt nicht mehr (erwartet). Kein Down-Migration. Nachweis (Operator-Schritt, Christian): Dump in `_test`-DB, `listForMember` je User gegen Snapshot der alten Query, null Abweichungen.

## Risiken

- Rund 280 Aufrufer in einem Release: Gegenmittel Compiler + Matrix-Test, Bestandsuser sind Besitzer, Verhalten identisch.
- Lücke bei MCP/Worker, wenn sie nicht durch dieselbe Tür laufen: durch Registry-Test abgedeckt.
- Event-Streams schließen braucht Verbindungs-Registry pro User; Fallback: Membership alle 30 s prüfen (nur mit Christians OK).
- Pro-Projekt-Einladung ist mühsam für Agenturen mit vielen Projekten → Trigger für spätere Org-Ebene.

## Entscheidungen (alle durch Christian am 2026-12-20 wie empfohlen entschieden)

- **D1 Zweite Rolle → Bearbeiter ohne Löschen und ohne Mitgliederverwaltung.** Verworfen: „Admin" wie im Ticket (Löschrisiko).
- **D2 Leser-Rolle → jetzt aufnehmen.** Verworfen: später (zweiter Durchgang über rund 280 Aufrufer).
- **D3 Consents beim Entfernen → widerrufen.** Verworfen: nur Membership-Check (laufende Agent-Session behält Daten).
- **D4 Google-Verbindungen → bei Besitzerwechsel neu verbinden.** Verworfen: Token des Vorbesitzers weiterlaufen lassen.
- **D5 Kosten → keine neue Sperre, Kosten auf Besitzer, UI-Hinweis.** Verworfen: Tageslimit pro Bearbeiter (+2–3 d).
- **D6 Release → 2a hinter Flag.** Verworfen: 2a+2b ohne Flag.

## Verworfen

Organisationen mit Personal-Org (v1, 42–52 d, Datenmigration aller Projekte, Team-Wechsler in der UI): später additiv möglich, heute nicht nötig. better-auth-Organisations-Plugin (Session-basiert, passt nicht zu MCP/Worker). Rolle in Session/Token. Rollenprüfung verteilt in Aufrufern.

## Konsequenzen

Non-Goal „Multi-tenant RBAC" in `docs/architecture/overview.md` wird ersetzt. RANKH-30-DoD nennt `requireProjectAccess`. Jede neue Route und jedes MCP-Tool braucht Capability und Matrix-Eintrag. PR-Ziel ist `dev`. ADR liegt als ADR-012 in git (`docs/architecture/decisions/`), Orbit ist Arbeitsfassung. Ida: Entwurf passt unverändert, kein Team-Wechsler nötig.
