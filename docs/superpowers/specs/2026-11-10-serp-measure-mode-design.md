# Messmodus je Keyword (A1b), fire & forget und be sure: Design

**Datum:** 2026-11-10
**Betrifft:** SERP-Messpfad (`server/services/serp/*`, Worker), `tracked_keywords`, neue Tabellen, Kostenschätzung A2, Keyword-UI
**Status:** Freigegeben mit Auflagen. Die Review-Auflagen B1 bis B3 und die Entscheidungen des Auftraggebers sind eingearbeitet (Abschnitt 3.14, Kennzeichnung „B1“, „B2“, „B3“ im Text). Code-Stand `958756c` (`feat/phase0-integration`).

**Begriffe.** Eine _Abfrage_ ist eine einzelne Anfrage an Google über DataForSEO. Die _Messung_ ist das gespeicherte Ergebnis einer Einheit für einen Tag (`serp_measurements`). Die _Einheit_ ist `serp_keywords` (Keyword, Ort, Sprache, Gerät). Die _Kette_ ist die Folge der Abfragen, aus denen im Modus „be sure“ eine Messung entsteht.

## 1. Ziel und Nicht-Ziele

**Ziel:** Je getracktem Keyword wählt der Nutzer zwischen „fire & forget“ (Standard, eine Abfrage wie heute) und „be sure“ (zwei Abfragen, bei Abweichung eine dritte). Sobald ein aktives Tracking einer Einheit „be sure“ gewählt hat, misst die Einheit so. Alerts und Diagramme sehen nur das Endergebnis.

**Nicht-Ziele:** MCP-Schreibwerkzeuge (A6), Kostenumlage auf Projekte (A2b), Gruppen-Standard für den Modus, automatischer Modus-Vorschlag, Änderungen am Pfad „fire & forget“, Rückrechnung alter Tage.

## 2. Ist-Zustand

### 2.1 Der Messpfad heute

| Befund                                                                                                                                                                                                                                         | Beleg                                                                                                                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Der Cron `0 4 * * *` stößt `enqueueSerpTasks` an. Pro Einheit geht ein Task an DataForSEO, Tag `${runCuid}:${id}`, Batches zu 100.                                                                                                             | `server/workers/lib/cron-scheduler.ts:16`, `server/services/serp/enqueue.ts:91-98,107-109`                                                   |
| Explizite Ids (erste Messung, Wiederholung) umgehen Fälligkeit und `active`. Einheiten mit offenem `serp_task_log`-Eintrag werden übersprungen.                                                                                                | `enqueue.ts:47-66,79-83`, `server/repositories/serp-task-log.repo.ts:15-29`                                                                  |
| Alle drei Lieferwege (Postback, Reconcile Sweep 1a, Sweep 2) und die manuelle Wiederherstellung laufen durch `importSerpResult`.                                                                                                               | `server/api/serp/postback/[secret].post.ts`, `server/services/serp/reconcile.ts:75-85,109-118`, `server/services/serp/import.ts:158,407-417` |
| Die Einheit kommt aus dem Tag: `Number(parsed.tag.split(":")[1])`. Weitere Tag-Segmente stören das nicht.                                                                                                                                      | `import.ts:129`, `enqueue.ts:112`                                                                                                            |
| Der Tag der Messung ist der Crawl-Tag aus dem Payload, sonst heute (UTC).                                                                                                                                                                      | `import.ts:206`, `server/workers/lib/serp/dataforseo.ts:267-276`                                                                             |
| Wiederholungen: Status ungleich `ok` oder Miss-Recheck plant über `planRetry` einen verzögerten `serp-enqueue`-Job. Zähler ist `retry_count` der Tageszeile, höchstens `SERP_MEASUREMENT_MAX_RETRIES` (Standard 2), Abstand 5, 10, 20 Minuten. | `import.ts:232-238`, `server/services/serp/measurement.ts:140-165`, `server/services/serp/constants.ts:61-69`                                |
| Miss-Recheck: nur beim ersten Ergebnis des Tages (`previousRetries === 0`), wenn eine Domain eines aktiven Trackings verschwand, die zuvor auf Platz 30 oder besser stand.                                                                     | `import.ts:234-236`, `server/services/serp/miss-recheck.ts:19-53`, `server/services/notifications/alert-rules.ts:18`                         |
| `recordMeasuredResult` schreibt Ranking, Messung, `last_measured_at` und Task-Abschluss in einer Transaktion. `upsertRanking` überschreibt immer, `upsertMeasurement` nur bei gleich gutem oder besserem Status.                               | `server/repositories/serp-measurement.repo.ts:20-23,25-54,66-86`, `server/repositories/serp-ranking.repo.ts:49-75`                           |
| `serp_rankings` ist eine Hypertable (30-Tage-Chunks), eindeutig je Einheit und Tag. `serp_measurements` ist eine normale Tabelle, ebenfalls eindeutig je Einheit und Tag, und hat bewusst keine Positionsspalte.                               | `server/db/migrations/postgres/0024_serp_rank_tracker.sql:80,86`, `server/db/schema.postgres.ts:1488-1539,1541-1577`                         |
| Rohdaten liegen je Task unter `<id>/<date>/<task>.json`, das Schreiben ist Best-Effort. Eine Aufbewahrungsfrist finde ich im Code nicht.                                                                                                       | `import.ts:212-218,54-69`, `server/infra/serp-raw-storage.ts`                                                                                |
| Jede Abfrage erzeugt ein `serp-fetch`-Event mit `cost`. Daraus berechnet der Admin die Ausgaben.                                                                                                                                               | `measurement.ts:177-204`, `server/services/admin/dataforseo.ts:62-88`                                                                        |
| Zeitpläne: Reconcile `*/30`, Alerts `15 6 * * *`, Wochenbericht `0 7 * * 1`.                                                                                                                                                                   | `cron-scheduler.ts:24,29,31`                                                                                                                 |
| Worker: `serp-enqueue` Nebenläufigkeit 2, Versuche 2. `serp-reconcile` Nebenläufigkeit 1.                                                                                                                                                      | `server/workers/index.ts:99,111`, `server/workers/queues.ts:187-194`                                                                         |

### 2.2 Wo eine Kette heute kollidieren würde

