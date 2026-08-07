# SERP Rank Tracker — Frontend-Aufbau

**Datum:** 2026-07-15
**Status:** Vorschlag / Planung
**Kontext:** Frontend-Schicht zu
[`2026-07-15-serp-rank-tracker-suite-design.md`](./2026-07-15-serp-rank-tracker-suite-design.md)
und [`2026-07-15-dataforseo-serp-provider-design.md`](./2026-07-15-dataforseo-serp-provider-design.md).
Referenz-Prototyp: `docs/prototypes/serp-rankings/index.html` (enthält bereits
View `rankings`, Keyword-Detail mit SERP/Wettbewerber/Volumen, „Keyword verfolgen",
Settings „SERP-Tracking").

Leitprinzip: **Nichts neu erfinden, was es schon gibt.** Wir spiegeln exakt das
bestehende Muster der GSC-Seiten (`app/pages/project/[project]/…` mit `layout: app`,
`useProjectData`, `Prototype*`-Komponenten, Route-Query-Filter, i18n de/en,
Visual-Prototype-Mock-Daten).

---

## 1. Informationsarchitektur & Navigation

Neue Einträge in `app/components/app/AppSidebar.vue`, Gruppe **ANALYSE** (unter
„Suchanfragen", da inhaltlich benachbart):

```
ANALYSE
  Suchanfragen        (bestehend, GSC)
  SERP-Rankings   ←   neu   lucide:trending-up
  Wettbewerber    ←   neu   lucide:swords
  Sichtbarkeit    ←   neu   lucide:eye          (Share of Voice, ab Phase 3)
  Keyword-Gruppen     (bestehend — greift auf tracked_keywords mit)
  …
PROJEKT
  SERP-Tracking   ←   neu   lucide:radar        (Settings: Keywords/Device/Location/Frequenz)
  Settings            (bestehend)
```

Bewusste Trennung: **„Suchanfragen" = GSC-Wahrheit** (Klicks/Impressionen/Ø-Pos),
**„SERP-Rankings" = gemessener Tagesrang**. Beide zeigt später der Blended View
(Phase 6) zusammen — die Trennung in der Nav bleibt, weil die Datenherkunft
unterschiedlich ist.

---

## 2. Seiten-/Routen-Karte

Neue Dateien unter `app/pages/project/[project]/` (gleiches `definePageMeta({
middleware: "auth", layout: "app" })`-Muster):

| Route                      | Datei                        | Inhalt                                                                                                                                               |
| -------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `…/rankings`               | `rankings/index.vue`         | Keyword-Liste mit Rang, Δ, Buckets (gained/dropped/stable), Volumen, SERP-Feature-Badges; KPI-Karten; Gruppieren/Export/Filter-Toolbar               |
| `…/rankings/[keyword]`     | `rankings/[keyword].vue`     | **Rangverlauf-Chart** (invertierte Achse), Best/Worst/Ø, Volumen-Trend, SERP-Snapshot (Top-10/100 des Messtags), SERP-Features, Wettbewerber-Overlay |
| `…/competitors`            | `competitors/index.vue`      | Wettbewerber-Domains, Rang-Diff-Matrix, aus Top-100 hinzufügen (ab Phase 3)                                                                          |
| `…/visibility`             | `visibility/index.vue`       | Share-of-Voice-Verlauf je Gruppe/Projekt (ab Phase 3)                                                                                                |
| `…/settings/serp-tracking` | `settings/serp-tracking.vue` | Keyword-Verwaltung: hinzufügen/Bulk-Import, Device, Location, Frequenz, Pausieren; Kosten-/Kontingent-Anzeige                                        |

Die Keyword-Liste `rankings/index.vue` ist der Zwilling von `queries.vue` — gleicher
Aufbau (KPI-Grid + `PrototypeToolbar` + `PrototypeDataTable` + „Gruppieren"), nur
andere Spalten und Datenquelle.

---

## 3. Komponenten — Wiederverwendung vs. neu

**Direkt wiederverwenden (unverändert):**

- `PrototypePageHeader`, `PrototypeToolbar`, `PrototypeDataTable`,
  `PrototypeDateRangeFilter`, `PrototypeSelectFilter` (→ Device-/Location-Filter),
  `MetricCard`, `PrototypeDistributionBar` (→ Rang-Buckets Top-3/10/100).
- `KeywordGroupForm` / Rule-Builder — Gruppen gelten für tracked_keywords mit.
- `useProjectEvents` (SSE) — für den „Messung läuft"-Zustand.

**Erweitern:**

- `PrototypeTrendChart` kann bereits `position` mit `lowerIsBetter` (Ø-Pos). Für den
  echten Rangverlauf **invertierte Y-Achse** (Position 1 oben) als Chart-Scale-Option
  ergänzen — die Chart-Utils in `utils/project-performance-chart.ts` liefern die
  Basis. Kein neues Chart-Framework.

**Neu (klein, fokussiert):**

- `SerpFeatureBadge.vue` — Icon-Pill je Feature (Snippet, PAA, Local Pack …).
- `RankDeltaCell.vue` — Rang-Δ mit Farb-Ton (Grün↑ bei kleinerer Position),
  nutzt bestehendes `metricChangeTone(..., { lowerIsBetter: true })`.
- `SearchVolumeCell.vue` — Volumen + Mini-Sparkline (12-Monats-Trend).
- `SerpSnapshotList.vue` — die Top-100 des Messtags, eigene Domain hervorgehoben,
  „als Wettbewerber verfolgen"-Aktion je Zeile.
- `TrackKeywordDialog.vue` — Einzeln/Bulk-Keywords + Device + Location.
- `CompetitorMatrix.vue` + `ShareOfVoiceChart.vue` (Phase 3).
- `SerpTrackingCostMeter.vue` — Kontingent/Budget-Anzeige (Guardrails aus §6 des
  DataForSEO-Specs sichtbar machen).

---

## 4. Datenschicht (Composables & API)

Analog zu `useProjectData`, aber eigener Composable, um die GSC-Ladepfade nicht
aufzublähen:

```ts
// app/composables/useKeywordRankings.ts
useKeywordRankings(projectId, filters /* device, location, dateRange, group */)
  → { rankings, rankingsSummary, buckets }        // Liste + KPIs
useKeywordRankingDetail(projectId, keywordId, filters)
  → { history, serpSnapshot, features, competitors, volume }
useCompetitors(projectId) / useShareOfVoice(projectId, filters)
```

- Gleiches `useAsyncData`-Muster mit **filter-abhängigen Cache-Keys** (Device +
  Location + Zeitraum + Gruppe müssen in den Key — genau wie der Kommentar in
  `useProjectData` zur Query-Filter-Falle mahnt).
- **Visual-Prototype-Mode:** Mock-Daten `app/data/serp-rankings.ts` +
  `app/data/competitors.ts`, damit `?prototype`-Views ohne Backend rendern
  (Muster wie `~/data/queries`).
- **API-Endpunkte**, die das Frontend anspricht (Backend-Spec liefert sie):
  `GET /api/projects/[cuid]/rankings`,
  `GET /api/projects/[cuid]/rankings/[keyword]`,
  `GET /api/projects/[cuid]/competitors`,
  `GET /api/projects/[cuid]/visibility`,
  `POST /api/projects/[cuid]/tracked-keywords` (hinzufügen/Bulk),
  `POST /api/projects/[cuid]/tracked-keywords/[id]/recheck` („jetzt prüfen").

**Wichtig — Normalisierung ist im Frontend unsichtbar:** die UI arbeitet
ausschließlich mit **projekt-scoped `tracked_keywords`**. Die geteilte technische
Einheit (§3.1 Suite-Spec) bleibt Backend-intern; nach außen wählt der Nutzer nur
Keyword + Device + Location, das Backend dedupliziert.

---

## 5. Zentrale UX-Flows

1. **Keyword verfolgen** — `TrackKeywordDialog`: Einzel/Bulk-Textarea, Device- &
   Location-Auswahl (Defaults aus Projekt). Nach Absenden erscheint die Zeile
   sofort im Zustand „erste Messung läuft" — das Backend stößt **automatisch** eine
   Erstmessung an (kein Button); die UI zeigt den Fortschritt via **SSE**
   (`useProjectEvents`, gleiche Mechanik wie GSC-Sync, ADR-008) bis das Postback
   (~5 Min) eintrifft.
2. **Aus GSC übernehmen** — Aktion in `queries.vue`/Keyword-Detail: bestehende
   GSC-Query → tracked_keyword (Keyword vorbefüllt). Brücke zwischen den zwei Welten.
3. **Kein generischer „Jetzt prüfen"-Button.** Bewusst weggelassen (~5 Min statt
   sofort, Tages-Granularität, Kosten pro Klick — siehe DataForSEO-Spec §2). Ein
   **rate-limitierter** manueller Refresh (max. 1×/Tag/Keyword, für „Tracking
   eingefroren") ist optional und **Post-MVP**.
4. **Wettbewerber wählen** — im SERP-Snapshot je Top-100-Zeile „verfolgen"; taucht
   danach als Overlay im Rangverlauf und in der Wettbewerber-Matrix auf.
5. **Gruppieren/Filtern/Export** — identisch zu `queries.vue` (Toolbar-Muster
   inkl. `?`-Query-State und CSV-Export-Link).

---

## 6. Chart-Detail: Rangverlauf

- **Invertierte Y-Achse** (1 oben, 100 unten) — kleinere Position = besser.
- Grün/Rot-Ton bereits über `metricChangeTone(delta, { lowerIsBetter: true })`
  (in `utils/prototype-format.ts` genutzt).
- **Annotations-Overlay** wiederverwenden: `PrototypeTrendChart` kann bereits
  Annotation-Marker — Content-/Technik-Änderungen erscheinen auf dem Rangverlauf
  (Gap #10).
- **Blended View (Phase 6):** zweite Serie „GSC-Klicks/CTR" auf sekundärer Achse im
  selben Chart — „Rang 4, aber CTR wie Position 8".

---

## 7. Phasen-Zuordnung (Frontend folgt dem Backend)

| Backend-Phase          | Frontend-Lieferung                                                                                                               |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 0 Fundament            | `settings/serp-tracking.vue` + `TrackKeywordDialog` (Keywords anlegen, noch ohne Daten)                                          |
| 1 Collection + Volumen | `rankings/index.vue` + `rankings/[keyword].vue` (Rang, Volumen, SERP-Features; automatische Erstmessung via SSE-Pending-Zustand) |
| 2 Rank-UI              | Rangverlauf-Chart (invertiert) + SERP-Snapshot + Buckets + Annotations-Overlay                                                   |
| 3 Wettbewerber         | `competitors/index.vue`, `visibility/index.vue`, Overlay im Detail                                                               |
| 4 Geo                  | Location-Selektor überall + Mehrfach-Location je Keyword                                                                         |
| 5 Alerts               | Alert-Regeln in `settings/serp-tracking.vue`; Status-/Verlauf-Badges                                                             |
| 6 Differenzierung      | Blended-View-Toggle, Intent-Badge, Kannibalisierungs-Hinweis                                                                     |

---

## 8. i18n, Tests, Konsistenz

- Neue Strings in `i18n/locales/{de,en}.ts`; **de ist Default** (UI-Sprache wie
  „Suchanfragen", „Ø Position").
- Tests im bestehenden Stil: Page-Level-Vitest wie
  `app/pages/project-top-tabs.test.ts` / `project-performance-*.test.ts` für die
  neuen Routen (Sichtbarkeit der Nav-Einträge, Bucket-Berechnung, invertierte
  Achse, SSE-Pending-Zustand).
- Farbtokens & Layout aus dem bestehenden Theme; keine neuen Design-Primitives.

---

## 9. Gemeinsames Dashboard (GSC × SERP)

**Verdikt: Ja — und es ist die bestehende „Performance"-Übersicht
(`app/pages/project/[project]/index.vue`, Nav ÜBERBLICK), erweitert. Kein zweites
Dashboard.** Diese Seite ist bereits die Projekt-Landingpage und bringt alles mit,
worauf SERP-Daten andocken: KPI-Kartenreihe, **Mehr-Metriken-Trendchart mit
persistierter Auswahl**, Trend-Tabellen und — verräterisch — schon eine
Ranking-Kartenreihe „Keywords Top 1/3/10", die heute aus der **GSC-Ø-Position**
abgeleitet ist.

### Leitprinzip: SERP ist das Rückgrat, GSC das Overlay

**SERP hat immer Daten, GSC nur ab und an** (Suite-Spec §1). Das bestimmt den
Aufbau des Dashboards:

- **Die durchgehende Zeitreihe kommt aus SERP.** Die X-Achse des Trendcharts und
  die „hat dieses Keyword Daten?"-Wahrheit richten sich nach der lückenlosen
  SERP-Messung — **nicht** nach GSC.
- **GSC-Serien werden als Overlay aufgelegt, wo vorhanden** — sichtbar **gelückt**
  (gepunktete/segmentierte Linie, fehlende Tage bleiben leer). **Niemals über
  GSC-Lücken hinweg interpolieren** — sonst suggeriert das Chart Klicks an Tagen,
  an denen GSC schlicht nichts berichtet hat.
- **SERP-only ist der Normalfall, nicht der Ausnahmezustand.** Ohne GSC-Verbindung
  zeigt das Dashboard ein vollständiges SERP-Bild; die GSC-Sektionen zeigen einen
  dezenten „GSC verbinden für Klick-Daten"-Hinweis statt eines Fehler-Leerzustands.
- **Empty-States pro Quelle, nicht global:** Ein Tag mit SERP-Rang aber ohne
  GSC-Zeile ist normal — die Rang-Kachel zeigt Daten, die Klick-Kachel „—".

### Der entscheidende Ehrlichkeits-Punkt: unterschiedliche Abdeckung

GSC und SERP dürfen **nicht still vermischt** werden — sie messen verschiedene
Universen:

- **GSC „Keywords Top 10"** = _alle_ Queries, für die die Domain erscheint
  (Tausende), Ø-Position, ~2–3 Tage Lag.
- **SERP „Keywords Top 10"** = nur die _kuratierten, getrackten_ Keywords, exakter
  Tagesrang.

Stünden beide unkommentiert nebeneinander, fragt der Nutzer zu Recht, warum die
Zahlen abweichen. Regel: **jede Kennzahl trägt ihre Herkunft** („Google Search
Console" vs. „SERP-Tracking"), und die bestehenden GSC-abgeleiteten Top-1/3/10-
Karten werden **nicht** still durch SERP ersetzt, sondern durch **getrennte,
gelabelte** SERP-Karten ergänzt.

### Konkreter Aufbau (auf vorhandener Infra)

1. **Zwei klar getrennte KPI-Reihen mit Quelle-Label.** GSC-Reihe bleibt
   (Klicks/Impressionen/CTR/Ø-Pos). Neue SERP-Reihe: getrackte Keywords, **exakter
   Ø-Rang**, **Sichtbarkeit/Share of Voice**, Keywords Top-3/10 (getrackt),
   Rang-Bewegungen ↑/↓.
2. **Ein Chart, mehr Serien — SERP durchgehend, GSC gelückt.**
   `PrototypeTrendChart` hat bereits eine persistierte Metrik-Auswahl
   (`selectedPerformanceMetrics`, `PERFORMANCE_CHART_METRICS`). Wir **ergänzen
   SERP-Metriken** (exakter Ø-Rang, Sichtbarkeit) als weitere wählbare Serien →
   der Nutzer overlayed GSC-Klicks mit SERP-Sichtbarkeit auf **einer** Zeitachse.
   SERP-Serien werden **durchgehend** gezeichnet, GSC-Serien **gelückt** (keine
   Interpolation über fehlende Tage). Kein neues Chart, nur ein erweitertes
   Metrik-Set + eine „gapped line"-Option für Overlay-Serien.
3. **„Bewegungen"-Karte** — größte Rang-Gewinne/-Verluste (SERP, gained/dropped)
   neben den bestehenden GSC-Trend-Tabellen; gleiches Tab-/DataTable-Muster.
4. **Blended-Insight-Panel (Phase 6)** — der eigentliche Mehrwert des _gemeinsamen_
   Dashboards: pro Keyword GSC×SERP gejoint → „Rang stark, CTR schwach"
   (Title/Snippet-Chance) und „Rang gefallen → Klicks folgen" (Frühwarnung). Das
   kann **kein** reiner Rank-Tracker und **keine** reine GSC-Ansicht allein.
5. **Graceful Degradation — SERP-only ist die Basislinie** (wie die
   Capability-Matrix der Architektur): **Tracking ohne GSC** → volles SERP-Bild,
   GSC-Sektionen mit dezentem „GSC verbinden für Klick-Daten"-Hinweis. GSC-only-
   Projekt (noch keine getrackten Keywords) → SERP-Sektion mit CTA „SERP-Tracking
   einrichten". Jede Sektion rendert unabhängig mit eigenem Empty-State.

### Backend-Anschluss

Ein Endpoint bleibt die Quelle der Landingpage: `ProjectOverviewData` /
`overview.get.ts` um SERP-Felder erweitern (`trackedKeywordCount`,
`avgExactRank`, `visibility`, `serpKeywordsTop3/10`, `rankMovers`, sowie
SERP-Serien im `trend[]`). **Die `trend[]`-Achse wird SERP-getrieben aufgebaut
(lückenlos), GSC-Metriken werden per normalisiertem Keyword left-gejoint** — Tage
ohne GSC-Zeile bleiben im Serien-Wert `null` (nicht `0`), damit das Chart korrekt
lückt statt zu interpolieren. Das Frontend bleibt **eine** Seite mit einem
Composable-Aufruf — kein zweiter Ladepfad, nur mehr Felder.

---

## 10. Offene Frontend-Fragen

1. **„SERP-Rankings" und „Suchanfragen" getrennt** lassen (empfohlen) oder in der
   Nav zu einem Menüpunkt mit Umschalter (GSC ↔ SERP) fusionieren?
2. **Standard-Device/Location** je Projekt — im Onboarding abfragen oder aus der
   GSC-Property ableiten?
3. Rang-Buckets: Schwellen Top-3/10/100 fix oder konfigurierbar?
4. Dashboard: die heutigen GSC-abgeleiteten „Keywords Top 1/3/10"-Karten
   beibehalten und um gelabelte SERP-Karten ergänzen (empfohlen) — oder langfristig
   auf echten SERP-Rang umstellen, wo Tracking existiert (andere Abdeckung!)?
