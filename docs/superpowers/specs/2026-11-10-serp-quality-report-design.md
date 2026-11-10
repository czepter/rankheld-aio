# Auswertung der SERP-Messqualität (A1a) — Design

**Datum:** 2026-11-10
**Betrifft:** `scripts/serp-quality-report.mjs` und `scripts/lib/serp-quality-*.mjs` (neu), Tests (neu)
**Status:** umgesetzt (Review-Auflage B1 und die Nebenbefunde eingearbeitet, siehe Abschnitt 9). Code-Stand `068cdf2`. Keine echten Messdaten gelesen, alle Schwellen sind vor dem ersten Lauf gesetzt.

## 1. Ziel und Nicht-Ziele

**Ziel:** Ein lesendes Skript beantwortet je ISO-Woche seit dem ersten Eintrag, wie gut die Messungen sind und ob vollständig aussehende, aber falsche SERPs vorkommen. Eine vorab festgelegte Regel entscheidet daraus über A1b (Zweitmessung).

**Nicht-Ziele:** kein App-Code, keine Migration, keine UI, kein neues Admin-Tool, keine Zweitmessung, keine Auswertung der Raw-Payloads.

## 2. Ist-Zustand

### Korrektur am Auftrag

Der Auftrag nimmt an, dass nur `partial`/`empty`/`failed` wiederholt werden. Das stimmt seit `bb5fcdb` (2026-10-15) nicht mehr. Auch eine `ok`-Messung bekommt genau einen Recheck, wenn eine getrackte Domain verschwindet, die im vorigen Lauf auf Position ≤ 30 stand (`server/services/serp/import.ts:232-238`, `server/services/serp/miss-recheck.ts:19-34`, `server/services/notifications/alert-rules.ts:18`). Der Recheck überschreibt die Tageszeile (`server/repositories/serp-measurement.repo.ts:66-86`, `recordMeasuredResult`). Bei Tiefe 20 deckt das jede Position ab, also den ersten Auslöser von A1b („Domain fehlt, obwohl gestern vorhanden“). Der Maßnahmenplan ist an dieser Stelle veraltet. Folge für diese Auswertung: Die Ausfall-Zacke (Domain fehlt an D bei `ok`, ist an D−1 und D+1 da) wird seit dem 15.10. nachgemessen und überschrieben. Nach diesem Datum ist sie entweder verschwunden oder von zwei Messungen bestätigt, also echt. Sie taugt dort nicht als Auslöser (zirkulär) und wird nur für die Zeit davor beschreibend berichtet.

### Datenbasis

