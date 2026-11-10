# FM10: Pausieren stoppt die Messung

**Datum:** 2026-11-10 · **Stand:** `feat/phase0-integration` (`ae2560c`, enthält Phase 0, A1b, A2)
**Wortwahl:** „Abfrage“ = eine Anfrage an Google über DataForSEO, „Messung“ = gespeichertes Tagesergebnis (`serp_measurements`). „Einheit“ = Zeile in `serp_keywords` (Keyword × Ort × Sprache × Gerät).

## 1. Ziel und Nicht-Ziele

**Ziel.** Eine Einheit ohne aktives Tracking (`tracked_keywords.active = true`) löst keine Abfrage mehr aus: kein Cron, kein Retry, kein Suchvolumen, kein Platzhalter „Messung ausgeblieben“. Wird wieder ein Tracking aktiv, misst der nächste 04:00-Lauf nach dem gewohnten Takt, ohne zweite Messung am selben Tag. Historie bleibt unverändert, es wird nichts gelöscht.

**Nicht-Ziele.** Verhalten der Alert-Regeln (FM11, separat: FM10 ändert `alert-rules.ts`, `ranking-alerts.ts` und `list.ts` nicht). Sofortmessung beim Reaktivieren. Grenzkosten je Projekt (würde fremde Projekte verraten, siehe 3.5). Ändern der Admin-Pause und ihres Fortsetzen-Verhaltens. Aufräumen verwaister Einheiten (kein DELETE).

## 2. Ist-Zustand (im Code belegt)

**Pausieren.** `updateTrackedKeyword` setzt nur `tracked_keywords.active` (`server/services/serp/writes.ts:62-64,108-110`) und ruft `recomputeSerpKeywordFrequency` auf (`:112-114`). Die Massenaktion läuft je ID durch dieselbe Funktion (`writes.ts:153-169`, Route `tracked-keywords/bulk-active.post.ts:34`). Dasselbe gilt für den Admin-Schalter je Tracking (`keyword-units.ts:76-89`, Route `admin/dataforseo/tracked-keywords/[id].patch.ts:15`). `fetch_frequency` und `measure_mode` des Trackings bleiben erhalten.

**Folge.** `recomputeSerpKeywordFrequency` liest nur aktive Trackings (`tracked-keyword.repo.ts:84-96`). Ohne aktives Tracking fällt `maxSerpFetchFrequency([])` auf `"medium"` zurück (`shared/utils/serp-fetch-frequency.ts:37`) und wird gespeichert (`keyword-units.ts:102-104`). Die Einheit wird dann **wöchentlich** weiter gemessen. Für `low` (alle 30 Tage) heißt das: Pausieren macht die Einheit **rund viermal teurer**, für `high` nur seltener. Bestätigt.

**Wo `serp_keywords.active` geschrieben wird.** Nur an einer Stelle: im Admin-Pausenschalter `serpKeywordRepo.setActive` (`serp-keyword.repo.ts:289-296`), aufgerufen über `admin/dataforseo.ts:161-166` und `api/admin/dataforseo/keywords/[id].patch.ts:14`. Bei der Anlage gilt der Spalten-Default `true` (`schema.postgres.ts:1314`), `insertIgnoringDuplicate` setzt `active` nicht (`serp-keyword.repo.ts:17-34`). Eine vollständige Suche nach `update/insert(serpKeywords|trackedKeywords)` findet nur die Repository-Stellen `serp-keyword.repo.ts:21,100,207,219,291` und `tracked-keyword.repo.ts:108,138,154,175,225`. Der Regressionstest nennt diese Spalte „the actual cost lever behind the admin pause toggle“ (`server/workers/processors/__tests__/serp-enqueue.test.ts:41-62`). **`serp_keywords.active` bedeutet also „Admin-Pause“, nicht „hat Tracker“.**

