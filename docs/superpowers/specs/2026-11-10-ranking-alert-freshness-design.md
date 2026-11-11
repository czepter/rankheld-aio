# Frische der Ranking-Alerts (FM11): Design

**Datum:** 2026-11-10
**Betrifft:** `server/services/notifications/*`, `server/services/serp/list.ts`, `server/emails/*` (Alert-Mail), `tracked_keywords`, neue Migration `0041`
**Status:** Umgesetzt auf `feat/ranking-alert-freshness`, aufbauend auf FM10 (`feat/serp-pause-stops-measuring`, `83f68e3`). Ursprünglicher Code-Stand der Spec `ae2560c` (`feat/phase0-integration`, enthält Phase 0 und A1b). Zeilenbelege in 2.2 und 3.4 sind auf den Stand mit FM10 nachgezogen. Review: `_reviews/2026-11-10-ranking-alert-freshness-review.md` (Freigabe mit Auflagen, B1 und N1 bis N5 eingearbeitet).

**Begriffe.** Eine _Abfrage_ ist eine einzelne Anfrage an Google über DataForSEO. Eine _Messung_ ist das gespeicherte Tagesergebnis einer Einheit (`serp_measurements`, `serp_rankings`). Die _Einheit_ ist `serp_keywords`, das _Tracking_ ist `tracked_keywords` (Projekt × Einheit). Der _Alert-Lauf_ ist der Job `ranking-alerts`.

## 1. Ziel und Nicht-Ziele

**Ziel:** Ein Alert entsteht höchstens einmal je Tracking und Messtag, und nur für eine Messung, die der Alert-Lauf noch nicht ausgewertet hat und die nicht mehr in Arbeit ist. Alte Messungen lösen nie erneut aus. Der erste Lauf nach dem Deploy löst keinen Alert-Sturm aus. Die Alert-Mail nennt je Alert das Datum der Messung, die ihn auslöst. Die Wochenzusammenfassung wertet „keine Messung in der Woche“ nicht mehr als „nicht gerankt“.

**Nicht-Ziele:** Pausieren stoppt die Messung (FM10). Einstellbare Schwellen und Abmeldung von Alerts. Erneuter Alert, wenn eine schon ausgewertete Messung nachträglich überschrieben wird. Änderungen an der Delta-Anzeige der Oberfläche (`movers.ts`, `attention.ts`, Rankings-Liste). Statusfilter für partial in der Wochenzusammenfassung.

## 2. Ist-Zustand

### 2.1 Alert-Pfad vom Cron bis zur Mail

| Befund                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Beleg                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Cron `15 6 * * *` legt einen einzigen Fan-out-Job in `ranking-alerts` an. Croner bekommt keine Zeitzone, „UTC“ steht nur im Kommentar. Der Worker läuft trotzdem in UTC: Das Laufzeit-Image ist `node:24-alpine`, und weder Dockerfile noch Compose noch Code setzen `TZ` (Review N5). Das bricht nur, wenn jemand `TZ` von außen setzt oder das Basis-Image wechselt. Die Regel in 3.3 leitet den Lauftag ohnehin aus `toISOString()` ab und hängt nicht an der Prozess-Zeitzone. | `server/workers/lib/cron-scheduler.ts:26-30,78,121-129`, `Dockerfile:28`                                                              |
| Worker mit Nebenläufigkeit 1. Die Queue nutzt die Standardoptionen, also 3 Versuche mit Backoff. Der Admin kann den Lauf manuell starten, er landet in derselben Queue.                                                                                                                                                                                                                                                                                                            | `server/workers/index.ts:97`, `server/workers/queues.ts:64-69,151`, `server/services/scheduling/worker-task-schedules.ts:549,577-581` |
| Der Prozessor ruft `runRankingAlerts()`. Der Lauf geht über alle Projekte, ein Fehler in einem Projekt wird gezählt und geloggt, der Job schlägt dadurch nicht fehl.                                                                                                                                                                                                                                                                                                               | `server/workers/processors/ranking-alerts.ts:17-21`, `server/services/notifications/ranking-alerts.ts:133-163`                        |
| Empfänger ist der Eigentümer jedes Projekts (`projects.userId → user.email`, Locale des Nutzers). Eine Alert-Einstellung gibt es nicht, im Schema steht keine Spalte dafür.                                                                                                                                                                                                                                                                                                        | `server/repositories/project.repo.ts:177-195`, `server/db/schema.postgres.ts` (keine Treffer für „alert“, „notif“)                    |
| Je Projekt: `listTrackedKeywordDtos(projectId, projectDomain(rootUrl))`, dann `detectProjectAlerts`.                                                                                                                                                                                                                                                                                                                                                                               | `ranking-alerts.ts:66-71`                                                                                                             |
| Wiederholungsschutz ist nur ein Redis-Schlüssel `ranking-alert:<projectId>:<UTC-Tag>` mit TTL 20 h (`SET NX`). Er verhindert eine zweite Mail am selben Tag, nicht am nächsten. Fällt Redis aus, wird trotzdem gesendet. Schlägt der Versand fehl, wird der Schlüssel freigegeben. Eine Tabelle für versendete Benachrichtigungen gibt es nicht.                                                                                                                                   | `ranking-alerts.ts:17-18,73-81,92-111`, `server/services/notifications/dedupe.ts:3-29`                                                |
| Die Mail zeigt die Laufzeit als Zeitstempel, nicht das Messdatum.                                                                                                                                                                                                                                                                                                                                                                                                                  | `ranking-alerts.ts:84-90`, `server/emails/i18n.ts:224`                                                                                |

