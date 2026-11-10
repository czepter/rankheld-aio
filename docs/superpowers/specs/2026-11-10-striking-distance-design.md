# Striking-Distance-Ansicht auf den GSC-Daten (A9a)

**Datum:** 2026-11-10 · **Stand:** `068cdf2` · **Besitzgrenze:** A9a

## 1. Ziel und Nicht-Ziele

Neue Seite `search-console/opportunities`: die 100 Suchanfragen mit den meisten Impressionen, deren impressionsgewichtete Durchschnittsposition im Zeitraum zwischen 5 und 20 liegt. Spalten: Suchanfrage, Impressionen, Klicks, CTR, Ø Position, beste Seite, Trend gegenüber Vorperiode. Kein neuer Abruf bei Google, keine Migration, kein Worker.

Nicht-Ziele: Navigationseintrag (wird nach **D4** in `useAppNav.ts` nachgezogen), Aktion „Keyword verfolgen“ (siehe 2.8), MCP-Tool „Chancen“ (E1), CSV-Export, einstellbare Schwellen, Link auf die Seiten-Detailansicht.

## 2. Ist-Zustand

1. **Position ist ein Tagesdurchschnitt, keine Summe.** `position` ist `real` (`server/db/schema.postgres.ts:636`, `:695`, `:743`) und wird unverändert aus der GSC-Antwort übernommen (`server/services/gsc/level-upsert.ts:47`). Der Periodenwert muss also aus `SUM(position * impressions) / SUM(impressions)` entstehen.
2. **Die Gewichtung existiert bereits.** `perQueryTotals` (`server/repositories/query-insights.repo.ts:43-69`, nicht exportiert) rechnet `SUM(position * GREATEST(impressions,1)) / NULLIF(SUM(GREATEST(impressions,1)),0)` im SQL, ebenso `server/utils/project-query-detail.ts:86`. Gegenbeispiel, nicht übernehmen: `topQueriesByClicksInWindow` nutzt `AVG(position)` (`gsc-daily-query.repo.ts:1027`).
3. **Filter:** Seiten führen Zeitraum, Land und Vergleich in der URL (`search-console/queries.vue:44-66`, `keywords/[query].vue:48-64`). Geräte- und Suchtypfilter gibt es nicht, die Tabellen haben diese Dimensionen nicht (`search-console/index.vue:47-50`). Standard ist 3 Monate (`app/utils/project-performance-filters.ts:64`), auch im Server (`server/utils/project-performance-filters.ts:139`). Eine Vorauswahl „28 Tage“ existiert nicht, `AppPrototypeDateRangeFilter` zeigt dann „Benutzerdefiniert“ (`PrototypeDateRangeFilter.vue:29-41`).
4. **Vorperiode:** `getProjectPerformanceComparisonDateRange` (`server/utils/project-performance-filters.ts:97`) bedient `previous` und `year` und wird von `overview.ts:109` und `query-detail.ts:77` genutzt. Die Spalte „Trend“ in `queries.vue` nutzt das nicht: `queries-list.ts:88-107` vergleicht fest 7 mit 14 Tagen vor heute.
5. **Beste Seite:** `gsc_daily_query_page` hat keine Länderspalte (`schema.postgres.ts:680-706`, Kommentar `gsc-daily-query.repo.ts:408-409`). `aggregatedQueryPagesByQueries` (`gsc-daily-query.repo.ts:325`) liefert die Summen je Suchanfrage und Seite bereits.
6. **Datenfrische:** `AppSourceStatusStrip` kommt nur im Projekt-Dashboard vor (`project/[project]/index.vue:936`). Sein Status „ok“ bedeutet dort nur „verbunden“ (`:667`), die Beschriftungen sind fest deutsch (`SourceStatusStrip.vue:16-33`). `latestDateByProjectId` (`gsc-daily.repo.ts:731`) ist ungebunden, und der Kommentar `:126-129` nennt genau dieses Muster als Ursache der `53200`-Fehler. `findByProjectIds` liefert `lastSyncAt` mit (`gsc-property.repo.ts:35`). Googles Verzug schwankt (Kommentar `gsc-daily.repo.ts:727`), und der Abruf nutzt `dataState: "all"` (`server/workers/lib/gsc-client.ts:178`), die jüngsten Tage können also unvollständig sein.
7. **Nicht zugeordnete Keywords:** `unassigned_keyword_daily` hat weder Suchanfrage noch Position (`schema.postgres.ts:784-798`, immer `null` in `server/utils/project-unassigned-keyword.ts:30,115`). `queries-list.ts:226-255` hängt die Zeile synthetisch mit `position: null` an.
8. **„Keyword verfolgen“:** `TrackKeywordDialog.vue:9` kennt nur `projectId`, das Eingabefeld ist intern (`:15`, Auslöser `:82-84`). Eine Vorbelegung braucht einen Eingriff in A2s Datei, darum Nicht-Ziel.
9. **Namenskollision:** `search-console/index.vue:161-182, 586-602` zeigt schon eine Karte „Chancen“ (Position ≤ 10, CTR unter dem Rang-Schnitt, `query-insights.repo.ts:113-147`). Das ist eine andere Definition.
10. **Abweichungen vom Auftrag:** Die Locale-Dateien sind `i18n/locales/{de,en}.ts`, nicht `.json`. `locale-parity.test.ts` prüft nur `serp.competitors*`, schützt neue Namensräume also nicht. Die Detailseite liegt unter `search-console/keywords/[query].vue`. `server/api/projects/[cuid]/search-console/` existiert noch nicht, `eslint.config.mjs:55` (`server/api/**/*.ts`) deckt den Ordner aber ab.

