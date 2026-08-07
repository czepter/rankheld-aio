# SERP-Keyword-Detail: alle KPI-Tiles chartfähig — Design

**Datum:** 2026-08-06
**Betrifft:** `app/pages/project/[project]/serp-tracking/rankings/[keyword].vue`,
`shared/utils/project-performance-chart.ts`, `app/components/app/PrototypeTrendChart.vue`,
`server/services/serp/history.ts`, `server/services/serp/ranking-shapes.ts`,
`shared/types/serp-rankings.ts`
**Status:** entworfen, abgenommen im Brainstorming

## Problem

Von acht KPI-Tiles auf der Keyword-Detailseite ist genau eines für das Chart selektierbar.
`:selectable="card.metric !== null"` (`[keyword].vue:444`) ist für sieben Tiles falsch, weil
nur das Tile „Aktuelle Position" ein `metric` trägt (`[keyword].vue:175`); die übrigen sieben
stehen auf `metric: null`.

Das weicht von jeder Schwesterseite ab. `search-console/keywords/[query].vue:730` und
`onpage/pages/[slug].vue:783` setzen `selectable` unbedingt für alle Metrik-Tiles;
`serp-tracking/rankings/index.vue` hat sieben von neun selektierbar. Nutzer erwarten das
Interaktionsmuster deshalb auch hier.

Ursache ist nicht Nachlässigkeit, sondern fehlende Daten: `getTrackedKeywordHistory` liefert pro
Tag nur `{ date, exactRank, gscClicks }` (`shared/types/serp-rankings.ts:197-203`), und
`chartTrend` verwirft davon auch noch die Klicks (`[keyword].vue:307-313`).

Drei weitere Abweichungen derselben Seite:

1. **Keine Akzentfarbe.** `[keyword].vue:436-448` reicht kein `:accent-color` an `AppMetricCard`
   durch. Die Schwesterseiten tun das (`metricColor(card.key)`), weshalb dort jedes selektierte
   Tile die Farbe seiner Chart-Linie trägt statt eines generischen Häkchens.
2. **Keine Persistenz.** `selectedChartMetrics` ist ein blankes `ref` (`[keyword].vue:279`). Die
   Query-Detail-Seite speichert über `PROJECT_QUERY_DETAIL_SELECTED_METRICS_PROPERTY_KEY`.
   Die Skala (Täglich/Wöchentlich/Monatlich) wird ebenfalls nicht gespeichert.
3. **`exactRank` überlebt die Skalierung nicht.** Siehe nächster Abschnitt.

## Blockierender Defekt: `exactRank` verschwindet bei Wochen- und Monatsskala

`scalePerformanceTrend` baut den Bucket-Punkt bei
`shared/utils/project-performance-chart.ts:573` als frisches Objektliteral neu auf und überträgt
ausschließlich `clicks`, `impressions`, `ctr`, `position`, `visibilityScore` sowie die Liste
`additiveTrendMetrics` (Zeile 496-509). `exactRank` steht in keiner dieser Quellen und geht
deshalb bei `scale !== "day"` verloren.

Empirisch bestätigt: Eingabe drei Tagespunkte mit `exactRank`, Ausgabe bei `scale: "week"` ist
`[{"date":"2026-08-03","clicks":0}]`.

`PrototypeTrendChart` skaliert intern über
`alignPerformanceTrendToDateRange(sourceTrend, dateRange, selectedChartScale)`
(`PrototypeTrendChart.vue:191-197`), das seinerseits `scalePerformanceTrend` aufruft
(`project-performance-chart.ts:623`). Auf der Keyword-Detailseite heißt das: Sobald der Nutzer
„Wöchentlich" oder „Monatlich" wählt, ist die einzige selektierbare Metrik leer und das Chart
zeigt „Keine Verlaufsdaten für diese Metrik".

Das ist kein Randfall neben dem Feature, sondern dessen Fundament. Jede neue Metrik verschwindet
auf demselben Weg, solange die Bucket-Regel eine Allowlist ist, die Unerwähntes stillschweigend
fallen lässt.