| Befund                                                                                                                                                                                                                                                                                              | Beleg                                                                                                                                                  |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `serp_rankings`: eine Zeile je Einheit und UTC-Tag, `items` als JSONB, keine Positionsspalte. Einheit = Keyword × Standort × Sprache × Gerät, von allen Projekten geteilt.                                                                                                                          | `server/db/schema.postgres.ts:1488-1539`, `:1297-1328`                                                                                                 |
| `serp_measurements`: eine Zeile je Einheit und Tag, seit `4719c48` (2026-10-07), ohne Rückfüllung. Eine Ranking-Zeile ohne Messzeile **gilt** als `unknown_legacy`, der Status entsteht erst beim Lesen.                                                                                            | `server/db/migrations/postgres/0038_serp_measurements.sql:10-12`                                                                                       |
| `ok` gilt genau dann, wenn `depth_fetched >= depth_requested`. „`depth_fetched < depth_requested`“ ist deshalb per Konstruktion dasselbe wie „nicht `ok`“.                                                                                                                                          | `shared/utils/serp-measurement.ts:85-96`                                                                                                               |
| Fehlende Seiten erkennt das System nur als Loch im Rang. Fehlt die **letzte** Seite, bleibt der Status `ok`, `depth_fetched` steht trotzdem auf 20. Das ist die eigentliche blinde Stelle für „vollständig aussehend“.                                                                              | `shared/utils/serp-measurement.ts:116-140`, `server/services/serp/measurement.ts:47-66`                                                                |
| Platzhalter „Messung ausgeblieben“: `failed` mit `provider_task_id IS NULL`, also Pipeline-Ausfall statt SERP-Qualität. `empty` schreibt keine Ranking-Zeile.                                                                                                                                       | `server/services/serp/measurement.ts:388-400`, `server/services/serp/import.ts:261-263`                                                                |
| `retry_count` zählt geplante Wiederholungen je Einheit und Tag (Standard höchstens 2). Ein `ok` mit `retry_count > 0` kann ein erholter Fehlversuch oder ein Miss-Recheck sein, die Tabelle trennt das nicht.                                                                                       | `server/services/serp/measurement.ts:140-165`, `server/services/serp/constants.ts:61-64`                                                               |
| `upsertRanking` überschreibt immer, `upsertMeasurement` nur bei gleich gutem oder besserem Status. Ein später `partial` kann also die Items ersetzen, während die Messzeile `ok` bleibt. Erkennbar an abweichender `provider_task_id` beider Zeilen.                                                | `server/repositories/serp-ranking.repo.ts:49-75`, `server/repositories/serp-measurement.repo.ts:20-23,50-52`                                           |
| Bis `45be240` (2026-11-02) wurden Google-goto-Links importiert: Item mit `domain = google.com`, Status 20000, eigene Domain wirkt „nicht gerankt“. Die Reparatur läuft nur je Task-ID und nur, solange DataForSEO das Ergebnis hält (etwa 30 Tage). Altzeilen können also falsche Zacken enthalten. | `server/services/serp/import.ts:189-193`, `server/workers/lib/serp/dataforseo.ts:443-448`, `server/utils/mcp/admin/tools/dataforseo-repair-goto.ts:14` |
| Standardfrequenz der Einheit ist `medium` (7 Tage), nur `high` misst täglich. Eine Zacke mit „Folgetag“ ist nur bei täglichen Reihen messbar.                                                                                                                                                       | `server/db/schema.postgres.ts:1309`, `server/services/serp/measurement.ts:339-352`                                                                     |
| Am 13.09. liefen 6 bis 7 Tasks pro Tag. Die Stichprobe kann also sehr klein sein.                                                                                                                                                                                                                   | `docs/superpowers/specs/2026-09-20-serp-coverage-admin-tools-design.md:24`                                                                             |

### Ableitung der eigenen Position

Domain = `projectDomain(projects.root_url)`: Hostname ohne `www.`, klein geschrieben (`server/services/serp/constants.ts:16-26`). Treffer sind gleiche Domain oder Subdomain, gewählt wird der kleinste `rank` (`server/workers/lib/serp/dataforseo.ts:418-431`). `rank` ist `rank_group` der organischen Items (`:356`). Die Zuordnung Projekt → Einheit läuft über `tracked_keywords`, je Projekt und Einheit eindeutig (`server/db/schema.postgres.ts:1370-1407`). Vorlage ist `loadPositions` in `server/services/admin/mcp-serp-measurements.ts:101-121`.

### Vorhandene Admin-Tools

`admin_serp_health` liefert Statusanteile je Projekt und Tag, `admin_inspect_serp_measurements` Rohzeilen mit Position (höchstens 500), `admin_diagnose_serp_coverage` je Keyword und Tag `ranked`/`not_found`/`missing`, `admin_diagnose_serp_change` ein Urteil Messfehler oder Bewegung für **ein** Keyword (`shared/utils/serp-diagnosis.ts:63`). Diese vier Diagnose-Tools sind projektgebunden (`project_cuid` Pflicht) und auf 92 Tage begrenzt (`server/utils/mcp/admin/tools/serp-measurements.ts:12`, `serp-coverage.ts:8`), keines berechnet Zacken oder Retry-Verteilungen. Das fünfte Admin-Tool, `admin_repair_goto_rankings`, ist weder projektgebunden (arbeitet je Task-ID) noch auf 92 Tage begrenzt, und es schreibt (`dataforseo-repair-goto.ts:14`); es ist keine Vorlage für diese Auswertung. Neu entstehen nur die projektübergreifende Wochenaggregation und die Zacken. Die Einzelfallprüfung bleibt bei `admin_diagnose_serp_change` (Stichprobe in 3.6). Dessen `STABLE_POSITION_SPREAD = 3` (`shared/utils/serp-diagnosis.ts:8`) nennt einen Sprung von genau 3 noch stabil, die Zacke zählt ihn schon (≥ 3, passend zu A1b „größer als 2“).

### Nicht verifiziert

