# SERP Rank Tracker Suite — Gap-Analyse & Feature-Plan

**Datum:** 2026-07-15
**Status:** Vorschlag / Planung
**Referenz-Wettbewerber:** [Screpy Rank Tracker](https://screpy.com/feature/rank-tracker/)

Ziel dieses Dokuments: den funktionalen Abstand zwischen Rankheld heute und einem
echten SERP-Rank-Tracker (Referenz: Screpy) benennen und eine phasenweise
Feature-Suite planen, die die Lücke schließt — auf Basis der **bereits
vorhandenen** Infrastruktur (Browserless/Playwright, BullMQ + Cron,
TimescaleDB-Hypertables, Keyword-Gruppen, Ziel-Seiten, Annotations, E-Mail,
MCP, SSE).

---

## 1. Der Kern-Unterschied in einem Satz

> **Rankheld misst heute nur, was die Google Search Console über die _eigene_
> Property berichtet. Screpy misst die _tatsächliche SERP_ — beliebige Keywords,
> exakte Tagesposition, Top-100-Ergebnisse, Wettbewerber, SERP-Features, Geo
> und Device.**

Das ist keine UI-Lücke, sondern eine **Datenquellen-Lücke**. Die aktuelle
Architektur (`docs/architecture/overview.md`) führt „SERP scraping" und
„Third-party rank tracking (Dataforseo, etc.)" ausdrücklich als **Non-Goals (v2)**.
Diese Suite hebt genau diese Grenze — als eigenständiges, additives Subsystem
neben dem GSC-Stack.

### Warum GSC-Daten kein Rank-Tracking sind

| Eigenschaft      | GSC (Rankheld heute)                             | Echte SERP (Screpy)                         |
| ---------------- | ------------------------------------------------ | ------------------------------------------- |
| Keyword-Auswahl  | nur Queries, für die die eigene Domain erscheint | **beliebige** Keywords, frei hinzufügbar    |
| Position         | **Ø-Position**, über Impressionen aggregiert     | **exakte** Position an Tag/Ort/Device       |
| Wettbewerber     | keine Daten                                      | Top-100 + verfolgte Konkurrenten            |
| SERP-Features    | nicht sichtbar                                   | Featured Snippet, PAA, Local Pack, Bilder … |
| Geo-Granularität | Land                                             | Land → Region → Stadt                       |
| Device           | Desktop/Mobile-Split (aggregiert)                | pro Device eigene SERP-Messung              |
| Aktualität       | ~2–3 Tage Lag                                    | täglich (bis stündlich)                     |
| Abdeckung        | ~1.000 Zeilen gedeckelt                          | so viele Keywords wie getrackt              |
| **Kontinuität**  | **nur an Tagen mit Impressionen → Lücken**       | **jeden Tag ein Datenpunkt → lückenlos**    |
| Voraussetzung    | GSC-OAuth verbunden                              | keine (läuft ab Keyword-Anlage)             |

**Fazit — die zentrale Asymmetrie (Leitprinzip der gesamten Suite):**

> **SERP hat _immer_ Daten, GSC nur _ab und an_.**

Wir messen jedes getrackte Keyword jeden Tag — garantiert ein Datenpunkt, auch
wenn die Domain nicht rankt („nicht in Top-100" ist ebenfalls ein Fakt). GSC
liefert eine Query nur an Tagen mit Impressionen, verzögert, anonymisiert,
gedeckelt und nur bei bestehender Verbindung.

Daraus folgt die **Richtung** der Fusion (nicht „gleichberechtigt komplementär"):

- **SERP ist das lückenlose Rückgrat** — es definiert, welche Keywords existieren,
  und liefert die durchgehende Zeitreihe.
- **GSC ist die Anreicherung** — Klicks/Impressionen/CTR werden dort _aufgelegt_,
  **wo** sie vorhanden sind; ihr Fehlen ist Normalzustand, kein „fehlender Wert".
- **SERP-only ist ein vollwertiger Modus:** Ein Projekt ist ab Tag 1 nützlich
  **ohne** GSC-Verbindung. GSC ist optionaler Mehrwert, keine Voraussetzung.

Konsequenzen im Datenmodell/UI: die Keyword-Wahrheit kommt aus der SERP-Schicht
(nicht mehr GSC-first), GSC wird per normalisiertem Keyword **left-gejoint**, und
Lücken werden **pro Quelle** behandelt — nie über GSC-Lücken hinweg interpoliert.

---

## 2. Gap-Analyse: Screpy-Feature → Rankheld-Status

Legende: ✅ vorhanden · 🟡 teilweise / benachbart · ❌ fehlt

| #   | Screpy Rank-Tracker-Fähigkeit                         | Rankheld heute                                                     | Status                               |
| --- | ----------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------ |
| 1   | Position über Zeit (gained / dropped / stable)        | GSC-Ø-Position + Trend-Delta pro Query (`queries.vue`)             | 🟡 nur GSC-Ø, kein exakter Tagesrang |
| 2   | Beliebige Keywords manuell hinzufügen                 | Keywords stammen ausschließlich aus GSC-Sync                       | ❌                                   |
| 3   | Top-100-Ergebnisse je Keyword                         | —                                                                  | ❌                                   |
| 4   | Wettbewerber-Ranking parallel verfolgen               | —                                                                  | ❌ (größte Einzel-Lücke)             |
| 5   | Wettbewerber aus Top-100 auswählen                    | —                                                                  | ❌                                   |
| 6   | SERP-Features (Snippet, PAA, Local Pack …)            | —                                                                  | ❌                                   |
| 7   | Standort-Kontext (Region/Stadt)                       | Länderfilter (aus GSC)                                             | 🟡 nur Land                          |
| 8   | Device-Tracking (Desktop/Mobile)                      | GSC-Device-Filter                                                  | 🟡 aggregiert, keine SERP-Messung    |
| 9   | Keyword-Organisation (Seite/Topic/Kampagne/Client)    | Keyword-Gruppen + Ziel-Seiten-Mapping                              | ✅ stark ausgebaut                   |
| 10  | Ranking-Änderungs-Visualisierung nach Content-Changes | Annotations-Timeline                                               | 🟡 vorhanden, aber ohne SERP-Rang    |
| 11  | Such-Intent je Keyword                                | —                                                                  | ❌                                   |
| 12  | Alerts bei Positionsverlust/-gewinn                   | E-Mail-Infra vorhanden (z. B. `gscAuthExpired`), keine Rank-Alerts | 🟡 Infra ja, Feature nein            |
| 13  | Scheduling / Tracking-Frequenz                        | BullMQ-Cron (GSC/CWV) vorhanden                                    | ✅ Infra da, für SERP zu erweitern   |
| 14  | Reporting / Export                                    | CSV-Export der Queries                                             | 🟡 nur GSC-Tabelle                   |
| 15  | Suchvolumen je Keyword (branchenüblich)               | —                                                                  | ❌ (neu, siehe §3.2)                 |

**Vorsprung von Rankheld, den Screpy _nicht_ hat:** tiefe **GSC-Integration**
(echte Klicks/Impressionen/CTR pro Query + Ziel-Seiten + bitemporale
Zeitreise + CWV/Lighthouse). Das ist der Hebel für die Differenzierung.

---

## 3. Architektur-Passung — was wir wiederverwenden

Die Suite fügt sich in die bestehende 3-Tier-Persistenz und den Worker-Prozess
ein, ohne die GSC-Pfade zu berühren:

- **Collection:** vorhandenes **Browserless/Chromium** (heute für Lighthouse/CWV)
  - **Playwright** — erweitert um einen SERP-Fetcher. Alternativ ein
    **Provider-Adapter** (DataForSEO/SerpApi) hinter demselben Interface (siehe
    Entscheidung §5).
- **Scheduling:** neue BullMQ-Queues analog `cwvScheduled` in
  `server/workers/queues.ts` + Cron über `cron-scheduler.ts`.
- **Speicherung (T1 Raw):** neue TimescaleDB-Hypertable `serp_rankings`, geschlüsselt
  auf die **technische Einheit** `serp_keyword_id` (nicht Projekt) + `date` — passt
  exakt zum Muster aus ADR-003 (natürlicher Composite-Key, keine eigene id/cuid).
  Die geteilte Top-100 liegt hier genau einmal.
- **Ableitung (T2):** `keyword_rank_snapshots` (bitemporal, `validForDate` +
  `calculatedAt`) analog `query_snapshots` — **pro Projekt** aus der geteilten SERP
  abgeleitet (eigene Position, SERP-Feature-Zugehörigkeit).
- **Cache (T3):** Redis-Overview-Keys wie bestehende `project:{cuid}:*`.
- **Realtime:** SSE-Progress-Kanäle wie beim GSC-Sync (ADR-008).
- **Grouping/Targeting:** bestehende Keyword-Gruppen + Ziel-Seiten-Mapping
  greifen 1:1 auf getrackte Keywords.
- **Timeline:** bestehende **Annotations** overlayen künftig auch den SERP-Rang.
- **Alerts:** bestehende MJML-E-Mail-Pipeline (`server/emails/`) + i18n de/en.
- **Agent/MCP:** neue read-only MCP-Tools analog `tools/performance.ts`.
- **Prototyp vorhanden:** `docs/prototypes/serp-rankings/index.html` existiert
  bereits — dient als UI-Vorlage.

### 3.1 Normalisierung: technisches vs. projektbasiertes Keyword

**Kern-Prinzip:** Das _technische_ Tracking (die tatsächliche SERP-Messung) ist
von der _projektbasierten_ Keyword-Liste **entkoppelt**. Zwei Schichten:

**A) Technische Schicht — global, projekt-agnostisch**

- `serp_keywords` = die **technische Tracking-Einheit**. Natürlicher Schlüssel:
  **`(keyword_normalized, location_code, language_code, device)`**. Genau **eine**
  Einheit → genau **eine** DataForSEO-Task pro Tag → geteilt von _allen_ Projekten,
  die dasselbe Keyword am selben Ort/Sprache/Device tracken.
- Normalisierung über die bestehende `normalizeProjectKeywordQuery()`
  (`shared/utils/keyword-query-normalize.ts`, trim + Whitespace-Collapse +
  lowercase) — dedupliziert identische Keywords projektübergreifend.
- Die rohe SERP (Top-100) hängt an `serp_keyword_id`, **nicht** am Projekt — die
  SERP ist für alle gleich; nur die _eigene Position_ wird pro Projekt abgeleitet.

**B) Projekt-Schicht — pro Projekt/User**

- `tracked_keywords` (projekt-scoped) **referenziert** ein `serp_keywords` und
  ergänzt projektspezifischen Kontext: Ziel-Seite, Quelle `manual|gsc`,
  aktiv/pausiert, Zuordnung zu Keyword-Gruppen.
- Die **eigene Position** eines Projekts = Match der Projekt-Domain gegen die
  geteilte Top-100 der `serp_keywords`-Einheit (T2-Ableitung pro Projekt).

**Fan-out-Effekt:** Zwei Projekte, die „seo tool / DE / de / mobile" tracken,
teilen sich **eine** tägliche Messung. Kosten skalieren mit der Zahl **distinkter
technischer Keywords**, nicht mit projekt×keyword — der zentrale Kosten- und
Konsistenzvorteil (identische SERP-Wahrheit für alle).

### 3.2 Suchvolumen

- `keyword_search_volume` hängt an `(keyword_normalized, location_code,
language_code)` — **device-unabhängig** (Google-Ads-Volumen kennt kein Device).
- Quelle: DataForSEO **Keywords Data API** (Google Ads Search Volume) — separater,
  deutlich günstigerer Endpoint, **monatliche** Aktualisierung (nicht täglich wie
  die SERP), bis 1000 Keywords pro Task. Liefert Ø-Monatsvolumen, 12-Monats-Trend,
  CPC, Wettbewerbsdichte.
- Angezeigt in Keyword-Liste, -Detail und für Priorisierung (Volumen × Position).
- Ebenfalls an der technischen Schicht normalisiert → einmal geholt, überall genutzt.

---

## 4. Feature-Suite — phasenweiser Plan

Jede Phase ist eigenständig auslieferbar und liefert schon vor der Vollausbaustufe
Nutzerwert.

### Phase 0 — Fundament: normalisiertes, zweischichtiges Keyword-Modell

- **Technische Schicht** `serp_keywords` (global, Schlüssel `keyword_normalized ×
location × language × device`) — die dedup­lizierte Tracking-Einheit (§3.1).
- **Projekt-Schicht** `tracked_keywords` (referenziert `serp_keywords`; Ziel-Seite,
  Quelle `manual|gsc`, aktiv/pausiert).
- Normalisierung über bestehende `normalizeProjectKeywordQuery()`.
- „Keyword hinzufügen"-UI + Bulk-Import; „aus GSC-Query übernehmen"-Aktion in
  `queries.vue` (legt bei Bedarf die technische Einheit an, sonst andocken).
- Wiederverwendung: Keyword-Gruppen & Ziel-Seiten-Mapping greifen auf der
  Projekt-Schicht sofort.
- **Ergebnis:** beliebige Keywords trackbar (Gap #2), projektübergreifende
  Dedup­lizierung ab Tag 1.

### Phase 1 — SERP-Collection-Engine (Herzstück)

- SERP-Fetcher hinter Interface `SerpProvider` (Impl: Browserless-Scrape **oder**
  API-Adapter — §5).
- Parser für **Top-100** je Keyword: Position, URL, Titel, Domain, Typ.
- Hypertable `serp_rankings` (`project_id, tracked_keyword_id, date, device,
location_id, engine`) → eigene Position + serialisierte Top-100.
- BullMQ-Queue `serpTrack` + täglicher Cron; SSE-Progress.
- Device-Targeting (Desktop/Mobile) als echte, getrennte Messung.
- **Suchvolumen-Enrichment** (§3.2): monatlicher Job über Keywords Data API,
  Ergebnis in `keyword_search_volume` an der technischen Schicht.
- **Task-Dedup:** Enqueue arbeitet auf `serp_keywords` — ein Task je technischer
  Einheit, gefächert an alle Projekte.
- **Ergebnis:** exakter Tagesrang je Keyword + Volumen (schließt Gap #1, #3, #8, #15).

### Phase 2 — Rank-Tracking-UI

- Keyword-Detail: **Rangverlauf-Chart** (exakte Position, tägliche Auflösung),
  Best/Worst/Ø, „gained / dropped / stable"-Buckets auf der Liste.
- SERP-Snapshot-Ansicht: die Top-10/Top-100 wie am Messtag gesehen.
- **SERP-Feature-Badges** (Featured Snippet, PAA, Local Pack, Sitelinks, Bilder,
  Video, Shopping) je Keyword/Tag.
- Annotations-Overlay über den Rangverlauf (Content-/Technik-Änderungen sichtbar).
- **Ergebnis:** schließt Gap #6, #10; macht #1 sichtbar.

### Phase 3 — Wettbewerber-Tracking

- Entität `competitors` (Domain je Projekt) + `competitor_rankings`.
- Auto-Vorschlag: Wettbewerber direkt aus den Top-100 eines Keywords wählen.
- Wettbewerber-Rang **parallel** im selben Chart; Rang-Differenz-Spalte.
- **Share of Voice** je Keyword-Gruppe/Projekt (gewichteter Sichtbarkeitsindex).
- **Ergebnis:** schließt die größte Lücke (#4, #5) und das SoV-Feld.

### Phase 4 — Geo-Targeting

- Entität `tracking_locations` (Land → Region → Stadt) je Keyword.
- Ein Keyword × mehrere Standorte; standortabhängige SERP-Messung
  (Provider muss Geo unterstützen).
- **Ergebnis:** schließt Gap #7 (Region/Stadt statt nur Land).

### Phase 5 — Alerts & Reporting

- Schwellen-Alerts: Position fällt/steigt um N, verlässt Top-3/10, SERP-Feature
  gewonnen/verloren, Wettbewerber überholt.
- Zustellung: E-Mail (MJML, i18n) — Web-Push optional.
- Geplante Reports (wöchentlich/monatlich) + Voll-Export der Rangdaten (CSV).
- **Ergebnis:** schließt Gap #12, #14.

### Phase 6 — Differenzierung (Rankheld schlägt Screpy)

Kombination aus GSC + SERP, die reine Rank-Tracker nicht haben:

- **GSC × SERP Blended View:** exakter Rang (SERP) neben echter CTR/Klicks (GSC)
  → „Wir stehen auf 4, holen aber CTR wie Position 8" = konkrete Handlungsableitung.
- **Intent-Klassifikation** je Keyword (informational/commercial/transactional/
  navigational) — heuristisch aus SERP-Features + optional LLM.
- **Keyword-Kannibalisierung:** GSC zeigt mehrere Ziel-URLs für ein Keyword →
  SERP bestätigt die tatsächlich rankende URL.
- **MCP-Rank-Tools:** read-only Tools (`rankheld_get_keyword_rankings`,
  `rankheld_get_competitor_share_of_voice`) analog `tools/performance.ts` →
  Rangdaten agentisch abfragbar.
- **Ergebnis:** schließt Gap #11 und schafft ein Alleinstellungsmerkmal.

---

## 5. Pivotale Entscheidung: Datenbeschaffung (vor Phase 1)

Diese eine Entscheidung prägt die gesamte Suite. Empfehlung: **Provider-Adapter
mit zwei Backends** hinter einem `SerpProvider`-Interface, damit die Wahl
umkehrbar bleibt.

> **Entscheidung getroffen (2026-07-15):** Start mit Backend **B = DataForSEO**
> hinter dem `SerpProvider`-Interface. Details:
> [`2026-07-15-dataforseo-serp-provider-design.md`](./2026-07-15-dataforseo-serp-provider-design.md).

| Option                                          | Pro                                                                                  | Contra                                                                                 |
| ----------------------------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| **A) Self-Scraping** (Browserless + Proxy-Pool) | keine Kosten pro Query, voll self-hostbar, passt zur OSS-Doktrin                     | Proxy-/CAPTCHA-Betrieb, Google-ToS-Risiko, Pflegeaufwand, Geo/Device schwer skalierbar |
| **B) SERP-API** (DataForSEO / SerpApi)          | robust, Geo/Device/SERP-Features out-of-the-box, kein Anti-Bot-Betrieb               | laufende Kosten pro Query, externe Abhängigkeit, Non-Goal der v2-Doktrin               |
| **C) Adapter, beide Backends** ✅ empfohlen     | Start mit B für Time-to-Market, später A für Kostenkontrolle; Nutzer/Betreiber wählt | initial etwas mehr Interface-Disziplin                                                 |

Weitere Entscheidungen für den Detail-Spec: Tracking-Frequenz-Stufen (Plan-basiert),
Retention/Kompression der `serp_rankings`-Hypertable, Kosten-/Quota-Guardrails.

---

## 6. Empfohlene Reihenfolge & „Definition of Done" der Suite

1. **Phase 0 + 1** zusammen ausliefern (ohne Collection kein Nutzen) — MVP.
2. **Phase 2** direkt danach — macht die Daten sichtbar.
3. **Phase 3** — höchster Wettbewerbs-Hebel (Konkurrenz-Tracking).
4. **Phase 5** — Alerts binden Nutzer (Retention).
5. **Phase 4** — Geo, sobald Provider-Backend feststeht.
6. **Phase 6** — Differenzierung als Dauer-Vorsprung.

**Suite gilt als „done", wenn:** ein Nutzer beliebige Keywords je Device und
Standort trackt, den exakten Tagesrang inklusive Top-100 und SERP-Features sieht,
Wettbewerber parallel verfolgt, bei Positionsänderungen alarmiert wird — und den
Rang neben echten GSC-Klicks im Blended View auswertet.

---

## 7. Nächste Schritte

- [ ] Entscheidung §5 (Datenbeschaffung) treffen.
- [ ] Detail-Spec + Datenmodell für Phase 0/1: technische Schicht `serp_keywords`
      (+ Normalisierung), Projekt-Schicht `tracked_keywords`, `serp_rankings`-DDL
      (auf `serp_keyword_id`), `keyword_search_volume`.
- [ ] `SerpProvider`-Interface + erste Backend-Implementierung.
- [ ] UI-Prototyp `docs/prototypes/serp-rankings/index.html` als Vorlage für die
      Rank-Tracking-Views abgleichen.