## Ziele

Alle Tiles werden selektierbar — die bestehenden acht plus ein neuntes für GSC-Klicks —, mit
derselben Interaktion, Farbgebung und Persistenz wie auf
den Schwesterseiten. Die Bucket-, Achsen- und Wertebereichsregeln jeder Metrik werden zu
Registry-Eigenschaften, sodass eine neu angelegte Metrik ohne Regel zum Typfehler wird statt
still zu verschwinden.

**Nicht-Ziele:** keine Änderung an Ingestion oder DB-Schema; keine neuen Endpoints; keine
Generalisierung von `PrototypeTrendChart` über diese Seite hinaus; keine GSC-Tiles für
Impressionen, CTR oder GSC-Position.

## Entscheidungen aus dem Brainstorming

| Frage                                              | Entscheidung                                                       |
| -------------------------------------------------- | ------------------------------------------------------------------ |
| Aggregat-Tiles (Ø, Beste/Schlechteste, Spannweite) | Rolling-Serien **plus** Min/Max-Band                               |
| Rechenort                                          | **Ansatz B** — alle Serien server-seitig, auch die Rolling-Fenster |
| Rolling-Fenstergröße                               | fest 7 Tage, kein Query-Parameter                                  |
| Suchvolumen (nur monatlich)                        | Stufenserie, Monatswert erbt auf alle Tage des Monats              |
| GSC-Klicks                                         | `PerformanceTrendPoint.clicks` wird optional                       |
| Bedienelement für Klicks                           | eigenes, neuntes Tile; Raster von vier auf drei Spalten            |
| Akzentfarbe, Metrik-Persistenz, Skalen-Persistenz  | alle drei in Umfang                                                |

## Datenvertrag

`RankHistoryPoint` (`shared/types/serp-rankings.ts:197`) wächst um sieben Felder. Alle sind
`number | null`; `null` bedeutet durchgehend „nicht gemessen", nie „null gemessen" — dieselbe
Regel, die für `gscClicks` bereits dokumentiert ist (Zeile 201).

```ts
export type RankHistoryPoint = {
  date: string;
  exactRank: number | null;
  gscClicks: number | null;
  /** Getrackte Wettbewerber, die an diesem Tag in der SERP standen. */
  competitorsPresent: number | null;
  /** entered + left gegenüber dem Vortag. Null am ersten Tag des Zeitraums. */
  serpMovement: number | null;
  /** Anzahl SERP-Features an diesem Tag. */
  featureCount: number | null;
  /** Suchvolumen des Monats, auf jeden Tag ausgerollt. */
  searchVolume: number | null;
  /** 7-Tage-Mittel des Rangs. Null, solange das Fenster unvollständig ist. */
  avgRankRolling: number | null;
  /** 7-Tage-Minimum des Rangs (beste Position im Fenster). */
  bestRankRolling: number | null;
  /** 7-Tage-Maximum des Rangs (schlechteste Position im Fenster). */
  worstRankRolling: number | null;
  /** worstRankRolling − bestRankRolling. */
  rankRangeRolling: number | null;
};
```

`PerformanceTrendPoint` erhält dieselben acht neuen optionalen Felder, und `clicks` wird von
`number` auf `clicks?: number` gelockert.

Die Lockerung ist zur Laufzeit ein No-op: `getPerformanceTrendMetricValue` liest bereits
`finiteOrNull(point.clicks)` (`project-performance-chart.ts:847`), die Gruppierung
`finiteOrNull(point.clicks) ?? 0` (Zeile 538), die CTR-Kurve `Number(point.clicks ?? 0)`
(Zeile 373). Nur drei Konsumenten rechnen unmittelbar `point.clicks / point.impressions` und
brauchen ein `?? 0`:

- `app/pages/project/[project]/search-console/groups/[groupId].vue:247`
- `app/pages/project/[project]/search-console/keywords/[query].vue:450`
- `app/pages/project/[project]/onpage/pages/groups/[groupId].vue:252`