Datenmenge und Anteil täglicher Einheiten. Deploy-Daten (nur Commit-Daten bekannt). Rolle und `AGENT_DATABASE_URL` in der laufenden Umgebung (kein `.env` in diesem Worktree). Ob DataForSEOs `depth` Nicht-Organik mitzählt, also wie oft `max(rank)` unter 20 normal ist. `postgres`-API (`cursor`, `begin`) nur aus Kenntnis der Bibliothek, `node_modules` fehlt hier.

## 3. Entwurf

### 3.1 Aufbau

| Datei                                  | Inhalt                                               |
| -------------------------------------- | ---------------------------------------------------- |
| `scripts/serp-quality-report.mjs`      | CLI: Umgebung prüfen, Verbindung, Ausgabe auf stdout |
| `scripts/lib/serp-quality-queries.mjs` | die SELECTs, nimmt einen `sql`-Client entgegen       |
| `scripts/lib/serp-quality-metrics.mjs` | reine Funktionen, keine Imports                      |
| `scripts/lib/serp-quality-render.mjs`  | Markdown und JSON, reine Funktionen                  |

Plain Node, wie `scripts/db-create-agent-role.mjs` (`dotenv/config`, `postgres`). `.mjs` ist Absicht: Ohne tsx und `.nuxt` lässt sich `#server/db` gar nicht auflösen (`package.json` hat kein `imports`-Feld), der Hoisting-Unfall aus `AGENTS.md` ist damit strukturell ausgeschlossen. `scripts/serp-diag.mjs` ist **keine** Vorlage, es verbindet sich mit `DATABASE_URL` (Zeile 14, 27).

Aufruf: `node scripts/serp-quality-report.mjs [--from=YYYY-MM-DD] [--to=…] [--decision-from=2026-10-19] [--format=md|json]`. Kein `package.json`-Eintrag (Besitzgrenze). Die Ausgabe geht nur auf stdout, das Skript schreibt keine Dateien.

**Schichtentreue:** `server/` wird nicht berührt, die Regeln aus `AGENTS.md` greifen für `scripts/` nicht. Das Skript umgeht sie auch nicht, weil es nichts aus `server/` importiert.

### 3.2 Nur lesen, technisch abgesichert

1. **Rolle:** Das Skript liest nur `AGENT_DATABASE_URL`, ohne Fallback, und bricht ohne sie ab. Postgres verweigert der Rolle jedes Schreiben (`scripts/db-create-agent-role.mjs:72-84`).
2. **Prüfung beim Start:** `current_user` muss `rankheld_agent_ro` sein, und `has_table_privilege(current_user, 'serp_rankings', 'INSERT, UPDATE, DELETE, TRUNCATE')` muss `false` sein. Sonst Abbruch vor der ersten Datenabfrage.
3. **Transaktion:** Alle Abfragen laufen in `sql.begin('isolation level repeatable read read only', …)`. Das ergibt einen konsistenten Stand und einen zweiten Schreibschutz.
4. **Statischer Test:** siehe Abschnitt 5. Kein `sql.unsafe`, nur SELECT, keine Erwähnung von `DATABASE_URL` außer `AGENT_DATABASE_URL`, kein `#server/`, kein `node:fs`.

### 3.3 Abfragen (nur SELECT, Datum immer `date::text`)

- **Q1 Einheit-Tage:** `serp_measurements` (`serp_keyword_id, date, status, depth_requested, depth_fetched, retry_count, provider_task_id`), dazu per `UNION ALL` Ranking-Zeilen ohne Messzeile als `unknown_legacy`.
- **Q2 Domains:** `tracked_keywords JOIN projects` → `serp_keyword_id, root_url, projects.cuid`. Auch inaktive Tracking-Zeilen, weil es um Historie geht.
- **Q3 SERPs:** `serp_measurements FULL OUTER JOIN serp_rankings` (so bleiben ausgefallene Tage ohne SERP und Altzeilen ohne Messzeile sichtbar), sortiert nach `serp_keyword_id, date`, gelesen per `cursor(500)`. Items werden sofort auf Host/Rang/URL verdichtet, gehalten werden nur die Tage der gerade bearbeiteten Einheit (Gruppenwechsel nach `serp_keyword_id`), danach wird sie verworfen. Unbegrenzte Scans gelten im Repo als OOM-Pfad (`server/utils/mcp/admin/tools/serp-measurements.ts:15`).

### 3.4 Wochenkennzahlen