**Nicht verifiziert:** Datenmengen und Laufzeiten. `AGENT_DATABASE_URL` ist nicht gesetzt, es lief keine Datenbank (siehe 3.5).

## 3. Entwurf

### 3.1 Definition und Schwellen (`shared/utils/striking-distance.ts`)

| Konstante             | Wert                                                 | Begründung                                                                                                                                                                                                                                                       |
| --------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MIN_POSITION`        | 5, **inklusiv, ungerundet**                          | Eigene Entwurfsentscheidung, nicht aus den Buckets abgeleitet (deren Grenzen liegen bei 3, 10, 20 und 50, `query-insights.repo.ts:71-79`): die übliche SEO-Konvention für „unteres Ende von Seite 1 und darunter“. Der Plan nennt das Band 5 bis 20.             |
| `MAX_POSITION`        | 20, **inklusiv, ungerundet**                         | Fällt mit der Bucket-Grenze `position <= 20` zusammen. Jeder angezeigte Wert (eine Nachkommastelle) liegt dadurch im Band „5,0 bis 20,0“, und die Obergrenze gilt wie in der Positionsverteilung.                                                                |
| `MIN_IMPRESSIONS`     | 10 im Fenster, fest (Entscheidung des Auftraggebers) | Eine Durchschnittsposition aus ein bis zwei Impressionen sagt nichts. Bei großen Properties entscheidet ohnehin die Top-100-Sortierung.                                                                                                                          |
| `LIMIT`               | 100                                                  | Vorgabe aus dem Plan („Top 100“).                                                                                                                                                                                                                                |
| `DEFAULT_WINDOW_DAYS` | 28                                                   | Eigene Entwurfsentscheidung, keine Vorgabe des Plans (der nennt nur Position, Impressionen, Top 100, Seite im Bereich Search Console und Link von der Übersicht). Vier volle Wochen, Wochentagseffekte heben sich auf. Gilt in Seite **und** Service (3.3, 3.4). |
| `MAX_WINDOW_DAYS`     | 90                                                   | Gleiche Grenze wie `query-insights.ts:22`.                                                                                                                                                                                                                       |

Im Code heißen die Konstanten `STRIKING_DISTANCE_MIN_POSITION` usw. (Präfix, weil sie aus `shared/` exportiert werden).

Das Band wird **nach** der Aggregation geprüft. Ein `WHERE position BETWEEN` auf den Tageszeilen würde Tage außerhalb des Bands verwerfen und den Mittelwert verfälschen. Auch `MIN_IMPRESSIONS` gilt auf der Summe. CTR ist `Σ Klicks / Σ Impressionen`, nicht `AVG(ctr)`.

**„Nicht zugeordnet“ gehört nicht hinein:** ohne Suchanfrage und Position kann die Zeile das Band nie erfüllen, und es gäbe nichts zu optimieren. `unassigned_keyword_daily` wird nicht gelesen.

### 3.2 Repository

`server/repositories/query-insights.repo.ts`:

- `perQueryTotals` bekommt einen optionalen Parameter `queryTexts?: string[]` (`AND query IN (...)`). Bestehende Aufrufer bleiben unverändert, und die Werte sind dieselben wie in der Positionsverteilung.
- `strikingDistanceQueries(propertyIds, startDate, endDate, country, { minPosition, maxPosition, minImpressions, limit })`: `WITH totals AS (...) SELECT query, clicks, impressions, position, COUNT(*) OVER()::int AS "totalMatches" FROM totals WHERE position >= … AND position <= … AND impressions >= … ORDER BY impressions DESC, query ASC LIMIT …`.
- `weightedPositionsForQueries(propertyIds, startDate, endDate, country, queryTexts)`: `[]` bei leerer Liste, sonst `query, position` aus `perQueryTotals`.

`server/repositories/gsc-daily.repo.ts`: neu `latestDateInRange(propertyIds, startDate, endDate): Promise<string | null>`, datumsgebunden im Unterschied zu `latestDateByProjectId`.

Die beste Seite kommt unverändert aus `aggregatedQueryPagesByQueries`.

### 3.3 Service

`server/services/performance/striking-distance-helpers.ts` (rein, ohne DB-Importe, wie `overview-helpers.ts`):

- `requestedRange(filters, today)`: der angefragte Zeitraum, **ohne Datumsparameter die letzten 28 Tage bis heute**. Die Filter des Service tragen `startDate`/`endDate` deshalb als `string | null`; `null` heißt „nicht angegeben“. Damit gilt der 28-Tage-Standard auch bei einem direkten API-Aufruf, nicht nur über die Seite. `lookupRange(requested)` begrenzt die Suche nach dem letzten Datentag auf höchstens 90 Tage vor dem Ende.
- `resolveWindow(filters, latestDate, today)`: gibt `null` ohne `latestDate` zurück. Sonst `days = min(angefragt, 90)`, `end = min(angefragtes Ende, latestDate)`, `start = end - days + 1`, Vergleichsfenster über `getProjectPerformanceComparisonDateRange`. Das Fenster rückt also an den letzten Datentag und behält seine Länge. Ohne diese Verschiebung stünden etwa 25 Datentage gegen 28 in der Vorperiode.
- `pickBestPages(rows)`: je Suchanfrage die Seite mit den meisten Impressionen, bei Gleichstand mehr Klicks, dann kleinere URL. Impressionen statt bester Position, weil ein Einzeltreffer auf Position 3 keine Zielseite ist.
- `shapeRows(...)`: `ctr` in Prozent und `position` mit je zwei Nachkommastellen, `change = previous - current` auf eine Stelle (positiv ist besser, wie `queries-list.ts:176-178` und `RankDeltaCell`), `null` ohne Vorperiodenwert.

`server/services/performance/striking-distance.ts`, `getProjectStrikingDistance(userId, projectCuid, filters)`:

1. `requireOwnedProject` (wirft `ServiceError(404)`), dann `gscPropertyRepo.findByProjectIds`.
2. `latestDateInRange` über `lookupRange(requestedRange(...))`, also `[max(startDate, endDate-90), endDate]`, dann `resolveWindow`.
3. In `withDbRetry`: `strikingDistanceQueries`. Danach, parallel und auf höchstens 100 Texte begrenzt, Vergleichspositionen und Seiten.
4. Nur bei Treffern `keywordQueryRepo.listByProjectId` für die `id` (`null` heißt: Zeile ohne Link, wie `query-insights.ts:119-137`).

### 3.4 API, Typen, UI

- Typen in `shared/types/striking-distance.ts`: `StrikingDistanceResponse = { rows; totalMatches; hasProperty; window; comparisonWindow; windowClamped; dataThrough; lastSyncAt }`, Zeile `{ id, query, impressions, clicks, ctr, position, bestPage: { url, impressions } | null, change }`.
- API `server/api/projects/[cuid]/search-console/opportunities.get.ts`: Aufbau wie `query-insights.get.ts`, also Session (401 ohne Anmeldung), Filter, Service, `handleServiceError`. Statt `getProjectPerformanceRequestFilters` nutzt die Route `getStrikingDistanceRequestFilters` (`server/utils/striking-distance-filters.ts`): Land und Vergleich kommen aus dem gemeinsamen Parser, die Daten nur, wenn beide gültig angegeben sind, sonst `null`. Der gemeinsame Parser würde ohne Datum stillschweigend die 3 Monate einsetzen und den Unterschied verdecken. Die Eigentumsprüfung liegt im Service.
- Seite `app/pages/project/[project]/search-console/opportunities.vue`, Aufbau wie `queries.vue`: `AppPrototypePageHeader` mit Datums- und Landfilter, `AppPrototypeDataTable`, `AppRankDeltaCell`. Sie ruft nur die eigene Route per `useAsyncData` auf, nicht das schwere `useProjectData`. 404 führt zu `createError`. `definePageMeta` trägt fest `title: "Striking Distance"` (Makro, wie überall statisch).
- Standardzeitraum: Fehlen `startDate`/`endDate` in der URL, setzt die Seite vor `normalizeProjectPerformanceFilters` die letzten 28 Tage ein (`app/utils/striking-distance-filters.ts`). Die Anzeige lautet dann „Benutzerdefiniert“; die gemeinsame Filterdatei bleibt unberührt. **Zusätzlich** gilt der Standard im Service (3.3): ein Aufruf ohne Datumsparameter liefert 28 Tage, verankert am letzten Datentag, nicht die 3 Monate des allgemeinen Filters.
- **Suchanfrage-Zelle:** Bei vorhandener `id` verlinkt die Zelle auf `search-console/keywords/[query]` (`projectKeywordQueryPath`, Zeitraum, Land und Vergleich als Query-String, im Anker-Modus der Tabelle). Eine Zeile ohne `id` bekommt keinen Link.
- Datenfrische: eine Textzeile über der Tabelle mit Treffern, ausgewertetem Fenster, Vergleichsfenster, „Daten bis“ und Synchronisationsdatum, formatiert mit dem aktiven Locale. `SourceStatusStrip` wird **nicht** genutzt (2.6), `formatProjectLastUpdatedText` auch nicht (nur Deutsch).
- Bei Landfilter erscheint der Hinweis, dass die beste Seite länderübergreifend ermittelt wird.
- Die Spalte heißt „Beste Seite“, nicht „Ziel-Seite“, denn das ist in `queries.vue:141` die manuell gesetzte Zuordnung.
- `search-console/index.vue`: `NuxtLink` neben „Alle Suchanfragen“ (Zeile 611-620), Text über `$t`. Der Link übergibt **nur `country` und `compare`**, keine Daten. Sonst griffe auf dem Hauptweg immer der 3-Monats-Standard der Übersicht und nie die 28 Tage.
- **Navigation:** `useAppNav.ts` bleibt unverändert. Solange D4 aussteht, ist in der Seitenleiste auf der neuen Seite kein Eintrag aktiv (`useAppNav.ts:54-77, 199`). Der Eintrag wird nach D4 nachgezogen.

**Schichten:** Adapter → Service → Repositories → DB ist eingehalten. Der Service importiert weder `#server/db` noch `drizzle-orm`, SQL steht nur in den Repositories, die Route ruft genau einen Service.