Damit entfällt der Platzhalter `clicks: 0` in `[keyword].vue:310` samt des Kommentarblocks
Zeile 293-306, der ihn erklärt.

## Serverseitige Ableitung

`getTrackedKeywordHistory` (`server/services/serp/history.ts:20`) lädt die `serp_rankings`-Rows
des Zeitraums bereits (`listBySerpKeywordIdInRange`, Zeile 36) und mit ihnen `items`, `features`
und `featureItems`. Alle Tagesfakten sind daraus ableitbar, ohne zusätzliche Abfrage — bis auf
die Liste der getrackten Wettbewerber.

| Feld                  | Ableitung                                                                                              |
| --------------------- | ------------------------------------------------------------------------------------------------------ |
| `competitorsPresent`  | `matchKeywordCompetitors(tracked, toItems(row.items), null, new Map())`, davon die mit `rank !== null` |
| `serpMovement`        | `computeSerpMovement(items, previousItems).entered + .left`                                            |
| `featureCount`        | `toFeatures(row.features).length`                                                                      |
| `searchVolume`        | `keyword_search_volume.monthly_searches` (`[{year, month, searchVolume}]`), Monatswert auf jeden Tag   |
| `avgRankRolling` etc. | reine Funktionen über das `exactRank`-Array                                                            |

`matchKeywordCompetitors` und `computeSerpMovement` sind in
`server/services/serp/keyword-competitors.ts:16` und `:45` bereits als reine Funktionen
exportiert und werden von `snapshot.ts:43-49` genauso benutzt.

Für die Wettbewerber-Liste wird **`trackedCompetitorRepo.listByProject(projectId)`** benutzt,
nicht `listCompetitorsWithSummary`. Letzteres ruft `latestSerpItemsByKeyword` auf, einen
90-Tage-Fan-out über die vollen `items`-JSONs aller aktiven Keywords, dessen Kosten
`competitors.ts:128-132` ausdrücklich kommentiert — und den `snapshot.ts` beim selben
Seitenaufruf bereits einmal bezahlt. Für `competitorsPresent` wird davon nichts gebraucht: Es
zählt nur, welche getrackten Domains an einem Tag in `items` stehen. `matchKeywordCompetitors`
bekommt daher `ownRank: null` und eine leere `avgPositionByDomain`-Map; beide fließen nur in
Felder, die hier nicht gelesen werden.

Das Suchvolumen kommt aus `serpKeywordRepo.findVolumeByUnit(normalizedKeyword, locationCode,
languageCode)` (`server/repositories/serp-keyword.repo.ts:106`), das die Zeile inklusive
`monthlySearches` liefert. Die Spalte liegt auf `keyword_search_volume`, nicht auf
`serp_keywords` — die Tabelle ist an die `(normalizedKeyword, locationCode, languageCode)`-Einheit
gebunden, nicht an das getrackte Keyword.

Die Rolling-Mathematik kommt nach `server/services/serp/ranking-shapes.ts`, neben das dort schon
bestehende `aggregateRankHistory` (Zeile 217) — reine Funktionen über ein Rang-Array, ohne
DB-Zugriff, direkt testbar. `history.ts` bleibt dünner Orchestrator.

### Null-Regeln

- `serpMovement` ist am **ersten** Tag des Zeitraums `null`, nicht `0`. Innerhalb der Abfrage
  existiert kein Vorgänger; eine `0` behauptete „SERP war stabil", wo „unbekannt" gilt.
- Die vier Rolling-Felder sind `null`, solange das 7-Tage-Fenster nicht gefüllt ist. Über
  weniger Tage zu mitteln ergäbe eine Kennzahl, die im Zeitverlauf ihre Bedeutung ändert.
- `searchVolume` ist `null` für Monate ohne Eintrag in `monthly_searches`.
- Tage ohne Messung erzeugen weiterhin gar keinen Punkt; `alignPerformanceTrendToDateRange`
  füllt die Lücken für die Chart-Geometrie auf.

## Registry: Bucket-, Achsen- und Wertebereichsregeln

