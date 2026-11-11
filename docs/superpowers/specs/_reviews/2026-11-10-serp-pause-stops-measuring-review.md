# Review: FM10 „Pausieren stoppt die Messung"

**Spec:** `docs/superpowers/specs/2026-11-10-serp-pause-stops-measuring-design.md`
**Reviewer:** unabhängig, strikt gegen den Code in `feat/phase0-integration` (`ae2560c`), nur lesend.
**Datum:** 2026-11-10

## Urteil

**FREIGABE MIT AUFLAGEN.**

Die Faktenlage der Spec ist ungewöhnlich sauber: jede zentrale Behauptung des Ist-Zustands
ließ sich mit Datei und Zeile bestätigen, die Zusatzbefunde (a)–(d) stimmen, und der
Kernentwurf (live filtern statt `serp_keywords.active` ableiten, plus `activated_at` für
Sweep 4) ist tragfähig und schichtentreu. Es gibt genau **einen blockierenden Befund**: die
Spec ändert `alert-rules.ts`, eine FM11-Datei, und baut darauf ein Akzeptanzkriterium, das
FM10 ohne diese Änderung nachweislich **nicht** erfüllt. Das muss aufgelöst werden, bevor
implementiert wird. Der Rest sind Präzisierungen.

---

## Blockierende Befunde

### B1 — Alert-Ausschluss gehört FM11; Kriterium 11 ist ohne die (verbotene) Änderung falsch