| Stelle                                                                                                                                                                              | Folge ohne Anpassung                                                                                                                                            | Lösung                                                                                                              |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `importSerpResult` schreibt jedes Ergebnis sofort in `serp_rankings`.                                                                                                               | Zwischenwerte erreichen Diagramme und Alerts.                                                                                                                   | Weiche in `importSerpResult`, 3.7                                                                                   |
| Der Fehlerzweig `recordTaskFailure` (`import.ts:172-187`) schreibt `failed` und plant eine Wiederholung.                                                                            | Ein Fehlschlag von Abfrage 2 erzeugt eine Tageszeile und einen zweiten Mechanismus.                                                                             | Weiche auch hier, 3.7                                                                                               |
| Postback mit goto-Links wird vertagt und erst vom Stale-Sweep importiert, also 30 bis 60 Minuten nach dem Senden (`[secret].post.ts:70`, `reconcile.ts:17`, `SERP_RECONCILE_CRON`). | Eine Kette, die auf Ergebnisse wartet, sprengt die 2 Stunden.                                                                                                   | Abstand ab Senden und Abholen im Takt, 3.2                                                                          |
| In-Flight-Sperre: Solange ein Task offen ist, sendet `enqueueSerpTasks` nichts.                                                                                                     | Abfrage 2 fiele aus, wenn Abfrage 1 noch unterwegs ist.                                                                                                         | Die Kette sendet nicht über `enqueueSerpTasks`, 3.2                                                                 |
| Sweep 2 holt offene Tasks nach 30 Minuten ab (`reconcile.ts:102-118`).                                                                                                              | Kettenabfragen haben eine offene `serp_task_log`-Zeile, also holt auch Sweep 2 sie ab.                                                                          | Der Takt ist der primäre Abholweg, Sweep 2 ist für Kettenabfragen redundant und idempotent (B3, 3.7)                |
| Sweep 3 gibt offene Tasks erst nach 3 Tagen auf (`reconcile.ts:25,125`) und schreibt dann eine `failed`-Tageszeile (`measurement.ts:297-325`).                                      | Eine nie gelieferte Abfrage sperrt die Einheit 3 Tage (`findOpenSerpKeywordIds`). Bei Worker-Stillstand entstünde eine Tageszeile aus einer noch offenen Kette. | Abschluss der Kette schließt offene Task-Zeilen, und Sweep 3 schreibt für Kettenabfragen keine Tageszeile (B3, 3.7) |
| Sweep 4 füllt nur Tage, die seit 6 Stunden abgeschlossen sind (`measurement.ts:330,364-376`).                                                                                       | Keine Kollision: Eine Kette endet spätestens 2 Stunden nach Start, frühester Zugriff auf Tag D ist D+1 06:00.                                                   | keine Änderung                                                                                                      |
| `recordAbandonedTasks` schreibt nur bei fehlender Zeile (`measurement.ts:297-325`).                                                                                                 | Keine Kollision.                                                                                                                                                | keine Änderung                                                                                                      |

### 2.3 Widersprüche zu den Vorgaben

1. **Eine Position gibt es nur je Domain, die Messung gilt für alle.** `serp_rankings.items` ist eine ganze Ergebnisliste, mehrere Projekte mit verschiedenen Domains teilen sie (`schema.postgres.ts:1541-1545`). „Innerhalb von 2 Plätzen“, „bessere Position“ und „Median“ sind nur für eine Domain eindeutig. Ein synthetisches Ergebnis pro Domain kann die Tabelle nicht speichern. Der Entwurf wählt deshalb immer eine echte Abfrage als Messung des Tages (3.4). Bei einer Domain entspricht das wörtlich der Vorgabe.
2. **`drizzle-kit generate` ist hier nicht benutzbar.** `meta/` enthält Snapshots nur bis `0006`, das Journal 39 Einträge bis `0038` (`server/db/migrations/postgres/meta/`). Generate würde gegen `0006` vergleichen und alles seit `0007` neu erzeugen. Außerdem wirft `drizzle.config.ts:6-9` ohne `DATABASE_URL`. `0038` wurde von Hand geschrieben. Die neue Migration folgt diesem Muster (3.3).
3. **„Aktives Projekt“ gibt es nicht.** `projects` hat keinen Aktiv-Status (`schema.postgres.ts`, Tabelle `projects`). Aktiv ist `tracked_keywords.active` (`:1391`), ein Projekt verschwindet nur durch Löschen. Der Entwurf versteht „aktiv“ als `tracked_keywords.active = true` und `serp_keywords.active = true`.
4. **Verzögerte BullMQ-Jobs je Kette sind der schlechtere Weg.** Der Entwurf nutzt einen Takt-Job über den Zustand in Postgres (3.2). Die Zeitvorgabe bleibt, aus „20 Minuten“ werden 20 bis 25 Minuten.
5. **„Höchstens ×3“ ist bei fire & forget dasselbe.** Die Schätzung rechnet dort `1 + SERP_MEASUREMENT_MAX_RETRIES` = ×3 (`shared/utils/serp-cost-estimate.ts:95-104`). Die Bulk-Optionen zeigen `worstCaseUsd` (`app/components/app/KeywordBulkActionBar.vue:27-35`). Beide Modi stünden mit demselben Betrag da. Die Modus-Auswahl zeigt deshalb den üblichen Betrag (3.9).
6. **Die 2-Stunden-Grenze ist nicht absolut.** Bei stehendem Worker kann niemand abschließen. Sie gilt, solange der Worker läuft (3.1).

### 2.4 Nebenbefunde, hier nicht behoben

- **Pausieren stoppt die Messung nicht.** Nur der Admin setzt `serp_keywords.active` (`server/repositories/serp-keyword.repo.ts:289`, `server/services/admin/dataforseo.ts:165`). Pausieren alle Trackings, fällt die Frequenz auf `medium` (`shared/utils/serp-fetch-frequency.ts:37`) und die Einheit läuft wöchentlich weiter (`serp-keyword.repo.ts:191-193`). Auch nach Projektlöschung bleibt sie aktiv (`project-delete.repo.ts` berührt die Einheit nicht). Der A2-Text „Pausieren spart …“ überschätzt deshalb die Ersparnis, denn eine pausierte Einheit läuft wöchentlich weiter.
- **Alerts prüfen keine Frische.** `list.ts:54-74` nimmt die zwei jüngsten Zeilen, `detectKeywordAlerts` vergleicht sie ohne Datum (`alert-rules.ts:47-93`). Ein wöchentliches Keyword mit Sprung löst den gleichen Alert also jede Nacht bis zur nächsten Messung aus. Das betrifft eine laufende Kette nur, wenn sie um 06:15 noch offen ist.
- Der Cron nutzt keine `timezone`-Option (`cron-scheduler.ts:77`). „UTC“ steht nur in Kommentaren.

### 2.5 Nicht verifiziert

Laufzeit der DataForSEO-Queue (Kommentar in `reconcile.ts:23-24` sagt „typically <2h“; keine Daten, weil `AGENT_DATABASE_URL` hier nicht gesetzt ist). Anteil der Abfragen mit goto-Links. Ob 20 Minuten Abstand die Fehlerquote beeinflussen (Annahme, siehe 3.11). Ob `task_get` kostenlos ist. Redis-Persistenz. Die Preise stammen aus `shared/utils/serp-cost-prices.ts`, Stand 10.11.2026, von mir nicht erneut geprüft. Ob Google seit September tatsächlich falsche Seiten liefert, ist im Code nicht belegbar, das soll A1a zeigen.

**Vor Stufe 2 messen** (eine Abfrage, nur über `AGENT_DATABASE_URL`):

```sql
select percentile_cont(array[.5,.9,.99]) within group
       (order by extract(epoch from finished_at - started_at)/60)
from serp_measurements
where date >= current_date - 30 and provider_task_id is not null and retry_count = 0;
```

Liegt P90 über etwa 40 Minuten, beschneidet die Grenze viele dritte Abfragen. Dann ist Abschnitt 3.1 neu zu entscheiden.

## 3. Entwurf

### 3.1 Konstanten an einer Stelle

`shared/utils/serp-measure-mode.ts` (kein `process.env`, wie `serp-cost-estimate.ts`):