Woche = ISO-Woche des Tages (UTC), bei Tripeln die des mittleren Tages D. Basis für M1 bis M4 sind Einheit-Tage, damit geteilte Einheiten nicht mehrfach zählen.

| #   | Kennzahl                                                                                                                | Hinweis                                                                                                                      |
| --- | ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| M1  | Anteil je `status`, `failed` zusätzlich „davon ohne Lauf“ (Platzhalter)                                                 | Vor der Messdiagnose alles `unknown_legacy`                                                                                  |
| M2  | `depth_fetched < depth_requested`                                                                                       | Nur Konsistenzprobe zu M1, siehe Abschnitt 2                                                                                 |
| M3  | **`ok` ohne Seite 2 (Indiz):** `status = ok`, `depth_requested ≥ 11`, `max(rank) ≤ 10`, dazu Verteilung von `max(rank)` | Hinweis auf die blinde Stelle bei „vollständig aussehend“, kein Beweis: eine SERP mit echt weniger Treffern sieht gleich aus |
| M4  | `retry_count` 0 / 1 / 2 / 3+ je Endstatus                                                                               | Vermischt Fehlversuche und Miss-Rechecks, siehe Abschnitt 2                                                                  |
| M5  | Zacken der Projekt-Domain                                                                                               | Abschnitt 3.5                                                                                                                |
| M6  | SERP-Anomalien je Einheit-Tag                                                                                           | Abschnitt 3.5                                                                                                                |

### 3.5 Zacken

**Tripel:** Tage D−1, D, D+1 kalendarisch aufeinanderfolgend, je Einheit und Domain (Keyword-Tag). Gleiche Domain in mehreren Projekten zählt einmal. Positionen a, b, c.

- **Zacke (M5):** a, b, c gerankt, `|b − a| ≥ 3` und `|c − a| ≤ 1`. Abwärts, wenn b > a, sonst aufwärts.
- **Ausfall-Zacke (nur beschreibend):** a und c gerankt, `|c − a| ≤ 1`, b fehlt bei `status = ok`, und `a ≤ depth_requested − 2` (nur dann beweist das Fehlen einen Sprung ≥ 3). Gezählt nur für D vor dem 15.10.2026 (Miss-Recheck) und ab der Messdiagnose (7.10.), also in einem Fenster von etwa einer Woche. Kein Eingang der Entscheidungsregel.
- **SERP-Anomalie (M6):** Vergleichsmenge = Domains, die an D−1 und D+1 vorkommen, höchstens 1 Platz auseinander und auf Rang ≤ `depth_requested − 2`, mindestens 5 Stück. Anomal, wenn an D mindestens 30 % davon fehlen oder um ≥ 3 abweichen. Der Wert ist unabhängig vom Projekt und beantwortet die Ausgangsfrage am direktesten.

**Echte Ranking-Änderung von Messfehler trennen:**

| Störung                              | Gegenmaßnahme                                                                                                                                                                                   |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Echter Wechsel ohne Rückkehr         | Rückkehr am Folgetag ist Pflicht (c höchstens 1 von a entfernt)                                                                                                                                 |
| Volatiles Keyword                    | Spalte „stabil“: zusätzlich Position an D−2 höchstens 1 von a entfernt                                                                                                                          |
| Einzelne Domain bewegt sich wirklich | M6: Eine echte Einzelbewegung verschiebt andere Domains nur um 1 Platz und löst keine Anomalie aus                                                                                              |
| Allgemeine Unruhe                    | Aufwärts-Zacken als Kontrolle. A1b nimmt die beste Position und hilft nur gegen zu schlechte Messungen, darum zählt der Überschuss U = (ab − auf) / N, eine **Untergrenze** (siehe Abschnitt 7) |
| URL-Wechsel                          | Anteil der Zacken mit `url(D) ≠ url(D−1)`                                                                                                                                                       |
| Google-Update oder Provider-Störung  | Die fünf Tage mit dem höchsten Zackenanteil                                                                                                                                                     |
| Wenige Keywords dominieren           | Anteil der zehn Keywords mit den meisten Zacken                                                                                                                                                 |
| Wenige Messungen                     | Keyword zählt erst ab 7 auswertbaren Tripeln, Mindest-N in der Regel unten                                                                                                                      |

