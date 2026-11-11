# Review: Striking-Distance-Ansicht (A9a)

**Geprüfte Spec:** `docs/superpowers/specs/2026-11-10-striking-distance-design.md`
**Reviewer:** unabhängig · **Datum:** 2026-11-10 · **Repo-Stand:** `068cdf2`
**Methode:** jede tragende Code-Aussage der Spec gegen den echten Code gelesen, nur lesend, keine DB, kein Server.

## Urteil: FREIGABE MIT AUFLAGEN

Der Entwurf ist fachlich korrekt, schichtentreu und hält die Besitzgrenze von A9a ein.
Die Ist-Analyse ist ungewöhnlich sauber: alle stichprobenartig und die tragenden
Aussagen vollständig geprüften Code-Behauptungen stimmen. Eine echte Korrektheits-
oder Schichtenverletzung habe ich **nicht** gefunden. Die Auflagen betreffen zwei als
„Vorgabe" deklarierte Werte, die der Plan nicht hergibt, eine im UI-Teil nicht
aufgelöste Verlinkungsfrage und eine Unschärfe beim 28-Tage-Standard (nur clientseitig).
Keine davon erzwingt eine Überarbeitung, aber jede würde einen Implementierer ohne
Klärung aufhalten oder zu einer stillen Fehlentscheidung führen.

## Blockierende Befunde

Keine. Die folgenden Auflagen sind verbindlich vor/bei der Umsetzung zu klären, aber
keine erfordert einen Neuentwurf.

## Auflagen (vor Merge zu erledigen)