| Konstante                  | Wert                             | Bedeutung                                                                                                      |
| -------------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `BE_SURE_GAP_MS`           | 20 min                           | Mindestabstand zwischen dem Senden zweier Abfragen                                                             |
| `BE_SURE_TOLERANCE`        | 2                                | Plätze, innerhalb derer zwei Abfragen übereinstimmen                                                           |
| `BE_SURE_MAX_CHAIN_MS`     | 120 min                          | Spätester Abschluss ab Senden von Abfrage 1                                                                    |
| `BE_SURE_TICK_MS`          | 5 min                            | Takt. Die interne Frist ist `MAX_CHAIN − TICK` = 115 min, damit der Abschluss-Takt innerhalb von 120 min liegt |
| `BE_SURE_LAST_DISPATCH_MS` | 90 min                           | Danach wird nichts mehr gesendet, die Antwort käme zu spät                                                     |
| `BE_SURE_MAX_QUERIES`      | 3                                | Obergrenze je Kette, technische Fehlschläge eingerechnet                                                       |
| `BE_SURE_TICK_SLACK_MS`    | 60 s                             | Toleranz bei der Fälligkeit, siehe 3.2                                                                         |
| `BE_SURE_TICK_CRON`        | aus `BE_SURE_TICK_MS` abgeleitet | Cron-Ausdruck des Takts, damit der Takt nur an einer Stelle steht                                              |
| `BE_SURE_TYPICAL_QUERIES`  | 2                                | Nur für die Kostenschätzung                                                                                    |

### 3.2 Ablauf: Abstand ab Senden, Fortschritt im Takt

Der Abstand zählt ab dem **Senden** der vorigen Abfrage, nicht ab ihrem Eintreffen. Sonst bräuchten drei Abfragen `3 × Laufzeit + 40 min`, bei goto-Links (bis 60 Minuten) also mehr als drei Stunden. Abfrage 3 braucht die Ergebnisse von 1 und 2 und geht frühestens los, wenn beide da sind und 20 Minuten seit Abfrage 2 vergangen sind.

Ein Cron `*/5 * * * *` reiht einen Job in die neue Queue `serp-measure-chain` ein (`scheduleSingleFanoutJob`, `cron-scheduler.ts:62`; Versuche 1, Nebenläufigkeit 1). Der Job holt alle Ketten mit `state = 'collecting'` und `next_check_at <= now()`. Für jede Kette holt er offene Abfragen per `fetchSerpTaskResult` und `importSerpResult` ab, sperrt die Kette mit `FOR UPDATE SKIP LOCKED` (ein zweiter Takt überspringt sie, statt zu warten), entscheidet und sammelt zu sendende Abfragen. Gesendet wird in einem Batch zu 100. Fällig ist eine Kette bis `BE_SURE_TICK_SLACK_MS` (60 Sekunden) vor ihrem `next_check_at`, damit ein Takt, der wenige Sekunden nach dem Cron-Zeitpunkt lief, nicht den übernächsten Takt erzwingt.

Warum nicht ein verzögerter Job je Kette: Der Zustand läge doppelt vor (Redis und Postgres), bei Datenverlust in Redis stünde die Kette still, und zu jeder Abfrage ginge ein einzelner POST statt eines Batches. Der Takt ist idempotent und übersteht Neustarts ohne Sonderlogik. Er kostet etwa 576 Zeilen je Tag in `worker_task_events`.

Das Postback sendet nie selbst. Es speichert das Ergebnis, entscheidet und schließt die Kette gegebenenfalls ab. Gesendet wird nur im Takt.

Beispiele für Start 04:00 (L = Queue-Laufzeit):

| L      | Abfrage 2 ab | Ende bei Einigung | Abfrage 3 ab | Ende mit Abfrage 3                         |
| ------ | ------------ | ----------------- | ------------ | ------------------------------------------ |
| 5 min  | 04:20        | 04:25             | 04:40        | 04:45                                      |
| 30 min | 04:20        | 04:50             | 04:50        | 05:20                                      |
| 45 min | 04:20        | 05:05             | 05:05        | 05:50                                      |
| 60 min | 04:20        | 05:20             | 05:20        | zu spät, Abschluss 05:55 mit zwei Abfragen |

Spätester Abschluss 06:00, Alerts um 06:15.

### 3.3 Datenmodell

Migration `server/db/migrations/postgres/0039_serp_measure_mode.sql`, von Hand wie `0038`, dazu ein Journal-Eintrag mit `idx: 39` und `when` größer als `1788200000003`. Die Tabellen kommen zusätzlich in `schema.postgres.ts`. CHECK-Regeln stehen wie bei `0038` in der Migration. Kein Backfill: Bestandszeilen bekommen über den Spalten-Default `once`, alte Tage haben keine Kette und gelten als einfache Messung.

**`tracked_keywords.measure_mode`** `text NOT NULL DEFAULT 'once'`, CHECK `IN ('once','be_sure')`.

**`serp_measurement_chains`**: eine Zeile je Einheit und Tag.

| Spalte                                                       | Typ                         | Inhalt                                                                             |
| ------------------------------------------------------------ | --------------------------- | ---------------------------------------------------------------------------------- |
| `id`                                                         | bigserial PK                |                                                                                    |
| `serp_keyword_id`                                            | int, FK `ON DELETE CASCADE` |                                                                                    |
| `date`                                                       | date                        | UTC-Tag beim Senden von Abfrage 1, bleibt über Mitternacht fest                    |
| `state`                                                      | text                        | `collecting` oder `finalized`                                                      |
| `outcome`                                                    | text null                   | `agreed`, `median`, `unresolved`, `single`, `degraded`, `no_result`, `not_started` |
| `stop_reason`                                                | text null                   | `completed`, `deadline`, `budget`, `mode_changed`                                  |
| `final_seq`                                                  | smallint null               | Abfrage, die zur Messung wurde                                                     |
| `started_at`, `deadline_at`, `next_check_at`, `finalized_at` | timestamptz                 |                                                                                    |

Eindeutig `(serp_keyword_id, date)`, Teilindex auf `next_check_at WHERE state = 'collecting'`.

**`serp_measurement_queries`**: eine Zeile je Abfrage.

| Spalte                                       | Typ                            | Inhalt                                                                                                |
| -------------------------------------------- | ------------------------------ | ----------------------------------------------------------------------------------------------------- |
| `id`                                         | bigserial PK                   | steht im Tag                                                                                          |
| `chain_id`                                   | bigint, FK `ON DELETE CASCADE` |                                                                                                       |
| `seq`                                        | smallint                       | 1 bis 3, CHECK                                                                                        |
| `status`                                     | text                           | `pending`, `ok`, `partial`, `empty`, `failed`                                                         |
| `provider_task_id`                           | text null                      | eindeutig, wenn gesetzt                                                                               |
| `dispatched_at`, `crawled_at`, `received_at` | timestamptz null               | `crawled_at` ist `datetime` aus dem Payload                                                           |
| `depth_requested`, `depth_fetched`           | int                            |                                                                                                       |
| `error_code`, `cost_usd`, `raw_storage_key`  |                                |                                                                                                       |
| `positions`                                  | jsonb null                     | `{ "domain": rang \| null }` aller aktiven Domains beim Eintreffen                                    |
| `payload`                                    | jsonb null                     | die fertigen Objekte `ranking` und `measurement` aus `import.ts:240-281`, wird beim Abschluss geleert |

Eindeutig `(chain_id, seq)`.

