# SERP Rank Tracker — Complete Frontend Design (Phasen 2–6)

**Datum:** 2026-07-18
**Status:** Vorschlag / Planung — genehmigt zur Plan-Erstellung
**Ersetzt/erweitert:** [`2026-07-15-serp-rank-tracker-frontend-design.md`](./2026-07-15-serp-rank-tracker-frontend-design.md)
(das war die High-Level-IA; dieses Dokument ist der ausführbare, datei-genaue Bauplan).
**Kontext-Specs:** [`2026-07-15-serp-rank-tracker-suite-design.md`](./2026-07-15-serp-rank-tracker-suite-design.md),
[`2026-07-15-dataforseo-serp-provider-design.md`](./2026-07-15-dataforseo-serp-provider-design.md).
**Referenz-Prototyp:** `docs/prototypes/serp-rankings/index.html` (8 Views).

Leitprinzip unverändert: **Nichts neu erfinden, was es schon gibt.** Wir spiegeln das
bestehende GSC-Muster (`app/pages/project/[project]/…`, `AppPrototype*`-Komponenten,
`useAsyncData`-Filter-Cache, i18n de/en, Visual-Prototype-Mock-Daten).

---

## 0. Ausgangslage (Phase 0/1 bereits geliefert, Commit `4e22839`)

**Geliefert:** Datenmodell (`serp_keywords`/`tracked_keywords`/`serp_rankings`/
`keyword_search_volume`), DataForSEO-Provider + Postback, `rankings/index.vue`
(einfache Liste), `settings/serp-tracking.vue` (Bulk-Add, Device, Pending-Zeichen),
Endpunkte `GET rankings`, `GET/POST tracked-keywords`, `POST serp/postback/[secret]`.

**Einschränkungen des Gelieferten (dieses Dokument behebt sie):**

- `rankings/index.vue` — keine klickbaren Zeilen, keine Bucket-Verteilung, keine
  farbige Δ-Zelle, keine echte Toolbar, kein Volumen-Sparkline. Strings hart-codiert DE.
- `settings/serp-tracking.vue` — **kein SSE**; Pending hängt an manuellem `refresh()`.
- Keine Detail-, Wettbewerber-, Sichtbarkeits-, Dashboard-Blend-Seite.
- Chart kann **weder feste invertierte Achse noch Lücken-Linien**.

### Vier gesperrte Produktentscheidungen (2026-07-18)

1. **Umfang:** alle Phasen 2–6 (ein Spec, danach Plan pro Phase; Phase 2 zuerst).
2. **Navigation:** „SERP-Rankings" und „Suchanfragen" bleiben **getrennt** (nicht
   als Performance-Unter-Tab wie im Prototyp — dessen Tab-Modell wird verworfen).
3. **Dashboard:** GSC-abgeleitete „Keywords Top 1/3/10"-Karten **bleiben**, SERP-Karten
   kommen **zusätzlich und gelabelt** daneben (jede Kennzahl trägt ihre Quelle).
4. **i18n:** neue SERP-Seiten bekommen **echte Locale-Keys** (`serp`-Namespace,
   de default). Bestehende GSC-Seiten bleiben hart-codiert (kein Fremd-Refactor).

### Zwei gesperrte Wettbewerber-Entscheidungen (2026-07-18)

5. **Speicher:** Wettbewerber-Rang wird **on-read abgeleitet** aus der geteilten
   Top-100 (`serp_rankings`) — keine `competitor_rankings`-Tabelle, kein Extra-Fetch.
6. **Phasing:** Phase 3 wird gesplittet — **3a Wettbewerber** (Matrix + Overlay,
   on-read) vor **3b Sichtbarkeit/Share of Voice** (braucht CTR-Kurve × Volumen).

---

## 1. Fundament-Arbeiten (landen VOR/MIT Phase 2)

Geteilte Infrastruktur, von der alle Phasen-Seiten abhängen. Zwei Punkte sind echte
Engineering-Arbeit, kein Glue.