**Löschpfade.** Eine Route zum Löschen einzelner Trackings gibt es nicht (keine `*.delete.ts` unter `tracked-keywords/`). Beim Löschen eines Projekts wird nur `projects` gelöscht (`project-delete.repo.ts:84-87`). `tracked_keywords` folgen per FK-Kaskade (`schema.postgres.ts:1377-1379`), die Einheit bleibt bestehen und aktiv. **Verwaiste Einheiten werden weiter gemessen.** Gruppenaktionen (`bulk-group`, `bulk-target-page`, Löschen einer Gruppe in `group-writes.ts`) ändern `active` nicht.

**Planer und Leser:**

| Stelle                                                     | Datei:Zeile                                                                                                                 | Filter heute                                                                                                                                                                                                                                   |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cron 04:00 UTC (`Cron`, legt BullMQ-Job `serp-enqueue` an) | `cron-scheduler.ts:17,221-222` → `enqueue.ts:56-72` → `findAllActive` `serp-keyword.repo.ts:191-193`                        | nur `serp_keywords.active`                                                                                                                                                                                                                     |
| Explizite IDs (Erstmessung, Retry)                         | `index.post.ts:60`, `measurement.ts:152-158` → `enqueue.ts:56-62`                                                           | **keiner** („regardless of the `active` flag“, `enqueue.ts:45-47`)                                                                                                                                                                             |
| Suchvolumen 06:00 + Erstmessung                            | `cron-scheduler.ts:18`, Processor `server/workers/processors/serp-volume-enqueue.ts:41-43` → `serp-keyword.repo.ts:151-184` | nur `serp_keywords.active` (Monats-Guard `:172`)                                                                                                                                                                                               |
| Sweep 4 „Messung ausgeblieben“                             | `reconcile.ts:157-165` → `measurement.ts:389-433` → `serp-measurement.repo.ts:223-254`                                      | nur `k.active` (`:242`), nimmt den **heutigen** Takt für drei zurückliegende Tage                                                                                                                                                              |
| „Be sure“-Kette                                            | `tracked-keyword.repo.ts:192-207`                                                                                           | aktives Tracking mit `be_sure` **und** `k.active`                                                                                                                                                                                              |
| Domains der Kette, Miss-Recheck                            | `measure-chain.ts:62-79`, `miss-recheck.ts:37-55`                                                                           | nur aktive Trackings                                                                                                                                                                                                                           |
| Import, Projekt-Events                                     | `import.ts` (kein `active`), `measurement.ts:238-239`                                                                       | keiner, Ergebnis wird immer gespeichert                                                                                                                                                                                                        |
| Ranking-Alerts                                             | `ranking-alerts.ts:66-70`, `alert-rules.ts:44-47`, `list.ts:153`                                                            | **keiner**, und der Lauf ist nicht messungsgetrieben: er geht nächtlich über die ganze Keyword-Liste (`listTrackedKeywordDtos` filtert `active` nicht). FM10 liefert nur die Voraussetzung (keine neuen Messungen); die Regeln behandelt FM11. |
| Wochenzusammenfassung, Trend                               | `ranking-summary.ts:57-58`                                                                                                  | nur aktive Trackings                                                                                                                                                                                                                           |
| `admin_serp_health`                                        | `mcp-serp-measurements.ts:291-298`                                                                                          | aktive Trackings des Projekts                                                                                                                                                                                                                  |
| `admin_diagnose_serp_coverage`                             | `mcp-serp-coverage.ts:94-96,192`                                                                                            | aktive Trackings, zeigt `unitActive`                                                                                                                                                                                                           |
| `admin_inspect_serp_measurements`                          | `mcp-serp-measurements.ts:227`                                                                                              | alle Trackings (Historie)                                                                                                                                                                                                                      |

