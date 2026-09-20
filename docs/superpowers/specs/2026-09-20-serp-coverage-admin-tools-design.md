# SERP-Messwerte und Coverage (Admin-MCP) — Design

**Datum:** 2026-09-20
**Betrifft:** `server/db/schema.postgres.ts`, `server/db/migrations/postgres/0038_serp_task_log_config_hash.sql`,
`server/services/serp/enqueue.ts`, `server/services/serp/reconcile.ts`,
`server/services/admin/serp-coverage.ts` (neu), `server/services/admin/serp-measurements.ts` (neu),
`server/utils/mcp/admin/tools/serp-coverage.ts` (neu), `server/utils/mcp/admin/tools/serp-measurements.ts` (neu),
`server/utils/mcp/admin/tool-defs.ts`, `server/services/notifications/ranking-alerts.ts`,
`server/services/notifications/alert-rules.ts`, `server/services/performance/mcp-analyze.ts`,
`shared/types/events.ts`
**Status:** entworfen, abgenommen im Brainstorming

## Problem

Bei der Prüfung vermeintlicher Rankingverluste ("babybauchshooting jena", "hochzeitsfotograf
jena") ließ sich nicht klären, ob der Verlust echt ist oder aus der Messung kommt. Drei
Befunde:

- `daily-serp-tracking` meldet jeden Tag `success` mit `queued: 1`. Am 19.08., 20.08. und
  12.09. fielen trotzdem keine DataForSEO-Kosten an. Der Cron-Status sagt also nur, dass
  etwas eingereiht wurde, nicht dass Ergebnisse gespeichert sind.
- Am 23.08. und 15.09. liegen die Kosten krumm (0,01395 bzw. 0,0159 statt 0,0144 bzw.
  0,0168). Das deutet auf Teilausfälle einzelner Keywords hin.
- Um den 13.09. steigen die Tageskosten von 0,0144 auf 0,0168, also von 6 auf 7 Tasks. Ob
  sich dabei auch Tiefe, Location oder Device geändert hat, ist über die bestehenden Tools
  nicht sichtbar.

Die bestehenden Admin-Tools zeigen weder einzelne SERP-Messwerte noch Lücken.
`admin_dataforseo_status` liefert Kostensummen, `admin_query_task_events` liefert Job-Läufe —
beides ohne Bezug zur Frage, ob ein bestimmtes Keyword an einem bestimmten Tag gemessen
wurde.

## Ausgangslage im Schema

Der Draft-Entwurf setzte drei Dinge als gespeichert voraus, die es nicht sind. Geprüft gegen
`server/db/schema.postgres.ts`:

- **`serp_keywords`** ist reiner Ist-Zustand (der Tabellenkommentar sagt das ausdrücklich):
  `active`, `location_code`, `language_code`, `device`, `last_enqueued_at`,
  `last_measured_at`. Keine Historie. Welche Einheiten am 19.08. aktiv waren, steht nirgends;
  eine Config-Änderung überschreibt die Zeile.
- **`serp_task_log`** ist das Ereignisprotokoll daneben: eine Zeile pro dispatchtem
  DataForSEO-Task mit `serp_keyword_id`, `provider_task_id`, `enqueued_at`, `retrieved_at`,
  `abandoned_at`.
- **`serp_rankings`** hält eine Zeile pro `(serp_keyword_id, date)` mit der vollen Top-100 in
  `items`. **Keine Positionsspalte** — die Projektposition wird zur Laufzeit über
  `ownRankForDomain(items, domain)` abgeleitet (`server/services/serp/history.ts:60`).
- **Kosten** liegen in `worker_task_events.summary.cost`, adressiert über
  `summary.serpKeywordId`, mit 90-Tage-Fenster (`server/services/admin/dataforseo.ts:29`).
- **`gsc_daily_query`** trägt `query` + `date` + `position` + `impressions`; die
  impressionsgewichtete Position wird dort bereits berechnet
  (`server/repositories/gsc-daily-query.repo.ts:250`).

Daraus folgen die drei Entscheidungen unten.

## Entscheidungen

### E1 — Soll kommt aus `serp_task_log`, nicht aus einer Rekonstruktion

`expected` eines Tages = Anzahl distinkter `serp_keyword_id` mit einer
`serp_task_log`-Zeile, deren `enqueued_at` auf diesen Tag fällt.

Damit ist die Soll-Zahl eine belegbare Aussage ("so viele Tasks haben wir rausgeschickt")
statt einer Schätzung. Der Preis: ein Keyword, das nie enqueued wurde, ist hier unsichtbar.
Genau dafür steht `cron.queued` daneben — ein Tag mit `queued >= 1` und `expected: 0` ist
der Cron, der lief, ohne zu dispatchen. Das Ausgabefeld `expectedSource: "task_log"` macht
diese Grenze für den Leser explizit, statt sie im Tool-Text zu verstecken.

Verworfen: Ableitung aus `serp_keywords.active` + `created_at`. Für später deaktivierte oder
gelöschte Keywords ist sie rückwirkend falsch, und zwar unbemerkbar falsch.

### E2 — `config_hash` wandert als Spalte ins Task-Log

Neue Spalte `serp_task_log.config_hash text` (nullable), beim Dispatch aus
`location_code|language_code|device|depth` gebildet. Ab Einführung echte Historie, am
richtigen Ort: dieselbe Zeile, die auch die Soll-Zahl trägt.

Bestandszeilen bleiben `null`. Beide Tools geben dafür `config_hash: null` aus und melden
`configHashKnown: false` in der Zusammenfassung — nie den heutigen Wert rückdatiert, weil
das eine Vergleichbarkeit behaupten würde, die niemand geprüft hat.

### E3 — Coverage zählt pipelineseitig, `not_found` lebt nur im Detail-Tool

`admin_serp_coverage` soll ohne `projectCuid` über alle Projekte laufen. "Nicht in den Top N"
braucht aber eine Projektdomain. Also:

- Coverage: `measured` = es existiert eine `serp_rankings`-Zeile für `(unit, date)`. Kein
  `not_found`.
- Measurements: `projectCuid` ist Pflicht, Domain über `projectDomain()`, und erst dort
  trennen sich `measured` und `not_found`.

Damit heißt `measured` in beiden Tools dasselbe: gemessen. Coverage bleibt eine reine
Pipeline-Aussage, wie ihr Name sagt.

## Ziele

- Für jeden Tag und jedes Projekt ist belegbar, ob die SERP-Pipeline vollständig gemessen hat.
- Für jedes Keyword und jeden Tag ist der gespeicherte Messwert einsehbar, Lücken eingeschlossen.
- `not_found` (echtes Messergebnis) und `missing` (Pipelinelücke) sind überall getrennt.
- Ranking-Alerts vergleichen nicht mehr gegen Lückentage.
- Eine unvollständige Nacht wird sichtbar, ohne dass jemand Admin-Tools abfragt.

## Nicht-Ziele

- Rekonstruktion der Soll-Zahl für Tage vor Einführung dieser Spalte (siehe E1/E2).
- Änderungen an der Page-Discovery. Der Nebenbefund (eine `www.`-URL ohne Trailing Slash und
  ein Bild von `cms.50mm-freunde.de` als Seiten-Sample, `samples_analyzed: 0`) ist real,
  gehört aber in ein eigenes Ticket.

## 1. Migration

`server/db/migrations/postgres/0038_serp_task_log_config_hash.sql`:

```sql
ALTER TABLE "serp_task_log" ADD COLUMN "config_hash" text;
```

Handgeschrieben plus Journal-Eintrag `idx: 38` in
`server/db/migrations/postgres/meta/_journal.json`; `db:generate` ist nicht benutzbar (die
Snapshots stehen auf 0006). Dazu das Feld in `serpTaskLog` in `schema.postgres.ts`.

Kein Index: die Spalte wird nie gefiltert, nur pro Tag als Menge gelesen.

`server/services/serp/enqueue.ts` schreibt den Wert beim Anlegen der Task-Log-Zeile. Hash =
die ersten 8 Hex-Zeichen eines SHA-256 über `${locationCode}|${languageCode}|${device}|${depth}`.
Kurz genug zum Lesen, stabil genug zum Vergleichen; der Klartext steht ohnehin in jeder
Measurements-Zeile daneben, der Hash ist nur der Wechselmelder.

## 2. `admin_serp_coverage`

`server/services/admin/serp-coverage.ts` (Logik) + `server/utils/mcp/admin/tools/serp-coverage.ts`
(Tool-Def), registriert in `tool-defs.ts`. Read-only, kein `confirmToken`.

### Input

```ts
const input = z.object({
  projectCuid: z.string().min(1).optional(),   // leer = alle Projekte
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  onlyIncomplete: z.boolean().default(false),
});
```

camelCase, wie die übrigen Admin-Tools (`taskIds`, `pageSize`). Der Draft-Entwurf schrieb
snake_case; das ist die Konvention der nutzerseitigen `rankheld_*`-Tools, nicht der Admin-Tools.

Zeitraum auf 90 Tage begrenzt — jenseits davon liefert das Kostenfenster ohnehin nichts, und
unbegrenzte Scans über Zeitreihen-Tabellen sind hier der bekannte OOM-Pfad.

### Ausgabe pro Tag und Projekt

| Feld | Quelle |
| --- | --- |
| `date` | Tag |
| `projectCuid` | `null`, wenn ohne Projektfilter aufgerufen |
| `expected` | distinkte `serp_keyword_id` in `serp_task_log` mit `enqueued_at` an dem Tag |
| `expectedSource` | konstant `"task_log"` |
| `measured` | `serp_rankings`-Zeile existiert für `(unit, date)` |
| `failed` | `abandoned_at IS NOT NULL` |
| `pending` | `retrieved_at IS NULL AND abandoned_at IS NULL` |
| `missing` | `expected - measured - failed - pending` |
| `coverage` | `measured / expected`, `null` bei `expected = 0` |
| `cost` | Summe `worker_task_events.summary.cost` dieser Einheiten an dem Tag |
| `costExpected` | `expected × Median-Kosten pro Task im Fenster` |
| `configHashes` | distinkte Nicht-`null`-Werte der Task-Log-Zeilen des Tages |
| `configHashKnown` | `false`, wenn alle Zeilen des Tages `config_hash: null` tragen |
| `cron` | `{ scheduled, queued }` aus `worker_task_events` |
| `missingKeywordIds` | die unzugeordneten Einheiten-IDs |

`coverage` ist bewusst `null` und nicht `0`, wenn nichts dispatcht wurde: "nichts
rausgeschickt" und "alles rausgeschickt, nichts angekommen" sind verschiedene Fehler, und nur
der zweite ist ein Pipelinefehler.

`pending` bleibt von `missing` getrennt. Ein Check um 04:05 würde sonst alles als verloren
melden, obwohl die Ergebnisse erst um 04:08 eintreffen. `missing` gilt erst, wenn der
Reconcile-Sweep durchgelaufen ist.

`costExpected` nutzt den Median statt des Mittels: ein einzelner teurer Task (höhere Tiefe,
anderer Location-Code) würde das Mittel so verschieben, dass der Soll-Ist-Vergleich an genau
dem Tag unbrauchbar wird, an dem sich die Config geändert hat.

### Zusammenfassung über den Zeitraum

```ts
{
  days: 30,
  daysComplete: 26,
  daysPartial: 2,        // 0 < coverage < 1
  daysEmpty: 1,          // coverage === 0
  daysNoDispatch: 1,     // expected === 0, coverage === null
  coverageAvg: 0.93,     // Mittel über Tage mit expected > 0
  costActual: 0.43,
  costExpected: 0.46,
  incompleteDates: ["2026-08-19", "2026-08-20", "2026-08-23", "2026-09-12"],
  configChanges: [{ date: "2026-09-13", expectedBefore: 6, expectedAfter: 7, hashesBefore: ["a91f2c7d"], hashesAfter: ["c07b41e9"] }],
}
```

`configChanges` entsteht aus zwei unabhängigen Deltas: der `expected`-Zahl und der
Hash-Menge. Der Sprung von 6 auf 7 am 13.09. fällt über das erste auf, eine stille
Tiefenänderung bei gleicher Keyword-Zahl über das zweite.

`onlyIncomplete: true` filtert die Tageszeilen auf `coverage < 1 || failed > 0`; die
Zusammenfassung bleibt über den vollen Zeitraum gerechnet, sonst würde `daysComplete`
immer 0 melden.

## 3. `admin_serp_measurements`

`server/services/admin/serp-measurements.ts` + `server/utils/mcp/admin/tools/serp-measurements.ts`.
Read-only.

### Input

```ts
const input = z.object({
  projectCuid: z.string().min(1),          // Pflicht — siehe E3
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  serpKeywordIds: z.array(z.number().int()).optional(),
  keywordQuery: z.string().optional(),     // Teilstring, case-insensitive
  status: z.enum(["measured", "not_found", "missing", "failed", "pending"]).optional(),
  includeGsc: z.boolean().default(false),
});
```

### Ausgabe pro Zeile

Eine Zeile je `(Einheit, Datum)` über den vollen Zeitraum, Lücken eingeschlossen.

```ts
{
  date: "2026-09-12",
  serpKeywordId: 6,
  keyword: "babybauchshooting jena",
  status: "missing",        // measured | not_found | missing | failed | pending
  position: null,           // ownRankForDomain(items, domain)
  rankingUrl: null,
  depth: null,              // items.length — die real gemessene Tiefe
  locationCode: 2276,
  languageCode: "de",
  device: "desktop",
  configHash: null,
  providerTaskId: null,
  cost: null,
  gsc: { impressions: 2, positionWeighted: 16.5 },   // nur bei includeGsc
}
```

`depth` ist `items.length` der gespeicherten Zeile, nicht die konfigurierte Tiefe. Nur so
lässt sich ein `not_found` einordnen: "nicht unter 100 gefundenen Ergebnissen" ist eine
andere Aussage als "nicht unter 12".

`status` klassifiziert in dieser Reihenfolge: Ranking-Zeile vorhanden → `measured` oder
`not_found` je nach `position`; sonst `abandoned_at` → `failed`; sonst offene Task-Log-Zeile
→ `pending`; sonst `missing`.

`missing` erscheint als eigene Zeile, statt zu fehlen. Fehlende Tage fallen sonst
stillschweigend aus jeder Auswertung, und ein Chart verbindet die Punkte davor und danach,
als wäre nichts gewesen.

`not_found` und `missing` sind verschieden. "Nicht in den Top N" ist ein echtes
Messergebnis, "nicht gemessen" eine Lücke in der Pipeline. Ein Alert darf nur auf das erste
reagieren — siehe Abschnitt 4.

`includeGsc` verbindet über die normalisierte Query und das Datum auf `gsc_daily_query`,
eingeschränkt auf die GSC-Properties dieses Projekts. `positionWeighted` =
`SUM(position × impressions) / SUM(impressions)`, dieselbe Formel wie
`gsc-daily-query.repo.ts:250`. Das ist der Plausibilitätscheck: fällt die SERP-Messung auf
31, während GSC am selben Tag 16 zeigt, spricht das für ein Messartefakt.

### Zusammenfassung je Keyword

```ts
{
  serpKeywordId: 6,
  keyword: "babybauchshooting jena",
  daysTotal: 30,
  daysMeasured: 27,
  daysNotFound: 1,
  daysMissing: 2,
  missingDates: ["2026-08-20", "2026-09-12"],
  configChanges: [{ date: "2026-09-13", from: "a91f2c7d", to: "c07b41e9" }],
  positionMedian: 15,
  positionMin: 12,
  positionMax: 31,
}
```

`positionMedian/Min/Max` rechnen nur über `measured`-Tage. `not_found` als "Position 101"
einzurechnen wäre eine erfundene Zahl, `missing` mitzuzählen wäre der Fehler, den dieses
Tool aufdecken soll.

## 4. Folgeänderungen

### 4.1 Alerts überspringen Lückentage

`detectProjectAlerts` (`server/services/notifications/alert-rules.ts:49`) vergleicht
`keyword.previousPosition` gegen `keyword.position`. Ist einer der beiden Tage eine Lücke,
entsteht ein Phantom-Drop.

`server/services/notifications/ranking-alerts.ts` lädt vor dem Regellauf die Coverage der
beiden betroffenen Tage und reicht sie als `coverageByDate` durch. `detectProjectAlerts`
überspringt jedes Keyword, dessen aktueller oder voriger Messtag `coverage < 1` hat, und
zählt die Übersprungenen in das Laufergebnis (`RankingAlertRunResult`), damit eine stille
Nacht als stille Nacht sichtbar ist und nicht als "keine Alerts".

Die Coverage-Berechnung dafür kommt aus derselben Funktion in
`server/services/admin/serp-coverage.ts` wie das Tool — nicht als zweite Implementierung in
der Notification-Schicht.

### 4.2 Sync-Event `serp-coverage-incomplete`

Neuer Wert in der `EventType`-Union in `shared/types/events.ts` plus zugehörigem Interface
(Union in Code, nicht als DB-Enum — `sync_events.type` ist `text`).

```ts
export interface SerpCoverageIncompleteEvent {
  type: "serp-coverage-incomplete";
  timestamp: string;
  metadata: {
    date: string;
    expected: number;
    measured: number;
    missing_keyword_ids: number[];
  };
}
```

Nach dem Reconcile-Sweep (`server/services/serp/reconcile.ts`) schreibt die Pipeline für den
Vortag je Projekt mit `coverage < 1` ein solches Event. Die Lücke taucht dann in
`rankheld_list_sync_events` auf, ohne dass jemand die Admin-Tools abfragen muss.

Geschrieben wird erst nach dem Sweep, nie davor: vorher ist jedes `missing` noch ein
`pending`.

### 4.3 Cron-Status trennt Einreihen von Ergebnissen

`daily-serp-tracking` behält sein Enqueue-Event, meldet aber `status: "partial"` statt
`success` — das Einreihen ist belegt, das Ergebnis nicht. Der Reconcile-Sweep schreibt ein
zweites Event `daily-serp-reconcile` mit der Coverage-Zahl des Vortags und dem endgültigen
Status.

Damit kann ein Tag wie der 12.09. nicht mehr als grün durchgehen, an dem `queued: 1` das
Einzige war, was wirklich passiert ist.

### 4.4 `rankheld_analyze_performance`: Position umbenennen

`server/services/performance/mcp-analyze.ts:76` bildet ein ungewichtetes Tagesmittel
(`positionTotal / positionCount`). Das zeigen die Nachkommastellen: 29,0901191333… ist eine
Division durch 30 Tage, 24,820833214… eine durch 28. Ein Tag mit einer einzigen Impression
auf Position 50 zählt dort so viel wie ein Tag mit 10 Impressionen auf Position 20. Das
weicht von der GSC-Oberfläche ab.

Das Feld heißt künftig `position_daily_mean` — Bedeutung unverändert, Name ehrlich. Daneben
tritt `position_weighted` (`Σ position × impressions / Σ impressions`), berechnet in
derselben Aggregationsschleife, also ohne zweite Abfrage.

Bewusst kein stiller Wechsel der Semantik von `position`: bestehende Annotationen und frühere
Agent-Antworten beziehen sich auf die alten Zahlen. Ein Rename bricht sichtbar, eine stille
Umdeutung bricht unsichtbar. Die Tool-Beschreibung nennt beide Felder und den Unterschied.

## Fehlerfälle

- **Zeitraum > 90 Tage:** `statusCode: 400` mit Nennung der Grenze, wie `clampDateRange` in
  `server/utils/mcp/tools/performance.ts` — dort wird gekappt; hier wird abgelehnt, weil eine
  stillschweigend gekappte Coverage-Abfrage eine falsche Vollständigkeitsaussage wäre.
- **`projectCuid` unbekannt:** `statusCode: 404`.
- **Projekt ohne Domain** (`projectDomain()` liefert nichts): `admin_serp_measurements`
  antwortet mit Zeilen, deren `status` nur `measured`/`missing`/`failed`/`pending` kennt, und
  einer Warnung — statt jede Zeile als `not_found` auszugeben.
- **Kein GSC-Property bei `includeGsc: true`:** `gsc: null` pro Zeile plus eine Warnung,
  kein Fehler.

## Tests

Unit (`vitest`, `test:unit`):

- Coverage-Aggregation: vollständiger Tag, Teiltag, Nulltag, Tag ohne Dispatch
  (`coverage === null`), `pending` vs. `missing`, `onlyIncomplete` lässt die Zusammenfassung
  unangetastet.
- `configChanges`: Wechsel allein über die Zahl, Wechsel allein über die Hash-Menge, Zeitraum
  ganz ohne Hashes (`configHashKnown: false`).
- Status-Klassifikation in `serp-measurements` über alle fünf Zweige.
- Gewichtete Position in `mcp-analyze`: Gewichtung gegen Mittel bei ungleichen Impressionen,
  `impressions: 0` fällt nicht durch eine Division durch null.
- `detectProjectAlerts` unterdrückt den Drop über einen Lückentag und meldet ihn als
  übersprungen.

Integration (`test:integration`, je ein `.itest.ts` pro Service): gegen die echte Datenbank,
mit einem absichtlich gesetzten Lückentag, einem Teiltag und einem Config-Wechsel im Fixture.
Die Pflicht-Prüfung ist, dass beide Tools denselben Tag gleich bewerten — Coverage meldet
`missing: 1`, Measurements liefert dafür genau eine `missing`-Zeile.

## Offene Punkte

Keine. Der Nebenbefund zur Page-Discovery ist als Nicht-Ziel festgehalten und braucht eine
eigene Spec.