**Fundstelle Spec:** §3.3 (Service, „`notifications/alert-rules.ts:detectKeywordAlerts`:
`if (!keyword.active) return []`", Zeile 85), §2-Tabelle Zeile 33 („pausierte Keywords lösen
Alerts aus"), Akzeptanzkriterium 11 (Zeile 169), §5 (`alert-rules.test`), Berührte Dateien
(Zeile 185: `server/services/notifications/alert-rules.ts`), Stufe 1 („Alert-Ausschluss").

**Fundstelle Code:**

- Der Alert-Lauf ist **nicht** messungsgetrieben, sondern ein nächtlicher Sweep über die
  **ganze** Keyword-Liste des Projekts: `runRankingAlertsForProject` lädt `listTrackedKeywordDtos`
  und ruft `detectProjectAlerts` über alle Zeilen (`ranking-alerts.ts:67-70`).
- `listTrackedKeywordDtos` filtert `active` **nicht** (`list.ts:153` gibt `active` nur als Feld
  aus) und leitet `position`/`previousPosition`/`change` aus den **letzten zwei gemessenen Tagen**
  ab, nicht aus einem Kalenderfenster (`list.ts:33-34, 100-127, 160-162`). `pending` ist nur
  `true`, wenn es gar keine Messung gibt (`list.ts:168`).
- `detectKeywordAlerts` bricht nur bei `pending` ab und feuert sonst auf `keyword.change`
  (`alert-rules.ts:44-93`). Kein `active`-Check.

**Konsequenz:** Nach FM10 wird ein pausiertes Keyword eingefroren — die „letzten zwei
gemessenen Tage" bleiben für immer dieselben, `change` bleibt auf dem letzten Sprung stehen,
und der nächtliche Lauf feuert denselben Alert jede Nacht erneut. FM10 ändert nichts am
Alert-Pfad. Die einzige Stelle, die Kriterium 11 erfüllen würde, ist genau der Eingriff in
`alert-rules.ts` — die Datei, die der Auftrag FM11 (Alert-Frische) zuweist und die FM10 nicht
anfassen darf. **Entweder** verletzt die Spec die Besitzgrenze (so wie geschrieben), **oder**
sie lässt die Änderung weg und Kriterium 11 sowie die §2-Aussage werden schlicht falsch.

Schärfer noch: FM10 **verschlimmert** das Problem gegenüber heute. Heute wird ein pausiertes
Keyword weiter gemessen, sein `change` spiegelt also echte Bewegung; nach FM10 friert es auf
dem letzten Sprung ein und wiederholt genau diesen Alert dauerhaft. FM10 ohne FM11 ist damit
eine neue Quelle für Alert-Spam.

**Korrekturvorschlag:**

1. Den Eingriff in `alert-rules.ts` aus §3.3, §5, „Berührte Dateien" und Stufe 1 **streichen**.
2. Kriterium 11 streichen oder umformulieren zu „wird gemeinsam mit FM11 erbracht (FM10 liefert
   die Voraussetzung: keine neuen Messungen mehr)".
3. §2-Tabelle Zeile 33 so umschreiben, dass die Alert-Unterdrückung **FM11s** Aufgabe ist, nicht
   FM10s.
4. In §7 ein Sequencing-Risiko ergänzen: **FM10 darf nicht vor FM11 ausgeliefert werden**, sonst
   wiederholen pausierte Keywords ihren letzten Alert dauerhaft. (Alternativ FM11 die winzige
   Zeile `if (!keyword.active) return []` übergeben — aber das ist eine FM11-Entscheidung, nicht
   FM10s.)

Der Rest von Stufe 1 (Prädikat, Planer, Retry-Filter, `activated_at`, Sweep 4) stoppt die Kosten
**unabhängig** vom Alert-Pfad und bleibt ohne diese Änderung auslieferbar.

---

## Nicht blockierende Befunde

### N1 — Migration: UTC-Cast explizit machen

§3.2, Zeile 65/70. `SET activated_at = created_at` castet `timestamp` (ohne Zeitzone,
`helpers.ts:15-18` bestätigt) nach `timestamptz` über die **Sitzungszeitzone** — die Spec
kennzeichnet das selbst als „nicht verifiziert". Besser deterministisch: `SET activated_at =
created_at AT TIME ZONE 'UTC'`. Praktisch ist der Backfill harmlos (Altzeilen liegen weit in der
Vergangenheit, nur `now()`-Reaktivierungen sind zeitkritisch und die sind korrekt), aber die
Annahme gehört in den Cast, nicht in eine Fußnote.

### N2 — Migration: Sperrverhalten einen Satz wert

§3.2. `ADD COLUMN` nullable ist in PG11+ reine Metadaten (sofort), das `UPDATE` schreibt jede
Zeile neu, und `SET NOT NULL` nimmt kurz eine `ACCESS EXCLUSIVE`-Sperre mit vollem Scan. Für
`tracked_keywords` (eine Zeile je Projekt×Keyword, klein) unkritisch; ein Satz dazu nimmt die
Frage vorweg. Kein `NOT VALID`/`VALIDATE`-Tanz nötig.

### N3 — `activated_at`-Update: OLD-Wert-Semantik benennen

§3.3. `activated_at = CASE WHEN active THEN activated_at ELSE now() END`, nur bei
`patch.active === true`. Das ist korrekt — in Postgres referenziert `active` im SET den
**Zeilenwert vor** dem UPDATE, also: `false→true` ⇒ `now()`, `true→true` ⇒ unverändert. Diese
Abhängigkeit von der OLD-Wert-Semantik sollte ein Halbsatz festhalten, sonst liest der nächste
Entwickler es als Selbstreferenz. Zweitens: ein erneutes Anlegen eines bereits (pausiert)
getrackten Keywords läuft über `insertIgnoringDuplicate`/`onConflictDoNothing`
(`tracked-keyword.repo.ts:104-116`) und **reaktiviert nicht** — `activated_at` bleibt. Das ist
heutiges Verhalten und vermutlich gewollt; kurz bestätigen. Neue Trackings bekommen `activated_at`
über den Spalten-Default `now()` — das deckt „Neuanlage" ab, ohne eine zusätzliche Schreibstelle.

### N4 — Index für den 04:00-Sweep

§3.1 Punkt 4. Das `EXISTS (… t.serp_keyword_id = k.id AND t.active)` nutzt
`tracked_keywords_serp_keyword_idx` (nur `serp_keyword_id`, `schema.postgres.ts:1409-1411`); `AND
t.active` ist ein Filter nach dem Index-Zugriff. Für `findAllMeasurable` über alle aktiven
Einheiten ist das ein Semi-Join mit N Index-Proben — funktional in Ordnung, aber ein partieller
Index `(serp_keyword_id) WHERE active` würde den täglichen Sweep billiger machen, falls die
Einheitenzahl wächst. Optional, nicht blockierend.

### N5 — Kette: Abschluss bei pausiertem letztem Tracking explizit dokumentieren

§2 letzter Absatz. Verifiziert und **korrekt**, aber die Spec lässt den Fall „keine brauchbare
Probe" offen. Belegt: `advanceDueChains` listet fällige Ketten **unabhängig** vom Tracking-Status
(`measure-chain-tick.ts:38-42`), `decideChainStep` mit `stillBeSure=false` und `samples.length===0`
gibt `pollAgain()` (`serp-measure-chain.ts:246-247`), und am Deadline (`BE_SURE_DEADLINE_MS`, 2 h)
schließt `nowMs >= deadlineMs` die Kette mit `finalize("deadline")` (`serp-measure-chain.ts:244`,
`finalize`→`resultFromAvailable` ⇒ `no_result`-Platzhalter). Die Kette **verwaist also nicht**,
sie schließt nach spätestens 2 h sauber. Reaktivierung mitten in der Kette: `loadChainContext`
liest live (`measure-chain.ts:62-79`), die Kette läuft normal weiter. Beide Sätze gehören in §2
oder §7, weil die aktuelle Formulierung „wartet auf offene Abfragen" den Deadline-Abschluss
unausgesprochen lässt.

### N6 — Zitat-Präzision

- §2-Tabelle Zeile 28: „`serp-volume-enqueue.ts:41-43`" meint den **Processor**
  (`server/workers/processors/serp-volume-enqueue.ts`), nicht `server/utils/serp-volume-enqueue.ts`
  (nur 29 Zeilen). Zwei gleichnamige Dateien — Pfad disambiguieren.
- §2 Zeile 39: „`serp-measure-chain.ts:246-247`" ist korrekt, liegt aber in `shared/utils/`, nicht
  in `server/services/`. Pfad ergänzen.
- Inhaltlich sind beide Behauptungen richtig.

### N7 — A2-Flächen werden mitgeändert

§3.5/§4. FM10 ändert `costEstimate.bulkPause`/`bulkReactivate` (Locale) und den Kommentar in
`serp-cost-estimate.ts:202` — A2-Flächen. Der Auftrag setzt die Besitzgrenzen-Tabelle für FM10
außer Kraft und A2 ist bereits integriert (`ae2560c`), also zulässig. Zwei Hinweise: (1) Die
Berechnung in `cost-estimate.ts:224-258` bleibt unverändert, nur das Label wird zur Obergrenze —
das ist konsistent, deshalb taucht `KeywordBulkActionBar.vue` zurecht **nicht** in „Berührte
Dateien" auf (es nutzt den Schlüssel bereits, `:186-193`). (2) `bulkReactivate` existiert schon
(`de.ts:494`/`en.ts:484`); §4 kann das als „Textänderung", nicht „neu" kennzeichnen.

### N8 — Migrationsnummer auch gegen A2 absichern

§7 plant die Kollision nur gegen FM11 (→0041). A2 hat (Stand `ae2560c`) **keine** Migration
hinzugefügt (höchste ist `0039_serp_measure_mode`, A1b), 0040 ist heute frei. Ein Satz, dass A2
keine Migration beisteuert, schließt die Lücke.

---

## Zusatzbefunde (a)–(d): bestätigt oder widerlegt

**(a) Takt „low" ⇒ nach Pausieren ~4× teurer — BESTÄTIGT.** `recomputeSerpKeywordFrequency` liest
nur aktive Trackings (`tracked-keyword.repo.ts:84-96`), fällt ohne solche auf
`maxSerpFetchFrequency([]) = "medium"` (`serp-fetch-frequency.ts:37`) und speichert das
(`keyword-units.ts:102-104`). `low`=30-Tage-Fenster, `medium`=7-Tage (`serp-fetch-frequency.ts:22-25`):
30/7 ≈ 4,3. Monatlich → wöchentlich, also rund viermal. Für `high` seltener.

**(b) Verwaiste Einheiten nach Projektlöschung werden weiter gemessen — BESTÄTIGT.**
`project-delete.repo.ts:84-87` löscht nur `projects`; `tracked_keywords` folgen per FK-Kaskade
(`schema.postgres.ts:1377-1382`), aber `serp_keywords` hat keinen FK von `projects` und bleibt mit
`active=true` (Default, `:1314`). `findAllActive` (`serp-keyword.repo.ts:191-193`) nimmt sie
weiter.

**(c) Retries mit expliziten IDs prüfen keinen Aktiv-Status — BESTÄTIGT.** `planRetry` reiht
`serpEnqueue.add({ serpKeywordIds: [id] })` ein (`measurement.ts:152-158`); der explizite Pfad
nutzt `findByIds` **ohne** jeden `active`-Filter (`enqueue.ts:56-58`, Doc-Kommentar „regardless of
the `active` flag" `:45-48`).

**(d) `serp_keywords.active` hat als einzige Schreibstelle `setActive`; „bei Anlage und Löschung
gesetzt" ist falsch — BESTÄTIGT.** Einzige UPDATE-Stelle auf `active` ist
`setActive` (`serp-keyword.repo.ts:289-296`, Admin-Pause). Die Anlage setzt `active` **nicht**
explizit — es gilt der Spalten-Default `true` (`insertIgnoringDuplicate :17-34`, Default `:1314`).
Einen Löschpfad für `serp_keywords.active` gibt es nicht. Die Auftrags-Formulierung „active wird
bei Anlage und Löschung gesetzt" ist somit unzutreffend; die Spec hat recht.

**Planer-Vollständigkeit:** Alle enqueuenden Pfade sind erfasst. Cron
(`findAllActive`→`findAllMeasurable`), explizite IDs/Retry (`findByIds`→`findMeasurableByIds`),
Suchvolumen (`selectPendingVolumeUnits`, `serp-keyword.repo.ts:151-184`, filtert `active`
`:177`), Sweep 4 (`listActiveUnitsLackingRowOn`, `serp-measurement.repo.ts:223-254`, `WHERE
k.active` `:242`), be-sure-Kette (`listBeSureSerpKeywordIds :192-207`), Ketten-Domains/Miss-Recheck
(aktive Trackings, `measure-chain.ts:73`, `miss-recheck.ts:49-51`). Kein weiterer Planer misst
nach dem Entwurf noch. Import/Projekt-Events bleiben bewusst ungefiltert
(`measurement.ts:238-239`), passend zu Kriterium 8. **Kein fehlender Planer gefunden.**

---

## Kriterienliste (objektiv prüfbar?)

| #   | Prüfbar  | Anmerkung                                                                                                                                                                                   |
| --- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | ja       | `findAllMeasurable` + Cron-Test; itest deckt es                                                                                                                                             |
| 2   | ja       | wie 1, verwaist (kein Tracking)                                                                                                                                                             |
| 3   | ja       | zwei Projekte, eines aktiv — itest                                                                                                                                                          |
| 4   | ja       | explizite ID ohne aktives Tracking: `provider.enqueue` nicht aufgerufen                                                                                                                     |
| 5   | ja       | Erstmessung über `enqueueSerpFirstMeasurement` (`index.post.ts:60`), neues Tracking aktiv ⇒ `EXISTS` greift                                                                                 |
| 6   | ja       | Sweep-4-itest: kein Platzhalter bis einschl. Reaktivierungstag (`activated_at < date`)                                                                                                      |
| 7   | ja       | Reaktivieren reiht nichts; eindeutiger Index schützt Doppel-Messung                                                                                                                         |
| 8   | ja       | Postback/Reconcile nach Pause speichert (ungefilterter Import)                                                                                                                              |
| 9   | ja       | `selectPendingVolumeUnits` + `activeTrackingExists`                                                                                                                                         |
| 10  | ja       | Admin-Pause (`active=false`) fällt aus `findAllMeasurable`; `findMeasurableByIds` lässt Admin-Flag bewusst weg (unveränderte Erstmessung admin-pausierter Einheiten — Auftragsentscheidung) |
| 11  | **nein** | siehe B1 — nicht durch FM10 allein erfüllbar                                                                                                                                                |
| 12  | ja       | `cost-estimate.test.ts` Regressionswerte; „bis zu" leckt nichts                                                                                                                             |
| 13  | ja       | Meta-Kriterium (eslint/typecheck/Parität)                                                                                                                                                   |

Bis auf Kriterium 11 sind alle nummeriert, objektiv und mit dem geplanten Testaufbau prüfbar.

---

## Design, Atomarität, Migration, Kosten, Schichten

- **Live filtern statt ableiten (§3.1):** Tragfähig. Vermeidet Kollision zwischen Admin-Pause und
  „hat Tracker", braucht keine Transaktion/`FOR UPDATE` (der Schreibpfad ist bewusst
  nicht-transaktional, `writes.ts:14-21`, `keyword-units.ts:11-19`), erfasst verwaiste Einheiten
  gratis. Kein Wettlauf, weil der Filter nur festgeschriebenen Stand liest.
- **Sweep 4 / `activated_at` (§3.2–3.3):** Durchgerechnet und korrekt. Szenario Pause→Reaktivierung
  am Tag D: `isUnitDueOn` hält die Einheit nach langer Pause für fällig (`measurement.ts:364-377`),
  ohne Guard schriebe Sweep 4 für D-1/D-2 (Pausentage) „Messung ausgeblieben". Mit
  `t.activated_at < date::date` fällt D selbst und jeder frühere Tag raus (`activated_at=D ≮ D`,
  `≮ D-1`), ab D+1 greift wieder die normale Lücken-Erkennung. Deckt Kriterium 6. Die Spalte ist
  die kleinste tragfähige Lösung (`updated_at` würde bei jeder Bearbeitung springen). Journal-/
  Migrationskonvention passt zu `0038`/`0039` (handgeschrieben, `meta/_journal.json` idx 40 nächste,
  version „7").
- **Kosten (§3.5, §4):** `estimateBulkKeywords` summiert den eigenen Monatsbedarf der aktiven
  Auswahl als `current` (`cost-estimate.ts:245-258`) — genau die Obergrenze der Ersparnis beim
  Pausieren. `monthlyRangeFor` bezieht den Modus ein, also be-sure ×2/×3 konsistent. „bis zu" ist
  ehrlich und verrät kein fremdes Projekt (Einheit höchstens einmal je Projekt,
  `schema.postgres.ts:1404-1407`; Kommentar `cost-estimate.ts:52-55`). Reaktivieren reiht nichts
  sofort, also bleibt „nur der Monatsbetrag bewegt sich" wahr (`:220-221`).
- **Schichten:** Eingehalten. SQL-Fragment `activeTrackingExists` im Repository; `serp-keyword.repo`
  importiert es aus `tracked-keyword.repo` (Repo→Repo ist erlaubt, Präzedenz
  `serp-measurement.repo`). Services (`enqueue.ts`) tauschen nur Repo-Funktionen, kein `drizzle`/`sql`.
  Adapter unberührt. `requireOwnedProject` bleibt, wo es war.
- **§3.4-Abfragen:** Beide rein lesend (nur `SELECT`), keine Nebenwirkung. Query 1 klassifiziert
  korrekt (`nur_pausiert`/`verwaist`) und die Monats-Hochrechnung (high≈30,4; medium≈4,35;
  low≈1,01) ist richtig. Query 2 ist gegen das echte `worker_task_events`-Schema gültig: `task_name`
  (`:122`), `summary` jsonb (`:140`), `created_at` (`:117`); der Regex-Guard vor dem `::int`-Cast
  verhindert Cast-Fehler. Für `AGENT_DATABASE_URL` (RO-Rolle) unbedenklich.
- **Aufwand/Stufen:** 2–2,5 PT realistisch (Migration + itests). Stufe 1 stoppt die Kosten
  eigenständig — auch ohne den (zu streichenden) Alert-Teil. Länge ~3 Seiten, im Rahmen; kürzbar
  wäre am ehesten die Risiko-Liste in §7.

---

## Was ich geprüft habe und wie

Gegen den Code in `/home/christian/.t3/worktrees/rankheld-aio/phase0-integration`, nur lesend,
keine DB, kein Server, kein Install. Vollständig gelesen: `serp-fetch-frequency.ts`, `writes.ts`,
`serp-keyword.repo.ts`, `keyword-units.ts`, `tracked-keyword.repo.ts`, `enqueue.ts`,
`measure-chain.ts`, `measure-chain-tick.ts`, `shared/utils/serp-measure-chain.ts`,
`miss-recheck.ts`, `ranking-alerts.ts`, `alert-rules.ts` (1-120). Gezielt: `measurement.ts`
(planRetry 140-165, announce 214-255, isUnitDueOn/fillMissing 350-433), `serp-measurement.repo.ts`
(223-254), `reconcile.ts` (145-174), `list.ts` (dto-Ableitung), `cost-estimate.ts` (40-59,
210-258), `serp-cost-estimate.ts` (198-206), `KeywordBulkActionBar.vue` (184-196), `de.ts`/`en.ts`
(bulkPause/bulkReactivate), `project-delete.repo.ts` (82-90), `schema.postgres.ts` (1310-1412),
`helpers.ts` (timestamps), `cron-scheduler.ts`, die vier Admin-/Keyword-Adapter
(`index.post.ts:60`, `bulk-active.post.ts:34`, beide `[id].patch.ts`), `admin/dataforseo.ts`
(countBy-Durchreichung), `workerTaskEvents`-Schema. Migrations/Journal: `0038`/`0039` + `_journal.json`.
Grep über `server/` und `app/` nach allen Lesern von `serp_keywords.active`/`tracked_keywords.active`.

Jede Ist-Zustands-Zeile der Spec mit Zeilenangabe wurde gegen die Datei gehalten; alle trafen zu
(bis auf die zwei Pfad-Ungenauigkeiten in N6, inhaltlich korrekt).

## Was ich nicht prüfen konnte

- **Laufzeit/Anzahl betroffener Einheiten** — keine DB, kein `AGENT_DATABASE_URL`, kein `psql`.
  Die §3.4-Abfragen sind statisch validiert, aber ungelaufen.
- **Integrationstests** — ungelaufen (kein Postgres); nur auf Plausibilität gelesen.
- **`created_at`-Zeitzone der Bestandsdaten** — der Spaltentyp ist `timestamp` ohne Zeitzone
  (verifiziert), aber womit die Werte tatsächlich geschrieben wurden (UTC?), ist ohne Datenzugriff
  nicht belegbar (siehe N1).
- **Tatsächlicher EXPLAIN-Plan** von `findAllMeasurable` unter 04:00-Last (N4) — nur strukturell
  beurteilt.