**Ausschlüsse**, je Tripel einmal gezählt und im Bericht ausgewiesen, in dieser Reihenfolge: kein kalendarischer Nachbartag, Status nicht `ok` (für die Altzeit: nicht `ok`/`unknown_legacy`), `goto`-Item in einer der Zeilen (gleiche Regex wie `dataforseo.ts:443`), abweichende Task-ID zwischen Ranking und Messung.

### 3.6 Ausgabe

Markdown (oder `--format=json` mit denselben Daten): Zeitraum, Rolle, Konstanten. Wochentabellen M1 bis M6 mit Ära-Spalte (Altzeit / Messdiagnose / ab Recheck 15.10. / ab goto-Fix 02.11.), in der Altzeit ohne Ausfall-Zacken, weil Fehlen dort nichts beweist, und mit der Ausfall-Zacke nur als eigener beschreibender Block vor dem 15.10. Ausschlüsse. U ist als Untergrenze, M3 als Indiz beschriftet. Entscheidungsblock. Stichprobe von 20 Zacken, gestreut über einen Hash aus Einheit und Datum, mit `project_cuid`, `serp_keyword_id` und Zeitraum für `admin_diagnose_serp_change`.

### 3.7 Entscheidungsregel

**Die Schwelle „Zackenrate über 3 % der Keyword-Tage“ wird ersetzt.** Gründe:

- Der Nenner war offen. Über alle Keyword-Tage würde die Standardfrequenz `medium` die Rate verdünnen. Nenner muss das auswertbare Tripel sein.
- Sie misst echte Bewegung mit. Auf Position 11 bis 20 ist Unruhe durch Googles Ende von `num=100` zu erwarten (`server/services/serp/miss-recheck.ts:13-17`). Dort würde sie fast sicher auslösen, in den Top 3 kaum. Bester-Wert-Lesen würde echte Bewegung nur glätten.
- Sie ignoriert, dass der Miss-Recheck Ausfälle seit dem 15.10. schon abfängt und dass goto-Zeilen falsche Zacken erzeugen. Aus demselben Grund ist auch die Ausfall-Zacke A kein Auslöser mehr (Review B1): Im Bewertungsfenster ist sie durch den Recheck neutralisiert, ein Auslöser `L(A) ≥ 0,5 %` wäre zirkulär.
- 3 % wären bei wenigen täglichen Einheiten eine Handvoll Ereignisse, ohne Aussage über die Unsicherheit.

3 % bleibt als reine Beobachtungsmarke im Bericht, ohne Folge.

**Bewertungsfenster:** vollständige ISO-Wochen ab `--decision-from` (Standard 2026-10-19, erste volle Woche nach dem Recheck), höchstens die letzten 8. Nur Tripel mit dreimal `ok`, ohne goto. Heute sind das 3 Wochen (W43 bis W45).

Werte: N = auswertbare Keyword-Tage (a und c gerankt), S = SERP-Anomalien / auswertbare Einheit-Tage (M6, mindestens 5 Vergleichsdomains), U = (ab − auf) / N, eine **Untergrenze**, weil Aufwärts-Zacken keine reine Kontrolle sind. Für S zusätzlich das 95-%-Wilson-Intervall [L, H]. A geht nicht ein.

| Ergebnis               | Bedingung (erste zutreffende Zeile gilt)                                           |
| ---------------------- | ---------------------------------------------------------------------------------- |
| **Nicht entscheidbar** | weniger als 400 auswertbare Einheit-Tage oder Keyword-Tage                         |
| **A1b bauen**          | `L(S) ≥ 0,5 %` oder (`U ≥ 1,0 %` und einseitiger Vorzeichentest ab/auf `p < 0,05`) |
| **Nicht bauen**        | `H(S) < 1,0 %` und `U < 1,0 %`                                                     |
| **Beobachten**         | sonst: Stichprobe der 20 Zacken prüfen, nach 4 Wochen neu auswerten                |

**Begründung der Zahlen:** Bei 1 % trifft es ein tägliches Keyword gut dreimal im Jahr, ein Projekt mit 100 täglichen Keywords etwa einmal pro Tag. Das liegt an der Grenze dessen, was Alarme und Charts ohne Vertrauensverlust vertragen. Bei 400 Tripeln ohne Ereignis liegt H knapp unter 1 % (`3,84 / 403,84`), darunter lässt sich „nicht bauen“ nicht begründen. Die Zahlen sind eine Festlegung, keine Messung. Sie stehen vor dem ersten Lauf fest, damit das Ergebnis sie nicht verschiebt. Eine Änderung muss im Bericht stehen.