Heute entscheiden drei verstreute Stellen über das Verhalten einer Metrik, und alle drei
behandeln „nicht erwähnt" als stillen Default:

1. Bucket-Aggregation — Allowlist `additiveTrendMetrics` plus Sonderfälle für `position` und
   `visibilityScore` (`project-performance-chart.ts:496-509`, `538-602`)
2. Achsen-Umkehr — `metric.key === "position" || metric.key === "exactRank"`
   (`PrototypeTrendChart.vue:255`)
3. Fester Wertebereich — `metric.key === "exactRank" ? { minValue: 1, maxValue: 100 } : {}`
   (`PrototypeTrendChart.vue:256-257`)

Mit fünf rangartigen Metriken sind die Schlüsselvergleiche nicht mehr haltbar. Alle drei
Eigenschaften wandern deshalb in `PERFORMANCE_CHART_METRICS`:

```ts
{
  key: "exactRank",
  label: "Exakter Rang",
  chartLabel: "Rang",
  color: "#0f9d8c",
  chartType: "line",
  aggregation: "avg",
  inverted: true,
  domain: { min: 1, max: 100 },
}
```

`aggregation` ist **pflicht** (`"sum" | "avg" | "min" | "max" | "last"`), `inverted` und `domain`
sind optional. `scalePerformanceTrend` liest `aggregation` statt der Allowlist;
`PrototypeTrendChart` liest `inverted` und `domain` statt der Schlüsselvergleiche.

Ausgenommen sind Band-Einträge: Ein `chartType: "band"` trägt kein eigenes Feld auf
`PerformanceTrendPoint`, sondern verweist über `bandKeys` auf zwei Metriken, die ihre eigene
Aggregation mitbringen. Es gäbe für den Band-Eintrag also nichts zu aggregieren. Der
Registry-Typ ist deshalb eine diskriminierte Union über `chartType`: `"line" | "bar"` verlangen
`aggregation` und verbieten `bandKeys`, `"band"` verlangt `bandKeys` und verbietet
`aggregation`. So kann weder eine Wertemetrik ohne Bucket-Regel noch ein Band ohne Kanten
angelegt werden.

Die feste Domain ist mehr als Kosmetik: `buildPerformanceChartPointCoordinates` leitet den
Wertebereich sonst aus den Werten **der jeweiligen Serie** ab
(`project-performance-chart.ts:966`). Ohne gemeinsame Domain 1–100 schwebt das Min/Max-Band
unabhängig von der `exactRank`-Linie, die es umschließen soll.

### Aggregationsregel je Metrik

Die Regel folgt einer einzigen Unterscheidung. **Bestandsgrößen** (was war an diesem Tag der
Fall) werden gemittelt, **Flussgrößen** (was ist an diesem Tag passiert) summiert,
**Stufengrößen** nehmen den letzten Wert des Buckets.

Eine Bestandsgröße, die selbst schon ein Extremwert ist, erbt ihr eigenes Extremum statt des
Mittels: `bestRankRolling` aggregiert mit `min`, `worstRankRolling` und `rankRangeRolling` mit
`max`. Ein Wochen-Bucket über „beste Position der letzten 7 Tage" soll die beste Position der
Woche zeigen, nicht den Durchschnitt von sieben gleitenden Bestwerten — letzteres wäre eine
doppelte Glättung ohne Interpretation.

| Metrik               | `aggregation` | `inverted` | `domain` | Art     |
| -------------------- | ------------- | ---------- | -------- | ------- |
| `exactRank`          | `avg`         | ja         | 1–100    | Bestand |
| `avgRankRolling`     | `avg`         | ja         | 1–100    | Bestand |
| `bestRankRolling`    | `min`         | ja         | 1–100    | Bestand |
| `worstRankRolling`   | `max`         | ja         | 1–100    | Bestand |
| `rankRangeRolling`   | `max`         | nein       | auto     | Bestand |
| `competitorsPresent` | `avg`         | nein       | auto     | Bestand |
| `serpMovement`       | `sum`         | nein       | auto     | Fluss   |
| `featureCount`       | `avg`         | nein       | auto     | Bestand |
| `searchVolume`       | `last`        | nein       | auto     | Stufe   |
| `clicks` (bestehend) | `sum`         | nein       | auto     | Fluss   |

