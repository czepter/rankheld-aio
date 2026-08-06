# Competitors Board — Design

**Datum:** 2026-08-06
**Betrifft:** `app/pages/project/[project]/serp-tracking/competitors/index.vue`
**Status:** entworfen, abgenommen im Brainstorming

## Problem

Die Seite heißt „Competitors", zeigt aber überwiegend eine unbegrenzte Liste von Domains, die
noch _nicht_ getrackt werden. Bei 24 getrackten Keywords entstehen 25+ Vorschlagszeilen, jede mit
zwei gleich prominenten Buttons. Die eigentliche Konkurrenz-Tabelle liegt darunter, oft leer.

Konkrete Defekte der Ist-Seite:

1. **Discovery verdrängt Analyse.** Die Vorschlagsliste (`index.vue:199-217`) ist unbegrenzt,
   unsortierbar, ungefiltert. Cutoff ist `occurrenceCount >= 3` (`competitors.ts:201`).
2. **Keine Entscheidungsgrundlage.** Pro Vorschlag steht nur „(N Treffer)". Ob eine Domain ein
   echter lokaler Wettbewerber oder ein Verzeichnis ist, lässt sich nicht erkennen.
3. **Keine Hierarchie.** „Hinzufügen" ist 25× als Primary-Button gerendert; „Ablehnen" — permanent,
   schreibt in `tracked_competitor_declines` — ist gleich prominent.
4. **Kein Vergleich.** Der Baseline-Streifen (`index.vue:227-232`) ist Fließtext aus „Label: Wert",
   ohne Delta, ohne Zeitachse, außerhalb der Wertung.
5. **Zeit fehlt vollständig.** Es gibt keinen Endpoint, der Konkurrenz-Entwicklung liefert.

## Ziele

Die Seite beantwortet vier Fragen, geschichtet statt nebeneinander:

| Frage                              | Zone                                       |
| ---------------------------------- | ------------------------------------------ |
| Wie groß ist mein Anteil, Tendenz? | Verlaufschart                              |
| Wo stehe ich im Feld?              | Rangliste                                  |
| Wo genau verliere ich, gegen wen?  | Keyword × Konkurrent-Matrix                |
| Wen sollte ich beobachten?         | Discovery-Panel (aus der Hauptfläche raus) |

**Nicht-Ziele:** kein Bewegungs-Feed als eigene Zone (Bewegung lebt in der Δ-Spalte);
keine Generalisierung von `PrototypeTrendChart`; keine Änderung an Ingestion oder Schema.

## Annahmen

- 5–10 getrackte Konkurrenten pro Projekt.
- 10–30 getrackte Keywords pro Projekt. Die Matrix passt damit ohne Virtualisierung auf den Screen.

Beide Annahmen sind Auslegungsgrundlage, keine harte Grenze. Verhalten darüber siehe
„Skalierung".

## Datenlage

Alles Nötige liegt bereits vor:

- `serpRankingRepo.listBySerpKeywordIds(ids, sinceDate)` (`server/repositories/serp-ranking.repo.ts:220`)
  liefert alle Ranking-Zeilen im Zeitfenster mit vollem `items`-JSON, `ORDER BY date DESC`.
- `latestSerpItemsByKeyword()` (`server/services/serp/competitors.ts:33`) lädt genau diese Daten,
  **verwirft aber alle Tage außer dem neuesten** (`competitors.ts:51-54`).
- `summarizeCompetitor()` liefert `visibilityScore` mit derselben volumengewichteten CTR-Kurve wie
  das Projekt-KPI — Konkurrenz-Zahlen sind direkt mit den eigenen vergleichbar.
- `resolveCompetitorRanking(byKeyword, domain)` ist domain-agnostisch. Die **eigene Domain** kann
  unverändert durch dieselbe Funktion laufen; sie ist datenmäßig nur ein weiterer Domain-String.

Neu ist also keine Query und keine Berechnungslogik, sondern eine andere **Reduktion** derselben
Daten plus die eigene Domain als impliziter Teilnehmer.

## Architektur

### Server

**Neuer Service:** `server/services/serp/competitor-board.ts`