### 3.5 Performance

- Hypertables mit 7-Tage-Chunks, Kompression ab 30 Tagen, `segmentby project_gsc_property_id` (`0002:107-115`, `0003:106, 121-127, 140-…`).
- Hauptabfrage über 28 Tage: höchstens 5 Chunks, überwiegend unkomprimiert, Bereichsscan über `gsc_daily_query_unique (property, date, query)` (`0002:92`) bzw. `gsc_daily_query_country_unique` (`0003:94`). Der Teilindex `position <= 10` (`0017`) hilft nicht, und ein Index auf `position` kann ein Kriterium auf dem Aggregat nicht bedienen. **Kein neuer Index.**
- Vergleichsfenster: meist komprimiert, aber auf ein Projektsegment und 100 Texte begrenzt.
- Einordnung: `query-insights` läuft bei jedem Aufruf der Übersicht zweifach parallel mit derselben Aggregation über bis zu 91 Tage (`query-insights.ts:86-88, 99-115`). 28 Tage sind rund ein Drittel davon.
- **Obergrenze:** 90 Tage je Fenster, also höchstens 14 Chunks je Fenster, höchstens 100 Zeilen und 100 Texte in den Folgeabfragen. Längere Zeiträume werden gekürzt und über `windowClamped` gemeldet.
- **Nicht gemessen.** Vor dem Merge: `EXPLAIN (ANALYZE)` über `AGENT_DATABASE_URL` am größten Projekt, Ziel unter 2 s.