`rankRangeRolling` ist die Ausnahme unter den rangartigen Metriken: eine Differenz, kein Rang.
Keine Umkehr, automatischer Bereich ab 0.

Die Unterscheidung ist nicht akademisch. `serpMovement` über eine Woche summiert ergibt
„21 Wechsel diese Woche"; gemittelt ergäbe es „3 Wechsel", eine Aussage über einen
Durchschnittstag, die niemand gesucht hat. Bei `competitorsPresent` ist es umgekehrt — eine Summe
behauptete 28 Wettbewerber, wo vier an sieben Tagen standen.

Bestehende Metriken behalten exakt ihr heutiges Verhalten: alles aus `additiveTrendMetrics`
bekommt `sum`, `visibilityScore` bekommt `avg`, `clicks` und `impressions` `sum`. `position`
behält seinen impressions-gewichteten Sonderpfad — die Gewichtung ist keine der fünf
generischen Klassen und wird als benannte Ausnahme im Gruppierer belassen, statt eine sechste
Klasse einzuführen, die nur einen Nutzer hat.

## Band-Rendering

Neuer `chartType: "band"` mit einem Feld `bandKeys: ["bestRankRolling", "worstRankRolling"]`.
Der Band-Eintrag selbst trägt keine eigenen Werte; `getPerformanceTrendMetricValue` bleibt
unangetastet, weil es weiterhin genau eine Zahl je Metrik zurückgibt.

Gerendert als `<polygon>` **vor** den `<polyline>`-Blöcken (`PrototypeTrendChart.vue:1102`),
damit es hinter den Linien liegt, mit `fill-opacity` 0.12 in der Farbe des Band-Eintrags.
Punktfolge: obere Kante vorwärts, untere Kante rückwärts.

Beide Kanten werden über `buildPerformanceChartPointCoordinates` mit derselben festen Domain und
`inverted: true` gebaut wie `exactRank`, damit Band und Linie deckungsgleich skalieren.

Die Funktion gibt für fehlende Werte positionstreu `null` zurück
(`project-performance-chart.ts:978-979`). Das Band wird an jeder Null unterbrochen und als
**mehrere** Polygone gezeichnet, eines je zusammenhängendem Lauf. Ein durchgehendes Polygon
behauptete über Messlücken hinweg eine Spannweite, die nie gemessen wurde.

Ein Lauf der Länge 1 ergibt kein Polygon (eine Fläche braucht mindestens zwei x-Positionen) und
wird übersprungen.

## Tile-Verdrahtung

Jedes Tile trägt genau eine Metrik, jede Metrik gehört zu genau einem Tile. `metric` bleibt ein
einzelner Schlüssel; der Typ verengt sich von `PerformanceChartMetric | null` auf
`PerformanceChartMetric`, weil kein Tile mehr ohne Metrik existiert.

| Tile                        | `metric`             |
| --------------------------- | -------------------- |
| Aktuelle Position           | `exactRank`          |
| Ø Position                  | `avgRankRolling`     |
| Beste / Schlechteste        | `bestWorstBand`      |
| Spannweite                  | `rankRangeRolling`   |
| Competitors auf dieser SERP | `competitorsPresent` |
| SERP-Bewegung               | `serpMovement`       |
| Suchvolumen                 | `searchVolume`       |
| SERP-Features               | `featureCount`       |
| GSC Klicks _(neu)_          | `clicks`             |

Das neunte Tile macht das vierspaltige Raster asymmetrisch. `[keyword].vue:435` wechselt deshalb
von `grid-cols-2 md:grid-cols-4` auf `grid-cols-2 md:grid-cols-3`, womit neun Tiles ein
geschlossenes 3×3 ergeben. Die Schwesterseiten bleiben vierspaltig — sie haben andere
Tile-Zahlen; maßgeblich ist die Interaktion, nicht die Spaltenzahl.