**A1b-Kette beim Pausieren.** `loadChainContext` liefert `stillBeSure = false`, sobald kein aktives `be_sure`-Tracking mehr da ist (`measure-chain.ts:65-78`). `decideChainStep` (`shared/utils/serp-measure-chain.ts`) schließt dann mit `mode_changed`, **aber nur, wenn schon eine brauchbare Probe vorliegt**. Sonst wartet sie (`pollAgain`) und schickt keine neue Abfrage (`:246-247`). Sie bleibt dabei nicht hängen: `advanceDueChains` listet fällige Ketten unabhängig vom Tracking-Status (`measure-chain-tick.ts:38-42`), und am Ketten-Deadline (`BE_SURE_DEADLINE_MS`, 2 h) schließt `finalize("deadline")` (`:244`) mit dem Ergebnis aus `resultFromAvailable`, ohne Probe also als `no_result`. Wird mitten in der Kette wieder aktiviert, liest `loadChainContext` live und die Kette läuft normal weiter. Ohne aktive Domains gibt es kein „agreed“ (`agreementGap`, `:86-87`), das Ergebnis kommt aus `resultFromAvailable`. Die neue Regel passt dazu: Die Kette schickt keine weitere Abfrage, und am Folgetag fehlt die Einheit im Cron.

**Kostenschätzung A2.** `estimateBulkKeywords` summiert den eigenen Bedarf der aktiven Auswahl als `current`, `reactivate` ist der Bedarf der pausierten Auswahl (`cost-estimate.ts:245-258`). Der Typ-Kommentar sagt „current = saved by pausing“ (`shared/utils/serp-cost-estimate.ts:202`). Die Leiste zeigt `costEstimate.bulkPause` mit `estimate.current.worstCaseUsd` (`KeywordBulkActionBar.vue:186-193`, `de.ts:495`, `en.ts:485`). Heute stimmt das in keinem Fall, auch nicht bei Einheiten ohne zweites Projekt. Die A2-Spec schließt eine Grenzkosten-Rechnung bewusst aus, weil sie fremde Projekte verrät (`2026-11-10-serp-cost-estimate-design.md:80`, Code-Kommentar `cost-estimate.ts:52-55`).

**UI.** Statusfilter aktiv/pausiert/alle und das Badge „Pausiert“ gibt es schon (`keywords/index.vue:94,118-119,160,485`). Die Admin-Seite zeigt `trackedByCount`, gezählt über alle Trackings, auch pausierte (`admin/dataforseo.vue:271`, `tracked-keyword.repo.ts:290-300`).

**Nicht verifiziert:** Wie viele Einheiten heute betroffen sind. Es gab weder `AGENT_DATABASE_URL` noch `psql`. Die Abfragen dafür stehen in 3.4.

## 3. Entwurf

### 3.1 Entscheidung: filtern, nicht ableiten

Die Einheit wird **nicht** über `serp_keywords.active` als inaktiv markiert. Alle Planer prüfen stattdessen live das Prädikat **„Einheit wird gemessen“**: Für den Cron und das Suchvolumen ist das `k.active AND EXISTS (aktives Tracking)`. Der Pfad mit expliziten IDs prüft nur `EXISTS (aktives Tracking)`.

Gründe:

1. **Admin-Pause bleibt intakt.** Eine abgeleitete Spalte würde den Admin-Schalter beim nächsten Pausieren oder Reaktivieren überschreiben. Man bräuchte eine zweite Spalte und eine Migration der Bedeutung.
2. **Kein Wettlauf.** Pausiert Projekt X und reaktiviert Projekt Y zur selben Zeit, müsste die Ableitung unter READ COMMITTED beide Änderungen sehen. Das geht nur mit Transaktion und `SELECT … FOR UPDATE` auf der Einheit. Heute ist der Pfad ausdrücklich nicht transaktional (`keyword-units.ts:11-19`, `writes.ts:14-21`). Ein Filter liest nur festgeschriebenen Stand und hat keinen Zwischenzustand.
3. **Idempotent und ohne Abgleich.** Es gibt keinen gespeicherten abgeleiteten Zustand, der veralten kann. Verwaiste Einheiten nach einer Projektlöschung sind ohne Zusatzcode erfasst.
4. **Kosten.** Ein `EXISTS` je Einheit auf `tracked_keywords_serp_keyword_idx` (`schema.postgres.ts:1409-1411`).