Keine Hypertable: Ein eindeutiger Index auf der Task-Id müsste die Partitionsspalte enthalten, und die Menge ist klein (höchstens 3 Zeilen je Einheit und Messtag, `payload` nur während der Kette). Aufbewahrung: unbefristet in A1b, damit 3.11 auswertbar bleibt. Die `payload`-Spalte belastet die Tabelle nur während der Kette (eine ganze Ergebnisliste je Abfrage, beim Abschluss geleert). Das Rohdaten-Archiv bleibt unverändert, jede Abfrage bekommt ihre eigene Datei unter dem gewohnten Schlüssel, `raw_storage_key` zeigt darauf. Das Archiv wächst für diese Einheiten um Faktor 2 bis 3.

**Die Messung des Tages** ist genau die `serp_rankings`-/`serp_measurements`-Zeile aus der Abfrage `final_seq`, geschrieben in einer Transaktion beim Abschluss. Bis dahin existiert für diesen Tag keine Zeile, also bleibt das zuletzt abgeschlossene Ergebnis sichtbar. `started_at` ist der Kettenbeginn, `retry_count` die Zahl technisch unbrauchbarer Abfragen der Kette. `provider_task_id` beider Zeilen ist gleich, das hält die A1a-Prüfung `task_mismatch` ruhig.

`scripts/db-create-agent-role.mjs:74-77` gewährt Default-Privilegien, die Rolle sieht neue Tabellen nach `pnpm db:agent-role`. `server/test/harness.ts:82` bekommt beide Tabellen.

### 3.4 Entscheidungsregel

Nur Abfragen mit Status `ok` zählen als Stichprobe. Domains sind alle aktiven Trackings der Einheit (`projectDomain`, wie `miss-recheck.ts:46-51`). Ein `null` (nicht in den Top N) rechnet als `Tiefe + 1`, also 21 bei Tiefe 20.

**Übereinstimmung** zweier Abfragen: Für jede Domain ist der Abstand höchstens `BE_SURE_TOLERANCE`. Stimmen mehrere Paare überein, gewinnt das Paar mit der kleinsten Abstandssumme. Bei Gleichstand gilt die Medianregel.

**Wahl innerhalb des Paars:** die Abfrage mit der kleineren Positionssumme über alle Domains, bei Gleichheit die frühere. Bei einer Domain ist das die bessere Position.

**Warum „bessere“ und nicht Mittel:** Ein Mittel wäre oft keine ganze Zahl und vor allem keine Ergebnisliste, die es je gab. `items` lässt sich für mehrere Domains nicht mitteln. Die Differenz zum Mittel beträgt höchstens einen Platz, das ist der Preis in Form einer Verzerrung zum Besseren. Außerdem kann der fehlerhafte Treffer selbst der bessere sein: Fehlen Ergebnisse oberhalb, rutscht die Domain nach oben (`scripts/lib/serp-quality-metrics.mjs`, Kommentar zu `decide`).

**Median bei drei Stichproben ohne Paar:** je Domain der Median, gewählt wird die Abfrage mit der kleinsten Summe der Abstände zu diesen Medianen, bei Gleichheit die frühere. Bei einer Domain ist das exakt der Median.

**Weniger als drei Stichproben ohne Einigung:** Zwei `ok` ohne Einigung ergeben `unresolved`, gespeichert wird die Abfrage nach der Regel „Wahl innerhalb des Paars“. Eine `ok` ergibt `single`. Keine `ok`, aber ein `partial`: das `partial` mit der größten `depth_fetched`, `degraded`. Sonst `no_result` und eine `failed`-Zeile über `recordFailedResult`, die keine bessere Zeile überschreibt.

Die Logik ist eine reine Funktion in `shared/utils/serp-measure-chain.ts`:

```ts
decideChainStep({ queries, domains, depth, startedAt, now, stillBeSure })
  → { kind: "wait", nextCheckAt }
  | { kind: "dispatch", seq, nextCheckAt }
  | { kind: "finalize", outcome, stopReason, finalSeq }
```

### 3.5 Zustandsmaschine

Gespeichert sind nur `collecting` und `finalized`. Die Phasen P1 bis P3 (Zahl der gesendeten Abfragen) ergeben sich aus den Zeilen.

| Nr  | Phase     | Auslöser              | Bedingung                                                         | Aktion                                                                                            | Danach                  |
| --- | --------- | --------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ----------------------- |
| 1   | keine     | Enqueue               | Modus `be_sure`, heute weder Kette noch Messzeile                 | Kette und Abfrage 1 anlegen, senden, `next_check_at = t0 + 20`                                    | P1                      |
| 2   | keine     | Enqueue               | heute existiert eine Kette, gleich in welchem Modus               | überspringen, zählt als `skippedChain`                                                            | keine                   |
| 3   | keine     | Enqueue               | Modus `be_sure`, heute existiert eine Messzeile                   | einfacher Pfad wie heute                                                                          | keine                   |
| 4   | P1        | Ergebnis von 1        |                                                                   | speichern                                                                                         | P1                      |
| 5   | P1        | Takt, fällig          | vor Sendeschluss                                                  | 1 abholen, falls offen. Abfrage 2 senden, `next_check_at = t2 + 20`                               | P2                      |
| 6   | P2        | Ergebnis von 1 oder 2 | beide `ok`, einig                                                 | Abschluss `agreed`                                                                                | Ende                    |
| 7   | P2        | Ergebnis von 1 oder 2 | nicht einig oder noch offen                                       | speichern                                                                                         | P2                      |
| 8   | P2        | Takt, fällig          | beide da und nicht einig, oder eine unbrauchbar. Vor Sendeschluss | Abfrage 3 senden                                                                                  | P3                      |
| 9   | P2        | Takt, fällig          | eine offen, keine unbrauchbar                                     | abholen, `next_check_at = now + Takt`                                                             | P2                      |
| 10  | P3        | Ergebnis              | ein Paar einig                                                    | Abschluss `agreed`                                                                                | Ende                    |
| 11  | P3        | Ergebnis              | keine offen, drei `ok`, kein Paar                                 | Abschluss `median`                                                                                | Ende                    |
| 12  | P3        | Ergebnis              | keine offen, weniger als drei `ok`                                | Abschluss `unresolved`, `single`, `degraded` oder `no_result`, Grund `budget`                     | Ende                    |
| 13  | P1 bis P3 | Takt                  | Frist erreicht                                                    | Abschluss mit Vorhandenem, Grund `deadline`, offene Task-Zeilen schließen                         | Ende                    |
| 14  | P1 bis P3 | Takt                  | keine aktive „be sure“-Verfolgung mehr                            | mindestens eine `ok`: Abschluss, Grund `mode_changed`. Sonst bis Frist warten, nichts mehr senden | Ende oder gleiche Phase |
| 15  | Ende      | Ergebnis (spät)       |                                                                   | nur Abfragezeile mit Positionen, kein Schreiben in die Messung                                    | Ende                    |
| 16  | gelöscht  | Ergebnis              | Zeile per Cascade weg                                             | Task-Zeile abschließen, verwerfen                                                                 | keine                   |

Jeder Übergang läuft unter `SELECT … FOR UPDATE` auf der Kette, Postback und Takt laufen also nacheinander. Eintreffen ist idempotent über `WHERE received_at IS NULL`. Beim Takt mit `SKIP LOCKED`, beim Eintreffen wartend.