**Getrennte Folge aus M3:** Liegt `ok` ohne Seite 2 über 1 %, sind das Kandidaten für einen Klassifikationsfehler, manuell gegen die Roh-Payload zu prüfen (ob `depth` Nicht-Organik mitzählt, ist nicht verifiziert). Bestätigt sich das, wäre ein billiger Wechsel auf `partial` samt vorhandenem Retry die Abhilfe, unabhängig von A1b.

## 4. Texte und i18n

Keine. Der Bericht ist eine interne CLI-Ausgabe auf Deutsch, Locale-Dateien bleiben unberührt.

## 5. Tests

**Unit** (`server/services/serp/__tests__/serp-quality-metrics.test.ts`, von `vitest.config.ts` erfasst; die `.mjs` unter `scripts/` werden aus dem Test importiert, `vitest.config.ts` bleibt unverändert): ISO-Wochen über den Jahreswechsel. Zackengrenzen (Sprung 2/3, Rückkehr 1/2, beide Richtungen, Oszillation). Ausfall-Zacke mit Randlage a = 18/19 bei Tiefe 20, ohne Ausfall bei `partial`, Altzeit oder nach dem 15.10.; die Entscheidungsfunktion ignoriert A. Kalenderlücken und jeder Ausschluss genau einmal gezählt. SERP-Anomalie: Einzelbewegung ergibt keine, unter 5 Vergleichsdomains kein Tripel. M1 bis M4 mit Platzhaltern und `unknown_legacy`. Wilson-Intervall, Vorzeichentest, jede Zeile der Entscheidungstabelle. **Parität** gegen die echten `ownItemForDomain`, `projectDomain` und `isGotoUrl`, Tests sind von den Schichtregeln ausgenommen.

**Statisch** (gleiche Datei): liest die vier `.mjs` als Text. Keine Treffer für `sql.unsafe`, `(?<!AGENT_)DATABASE_URL`, `#server/`, `node:fs` und, außerhalb von Kommentaren und dem Privileg-String aus 3.2, für `INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|CREATE|GRANT`.

**Integration, ungelaufen** (`server/services/serp/__tests__/serp-quality-report.itest.ts`): mit `describeIntegration`, `withCleanDb`, `makeSerpKeyword`, `makeSerpRanking` und `db.$client` aus dem Harness. Prüft Q1 (Altzeilen als `unknown_legacy`), Q2 und Q3 (Sortierung, `date::text`, Cursor). Es läuft kein Postgres, der Test wird geschrieben und nicht ausgeführt.

**Nur manuell:** der Lauf gegen die echten Daten und die Rollenprüfung gegen eine echte Datenbank, beides in einem Checkout mit `.env`.

## 6. Akzeptanzkriterien

1. Ohne `AGENT_DATABASE_URL` endet das Skript mit Exit-Code ungleich 0 und ohne Verbindungsversuch.
2. Quelltext enthält weder `#server/` noch `DATABASE_URL` (außer `AGENT_DATABASE_URL`) noch `sql.unsafe` noch `node:fs`. Der statische Test prüft das und ist grün.
3. Mit einem Rollennamen ungleich `rankheld_agent_ro` oder vorhandenem Schreibrecht bricht das Skript vor der ersten Datenabfrage ab (Unit-Test der Prüffunktion).
4. Alle Abfragen laufen in einer `read only`-Transaktion (Test mit Fake-Client).
5. Die Unit-Tests aus Abschnitt 5 sind grün, inklusive Parität mit `ownItemForDomain`, `projectDomain` und `isGotoUrl`.
6. Aus Fixtures erzeugt das Skript Markdown mit einer Zeile je ISO-Woche, Ausschlusstabelle, Entscheidungsblock und Stichprobe. `--format=json` liefert gültiges JSON mit denselben Werten.
7. Die Entscheidungsfunktion liefert für je eine Fixture jedes der vier Ergebnisse.
8. `pnpm test:unit` und `npx eslint .` sind grün. `git status` zeigt nur Dateien aus Abschnitt 8.
9. Der Integrationstest existiert und ist im Bericht als ungelaufen gekennzeichnet.

## 7. Risiken, offene Fragen, Nicht-Umgesetztes