Das Risiko ist ein künftiger Leser, der nur `k.active` prüft. Dagegen hilft ein einziges Fragment plus ein Quelltext-Test nach dem Muster von `serp-enqueue.test.ts`.

### 3.2 Datenmodell (Migration `0040_tracked_keywords_activated_at.sql`, handgeschrieben wie 0039)

```sql
ALTER TABLE "tracked_keywords" ADD COLUMN IF NOT EXISTS "activated_at" timestamp with time zone;
UPDATE "tracked_keywords" SET "activated_at" = "created_at" AT TIME ZONE 'UTC' WHERE "activated_at" IS NULL;
ALTER TABLE "tracked_keywords" ALTER COLUMN "activated_at" SET DEFAULT now(),
  ALTER COLUMN "activated_at" SET NOT NULL;
```

Dazu ein Eintrag in `meta/_journal.json` und `activatedAt` in `schema.postgres.ts` bei `trackedKeywords`. Zweck: Sweep 4 braucht den Zeitpunkt, ab dem die Einheit wieder gemessen wird. Sonst schreibt er nach einer Reaktivierung für die drei zurückliegenden Tage falsche Platzhalter. Der Grund: `isUnitDueOn` hält die Einheit nach langer Pause für fällig (`measurement.ts:364-377`). Die Einheit gilt seit `min(activated_at)` ihrer aktiven Trackings als ununterbrochen gemessen. Die Migration enthält nur ein UPDATE, kein DELETE, und läuft über `pnpm db:migrate`. `created_at` ist `timestamp` ohne Zeitzone (`helpers.ts:15-18`); der Cast `AT TIME ZONE 'UTC'` hält die Annahme „in UTC geschrieben“ ausdrücklich fest (dass die Bestandswerte so geschrieben wurden, ist **nicht verifiziert**, für alte Zeilen aber ohne Folgen, nur `now()`-Reaktivierungen sind zeitkritisch). **Sperrdauer:** `ADD COLUMN` ohne Default ist reine Metadatenarbeit, das UPDATE schreibt jede Zeile einmal, `SET NOT NULL` scannt kurz unter `ACCESS EXCLUSIVE`. `tracked_keywords` hat eine Zeile je Projekt und Keyword und ist klein, ein `NOT VALID`/`VALIDATE`-Umweg ist nicht nötig.

**Setzen von `activated_at`:** Auf der rechten Seite von `SET` steht `active` für den Wert **vor** dem UPDATE (Postgres-Semantik). `false→true` ergibt `now()`, `true→true` lässt den Wert unverändert. Neue Trackings bekommen `now()` über den Spalten-Default. Legt ein Nutzer ein bereits (pausiert) getracktes Keyword erneut an, läuft das über `insertIgnoringDuplicate`/`onConflictDoNothing` (`tracked-keyword.repo.ts`), reaktiviert nicht und lässt `activated_at` stehen. Das ist das heutige Verhalten und bleibt so.

**Kein Index:** Das `EXISTS` nutzt `tracked_keywords_serp_keyword_idx` und filtert `active` auf den wenigen Zeilen einer Einheit. Ein partieller Index `(serp_keyword_id) WHERE active` wäre erst bei sehr vielen Einheiten je Lauf nötig; ohne gemessenen Bedarf kommt er nicht dazu (kein `EXPLAIN` unter Last verfügbar).

### 3.3 Repository, Service, Worker

**Repository** (nur Drizzle):