### 3.6 Obergrenzen und Zählregeln

Eine Kette sendet höchstens 3 Abfragen. Technische Fehlschläge verbrauchen einen Platz, es gibt innerhalb der Kette keine zusätzliche Wiederholung. `planRetry` und `shouldRecheckMiss` laufen für Abfragen einer Kette nicht. Die Kette ersetzt beide, „Abfrage 2“ ist immer die zweite Abfrage der Kette.

Ein Miss-Recheck an einem Tag mit einfacher Messung bleibt bei diesem Tag, weil Regel 3 dann keine Kette startet. Daraus folgt je Einheit und Tag höchstens 3 Abfragen in jedem Pfad. Ausnahme ist der vorhandene Sonderfall, dass ein weiteres Projekt dieselbe Einheit am selben Tag neu anlegt und der einfache Pfad gilt.

### 3.7 Einbau in den Pfad

- **`enqueue.ts`:** Nach der In-Flight-Sperre teilt ein Schritt die Zeilen auf (Regeln 1 bis 3). Für `be_sure` legt `claimChain` die Kette per `ON CONFLICT DO NOTHING` und Abfrage 1 vor dem Senden an, nur der Gewinner sendet. Tag: `${runCuid}:${id}:mq${queryId}`. Kommt keine Task-Id zurück, gilt `not_started`. `last_enqueued_at` bleibt dann wie heute ungestempelt, die nächste Chance ist der Lauf am Folgetag. **B3:** Jede Kettenabfrage schreibt beim Senden, sobald die Task-Id bekannt ist, eine `serp_task_log`-Zeile. Sie liefert `findEnqueuedAt`, die In-Flight-Sperre und den Rückweg über die Sweeps.
- **`import.ts`:** Der Tag entscheidet, nicht der Datenbanktreffer, also auch bei einem frühen Postback. Gelesen wird der Tag aus `task.tag` oder dem gespiegelten `task.data.tag`. Fehlt er in beiden, entscheidet die Task-Id über `serp_measurement_queries.provider_task_id`, damit eine Kettenabfrage nie still im einfachen Pfad landet. Im Fehlerzweig (Zeile 172) und nach der Klassifikation (Zeile 223) geht es bei Tag `mq…` in `recordChainQueryResult`. In-Flight-Codes bleiben ohne Wirkung.
- **Postback-Route:** unverändert. Für goto-Links holt der Takt früher ab.
- **Abschluss:** `recordChainResult` (neu in `serp-measurement.repo.ts`) schreibt in einer Transaktion Ranking, Messung, `last_measured_at`, Kettenzustand, Positionen, leert `payload` und setzt `abandoned_at` auf offene Task-Zeilen der Kette.
- **`announceMeasurement`** wird geteilt: Das `serp-fetch`-Event mit `cost` entsteht je Abfrage, die Projekt-Events nur beim Abschluss. Sonst stimmen die Ausgaben im Admin nicht oder Projekte sehen Zwischenstände. **B1:** Für Kettenabfragen entsteht das `serp-fetch`-Event nur im Übergang `received_at IS NULL`. Postback, Takt und Sweep können dieselbe Abfrage dreimal zustellen, gezählt wird sie einmal. Das Event wird nach dem Commit geschrieben, weil das Audit eine eigene Verbindung und einen Redis-Publish nutzt. Ein Absturz genau dazwischen verliert ein Event, zählt aber nie doppelt.
- **Reconcile (B3):** Sweep 1 unverändert (Weiche greift). **Sweep 2** ist für Kettenabfragen kein Rückweg, sondern redundant: Der Takt holt offene Abfragen ohnehin ab. Trifft Sweep 2 sie zuerst an, läuft der Import durch dieselbe Weiche und ist idempotent. Einen stillen Rückfall in den einfachen Pfad gibt es nicht: Eine Kettenabfrage schreibt nie über `recordMeasuredResult` oder `planRetry`, auch wenn ihre Zeile fehlt (Regel 16). **Sweep 3** schließt die Task-Zeile wie bisher, schreibt für Kettenabfragen aber keine `failed`-Tageszeile (`recordAbandonedTasks` bekommt nur Zeilen ohne Kettenabfrage). Sonst läge bei Worker-Stillstand über 3 Tage eine Tageszeile aus einer noch offenen Kette vor (verstößt gegen Kriterium 3). Normalerweise sind diese Zeilen längst über den Abschluss der Kette geschlossen. Sweep 4 unverändert. Der Takt erledigt die Frist.
- **`dataforseo.ts`:** `parseSerpPayload` liefert zusätzlich `crawledAt`.

### 3.8 Modus: Speicherung, Auflösung, API, UI

**Auflösung:** `trackedKeywordRepo.listBeSureSerpKeywordIds(ids)` fragt live `active = true AND measure_mode = 'be_sure'` ab. Kein denormalisiertes Feld auf `serp_keywords`, weil Projektlöschung die Frequenz-Denormalisierung heute nicht nachzieht (2.4). Die Regel: höchster Modus gewinnt. Eine Kette prüft das in jedem Takt neu (Regel 14), Löschen und Pausieren wirken also spätestens im nächsten Takt.

**API:** `PATCH tracked-keywords/[id]` nimmt `measureMode`, `updateTrackedKeyword` prüft mit `isSerpMeasureMode` (`invalid_measure_mode`). Neu ist `bulk-measure-mode.post.ts` nach Muster von `bulk-frequency.post.ts`, mit `updateMeasureModeByProjectAndCuids`. `TrackedKeywordDto` und `KeywordRankingDetail` bekommen `measureMode`. Die Anlage kennt das Feld nicht, neue Keywords sind immer `once`.

**UI:** `KeywordTrackingPanel.vue` bekommt ein Select neben der Frequenz. `KeywordBulkActionBar.vue` bekommt ein Select neben der Frequenz, Option mit üblichem Monatsbetrag. `keywords/index.vue` bekommt `onBulkMeasureMode` und einen Filter `measureModeFilter` nach dem Muster von `frequencyFilter` (`:96,129,367`), weil es keine Spalte gibt und der Schreibvorgang sonst unsichtbar bliebe. `TrackKeywordDialog.vue` bekommt nur einen Hinweis. `SerpResultRow` und `KeywordRankCell` bleiben unberührt. Die Gruppenseite bleibt außen vor.

**Fremde Projekte bleiben unsichtbar.** Die UI zeigt nur den eigenen Wert, nie den aufgelösten. Die Modus-Option nennt bewusst den üblichen Betrag, die Frequenz-Option daneben den Höchstbetrag, darum steht das Wort „üblich“ in der Option selbst (2.3 Punkt 5). Die Schätzung bleibt „eigener Bedarf“ (`cost-estimate.ts:46-49`). Ein Rest bleibt: Trackt ein fremdes Projekt die Einheit mit „be sure“, trifft auch die erste Messung des eigenen Keywords später ein.

**MCP:** `rankheld_get_serp_keyword_history` liefert `detail` unverändert weiter (`server/services/serp/mcp-history.ts`), `measureMode` kommt also mit. Schreiben erst in A6.

### 3.9 Kostenschätzung A2

Neu in `shared/utils/serp-cost-estimate.ts`:

```ts
usdRangeForMode(unitUsd, mode, maxRetries, (measurements = 1));
// once:    typical = unit × m,   worst = unit × m × (1 + maxRetries)  (identisch zu usdRange)
// be_sure: typical = unit × m × BE_SURE_TYPICAL_QUERIES,
//          worst   = unit × m × BE_SURE_MAX_QUERIES                   (ohne Faktor maxRetries)
```

Fehlschläge stecken in den 3 Plätzen, also zählt nichts doppelt. Beispiel Tiefe 20, täglich: fire & forget 0,0365 $ üblich, 0,1096 $ höchstens je Monat. be sure 0,0731 $ üblich, 0,1096 $ höchstens.

`server/services/serp/cost-estimate.ts`: `monthlyRangeFor` nimmt den Modus der Zeile. `estimateBulkKeywords` liefert zusätzlich `byMeasureMode`, und `current`, `reactivate`, `byFrequency` nutzen den eigenen Modus. `getProjectMonthlyForecast` steigt um den Mehrbetrag der „be sure“-Zeilen. `estimateAddKeywords` bleibt, neue Zeilen sind `once`. Tests: `shared/utils/__tests__/serp-cost-estimate.test.ts`, `server/services/serp/__tests__/cost-estimate.test.ts`, `KeywordBulkActionBar.test.ts`.

### 3.10 Wer die Messung des Tages verbraucht

| Verbraucher                                                                | Änderung                                                                                                      |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `trend.ts`, `detail.ts`, `history.ts`, `snapshot.ts`, Wettbewerber-Sichten | keine, sie sehen nur Endzeilen. `detail.ts` und `list.ts` geben zusätzlich `measureMode` aus                  |
| `ranking-alerts.ts`, `ranking-summary.ts`, `alert-rules.ts`                | keine. Der Kommentar `alert-rules.ts:65-67` bleibt richtig, außer bei `single`                                |
| `rankheld_get_serp_keyword_history`                                        | automatisch über `detail`                                                                                     |
| `admin_inspect_serp_measurements`                                          | Zusatzfeld `chain`: Ergebnis, Abfragen mit Zeitstempeln, Position nur für die Domain des abgefragten Projekts |
| `admin_diagnose_serp_change`, `admin_serp_health`                          | keine                                                                                                         |
| `scripts/serp-quality-report.mjs`                                          | läuft unverändert. Die Rollenprüfung und ein neuer Abschnitt kommen hinzu (3.11)                              |

### 3.11 Wirkungsnachweis und die Annahme zum Abstand

**Kennzahl 1, kettenintern (`E`):** Anteil der Domain-Ketten mit mindestens zwei `ok` und Abschluss `agreed` oder `median`, bei denen Abfrage 1 um mehr als 2 Plätze vom Endwert abweicht oder Treffer und `null` trennt. Das ist genau der Wert, den fire & forget gespeichert hätte. Sie funktioniert auch für wöchentliche Keywords.

**Kennzahl 2, Zacken:** Rate `(down + up) / n` aus A1a, getrennt nach be-sure-Tripeln (alle drei Tage mit Kette) und Tripeln ohne Kette. Das geht nur bei täglichen Einheiten (`analyzeUnit`, `minTriplesPerKeyword = 7`). Vergleich als Differenz der Differenzen: umgestellte Einheiten vor und nach dem Umstellen gegen nicht umgestellte in denselben Wochen.

**Vorsicht bei der Auswahl.** Wer zappelnde Keywords umstellt, sieht auch ohne Wirkung eine Verbesserung (Rückkehr zum Mittel). Sauber ist nur eine vorab festgelegte Hälfte, etwa `serp_keyword_id` gerade, für vier Wochen.

**Mindestmenge:** A1a nennt `minSamples = 400`, darunter ist das Ergebnis `undecidable`. Für einen Rückgang von 3 % auf 1 % braucht es etwa 800 Tripel je Gruppe (80 % Trennschärfe, 5 %). Bei wenigen täglichen Einheiten dauert das Monate, Kennzahl 1 liefert früher ein Bild.

**Annahme, unverifiziert:** Ob 20 Minuten Abstand die Fehlerquote beeinflussen, ist ungeprüft. Auswertbar wird das über den tatsächlichen Abstand `crawled_at` von Abfrage 2 minus Abfrage 1, in Stufen unter 15, 15 bis 25, 25 bis 45, über 45 Minuten, jeweils mit Abweichungsquote und Wilson-Intervall. Die Queue-Laufzeit streut den Abstand von selbst, ist aber mit der Tageszeit vermengt. Für eine echte Prüfung `BE_SURE_GAP_MS` zeitweise ändern.

### 3.12 Randfälle

| Fall                                              | Verhalten                                                                                                                                                     |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Abfrage 2 oder 3 scheitert                        | Platz verbraucht, Regel 8 oder 12                                                                                                                             |
| Abfrage kommt nie an                              | Frist, Regel 13, Task-Zeile geschlossen, spätes Ergebnis nach Regel 15                                                                                        |
| Queue langsamer als 20 Minuten                    | Abfrage 2 geht trotzdem los. Reicht die Zeit nicht: Abschluss mit Vorhandenem, `unresolved` oder `single`, `stop_reason = deadline`                           |
| Neustart des Workers                              | Zustand in Postgres. Nach dem Neustart holt der Takt fällige Ketten nach                                                                                      |
| Absturz zwischen Senden und Speichern der Task-Id | Abfrage bleibt `pending`, wird nicht erneut gesendet, das Postback findet sie über den Tag                                                                    |
| HTTP-Fehler beim Senden                           | Status `failed`, Platz verbraucht, kein Neuversuch durch BullMQ                                                                                               |
| Keyword pausiert oder auf fire & forget           | Regel 14, bereits Gesendetes wird noch verwertet                                                                                                              |
| Keyword oder Einheit gelöscht                     | Cascade, Regel 16                                                                                                                                             |
| Zwei Projekte, unterschiedlicher Modus            | „be sure“ gewinnt, beide bekommen das Ergebnis, die Einigung prüft beide Domains                                                                              |
| Tageswechsel UTC                                  | `date` bleibt Tag von Abfrage 1, Payload-Datum zählt nicht. Die nächste Kette ist unabhängig                                                                  |
| Keyword tagsüber neu                              | startet `once`, einfache Messung. Ist die Einheit schon `be_sure` und heute ohne Kette oder Messzeile: Kette. Besteht schon eine Kette: keine weitere Abfrage |
| Umstellen auf „be sure“                           | wirkt ab der nächsten fälligen Messung, keine Sofortmessung                                                                                                   |
| Abfrage 2 ohne Domain, Abfrage 1 mit              | Abstand groß, Abfrage 3 entscheidet. Bei 5, `null`, 5 gilt 5. Bei 5, `null`, `null` gilt `null`                                                               |
| Gleiche Position zweimal                          | einig, frühere Abfrage                                                                                                                                        |
| `null` an der Tiefengrenze                        | 20 und `null` sind einig (Abstand 1), bessere Position 20                                                                                                     |
| 5, `null`, 12                                     | kein Paar, Median 12                                                                                                                                          |
| Nur `null` in beiden                              | einig, Domain nicht gerankt                                                                                                                                   |

### 3.13 Schichten