Template-Änderungen an `AppMetricCard` (`[keyword].vue:435-449`), analog zu
`search-console/keywords/[query].vue:729-736`:

- `selectable` unbedingt, ohne Bedingung — wie auf den Schwesterseiten
- `:selected="selectedChartMetrics.includes(card.metric)"`
- `:accent-color="metricColor(card.metric)"`
- `:aria-busy="selectedMetricsPending"`

`toggleChartMetric` behält seine heutige Form und delegiert weiter an
`togglePerformanceMetric`, das sich weigert, die letzte Metrik zu entfernen. Der `null`-Guard
am Anfang entfällt mit dem verengten Typ.

### Wert des GSC-Klick-Tiles

`KeywordRankingDetail.gscClicks` ist ein **fixes rollierendes 28-Tage-Fenster**, bewusst
unabhängig vom Datumsfilter der Seite (`server/services/serp/detail.ts:38-42`). Als Wert eines
Tiles, das eine Serie über den _gewählten_ Zeitraum schaltet, wäre das eine stille Lüge: Tile
und Chart zeigten dieselbe Größe über verschiedene Zeiträume.

Das Tile summiert deshalb `gscClicks` über die geladene `history` des gewählten Zeitraums.
Der 28-Tage-Wert bleibt erhalten, wandert aber als Caption vom Suchvolumen-Tile an das neue
Tile und wird dort ausdrücklich als „28 Tage" ausgewiesen. Damit stehen beide Zahlen auf dem
Tile, zu dem sie gehören, jede mit sichtbarem Zeitbezug.

`gscAvgPosition` bleibt unangetastet als Caption am **Aktuelle-Position**-Tile
(`[keyword].vue:171-174`) — dort ist es der Realitäts-Check gegen den exakten Rang von heute,
was ein bestehender Test festhält.

## Persistenz

Zwei neue Property-Keys in `shared/utils/project-performance-chart.ts`, neben den bestehenden
(Zeile 1-10):

- `project.serpKeywordDetail.selectedMetrics`
- `project.serpKeywordDetail.chartScale`

Beide nutzen das optimistische Save-Pattern der Query-Detail-Seite
(`search-console/keywords/[query].vue:510-553`): lokaler State sofort, Persistenz im
Hintergrund, `pending`-Flag an `aria-busy`, und der Wächter gegen Doppel-Speichern
(`nextMetrics.join("|") === current.join("|")` → früher Ausstieg).

Beim Laden werden gespeicherte Werte über `normalizePerformanceMetrics` gefiltert, damit
umbenannte oder entfernte Metrik-Schlüssel aus alten Sitzungen nicht durchschlagen.

## i18n

Die acht bestehenden Tile-Labels bleiben unverändert. Neu unter `serp.detail.kpi.*`:

- ein Label für das GSC-Klick-Tile
- eine Einheit für dessen gewählten Zeitraum, die den heutigen Suffix „· 28 Tage" ersetzt

Der bestehende Schlüssel `serp.detail.kpi.gscClicks` beschreibt das 28-Tage-Fenster und wandert
mit der Caption an das Ø-Position-Tile; sein Text bleibt gültig.

Neu sind außerdem die Chart-Labels der neun Metriken im Registry (`label`, `chartLabel`), die
dort wie alle bestehenden Einträge als deutsche Literale stehen.

## Tests

**RED zuerst.** Bevor irgendetwas gebaut wird, wird der blockierende Defekt als Regressionstest
festgeschrieben: `scalePerformanceTrend` erhält `exactRank` über Wochen- und Monats-Buckets.
Dieser Test muss erst rot sein.

Danach, in `shared/utils/__tests__/project-performance-chart.test.ts`:

- ein Fall je Aggregationsklasse: `serpMovement` summiert, `competitorsPresent` mittelt,
  `bestRankRolling` nimmt das Minimum, `worstRankRolling` das Maximum, `searchVolume` den
  letzten Wert des Buckets
- bestehende Metriken behalten ihr Verhalten: `clicks` summiert, `visibilityScore` mittelt,
  `position` bleibt impressions-gewichtet