## 4. Texte und i18n

Neuer Top-Level-Block `opportunities` in `i18n/locales/de.ts` und `en.ts`, direkt vor `serp`.

| Schlüssel                                | de                                                                                                                   | en                                                                                              |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `title`                                  | Striking Distance                                                                                                    | Striking distance                                                                               |
| `description`                            | Suchanfragen mit einer durchschnittlichen Position von {min} bis {max} und mindestens {minImpressions} Impressionen. | Queries with an average position from {min} to {max} and at least {minImpressions} impressions. |
| `linkFromOverview`                       | Striking Distance                                                                                                    | Striking distance                                                                               |
| `crumbPerformance`                       | Performance                                                                                                          | Performance                                                                                     |
| `filterPeriod` / `filterCountry`         | Zeitraum / Land                                                                                                      | Period / Country                                                                                |
| `columns.query`                          | Suchanfrage                                                                                                          | Query                                                                                           |
| `columns.impressions` / `columns.clicks` | Impressionen / Klicks                                                                                                | Impressions / Clicks                                                                            |
| `columns.ctr` / `columns.position`       | CTR / Ø Position                                                                                                     | CTR / Avg. position                                                                             |
| `columns.bestPage`                       | Beste Seite                                                                                                          | Best page                                                                                       |
| `columns.trend`                          | Trend zur Vorperiode                                                                                                 | Trend vs. previous                                                                              |
| `summary`                                | {shown} von {total} Suchanfragen                                                                                     | {shown} of {total} queries                                                                      |
| `window`                                 | Ausgewertet: {start} bis {end}                                                                                       | Analyzed: {start} to {end}                                                                      |
| `comparison`                             | Vergleich: {start} bis {end}                                                                                         | Comparison: {start} to {end}                                                                    |
| `dataThrough`                            | Daten bis {date}                                                                                                     | Data through {date}                                                                             |
| `lastSync`                               | Synchronisiert am {date}                                                                                             | Synced on {date}                                                                                |
| `windowClamped`                          | Zeitraum auf {days} Tage begrenzt.                                                                                   | Period limited to {days} days.                                                                  |
| `bestPageCountryHint`                    | Die beste Seite gilt für alle Länder, weil je Suchanfrage und Seite keine Länderdaten vorliegen.                     | The best page covers all countries because query-and-page data has no country breakdown.        |
| `empty.noProperty`                       | Keine Search-Console-Property verbunden.                                                                             | No Search Console property connected.                                                           |
| `empty.noData`                           | Für diesen Zeitraum liegen keine Search-Console-Daten vor.                                                           | No Search Console data for this period.                                                         |
| `empty.noMatches`                        | Keine Suchanfrage liegt in diesem Zeitraum auf Position {min} bis {max}.                                             | No query averaged position {min} to {max} in this period.                                       |