`enqueue`, `import`, Takt und Finalisierung liegen in `server/services/serp/` und rufen Repositories. Neu sind `serp-measurement-chain.repo.ts` und `serp-measurement-query.repo.ts` (eine Datei je Tabelle). Der Prozessor `server/workers/processors/serp-measure-chain.ts` ist ein reiner Adapter. Die Queue kommt wie in `planRetry` per dynamischem Import. Transaktionen öffnet das Repository. Neue Routen rufen genau einen Service. Keine neue Wurzel unter `server/`.

### 3.14 Abweichungen vom ersten Entwurf (Stand Umsetzung)

- `decideChainStep` beendet eine Kette auch vor der Frist mit `stop_reason = deadline`, wenn der Sendeschluss vorbei und nichts mehr offen ist. Warten brächte nichts.
- HTTP-Fehler beim Senden von Abfrage 1 verbrauchen wie bei Abfrage 2 und 3 einen Platz, die Kette läuft weiter. `not_started` gilt nur, wenn der Anbieter die Abfrage 1 ohne Task-Id annimmt.
- Der Takt liegt in `server/services/serp/measure-chain-tick.ts`, damit `measure-chain.ts` und `import.ts` sich nicht gegenseitig importieren.
- `skippedChain` steht nur dann im Rückgabewert von `enqueueSerpTasks`, wenn er größer als null ist. Der Vertrag des einfachen Pfads bleibt so unverändert.
- Die Takt-Queue `serp-measure-chain` hat **2 Versuche** statt 1. Der bestehende Policy-Test verlangt mindestens 2, und ein wiederholter Takt ist idempotent (die Zustandsübergänge laufen unter Sperre, das Kostenevent nur bei `received_at IS NULL`). Die Zahl der Queues in `queues.test.ts` steht dadurch auf 20.
- Neue Konstante `BE_SURE_TICK_SLACK_MS` (60 Sekunden), damit eine leichte Verspätung des Takts die Abholrate nicht halbiert.
- Das Kostenevent wird **nach** dem Commit geschrieben, nicht in derselben Transaktion (das Audit nutzt eine eigene Verbindung und Redis). Ein Absturz genau dazwischen verliert ein Event, zählt aber nie doppelt.
- Sweep 3 (Aufgeben) schreibt für Kettenabfragen keine Tageszeile. Die Kette schließt selbst.
- Zusätzlicher Locale-Schlüssel `measureMode.filter.chip`.
- Die Stufe „Admin-Feld und Auswertungsskript“ ist nicht umgesetzt, `scripts/serp-quality-report.mjs` bleibt unverändert.
- **Offene Entscheidung (Review-Auflage A3):** Stürzt der Worker im Fenster eines Enqueue-Batches ab, bleibt je Einheit eine `failed`-Tageszeile zurück, wo der einfache Pfad nichts geschrieben hätte. Zu entscheiden: akzeptieren oder absichern.
- **Vor dem Scharfschalten (Review-Auflage A1):** Die P90-Laufzeit der DataForSEO-Ergebnisse (Abschnitt 2.5) messen. Liegt sie über ca. 40 Minuten, schneidet die 2-Stunden-Grenze die dritte Abfrage regelmäßig ab.

## 4. Texte und i18n

Neuer Namensraum `measureMode` in `i18n/locales/de.ts` und `en.ts`. Die Modusnamen bleiben in beiden Sprachen gleich. Zahlen kommen als Platzhalter aus den Konstanten.

| Schlüssel        | de                                                                                                                                                                                                                                        | en                                                                                                                                                                                                          |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `label`          | Messmodus                                                                                                                                                                                                                                 | Measurement mode                                                                                                                                                                                            |
| `labels.once`    | fire & forget                                                                                                                                                                                                                             | fire & forget                                                                                                                                                                                               |
| `labels.be_sure` | be sure                                                                                                                                                                                                                                   | be sure                                                                                                                                                                                                     |
| `help.once`      | Eine Abfrage je Messung. Leere oder unvollständige Antworten werden automatisch wiederholt.                                                                                                                                               | One query per measurement. Empty or incomplete answers are retried automatically.                                                                                                                           |
| `help.be_sure`   | Zwei Abfragen im Abstand von {gapMinutes} Minuten, bei Abweichung eine dritte. Gespeichert wird der bestätigte Wert. Kostet üblich das Doppelte, höchstens das Dreifache. Der neue Wert kann bis zu {maxHours} Stunden später erscheinen. | Two queries {gapMinutes} minutes apart, a third one if they differ. The confirmed value is stored. Usually costs twice as much, at most three times. The new value can appear up to {maxHours} hours later. |
| `bulk.set`       | Messmodus setzen                                                                                                                                                                                                                          | Set measurement mode                                                                                                                                                                                        |
| `bulk.option`    | {label} · üblich {amount}/Monat                                                                                                                                                                                                           | {label} · typically {amount}/month                                                                                                                                                                          |
| `filter.all`     | Alle Messmodi                                                                                                                                                                                                                             | All measurement modes                                                                                                                                                                                       |
| `dialogNote`     | Neue Keywords starten mit fire & forget. Umstellen geht danach in der Keyword-Liste.                                                                                                                                                      | New keywords start with fire & forget. You can switch in the keyword list afterwards.                                                                                                                       |

## 5. Tests

**Unit** (`shared/utils/__tests__/serp-measure-chain.test.ts`, `serp-measure-mode.test.ts`): Übereinstimmung an den Grenzen 2 und 3, `null`-Regel, Median, Paarwahl mit mehreren Domains, jede Zeile der Tabelle 3.5, Sendeschluss, Frist, Obergrenze 3, Regel 14. `usdRangeForMode`: `once` gleich `usdRange`. `enqueue`-Aufteilung (Regeln 1 bis 3), Weiche in `importSerpResult` (keine Schreibzugriffe auf Messung vor dem Abschluss), Teilung von `announceMeasurement`, Bulk-Route, Cron-Eintrag.

**UI** (Muster `app/components/app/KeywordBulkActionBar.test.ts`, `KeywordTrackingPanel.test.ts`, `app/pages/project-serp-keywords-management.test.ts`): Select und Event, üblicher Betrag in der Option, Filter springt nach Bulk-Schreiben.

**i18n:** `i18n/__tests__/measure-mode-namespace.test.ts` nach `cost-estimate-namespace.test.ts`, gleiche Schlüssel und Platzhalter, dazu `locale-parity.test.ts`.

**Integration (`*.itest.ts`, ungelaufen):** Kette bis `agreed`, Kette bis `median`, Frist mit offener Abfrage, doppelte Zustellung mit Prüfung der Zahl der `serp-fetch`-Events (B1), spätes Ergebnis, Cascade, Sweep 3 ohne Tageszeile (B3), unveränderte Charakterisierungs-Snapshots außer dem neuen DTO-Feld (`tracked-keywords/__tests__/__snapshots__/*`).

**Nur manuell:** Verhalten gegen echtes DataForSEO, Laufzeit eines Takts mit vielen goto-Links.

## 6. Akzeptanzkriterien