### 2.2 Wie „aktuell“ und „vorher“ bestimmt werden

| Befund                                                                                                                                                                                                              | Beleg                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `listBySerpKeywordIds` lädt alle Ranking-Zeilen der letzten 90 Tage, neueste zuerst.                                                                                                                                | `server/services/serp/list.ts:57-61`, `server/repositories/serp-ranking.repo.ts:161-168,294-309` |
| Die erste Zeile je Einheit wird `current`, die zweite `previous`. Kein Abgleich mit dem Datum, kein Blick auf den Status der Messung.                                                                               | `list.ts:63-78`                                                                                  |
| `position`, `previousPosition`, `change` und `competitors.top.wasAhead` kommen aus diesem Paar. `pending` ist nur „keine Zeile“.                                                                                    | `list.ts:100-128,160-168`                                                                        |
| `detectKeywordAlerts` ist rein positionell: `lost` bei `null` nach höchstens Platz 30, sonst Schwellenwechsel Top 3/Top 10 oder ±10 Plätze, dazu `overtaken` bei `wasAhead === false`. Höchstens 12 Alerts je Mail. | `server/services/notifications/alert-rules.ts:15-21,44-121,123-130`                              |
| Der Test „does not repeat the loss on the following night“ setzt voraus, dass jede Nacht eine neue Messung kommt (`previousPosition: null`). Für ein wöchentliches Keyword stimmt das nicht.                        | `server/services/notifications/__tests__/ranking-alerts.test.ts:160-164`                         |

**Befund bestätigt und präzisiert.** `medium` heißt „fällig nach 7 Tagen“, `low` „nach 30 Tagen“ (`shared/utils/serp-fetch-frequency.ts:39-42,69-80`). Der Cron nimmt `now` zu Beginn (`server/services/serp/enqueue.ts:66`, vor FM10 `:60`), gestempelt wird erst nach dem Senden mit `updateLastEnqueuedAtByIds(acceptedIds, new Date())` (`enqueue.ts:176`, vor FM10 `:170`). Nach 7 Tagen fehlen also Sekunden, und die Einheit wird am 8. Tag gemessen. Das ist aus dem Code abgeleitet, in Daten **nicht verifiziert**. Ein Sprung bei einem `medium`-Keyword löst daher an 8 Läufen den gleichen Alert aus (Messtag plus 7 Nächte), bei `low` an etwa 30. Gleiches gilt für `overtaken`, weil `wasAhead` am selben alten Paar hängt. Die Frequenz der Einheit ist das Maximum über die aktiven Trackings (`serp-fetch-frequency.ts:50-58`). Ein Projekt mit `medium` auf einer Einheit, die ein anderes Projekt täglich misst, ist also nicht betroffen.

### 2.3 Wann eine Messung geschrieben und wieder überschrieben wird

| Befund                                                                                                                                                                                                                                                                                                                                                                       | Beleg                                                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| fire & forget: Jedes Ergebnis wird sofort geschrieben. Ranking-Zeile, Messung und `last_measured_at` liegen in einer Transaktion. Nur `empty` schreibt keine Ranking-Zeile, `failed` geht über `recordFailedResult` ohne Ranking.                                                                                                                                            | `server/services/serp/import.ts:265-289,364-376`, `server/repositories/serp-measurement.repo.ts:68-105`                                                   |
| Wiederholungen: Status ungleich `ok` oder Miss-Recheck planen einen verzögerten Job (5 bzw. 10 Minuten, höchstens 2). Während der Verzögerung gibt es keine offene `serp_task_log`-Zeile.                                                                                                                                                                                    | `import.ts:331-346`, `server/services/serp/measurement.ts:140-165`, `server/services/serp/constants.ts:60-69`                                             |
| Der Miss-Recheck schreibt die **erste** Abfrage (Keyword fehlt) sofort in die Tageszeile. Der Kommentar in `alert-rules.ts:64-66` („a null here survived two independent crawls“) stimmt also nur, wenn der Recheck vor dem Alert-Lauf ankam.                                                                                                                                | `import.ts:337-346,364-370`, `server/services/serp/miss-recheck.ts:19-53`                                                                                 |
| `upsertRanking` überschreibt die Tageszeile immer und setzt `fetched_at` neu. Den Rang ok > partial > failed beachtet nur `serp_measurements`.                                                                                                                                                                                                                               | `server/repositories/serp-ranking.repo.ts:49-75`, `serp-measurement.repo.ts:16-25,52-54`                                                                  |
| be sure: Die Ranking-Zeile entsteht erst beim Abschluss der Kette, zusammen mit Messung, Kettenstatus und Task-Abschluss in derselben Transaktion. Datum ist der Starttag der Kette. Ergebnisse nach dem Abschluss werden nicht mehr Kandidat. Eine Kette dauert höchstens 120 Minuten ab dem ersten Senden. Der Alert-Lauf sieht also nie ein Zwischenergebnis einer Kette. | `server/services/serp/measure-chain.ts:280-334,578-583`, `serp-measurement.repo.ts:114-154`, `shared/utils/serp-measure-mode.ts` (`BE_SURE_MAX_CHAIN_MS`) |
| Eine schon gemessene be-sure-Einheit nimmt bei Wiederholung oder neuem Tracking am selben Tag den Einzelweg und kann die Tageszeile überschreiben.                                                                                                                                                                                                                           | `measure-chain.ts:84-118`                                                                                                                                 |
| Offene Tasks je Einheit lassen sich abfragen.                                                                                                                                                                                                                                                                                                                                | `server/repositories/serp-task-log.repo.ts:15-29`                                                                                                         |
| Ein spät gelieferter Task landet auf seinem Crawl-Tag, kann also einen älteren Tag überschreiben.                                                                                                                                                                                                                                                                            | `import.ts:244-246`                                                                                                                                       |

