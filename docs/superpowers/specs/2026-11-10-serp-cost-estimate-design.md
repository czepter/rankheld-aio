# Kostenschätzung vor DataForSEO-Läufen (A2)

**Datum:** 2026-11-10 · **Stand Code:** `068cdf2` · **Slug:** serp-cost-estimate

**Umsetzungsstand.** Nur **Stufe 1** ist umgesetzt. Stufe 2 (Migration `serp_task_log.cost_usd`, Umlage der Ist-Kosten) ist entschieden **nicht Teil von A2** und bleibt hier als Entwurf stehen. Admin-only Ist-Kosten entfallen damit; die Schätzungen sehen alle Projektbesitzer.

## 1. Ziel und Nicht-Ziele

**Ziel.** Jede kostenwirksame Keyword-Aktion zeigt vorab einen Betrag, jedes Projekt eine Monatsprognose. Preise stehen an einer Stelle. Stufe 1 (Schätzung) kommt ohne Migration aus und ist allein auslieferbar. Stufe 2 (Entwurf, nicht umgesetzt) würde Ist-Kosten je Projekt in der Admin-Konsole sichtbar machen.

**Nicht-Ziele.** Kein Guthaben-Reservieren, kein Tageslimit und keine Bestätigungsschwelle (A3). Keine Änderung an Mess-Takt, Tiefe oder Retries. Keine Kostenanzeige für den manuellen Admin-Lauf `serp-enqueue-manual`.

## 2. Ist-Zustand

**Wie ein Task entsteht**

- Ein Task je technischer Einheit, feste Tiefe: `server/services/serp/enqueue.ts:91-98`, Tiefe aus `DATAFORSEO_SERP_DEPTH`, Default 20 (`constants.ts:57-58`, in Web und Worker gesetzt: `docker-compose.yml:110,145`).
- Gesendet wird `task_post` mit `depth`, ohne `priority` und ohne `max_crawl_pages`, also Standard-Queue, normale Priorität (`server/workers/lib/serp/dataforseo.ts:31,662-678`).
- **Jedes Gerät ist eine eigene Einheit** und damit ein eigener Task: Unique-Index über Keyword, Ort, Sprache, Gerät (`schema.postgres.ts:1317-1322`). Der Dialog schickt genau ein Gerät (`TrackKeywordDialog.vue:16,62`).
- Takt: `high` an jedem Cron-Lauf, `medium` 7 Tage, `low` 30 Tage (`shared/utils/serp-fetch-frequency.ts:21-24,49-62`), Cron 04:00 UTC (`cron-scheduler.ts:16`). Die Einheit läuft im schnellsten Takt aller aktiven Projekte (`schema.postgres.ts:1306-1309`).
- Retries: höchstens 2 weitere Tasks je Einheit und Tag, auch für den Miss-Recheck (`measurement.ts:140-146`, `import.ts:232-238`, `constants.ts:61-64`). Maximal also **3 Tasks je Messtag**.

**Kostenwirksame Aktionen**

- **Hinzufügen:** sofortige Erstmessung und Volumen-Job (`tracked-keywords/index.post.ts:60-61`). `serpKeywordIds` enthält jede neu verfolgte Zeile, auch wenn die Einheit schon existiert (`keyword-units.ts:156-158`). Explizite IDs umgehen die Fälligkeit (`enqueue.ts:47-56`), nur offene Tasks werden übersprungen (`enqueue.ts:79-82`). Bereits im Projekt verfolgte Keywords kosten nichts. Der Aufruf nimmt höchstens 500 Keywords (`index.post.ts:26`).
- **Massenaktionen:** `bulk-frequency` und `bulk-active` lösen keinen Task aus, nur die Monatsprognose ändert sich. Die Leiste feuert beim Auswählen sofort, ohne Bestätigung (`KeywordBulkActionBar.vue:38-43`). Obergrenze 200 IDs (`writes.ts:120`). Gruppe und Zielseite sind kostenneutral.

**Suchvolumen gehört in die Prognose**