## 5. Tests

**Unit:**

- `server/services/performance/__tests__/striking-distance.test.ts`: Service mit gemockten Repositories. Belegt den Standard im Service: ohne Datumsparameter 28 Tage bis zum letzten Datentag, Vergleichsfenster gleich lang; außerdem 404, keine Property, kein Datentag, Zeilenform, Folgeabfragen nur mit den Treffertexten.
- `server/api/projects/[cuid]/search-console/__tests__/opportunities.get.test.ts`: 401 ohne Anmeldung, 404 durchgereicht, ohne Datumsparameter gehen `null`/`null` an den Service.
- `server/utils/__tests__/striking-distance-filters.test.ts` und `app/utils/striking-distance-filters.test.ts`: gültiger, fehlender, halber und ungültiger Zeitraum.
- `server/services/performance/__tests__/striking-distance-helpers.test.ts`: Verschiebung auf den letzten Datentag bei gleicher Länge, Kürzung auf 90 Tage, `latestDate = null`, beide Vergleichsmodi, beste Seite mit Gleichständen, Vorzeichen und `null` beim Trend, CTR aus Summen.
- `server/repositories/__tests__/query-insights.striking-distance.test.ts`: mockt `#server/db`, rendert das SQL mit `PgDialect` und prüft Parameter (5, 20, 10, 100), die Gewichtung über `GREATEST`, kein `AVG(`, das Band außerhalb der Tageszeilen-`WHERE`, die Länder-Tabelle nur bei Landfilter.
- `app/pages/project-search-console-opportunities.test.ts` (Quelltextprüfung wie `project-search-console-overview.test.ts`): Filter ohne Gerät und Suchtyp, Suchanfrage-Zelle verlinkt auf die Keyword-Detailseite, Zeile ohne `id` ohne Link, Frische-Zeile, Übersichtslink ohne Daten.
- `i18n/__tests__/opportunities-namespace.test.ts`: Schlüsselgleichheit de/en, weil der Paritätstest den Block nicht abdeckt.
- `app/payload-fields-rendered.test.ts`: ein zusätzlicher `TARGETS`-Eintrag für `StrikingDistanceResponse`.

