# DataForSEO Admin-Konsole — Design

**Datum:** 2026-07-18
**Status:** Vorschlag / Planung — genehmigt zur Plan-Erstellung
**Kontext:** [`2026-07-15-dataforseo-serp-provider-design.md`](./2026-07-15-dataforseo-serp-provider-design.md) §6
(„Guardrails (Pflicht vor Rollout)") und
[`2026-07-18-serp-rank-tracker-frontend-complete-design.md`](./2026-07-18-serp-rank-tracker-frontend-complete-design.md)
§6 (DataForSEO-Konsole auf Phase 5 verschoben).

## Ausgangslage

Kosten-/Quota-Guardrails wurden im Provider-Spec als **Pflicht vor Rollout**
markiert, aber nie gebaut — Phase 0/1 fetcht und parst nur Rang-Daten, kein
`cost`-Feld, keine Ausgaben-Sicht, kein Pause-Schalter im UI. `serp_keywords.active`
existiert als Spalte, ist aber nirgends umschaltbar. Dieses Dokument schließt die
Lücke: Monitoring (Ausgaben + Task-Audit) + manuelle Freigabe/Pause, **kein**
automatischer Budget-Hard-Stop (Folge-Iteration).

## Gesperrte Entscheidungen (2026-07-18)

1. **Kostenquelle: echte Kosten aus dem DataForSEO-Postback** (`cost`-Feld pro
   Task), nicht geschätzt aus Task-Anzahl × Preistabelle — genau, spiegelt reale
   Abrechnung.
2. **Enable/Disable auf beiden Schichten, zusammen angezeigt:** die geteilte
   technische Einheit (`serp_keywords.active` — der eigentliche Kosten-Hebel,
   pausiert den täglichen Fetch für alle Projekte, die den Begriff tracken) UND
   die projekt-scoped `tracked_keywords.active` (bereits vorhanden, nur nicht im
   UI). Admin sieht die technische Einheit mit Kosten-Impact und kann in die
   referenzierenden Projekte/`tracked_keywords` hineinbohren.
3. **Kein automatischer Hard-Stop in dieser Iteration** — nur Sichtbarkeit +
   manuelles Pausieren. Budget-Schwellenwert + Alert-Mail bleibt Folge-Arbeit.
4. **Detailtiefe: beides** — Ausgaben-Summary + Keyword-Liste UND
   Per-Task-/API-Call-Audit-Log (Drill-down je technischer Einheit).

## Architektur — keine neue Tabelle

`worker_task_events` (bereits vorhanden, generisches Audit-Table mit
`summary: jsonb`, `source`/`eventType`/`taskName`/`status`/`durationMs`) ist der
exakte Fit für den Task-Audit-Log — der Provider-Spec selbst schlug das vor
(„Kosten-Zähler pro Lauf in `worker_task_events`-Summary mitschreiben"). Der
Postback-Handler schreibt pro empfangenem Task **einen zusätzlichen Event-Eintrag**
zusätzlich zum bestehenden `serp_rankings`-Upsert:

```
source: "dataforseo"
eventType: "serp-fetch-complete"
taskName: "serp-fetch"
status: "success" | "error"
summary: { serpKeywordId, cost, resultCount, providerTaskId, keyword, locationCode, languageCode, device }
```

**Ausgaben-Summary und Kosten-je-Einheit werden on-read aggregiert**
(`SUM((summary->>'cost')::numeric)` gruppiert nach Tag bzw. `serpKeywordId`) —
kein neues Spalten-Tracking, kein Doppel-Buchführungsrisiko. Passt zum bereits
etablierten „derive-on-read"-Muster (Wettbewerber-Matrix, Frontend-Spec §3a).

## Backend

### 1. Echte Kosten parsen

`server/workers/lib/serp/dataforseo.ts` — `SerpResult` bekommt `cost: number`;
`parseSerpPayload` liest `task.cost` aus der DataForSEO-Antwort (Standard-Feld
jeder Task-Response). Fallback `0`, falls das Feld fehlt (z. B. in älteren
Mock-Payloads) — nicht werfen.

### 2. Audit-Event beim Postback

`server/api/serp/postback/[secret].post.ts` — nach dem bestehenden
`serpRankings`-Upsert einen `worker_task_events`-Eintrag schreiben (existierender
Helper `recordWorkerTaskEvent`, analog zu anderen Workern). Erfolgt **nach** dem
Daten-Write, gleiche Reihenfolge-Disziplin wie das SSE-Event aus Task 7 der
letzten Iteration.

### 3. Admin-Endpunkte (`server/api/admin/dataforseo/`, `requireAdmin`-Guard

wie alle bestehenden Admin-Routen)

| Endpunkt                                  | Zweck                                                                                                                  |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `GET .../spend`                           | Summe heute/Monat + Tages-Trendserie (aggregiert aus `worker_task_events`)                                             |
| `GET .../keywords`                        | Alle `serp_keywords`-Zeilen + Kosten-bis-heute, zuletzt gemessen, `active`, Anzahl referenzierender `tracked_keywords` |
| `GET .../keywords/[id]/tasks`             | Task-Audit-Log einer technischen Einheit (Drill-down, paginiert wie `worker-task-events.get.ts`)                       |
| `PATCH .../keywords/[id]`                 | `serp_keywords.active` umschalten (stoppt künftige Enqueues für die geteilte Einheit)                                  |
| `GET .../tracked-keywords?serpKeywordId=` | `tracked_keywords`, die eine Einheit referenzieren (welche Projekte)                                                   |
| `PATCH .../tracked-keywords/[id]`         | `tracked_keywords.active` umschalten (Projekt-Ebene)                                                                   |

### 4. Enqueue respektiert `active`

`server/workers/processors/serp-enqueue.ts` — verifizieren/ergänzen, dass inaktive
`serp_keywords` beim täglichen Enqueue übersprungen werden. Ohne diese Prüfung
hätte der Pause-Schalter keine Wirkung — das ist der eigentliche Kosten-Hebel,
muss getestet sein.

## Frontend

- Neue Seite `app/pages/admin/dataforseo.vue`, `layout: "admin"`,
  `middleware: "admin"`, Eintrag in `AdminSidebar.vue` — spiegelt
  `admin/workers.vue`-Konventionen (i18n via `t()`/`$t()`, Filter, paginierte
  Tabelle, `$toast` für Aktionen).
- **Ausgaben-Sektion:** KPI-Karten (heute/Monat) + Trend-Chart (Wiederverwendung
  `PrototypeTrendChart`/`MetricCard`, keine neue Chart-Infrastruktur).
- **Technische-Einheiten-Tabelle:** Keyword, Standort/Sprache/Gerät,
  Kosten-bis-heute, zuletzt gemessen, Aktiv-Toggle, Projekte-Anzahl → Drill-down.
- **Drill-down-Panel/Route:** referenzierende `tracked_keywords` (mit eigenem
  Toggle) + roher Task-Audit-Log für die gewählte Einheit.

**i18n:** neuer `admin.dataforseo.*`-Namespace, de default, folgt bestehender
`admin.*`-Konvention.

## Tests

- Provider: `parseSerpPayload` liest `cost` korrekt (inkl. Fallback bei
  fehlendem Feld) — Erweiterung der bestehenden
  `server/workers/lib/serp/__tests__/dataforseo.test.ts`.
- Postback: Audit-Event wird nach dem Daten-Write geschrieben, nicht davor.
- Enqueue: inaktive `serp_keywords` werden übersprungen (Regressionsschutz für
  den Kosten-Hebel — das war die zentrale Lücke).
- Admin-Endpunkte: `requireAdmin`-Gate, Aggregation korrekt (Summe stimmt über
  mehrere `worker_task_events`-Zeilen).
- Toggle-Endpunkte: `active`-Flip persistiert, wirkt sich auf den nächsten
  Enqueue-Lauf aus (Integrationstest gegen den Prozessor, falls DB verfügbar).

## Out of Scope (bewusst verschoben)

- Automatischer Budget-Hard-Stop + Alert-Mail (Provider-Spec §6, Folge-Iteration).
- Preistabellen-Pflege für den Suchvolumen-Endpunkt (separater, günstigerer
  Kanal — eigenes Thema).
- Bulk-Pause über mehrere Einheiten gleichzeitig (Post-MVP, falls Bedarf).
