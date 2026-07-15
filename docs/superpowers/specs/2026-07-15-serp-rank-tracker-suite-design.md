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

> **Rankheld misst heute nur, was die Google Search Console über die *eigene*
> Property berichtet. Screpy misst die *tatsächliche SERP* — beliebige Keywords,
> exakte Tagesposition, Top-100-Ergebnisse, Wettbewerber, SERP-Features, Geo
> und Device.**

Das ist keine UI-Lücke, sondern eine **Datenquellen-Lücke**. Die aktuelle
Architektur (`docs/architecture/overview.md`) führt „SERP scraping" und
„Third-party rank tracking (Dataforseo, etc.)" ausdrücklich als **Non-Goals (v2)**.
Diese Suite hebt genau diese Grenze — als eigenständiges, additives Subsystem
neben dem GSC-Stack.

### Warum GSC-Daten kein Rank-Tracking sind

| Eigenschaft | GSC (Rankheld heute) | Echte SERP (Screpy) |
| --- | --- | --- |
| Keyword-Auswahl | nur Queries, für die die eigene Domain erscheint | **beliebige** Keywords, frei hinzufügbar |
| Position | **Ø-Position**, über Impressionen aggregiert | **exakte** Position an Tag/Ort/Device |
| Wettbewerber | keine Daten | Top-100 + verfolgte Konkurrenten |
| SERP-Features | nicht sichtbar | Featured Snippet, PAA, Local Pack, Bilder … |
| Geo-Granularität | Land | Land → Region → Stadt |
| Device | Desktop/Mobile-Split (aggregiert) | pro Device eigene SERP-Messung |
| Aktualität | ~2–3 Tage Lag | täglich (bis stündlich) |
| Abdeckung | ~1.000 Zeilen gedeckelt | so viele Keywords wie getrackt |

**Fazit:** Beide Datenquellen sind komplementär. Die stärkste Position ist nicht
„GSC durch SERP ersetzen", sondern **beide fusionieren** — siehe Phase 6
(Differenzierung).

---

## 2. Gap-Analyse: Screpy-Feature → Rankheld-Status

Legende: ✅ vorhanden · 🟡 teilweise / benachbart · ❌ fehlt

| # | Screpy Rank-Tracker-Fähigkeit | Rankheld heute | Status |
| --- | --- | --- | --- |
| 1 | Position über Zeit (gained / dropped / stable) | GSC-Ø-Position + Trend-Delta pro Query (`queries.vue`) | 🟡 nur GSC-Ø, kein exakter Tagesrang |
| 2 | Beliebige Keywords manuell hinzufügen | Keywords stammen ausschließlich aus GSC-Sync | ❌ |
| 3 | Top-100-Ergebnisse je Keyword | — | ❌ |
| 4 | Wettbewerber-Ranking parallel verfolgen | — | ❌ (größte Einzel-Lücke) |
| 5 | Wettbewerber aus Top-100 auswählen | — | ❌ |
| 6 | SERP-Features (Snippet, PAA, Local Pack …) | — | ❌ |
| 7 | Standort-Kontext (Region/Stadt) | Länderfilter (aus GSC) | 🟡 nur Land |
| 8 | Device-Tracking (Desktop/Mobile) | GSC-Device-Filter | 🟡 aggregiert, keine SERP-Messung |
| 9 | Keyword-Organisation (Seite/Topic/Kampagne/Client) | Keyword-Gruppen + Ziel-Seiten-Mapping | ✅ stark ausgebaut |
| 10 | Ranking-Änderungs-Visualisierung nach Content-Changes | Annotations-Timeline | 🟡 vorhanden, aber ohne SERP-Rang |
| 11 | Such-Intent je Keyword | — | ❌ |
| 12 | Alerts bei Positionsverlust/-gewinn | E-Mail-Infra vorhanden (z. B. `gscAuthExpired`), keine Rank-Alerts | 🟡 Infra ja, Feature nein |
| 13 | Scheduling / Tracking-Frequenz | BullMQ-Cron (GSC/CWV) vorhanden | ✅ Infra da, für SERP zu erweitern |
| 14 | Reporting / Export | CSV-Export der Queries | 🟡 nur GSC-Tabelle |

**Vorsprung von Rankheld, den Screpy *nicht* hat:** tiefe **GSC-Integration**
(echte Klicks/Impressionen/CTR pro Query + Ziel-Seiten + bitemporale
Zeitreise + CWV/Lighthouse). Das ist der Hebel für die Differenzierung.

---

## 3. Architektur-Passung — was wir wiederverwenden

Die Suite fügt sich in die bestehende 3-Tier-Persistenz und den Worker-Prozess
ein, ohne die GSC-Pfade zu berühren:

- **Collection:** vorhandenes **Browserless/Chromium** (heute für Lighthouse/CWV)
  + **Playwright** — erweitert um einen SERP-Fetcher. Alternativ ein
  **Provider-Adapter** (DataForSEO/SerpApi) hinter demselben Interface (siehe
  Entscheidung §5).
- **Scheduling:** neue BullMQ-Queues analog `cwvScheduled` in
  `server/workers/queues.ts` + Cron über `cron-scheduler.ts`.
- **Speicherung (T1 Raw):** neue TimescaleDB-Hypertable `serp_rankings` — passt
  exakt zum Muster aus ADR-003 (Hypertable mit natürlichem Composite-Key, keine
  eigene id/cuid).
- **Ableitung (T2):** `keyword_rank_snapshots` (bitemporal, `validForDate` +
  `calculatedAt`) analog `query_snapshots` — für schnelle Verläufe & Zeitreise.
- **Cache (T3):** Redis-Overview-Keys wie bestehende `project:{cuid}:*`.
- **Realtime:** SSE-Progress-Kanäle wie beim GSC-Sync (ADR-008).
- **Grouping/Targeting:** bestehende Keyword-Gruppen + Ziel-Seiten-Mapping
  greifen 1:1 auf getrackte Keywords.
- **Timeline:** bestehende **Annotations** overlayen künftig auch den SERP-Rang.
- **Alerts:** bestehende MJML-E-Mail-Pipeline (`server/emails/`) + i18n de/en.
- **Agent/MCP:** neue read-only MCP-Tools analog `tools/performance.ts`.
- **Prototyp vorhanden:** `docs/prototypes/serp-rankings/index.html` existiert
  bereits — dient als UI-Vorlage.

**Neue Kern-Entität:** `tracked_keywords` (projekt-eigene, manuell/aus GSC
importierbare Keywords mit Device + Location + optionaler Ziel-Seite) — entkoppelt
die Keyword-Liste von der reinen GSC-Herkunft.

---

## 4. Feature-Suite — phasenweiser Plan

Jede Phase ist eigenständig auslieferbar und liefert schon vor der Vollausbaustufe
Nutzerwert.

### Phase 0 — Fundament: entkoppelte Keyword-Liste
- Entität `tracked_keywords` (Keyword, Device, Location, Ziel-Seite, Quelle
  `manual|gsc`, aktiv/pausiert).
- „Keyword hinzufügen"-UI + Bulk-Import; „aus GSC-Query übernehmen"-Aktion in
  `queries.vue`.
- Wiederverwendung: Keyword-Gruppen & Ziel-Seiten-Mapping greifen sofort.
- **Ergebnis:** Nutzer kann beliebige Keywords zum Tracking vormerken (schließt Gap #2).

### Phase 1 — SERP-Collection-Engine (Herzstück)
- SERP-Fetcher hinter Interface `SerpProvider` (Impl: Browserless-Scrape **oder**
  API-Adapter — §5).
- Parser für **Top-100** je Keyword: Position, URL, Titel, Domain, Typ.
- Hypertable `serp_rankings` (`project_id, tracked_keyword_id, date, device,
  location_id, engine`) → eigene Position + serialisierte Top-100.
- BullMQ-Queue `serpTrack` + täglicher Cron; SSE-Progress.
- Device-Targeting (Desktop/Mobile) als echte, getrennte Messung.
- **Ergebnis:** exakter Tagesrang je Keyword (schließt Gap #1, #3, #8).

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

| Option | Pro | Contra |
| --- | --- | --- |
| **A) Self-Scraping** (Browserless + Proxy-Pool) | keine Kosten pro Query, voll self-hostbar, passt zur OSS-Doktrin | Proxy-/CAPTCHA-Betrieb, Google-ToS-Risiko, Pflegeaufwand, Geo/Device schwer skalierbar |
| **B) SERP-API** (DataForSEO / SerpApi) | robust, Geo/Device/SERP-Features out-of-the-box, kein Anti-Bot-Betrieb | laufende Kosten pro Query, externe Abhängigkeit, Non-Goal der v2-Doktrin |
| **C) Adapter, beide Backends** ✅ empfohlen | Start mit B für Time-to-Market, später A für Kostenkontrolle; Nutzer/Betreiber wählt | initial etwas mehr Interface-Disziplin |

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
- [ ] Detail-Spec + Datenmodell für Phase 0/1 (`serp_rankings`-DDL,
      `tracked_keywords`-Schema) schreiben.
- [ ] `SerpProvider`-Interface + erste Backend-Implementierung.
- [ ] UI-Prototyp `docs/prototypes/serp-rankings/index.html` als Vorlage für die
      Rank-Tracking-Views abgleichen.