**Integration (`server/api/projects/[cuid]/__tests__/search-console-opportunities.itest.ts`, ungelaufen, es läuft kein Postgres):** Vorlage `query-insights.itest.ts`.

- Gewichtung in beide Richtungen: Position 8 mit 1000 und 30 mit 1 Impression liegt im Band (Tagesmittel 19 wäre es zufällig auch, Wert ≈ 8,02 wird geprüft). Position 3 mit 1000 und 20 mit 1 liegt außerhalb, obwohl das Tagesmittel 11,5 hineinfiele.
- Grenzen: 5,0 und 20,0 enthalten, 4,99 und 20,01 nicht, 9 Impressionen nicht, 10 schon.
- Sortierung, Limit 100, `totalMatches`, Landtabelle, beste Seite, Trend für `previous` und `year`, `null` ohne Vorperiode, fremdes Projekt 404, keine Property, keine synthetische Zeile trotz `makeUnassignedKeywordDaily`, Fensterverschiebung, 28-Tage-Standard ohne Datumsparameter, 401 ohne Anmeldung.

**Nur manuell:** Darstellung in de und en, Link aus der Übersicht, `EXPLAIN (ANALYZE)` (3.5).

## 6. Akzeptanzkriterien

1. `GET /api/projects/:cuid/search-console/opportunities` liefert höchstens 100 Zeilen, sortiert nach Impressionen absteigend.
2. Jede Zeile hat eine gewichtete Position in `[5, 20]` und mindestens 10 Impressionen im Fenster; die Integrationsfälle aus Abschnitt 5 bestehen, sobald Postgres läuft.
3. Fremde oder fehlende Projekte ergeben 404, ein Aufruf ohne Anmeldung 401.
4. Ohne Datumsparameter wertet der **Service** (und damit die API wie die Seite) 28 Tage bis zum letzten Datentag aus, und das Vergleichsfenster ist gleich lang.
5. Mehr als 90 angefragte Tage werden gekürzt, `windowClamped` ist `true` und der Hinweis sichtbar.
6. `change` ist `previous - current` und `null` ohne Vorperiodenwert.
7. Mit Landfilter stammen die Kennzahlen aus `gsc_daily_query_country`, und der Hinweis zur besten Seite ist sichtbar.
8. Es erscheint keine Zeile „Nicht zugeordnet“.
9. `search-console/index.vue` verlinkt auf die Seite ohne `startDate`/`endDate`.
10. Die Seite zeigt über der Tabelle eine Zeile mit Trefferzahl, ausgewertetem Fenster, Vergleichsfenster, „Daten bis“ (letzter Datentag) und dem Synchronisationsdatum, formatiert im aktiven Locale.
11. Die Suchanfrage-Zelle verlinkt bei vorhandener `id` auf `search-console/keywords/[query]`; eine Zeile ohne `id` hat keinen Link.
12. `git diff` enthält weder `useAppNav.ts` noch `TrackKeywordDialog.vue`, `project/[project]/index.vue` oder eine Migration.
13. `npx eslint .`, Typprüfung und alle Unit-Tests sind grün.

