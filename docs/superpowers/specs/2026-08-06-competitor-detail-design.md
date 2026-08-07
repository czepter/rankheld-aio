# Competitor Detail — Design

**Datum:** 2026-08-06
**Betrifft:** neue Route `app/pages/project/[project]/serp-tracking/competitors/[competitor].vue`
**Status:** entworfen, abgenommen im Brainstorming
**Vorgänger:** `docs/superpowers/specs/2026-08-06-competitors-board-design.md`

## Problem

Das Board beantwortet „wo stehe ich im Feld". Es kann nicht beantworten, **warum** ein bestimmter
Konkurrent vorn liegt. Dafür fehlt heute überhaupt eine Route: unterhalb von `competitors/` gibt es
nur `index.vue`, und aus der Board-Rangliste führt kein Weg tiefer.

Die entscheidende Information liegt bereits in den Daten und wird zweimal weggeworfen:

- `resolveCompetitorRanking()` (`server/services/serp/competitors.ts:80-90`) reduziert jedes
  SERP-Item auf `rank` und verwirft `url` und `title`.
- Damit lässt sich sagen „sie stehen auf 2, du auf 28", aber nicht „sie haben dafür eine eigene
  Unterseite, bei dir rankt die Leistungsübersicht".

## Ziele

Eine Seite pro getracktem Konkurrenten, die vier Fragen in dieser Reihenfolge beantwortet:

| Frage                                                       | Zone                   |
| ----------------------------------------------------------- | ---------------------- |
| Wie groß ist der Abstand, in beide Richtungen?              | Direktvergleich        |
| Hole ich auf oder falle ich zurück?                         | Verlauf gegeneinander  |
| Bei welchen Keywords, und mit welcher Seite?                | Keyword-Duelle         |
| Welche Struktur trägt ihren Vorsprung, was hat sich bewegt? | Ihre Seiten + Bewegung |

**Nicht-Ziele:** kein Crawling fremder Seiten; keine Content-Analyse; keine Backlink-Daten. Alles
hier stammt aus SERP-Items, die bereits gespeichert sind.

## Einstiege

- Domain-Zelle der Board-Rangliste
- Spaltenkopf der Board-Matrix

Route: `/project/:projectId/serp-tracking/competitors/:competitorCuid`, gebaut über `localePath()`.
`competitorCuid` ist der `cuid` aus `tracked_competitors` — derselbe Wert, den `[id].delete`
bereits als Pfadparameter nimmt.

## Datenlage

Zusätzlich zum Board wird nur ein Feldpaar gebraucht, das schon in denselben Zeilen liegt:

- `SerpResultItem` trägt `{ rank, url, domain, title }` (`shared/types/serp-rankings`). `toItems()`
  gibt sie vollständig zurück; erst `resolveCompetitorRanking` schneidet sie weg.
- Für die **eigene** rankende Seite existiert ein interner Datensatz. Die Zuordnung
  `Ranking-URL → Seiten-CUID` ist bereits gelöst und wird unverändert übernommen:
  `normalizePageUrl()` + `projectPagePath()` aus `app/utils/project-page-paths.ts`, gefüttert aus
  `GET /api/projects/:cuid/pages/options` — exakt wie `keywords/index.vue:195-208`.

## Architektur

### Server

**Neue Funktion in `server/services/serp/competitors.ts`:**

```ts
export type CompetitorKeywordItem = {
  trackedKeywordCuid: string;
  keyword: string;
  rank: number | null;
  url: string | null;
  title: string | null;
  volume: number | null;
};

export function resolveCompetitorItems(
  byKeyword: ReadonlyMap<string, KeywordEntry>,
  normalizedDomain: string,
): CompetitorKeywordItem[];
```

Bewusst eine **Schwesterfunktion**, nicht eine Erweiterung von `resolveCompetitorRanking`. Deren
Rückgabetyp hat vier Aufrufer (`listCompetitorsWithSummary`, `suggestCompetitorDomains`, die
Keyword-Detail-Snapshots, die Charakterisierungstests); ihn zu verbreitern zieht Änderungen durch
alle vier, ohne dass einer die neuen Felder braucht. `resolveCompetitorRanking` wird als dünner
Wrapper über `resolveCompetitorItems` reimplementiert, damit die Domain-Matching-Logik nur einmal
existiert.

**Neuer Service:** `server/services/serp/competitor-detail.ts`

```
buildCompetitorDetail(projectId, rootUrl, competitorCuid, { startDate, endDate, compare })
  → CompetitorDetail | null      // null = dieser cuid gehört nicht zu diesem Projekt
```

