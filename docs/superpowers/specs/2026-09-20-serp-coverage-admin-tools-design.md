# SERP-Messwerte und Coverage (Admin-MCP) — Design

**Datum:** 2026-09-20
**Betrifft:** `server/db/schema.postgres.ts`, `server/db/migrations/postgres/0038_serp_task_log_config_hash.sql`,
`server/services/serp/enqueue.ts`, `server/services/serp/reconcile.ts`,
`server/services/admin/serp-coverage.ts` (neu), `server/services/admin/serp-measurements.ts` (neu),
`server/utils/mcp/admin/tools/serp-coverage.ts` (neu), `server/utils/mcp/admin/tools/serp-measurements.ts` (neu),
`server/utils/mcp/admin/tool-defs.ts`, `server/services/notifications/ranking-alerts.ts`,
`server/services/notifications/alert-rules.ts`, `server/services/performance/mcp-analyze.ts`,
`shared/types/events.ts`
**Status:** entworfen, abgenommen im Brainstorming, überarbeitet nach Grilling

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

## Ausgangslage im Code

Alles hier ist gegen den Code geprüft, nicht angenommen. Die Prüfung hat den ersten Entwurf
dieser Spec an vier Stellen widerlegt; die Korrekturen stehen in den Entscheidungen unten.

### Wo die Messung entsteht

`enqueueSerpTasks` (`server/services/serp/enqueue.ts`) läuft beim Cron **ohne Argument**,
also global über alle fälligen Einheiten — nicht pro Projekt (Aufruf:
`server/workers/processors/serp-enqueue.ts:16`). Der Ablauf pro Lauf:

1. Fällige Einheiten nach Kadenz (`isSerpKeywordDue`, gegen `last_enqueued_at`).
2. **In-flight-Dedup:** Einheiten mit offener `serp_task_log`-Zeile werden übersprungen und
   als `skippedInFlight` gezählt (`enqueue.ts:82`).
3. POST an DataForSEO in Batches.
4. **Nur Einheiten mit zurückgegebener Task-ID** bekommen eine `serp_task_log`-Zeile
   (`enqueue.ts:118`) und ein `last_enqueued_at` (`enqueue.ts:156`). Die übrigen zählen als
   `droppedNoTaskId` und landen ausschließlich in einem `log.warn` mit `unitIds`
   (`enqueue.ts:145`).
5. Rückgabe: `{ enqueued, skippedInFlight, droppedNoTaskId }`.

Der Kommentar bei `enqueue.ts:152` beschreibt den Schaden aus Schritt 4 wörtlich: eine
Einheit ohne Task-ID war "beides — unsichtbar für Reconcile und nicht wieder-enqueuebar", das
Keyword hörte auf, gemessen zu werden, "und jeder Zähler ging weiterhin auf". Das ist die
plausibelste Erklärung für 23.08. und 15.09.

**Der Rückgabewert jedes Processors wird als `worker_task_events.summary` gespeichert**
(`server/workers/queues.ts:387`). Diese drei Zahlen liegen also für jeden vergangenen Tag
bereits in der Datenbank.

### Tiefe