### 2.4 Wochenzusammenfassung

Montag 07:00 (`cron-scheduler.ts:31-32`). Der Bericht vergleicht die letzte Zeile je Einheit in Woche W mit der letzten in W−1 (`ranking-summary.ts:57-108`), nur für aktive Trackings (`:57-58`). Wiederholt wird hier nichts, der Schlüssel hängt an der Woche (`:262-264`). Das eigentliche Problem: Eine Einheit ohne Zeile im Fenster bekommt `position = null` (`:95-97`), und `summarizeWeek` zählt `null` als „nicht in den Top 10“ (`summary-rules.ts:86-93,110-112`). Ein `medium`-Keyword mit 8-Tage-Takt fällt so etwa jede achte Woche scheinbar aus den Top 10 und kehrt in der Woche danach zurück. Bei `low` passiert das fast jede Woche. Doppelt gezählt wird nichts, jede Einheit erscheint einmal.

### 2.5 Aufrufer

`listTrackedKeywordDtos`: `server/api/projects/[cuid]/rankings.get.ts:24`, `tracked-keywords/index.get.ts:23`, `tracked-keywords/index.post.ts:63`, `server/services/performance/movers.ts:93`, `page-detail.ts:139`, `attention.ts:67`, `server/services/serp/groups.ts:39`, `group-detail.ts:29`, `ranking-alerts.ts:59`. `detectKeywordAlerts`/`detectProjectAlerts`: nur `ranking-alerts.ts` und dessen Test. Die Anzeige („+3 seit der letzten Messung“) ist für ein wöchentliches Keyword richtig und bleibt unverändert.

## 3. Entwurf

### 3.1 Was „neu“ heißt (Entscheidung)

| Option                                                | Bewertung                                                                                                                                                                                                                                     |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (a) Datum = Lauftag oder höchstens N Tage alt         | Zustandslos, verliert aber Messungen nach 06:15 (Keyword am Nachmittag angelegt, späte Kette) oder meldet doppelt, sobald N ≥ 1. Kein „genau einmal“.                                                                                         |
| (b) `fetched_at` > letzter erfolgreicher Lauf         | Eine globale Marke passt nicht zum Versand je Projekt: Scheitert die Mail für Projekt X, ist dessen Messung trotzdem verbraucht. `fetched_at` springt bei jedem Überschreiben (Recheck, später Task), dann meldet dieselbe Tageszeile erneut. |
| (c) Marke je Tracking: jüngster ausgewerteter Messtag | Gewählt. Je Projekt und Einheit, also mit eigener Domain. Ein Messtag ist eindeutig (`serp_rankings_unique`). Überschreiben am selben Tag ändert das Datum nicht, also kein zweiter Alert.                                                    |
| (d) Hash der Messung                                  | Löst zweimal aus, wenn ein Recheck die Liste ändert. Braucht ebenfalls gespeicherten Zustand. Kein Vorteil gegenüber (c).                                                                                                                     |

„Genau einmal“ heißt damit: höchstens ein Alert je Tracking und Messtag. Wird eine ausgewertete Tageszeile später überschrieben (Recheck nach dem Lauf, später Task), gibt es keinen zweiten Alert. Damit der Lauf keine Zwischenstände auswertet, wartet er auf „ruhende“ Messungen (3.3).

### 3.2 Datenmodell

Migration `server/db/migrations/postgres/0041_tracked_keyword_alert_marker.sql`, von Hand geschrieben wie `0038` bis `0040`. Begründung aus `0039`: `meta/` hat Snapshots nur bis `0006`, und `drizzle.config.ts:6-9` verlangt `DATABASE_URL`. `0039` gehört A1b, `0040` FM10 (`tracked_keywords.activated_at`). Journal-Eintrag `idx 41`, `"when": 1788200000006`, `tag "0041_tracked_keyword_alert_marker"`, direkt nach dem FM10-Eintrag `idx 40`/`1788200000005`. Es gibt keine Befüllung (kein `UPDATE`, kein `DELETE`): `NULL` heißt „nie ausgewertet“, und der erste Lauf übernimmt still (3.6). Der Wert ist ein UTC-Messtag und wird nur mit `serp_rankings.date` verglichen, eine Sitzungszeitzone spielt keine Rolle. `server/test/harness.ts` braucht keine Änderung, es kommt keine Tabelle dazu.

```sql
ALTER TABLE "tracked_keywords"
  ADD COLUMN IF NOT EXISTS "alert_evaluated_through" date;
```

Schema: `alertEvaluatedThrough: date("alert_evaluated_through")` in `trackedKeywords` (`schema.postgres.ts:1373-1402`). Es kommt kein Index dazu, gelesen wird über `tracked_keywords_project_idx`.

### 3.3 Reine Regel `server/services/notifications/alert-freshness.ts`