- `tracked-keyword.repo.ts`: neues Fragment `activeTrackingExists(unitId: SQL | AnyColumn): SQL`, also `EXISTS (SELECT 1 FROM tracked_keywords t WHERE t.serp_keyword_id = <unitId> AND t.active)`. Es liegt hier, weil es die Tabelle `tracked_keywords` betrifft. Repository-zu-Repository-Importe gibt es schon (`serp-measurement.repo.ts`).
- `update()` und `updateReturningIdAndSerpKeywordId()`: Bei `patch.active === true` wird zusätzlich `activated_at = CASE WHEN active THEN activated_at ELSE now() END` gesetzt. Das passiert in derselben UPDATE-Anweisung, ist also atomar je Zeile. Wiederholtes Reaktivieren verschiebt den Wert nicht.
- `countBySerpKeywordId()`: zusätzlich `activeTrackedByCount` = `count(*) FILTER (WHERE active)`.
- `serp-keyword.repo.ts`: `findAllActive` wird zu `findAllMeasurable` (`active AND activeTrackingExists(id)`). Neu ist `findMeasurableByIds(ids)` (`inArray AND activeTrackingExists`, ohne Admin-Flag wie bisher). `selectPendingVolumeUnits` bekommt `activeTrackingExists`.
- `serp-measurement.repo.ts:listActiveUnitsLackingRowOn`: `WHERE k.active AND EXISTS (SELECT 1 FROM tracked_keywords t WHERE t.serp_keyword_id = k.id AND t.active AND t.activated_at < ${date}::date)`. Damit bekommt der Reaktivierungstag selbst keinen Platzhalter, denn der 04:00-Lauf kannte das Tracking noch nicht.

**Service:**

- `enqueue.ts:56-58`: Der Cron nutzt `findAllMeasurable`, explizite IDs nutzen `findMeasurableByIds`. Damit fallen Retries für inzwischen ruhende Einheiten weg (bis zu `SERP_MEASUREMENT_MAX_RETRIES` = 2 Abfragen je Tag, `constants.ts:61-64`). Die Erstmessung bleibt, weil das neue Tracking schon aktiv ist, bevor `index.post.ts:60` einreiht. Der Doc-Kommentar `:45-47` wird angepasst.
- `writes.ts`, `keyword-units.ts`: keine Logikänderung. `recomputeSerpKeywordFrequency` darf weiter `"medium"` schreiben, das ist für ruhende Einheiten wirkungslos und wird beim Reaktivieren neu berechnet.
- `admin/dataforseo.ts`: gibt `activeTrackedByCount` mit aus.
- **Alerts:** keine Änderung an `notifications/alert-rules.ts`, `ranking-alerts.ts` und `list.ts` (gehören FM11). Nach FM10 bekommen pausierte Keywords keine neuen Messungen mehr, das Verhalten der Regeln für eingefrorene Keywords behandelt FM11.
- `admin/mcp-serp-measurements.ts` (`admin_serp_health`): Tage vor `activatedAt` des Projekt-Trackings zählen nicht als „ohne Messung“.

**Worker/Adapter:** keine Änderung. Die Ketten-Ticks und der Import bleiben, wie sie sind.

**Schichten:** SQL nur im Repository, Services rufen Repository-Funktionen auf, Adapter bleiben unberührt. Bestätigt gegen `eslint.config.mjs` (Services ohne `drizzle-orm`/`sql`).

### 3.4 Bestandsdaten und Ausrollen

Es ist **kein einmaliger Abgleich nötig**. Ab dem Deploy sind ruhende und verwaiste Einheiten aus allen Planern raus. Die Historie bleibt, und `serp_keywords.active` wird nicht angefasst. Schätzen vor dem Ausrollen, nur lesend über `AGENT_DATABASE_URL` (Rolle `rankheld_agent_ro`):

```sql
-- Einheiten, die heute gemessen werden, obwohl kein Tracking aktiv ist
SELECT CASE WHEN EXISTS (SELECT 1 FROM tracked_keywords t WHERE t.serp_keyword_id = k.id)
            THEN 'nur_pausiert' ELSE 'verwaist' END AS art,
       k.fetch_frequency,
       count(*) AS einheiten,
       round(sum(CASE k.fetch_frequency WHEN 'high' THEN 30.4375
                 WHEN 'low' THEN 30.4375 / 30 ELSE 30.4375 / 7 END), 1) AS abfragen_pro_monat
FROM serp_keywords k
WHERE k.active
  AND NOT EXISTS (SELECT 1 FROM tracked_keywords t WHERE t.serp_keyword_id = k.id AND t.active)
GROUP BY 1, 2 ORDER BY 1, 2;

-- Tatsächliche Kosten dieser Einheiten in den letzten 30 Tagen (Obergrenze:
-- nutzt den heutigen Pausenstand für das ganze Fenster)
SELECT count(DISTINCT k.id) AS einheiten, count(*) AS abfragen,
       round(sum((e.summary->>'cost')::numeric), 4) AS usd
FROM worker_task_events e
JOIN serp_keywords k ON e.summary->>'serpKeywordId' ~ '^[0-9]+$'
                    AND k.id = (e.summary->>'serpKeywordId')::int
WHERE e.task_name = 'serp-fetch' AND e.created_at >= now() - interval '30 days'
  AND NOT EXISTS (SELECT 1 FROM tracked_keywords t WHERE t.serp_keyword_id = k.id AND t.active);
```