1. **„28 Tage = Vorgabe" ist unbelegt.**
   Spec 3.1 (Tabelle, Zeile `DEFAULT_WINDOW_DAYS | 28 | Vorgabe.`) und 2.3.
   Der Maßnahmenplan Zeile 49 schreibt nur „Position 5–20, nach Impressionen, Top 100,
   kein neuer Abruf, Seite im Bereich Search Console, Link von der Übersicht". Von
   einem 28-Tage-Fenster steht dort nichts. 28 ist eine vertretbare eigene Design-
   Entscheidung (volle vier Wochen, Wochentagseffekte heben sich auf — das Argument in
   der Tabelle trägt), aber sie als „Vorgabe" zu etikettieren ist falsch.
   _Korrektur:_ Begründung von „Vorgabe" auf „Design-Entscheidung, Begründung s. o."
   ändern. Gleiches gilt streng genommen für `LIMIT=100` — das ist tatsächlich Vorgabe
   (Plan: „Top 100"), hier ist die Spec korrekt.

2. **Der 28-Tage-Standard wirkt nur im Client; die API bleibt bei 3 Monaten.**
   Spec 3.4 („Fehlen startDate/endDate in der URL, setzt die Seite … die letzten 28
   Tage ein") vs. `server/utils/project-performance-filters.ts:139`
   (`getProjectPerformanceDefaultDateRange` → `periodMonths["3m"]`). Die API-Route
   nutzt `getProjectPerformanceRequestFilters` (`query-insights.get.ts:4,7`), also
   ergibt ein **direkter** Aufruf ohne Datumsparameter 3 Monate, nicht 28 Tage, und
   `resolveWindow` sieht dann `days = min(angefragt=~90, 90) = 90`. `DEFAULT_WINDOW_DAYS`
   aus `shared/utils/striking-distance.ts` ist damit faktisch eine reine Client-
   Konstante und serverseitig wirkungslos. AK4 gilt nur über den Client.
   _Korrektur:_ in 3.1/3.4 klarstellen, dass `DEFAULT_WINDOW_DAYS` clientseitig greift
   und die API-Grundeinstellung bewusst bei 3 Monaten bleibt — **oder** den Standard im
   Service setzen (sauberer, weil später für E1/MCP nachnutzbar). So oder so eine
   bewusste Entscheidung, nicht offen lassen.

3. **Verlinkt die Suchanfrage-Zelle oder nicht?**
   Spec 3.4 listet die Spalten (Suchanfrage, Impressionen, Klicks, CTR, Position,
   Beste Seite, Trend) ohne Aussage, ob die Suchanfrage ein Link ist. Die Zeile führt
   aber ein `id` (3.4 Typ, 3.3 Schritt 4), und der geplante Seitentest (Abschnitt 5,
   „Zeile ohne id ohne Link") setzt eine Verlinkung voraus — wie `queries.vue` über
   `projectKeywordQueryPath` (belegt in `search-console/index.vue:176-181`). Nicht-Ziele
   schließt nur den Link auf die **Seiten**-Detailansicht aus, nicht auf die Keyword-
   Detailseite. Das ist widersprüchlich: `id` und Test implizieren einen Link, der
   UI-Teil nennt ihn nicht.
   _Korrektur:_ in 3.4 festlegen, dass die Suchanfrage bei vorhandener `id` auf
   `search-console/keywords/[query]` verlinkt (Filter als Query-String mitgeben), sonst
   `id` streichen, wenn kein Link gewollt ist.

## Nicht blockierende Befunde

4. **Untergrenze 5 folgt nicht aus den Buckets.** Spec 3.1 behauptet für `MIN_POSITION`
   wie für `MAX_POSITION` „Passt zu den Buckets". Geprüft: `bucketExpression`
   (`query-insights.repo.ts:71-79`) hat Grenzen bei 3, 10, 20, 50 — nur die Obergrenze
   20 fällt mit einer Bucket-Grenze zusammen, die 5 nicht. Die 5 ist eine SEO-Konvention
   (Seite-1-Ende/Seite-2-Anfang) und aus dem Plan Zeile 49 vorgegeben — also gut
   begründbar, aber nicht „über die Buckets". Formulierung schärfen.

5. **Mindestimpressionen 10 sind über lange Fenster kaum ein Filter.** Spec 3.1/7.
   Bei `MAX_WINDOW_DAYS=90` sind 10 Impressionen in 90 Tagen praktisch jede je
   gesehene Anfrage. Die Spec benennt das selbst als offene Frage (Abschnitt 7), was
   ehrlich ist. Empfehlung: entweder impressions-pro-Tag normieren oder die Schwelle an
   die Fensterlänge koppeln. Nicht blockierend, weil die Top-100-Sortierung die Liste
   ohnehin deckelt.

6. **`perQueryTotals` wird mit einem Parameter versehen, obwohl sie der Übersichtspfad
   teilt.** Spec 3.2. Geprüft: `perQueryTotals` (`query-insights.repo.ts:43-69`, nicht
   exportiert) speist `queryPositionBuckets` und `queryCtrOpportunities`, die bei jedem
   Übersichtsaufruf laufen. Ein optionaler `queryTexts?`-Parameter ist rückwärts-
   kompatibel (die Spec sagt das zu), aber die Änderung berührt den bestehenden
   Übersichtspfad. _Auflage light:_ bestehende `query-insights`-Tests im grünen Lauf
   (AK11) ausdrücklich einschließen, oder für `weightedPositionsForQueries` ein eigenes
   Fragment statt der Parameter-Erweiterung verwenden.

7. **Keine Akzeptanzkriterien für Datenfrische-Zeile und 401.** Die Frische-Zeile
   (`dataThrough`, `lastSync`, 3.4) und das aus der Vorlage geerbte 401 bei fehlender
   Session (`query-insights.get.ts:10-12`) haben kein AK. Section-5-Tests decken Parität
   und Rendering teils ab, ein objektives AK fehlt aber. Ein Satz je Punkt genügt.

## Was ich geprüft habe und wie (Code gelesen, bestätigt)

- **Position ist `real`, unverändert übernommen** — `schema.postgres.ts:636` (query),
  `:695` (query_page); `level-upsert.ts:47` (`position: row.position`). ✓
- **Gewichtung existiert** — `perQueryTotals` rechnet
  `SUM(position*GREATEST(impressions,1))/NULLIF(SUM(GREATEST(impressions,1)),0)`
  (`query-insights.repo.ts:60-61`). Gegenbeispiel `AVG(position)` bestätigt
  (`gsc-daily-query.repo.ts:1027`). ✓
- **`getProjectPerformanceComparisonDateRange`** bedient `previous` und `year`
  (`project-performance-filters.ts:97-123`); Standard = 3 Monate (`:139-158`). ✓
- **`gsc_daily_query_page` hat keine Länderspalte** — Felder vollständig gelesen
  (`schema.postgres.ts:680-706`); `aggregatedQueryPagesByQueries` existiert (`:325`). ✓
- **`latestDateByProjectId` ist ungebunden** (projektweit, kein Datumsfenster)
  (`gsc-daily.repo.ts:733-745`); Kommentar nennt Googles schwankenden Verzug. ✓
- **Locale-Dateien sind `.ts`** (`i18n/locales/de.ts`, `en.ts`), kein `.json`.
  **`locale-parity.test.ts` prüft nur `serp.competitors`/`…detail`** — der neue
  `opportunities`-Namespace ist ungeschützt, der eigene Test ist also nötig. Kein
  bestehender `opportunities`-Top-Level-Key; Top-Level-Blöcke bis `serp` (`:440`). ✓
- **`RankDeltaCell`/`AppRankDeltaCell`** existiert; Vorzeichen `previous - current`,
  positiv = besser (`RankDeltaCell.vue:5-14`). `queries-list.ts:176-178`:
  `change = previous - recent`; fester 7/14-Tage-Vergleich (`:88-98`); synthetische
  „Nicht zugeordnet"-Zeile mit `position: null` (`:226-255`). ✓
- **Übersicht-Karte „Chancen"** (Position ≤ 10, CTR) existiert mit anderer Definition
  (`search-console/index.vue:586-602`, Repo `query-insights.repo.ts:113-147`); der
  Link „Alle Suchanfragen" sitzt bei `:611-620`. ✓
- **id-Auflösung** über `keywordQueryRepo.listByProjectId` + Normalisierung
  (`query-insights.ts:120-137`) — Muster bestätigt. ✓
- **API-Ordner `server/api/projects/[cuid]/search-console/` existiert nicht**; Vorlage
  `query-insights.get.ts` hat genau den beschriebenen Aufbau; `findByProjectIds`
  liefert `lastSyncAt` (`gsc-property.repo.ts:34`). ✓
- **Schichten:** Service (`striking-distance.ts`) ruft nur Repos + `requireOwnedProject`,
  kein `#server/db`/`drizzle-orm` — identisch zum verifizierten `query-insights.ts`.
  SQL nur im Repo, Route ruft einen Service. ✓
- **Besitzgrenze A9a:** Berührte Dateien (Spec 8) bleiben in neuer Seite unter
  `search-console/`, neuen Service/Repo-Funktionen, neuer API-Route, Link aus
  `index.vue`, `opportunities`-i18n-Block. `useAppNav.ts`, Dashboard,
  `TrackKeywordDialog.vue`, Migrationen ausdrücklich unangetastet (AK10). ✓
- **Fachliche Korrektheit:** Impressionsgewichtung = GSC-eigene Durchschnittsposition,
  `GREATEST(impressions,1)` ist nur ein Divisor-Schutz (Query-Zeilen haben stets
  impressions ≥ 1), verzerrt also nicht. Fensterverschiebung auf den letzten Datentag
  bei gleicher Länge ist korrekt (sonst stünden ~25 reale gegen 28 Vergleichstage).
  Band-Prüfung nach der Aggregation (nicht per Tageszeilen-`WHERE`) ist richtig.
  Randfälle leere Daten / kein GSC / vor Backfill → `null`-Fenster → `noData`;
  Länderfilter mit leerer Seitenmenge → `bestPage: null` — alle behandelt.

## Was ich nicht prüfen konnte

- **Laufzeit/Datenmengen und `EXPLAIN (ANALYZE)`** (Spec 3.5): `AGENT_DATABASE_URL`
  nicht gesetzt, keine DB lief. Die Performance-Argumentation (Chunks, Teilindex
  `position <= 10` hilft nicht, kein neuer Index) ist plausibel, aber ungemessen — die
  Spec sagt das selbst und macht die Messung zur Merge-Bedingung. Gilt es ernst zu
  nehmen.
- **Integrationstests** (`*.itest.ts`): ungelaufen mangels Postgres, wie vom Rahmen
  gefordert; nur auf Plausibilität der beschriebenen Fälle gelesen (Gewichtung in beide
  Richtungen, Grenzen 5,0/20,0 inkl., 9 vs. 10 Impressionen) — die Fälle sind sinnvoll
  und decken die kritische Mathematik ab.
- **Unverifizierte Nebenzitate** (nicht tragend): `schema.postgres.ts:743`
  (Country-Tabelle `position real`), `app/utils/project-performance-filters.ts:64`,
  `PrototypeDateRangeFilter.vue:29-41`, `overview.ts:109`, `query-detail.ts:77`,
  `project-query-detail.ts:86`, Migrationen `0002/0003/0017`, Kommentar
  `gsc-daily.repo.ts:126-129`. Alle konsistent mit dem bereits Geprüften, aber nicht
  einzeln geöffnet.