### 1a. Chart-Engine — feste invertierte Achse + Lücken-Linie

Dateien: `shared/utils/project-performance-chart.ts`, `app/components/app/PrototypeTrendChart.vue`.

- **Feste invertierte Achse (1 oben → 100 unten).** Die Invertierungs-Verdrahtung
  existiert bereits Ende-zu-Ende (`inverted`-Flag), ist aber hart auf
  `metric.key === "position"` verdrahtet und **skaliert auf Daten-Min/Max**. Rang-Chart
  braucht **feste Grenzen**: optionale `minValue`/`maxValue` in
  `PerformanceChartPointOptions` + `chartValueDomain` ergänzen. Klein, isoliert.
- **Lücken-Linie (NEU, echte Chart-Fähigkeit).** Heute verbindet die Polyline über
  `null`-Werte hinweg (interpoliert). Die Ehrlichkeitsregel §9 (nie über GSC-Lücken
  interpolieren) braucht **Null-Segment-Splitting** in `buildPerformanceChartPoints`:
  aus einer `points`-Zeichenkette werden mehrere `<polyline>`-Segmente, unterbrochen
  an jedem `null`. Neue Serien-Option `gapped: boolean`.
- **Neue Metriken** `exactRank` (feste inverse Achse) + `visibility` in
  `PERFORMANCE_CHART_METRICS` (shared) + `PerformanceChartMetric`-Union.

### 1b. Datenschicht — neue Composables (Cache-Key-Disziplin!)

Analog `useProjectData`, aber getrennte Ladepfade. **Kritisch:** der dokumentierte
„query-filter trap" — der `useAsyncData`-Key MUSS Device + Location + Zeitraum + Gruppe
enthalten, sonst bedient ein Fetch für einen Filter veraltete Daten an einen anderen.

```ts
// app/composables/useKeywordRankings.ts
useKeywordRankings(projectId, filters)      // Liste + Summary + Buckets
useKeywordRankingDetail(projectId, keywordId, filters, { competitors?: string[] })
useCompetitors(projectId, filters)          // Matrix + Vorschläge (Phase 3a)
useShareOfVoice(projectId, filters)         // SoV-Serie (Phase 3b)
```

### 1c. Live-Pending via SSE

`serp-tracking.vue` hat heute **kein SSE**. Neu:

- `serp-measurement-complete`-Event in `shared/types/events.ts` (Union + `EventType`).
- Emit aus `server/api/serp/postback/[secret].post.ts` nach idempotentem Upsert
  (an alle Projekte des `serp_keyword_id` gefächert).
- Frontend: `useProjectEvents` + entprelltes `refresh()` (Muster aus
  `settings/syncs.vue:141-150`). „Messung läuft"-Zeile kippt live auf echten Rang.

### 1d. i18n + Mock-Daten

- Neuer `serp`-Namespace in `i18n/locales/{de,en}.ts` (verschachtelt wie `account`,
  de default) für **alle** neuen + bestehenden SERP-Strings.
- Mock-Fixtures `app/data/serp-rankings.ts`, `app/data/serp-keyword-detail.ts`,
  `app/data/serp-competitors.ts` → `?prototype`-Views rendern ohne Backend.

---

## 2. Navigation

`app/components/app/AppSidebar.vue`, Gruppe ANALYSE:

```
Suchanfragen        (bestehend, GSC)
SERP-Rankings       (geliefert)          lucide:trending-up
Wettbewerber    ←   neu, Phase 3a        lucide:swords
Sichtbarkeit    ←   neu, Phase 3b        lucide:eye
Keyword-Gruppen     (bestehend)
```

Gruppe PROJEKT: `SERP-Tracking` (geliefert). Jede SERP-Seite trägt eine **In-Page-Tab-Leiste**
(Rankings · Wettbewerber · Sichtbarkeit) für laterale Bewegung — Nav bleibt flach.

---