## 7. Risiken, offene Fragen, Nicht-Umgesetztes

- **Unvollständige jüngste Tage:** Wegen `dataState: "all"` zählen sie mit und drücken die Impressionen leicht. Offen: den letzten Tag ausschließen? Empfehlung: vorerst nicht, „Daten bis“ macht es sichtbar.
- **Zwei Trends:** Dieselbe Suchanfrage zeigt in `queries.vue` einen anderen Trend (fest 7/14 Tage). Die Spaltenbeschriftung trennt das, die Vereinheitlichung ist nicht Teil von A9a.
- **Veraltete Projekte:** Liegt der letzte Datentag vor dem Zeitraum, bleibt die Tabelle leer (`empty.noData`), statt alte Daten zu zeigen.
- **Entschieden:** Die feste Mindestschwelle von 10 Impressionen bleibt, auch bei 90 Tagen (Auftraggeber). Bei langen Fenstern filtert sie kaum; die Top-100-Sortierung deckelt die Liste ohnehin.
- **Offen:** Soll „28 Tage“ später als Vorauswahl in den gemeinsamen Filter?
- **Folgearbeit:** Eine Zeilenaktion „Keyword verfolgen“ braucht einen Vorbelegungs-Prop in `TrackKeywordDialog.vue`, also nach A2. Navigationseintrag nach D4.

## 8. Berührte Dateien und Aufwand

Neu:

- `app/pages/project/[project]/search-console/opportunities.vue`
- `server/api/projects/[cuid]/search-console/opportunities.get.ts`
- `server/services/performance/striking-distance.ts`, `striking-distance-helpers.ts`
- `server/utils/striking-distance-filters.ts` (Route-Filter mit `null` für fehlende Daten), `app/utils/striking-distance-filters.ts` (28-Tage-Standard der Seite)
- `shared/utils/striking-distance.ts`, `shared/types/striking-distance.ts`
- die Testdateien aus Abschnitt 5

Geändert:

- `app/pages/project/[project]/search-console/index.vue` (nur der Link)
- `server/repositories/query-insights.repo.ts`, `server/repositories/gsc-daily.repo.ts`
- `i18n/locales/de.ts`, `i18n/locales/en.ts` (nur Block `opportunities`)
- `app/payload-fields-rendered.test.ts` (ein Eintrag)

**Aufwand:** 1,5 Personentage.