Ohne Repository-Import, wie `alert-rules.ts`. Eingabe je Tracking: Zeilen der Einheit neueste zuerst `{ date, fetchedAt, eligible }`, `marker`, `activatedAt` (FM10, `tracked_keywords.activated_at`; statt `createdAt`, siehe Schritt 3), `active`, `unitBusy`, `now`. Eligible heißt: Messstatus `ok` oder `unknown_legacy`, oder es gibt keine Messzeile (Altdaten). `partial` ist nicht eligible, weil das eigene Fehlen jenseits der lückenlosen Tiefe nichts bedeutet. `failed`/`empty` haben keine Ranking-Zeile.

Alle Grenzwerte stehen als benannte Konstanten in `alert-freshness.ts`:

| Konstante                    | Wert                                                                                       | Bedeutung                                                                                                                                                           |
| ---------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ALERT_SETTLE_MARGIN_MS`     | 5 min                                                                                      | Puffer auf die längste Wiederholungs-Verzögerung                                                                                                                    |
| `ALERT_SETTLE_MS`            | `serpRetryDelayMs(SERP_MEASUREMENT_MAX_RETRIES) + ALERT_SETTLE_MARGIN_MS`, Standard 15 min | Ruhezeit vor der Auswertung                                                                                                                                         |
| `ALERT_LOOKBACK_DAYS`        | 90                                                                                         | Messtag-Fenster für `current` und `baseline`, gleich `RECENT_RANKINGS_LOOKBACK_DAYS` der Liste. Eine Baseline außerhalb fehlt, dann gibt es keinen Positions-Alert. |
| `ALERT_INITIAL_MAX_AGE_DAYS` | 0                                                                                          | Erste Initialisierung (Marke `NULL`): nur eine Messung vom UTC-Lauftag selbst darf auslösen                                                                         |

Entscheidung `decideAlertComparison(...)` in dieser Reihenfolge:

1. **wait** (Marke bleibt), wenn `unitBusy` (offener Task der Einheit) oder wenn eine Zeile mit `date > marker` (bei `marker = null`: irgendeine), eligible oder nicht, ein `fetchedAt` nach `now − ALERT_SETTLE_MS` hat. Das deckt Recheck, Wiederholung und späte Pakete ab. Eine frisch überschriebene Zeile mit `date ≤ marker` hält nichts auf, sie kann ohnehin keinen Alert mehr auslösen (Präzisierung gegenüber „die jüngste Zeile“, gleiches Ergebnis, weil dann auch kein `current` existiert). Eine Kette mit Start um 04:00 schließt spätestens um 05:55 ab und ruht um 06:15.
2. `current` = jüngste eligible Zeile mit `date > marker` (bei `marker = null`: jüngste eligible). Fehlt sie: **none**.
3. `marker = null`: **evaluate** nur, wenn `current.date` der UTC-Lauftag ist (`ALERT_INITIAL_MAX_AGE_DAYS = 0`) und `activatedAt` vor 00:00 UTC dieses Tages liegt. Sonst **silent** (Marke auf `current.date`, kein Alert). Das ist die Initialisierung (3.6). `activatedAt` statt `createdAt`: FM10 setzt es beim Anlegen und bei jeder Reaktivierung, Bestandszeilen tragen `created_at` (Migration 0040). Ein am Lauftag reaktiviertes Tracking mit leerer Marke wird damit ebenfalls still übernommen.
4. `active = false`: **silent**. Ein pausiertes Tracking meldet nichts, und beim Reaktivieren kommt keine Sammelmeldung über die Pause. Seit FM10 misst eine Einheit, die nur noch pausierte Trackings hat, gar nicht mehr; dann gibt es keine neue Zeile und die Entscheidung ist **none**. Misst ein anderes Projekt die Einheit weiter, schreibt das pausierte Tracking seine Marke still fort. `detectKeywordAlerts` braucht deshalb keine `active`-Prüfung (Review N2).
5. `baseline` = jüngste eligible Zeile mit `date ≤ marker` (bei `marker = null`: mit `date < current.date`), sonst `null`. **evaluate** mit `(current, baseline)`, Marke danach auf `current.date`.

Normalfall: `baseline` ist die vorige Messung. Nach ausgefallenen Läufen vergleicht die Regel mit dem zuletzt ausgewerteten Stand, nicht mit einem nie gemeldeten Zwischentag.

### 3.4 Laden und Auswerten

- **`server/services/serp/list.ts`:** Der Schleifenkörper (`:98-187`) wird zu `buildTrackedKeywordDtos(projectId, domain, { sinceDate, pick })`. `pick(serpKeywordIds)` liefert das Paar-Auswahlverfahren `(rowsNewestFirst, trackedRow) => { current, previous }`, sobald die Einheiten des Projekts bekannt sind. So kann der Alert-Pfad Messstatus und offene Tasks für genau diese Einheiten laden, ohne die Trackings ein zweites Mal zu lesen. Rückgabe: `{ tracked, dto }[]`. `listTrackedKeywordDtos` ruft das mit `recentRankingsLowerBound()` und `pickLatestTwo` auf, dem heutigen Verhalten aus `:63-78`, und gibt nur `dto` zurück. Für alle Aufrufer aus 2.5 bleibt die Ausgabe gleich, auch die Delta-Anzeige der Oberfläche.
- **Neu `server/services/notifications/alert-candidates.ts`:** `loadAlertCandidates(projectId, domain, now)` ruft `buildTrackedKeywordDtos` mit `sinceDate = Lauftag − ALERT_LOOKBACK_DAYS`. Die Trackings kommen aus `trackedKeywordRepo.listByProjectOrderedByCreatedAtDesc` (enthält jetzt Marke und `activatedAt`), die Messstatus aus `serpMeasurementRepo.listByUnitsInRange(ids, sinceDate, Lauftag)` (`serp-measurement.repo.ts:191-208`), die offenen Einheiten aus `serpTaskLogRepo.findOpenSerpKeywordIds`. Das `pick` wendet `decideAlertComparison` an und gibt bei `evaluate` das Paar `(current, baseline)` zurück. Ergebnis: `{ trackedKeywordId, decision, dto }[]`.
- **Neu `trackedKeywordRepo.advanceAlertEvaluatedThrough(entries: { id, date }[])`:** je verschiedenem Datum ein `UPDATE … SET alert_evaluated_through = GREATEST(COALESCE(alert_evaluated_through, date), date) WHERE id IN (…)` über Drizzle (statt eines `UPDATE … FROM (VALUES …)`, für das es im Repo kein Vorbild gibt). Doppelte ids nehmen das jüngste Datum. Die Marke steigt nur, auch bei einem manuellen Lauf. `updated_at` bleibt, die Marke ist keine Nutzeränderung.
- **`ranking-alerts.ts` `runRankingAlertsForProject`:** `deps.loadKeywords` wird zu `deps.loadCandidates`, neu ist `deps.advance`. Ablauf:
  1. Kandidaten laden, `detectProjectAlerts` über die `evaluate`-DTOs.
  2. `silent`-Marken immer fortschreiben.
  3. Keine Alerts: `evaluate`-Marken fortschreiben, `no_alerts`.
  4. Reservierung abgelehnt (`deduped`): `evaluate`-Marken **nicht** fortschreiben. Neue Messungen nach der Mail des Tages gehen dann in die Mail am nächsten Tag.
  5. Versand scheitert: Schlüssel freigeben (wie heute), Marken nicht fortschreiben. Der nächste Lauf meldet, also mindestens einmal.
  6. Versand erfolgreich: `evaluate`-Marken fortschreiben. Scheitert genau dieses Schreiben, bleibt das Ergebnis `sent` (die Mail ist draußen), der Fehler wird geloggt, und der nächste Tag schickt dieselben Alerts noch einmal.

  Der Ablauf ist **mindestens einmal**. Ein Alert geht nicht verloren: Die Marke eines ausgewerteten Trackings bewegt sich nur, wenn es nichts zu melden gab oder die Mail erfolgreich versendet wurde. Bei einem Absturz oder Schreibfehler zwischen Versand und Marke blockt am selben Tag der Redis-Schlüssel, am nächsten Tag kommt die Mail doppelt. Diese Doppelmail ist akzeptiert (Test in `ranking-alerts-run.test.ts`).

- **`alert-rules.ts`:** keine Regeländerung. `detectKeywordAlerts(keyword, measuredOn)` und `detectProjectAlerts({ keyword, measuredOn }[])` reichen das Messdatum in jedes Alert-Item. Der Kommentar `:64-66` wird präzisiert: Zwei Abfragen sind gesichert, weil die Messung ruht.

### 3.4a Mail: Messdatum je Alert (Review B1)

`RankingAlertItem` (`server/emails/templates/rankingAlert.ts`) bekommt `measuredOn` (UTC-Messtag `YYYY-MM-DD`), gefüllt aus `decision.current.date`. Die Vorlage hängt an die Detailzeile jedes Alerts „· Messung vom 02.09.2026“ (en „· measured on 02/09/2026“). Der Laufzeitstempel im Eyebrow bleibt. Der Kontextsatz „Aus dem SERP-Lauf von heute Nacht“ stimmt nicht mehr, sobald ein Alert einen Tag später kommen kann, und wird ersetzt (Abschnitt 4). Das Datumsformat übernimmt `isoDay` aus `ranking-parts.ts`, dorthin verschoben aus `rankingSummary.ts` (`dayMonth`), damit beide Mails dasselbe Format nutzen.

Schichten: `alert-freshness.ts` ist rein. `alert-candidates.ts` und `ranking-alerts.ts` sind Services und importieren nur Repositories, Services und `#server/utils/*` (wie `ranking-summary.ts`). Das SQL liegt in `tracked-keyword.repo.ts`. Der Prozessor bleibt unverändert. Kein Import von `#server/db` oder `drizzle-orm` außerhalb von Repositories (ESLint grün auf allen geänderten Dateien).