Erwartung: Sobald seit Einführung des Rank-Trackings irgendein Keyword pausiert oder ein Projekt gelöscht wurde, ist die erste Zahl größer als null. Das ist ungeprüft.

### 3.5 Kostenhinweis

Die exakte Ersparnis wären nur Einheiten ohne anderes aktives Tracking. Ein Projekt verfolgt jede Einheit höchstens einmal (`tracked_keywords_project_serp_unique`, `schema.postgres.ts:1404-1407`). Ein „anderes aktives Tracking“ ist also **immer ein fremdes Projekt**. Wählt ein Nutzer ein einzelnes Keyword aus, würde „spart 0 $“ verraten, dass jemand anderes es verfolgt. Das verletzt A2. **Entscheidung:** Die Berechnung bleibt beim eigenen Bedarf, der Text wird zur Obergrenze. Nach FM10 stimmt der Betrag genau für Einheiten, die nur das eigene Projekt trägt. Bei geteilten Einheiten ist die Ersparnis kleiner. Das deckt „bis zu“ ab, ohne etwas zu verraten. `reactivate` bekommt denselben Zusatz. Reaktivieren reiht keine Abfrage sofort ein, die Aussage „nur der Monatsbetrag bewegt sich“ (`cost-estimate.ts:220-221`) bleibt also wahr. Der Typ-Kommentar in `serp-cost-estimate.ts:202` wird zu „Obergrenze der Ersparnis beim Pausieren (eigener Bedarf)“.

## 4. Texte und i18n

Geänderte Texte in `i18n/locales/de.ts` und `en.ts` (beide Schlüssel unter `costEstimate` bestehen schon, es sind Textänderungen):

| Schlüssel                     | de                                    | en                                 |
| ----------------------------- | ------------------------------------- | ---------------------------------- |
| `costEstimate.bulkPause`      | Pausieren spart bis zu {amount}/Monat | Pausing saves up to {amount}/month |
| `costEstimate.bulkReactivate` | Reaktivieren: bis zu +{amount}/Monat  | Reactivate: up to +{amount}/month  |

Neuer Namensraum `serpPause` für die Admin-Seite. Er erscheint, wenn `active && activeTrackedByCount === 0`:

| Schlüssel            | de                                                                  | en                                                           |
| -------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------ |
| `serpPause.idle`     | Ruht                                                                | Idle                                                         |
| `serpPause.idleHint` | Kein Projekt verfolgt diese Einheit aktiv, sie wird nicht gemessen. | No project actively tracks this unit, so it is not measured. |

Die Projekt-UI ändert sich nicht, Badge und Filter gibt es schon.

## 5. Tests

**Unit, rein bzw. Quelltext:** `serp-enqueue.test.ts` prüft `findAllMeasurable` auf `eq(serpKeywords.active, true)` **und** `activeTrackingExists`. Neuer Quelltext-Test: `selectPendingVolumeUnits`, `findMeasurableByIds` und `listActiveUnitsLackingRowOn` enthalten das Prädikat. Locale-Parität bleibt grün.
**Service mit gemockten Repositories:** `enqueue` mit expliziter ID ohne aktives Tracking: `provider.enqueue` wird nicht aufgerufen, und `lastEnqueuedAt` wird nicht gestempelt. `admin/dataforseo`: reicht `activeTrackedByCount` durch. `cost-estimate.test.ts`: Werte bleiben unverändert (Regressionsschutz).
**Integration (`*.itest.ts`, ungelaufen, nur `TEST_DATABASE_URL`):**