```
buildCompetitorBoard(projectId, rootUrl, { startDate, endDate, compare })
  → { ownDomain, participants, series, ranking, matrix, meta }
```

Ein einziger Pass über die Ranking-Zeilen des gewählten Zeitraums. Teilnehmerliste =
`[ownDomain, ...trackedCompetitorDomains]`. Für jeden Teilnehmer und jeden Messtag wird
`resolveCompetitorRanking` + `summarizeCompetitor` angewandt.

Getrennte Endpoints wären falsch: sie würden denselben teuren Scan zwei- bis dreimal fahren.

**Neuer Endpoint:** `server/api/projects/[cuid]/competitors/board.get.ts`

Query-Parameter sind dieselben wie auf allen GSC/SERP-Seiten (`startDate`, `endDate`, `compare`),
normalisiert über `normalizeProjectPerformanceFilters`. Die Seite hält keinen eigenen
Zeitraum-State.

Antwortform:

```ts
type CompetitorBoardResponse = {
  ownDomain: string;
  meta: {
    competitorCount: number;
    keywordCount: number;
    lastMeasuredAt: string | null;
  };
  series: {
    domain: string;
    own: boolean;
    points: {
      date: string;
      visibility: number;
      avgPosition: number | null;
      coverage: number;
    }[];
  }[];
  ranking: {
    domain: string;
    label: string | null;
    id: string | null;
    own: boolean;
    rank: number;
    visibility: number;
    visibilityDelta: number | null;
    avgPosition: number | null;
    coveragePct: number;
    overlapCount: number | null;
  }[];
  matrix: {
    keywords: {
      cuid: string;
      keyword: string;
      volume: number | null;
      gapScore: number;
    }[];
    domains: string[];
    cells: (number | null)[][]; // [keywordIndex][domainIndex], null = nicht in Top 100
  };
};
```

`ranking[].id` ist `null` für die eigene Domain (kein `tracked_competitors`-Datensatz, daher kein
Entfernen-Button). `overlapCount` ist `null` für die eigene Domain — „gemeinsame Keywords mit sich
selbst" ist bedeutungslos.

Die Matrix liefert **rohe Positionen**, keine Gewinn/Verlust-Klassifikation. Die Farblogik ist
Präsentation und gehört ins Frontend, damit sich der Schwellwert (±2) ändern lässt, ohne den
Endpoint anzufassen.

**Bestehende Endpoints bleiben unverändert.** `index.get`, `index.post`, `[id].delete`,
`suggestions.get`, `decline.post` werden weiterhin genutzt — `index.get` von der
Keyword-Detail-Seite über `snapshot.ts`, die Suggestions vom Discovery-Panel.