### 3.5 Wochenzusammenfassung (Stufe 2, gehört zu FM11)

Sie gehört dazu, weil das Ziel „nur belastbare Veränderungen“ ausdrücklich nennt. Ein Eingriff in den Datenfluss ist nicht nötig. `KeywordWeek` bekommt `measuredCurrent` und `measuredPrevious` (`ranking-summary.ts:84-108`):

- Veränderungen werden nur über Einheiten mit Zeile in **beiden** Fenstern gerechnet: `change`, Gewinner, Verlierer, `enteredTop10`, `enteredTop3`, `leftTop10`, `top10Delta`, `quiet`.
- Für Bestandswerte (`top10`, `topRankings.position`) gilt: Fehlt eine Zeile in W, wird der Stand aus W−1 übernommen. Die Zeilen sind schon geladen, es kommt keine neue Abfrage dazu.
- `summarizeWeek` (`summary-rules.ts:84-133`) bleibt rein und wird um diese Bedingung erweitert. `pickTopRankings` sortiert nach dem Stand (Messung der Woche, sonst Vorwoche), die Top-Rankings-Zeile einer ungemessenen Woche zeigt den Stand der Vorwoche ohne Veränderung.
- Die Flags setzt `loadKeywordWeeks` aus „Zeile im Fenster vorhanden“ (`Map.has`), nicht aus dem Rang: Eine gemessene Woche ohne die eigene Domain bleibt „nicht gerankt“ und zählt weiter als `leftTop10`.
- `KeywordWeek` war bisher nirgends definiert, nur importiert. Der Baseline-Typecheck meldet das nicht, vermutlich prüft er diese Dateien nicht (nicht verifiziert). Der Typ steht jetzt in `summary-rules.ts`: `SummaryKeywordRow` plus die beiden Flags.