- `search_volume/task_post`, je Ort und Sprache ein Task mit bis zu 1000 Keywords (Gruppierung in `buildVolumeTaskPostBody`, `dataforseo.ts:685-692`; `serp-volume-enqueue.ts:8` ist nur der Kommentar zum Monats-Guard). Abgerechnet wird je Task, unabhängig von der Keyword-Zahl.
- Cron 06:00 UTC (`cron-scheduler.ts:17`) mit Monats-Guard (`serp-keyword.repo.ts:151-183`), dazu ein eigener Job je Hinzufügen. **Bei einem einzelnen Keyword ist der Volumen-Task rund 50-mal teurer als die SERP-Messung** (0,06 $ gegen 0,0012 $).

**Wo `cost` heute verloren geht**

Die API liefert je Task ein `cost`-Feld („cost of the task, USD“, Doku `task_post`). Der Pfad: `dataforseo.ts:392` → `import.ts:297-301` → `measurement.ts:186` → `worker_task_events.summary.cost`. Daraus entstehen Tagessumme und Kosten je Einheit über 90 Tage (`admin/dataforseo.ts:30,66-104`). Je Projekt gibt es nichts, Lücken:

| #   | Lücke                                                                                                                                   | Beleg                                                                           |
| --- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| a   | `cost` aus der `task_post`-Antwort wird verworfen. Aufgegebene Tasks erscheinen nie in den Kosten, obwohl beim Setzen abgerechnet wird. | `dataforseo.ts:722-732`, `measurement.ts:297-325`                               |
| b   | Terminale Fehler schreiben `cost: null`.                                                                                                | `measurement.ts:290`                                                            |
| c   | Jeder `importSerpResult`-Aufruf schreibt ein neues Event, auch bei erneuter Zustellung oder Recovery. Das zählt doppelt.                | `import.ts:297`, `import.ts:417`                                                |
| d   | Fehlendes Feld wird zu `0`, nicht erkennbar.                                                                                            | `dataforseo.ts:392`                                                             |
| e   | Volumen-Kosten fehlen ganz. Die Konsole zeigt nur `serp-fetch`, der Monatswert ist also zu niedrig.                                     | `dataforseo.ts:526-570`, `import.ts:368-375`, `worker-task-event.repo.ts:73-88` |

`serp_task_log` hat keine Kostenspalte, `serp_keyword_id` ist NOT NULL und kann Volumen-Tasks daher nicht tragen, die Tabelle ist keine Hypertable (`schema.postgres.ts:1336-1356`, Migration `0030`). Für `worker_task_events` habe ich keine Löschroutine und keine Retention-Policy gefunden.

**Preise (abgerufen 2026-11-10)**