1. Bestandszeilen von `tracked_keywords` haben nach der Migration `measure_mode = 'once'`, ohne Backfill anderer Tabellen.
2. Für eine Einheit ohne aktives „be sure“ entstehen keine Zeilen in den neuen Tabellen, die Tests des einfachen Pfads bleiben unverändert grün.
3. Vor Abschluss einer Kette gibt es für deren Tag keine Zeile in `serp_rankings` und `serp_measurements`, die aus dieser Kette stammt (Test).
4. Abschluss schreibt Ranking, Messung, `last_measured_at`, Kettenzustand in einer Transaktion (Test mit erzwungenem Fehler: nichts geschrieben).
5. Eine Kette sendet nie mehr als 3 Abfragen (Test auf `decideChainStep`).
6. 5, 6 ergibt 5 nach zwei Abfragen. 5, 11, 5 ergibt 5. 5, 11, 7 ergibt 5 (Paar 5/7, bessere Position). 5, 11, 20 ergibt 11 (Median). 5, `null`, 12 ergibt 12.
7. Bei mehreren Domains entspricht die Messung einer tatsächlich gesendeten Abfrage, `final_seq` zeigt darauf.
8. Spätestens 120 Minuten nach Start und bei laufendem Worker ist jede Kette `finalized` (Test mit gestellter Uhr).
9. Offene Task-Zeilen einer beendeten Kette blockieren den nächsten Enqueue nicht.
10. Ein Abfrageergebnis nach Abschluss ändert Ranking und Messung nicht.
11. Jede Abfrage erzeugt ein `serp-fetch`-Event mit `cost`, auch bei doppelter oder dreifacher Zustellung (Postback, Takt, Sweep) genau einmal (B1). Projekt-Events gibt es je Kette nur einmal.
12. `planRetry` und `shouldRecheckMiss` laufen für Abfragen einer Kette nicht.
13. Sendet der Worker nach Neustart, entsteht keine doppelte Abfrage derselben `seq`.
14. Die Schätzung liefert für `once` dieselben Werte wie vorher, für `be_sure` ×2 üblich und ×3 höchstens.
15. Die API liefert nie den aufgelösten Modus, nur den eigenen.
16. `npx eslint .`, Typecheck und Paritätstest sind grün.
17. Jede gesendete Kettenabfrage hat eine `serp_task_log`-Zeile (B3).
18. Sweep 3 schreibt für eine Kettenabfrage keine `failed`-Zeile, Sweep 2 ändert eine bereits eingetroffene Abfrage nicht und erzeugt kein zweites Kostenevent (B3).

## 7. Risiken, offene Fragen, Nicht-Umgesetztes

**Risiken.** Die 2-Stunden-Grenze kann bei langsamer Queue die dritte Abfrage regelmäßig abschneiden (2.5). Die Einigung über alle Domains löst bei geteilten Einheiten öfter eine dritte Abfrage aus. Ein Takt mit vielen goto-Links braucht etwa eine Minute je Ergebnis und kann länger als 5 Minuten laufen. `single` bietet nur den Schutz einer einzelnen Abfrage, auch beim Alert `lost`. „Typisch ×2“ ist eine Annahme, bis `outcome` Daten liefert.

**Vom Auftraggeber entschieden.** Einigung über alle aktiven Domains der Einheit. Obergrenze 3 Abfragen je Kette einschließlich technischer Fehlschläge. Bei abgelaufener Frist ohne Einigung (zwei Abfragen) zählt die bessere Position. Median bei drei Abfragen ohne Einigung. Die Hälfte-Umstellung ist keine Umsetzungsaufgabe. Pausieren-Problem und Alert-Frische werden in A1b nicht behoben.

**Offene Frage an den Eigentümer.** Zwei Nicht-Treffer gelten als einig (3.12: 5, `null`, `null` ergibt `null`). Damit überschreibt die Einigung einen echten Treffer aus Abfrage 1, also genau das Muster, gegen das „be sure“ antritt. Soll ein Paar aus zwei `null` nur gelten, wenn keine Abfrage einen Treffer hatte?

**Folgemaßnahmen, nicht in A1b:** MCP-Schreibwerkzeuge (A6), Kostenumlage (A2b), Gruppen-Standard und Massenaktion auf der Gruppenseite, Modus-Vorschlag aus der Zackenrate, Frische-Prüfung der Alerts, Aufbewahrung für `serp_measurement_queries`, Goto-Import als eigene Queue.

## 8. Berührte Dateien und Aufwand

**Neu:** `shared/utils/serp-measure-mode.ts`, `shared/utils/serp-measure-chain.ts`, `server/repositories/serp-measurement-chain.repo.ts`, `server/repositories/serp-measurement-query.repo.ts`, `server/services/serp/measure-chain.ts`, `server/workers/processors/serp-measure-chain.ts`, `server/db/migrations/postgres/0039_serp_measure_mode.sql`, `server/api/projects/[cuid]/tracked-keywords/bulk-measure-mode.post.ts`, Tests.

**Geändert:** `server/db/schema.postgres.ts`, `server/db/migrations/postgres/meta/_journal.json`, `server/services/serp/enqueue.ts`, `import.ts`, `measurement.ts`, `writes.ts`, `list.ts`, `detail.ts`, `cost-estimate.ts`, `server/repositories/serp-measurement.repo.ts`, `serp-task-log.repo.ts`, `tracked-keyword.repo.ts`, `server/workers/queues.ts`, `server/workers/index.ts`, `server/workers/lib/cron-scheduler.ts`, `server/workers/lib/serp/dataforseo.ts`, `server/services/admin/mcp-serp-measurements.ts`, `server/api/projects/[cuid]/tracked-keywords/[id].patch.ts`, `shared/types/serp-rankings.ts`, `shared/utils/serp-cost-estimate.ts`, `app/components/app/KeywordBulkActionBar.vue`, `KeywordTrackingPanel.vue`, `TrackKeywordDialog.vue`, `app/pages/project/[project]/serp-tracking/keywords/index.vue`, `i18n/locales/de.ts`, `en.ts`, `server/test/harness.ts`, `scripts/lib/serp-quality-queries.mjs`, `serp-quality-metrics.mjs`, `serp-quality-render.mjs`.

| Stufe | Inhalt                                                                                                                                                     | PT    |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| 0     | Spec-Korrekturen, Fragen klären. Die Laufzeit-Abfrage aus 2.5 ist **nicht gelaufen** (keine Datenbank in der Umsetzung) und bleibt vor dem Ausrollen offen | 0,25  |
| 1     | Reine Logik, Konstanten, Migration, Repositories, Modus-Spalte                                                                                             | 1,5   |
| 2     | Kette im Worker: Aufteilung, Weiche, Takt, Abschluss, Audit-Teilung, Integrationstests                                                                     | 3     |
| 3     | API, UI, i18n, Kostenschätzung                                                                                                                             | 1,5   |
| 4     | Admin-Feld, A1a-Abschnitt                                                                                                                                  | 0,75  |
|       | **Summe**                                                                                                                                                  | **7** |

Der Plan nannte 3 bis 5 PT. Mehr wird es durch die Weiche über alle Lieferwege, die Teilung der Audit-Events und die Testfälle der Zustandsmaschine. **B2: Ausgeliefert wird, wenn Stufe 3 steht.** Die Stufen 0 bis 3 liegen in einem Branch, eine Stufe je Commit, jeder Commit für sich konsistent. Einzeln ausgeliefert wäre Stufe 2 nicht abnehmbar, weil niemand `be_sure` setzen könnte. Darum gibt es ab Stufe 2 einen Service-Pfad (`updateTrackedKeyword`, `bulkUpdateTrackedKeywordMeasureMode`), über den die Integrationstests die Kette ohne UI treiben. Stufe 4 ist Folgearbeit.