- **Kleine Stichprobe.** Bei wenigen täglichen Einheiten ist „nicht entscheidbar“ das wahrscheinliche Ergebnis. **Entscheidung des Auftraggebers, nicht Teil der Umsetzung:** Sollen vorübergehend rund 50 Keywords auf `high` laufen? Aus der Spec vom 20.09. zurückgerechnet (0,0144 $ / 6 Tasks) wären das etwa 3,60 $ im Monat, der Preis ist nicht aktuell geprüft.
- **M6 kann echte Unruhe sein** (Rechenzentren, Updates). S ist also keine reine Fehlerquote. Für A1b ist das tragbar, eine Zweitmessung glättet auch dann.
- **Aufwärts-Zacken sind keine reine Kontrolle.** Fehlen Ergebnisse oberhalb der Domain, steigt sie scheinbar. U unterschätzt Artefakte dann, und „beste Position“ würde solche Fehler bevorzugen. Das betrifft den Entwurf von A1b.
- **Zwei Lesungen desselben Tages** liegen nur im Raw-Speicher (`server/services/serp/import.ts:214`). Das wäre die beste Grundwahrheit, falls das Ergebnis „Beobachten“ lautet, ist hier aber nicht umgesetzt.
- **goto-Altdaten** werden ausgeschlossen, nicht repariert.
- **Außerhalb von A1a:** `scripts/serp-diag.mjs` verstößt gegen die Datenbankregel in `AGENTS.md` und sollte auf `AGENT_DATABASE_URL` umgestellt werden.
- **Offene Frage:** Soll A1b in der geplanten Form bleiben? Sein erster Auslöser ist bereits gebaut; die Regel stützt sich deshalb auf S und U.
- **Nicht umgesetzt:** Alerting, Trennung von Retry und Recheck in `retry_count`, `pnpm`-Skript.

## 8. Berührte Dateien und Aufwand

Neu, alle innerhalb der Besitzgrenze A1a:

- `scripts/serp-quality-report.mjs`
- `scripts/lib/serp-quality-queries.mjs`
- `scripts/lib/serp-quality-metrics.mjs`
- `scripts/lib/serp-quality-render.mjs`
- `server/services/serp/__tests__/serp-quality-metrics.test.ts`
- `server/services/serp/__tests__/serp-quality-report.itest.ts`
- `docs/superpowers/specs/2026-11-10-serp-quality-report-design.md`

Der eigentliche Bericht entsteht beim Lauf durch Umleiten der Ausgabe, zum Beispiel nach `docs/superpowers/notes/`.

**Aufwand:** 1,5 PT (Plan: 1 PT). Das Plus kommt von M6, den Ausschlüssen und der Paritätsprüfung.

## 9. Umsetzung: Abweichungen und Auflagen

- **B1 (blockierend, umgesetzt):** Im Code nachgeprüft (`import.ts:228-238`, `miss-recheck.ts:19-34`, `serp-measurement.repo.ts:66-86`): Eine `ok`-Messung, die eine getrackte Domain verliert, die zuletzt auf Position ≤ 30 stand, wird beim ersten Lauf der Nacht (`previousRetries === 0`) einmal nachgemessen, und das Ergebnis überschreibt Ranking und Messzeile desselben Tages. Die Entscheidungsregel stützt sich daher auf S und U. A ist nur beschreibend und auf D vor dem 15.10. begrenzt.
- **N1, N3, N4 (umgesetzt):** Satz zu den Admin-Tools korrigiert, U als Untergrenze und M3 als Indiz in Spec und Ausgabe markiert.
- **Abweichung Speicher:** Statt eines Vier-Tage-Fensters hält das Skript alle Tage der gerade bearbeiteten Einheit (nach `serp_keyword_id` sortierter Strom), weil D−2 und die Mindestzahl von 7 Tripeln ohnehin die Einheit voraussetzen. Der Speicher bleibt durch eine Einheit begrenzt.
- **Zusatz:** `serp-quality-render.mjs` (Ausgabe) ist eine vierte Datei, damit Metrik und Text getrennt bleiben. Die Mindestzahl von 7 Tripeln gilt über den gesamten gewählten Zeitraum, nicht nur im Bewertungsfenster; unterschrittene Keywords erscheinen als Ausschluss `too_few`.
- **Nicht angefasst:** `scripts/serp-diag.mjs` (verbindet mit `DATABASE_URL`), siehe Abschnitt 7. Die Spec wurde nicht gekürzt.
