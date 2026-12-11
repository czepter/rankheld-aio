# DataForSEO als SERP-Datenquelle — Integrations-Spec

> **Update (ADR-010):** Rank tracking stays on queue and postback as described below. Live (synchronous) calls are now allowed for research and on-demand features, but only through the provider gateway (`server/services/provider/`) with response cache and cost ledger. Wherever this document says "kein Live", it means the tracking path.


**Datum:** 2026-07-15
**Status:** Vorschlag / Planung
**Kontext:** konkretisiert die Entscheidung §5 aus
[`2026-07-15-serp-rank-tracker-suite-design.md`](./2026-07-15-serp-rank-tracker-suite-design.md)
→ Backend **B (SERP-API) = DataForSEO**, implementiert hinter dem
`SerpProvider`-Interface (Phase 1). Self-Scraping bleibt als späteres
Zweit-Backend optional, wird durch diese Wahl aber **nicht** vorausgesetzt.

---

## 1. Warum DataForSEO

- **Deckt alle offenen Gaps out-of-the-box:** exakte Organic-Position, Top-100,
  Wettbewerber-Domains, SERP-Features (Snippet, PAA, Local Pack …), Geo bis
  Stadt-Ebene, Device (Desktop/Mobile) — genau die Punkte #1, #3–#8 der
  Gap-Analyse.
- **Kein Anti-Bot-Betrieb, keine Proxy-/CAPTCHA-Wartung** — der operative
  Hauptnachteil des Self-Scrapings entfällt.
- **Task-Queue mit Postback** passt exakt zum vorhandenen asynchronen
  Worker-Modell (BullMQ + SSE), statt Browserless synchron zu blockieren.

**Bewusst in Kauf genommen:** laufende Kosten pro SERP und externe Abhängigkeit
(Non-Goal der v2-Doktrin). Der `SerpProvider`-Adapter hält die Wahl umkehrbar.

---

## 2. DataForSEO SERP API — die relevanten Fakten

Endpoint-Familie: `https://api.dataforseo.com/v3/serp/google/organic/…`
Auth: **HTTP Basic** (Login + Passwort, base64) — **Account-Credentials**, kein
per-User-OAuth (wichtiger Unterschied zu GSC, siehe §5).

### Ausführungsmodus — **ausschließlich Standard + Postback**

**Festlegung:** Rankheld nutzt **immer** die Standard-Queue mit Postback. **Kein
Live-Modus** (`/live/*`) — weder für den täglichen Track noch für „jetzt prüfen".
Das hält die Kosten niedrig ($0,60 statt $2,00/1K), erzwingt genau einen
Code-Pfad und passt zum asynchronen Worker-/SSE-Modell.

| Modus                 | Endpoint                   | Latenz     | Preis          | Einsatz bei uns                                    |
| --------------------- | -------------------------- | ---------- | -------------- | -------------------------------------------------- |
| **Standard / normal** | `task_post` → Postback     | ~5 Min     | **$0,60 / 1K** | **einziger Pfad** (täglicher Bulk _und_ On-Demand) |
| ~~Standard / high~~   | `task_post` (`priority:2`) | ~1 Min     | $1,20 / 1K     | nicht genutzt                                      |
| ~~Live~~              | ~~`/live/advanced`~~       | ~~~6 Sek~~ | ~~$2,00 / 1K~~ | **nicht genutzt**                                  |