**Suggestions werden angereichert.** `suggestCompetitorDomains()` bekommt zusätzlich
`totalKeywordCount` (für „7 von 24") und ein `kind: "site" | "directory"`-Feld, abgeleitet aus
`AGGREGATOR_DOMAIN_BLOCKLIST`-Nachbarschaft bzw. einer Heuristik über Auftreten bei vielen
unabhängigen Keywords. Ein Verzeichnis wird weiterhin angezeigt, aber gekennzeichnet.

### Frontend

Neue Komponenten unter `app/components/app/`:

| Komponente                       | Aufgabe                                                                                                  |
| -------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `CompetitorTrendChart.vue`       | n Linien, geteilte Zeitachse, Hover-Tooltip. Kein Annotations-System, keine Bars, keine Metrik-Registry. |
| `CompetitorRankingTable.vue`     | Rangliste mit gepinnter Eigen-Zeile und Δ-Spalte.                                                        |
| `CompetitorMatrix.vue`           | Keyword × Konkurrent, Farbklassifikation, Sortierung, Filter.                                            |
| `CompetitorSuggestionsPanel.vue` | Discovery als Sheet/Popover hinter „Vorschläge (N)".                                                     |

`PrototypeTrendChart.vue` wird **nicht** generalisiert. Sie hängt an `PERFORMANCE_CHART_METRICS`,
Annotations und einer Bars+Line-Darstellung, ist auf dem aktuellen Branch bereits modifiziert, und
ein Umbau würde Regressionen auf der Performance-Seite riskieren, die nicht Teil dieses Auftrags
ist. Eine zweite, kleinere Chart-Komponente ist billiger als eine generische.

Reine Rechenlogik (Farbklassifikation, Lückensortierung, Serien-Downsampling) liegt in
`shared/utils/competitor-board.ts` und ist ohne Vue testbar.

## Zonen im Detail

### Header

`AppPrototypePageHeader` mit Breadcrumb „Performance › Konkurrenten". Actions-Slot, in dieser
Reihenfolge:

1. `AppPrototypeDateRangeFilter` — identisch zu `rankings/index.vue:451`, `queries.vue:348`,
   `pages/index.vue:205`. Presets aus `PROJECT_PERFORMANCE_PERIOD_OPTIONS`.
2. „Vorschläge (N)" — sekundärer Button, öffnet das Discovery-Panel.
3. „＋ Konkurrent hinzufügen" — der **einzige** Primary-Button der Seite.

Darunter eine Meta-Zeile: `N Konkurrenten · M Keywords · zuletzt gemessen <Datum> · Vergleich mit
<Modus>`.

### Zone 1 — Verlauf

SoV-Chart über den gewählten Zeitraum. Metrik-Umschalter (Sichtbarkeit / Ø-Position / Abdeckung)
als Segmented Control rechts im Zonenkopf.

Farbregel: **nur die eigene Linie trägt Farbe** (`--primary`). Konkurrenten sind Graustufen,
abgestuft nach Rang. Labels sitzen am Linienende, keine separate Legende. Bei Ø-Position ist die
Y-Achse invertiert (1 oben).

### Zone 2 — Rangliste

Spalten: Platz · Domain · Sichtbarkeit · Δ vs. Vergleichszeitraum · Ø-Position · Abdeckung ·
gemeinsame Keywords · Entfernen.

**Die eigene Domain ist fest die erste Zeile**, abgesetzt durch eine kräftigere Trennlinie, mit
Label „deine Domain". Die Platz-Spalte zeigt den echten Rang als `2 / 7` — die Zeile wandert nach
oben, die Wertung nicht. Sortiert der Nutzer nach einer anderen Spalte, bleibt die eigene Zeile
oben und der Platz-Wert rechnet sich auf die neue Sortierung um.

Die Eigen-Zeile darf **nicht** einsortiert und per CSS nach oben geschoben werden: bei sortierbarer
Tabelle landete sie je nach Spalte an anderer Stelle im DOM, und Screenreader/Tastaturnavigation
bekämen eine andere Reihenfolge als das Auge. `AppPrototypeDataTable` besitzt bereits
`rowSortsLast` (`PrototypeDataTable.vue:39`) für Zeilen, die die Wertung verlassen; die Eigen-Zeile
bekommt das spiegelbildliche `rowSortsFirst`. Damit steht sie tatsächlich als erste im DOM, in
jedem Sortierzustand. Bestehende Aufrufer bleiben unberührt, weil der Prop optional ist.

Δ folgt dem Vergleichsmodus des Zeitraum-Filters (`compare: "previous" | "year"`), nicht einem fest
verdrahteten 7-Tage-Fenster.

### Zone 3 — Keyword × Konkurrent

Zeilen = Keywords, Spalten = Teilnehmer, eigene Spalte zuerst und umrandet. Zellinhalt ist die
echte Position, `—` wenn nicht in den Top 100.

Farbkodierung (drei Zustände, keine Intensitätsstufen, keine Pfeile):

| Zustand          | Bedingung                           | Fläche  |
| ---------------- | ----------------------------------- | ------- |
| du liegst vorn   | eigene Position mindestens 3 besser | grün    |
| gleichauf        | Differenz ≤ 2                       | neutral |
| du liegst hinten | Konkurrent mindestens 3 besser      | rot     |

Rankt die eigene Domain gar nicht, zählt das als „hinten" gegen jeden platzierten Konkurrenten.
Rankt keiner von beiden, bleibt die Zelle unmarkiert.

Steuerung: Sortierung (größte Lücke / Volumen / A–Z) und ein Toggle „nur wo ich verliere".
Default ist **größte Lücke, volumengewichtet** —

```
gapScore = Σ über Konkurrenten: max(0, ownPosition − competitorPosition) × log10(volume + 10)
```

Ohne Volumengewichtung stünde ein Keyword mit 10 Suchen/Monat oben, nur weil man dort auf Platz 90
steht. Fehlt das Volumen, wird `volume = 0` gesetzt (Faktor 1), nicht die Zeile ausgeschlossen.

Für nicht platzierte Domains gilt in dieser Formel `position = 101` — sowohl für die eigene
Domain als auch für Konkurrenten. Ein Keyword, bei dem man selbst nicht rankt und drei Konkurrenten
in den Top 10 stehen, erhält damit den höchsten Lückenwert, statt durch `null` aus der Sortierung
zu fallen.

### Verlinkung

Das Board verlinkt ausschließlich nach innen, mit den Routen, die die übrigen SERP-Seiten schon
benutzen:

| Element                  | Ziel                                                             | Vorbild                                            |
| ------------------------ | ---------------------------------------------------------------- | -------------------------------------------------- |
| Keyword-Zeile der Matrix | `/project/:projectId/serp-tracking/rankings/:trackedKeywordCuid` | `rankings/index.vue:323`, `keywords/index.vue:233` |
| Domain in der Rangliste  | `/project/:projectId/serp-tracking/competitors/:competitorCuid`  | neu, siehe Detailseiten-Spec                       |
| Spaltenkopf der Matrix   | dieselbe Konkurrenten-Detailseite                                | neu                                                |

Alle Routen laufen durch `localePath()`. Das Board zeigt **keine Seiten-Zellen** — die eigene und
die fremde rankende Seite gehören zum Duell und damit auf die Detailseite; im Board wäre eine
siebte Spalte mit URLs nur Lärm.

### Zone 4 — Discovery

Im Seitenfluss steht nur ein Satz plus „Ansehen":
„12 Domains tauchen regelmäßig in deinen Suchergebnissen auf — 3 davon in mehr als 5 Keywords."

Die Liste selbst liegt in einem Panel (Sheet von rechts), geöffnet über den Header-Button oder
„Ansehen". Pro Vorschlag: Domain, „7 von 24 Keywords", „Ø-Pos 5,2", bei Bedarf die Kennzeichnung
„Verzeichnis". „Tracken" ist sekundär gestylt, Ablehnen ist ein stilles `×`, nicht ein
gleichwertiger Button. Erste 5 sichtbar, Rest über „N weitere anzeigen".

## Farb- und Hierarchieregeln

Diese Regeln gelten für die ganze Seite und sind der Grund, warum die Ist-Seite unlesbar ist:

- **`--primary` (Gelb) erscheint genau zweimal:** beim Button „Konkurrent hinzufügen" und als
  eigene Chart-Linie. Nichts anderes.
- **Grün/Rot ist reserviert für Wettbewerbsstatus**, nicht für allgemeines gut/schlecht. Die
  Rangliste trägt deshalb kein Farbcoding außer den Δ-Werten.
- **Keine verschachtelten Cards.** Zonen trennen sich über Abstand und Titel. Rahmen tragen nur
  Chart und Tabellen; innerhalb der Matrix trägt allein die Zelle Fläche.

Farbe ist nie der einzige Träger einer Aussage: die Matrix-Zelle zeigt immer die Zahl, die
Δ-Spalte immer das Vorzeichen.

## Zustände

| Zustand                                   | Verhalten                                                                                                                                                                                                                                              |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **0 Konkurrenten**                        | Board wird nicht gerendert. Stattdessen ein lehrender Empty State mit den drei stärksten Vorschlägen inline und „Konkurrent hinzufügen". Das ist der einzige Ort, an dem die Vorschlagsliste die Hauptfläche bekommen darf — dort ist sie die Aufgabe. |
| **Konkurrenten, aber noch keine Messung** | Rangliste und Matrix zeigen `—`, Chart zeigt einen Hinweis auf den nächsten Messlauf statt einer leeren Achse.                                                                                                                                         |
| **0 Vorschläge**                          | Discovery-Satz und Header-Badge werden ausgeblendet, nicht mit „0" gerendert.                                                                                                                                                                          |
| **Laden**                                 | Skeleton in Zonenform (Chartfläche, Tabellenzeilen, Matrixraster), kein Spinner über der ganzen Seite.                                                                                                                                                 |
| **Fehler**                                | Zonenweise. Fällt der Board-Endpoint aus, bleiben Header und Discovery bedienbar.                                                                                                                                                                      |

## Skalierung

Der einzige echte Skalierungspunkt ist der Zeitraum-Filter: er erlaubt bis zu 12 Monate, während
`RECENT_RANKINGS_LOOKBACK_DAYS` (90) das bisherige Maß war. Bei 12 Monaten × 24 Keywords sind das
grob 8.700 Ranking-Zeilen mit vollem `items`-JSON pro Request.

Gegenmaßnahmen:

1. **Nur der Chart braucht Historie.** Rangliste und Matrix arbeiten auf dem letzten Messtag; die
   Δ-Spalte braucht genau einen zusätzlichen Vergleichspunkt. Der Scan über den vollen Zeitraum
   fließt ausschließlich in `series`.
2. **Downsampling ab 90 Tagen:** Serienpunkte werden zu Wochen zusammengefasst. Das begrenzt die
   Antwortgröße; die DB-Last bleibt.
3. **`withDbRetry`** um die Board-Query, wie bei den anderen zeitfensternden Abfragen. `serp_rankings`
   ist laut Repo-Kommentar (`serp-ranking.repo.ts:124-130`) kein Hypertable, aber die Abfrage bleibt
   eine Zeitbereichs-Abfrage über viele Zeilen, und der Retry-Pfad ist etabliert.

Reicht das nicht, ist der nächste Schritt eine vorberechnete Tagesaggregation je
`(projectId, domain, date)` — bewusst **nicht** Teil dieses Entwurfs.

Bei mehr als 30 Keywords bleibt die Matrix funktionsfähig: die Default-Sortierung nach `gapScore`
stellt die relevanten Zeilen nach oben, der Rest ist scrollbar. Virtualisierung wird erst
eingebaut, wenn ein Projekt sie erzwingt.

## i18n

Alle Texte über `serp.competitors.*` in `i18n/locales/de.ts` und `en.ts`. Neue Schlüssel für
Zonentitel, Matrix-Legende, Sortier- und Filterlabels, Pin-Label, Empty States. Keys, die nur die
alte Vorschlagstabelle betreffen, werden mit dem Umbau entfernt.

## Tests

- `shared/utils/__tests__/competitor-board.test.ts` — Farbklassifikation inklusive Randfälle
  (Differenz genau 2 und 3, eigene Domain ungerankt, beide ungerankt), `gapScore` inklusive
  fehlendem Volumen, Downsampling-Grenze bei 90 Tagen.
- `server/services/serp/__tests__/competitor-board.test.ts` — Board-Aufbau mit eigener Domain als
  Teilnehmer, Δ gegen beide Vergleichsmodi, leere Teilnehmerliste, Keywords ohne Messung.
- `server/api/projects/__tests__/competitors-endpoints.test.ts` — erweitert um `board.get`:
  Projektzugehörigkeit, Filter-Normalisierung, 401 ohne Session.
- `app/pages/project-serp-competitors.test.ts` — erweitert: gepinnte Eigen-Zeile bleibt bei
  Umsortierung erste Zeile; Empty State bei 0 Konkurrenten; Discovery-Panel öffnet und schließt.
- `app/components/app/CompetitorMatrix.test.ts`, `CompetitorRankingTable.test.ts`,
  `CompetitorTrendChart.test.ts`.

## Offene Punkte

Keine blockierenden. Die Konkurrenten-**Detailseite** ist bewusst nicht Teil dieses Entwurfs und
hat einen eigenen Spec: `docs/superpowers/specs/2026-08-06-competitor-detail-design.md`. Das Board
liefert dorthin nur die Einstiege (Domain in der Rangliste, Spaltenkopf der Matrix).