Ein Scan über dasselbe Zeitfenster wie das Board, aber nur mit **zwei** Teilnehmern statt sieben.
Dieselben Repository-Methoden: `listDateItemsBySerpKeywordIdsInRange`, `findByIds`,
`findVolumesByNormalizedKeywords`.

**Neuer Endpoint:** `server/api/projects/[cuid]/competitors/[id]/detail.get.ts`

Query-Parameter identisch zum Board (`startDate`, `endDate`, `compare`) über
`getProjectPerformanceRequestFilters`. Liefert 404, wenn `buildCompetitorDetail` `null` gibt.

Antwortform:

```ts
type CompetitorDetailResponse = {
  ownDomain: string;
  competitor: {
    id: string;
    domain: string;
    label: string | null;
    rank: number; // Platz im gesamten Feld, für "Platz 1 von 7"
    participantCount: number;
  };
  meta: {
    overlapCount: number;
    keywordCount: number;
    lastMeasuredAt: string | null;
  };
  duel: {
    visibility: {
      own: number;
      rival: number;
      ownDeltaVsComparison: number | null;
      rivalDeltaVsComparison: number | null;
    };
    avgPosition: { own: number | null; rival: number | null };
    coverage: { own: number; rival: number; rivalOnlyKeywordCount: number };
    headToHead: { ownWins: number; rivalWins: number; ties: number };
  };
  series: {
    date: string;
    own: { visibility: number; avgPosition: number | null; coverage: number };
    rival: { visibility: number; avgPosition: number | null; coverage: number };
  }[];
  keywords: {
    cuid: string;
    keyword: string;
    volume: number | null;
    own: { position: number | null; url: string | null; title: string | null };
    rival: {
      position: number | null;
      url: string | null;
      title: string | null;
    };
    gap: number | null; // rival.position − own.position, null wenn beide fehlen
    gapScore: number; // volumengewichtet, Sortierung
  }[];
  rivalPages: {
    url: string;
    title: string | null;
    keywordCount: number;
    avgPosition: number | null;
  }[];
  movements: {
    cuid: string;
    keyword: string;
    direction: "gained" | "lost";
    ownFrom: number | null;
    ownTo: number | null;
    rivalFrom: number | null;
    rivalTo: number | null;
  }[];
};
```

Die Antwort enthält **keine** internen Seitenrouten. Die Zuordnung `URL → Seiten-CUID` bleibt im
Client, wo `pages/options` ohnehin geladen wird — sonst müsste der Endpoint eine zweite
Domänengrenze überqueren, nur um einen String zu bauen.

### Frontend

| Komponente                       | Aufgabe                                               |
| -------------------------------- | ----------------------------------------------------- |
| `CompetitorDuelStrip.vue`        | Vier Kacheln mit beiden Zahlen plus Verhältnisbalken. |
| `CompetitorDuelChart.vue`        | Zwei Linien plus rot hinterlegter Rückstandsbereich.  |
| `CompetitorKeywordDuelTable.vue` | Keyword-Duelle inklusive beider Seiten-Zellen.        |
| `CompetitorRivalPages.vue`       | Ihre stärksten Seiten.                                |
| `CompetitorMovementList.vue`     | Führungswechsel im Zeitraum.                          |

`CompetitorDuelChart` ist **nicht** `CompetitorTrendChart` aus dem Board mit zwei Serien: der
Rückstandsbereich (die rote Fläche zwischen den Linien, wo der Konkurrent führt) existiert nur hier
und wäre bei sieben Linien bedeutungslos. Gemeinsame Achsen- und Skalenhilfen wandern nach
`shared/utils/competitor-board.ts`, die Darstellung nicht.

## Zonen im Detail

### Header

Breadcrumb „Performance › Konkurrenten › allefotografen.de". Titel ist die Domain, daneben ein
ruhiger Chip „Platz 1 von 7". Actions: `AppPrototypeDateRangeFilter` (dieselbe Instanz wie
überall), „Umbenennen", „Nicht mehr tracken" als leiser Ghost-Button. **Kein Primary-Button** —
auf dieser Seite gibt es keine anlegende Handlung.

Meta-Zeile: `Überschneidung bei N von M Keywords · zuletzt gemessen <Datum> · Vergleich mit <Modus>`.

### Zone 1 — Direktvergleich