| Posten                               | Preis                                               | Quelle                                                                                                                                                                                 |
| ------------------------------------ | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SERP Standard, normal, je Seite à 10 | 0,0006 $                                            | [Preisseite Google Organic](https://dataforseo.com/pricing/serp/google-organic-serp-api)                                                                                               |
| Jede weitere Seite                   | **voller Grundpreis**, Tiefe auf Zehner aufgerundet | Preisseite: „+1 base price per each additional 10 results“. [FAQ](https://dataforseo.com/help-center/serp-api-pricing-depth-update-faq), „Updated 29.10.2026“: „10 × $0.0006 = $0.006“ |
| Suchoperatoren                       | ×5                                                  | Preisseite: „x5 base price per operator used“. [Doku](https://docs.dataforseo.com/v3/serp/google/organic/task_post/): „charge per task will be multiplied by 5“                        |
| Suchvolumen Standard, je Task        | 0,06 $                                              | [Preisseite Google Ads](https://dataforseo.com/pricing/keywords-data/google-ads)                                                                                                       |
| Gerät                                | kein Aufschlag                                      | Preisseite (FAQ „Do any other parameters…“)                                                                                                                                            |

Der OpenSEO-Wert 0,00045 $ je Folgeseite stimmt mit der aktuellen Preisliste **nicht** überein und wird nicht übernommen. Nicht zurückgegebene Seiten werden erstattet (FAQ), die Schätzung ist also eine Obergrenze je Task.

**Nicht verifiziert** (kein DataForSEO-Zugang, `AGENT_DATABASE_URL` in dieser Sitzung nicht gesetzt, also keine echten Task-Daten gelesen): der echte `cost`-Wert eines Tiefe-20-Tasks, ob `cost` in `task_get` nach einer Erstattung sinkt, und die Wirkung mehrerer Operatoren in einem Keyword (Preisseite und Doku unterscheiden sich).

## 3. Entwurf

### Stufe 1: Schätzung (keine Migration, kein Worker, kein Repository geändert)

**Schichtentreue.** Reine Rechnung und Preise in `shared/`, Datenzugriff und Serverkonfiguration im Service, Routen nur als Adapter. Die Schätzung lebt damit im Service und nicht im Adapter. Der Service nutzt die vorhandenen `trackedKeywordRepo.listByProject` und `serpKeywordRepo.findByIds`, ohne `#server/db` oder `drizzle-orm`.

**`shared/utils/serp-cost-prices.ts`** ist die einzige Preisstelle (Quellen und Abrufdatum im Dateikommentar): `SERP_PAGE_USD = 0.0006`, `SERP_RESULTS_PER_PAGE = 10`, `SERP_OPERATOR_MULTIPLIER = 5`, `VOLUME_TASK_USD = 0.06`, `VOLUME_KEYWORDS_PER_TASK = 1000`, `SERP_COST_PRICES_AS_OF = "2026-11-10"`.

**`shared/utils/serp-cost-estimate.ts`** (rein, ohne `process.env`, Tiefe und Retries als Parameter):

- `serpPagesForDepth(depth)` = `ceil(depth / 10)`.
- `SERP_OPERATORS`: benannte Liste der **14** Operatoren der Preisseite (`site`, `inurl`, `intitle`, `intext`, `filetype`, `link`, `define`, `id`, `info`, `inanchor`, `allinurl`, `allintitle`, `allintext`, `allinanchor`; die Spec sprach zuvor von 15, die Review zählt 14). `hasSerpOperator(keyword)` erkennt `<operator>:` am Tokenanfang, direkt gefolgt von einem Nicht-Leerzeichen, damit Alltagstext wie „define: x“ oder „valid:ation“ nicht trifft; `countSerpOperatorKeywords` zählt Keywords, nicht Operatoren.
- `serpTaskUsd({ depth, hasOperator })` = Seiten × 0,0006 × (`hasOperator ? 5 : 1`). **Flacher Faktor 5**, unabhängig von der Zahl der Operatoren im Keyword (Review-Auflage 1). Die Wirkung mehrerer Operatoren ist öffentlich nicht eindeutig beschrieben (Preisseite „per operator used“, Doku „multiplied by 5“); das ist als **nicht verifiziert** am Konstantenkommentar und im Test gekennzeichnet.
- `FREQUENCY_INTERVAL_DAYS = { low: 30, medium: 7, high: 1 }`, `measurementsPerMonth(f)` = 30,4375 / Intervall.
- `volumeTaskCount(units)`: je Ort und Sprache `ceil(n / 1000)`.
- `formatUsdEstimate(value, locale)`: unter 0,01 $ vier Nachkommastellen, sonst zwei.

**Rechnung.** Monat = Σ je Keyword und Gerät: `measurementsPerMonth × serpTaskUsd × Lesungen`. Jeder Betrag erscheint als `{ typicalUsd, worstCaseUsd }` (`UsdRange`) mit 1 bzw. `1 + SERP_MEASUREMENT_MAX_RETRIES` Lesungen. In der UI steht der Worst Case vorn, der übliche Wert daneben.

**Geteilte Einheiten.** Die Schätzung ignoriert andere Projekte und rechnet mit dem **eigenen** Takt des Projekts. Eine Grenzkosten-Rechnung würde verraten, dass ein fremdes Projekt dasselbe Keyword verfolgt.

**`server/services/serp/cost-estimate.ts`**: `estimateAddKeywords`, `estimateBulkKeywords`, `getProjectMonthlyForecast`.

- `add`: normalisiert und dedupliziert wie `createTrackedKeywords`, zieht bereits verfolgte Einheiten ab (Vergleich über `serpKeywordUnitKey`). Einmalig = neue Keywords × `serpTaskUsd` × Lesungen + 1 Volumen-Task. Dieser ist eine pauschale Obergrenze und entfällt real, wenn alle Keywords schon einen Monatswert haben.
- `bulk`: nur IDs des eigenen Projekts. Liefert aktuellen Monatswert, Monatswert je Takt, Delta für Reaktivieren und Ersparnis beim Pausieren.
- Prognose: alle aktiven Tracking-Zeilen plus `volumeTaskCount × 0,06` je Monat (ein Refresh je Monat).

**API** (Muster wie `bulk-frequency.post.ts`, `auth` plus `requireOwnedProject`, Limits 500 Keywords / 200 IDs, sonst 400):

- `POST /api/projects/[cuid]/serp-cost-estimate` (`server/api/projects/[cuid]/serp-cost-estimate.post.ts`; das Muster `bulk-frequency.post.ts` liegt unter `…/[cuid]/tracked-keywords/`, die neue Route direkt unter `[cuid]/`), Body `{ action: "add", keywords, device, fetchFrequency, locationCode?, languageCode? }` oder `{ action: "bulk", ids }`.
- `GET /api/projects/[cuid]/serp-cost-estimate` (`serp-cost-estimate.get.ts`): Monatsprognose.
- Antworten enthalten `depth`, `pagesPerTask`, `pricesAsOf`. `add`: `newKeywords`, `alreadyTracked`, `operatorKeywords`, `oneTime`, `monthly`. `bulk`: `matched`, `current` (zugleich die Ersparnis beim Pausieren), `byFrequency`, `reactivate`. `GET`: `keywords`, `serp`, `volumeUsd`, `total`. Typen in `shared/utils/serp-cost-estimate.ts`.

**UI**

- `app/composables/useSerpCostEstimate.ts`: `useSerpCostEstimate` (POST mit 300 ms Debounce, die jeweils neueste Antwort gewinnt, Fehler setzen nur `failed`) und `useSerpCostForecast` (GET, clientseitig und lazy, Cache-Schlüssel `serpCostForecastKey`).
- `TrackKeywordDialog.vue`: Block über den Buttons, sobald Keywords eingegeben sind. Ein Fehler zeigt „Schätzung nicht verfügbar“ und **blockiert das Absenden nicht**.
- `KeywordBulkActionBar.vue`: neue Prop `estimate`. Takt-Optionen tragen den Monatsbetrag im Text, denn die Auswahl löst sofort aus. Darunter eine Zeile mit aktuellem Wert, Reaktivieren und Pausieren. `keywords/index.vue` lädt die Schätzung bei geänderter Auswahl.
- `app/components/app/SerpCostForecast.vue`: eine Zeile am Anfang von `<template v-else>` in `serp-tracking/index.vue:541`, Aktualisierung nach `@tracked` über `refreshNuxtData`.

### Stufe 2: Ist-Kosten (mit Migration)

**Datenmodell.** `serp_task_log.cost_usd doublePrecision NULL`, kein Backfill. Eine Spalte ist nötig, weil nur die eindeutige `provider_task_id` Doppelzählung verhindert und auch nie gelieferte Tasks erfasst (Lücken a, b, c). Erzeugen ohne DB-Verbindung; `drizzle.config.ts` verlangt die Variable beim Laden, daher ein Platzhalter:
`DATABASE_URL=postgres://generate-only/none pnpm exec drizzle-kit generate --name serp_task_log_cost` (ergibt `0039_serp_task_log_cost.sql`).

**Schreiben**

- `provider.enqueue` liefert zusätzlich `cost` (`dataforseo.ts`, `provider.ts`); `enqueue.ts` schreibt ihn beim Insert.
- `recordMeasuredResult` und `recordFailedResult` reichen `costUsd` an `markRetrieved` weiter. Das **überschreibt** nur bei einem Wert ungleich null.
- `SerpResult.cost` wird `number | null` (Lücke d).
- `importVolumeResult` schreibt `cost` und `providerTaskId` in `summary`, gelesen mit Dedup je `providerTaskId` (Lücke e). Volumen bleibt kontoweit, ein Batch lässt sich keinem Projekt zuordnen.

**Umlage auf Projekte.** Gleichmäßig: Kosten einer Einheit geteilt durch die Zahl der Projekte, die sie **aktuell aktiv** verfolgen. Das Ergebnis summiert sich exakt auf die Gesamtkosten. Einheiten ohne aktiven Tracker laufen unter „Nicht zugeordnet“. Tracking-Historie gibt es nicht, ein Projekt, das ein Keyword aufgibt, verliert also auch rückwirkend seinen Anteil. Das wird in der UI benannt. Eine Gewichtung nach Takt wäre schwerer zu erklären und brächte bei den erwarteten Überschneidungen wenig.

**Lesen.** `serp-task-log.repo.ts: sumCostByUnitSince`, `tracked-keyword.repo.ts: listActiveProjectMemberships`, `worker-task-event.repo.ts: listSearchVolumeSummariesSince`. Service `server/services/serp/cost-actuals.ts` mit der reinen Funktion `allocateUnitCostsToProjects`. Route `server/api/admin/dataforseo/project-costs.get.ts` mit `requireAdmin`, Fenster `DATAFORSEO_COST_LOOKBACK_DAYS`. `admin/dataforseo.vue`: Tabelle Projekt, Kosten, Einheiten, Zeile „Nicht zugeordnet“, Karte „Suchvolumen“, Hinweis „Erfasst seit“. Die Ist-Kosten sind nur für Admins sichtbar.

## 4. Texte und i18n

Neuer Top-Level-Namensraum `costEstimate` in `i18n/locales/de.ts` und `en.ts`. Die Locale-Dateien sind `.ts`, nicht `.json` wie im Brief.

| Schlüssel                      | de                                                       | en                                                             |
| ------------------------------ | -------------------------------------------------------- | -------------------------------------------------------------- |
| `costEstimate.oneTime`         | Einmalig jetzt: höchstens {worst} (üblich {typical})     | One-time now: up to {worst} (typically {typical})              |
| `costEstimate.monthly`         | Danach pro Monat: höchstens {worst} (üblich {typical})   | Then per month: up to {worst} (typically {typical})            |
| `costEstimate.alreadyTracked`  | {new} neu, {tracked} bereits verfolgt                    | {new} new, {tracked} already tracked                           |
| `costEstimate.operatorNote`    | {count} Keywords mit Suchoperator kosten das Fünffache   | {count} keywords with search operators cost five times as much |
| `costEstimate.unavailable`     | Schätzung nicht verfügbar                                | Estimate unavailable                                           |
| `costEstimate.forecast`        | Prognose pro Monat: höchstens {worst} (üblich {typical}) | Monthly forecast: up to {worst} (typically {typical})          |
| `costEstimate.forecastDetail`  | {keywords} Keywords, Tiefe {depth}, Preise vom {date}    | {keywords} keywords, depth {depth}, prices as of {date}        |
| `costEstimate.frequencyOption` | {label} · höchstens {amount}/Monat                       | {label} · up to {amount}/month                                 |
| `costEstimate.bulkCurrent`     | Aktuell höchstens {amount}/Monat                         | Currently up to {amount}/month                                 |
| `costEstimate.bulkReactivate`  | Reaktivieren: +{amount}/Monat                            | Reactivate: +{amount}/month                                    |
| `costEstimate.bulkPause`       | Pausieren spart {amount}/Monat                           | Pausing saves {amount}/month                                   |

Stufe 2: `costEstimate.admin.{title, project, cost, units, unassigned, volume, since, allocationNote}`, wobei `allocationNote` lautet: „Gleichmäßig auf die aktuell verfolgenden Projekte verteilt“ / „Split evenly across the projects currently tracking“.

## 5. Tests

**Unit (Stufe 1).** `shared/utils/__tests__/serp-cost-estimate.test.ts` (Rechnung, Operatoren, Format, plus ein Test, der `FREQUENCY_INTERVAL_DAYS` gegen `isSerpKeywordDue` festnagelt); `server/services/serp/__tests__/cost-estimate.test.ts` mit gemockten Repositories; (Komponententests für Dialog und Leiste entfallen: das Repo hat keine Komponententest-Infrastruktur, `@vue/test-utils` und eine DOM-Umgebung fehlen; beides bleibt manuell.) `i18n/__tests__/cost-estimate-namespace.test.ts`, weil `locale-parity.test.ts` nur einzelne Namensräume abdeckt.

**Unit (Stufe 2).** `allocateUnitCostsToProjects`; `cost` im Provider-Parsing; Volumen-Dedup; Anpassung von `cost-audit.test.ts`.

**Integration (ungelaufen, Postgres läuft nicht).** `serp-cost-estimate.post.itest.ts` (Eigentum, Dedup gegen Bestand); `serp-task-log.repo.itest.ts` (Kosten beim Insert, doppelter Import, null überschreibt nicht).

**Nur manuell.** Betrag im echten Dialog; Vergleich eines echten `summary.cost` mit der Rechnung (bei Tiefe 20 erwartet 0,0012 $).

## 6. Akzeptanzkriterien

Stufe 1:

1. `serpTaskUsd` ergibt bei Tiefe 15 und 20 je 0,0012 $, bei 21 0,0018 $, bei 100 0,006 $, mit Operator bei Tiefe 20 0,006 $, auch bei mehreren Operatoren im Keyword (flacher Faktor 5).
2. 100 Keywords, `medium`, Tiefe 20, 2 Retries: Monat üblich 0,5218 $, Worst Case 1,5654 $ (± 0,0001).
3. `POST … action=add` mit einem neuen Keyword liefert einmalig üblich 0,0612 $ und Worst Case 0,0636 $.
4. Ein bereits verfolgtes Keyword zählt unter `alreadyTracked` und nicht in den Betrag.
5. IDs eines fremden Projekts ändern das Ergebnis von `action=bulk` nicht. Über 200 IDs gibt 400, über 500 Keywords gibt 400.
6. Fremdes Projekt: beide Routen antworten mit demselben Status wie `POST tracked-keywords`.
7. Der Dialog zeigt vor dem Absenden einen Betrag. Bei API-Fehler bleibt Absenden möglich.
8. Die Takt-Optionen der Leiste zeigen den Monatsbetrag, bevor eine Option gewählt wird.
9. Die SERP-Tracking-Übersicht zeigt die Monatsprognose.
10. `npx eslint .` und die Unit-Tests sind grün. Der Stufe-1-Diff enthält keine Migration und keine Worker-Änderung. Preiswerte stehen nur in `serp-cost-prices.ts`.

Stufe 2:

11. Die Migration fügt ausschließlich die nullable Spalte hinzu.
12. Nach `task_post` steht `cost_usd`. Zweimaliger Import desselben Tasks verdoppelt nichts, `null` überschreibt keinen Wert.
13. Zwei aktive Projekte tragen je die Hälfte einer Einheit. Summe aller Projekte plus „Nicht zugeordnet“ gleich Gesamtsumme.
14. `/api/admin/dataforseo/project-costs` ist für Nicht-Admins gesperrt, die Admin-Seite zeigt die Tabelle.
15. Das Volumen-Event enthält `cost` und `providerTaskId`.

## 7. Risiken, offene Fragen, Nicht-Umgesetztes

- **Volumen-Guard kann täglich zahlen (aus dem Code abgeleitet, nicht an Daten geprüft; Folgemaßnahme, nicht A2).** Fehlt für ein Keyword die Antwortzeile oder kommt es abweichend zurück, entsteht nie ein Monatswert (`import.ts:343-366`), die Einheit bleibt ausstehend, und der 06:00-Cron setzt täglich einen Task für die Ort-Sprache-Gruppe. Das wären bis zu rund 1,80 $ im Monat je Gruppe, in der Prognose nicht enthalten. Stufe 2 macht es sichtbar, die Behebung gehört nicht zu A2.
- **Takt läuft vermutlich länger als nominell (abgeleitet, nicht an Daten geprüft; Folgemaßnahme, nicht A2).** `lastEnqueuedAt` wird nach den POSTs gesetzt, geprüft wird am nächsten Lauf gegen ≥ 7 Tage, damit oft erst Tag 8 (`enqueue.ts:155`). Die tatsächlichen Kosten lägen dann bei `medium` rund 12 % unter der Prognose.
- Preise veralten. `pricesAsOf` wird angezeigt, geprüft wird von Hand.
- Die Prognose je Projekt ist Eigenbedarf. Die Summe aller Projekte kann die Kontokosten übersteigen.

**Offene Fragen**

1. ~~Sollen alle Projektbesitzer USD-Beträge sehen?~~ **Entschieden:** Ja, alle Projektbesitzer sehen die Schätzungen. Admin-only Ist-Kosten entfallen mit Stufe 2.
2. Gleichmäßige Umlage (nur Stufe 2, nicht umgesetzt): offen, bis Stufe 2 angelegt wird.
3. ~~Volumen-Guard und Takt-Versatz~~ **Entschieden:** nicht in A2. Beide sind als Folgemaßnahmen zu führen (siehe oben).

**Nicht umgesetzt:** Kosten beim Admin-Lauf „Jetzt ausführen“, Limits, Backfill von `cost_usd` aus Alt-Events, Projektzuordnung der Volumen-Tasks.

## 8. Berührte Dateien und Aufwand

**Stufe 1 (neu):** `shared/utils/serp-cost-prices.ts`, `shared/utils/serp-cost-estimate.ts`, `server/services/serp/cost-estimate.ts`, `server/api/projects/[cuid]/serp-cost-estimate.{post,get}.ts`, **`app/composables/useSerpCostEstimate.ts`** (neues Composable), `app/components/app/SerpCostForecast.vue`, Tests (`shared/utils/__tests__/serp-cost-estimate.test.ts`, `server/services/serp/__tests__/cost-estimate.test.ts`, `i18n/__tests__/cost-estimate-namespace.test.ts`, `server/api/projects/[cuid]/__tests__/serp-cost-estimate.itest.ts`).
**Stufe 1 (geändert):** `TrackKeywordDialog.vue`, `KeywordBulkActionBar.vue`, `serp-tracking/keywords/index.vue`, `serp-tracking/index.vue`, `i18n/locales/{de,en}.ts`.

**Stufe 2 (Entwurf, nicht umgesetzt; neu):** `server/services/serp/cost-actuals.ts`, `server/api/admin/dataforseo/project-costs.get.ts`, Migration `0039_*` samt `meta`, Tests.
**Stufe 2 (Entwurf, nicht umgesetzt; geändert):** `server/db/schema.postgres.ts`, `server/workers/lib/serp/{dataforseo,provider}.ts`, `server/services/serp/{enqueue,import,measurement}.ts`, `server/repositories/{serp-task-log,serp-measurement,tracked-keyword,worker-task-event}.repo.ts`, `app/pages/admin/dataforseo.vue`, `i18n/locales/{de,en}.ts`, `cost-audit.test.ts`.

**Abgleich mit der Besitzgrenze.** Nicht wörtlich genannt, aber vom Auftrag verlangt: `serp-tracking/index.vue` (Stufe 1, Prognose-Zeile plus Handler nach `@tracked`) und das **neue Composable `app/composables/useSerpCostEstimate.ts`** (neue Dateien unter `app/composables/` sind nicht verboten, die Besitztabelle nennt sie nur nicht); außerdem in Stufe 2 die Worker-, Import- und Repository-Dateien und die Admin-Route. Die im Brief verbotenen Dateien bleiben unberührt, keine parallele Maßnahme besitzt die genannten.

**Aufwand:** Stufe 1 rund 2 PT, Stufe 2 rund 1,5 PT, zusammen 3,5 PT.