- `serp-keyword.repo.itest.ts`: `findAllMeasurable` lässt Einheiten aus, die nur pausierte Trackings haben, gar keine haben oder admin-pausiert sind. Sie enthält die Einheit, wenn eines von zwei Projekten aktiv ist. Für `selectPendingVolumeUnits` gilt dasselbe.
- `tracked-keyword.repo.itest.ts`: `activated_at` springt bei false→true, bleibt bei true→true und beim Pausieren.
- `serp-measurement.repo.itest.ts`: kein Platzhalter für ruhende Einheiten und keiner für Tage vor bzw. am Tag der Reaktivierung.
- Projekt löschen: Die verwaiste Einheit erscheint nicht in `findAllMeasurable`.
- Kette mit pausiertem letztem Tracking: keine neue Abfrage, Abschluss `mode_changed` bei vorhandener Probe.

**UI:** `KeywordBulkActionBar.test.ts` verwendet die Schlüssel weiter. Für die Admin-Seite gibt es einen Komponententest für das Badge „Ruht“, falls dort ein Testmuster existiert, sonst manuell. **Nur manuell:** realer Cron-Lauf nach dem Deploy (Zahl `enqueued` sinkt um die Schätzung aus 3.4).

## 6. Akzeptanzkriterien

1. Einheit, deren Trackings alle pausiert sind: Der Cron reiht sie nicht ein (`enqueueSerpTasks()` liefert sie weder in `enqueued` noch in `skippedInFlight`).
2. Einheit ohne Tracking, etwa nach einer Projektlöschung: wie 1.
3. Zwei Projekte, eines pausiert: Die Einheit wird im Takt des aktiven Trackings gemessen.
4. Retry oder explizite ID für eine Einheit ohne aktives Tracking: keine Abfrage an DataForSEO.
5. Neues Tracking auf einer ruhenden Einheit: Die Erstmessung geht sofort raus, wie heute.
6. Sweep 4 schreibt keinen Platzhalter für ruhende Einheiten und keinen für Tage bis einschließlich des Reaktivierungstags.
7. Reaktivieren reiht nichts sofort ein. Der nächste 04:00-Lauf misst, falls fällig. Am selben Tag entsteht keine zweite `serp_measurements`-Zeile, der eindeutige Index bleibt unverletzt.
8. Ein Ergebnis, das nach dem Pausieren per Postback oder Reconcile eintrifft, wird gespeichert.
9. Suchvolumen: Ruhende Einheiten fehlen in `selectPendingVolumeUnits`.
10. Der Admin-Pausenschalter verhält sich unverändert, und eine admin-pausierte Einheit wird auch mit aktivem Tracking nicht vom Cron gemessen.
11. Die Leiste zeigt „Pausieren spart bis zu …“. Die Beträge von `action=bulk` sind für eigene IDs dieselben wie vorher, und fremde Projekte ändern sie nicht.
12. `npx eslint .`, Typecheck, Unit-Tests und die Locale-Parität sind grün.

## 7. Risiken, offene Fragen, Nicht-Umgesetztes