Vier Kacheln: Sichtbarkeit, Ø-Position, Abdeckung, direkte Duelle. Jede zeigt **beide Zahlen
nebeneinander** plus einen zweifarbigen Balken, der das Verhältnis trägt, plus eine Zeile Klartext
(„7,6 Punkte zurück · Abstand schrumpft").

Getrennte Zahlen an getrennten Orten zwingen zum Kopfrechnen; hier ist der Abstand selbst die
Aussage. Gelb steht für die eigene Seite, Grau für den Konkurrenten — dieselbe Zuordnung wie im
Board-Chart.

Die direkten Duelle (`ownWins` / `rivalWins` / `ties`) verwenden `classifyCompetitorCell` aus
`shared/utils/competitor-board.ts`, damit „gleichauf" hier dieselben ±2 bedeutet wie in der
Board-Matrix.

### Zone 2 — Verlauf gegeneinander

Zwei Linien über den gewählten Zeitraum, Metrik-Umschalter wie im Board. Der Zeitraum, in dem der
Konkurrent vorn lag, ist rot hinterlegt. Die Frage ist hier nicht „wo stehe ich im Feld", sondern
„hole ich auf" — die Fläche beantwortet sie, ohne dass man Kurven vergleichen muss.

### Zone 3 — Keyword-Duelle

Spalten: Keyword · Vol. · du · sie · Abstand · **deine Seite** · **ihre Seite**.

Beide Seiten-Spalten rendern `AppRankingPageCell`: Titel als erste Zeile, Pfad darunter gedämpft.
Der Titel sagt, worum es auf der Seite geht, der Pfad nur, wo sie liegt.

- **Deine Seite** verlinkt intern auf `/onpage/pages/:cuid`, ohne Icon — aufgelöst über
  `normalizePageUrl` gegen `pages/options`, genau wie `keywords/index.vue`. Findet sich kein
  Datensatz (nie gecrawlt, Redirect, 404), fällt die Zelle auf den externen Link zurück; das ist
  das eingebaute Verhalten von `AppRankingPageCell` und wird nicht umgangen.
- **Ihre Seite** öffnet extern in neuem Tab, mit `↗`. Es gibt keinen internen Datensatz für eine
  fremde Domain, und so ein Link vorzutäuschen wäre eine Lüge über die eigene Datenlage.

Rankt eine Seite nicht, steht dort `serp.keywordsPage.rankingPage.none` („keine Seite rankt") statt
eines leeren Feldes. Bei einem Keyword, wo der Konkurrent auf 1 steht und man selbst gar nicht
rankt, ist genau das die Erkenntnis.

Default-Sortierung: größter Rückstand, volumengewichtet — dieselbe `competitorGapScore`-Funktion
wie die Board-Matrix, nur mit einem einzigen Konkurrenten in der Liste. Weitere Sortierungen:
Volumen, Veränderung.

Die angezeigte Abstandszahl (`gap`) ist `rival.position − own.position`, wobei eine fehlende
Position als `UNRANKED_POSITION` (101) eingesetzt wird — sonst hätte ausgerechnet die deutlichste
Zeile („sie auf 1, du gar nicht") keinen Wert. `gap` ist nur dann `null`, wenn **beide** Seiten
nicht ranken; die Zeile zeigt dann `—` und sortiert ans Ende. Positive Werte heißen „du vorn",
negative „du hinten", und das Vorzeichen wird immer mitgeschrieben.

`movements[].direction` ist ebenfalls aus Projektsicht benannt: `gained` = die Führung ging an
dich, `lost` = an den Konkurrenten.

Das Keyword verlinkt intern auf
`/project/:projectId/serp-tracking/rankings/:trackedKeywordCuid`.

### Zone 4 — Ihre Seiten und Bewegung

Zweispaltig.

**Links — ihre stärksten Seiten:** aggregiert über das `url`-Feld der SERP-Items, Titel aus
`title`. Spalten: Seite (`AppRankingPageCell`, extern) · Keywords · Ø-Position. Zeigt die Struktur
hinter dem Vorsprung: eine Unterseite je Nische statt einer Sammelseite.

**Rechts — Bewegung im Zeitraum:** nur **Führungswechsel**, also Keywords, bei denen
`classifyCompetitorCell` zwischen Vergleichsfenster und heute von `ahead` nach `behind` gekippt ist
oder umgekehrt. Keine bloßen Positionsänderungen.

Das ist der Bewegungs-Feed, der im Board-Brainstorming als eigene Zone verworfen wurde. Hier
funktioniert er, weil er auf ein Duell begrenzt ist und deshalb nicht zum Rauschen wird. Gibt es
keine Wechsel, steht das als Satz da („Sonst keine Wechsel im Zeitraum"), nicht als leere Liste.

## Farb- und Hierarchieregeln

Es gelten die Regeln des Board-Specs, mit einer Präzisierung: auf dieser Seite gibt es **keinen
Primary-Button**, also erscheint `--primary` nur als eigene Chart-Linie, eigene Positionszahl und
eigene Balkenhälfte. Grün/Rot bleibt dem Wettbewerbsstand vorbehalten. Der Abstandswert trägt immer
sein Vorzeichen, damit Farbe nie allein die Richtung transportiert.

## Zustände

| Zustand                                                                       | Verhalten                                                                                                                                                        |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Unbekannter oder fremder `competitorCuid`**                                 | 404 vom Endpoint, Seite zeigt eine Nicht-gefunden-Ansicht mit Rückweg zum Board.                                                                                 |
| **Keine Überschneidung** (der Konkurrent rankt bei keinem getrackten Keyword) | Direktvergleich und Verlauf werden ausgeblendet; stattdessen ein Satz, dass es im Zeitraum keine gemeinsamen Keywords gab, plus Hinweis auf den Zeitraum-Filter. |
| **Keine Messung im Zeitraum**                                                 | Wie im Board: Hinweis auf den nächsten Messlauf statt leerer Achse.                                                                                              |
| **Keine Führungswechsel**                                                     | Satz statt leerer Liste.                                                                                                                                         |
| **Laden**                                                                     | Zonenweise Skeletons.                                                                                                                                            |
| **Fehler**                                                                    | Zonenweise; der Header inklusive „Nicht mehr tracken" bleibt bedienbar.                                                                                          |

## Skalierung

Günstiger als das Board: derselbe Zeilenscan, aber die Reduktion läuft über zwei Teilnehmer statt
über alle. Die Zusatzkosten sind `url`/`title` im Speicher zu behalten statt sie zu verwerfen —
bei 24 Keywords × ~90 Messtagen unkritisch.

`rivalPages` ist eine Gruppierung über bereits geladene Items, keine zusätzliche Abfrage.

Beim Zwölf-Monats-Zeitraum gelten die Maßnahmen aus dem Board-Spec unverändert: nur `series` läuft
über das volle Fenster, ab 90 Tagen in Wochen gebucketet.

## i18n

Neuer Unterbaum `serp.competitors.detail.*` in `i18n/locales/de.ts` und `en.ts`. Die Seiten-Zellen
verwenden die bestehenden Schlüssel unter `serp.keywordsPage.rankingPage.*` (`untitled`, `none`,
`openInNewTab`, `openPageDetail`) — sie werden nicht dupliziert, weil `AppRankingPageCell` sie
selbst auflöst.

## Tests

- `shared/utils/__tests__/competitor-board.test.ts` — erweitert um die Führungswechsel-Erkennung
  (`ahead → behind` und zurück, plus „keine Änderung, wenn beide Zustände `tie` sind").
- `server/services/serp/__tests__/competitors.test.ts` — `resolveCompetitorItems` gibt `url` und
  `title` zurück; `resolveCompetitorRanking` liefert danach dieselben Werte wie vorher
  (Regressionsschutz für den Wrapper).
- `server/services/serp/__tests__/competitor-detail.test.ts` — Duell-Zählung gegen die ±2-Schwelle;
  `rivalPages`-Gruppierung mit derselben URL bei mehreren Keywords; `movements` nur bei echtem
  Wechsel; `null` bei fremdem `competitorCuid`; leere Überschneidung.
- `server/api/projects/__tests__/competitors-endpoints.test.ts` — erweitert um `detail.get`:
  401 ohne Session, 404 bei fremdem Konkurrenten, Filter-Durchreichung.
- Komponententests je neuer Komponente, nach der Quelltext-Konvention dieses Repos
  (`readFileSync` + `toContain`), inklusive der beiden Standardprüfungen: alle Texte über `$t`,
  keine deutschen Zeichen im Quelltext.
- `app/pages/project-serp-competitor-detail.test.ts` — eigene Seite verlinkt intern, fremde extern;
  Keyword verlinkt auf die Rankings-Detailroute; kein Primary-Button auf der Seite.

## Offene Punkte

Keine blockierenden. Ein Vergleich gegen **mehrere** Konkurrenten gleichzeitig (statt einem) ist
bewusst ausgeschlossen — dafür ist die Board-Matrix da.