- `clicks` als `undefined` bricht weder Gruppierung noch CTR-Berechnung

In `server/services/serp/__tests__/`:

- Rolling-Funktionen: volles Fenster, unvollständiges Fenster ergibt `null`, Lücken im
  Rang-Array, konstanter Rang ergibt Spannweite 0
- `serpMovement` ist am ersten Tag des Zeitraums `null`
- `searchVolume` rollt Monatswerte korrekt aus; Monat ohne Eintrag ergibt `null`

Für das Chart:

- Band-Polygon: Punktfolge vorwärts/rückwärts, Segmentierung an `null`, Lauf der Länge 1
  erzeugt kein Polygon
- Band und `exactRank`-Linie teilen die Domain: gleicher Rangwert ergibt gleiche y-Koordinate

Auf Seitenebene (`app/pages/project-serp-keyword-detail.test.ts`):

- alle neun Tiles sind selektierbar, jedes mit genau einer Metrik
- `accent-color` wird durchgereicht
- das GSC-Klick-Tile zeigt die Summe über den gewählten Zeitraum, nicht das 28-Tage-Fenster
- ein Toggle, der die Auswahl leeren würde, ändert nichts
- Metrik- und Skalen-Auswahl werden persistiert

### Bestehende Tests, die diese Arbeit umkehrt

Drei Fälle in `app/pages/project-serp-keyword-detail.test.ts` halten den heutigen Zustand fest
und müssen bewusst mitgeändert werden — sie sind Entscheidungsprotokolle, keine zufälligen
Assertions:

1. _„does not map the GSC clicks field into chart data it cannot render correctly"_ — prüft
   `not.toMatch(/clicks:\s*point\.gscClicks/)`. Diese Spec führt genau diese Zuordnung ein. Test
   und der ihn begründende Kommentarblock werden umgekehrt: Die Begründung von damals
   („`clicks` ist ein Pflichtfeld, also wäre jede Zuordnung falsch") entfällt mit der Lockerung
   des Typs.
2. _„renders eight KPI cards"_ — nagelt die `cardKeys`-Liste auf acht Einträge fest. Wird auf
   neun erweitert, mit `gscClicks` am Ende.
3. _„refuses to deselect the last chart metric"_ — die Assertion bleibt gültig, der erklärende
   Kommentar („Exactly one KPI card (exactRank) is selectable") wird falsch und wird ersetzt.

Der Fall _„shows the GSC average position as a caption on the current-rank card"_ bleibt
unverändert gültig und ist der Grund, warum `gscAvgPosition` nicht verschoben wird.

## Reihenfolge

1. Regressionstest für `exactRank` bei Wochen-/Monatsskala (rot)
2. `aggregation` ins Registry, `scalePerformanceTrend` liest es, Allowlist entfällt (grün)
3. `inverted` und `domain` ins Registry, `PrototypeTrendChart` liest sie
4. `clicks` optional, drei Konsumenten mit `?? 0` absichern
5. Rolling-Funktionen in `ranking-shapes.ts`
6. `RankHistoryPoint` erweitern, `history.ts` füllt die neuen Felder
7. Neun Registry-Einträge inklusive Band-Eintrag
8. Band-Rendering in `PrototypeTrendChart`
9. Tile-Verdrahtung: neuntes Tile, 3-Spalten-Raster, Akzentfarbe, verengter `metric`-Typ
10. Persistenz für Metrik-Auswahl und Skala

Schritte 1-4 sind Vorarbeit am geteilten Chart-Code und betreffen alle Seiten, die
`PrototypeTrendChart` nutzen. Sie werden einzeln verifiziert, bevor SERP-spezifische Arbeit
darauf aufsetzt.

## Offener Aufräumpunkt

Während der Analyse entstand eine Wegwerf-Testdatei unter
`shared/utils/__tests__/scale-check.test.ts`. Sie ist durch den Regressionstest in Schritt 1
abgelöst und vor Beginn der Umsetzung zu löschen.