### 3.6 Erster Lauf nach dem Deploy, neue Keywords

Alle Marken sind `NULL`. Der Deploy kann vor oder nach dem 06:15-Lauf liegen.

- **Bestand, Messung vom Lauftag** (`date` = Lauftag, `activatedAt` früher): Diese Zeile ist nach dem gestrigen Lauf entstanden. Der alte Code hat sie nur dann schon gemeldet, wenn er heute bereits lief. Dann ist aber der erste neue Lauf erst morgen, und die Zeile ist nicht mehr vom Lauftag. Sie wird also genau einmal ausgewertet.
- **Bestand, ältere Messung:** silent. Kein Sturm aus wöchentlichen Paaren. Verlust: höchstens eine Messung je Tracking, die zwischen 06:15 des Vortags und Mitternacht entstand.
- **Neues Tracking:** silent bis zur ersten ruhenden Messung, die die Marke setzt. Die erste Messung hat entweder keine Vorgängerin (kein Alert) oder wird wegen `activatedAt` still übernommen. Ab der zweiten Messung wird normal ausgewertet.
- **Tracking gelöscht und neu angelegt:** neue Zeile, Marke `NULL`, wie ein neues Tracking.

### 3.7 Randfälle

| Fall                                             | Verhalten                                                                                                                                          |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Heute `failed`/`empty`                           | Keine Ranking-Zeile, also **none**. Kein Alert und keine „Verfehlung“, während der alte Code das alte Paar wiederholte.                            |
| Heute `partial`                                  | Nicht eligible. Ruht die Zeile, entscheidet die jüngste eligible Zeile. Kein Alert aus einer unvollständigen Tiefe.                                |
| Miss-Recheck läuft                               | Verzögerung kürzer als `ALERT_SETTLE_MS`, danach offener Task: **wait**. Der nächste Lauf wertet das Endergebnis aus.                              |
| Kette um 06:15 offen                             | Noch keine Tageszeile, also **none**. Nach dem Abschluss ist `date` > Marke, der nächste Lauf meldet. Nichts geht verloren.                        |
| Später Task überschreibt einen ausgewerteten Tag | `date ≤ marker`: kein zweiter Alert (Nicht-Ziel).                                                                                                  |
| Mehrere Projekte, eine Einheit                   | Marke je Tracking. Jedes Projekt wertet mit eigener Domain aus. Busy und Ruhe gelten für die Einheit.                                              |
| UTC-Tageswechsel                                 | `date` ist ein UTC-Tag (`import.ts:246`, Kettenstart). Die Regel ist unabhängig von der Laufzeit. Nur Schritt 3 nutzt den UTC-Lauftag.             |
| Worker-Neustart, Job-Wiederholung                | Schon gesendete Projekte haben fortgeschriebene Marken, also `no_alerts`, dazu greift der Redis-Schlüssel.                                         |
| Absturz zwischen SMTP-Erfolg und Markenschreiben | Am selben Tag blockt Redis, am nächsten Tag kommt die Mail doppelt. Bewusst akzeptiert, weil Mindestens-einmal laut `dedupe.ts:14-17` gewollt ist. |
| Mehr als 12 Alerts                               | Gekappte Alerts gelten trotzdem als ausgewertet. Heute gehen sie ebenfalls unter.                                                                  |
| Keine Alert-Einstellung                          | Gibt es nicht. Alle Projekteigentümer bekommen Alerts, wie bisher.                                                                                 |

## 4. Texte und i18n

Die Mailtexte liegen in `server/emails/i18n.ts`, nicht in `i18n/locales/*` (die Oberfläche bleibt unverändert). Block `rankingAlert`:

| Schlüssel              | de                                                                                                 | en                                                                                         |
| ---------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `detailMeasured` (neu) | `{detail} · Messung vom {date}`                                                                    | `{detail} · measured on {date}`                                                            |
| `context` (geändert)   | `Messungen, die seit dem letzten Alarm-Lauf neu sind` (vorher „Aus dem SERP-Lauf von heute Nacht“) | `Measurements that are new since the last alert run` (vorher „From last night's SERP run“) |

`i18n/__tests__/locale-parity.test.ts` deckt `server/emails/i18n.ts` nicht ab, einen Paritätstest für Mailtexte gab es nicht. Neu: `server/emails/__tests__/i18n-parity.test.ts` prüft gleiche Blöcke und Schlüssel, gleiche Platzhalter je Schlüssel und keine leeren Texte in de und en.

## 5. Tests

**Unit (`server/services/notifications/__tests__/alert-freshness.test.ts`, neu):** jeder Zweig von 3.3, nämlich wait bei busy, wait im Ruhefenster, none, silent bei `NULL` und altem Datum, evaluate bei `NULL` und Lauftag, silent bei `NULL` und `activatedAt` am Lauftag (neu oder reaktiviert), Grenze des Ruhefensters, frisch überschriebener Tag ≤ Marke, partial als Baseline, silent bei inaktiv, partial wird übersprungen, `baseline ≤ marker` nach ausgefallenen Läufen, keine Baseline.

**Service mit gemockten Repositories (`ranking-alerts-run.test.ts`, neu):** echter `loadAlertCandidates`, echter DTO-Builder der Liste, echte Regeln, nur die Repositories sind In-Memory-Tabellen. Marken bei `sent`, `no_alerts` und silent, keine Marke bei `deduped` und `send_failed`. Simulation eines `medium`-Keywords über 9 Läufe (Messung an Tag 0 und Tag 8, Sprung an Tag 0): genau ein Alert an Tag 0, an Tag 8 nur, wenn sich wieder etwas bewegt hat. Deploy-Szenario mit 50 Bestandskeywords: kein Alert aus alten Paaren. Dazu: `lost` nur in einem Lauf, offener Task hält zurück, partial löst nichts aus, pausiert schreibt still fort, Schreibfehler nach dem Versand führt am nächsten Tag zu genau einer Doppelmail.

**Mail (`server/emails/__tests__/ranking-templates.test.ts`, angepasst; `i18n-parity.test.ts`, neu):** Messdatum in der Detailzeile, de und en, auch bei `overtaken`. Parität der Mailtexte (Abschnitt 4).

**Unit `summary-rules.test.ts`:** Woche ohne Messung zählt nicht als `leftTop10` und nicht als Verlierer, `top10` übernimmt den Stand der Vorwoche, erste Messung nach ungemessener Woche zählt nicht als Eintritt oder Gewinn, gemessene Woche ohne eigene Domain zählt weiter als Austritt. **Unit `ranking-summary-weeks.test.ts` (neu, gemockte Repositories):** `loadKeywordWeeks` setzt die Flags aus dem Vorhandensein einer Zeile.

**Anzeige unverändert (`server/services/serp/__tests__/list-pick.test.ts`, neu):** `pickLatestTwo` liefert für dieselben Zeilen dasselbe Paar wie die alte Schleife.

**Integration (`server/services/notifications/__tests__/ranking-alert-freshness.itest.ts`, neu, ungelaufen, nur `TEST_DATABASE_URL`):** Migration 0041 läuft an, `advanceAlertEvaluatedThrough` steigt nur (`GREATEST`). End-to-end mit Factories: wöchentliches Keyword, Messung und Sprung, zwei Läufe an aufeinanderfolgenden Tagen mit gemocktem `send`, genau ein Versand.

**Bestehende Tests:** `ranking-alerts.test.ts` ist an die neue Signatur angepasst (Messdatum als zweites Argument), die Regeln ändern sich nicht. Der Test „does not repeat the loss on the following night“ heißt jetzt „stays silent when neither side of the pair is ranked“, weil das Nicht-Wiederholen Sache der Marke ist. `ranking-templates.test.ts` bekommt `measuredOn` in den Fixtures. `groups.test.ts` mockt `../list` mit `listTrackedKeywordDtos`, der Exportname bleibt gleich. `tracked-keyword-groups-crud.test.ts:57` prüft nur den Quelltext auf den Namen. Snapshots der Mail-Vorlagen sind nicht betroffen.

**Nur manuell:** Verhalten am ersten Produktivlauf und die Zeitzone des Worker-Prozesses.

## 6. Akzeptanzkriterien

1. Ein `medium`-Keyword mit Sprung um ≥ 10 Plätze löst über 8 aufeinanderfolgende Alert-Läufe ohne neue Messung genau einen Alert aus (Service-Test).
2. Ein `lost`-Alert für dieselbe Messung erscheint in höchstens einem Lauf (Service-Test).
3. Hat eine Einheit einen offenen Task oder ist ihre jüngste Zeile jünger als `ALERT_SETTLE_MS`, gibt es keinen Alert und die Marke bleibt unverändert (Unit).
4. Eine Kette, die nach dem Lauf abschließt, wird im nächsten Lauf genau einmal ausgewertet (Unit mit `date` = Vortag, Marke älter).
5. Der erste Lauf mit `alert_evaluated_through IS NULL` erzeugt keinen Alert für Messungen, die älter als der UTC-Lauftag sind (Unit und Service).
6. Ist die Messung des Tages `failed`, `empty` oder `partial`, gibt es für dieses Tracking keinen Alert (Unit).
7. `send_failed` und `deduped` schreiben keine `evaluate`-Marke fort, `sent` und `no_alerts` schon (Service-Test).
8. `advanceAlertEvaluatedThrough` senkt nie eine Marke (Integrationstest, ungelaufen).
9. `listTrackedKeywordDtos` liefert für gleiche Eingaben dieselben DTOs wie vorher (Unit).
10. In der Wochenzusammenfassung zählt eine Einheit ohne Zeile in W nicht als `leftTop10`, nicht als Verlierer und nicht in `top10Delta` (Unit).
11. `npx eslint .`, `pnpm typecheck` und die Unit-Tests sind grün, der Paritätstest bleibt grün.
12. Die Alert-Mail nennt je Alert das Datum der auslösenden Messung, in de („Messung vom TT.MM.JJJJ“) und en („measured on TT/MM/JJJJ“); die Mailtexte haben in de und en dieselben Schlüssel und Platzhalter (`ranking-templates.test.ts`, `i18n-parity.test.ts`).
13. Scheitert das Schreiben der Marke nach erfolgreichem Versand, kommt die Mail am nächsten Tag genau einmal erneut, danach nicht mehr (Service-Test).

## 7. Risiken, offene Fragen, Nicht-Umgesetztes

- **Ruhefenster ist eine Heuristik.** Bleibt ein verzögerter Wiederholungs-Job wegen Queue-Stau länger als 15 Minuten liegen, kann ein Zwischenstand ausgewertet werden. Eine Kette, die später als 06:00 abschließt, wird erst einen Tag später gemeldet.
- **Verzögerung ist begrenzt, nicht dauerhaft (Review N3).** `unitBusy` zählt nur offene `serp_task_log`-Zeilen (`retrieved_at` und `abandoned_at` leer). Ein hängender Task wird spätestens vom Give-up-Sweep nach drei Tagen abgebrochen (`serp-task-log.repo.ts:89`, `abandonPastGiveUp`). Ein Alert kann sich so um bis zu drei Tage verzögern, er verhungert aber nicht und geht nicht verloren.
- **Nebenbefund außerhalb von FM11:** `upsertRanking` hat keine Statusprüfung. Ein partial-Recheck nach einem ok überschreibt `items`, während die Messung `ok` bleibt (2.3). Die Alert-Regel vertraut dann einer partial-Liste. Das gehört in eine eigene Maßnahme.
- **Nebenbefund:** `medium` misst wohl alle 8 statt 7 Tage (2.2), in Daten nicht geprüft.
- **Deploy-Verlust:** höchstens eine Messung je Tracking (3.6). Das ist der einzige Fall, in dem eine Messung ohne Auswertung übernommen wird, und er ist auf den ersten Lauf begrenzt.
- **Doppelmail:** Absturz oder Schreibfehler zwischen Versand und Marke führt am nächsten Tag zu einer doppelten Mail (3.4). Akzeptiert.
- **Wann ein Alert verloren gehen kann.** Ein fehlgeschlagener Versand, ein geblockter Tag oder ein Absturz verlieren nichts (mindestens einmal). Verloren gehen kann ein Alert nur durch Regeln, die bewusst so gesetzt sind: (1) mehr als `MAX_ALERTS_PER_EMAIL` (12) Alerts in einer Mail, die gekappten gelten als ausgewertet, wie vor FM11; (2) der erste Lauf nach dem Deploy übernimmt ältere Messungen still (3.6); (3) wertet der Lauf wegen eines Queue-Staus über `ALERT_SETTLE_MS` hinaus einen Zwischenstand aus, löst das spätere Endergebnis desselben Tages nichts mehr aus; (4) eine Baseline älter als `ALERT_LOOKBACK_DAYS` wird nicht gefunden.
- **Auslieferung mit FM10:** FM10 und FM11 werden gemeinsam ausgeliefert. FM11 nutzt `activated_at` aus FM10 (Migration 0040) und setzt auf FM10 auf.
- Entschieden: Messdatum in der Mail (3.4a). Migrationsnummer 0041. „Pausiert meldet nicht“ ist mit FM10 abgestimmt. Worker läuft in UTC (2.1).

## 8. Berührte Dateien und Aufwand

Stufe 1: `server/db/migrations/postgres/0041_tracked_keyword_alert_marker.sql` (neu), `server/db/migrations/postgres/meta/_journal.json`, `server/db/schema.postgres.ts`, `server/repositories/tracked-keyword.repo.ts`, `server/services/serp/list.ts`, `server/services/notifications/alert-freshness.ts` (neu), `server/services/notifications/alert-candidates.ts` (neu), `server/services/notifications/ranking-alerts.ts`, `server/services/notifications/alert-rules.ts` (Signatur mit Messdatum, Kommentar), `server/emails/templates/rankingAlert.ts`, `server/emails/templates/ranking-parts.ts` (`isoDay`), `server/emails/templates/rankingSummary.ts` (nutzt `isoDay`), `server/emails/i18n.ts`, Tests: `alert-freshness.test.ts`, `ranking-alerts-run.test.ts`, `ranking-alert-freshness.itest.ts` (neu), `list-pick.test.ts` (neu), `server/emails/__tests__/i18n-parity.test.ts` (neu), `ranking-alerts.test.ts`, `ranking-templates.test.ts` (angepasst).

Stufe 2: `server/services/notifications/ranking-summary.ts`, `server/services/notifications/summary-rules.ts`, `summary-rules.test.ts` (erweitert), `ranking-summary-weeks.test.ts` (neu).

**Aufwand:** Stufe 1 (Alerts, 3.2 bis 3.4a, 3.6) 2,25 PT. Stufe 2 (Wochenzusammenfassung, 3.5) 0,5 PT. Gesamt 2,75 PT statt der geplanten 1 PT. Der Mehraufwand kommt von Migration, Ruhe-Regel, Messdatum in der Mail und dem Umbau von `list.ts`, der die Anzeige unverändert lassen muss.