## 3. Phasen-Deliverables

### Phase 2 — Rank-UI (MVP-Slice, zuerst)

**`rankings/index.vue` aufrüsten:**

- Klickbare Zeilen (`AppPrototypeDataTable rowTo` → Detail).
- `RankDeltaCell` (farbiges ↑↓ via `metricChangeTone(_, {lowerIsBetter:true})`).
- `AppPrototypeDistributionBar` für Buckets Top-3 / 4-10 / 11-100 / nicht rankend.
- Echte Toolbar: Gruppen-Select, Device-Segmented (Alle/Desktop/Mobil), Date-Range.
- `SearchVolumeCell` (Volumen + 12-Monats-Sparkline), `SerpFeatureBadge`-Pills.

**`rankings/[keyword].vue` (neu):**

- Rang-Verlauf-Chart mit **fester invertierter Achse**; Best/Worst/Ø-KPIs.
- `SerpSnapshotList` (Top-100 des Messtags, eigene Domain hervorgehoben, Zeilen-Aktion
  „als Wettbewerber verfolgen" — Wiring jetzt, Wirkung ab 3a).
- SERP-Feature-Chip-Set (vorhanden = teal, fehlend = grau durchgestrichen).
- „Realitäts-Check": GSC Ø-Position vs. exakter SERP-Rang (zwei Balken, Erklärtext).
- Annotations-Overlay auf dem Rang-Chart.

**Neue Komponenten:** `RankDeltaCell`, `SearchVolumeCell`, `SerpFeatureBadge`,
`SerpSnapshotList`, `TrackKeywordDialog` (Rechts-Slide-Over: Begriff mit Dup-Hinweis,
Zielseite, Markt-Chips read-only, Zyklus, Kostenschätzung).

**Neue Endpunkte / DTOs:**

- `GET .../tracked-keywords/[id]` → `KeywordRankingDetail`
  (Meta, Best/Worst/Ø-Rang, GSC-Klicks + Δ, GSC-Ø-Pos, aktuelle Features).
- `GET .../tracked-keywords/[id]/history?range=` → `RankHistoryPoint[]`
  (`{date, rank|null, gscClicks|null}`; SERP lückenlos, GSC gelückt).
- `GET .../tracked-keywords/[id]/snapshot` → `SerpSnapshot` (`SerpResultItem[]` +
  `ownRank`, `ownDomain`, `features`, `measuredAt`).

### Phase 3a — Wettbewerber (on-read)

**Kern-Einsicht — Wettbewerber sind kostenlos:** Wettbewerber-Rang = `ownRankForDomain(
items, competitorDomain)` gegen die **bereits gespeicherte geteilte Top-100** —
**dieselbe Helper-Funktion wie der eigene Rang**, **kein zusätzlicher Fetch**. Ein
Per-Domain-Tracker zahlt pro Wettbewerber; Rankheld zahlt nichts. Laut kommunizieren.

**Datenmodell (nur Domain):** `competitors` = `{ id, projectId, domain, label?, color,
createdAt }`. Rang/Δ/SoV werden **on-read abgeleitet** — keine `competitor_rankings`-Tabelle.

**Drei Einstiegs-Wege:**

1. SERP-Snapshot-Zeile → „als Wettbewerber verfolgen".
2. Auto-Vorschlag: Domains, die über die Top-100 der getrackten Keywords häufig
   wiederkehren, frequenz-sortiert, Ein-Klick — gratis (Daten liegen schon vor).
3. Manuell: Domain eintippen auf der Wettbewerber-Seite.

**Views:**

- `competitors/index.vue` — **Matrix**: Zeilen = getrackte Keywords, Spalten = du +
  je Wettbewerber, Zellen = Rang (grün wenn du vorn, rot wenn Wettbewerber vorn) + Δ7T.
  Pro-Wettbewerber-KPI-Strip (Ø-Rang, Keywords-vorn/-hinten). Domain-Manager
  (add/remove/color + Vorschlagsliste).
- Overlay auf `rankings/[keyword].vue`: Wettbewerber-Rang-Linien auf derselben
  invertierten Achse (Multi-Serie, geteilte Domain-Farben).

**Komponenten:** `CompetitorMatrix.vue`, `CompetitorManager.vue`, geteilte
Farb-Chip-Legende (Matrix + Detail-Overlay).

**Endpunkte / DTOs:**

- `GET .../competitors` → `{ competitors: CompetitorDto[], matrix: CompetitorMatrixRow[],
suggestions: CompetitorSuggestion[] }`
- `POST .../competitors {domain}` · `PATCH .../competitors/[id] {label?,color?}` ·
  `DELETE .../competitors/[id]`
- `GET .../tracked-keywords/[id]/history?competitors=id,id` → Wettbewerber-Serien.
- DTOs: `CompetitorDto {id,domain,label,color,avgRank,keywordsAhead,keywordsBehind}`,
  `CompetitorMatrixRow {keywordId,keyword,ownRank,cells:[{competitorId,rank,delta}]}`,
  `CompetitorSuggestion {domain,appearances,avgRank}`.

### Phase 3b — Sichtbarkeit / Share of Voice

**SoV-Formel (fest, keine Hand-Wave):** pro Keyword: Position → CTR-Kurven-Gewicht
(Pos 1 ≈ 1,0 abfallend, außerhalb Top-100 = 0) × `searchVolume`. Summe je Domain über
alle getrackten Keywords, normalisiert auf %-Anteil über die getrackte Domain-Menge.
Exakte CTR-Konstanten werden im Implementierungs-Plan fixiert (Start: geglättete
organische CTR-Kurve, Pos 1≈0,30 / 2≈0,15 / 3≈0,10 / … / 10≈0,02 / 11-100 linear→0).

- `visibility/index.vue` — SoV-Verlauf du vs. Wettbewerber je Gruppe/Projekt.
- Keyword-Gruppen-Detail bekommt SERP-Aggregat-Panel (Bucket-Verteilung + Gruppen-Ø-Rang-
  Trend + Mitglieder) — hier landet die `group`-View des Prototyps.
- Komponente `ShareOfVoiceChart.vue`.
- `GET .../visibility` → `{ domains, series: ShareOfVoicePoint[] }`,
  `ShareOfVoicePoint {date, shares:{domainId:pct}}`.

### Phase 4 — Geo

Location-Selektor-Komponente überall (aus Projekt-Markt-Config geseedet), Mehrfach-Location
je Keyword in `TrackKeywordDialog` + Settings.

### Phase 5 — Alerts + Kosten

Alert-Regel-Editor in `settings/serp-tracking.vue` (Schwelle, Top-N-Übertritt,
Wettbewerber-Überholung), Status-/Verlauf-Badges. `SerpTrackingCostMeter` (Quota/Budget)
als Settings-Panel — der DataForSEO-Konsolen-View des Prototyps wird als Voll-Admin **verschoben**.

### Phase 6 — Differenzierung

Blended-View-Toggle auf Dashboard + Detail („Rang 4, CTR wie Pos 8"), Intent-Badge,
Kannibalisierungs-Hinweis.

---

## 4. Gemeinsames Dashboard (GSC × SERP) — additiv & gelabelt

`app/pages/project/[project]/index.vue`:

- GSC-abgeleitete `rankingMetricCards` (index.vue:782-797) **unverändert lassen**.
- **Zweite, gelabelte SERP-KPI-Reihe** ergänzen (Ø exakter Rang, Sichtbarkeit/SoV,
  SERP Top-3/10, Bewegungen). Jede Karte trägt Quelle („GSC" vs. „SERP-Tracking").
- `ProjectOverviewData.trend[]` + `overview.get.ts` erweitern: **SERP-getriebene
  Backbone-Achse** (lückenlos), GSC per normalisiertem Keyword **left-gejoint**,
  Lücken-Tage = `null` (nicht `0`) → Lücken-Linie (1a). Neue SERP-Serien wählbar.
- „Bewegungen"-Karte (größte Rang-Gewinne/-Verluste) neben den Trend-Tabellen.

**Anschluss:** ein Ladepfad bleibt (`useProjectData` → `overview.get.ts`), nur mehr
Felder: `trackedKeywordCount`, `avgExactRank`, `visibility`, `serpKeywordsTop3/10`,
`rankMovers`, SERP-Serien im `trend[]`.

---

## 5. Projekt-Markt-Konfiguration (löst §10.2 der alten Spec)

Prototyp „Markt einmal pro Projekt" → Projekt-Level-SERP-Settings-Block
(Location/Language/Device/Default-Zyklus + Aktiv-Toggle) in `settings/serp-tracking.vue`.
Defaults **aus GSC-Property-Land geseedet** wenn verbunden, sonst DE-Defaults
(`2276`/`de`/`desktop`). Neu `GET/PUT .../serp-settings`. Warnung: Markt-Änderung legt
neue globale Keywords an (Begriff+Location+Language), alte Verläufe bleiben am alten Markt.

---

## 6. Aufgelöste Mikro-Entscheidungen

- **Rang-Buckets fest** Top-3/10/100 für MVP (konfigurierbar = post-MVP).
- **Wettbewerber = eigene Seite** (Matrix); die Wettbewerber-Teile des Prototyp-`group`-
  Views wandern ins Keyword-Gruppen-Detail (3b).
- **DataForSEO-Admin-Konsole verschoben**; Kosten-Meter jetzt als Settings-Panel.
- **Prototyp-`page`-View** (Keywords, für die eine Seite rankt) — Nice-to-have, post-MVP.

---

## 7. Neue Shared-Types (`shared/types/serp-rankings.ts` erweitern)

Fehlen heute, hier definiert (Frontend + Backend einigen sich vorab):
`KeywordRankingDetail`, `RankHistoryPoint`, `SerpSnapshot`, `CompetitorDto`,
`CompetitorMatrixRow`, `CompetitorSuggestion`, `ShareOfVoicePoint`, `SerpTrackingSettings`.
`RankBucket` existiert bereits (unbenutzt) — jetzt für Bucket-Verteilung nutzen.

---

## 8. i18n, Tests, Konsistenz

- Neuer `serp`-Namespace de/en; de default.
- Tests im bestehenden Stil (Page-Level-Vitest wie `project-performance-*.test.ts`):
  Nav-Sichtbarkeit, Bucket-Berechnung, feste invertierte Achse, Lücken-Linie
  (kein Interpolieren über `null`), SSE-Pending-Übergang, `ownRankForDomain`-Matrix-Ableitung,
  SoV-Formel-Kanten (Pos außerhalb Top-100 → 0).
- Farbtokens & Layout aus dem bestehenden Theme; keine neuen Design-Primitive.

---

## 9. Implementierungs-Zerlegung (ein Plan pro Phase)

Reihenfolge — jeder eigenständig auslieferbar, Frontend folgt Backend:

1. **Fundament + Phase 2** (ein Plan): 1a–1d + Rankings-Liste-Aufwertung + Detail-Seite
   - `TrackKeywordDialog`. Der eigenständige MVP.
2. **Phase 3a** — Wettbewerber-Matrix + Overlay (on-read).
3. **Phase 3b** — Sichtbarkeit/SoV + Gruppen-SERP-Aggregat.
4. **Phase 4** — Geo. **Phase 5** — Alerts + Kosten-Meter. **Phase 6** — Blended/Intent/Kannibalisierung.

Dieser Frontend-Spec definiert **alle Endpunkt-Contracts vorab**, damit Backend- und
Frontend-Pläne sich einig sind. Der erste Implementierungs-Plan (Fundament + Phase 2)
wird direkt im Anschluss via `writing-plans` erstellt.