- **FM10 und FM11 gemeinsam ausliefern:** FM10 allein verschlimmert das nächtliche Wiederholen eines Alerts für ein pausiertes, eingefrorenes Keyword. `ranking-alerts.ts` läuft nächtlich über die ganze Keyword-Liste, `listTrackedKeywordDtos` filtert `active` nicht und leitet `change` aus den letzten zwei gemessenen Tagen ab. Ein pausiertes Keyword bleibt auf seinem letzten Sprung stehen und feuert denselben Alert jede Nacht. Die Kostenseite (Stufe 1) ist davon unabhängig.
- **Admin-Fortsetzen** schreibt dieselben falschen Platzhalter wie heute (Sweep 4 kennt kein `resumed_at`). Das bleibt bestehen, wie bisher.
- **Neue Tracking-Erstmessung schlägt still fehl:** Der Erstmessungstag bekommt wegen `activated_at < date` keinen Platzhalter mehr. Der Folgetag fängt das ab (`lastEnqueuedAt` bleibt ungestempelt, `enqueue.ts:169-171`). Das ist bewusst so.
- **Migrationsnummer:** A2 steuert keine Migration bei (höchste ist `0039_serp_measure_mode`), 0040 gehört FM10. FM11 entsteht parallel: Kollidiert die Nummer, nimmt die später gemergte Maßnahme 0041.
- **Laufende Abfragen** beim Pausieren werden nicht abgebrochen. Die Antwort wird gespeichert und an alle Projekte gemeldet (`measurement.ts:238-239`, ungefiltert).
- **Unverändert:** Ein neues Tracking auf einer heute schon gemessenen Einheit kostet eine zweite Abfrage (explizite IDs umgehen den Takt, A2 bepreist das). `recomputeSerpKeywordFrequency` bleibt nicht transaktional.
- Offen: Soll die Admin-Seite ruhende Einheiten zusätzlich filtern können? Sollen Admins die exakte Grenzersparnis sehen? Beides ist nicht Teil von FM10.

## 8. Berührte Dateien und Aufwand

**Neu:** `server/db/migrations/postgres/0040_tracked_keywords_activated_at.sql`.
**Geändert:** `server/db/schema.postgres.ts`, `server/db/migrations/postgres/meta/_journal.json`, `server/repositories/{tracked-keyword,serp-keyword,serp-measurement}.repo.ts`, `server/services/serp/enqueue.ts`, `server/services/admin/{dataforseo,mcp-serp-measurements}.ts`, `shared/utils/serp-cost-estimate.ts` (nur Kommentar), `app/pages/admin/dataforseo.vue`, `i18n/locales/{de,en}.ts`, Tests unter `server/workers/processors/__tests__/`, `server/services/**/__tests__/`, `server/repositories/__tests__/`.

**Aufwand:** 2–2,5 PT statt 1–2 PT. Grund sind die Migration für Sweep 4 und die Integrationstests.

- **Stufe 1 (1,25 PT):** Prädikat, Planer, Retry-Filter, `activated_at` mit Sweep 4, Tests. Stoppt die Kosten und ist allein auslieferbar.
- **Stufe 2 (0,75 PT):** Texte „bis zu“, `activeTrackedByCount` mit Badge „Ruht“, `admin_serp_health`.

## 9. Umsetzung: Abweichungen von diesem Entwurf

- `server/test/harness.ts` bleibt unverändert: Die Migration legt keine neue Tabelle an, `tracked_keywords` steht schon in der Leerungsliste. Die Migration läuft über das Journal (`0040`, `idx: 40`).
- Sweep 4 ist rohes SQL, das Fragment `activeTrackingExists` passt dort nicht (zusätzlich `activated_at < …`). Das `EXISTS` steht deshalb dort als eigene Kopie. Ein Quelltext-Test pinnt beide Stellen.
- Test-Fabrik: `makeMeasurableSerpKeyword` (Einheit mit aktivem Tracking), `makeTrackedKeyword` nimmt `activatedAt`. Bestehende Integrationstests, die Einheiten ohne Tracking anlegten (`serp-enqueue`/`serp-volume-enqueue` Charakterisierung, Sweep-4-Test), nutzen sie jetzt.
- Der Namensraum `serpPause` steht in beiden Locale-Dateien direkt vor `serp`.
- `admin_serp_health` liest `activatedAt` aus `listByProject` (dort ohnehin enthalten) und zählt Tage ab dem Aktivierungstag bis einschließlich dieses Tages nicht als „ohne Messung“.
- A1b-Code (`measure-chain*.ts`, `serp-measure-*.ts`) ist unverändert. Neu sind nur Integrationstests in `measure-chain.itest.ts` für die pausierte Kette.