`const DEFAULT_DEPTH = Number(process.env.DATAFORSEO_SERP_DEPTH) || 20;`
(`enqueue.ts:17`), verwendet für jede Einheit (`enqueue.ts:98`). **Die Messtiefe ist 20, nicht
100**, sie ist global per Umgebungsvariable gesetzt, pro Keyword nicht einstellbar, und eine
Änderung daran ist nirgends protokolliert. Der Kommentar an `serp_rankings` ("full parsed
organic top-100") beschreibt die Kapazität der Spalte, nicht die tatsächliche Anfrage.

### Tabellen

- **`serp_keywords`** ist reiner Ist-Zustand (der Tabellenkommentar sagt das ausdrücklich):
  `active`, `location_code`, `language_code`, `device`, `last_enqueued_at`,
  `last_measured_at`. Keine Historie. Welche Einheiten am 19.08. aktiv waren, steht nirgends;
  eine Config-Änderung überschreibt die Zeile. Zusätzlich ist die Tabelle **projektagnostisch
  und dedupliziert**: eine Einheit, ein Task, eine Ranking-Zeile — geteilt von jedem Projekt,
  das denselben Term trackt.
- **`serp_task_log`**: eine Zeile pro erfolgreich dispatchtem Task, mit `serp_keyword_id`,
  `provider_task_id`, `enqueued_at`, `retrieved_at`, `abandoned_at`.
- **`serp_rankings`**: eine Zeile pro `(serp_keyword_id, date)`, Ergebnisse in `items`. **Keine
  Positionsspalte** — die Projektposition wird zur Laufzeit über `ownRankForDomain(items,
  domain)` abgeleitet (`server/services/serp/history.ts:60`). `date` entsteht aus
  `new Date().toISOString().slice(0, 10)`, also **UTC** (`server/services/serp/import.ts:140`).
- **Kosten** liegen in `worker_task_events.summary.cost`, adressiert über
  `summary.serpKeywordId`, mit 90-Tage-Fenster (`server/services/admin/dataforseo.ts:29`).
- **`gsc_daily_query`** trägt `query`, `date`, `position`, `impressions`; die
  impressionsgewichtete Position wird dort bereits berechnet
  (`server/repositories/gsc-daily-query.repo.ts:250`).

## Entscheidungen

### E1 — Soll kommt aus dem Enqueue-Lauf, die ID-Liste aus dem Task-Log

Der erste Entwurf nahm `expected` allein aus `serp_task_log`. Das ist falsch, und zwar
genau an der Stelle, um die es geht: eine Task-Log-Zeile entsteht erst, wenn DataForSEO eine
Task-ID zurückgab. Ein Tag, an dem der POST scheiterte oder an dem jede Einheit als
`skippedInFlight` durchfiel, hätte `expected: 0` geliefert und die sieben verlorenen Keywords
nirgends gezeigt.

Stattdessen zwei Blöcke pro Tageszeile, aus zwei verschiedenen Quellen, nie vermischt:

- **`run`** — die systemweite Wahrheit aus `worker_task_events.summary` der
  `serp-enqueue`-Läufe des Tages (über mehrere Läufe summiert, weil ein manueller Enqueue
  neben dem Cron laufen kann): `enqueued`, `skippedInFlight`, `droppedNoTaskId`, plus
  `cron: { scheduled, queued }`. Global, nicht projektbezogen — der Cron ist es auch.
- **`project`** — die aus dem Task-Log rekonstruierbare Projektsicht, mit IDs:
  `dispatched`, `blockedInFlight`, `measured`, `failed`, `pending`, `missing`.

`blockedInFlight` ist pro Einheit rekonstruierbar (offene Task-Log-Zeile aus einer Vornacht,
keine neue Zeile an diesem Tag) und deshalb im Projektblock. `droppedNoTaskId` ist es heute
nicht — die IDs stehen nur im Log.

Deshalb **eine Zeile Änderung in `enqueue.ts`**: der Rückgabewert führt zusätzlich
`droppedUnitIds: number[]`. Kein Schema-Change, `summary` ist JSONB. Ab Deploy ist die
Blindstelle pro Projekt zuordenbar und erscheint als `project.droppedNoTaskId` mit IDs; für
Tage davor bleibt nur `run.droppedNoTaskId` als globale Zahl.

Die Ausgabe behauptet nie mehr, als sie belegen kann: `expectedSource` nennt pro Tag
`"run_summary"` oder — fehlt das Enqueue-Event ganz — `"task_log"`.

Verworfen: Ableitung aus `serp_keywords.active` + `created_at`. Für später deaktivierte oder
gelöschte Keywords ist sie rückwirkend falsch, und zwar unbemerkbar falsch.

### E2 — `config_hash` wandert als Spalte ins Task-Log

Neue Spalte `serp_task_log.config_hash text` (nullable), beim Dispatch aus
`location_code|language_code|device|depth` gebildet.

Die Tiefe ist dabei der eigentliche Grund. `location_code`, `language_code` und `device`
stehen wenigstens im aktuellen Ist-Zustand der Einheit; die Tiefe steht in einer
Umgebungsvariablen, und eine Änderung daran verschiebt jede Position jedes Keywords
gleichzeitig, ohne eine einzige Spur zu hinterlassen. Der Hash ist die erste Aufzeichnung
davon.

Bestandszeilen bleiben `null`. Beide Tools geben dafür `configHash: null` aus und melden
`configHashKnown: false` in der Zusammenfassung — nie den heutigen Wert rückdatiert, weil
das eine Vergleichbarkeit behaupten würde, die niemand geprüft hat.

### E3 — Coverage zählt pipelineseitig, `not_found` lebt nur im Detail-Tool

`admin_serp_coverage` soll ohne `projectCuid` über alle Projekte laufen. "Nicht in den
gemessenen Ergebnissen" braucht aber eine Projektdomain. Also:

- Coverage: `measured` = es existiert eine `serp_rankings`-Zeile für `(unit, date)`. Kein
  `not_found`.
- Measurements: `projectCuid` ist Pflicht, Domain über `projectDomain()`, und erst dort
  trennen sich `measured` und `not_found`.

Damit heißt `measured` in beiden Tools dasselbe: gemessen. Coverage bleibt eine reine
Pipeline-Aussage, wie ihr Name sagt.

### E4 — Kosten nur dort ausweisen, wo sie der Rechnung entsprechen

Eine Einheit ist projektübergreifend geteilt. Tracken zwei Projekte "hochzeitsfotograf jena",
zahlt das System **einen** Task. Kosten pro Projekt auszuweisen summiert sich über alle
Projekte hinweg über die tatsächliche Rechnung hinaus; sie anteilig zu verteilen erfindet
eine Zahl, die auf keiner Rechnung steht.

Deshalb: `cost` und `costExpected` erscheinen **nur im projektagnostischen Aufruf**. Mit
`projectCuid` heißt das Feld `costAttributed` und trägt `sharedUnits: n` daneben — die Zahl
der Einheiten dieses Tages, die noch mindestens ein anderes Projekt trackt. Ist `sharedUnits:
0`, ist `costAttributed` exakt; sonst ist es eine Obergrenze, und das Feld daneben sagt es.

Nur so bleibt `admin_dataforseo_status` die gegenprüfbare Referenz.

### E5 — Messtiefe wird pro Zeile ausgewiesen

`not_found` bei Tiefe 20 heißt "nicht unter den ersten 20 Ergebnissen". Ein Keyword auf
Position 24 ist damit dauerhaft `not_found` und sieht in jeder Auswertung aus wie ein
Totalverlust — plausibel als Miterklärung des Ausgangsfalls, unabhängig von jeder Lücke.

Jede Measurements-Zeile trägt deshalb `depth` als Pflichtfeld, gefüllt aus `items.length`
der gespeicherten Zeile: die real gemessene Tiefe, nicht die konfigurierte. Die
Keyword-Zusammenfassung führt `depthChanges`, damit eine Änderung an
`DATAFORSEO_SERP_DEPTH` als das lesbar wird, was sie ist — ein Bruch in der Vergleichbarkeit
aller Werte davor und danach.

### E6 — Alle Tagesgrenzen sind UTC

`serp_rankings.date` ist bereits UTC-datiert (`import.ts:140`), `serp_task_log.enqueued_at`
ist `timestamptz`. Coverage bucketet `enqueued_at` in UTC. Eine zweite Zone einzuführen
würde die beiden Tabellen unvergleichbar machen — und ihr Vergleich ist das ganze Tool. Der
Enqueue läuft gegen 04:00, also nicht weit von der Tagesgrenze; eine stillschweigend andere
Zone würde dort Phantom-Lücken erzeugen.

Jede Tool-Beschreibung und jedes `date`-Feld benennt UTC ausdrücklich.

## Ziele

- Für jeden Tag ist belegbar, ob die SERP-Pipeline vollständig gemessen hat — einschließlich
  der beiden Wege, auf denen eine Einheit heute lautlos durchfällt (`skippedInFlight`,
  `droppedNoTaskId`).
- Für jedes Keyword und jeden Tag ist der gespeicherte Messwert einsehbar, Lücken eingeschlossen.
- `not_found` (echtes Messergebnis, bei bekannter Tiefe) und `missing` (Pipelinelücke) sind
  überall getrennt.
- Ranking-Alerts vergleichen nicht mehr gegen Lückentage — ohne dabei ganze Projekte
  stillzulegen.
- Eine unvollständige Nacht wird sichtbar, ohne dass jemand Admin-Tools abfragt.

## Nicht-Ziele

- Rekonstruktion der Soll-Zahl für Tage ohne Enqueue-Event (siehe E1).
- Projektgenaue Zuordnung von `droppedNoTaskId` für Tage vor dem Deploy (siehe E1).
- Änderungen an der Page-Discovery. Der Nebenbefund (eine `www.`-URL ohne Trailing Slash und
  ein Bild von `cms.50mm-freunde.de` als Seiten-Sample, `samples_analyzed: 0`) ist real,
  gehört aber in ein eigenes Ticket.
- Eine Korrektur der Messtiefe selbst. E5 macht sie sichtbar; ob 20 die richtige Tiefe ist,
  entscheidet sich danach, nicht hier.

## 1. Änderungen am Erfassungspfad

### 1.1 Migration

`server/db/migrations/postgres/0038_serp_task_log_config_hash.sql`:

```sql
ALTER TABLE "serp_task_log" ADD COLUMN "config_hash" text;
```

Handgeschrieben plus Journal-Eintrag `idx: 38` in
`server/db/migrations/postgres/meta/_journal.json`; `db:generate` ist nicht benutzbar (die
Snapshots stehen auf 0006). Dazu das Feld in `serpTaskLog` in `schema.postgres.ts`. Vor dem
Anlegen prüfen, ob auf `dev` inzwischen eine andere 0038 liegt.

Kein Index: die Spalte wird nie gefiltert, nur pro Tag als Menge gelesen.

### 1.2 `enqueue.ts`

Zwei Ergänzungen, beide klein:

- `config_hash` beim Anlegen der Task-Log-Zeile: die ersten 8 Hex-Zeichen eines SHA-256 über
  `${locationCode}|${languageCode}|${device}|${depth}`. Kurz genug zum Lesen, stabil genug
  zum Vergleichen; der Klartext steht ohnehin in jeder Measurements-Zeile daneben, der Hash
  ist nur der Wechselmelder.
- `droppedUnitIds: number[]` im Rückgabewert neben `droppedNoTaskId` (siehe E1). Die Liste
  existiert an der Stelle bereits als `droppedIds` (`enqueue.ts:143`) und wird heute nur
  geloggt.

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
snake_case; das ist die Konvention der nutzerseitigen `rankheld_*`-Tools, nicht der
Admin-Tools.

Zeitraum auf 90 Tage begrenzt — jenseits davon liefert das Kostenfenster ohnehin nichts, und
unbegrenzte Scans über Zeitreihen-Tabellen sind hier der bekannte OOM-Pfad.

### Ausgabe pro Tag

```ts
{
  date: "2026-09-12",              // UTC-Tag
  projectCuid: "gdu0bfc…" | null,
  expectedSource: "run_summary",   // | "task_log"

  run: {                           // systemweit, aus worker_task_events.summary
    enqueued: 0,
    skippedInFlight: 7,
    droppedNoTaskId: 0,
    cron: { scheduled: true, queued: 1 },
  },

  project: {                       // aus serp_task_log + serp_rankings
    dispatched: 0,
    blockedInFlight: 7,
    measured: 0,
    failed: 0,
    pending: 0,
    missing: 0,
    droppedNoTaskId: 0,            // nur für Tage nach dem Deploy von 1.2
    missingKeywordIds: [],
    blockedKeywordIds: [1, 3, 5, 6, 7, 8, 9],
  },

  coverage: null,                  // measured / dispatched, null bei dispatched === 0
  cost: 0,                         // nur ohne projectCuid
  costExpected: 0.0168,            // nur ohne projectCuid
  costAttributed: null,            // nur mit projectCuid
  sharedUnits: 0,                  // nur mit projectCuid
  configHashes: [],
  configHashKnown: false,
}
```

`coverage` ist `measured / project.dispatched` und bewusst `null`, wenn nichts dispatcht
wurde: "nichts rausgeschickt" und "alles rausgeschickt, nichts angekommen" sind verschiedene
Fehler, und nur der zweite ist ein Fehler der Messung. Der erste steht im `run`-Block, und
das obige Beispiel — `queued: 1`, `enqueued: 0`, `skippedInFlight: 7` — ist die Form, in der
der 12.09. sichtbar wird.

`pending` bleibt von `missing` getrennt. Ein Check um 04:05 würde sonst alles als verloren
melden, obwohl die Ergebnisse erst um 04:08 eintreffen. `missing` gilt erst, wenn der
Reconcile-Sweep durchgelaufen ist.

`costExpected` nutzt den Median der Kosten pro Task über den abgefragten Zeitraum statt des
Mittels: ein einzelner teurerer Task (anderer Location-Code, geänderte Tiefe) würde das
Mittel so verschieben, dass der Soll-Ist-Vergleich an genau dem Tag unbrauchbar wird, an dem
sich die Config geändert hat.

### Zusammenfassung über den Zeitraum

```ts
{
  days: 30,
  daysComplete: 26,
  daysPartial: 2,        // 0 < coverage < 1
  daysEmpty: 1,          // coverage === 0
  daysNoDispatch: 1,     // dispatched === 0, coverage === null
  coverageAvg: 0.93,     // Mittel über Tage mit dispatched > 0
  costActual: 0.43,      // nur ohne projectCuid
  costExpected: 0.46,    // nur ohne projectCuid
  incompleteDates: ["2026-08-19", "2026-08-20", "2026-08-23", "2026-09-12"],
  configChanges: [{
    date: "2026-09-13",
    dispatchedBefore: 6, dispatchedAfter: 7,
    hashesBefore: ["a91f2c7d"], hashesAfter: ["c07b41e9"],
  }],
  configHashKnown: true,
}
```

`configChanges` entsteht aus zwei unabhängigen Deltas: der Dispatch-Zahl und der Hash-Menge.
Der Sprung von 6 auf 7 am 13.09. fällt über das erste auf, eine stille Tiefenänderung bei
gleicher Keyword-Zahl über das zweite.

`onlyIncomplete: true` filtert die Tageszeilen auf `coverage < 1 || failed > 0 ||
blockedInFlight > 0`; die Zusammenfassung bleibt über den vollen Zeitraum gerechnet, sonst
würde `daysComplete` immer 0 melden.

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
  status: z.enum(["measured", "not_found", "missing", "failed", "pending", "blocked"]).optional(),
  includeGsc: z.boolean().default(false),
});
```

### Ausgabe pro Zeile

Eine Zeile je `(Einheit, Datum)` über den vollen Zeitraum, Lücken eingeschlossen.

```ts
{
  date: "2026-09-12",       // UTC-Tag
  serpKeywordId: 6,
  keyword: "babybauchshooting jena",
  status: "blocked",        // measured | not_found | missing | failed | pending | blocked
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

`status` klassifiziert in dieser Reihenfolge:

1. Ranking-Zeile vorhanden → `measured` (Position gefunden) oder `not_found` (Domain nicht
   unter den `depth` Ergebnissen).
2. Sonst Task-Log-Zeile mit `abandoned_at` → `failed`.
3. Sonst offene Task-Log-Zeile von diesem Tag → `pending`.
4. Sonst offene Task-Log-Zeile aus einer Vornacht → `blocked` (der In-flight-Dedup hat die
   Einheit an diesem Tag übersprungen).
5. Sonst → `missing`.

`blocked` ist gegenüber dem ersten Entwurf neu und kein Detail: es ist einer der beiden Wege,
auf denen ein Keyword heute lautlos aus der Messung fällt, und es sieht in jedem Chart genau
aus wie `missing`, hat aber eine völlig andere Ursache und eine andere Behebung.

`depth` ist `items.length` der gespeicherten Zeile, nicht die konfigurierte Tiefe (E5). Nur
so lässt sich ein `not_found` einordnen: "nicht unter 20 gefundenen Ergebnissen" ist eine
andere Aussage als "nicht unter 100".

`missing` erscheint als eigene Zeile, statt zu fehlen. Fehlende Tage fallen sonst
stillschweigend aus jeder Auswertung, und ein Chart verbindet die Punkte davor und danach,
als wäre nichts gewesen.

`not_found` und `missing` sind verschieden. "Nicht in den gemessenen Ergebnissen" ist ein
echtes Messergebnis, "nicht gemessen" eine Lücke in der Pipeline. Ein Alert darf nur auf das
erste reagieren — siehe Abschnitt 4.1.

`includeGsc` verbindet über die normalisierte Query und das Datum auf `gsc_daily_query`,
eingeschränkt auf die GSC-Properties dieses Projekts. `positionWeighted` =
`SUM(position × impressions) / SUM(impressions)`, dieselbe Formel wie
`gsc-daily-query.repo.ts:250`. Das ist der Plausibilitätscheck: fällt die SERP-Messung auf
`not_found`, während GSC am selben Tag 16 zeigt, spricht das für ein Messartefakt oder für
eine zu geringe Tiefe.

### Zusammenfassung je Keyword

```ts
{
  serpKeywordId: 6,
  keyword: "babybauchshooting jena",
  daysTotal: 30,
  daysMeasured: 27,
  daysNotFound: 1,
  daysMissing: 1,
  daysBlocked: 1,
  missingDates: ["2026-09-12"],
  blockedDates: ["2026-08-20"],
  configChanges: [{ date: "2026-09-13", from: "a91f2c7d", to: "c07b41e9" }],
  depthChanges: [{ date: "2026-09-13", from: 20, to: 100 }],
  positionMedian: 15,
  positionMin: 12,
  positionMax: 31,
}
```

`positionMedian/Min/Max` rechnen nur über `measured`-Tage. `not_found` als "Position 21"
einzurechnen wäre eine erfundene Zahl, `missing` mitzuzählen wäre der Fehler, den dieses
Tool aufdecken soll. `daysNotFound` daneben verhindert, dass ein stabiler Median über drei
verbliebene Messtage wie Stabilität aussieht.

`depthChanges` kommt aus `items.length` und ist damit auch für Bestandszeilen ohne
`config_hash` verfügbar — die einzige Config-Dimension, die sich rückwirkend belegen lässt.

## 4. Folgeänderungen

### 4.1 Alerts gaten pro Keyword, nicht pro Tag

`detectProjectAlerts` (`server/services/notifications/alert-rules.ts:49`) vergleicht
`keyword.previousPosition` gegen `keyword.position`. Ist einer der beiden Tage eine Lücke,
entsteht ein Phantom-Drop.

Der naheliegende Gate über die Tages-Coverage wäre falsch: `coverage` aggregiert über alle
Keywords des Projekts, also würde ein einziger fehlgeschlagener Task die Alerts **aller**
Keywords für zwei Tage stilllegen. Das ist der schlechtere Fehler, weil er lautlos ist.

Stattdessen pro Keyword: existiert für **dieses** Keyword an beiden verglichenen Tagen eine
`serp_rankings`-Zeile? Wenn nein, kein positionsbasierter Alert für dieses Keyword; die Zahl
der so übersprungenen Keywords geht in `RankingAlertRunResult`, damit eine stille Nacht als
stille Nacht sichtbar ist und nicht als "keine Alerts".

Damit entfällt auch die Kopplung der Notification-Schicht an den Admin-Service, die der erste
Entwurf vorsah — weniger Code als dort, nicht mehr.

### 4.2 Sync-Event `serp-coverage-incomplete`

Neuer Wert in der `EventType`-Union in `shared/types/events.ts` plus zugehörigem Interface
(Union in Code, nicht als DB-Enum — `sync_events.type` ist `text`).

```ts
export interface SerpCoverageIncompleteEvent {
  type: "serp-coverage-incomplete";
  timestamp: string;
  metadata: {
    date: string;                    // UTC-Tag
    dispatched: number;
    measured: number;
    missing_keyword_ids: number[];
    blocked_keyword_ids: number[];
  };
}
```

Nach dem Reconcile-Sweep (`server/services/serp/reconcile.ts`) schreibt die Pipeline für den
Vortag je Projekt mit `coverage < 1` **oder** `blockedInFlight > 0` ein solches Event. Die
Lücke taucht dann in `rankheld_list_sync_events` auf, ohne dass jemand die Admin-Tools
abfragen muss.

Geschrieben wird erst nach dem Sweep, nie davor: vorher ist jedes `missing` noch ein
`pending`.

### 4.3 Cron-Status trennt Einreihen von Ergebnissen

`daily-serp-tracking` behält sein Enqueue-Event, meldet aber `status: "partial"` statt
`success` — das Einreihen ist belegt, das Ergebnis nicht. Der Reconcile-Sweep schreibt ein
zweites Event `daily-serp-reconcile` mit der Coverage-Zahl des Vortags und dem endgültigen
Status.

Damit kann ein Tag wie der 12.09. nicht mehr als grün durchgehen, an dem `queued: 1` das
Einzige war, was wirklich passiert ist.

Vor der Umsetzung prüfen, ob `admin_list_schedules` und die Cron-Health-Ansicht einen dritten
Status vertragen; falls nicht, gehört deren Anpassung in dieselbe Änderung.

### 4.4 `rankheld_analyze_performance`: Position umbenennen, mit Übergangsfenster

`server/services/performance/mcp-analyze.ts:76` bildet ein ungewichtetes Tagesmittel
(`positionTotal / positionCount`). Das zeigen die Nachkommastellen: 29,0901191333… ist eine
Division durch 30 Tage, 24,820833214… eine durch 28. Ein Tag mit einer einzigen Impression
auf Position 50 zählt dort so viel wie ein Tag mit 10 Impressionen auf Position 20. Das
weicht von der GSC-Oberfläche ab.

Künftig drei Felder:

- `position_daily_mean` — der bisherige Wert, ehrlich benannt.
- `position_weighted` — `Σ position × impressions / Σ impressions`, berechnet in derselben
  Aggregationsschleife, also ohne zweite Abfrage.
- `position` — bleibt **eine Release lang** als Alias auf `position_daily_mean`, in der
  Tool-Beschreibung als veraltet markiert, Entfernung in einer Folge-Änderung.

Das Tool wird von Agenten konsumiert, die keine Deploy-Notes lesen; ein sofortiger Rename
entfernt den Schlüssel kommentarlos aus der Antwort. Das Alias kostet drei Zeilen.

Bewusst kein stiller Wechsel der Semantik von `position`: bestehende Annotationen und frühere
Agent-Antworten beziehen sich auf die alten Zahlen. Ein Rename bricht sichtbar, eine stille
Umdeutung bricht unsichtbar.

## Fehlerfälle

- **Zeitraum > 90 Tage:** `statusCode: 400` mit Nennung der Grenze, wie `clampDateRange` in
  `server/utils/mcp/tools/performance.ts` — dort wird gekappt; hier wird abgelehnt, weil eine
  stillschweigend gekappte Coverage-Abfrage eine falsche Vollständigkeitsaussage wäre.
- **`projectCuid` unbekannt:** `statusCode: 404`.
- **Kein Enqueue-Event für einen Tag:** `expectedSource: "task_log"`, `run`-Block mit `null`s
  statt Nullen — nicht gelaufen und null eingereiht sind verschiedene Aussagen.
- **Projekt ohne Domain** (`projectDomain()` liefert nichts): `admin_serp_measurements`
  antwortet mit Zeilen ohne `not_found`-Zweig und einer Warnung — statt jede Zeile als
  `not_found` auszugeben.
- **Kein GSC-Property bei `includeGsc: true`:** `gsc: null` pro Zeile plus eine Warnung,
  kein Fehler.

## Tests

Unit (`vitest`, `test:unit`):

- Coverage-Aggregation: vollständiger Tag, Teiltag, Nulltag, Tag ohne Dispatch
  (`coverage === null`), Tag ohne Enqueue-Event (`run`-Block `null`), mehrere Enqueue-Läufe
  an einem Tag werden summiert.
- `project` vs. `run`: ein Tag mit `skippedInFlight: 7` und `enqueued: 0` liefert
  `blockedInFlight: 7`, `missing: 0`, `coverage: null` — die Form des 12.09.
- Status-Klassifikation in `serp-measurements` über alle sechs Zweige, insbesondere die
  Unterscheidung `pending` (offene Zeile von heute) gegen `blocked` (offene Zeile von
  vorgestern).
- `configChanges` und `depthChanges`: Wechsel allein über die Zahl, Wechsel allein über die
  Hash-Menge, Zeitraum ganz ohne Hashes (`configHashKnown: false`), Tiefenwechsel ohne
  Hashes.
- Kosten: `costAttributed` mit `sharedUnits > 0` erscheint nie im projektagnostischen
  Aufruf und umgekehrt.
- Gewichtete Position in `mcp-analyze`: Gewichtung gegen Mittel bei ungleichen Impressionen,
  `impressions: 0` fällt nicht durch eine Division durch null, `position` liefert denselben
  Wert wie `position_daily_mean`.
- `detectProjectAlerts` unterdrückt den Drop über einen Lückentag **dieses** Keywords und
  alarmiert weiterhin für ein anderes Keyword desselben Projekts am selben Tag.

Integration (`test:integration`, je ein `.itest.ts` pro Service): gegen die echte Datenbank,
mit einem absichtlich gesetzten Lückentag, einem `blocked`-Tag, einem Teiltag und einem
Config-Wechsel im Fixture. Die Pflicht-Prüfung ist, dass beide Tools denselben Tag gleich
bewerten — Coverage meldet `missing: 1`, Measurements liefert dafür genau eine
`missing`-Zeile mit derselben `serpKeywordId`.

Dazu ein Test auf der UTC-Tagesgrenze: ein Enqueue um 23:50 UTC und die zugehörige
Ranking-Zeile müssen auf demselben Tag landen (E6).

## Offene Punkte

Keine. Der Nebenbefund zur Page-Discovery ist als Nicht-Ziel festgehalten und braucht eine
eigene Spec.