**Außerplanmäßige Messung** (kein „Live", kein Sonderpfad) = ein sofort
abgesetzter Standard-`task_post` außerhalb des Cron-Rhythmus, Postback-Rücklauf
~5 Min, UI zeigt „Messung läuft" via SSE. **Nur zwei begründete Auslöser:**

1. **Automatische Erstmessung bei Keyword-Anlage** — füllt den Leerzustand, statt
   bis zu 24 h auf den nächsten Tages-Cron zu warten. **Kein Button, automatisch.**
2. **Manueller Refresh** — _optional, Post-MVP_, **rate-limitiert** (z. B.
   1×/Tag/Keyword), nur für den Diagnosefall „Tracking eingefroren".

Bewusst **kein** generischer „Jetzt prüfen"-Button: ~5 Min statt sofort, Rankings
sind Tages-Granularität (Intra-Day-Rauschen), Content-Änderungen wirken erst nach
Recrawl — und jeder Klick kostet einen bezahlten SERP-Call.

Preis-Basis: **1 SERP = 10 Ergebnisse (1 Seite)**. `depth` steuert die Tiefe;
jede weitere Seite in derselben Task ist vergünstigt. **`depth` ist der größte
Kostenhebel** — für Top-100 (Wettbewerber) `depth:100` = 10 Seiten, für reines
Eigen-Ranking reicht `depth:10`/`20`.

### Limits

- Bis **2000 API-Calls/Min** gesamt; **≤ 100 Tasks pro `task_post`**.
- Standard-Queue: ~50 Tasks/Min, mehrere Tausend/Tag komfortabel.

### Ergebnis-Abholung (drei Wege, wir wählen Postback)

- **Postback** ✅ — DataForSEO schickt das fertige Ergebnis per **POST (gzip)**
  an unsere `postback_url`. Kein Polling. `postback_data` = `advanced`.
- Pingback — nur Benachrichtigung, danach `task_get` nötig.
- Polling — `tasks_ready` + `task_get` (nur als **Fallback**-Reconciliation).

### Request-Parameter (pro Keyword-Task)

`keyword`, `location_code` (Land/Region/Stadt aus `/serp/google/locations`),
`language_code`, `device` (`desktop|mobile`), `os`, `depth`, `se_domain`,
`tag` (**frei wählbares Label** — unser Reconciliation-Schlüssel), `postback_url`,
`postback_data`.

### Antwort-Struktur (`items[]`)

Jedes Element hat `type`, `rank_group`, `rank_absolute`, `url`, `domain`, `title`.
Item-Typen u. a.: `organic`, `paid`, `featured_snippet`, `people_also_ask`,
`local_pack`, `map`, `knowledge_graph`, `images`, `video`, `shopping`,
`top_stories`, `related_searches`, `ai_overview`.

**Positions-Definition für den Tracker:** `type == "organic"` filtern,
**`rank_group`** = organische Position (das, was ein Rank-Tracker anzeigt).
`rank_absolute` = Position inkl. aller SERP-Blöcke (für „über/unter Feature").

### Suchvolumen — separater, günstigerer Endpoint

Nicht die SERP API, sondern die **Keywords Data API**:
`…/v3/keywords_data/google_ads/search_volume/task_post` (+ Postback).

- **Bis 1000 Keywords pro Task**, ein `location_code` + `language_code`,
  **device-unabhängig** (Google-Ads-Volumen kennt kein Device).
- Liefert `search_volume` (Ø Monat), `monthly_searches[]` (12-Monats-Trend),
  `cpc`, `competition` / `competition_index`.
- **Bruchteil der SERP-Kosten** und **monatliche** Kadenz statt täglich → eigener,
  seltenerer Cron. (Exakten Task-Preis aus der Keywords-Data-Preisliste im Adapter
  kapseln.)
- Optional später: **DataForSEO Labs** (`search_intent`, `bulk_keyword_difficulty`)
  als Quelle für Intent (Phase 6) und Keyword-Difficulty — gleicher Adapter-Stil.

---

## 3. Der `SerpProvider`-Adapter

```ts
// server/workers/lib/serp/provider.ts
export interface SerpFetchInput {
  keyword: string;
  locationCode: number;
  languageCode: string;
  device: "desktop" | "mobile";
  depth: number; // 10 | 20 | 100
  tag: string; // reconciliation key (siehe §4)
}
export interface SerpResult {
  fetchedAt: Date;
  items: SerpItem[]; // normalisiert, provider-unabhängig
  ownPosition: number | null; // rank_group der ersten eigenen Domain
  features: SerpFeatureFlag[];
  rawRef: string; // DataForSEO result id (Audit)
}
export interface SerpProvider {
  enqueue(inputs: SerpFetchInput[]): Promise<{ providerTaskId: string }[]>; // task_post (Standard)
  parse(payload: unknown): SerpResult; // postback-Body → normalisiert
}
// Kein fetchLive() im Tracking-Provider. Live-Aufrufe gibt es nur hinter dem
// Provider-Gateway (ADR-010), mit Cache und Kostenbuch.

// Suchvolumen (Keywords Data API), device-unabhängig, monatlich:
export interface VolumeFetchInput {
  keyword: string; // = keyword_normalized
  locationCode: number;
  languageCode: string;
}
export interface VolumeResult {
  searchVolume: number | null;
  monthlySearches: { year: number; month: number; searchVolume: number }[];
  cpc: number | null;
  competitionIndex: number | null;
}
export interface KeywordVolumeProvider {
  enqueueVolume(
    inputs: VolumeFetchInput[],
  ): Promise<{ providerTaskId: string }[]>; // ≤1000/Task
  parseVolume(payload: unknown): VolumeResult[];
}
```

**Wichtig — die Fetch-Einheit ist die technische Schicht `serp_keywords`, nicht
das Projekt** (siehe Suite-Spec §3.1). `enqueue()` bekommt **distinkte**
`(keyword_normalized, location, language, device)`-Einheiten; ein Task je Einheit,
das Ergebnis wird an alle andockenden Projekte gefächert. Volumen läuft analog auf
`(keyword_normalized, location, language)`.

`DataForSeoSerpProvider` implementiert **beide** Interfaces und ist die einzige
DataForSEO-spezifische Datei. Alles darüber (Hypertable-Writes, UI, Alerts) bleibt
provider-agnostisch, sodass ein späteres `BrowserlessSerpProvider` (nur SERP, ohne
Volumen) ohne Umbau eingehängt werden kann.

---

## 4. Flow-Integration in den Worker-Prozess

Analog zu den bestehenden Queues in `server/workers/queues.ts` und dem
`cron-scheduler.ts`:

```
Cron (täglich, plan-basiert)  ─┐
Erstmessung bei Keyword-Anlage ─┤  (beide erzeugen denselben Standard-task_post;
  (auto) + optionaler Refresh  ─┘   manueller Refresh rate-limitiert, Post-MVP)
  └─► Queue "serp-enqueue"
        ├─ dedupliziert auf DISTINCT serp_keywords (technische Einheit, §3)
        ├─ Batches ≤100 Einheiten
        └─► DataForSeoSerpProvider.enqueue()  → task_post mit tag + postback_url
                                                 │
        DataForSEO Standard-Queue (~5 Min) ─────┘
                                                 │  POST gzip
POST /api/serp/postback  ◄───────────────────────┘
  ├─ verifiziert Postback-Secret (URL-Token)
  ├─ gunzip + provider.parse()
  ├─ Idempotenz-Guard (Redis, wie bestehende sync-Keys)
  ├─ schreibt T1  serp_rankings  (auf serp_keyword_id — einmal, geteilt)
  ├─ enqueue "serp-derive"  → T2 keyword_rank_snapshots PRO andockendem Projekt
  └─ SSE-Event  (Fortschritt, wie GSC-Sync, ADR-008)

Monats-Cron "serp-volume": enqueueVolume() über DISTINCT
(keyword_normalized, location, language) → Postback → keyword_search_volume.

Fallback-Cron "serp-reconcile" (stündlich): tasks_ready → task_get für
Postbacks, die nie ankamen (Netzwerk/Timeout).
```

### `tag`-Reconciliation

Da eine Task asynchron zurückkommt, kodieren wir den Kontext in `tag`. Weil die
Fetch-Einheit die **technische Schicht** ist, referenziert `tag` **`serp_keyword_id`**
(nicht ein Projekt-Keyword): `tag = "{runCuid}:{serpKeywordId}"` (Device/Location/
Sprache stecken bereits in der Einheit). Der Postback-Handler liest `tag` (und `id`),
schreibt die geteilte SERP **einmal** und fächert die Projekt-Ableitung an alle
`tracked_keywords`, die auf diese `serp_keyword_id` zeigen. Volumen-`tag` analog auf
die volumen-Einheit.

### Neue Queues (Ergänzung zu `queues.ts`)

`serpEnqueue`, `serpDerive`, `serpReconcile`, `serpVolume` — gleiches
`createWorker`-/Metrics-Wrapper-Muster wie bestehende Prozessoren.

---

## 5. Credentials, Config & Sicherheit

- **Credentials sind account-weit** (eine DataForSEO-Kennung für die ganze
  Instanz), **nicht** per User → in `runtimeConfig`/Env, **kein** per-User-Token
  wie bei GSC. Neue Env-Variablen:

  ```env
  DATAFORSEO_LOGIN=
  DATAFORSEO_PASSWORD=
  DATAFORSEO_POSTBACK_SECRET=      # signiert/verifiziert die Postback-URL
  DATAFORSEO_BASE_URL=https://api.dataforseo.com
  ```

  (Ergänzt `.env.example`; in `nuxt.config.ts` als `runtimeConfig` mit
  `NUXT_`-Präfix-Overrides — konsistent mit dem bestehenden Muster.)

- **Postback-Endpoint ist öffentlich** → absichern via geheimes Token im Pfad
  (`/api/serp/postback/{secret}`) **oder** signierten `tag`; nur bekannte
  DataForSEO-Result-Struktur akzeptieren, sonst 202 verwerfen.
- **Verschlüsselung:** account-Credentials liegen als Env-Secret vor (wie
  `GSC_TOKEN_ENC_KEY` selbst), keine DB-Ablage nötig → kein zusätzliches
  Encryption-Feld.
- **Location-/Language-Codes** einmalig aus `/serp/google/locations` &
  `/languages` ziehen und in einer Referenztabelle cachen (nicht pro Request).

---

## 6. Kosten-Modell & Guardrails

Standard-Preis $0,60/1K = **$0,0006 pro SERP** (bei `depth:10`). Beispiele
(täglich, 30 Tage) — **je distinktem technischen Keyword**, nicht projekt×keyword:

| Szenario             | Distinkte Keywords | Depth | SERPs/Monat          | ~Kosten/Monat |
| -------------------- | ------------------ | ----- | -------------------- | ------------- |
| Eigen-Ranking klein  | 200                | 10    | 6.000                | ~$3,6         |
| Standard mit Top-100 | 500                | 100   | 15.000 × ~10 Seiten* | ~$70*         |
| Groß + Wettbewerber  | 2.000              | 100   | 60.000 × ~10 Seiten* | ~$280*        |

\* `depth:100` = ~10 Seiten pro SERP; Folgeseiten sind vergünstigt — exakte
Zahl in der Kostenformel des Adapters kapseln und je Preisliste aktualisieren.

**Dedup-Effekt (§3.1):** Kosten skalieren mit der Zahl **distinkter
`serp_keywords`**-Einheiten, nicht mit projekt×keyword. Tracken zehn Projekte
dasselbe „seo tool / DE / de / mobile", fällt genau **eine** Messung/Tag an — der
zentrale Kostentreiber ist die Dedup-Rate, nicht die Nutzerzahl.

**Suchvolumen** ist ein Bruchteil davon: monatlich statt täglich, bis 1000 Keywords
pro Task, ebenfalls auf distinkten Volumen-Einheiten dedupliziert → praktisch
vernachlässigbar gegenüber den SERP-Kosten.

**Guardrails (Pflicht vor Rollout):**

- **Plan-basierte Frequenz & Keyword-Kontingente** (täglich/wöchentlich; `depth`
  je Plan gedeckelt).
- **Monatliches Ausgabe-Budget je Instanz/Projekt** mit Hard-Stop + Alert
  (Muster wie „GSC quota exhausted → backoff + alert" in der Architektur).
- **`depth` default = 20**; `depth:100` nur, wenn Wettbewerber-Tracking (Phase 3)
  für das Keyword aktiv ist → Kosten folgen dem tatsächlichen Bedarf.
- Kosten-Zähler pro Lauf in `worker_task_events`-Summary mitschreiben (Audit).

---

## 7. Umsetzungs-Checkliste (Phase 1, DataForSEO-Teil)

- [ ] `SerpProvider` + `KeywordVolumeProvider` + `DataForSeoSerpProvider`
      (task_post, parse — kein live).
- [ ] Technische Schicht `serp_keywords` (normalisiert) + Projekt-Schicht
      `tracked_keywords` (referenzierend) + Enqueue-Dedup auf DISTINCT-Einheiten.
- [ ] Referenztabelle Location-/Language-Codes + Sync-Job.
- [ ] Queues `serpEnqueue` / `serpDerive` / `serpReconcile` / `serpVolume` + Cron
      (SERP täglich, Volumen monatlich).
- [ ] `POST /api/serp/postback/[secret]` (gunzip, verify, idempotent, T1-Write,
      Fan-out der Projekt-Ableitung).
- [ ] Hypertable `serp_rankings` (Schlüssel `serp_keyword_id`, `date`) +
      `keyword_search_volume`.
- [ ] Env + `runtimeConfig` + `.env.example` erweitern.
- [ ] Budget-/Quota-Guardrails + Kosten-Zähler (auf Dedup-Basis).
- [ ] Vitest: parse-Fixtures (Organic-Rank, SERP-Features, leere SERP, Volumen),
      Postback-Auth, Idempotenz, tag-Reconciliation, Dedup + Projekt-Fan-out.

---

## 8. Offene Detail-Fragen für den Implementierungs-Spec

1. ~~Standard vs Live als Default~~ — **entschieden: immer Standard + Postback,
   kein Live.** Kein generischer „Jetzt prüfen"-Button; stattdessen automatische
   Erstmessung bei Anlage + optionaler, rate-limitierter Refresh (Post-MVP).
2. **Postback-Absicherung** — Secret-im-Pfad vs signierter `tag`? (Empfehlung: beides.)
3. **Budget-Granularität** — pro Instanz, pro Projekt oder pro User/Plan?
4. **Retention** der rohen Top-100-Payloads (Kompression nach 30–90 Tagen, ADR-001).
