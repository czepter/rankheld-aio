# Code-Review: FM10 „Pausieren stoppt die Messung nicht"

**Prüfgegenstand:** Worktree `t3-f8b17d24-73b30048dabb72f6`, Branch `feat/serp-pause-stops-measuring`,
zwei Commits auf `feat/phase0-integration`: `71d5d70` (Stufe 1) und `83f68e3` (Stufe 2).
**Diff-Basis:** `git diff feat/phase0-integration HEAD`.
**Reviewer:** unabhängig, strikt gegen den Code, nur lesend. Kein Server, keine DB, kein Install.
**Datum:** 2026-11-10.

---

## Urteil

**FREIGABE.**

Die Umsetzung deckt sich mit der Spec und mit den verbindlichen Entscheidungen des Auftraggebers.
Jedes der beiden einzigen Codepfade, die eine DataForSEO-Abfrage auslösen (`enqueue.ts:130`,
`measure-chain.ts:149`), filtert korrekt auf ein aktives Tracking — der erste über das neue
Prädikat, der zweite über den unveränderten, live gelesenen Ketten-Kontext. Die Besitzgrenze zu
FM11 ist eingehalten (B1 aufgelöst: `alert-rules.ts`, `ranking-alerts.ts`, `list.ts` **unberührt**).
Die Migration ist sauber, idempotent und ohne DELETE. Die `activated_at`-Semantik ist an allen
Schreibstellen von `tracked_keywords.active` korrekt. Der schlimmste Fall — stille Messausfälle
für **aktive** Keywords — kann über diese Änderung nicht eintreten (Begründung in Abschnitt
„Bestand und Risiko").

Es gibt **keine blockierenden Befunde.** Die drei nicht blockierenden Punkte unten sind
Testhygiene bzw. Hinweise, keine Fehler im Auslieferungspfad.

---

## Blockierende Befunde

Keine.

---

## Nicht blockierende Befunde

### NB1 — Zwei Regressionen fängt nur der ungelaufene Integrationstest, nicht die laufende Unit-Suite

Die Quelltext-Tests pinnen pro Planer den Prädikat-**String** im Funktionskörper
(`serp-enqueue.test.ts:82-138`). Das fängt das _Entfernen_ eines Prädikats. Zwei realistische
Mutationen rutschen durch die **laufbare** Suite und sind nur durch die (mangels Postgres
ungelaufenen) `*.itest.ts` abgesichert:

1. **`withActivatedAt` stempelt nicht mehr** (`tracked-keyword.repo.ts:30-40`): Würde man das
   `CASE … ELSE now()` z. B. zu „gibt `patch` unverändert zurück" mutieren, bliebe die gesamte
   laufbare Suite grün. Nur `tracked-keyword.repo.itest.ts:118-212` prüft das Stempeln, und die
   läuft hier nicht. Ein reiner Unit-Test ist schwer (die OLD-Wert-Semantik braucht echtes
   Postgres), aber der Reviewer hält fest: **das Stempeln ist ungeprüft, solange die itests nicht
   gelaufen sind.**
2. **Sweep-4-Grenze `<` → `<=`** (`serp-measurement.repo.ts:248`): Der Quelltext-Test prüft nur
   `body.toContain("t.activated_at <")` — dieser Substring trifft auch `<=`. Eine Mutation des
   Vergleichsoperators (Reaktivierungstag bekäme fälschlich einen Platzhalter) bleibt grün. Nur
   `serp-measurement.repo.itest.ts:286-312` (`sameDay`/`later`/`dayBefore`) fängt sie, ebenfalls
   ungelaufen.

**Korrektur (optional):** im Quelltext-Test den vollständigen Prädikatausdruck inkl.
`::timestamp AT TIME ZONE 'UTC'` pinnen statt nur `t.activated_at <`. Blockiert nicht, weil die
itests inhaltlich korrekt und präzise sind (Grenzfälle Tag davor / Tag selbst / Tag danach sind
sauber durchgerechnet) und beim ersten echten Lauf greifen werden.

### NB2 — `db.update(serpKeywords).set({...})` ohne `.where()` im „orphan"-Test

`serp-measurement.repo.itest.ts` („writes no placeholder for a unit that nobody tracks") setzt
`createdAt` per **ungefiltertem** UPDATE über die ganze Tabelle. In `withCleanDb` steht genau eine
Zeile, also harmlos — aber ein Footgun, falls der Test später eine zweite Einheit anlegt. Einen
`.where(eq(serpKeywords.id, orphan.id))` ergänzen. Reine Testhygiene.

### NB3 — `admin_serp_health` ist bewusst pro Projekt

`scope.activatedAt` (`mcp-serp-measurements.ts:42,56-57`) nimmt die `activatedAt` des **eigenen**
Projekt-Trackings. Für eine geteilte Einheit, die ein anderes Projekt schon länger misst, wertet
die Gesundheitsansicht nur die eigene Reaktivierung — das ist für eine Projekt-Diagnose korrekt
und entspricht `requireOwnedProject`, aber nicht als „globale Messqualität der Einheit" lesen. Kein
Fehler; nur zur Protokollierung.

---

## Kriterienliste (Spec §6)

| #                                | Status                    | Fundstelle / Begründung                                                                                                                                                                                                                  |
| -------------------------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1                                | erfüllt                   | Cron nutzt `findAllMeasurable` (`enqueue.ts:64`), Prädikat `active AND activeTrackingExists` (`serp-keyword.repo.ts:196-203`). Einheit mit nur pausierten Trackings fällt raus. itest `serp-keyword.repo.itest`.                         |
| 2                                | erfüllt                   | Verwaist = kein Tracking: `EXISTS` leer → nicht gemessen. Keine FK von `projects` auf `serp_keywords`; Kaskade löscht nur `tracked_keywords`.                                                                                            |
| 3                                | erfüllt                   | `activeTrackingExists` ist ein `EXISTS`, ein aktives von zwei Trackings genügt. itest `listActiveUnitsLackingRowOn … shared` (`serp-measurement.repo.itest`).                                                                            |
| 4                                | erfüllt                   | Expliziter Pfad `findMeasurableByIds` (`serp-keyword.repo.ts:211-219`) filtert `activeTrackingExists`; leere Menge → kein `provider.enqueue`. Unit-Test `enqueue-drop.test.ts:145-160`.                                                  |
| 5                                | erfüllt                   | Neues Tracking ist `active=true` vor `enqueueSerpFirstMeasurement` (`index.post.ts:60`); `EXISTS` greift. Admin-Flag absichtlich nicht im expliziten Pfad.                                                                               |
| 6                                | erfüllt                   | Sweep-4-SQL `t.active AND t.activated_at < (date)::date::timestamp AT TIME ZONE 'UTC'` (`serp-measurement.repo.ts:248-250`). Grenzfälle itest geprüft.                                                                                   |
| 7                                | erfüllt                   | Reaktivieren reiht nichts ein (kein Enqueue im Schreibpfad); eindeutiger Index `serp_measurements` schützt Doppel. Nur belegt durch Design + itest, nicht durch realen Cron.                                                             |
| 8                                | erfüllt                   | Postback (`api/serp/postback/[secret].post.ts`) und Reconcile-Sweeps importieren ungefiltert (`importSerpResult`); keine Pause-Prüfung. Bestätigt via grep (nur 2 Enqueue-Stellen).                                                      |
| 9                                | erfüllt                   | `selectPendingVolumeUnits` bekommt `activeTrackingExists` zusätzlich zu `active` (`serp-keyword.repo.ts:177-180`).                                                                                                                       |
| 10                               | erfüllt                   | Cron `findAllMeasurable` behält `eq(serpKeywords.active, true)`; admin-pausierte Einheit fällt auch mit aktivem Tracking raus. Quelltext-Test pinnt beides.                                                                              |
| 11                               | **FM11**                  | Durch FM10 allein nicht erfüllbar (B1). Aufgelöst wie beauftragt: FM10 fasst die Alert-Dateien **nicht** an und wird gemeinsam mit FM11 ausgeliefert. Bestätigt: `git diff` für `alert-rules.ts`/`ranking-alerts.ts`/`list.ts` ist leer. |
| 12                               | nur manuell               | Realer Cron-Lauf nach Deploy — nicht prüfbar ohne Produktion.                                                                                                                                                                            |
| (Meta: eslint/typecheck/Parität) | nicht vollständig geprüft | Siehe „Was ich nicht prüfen konnte". `serpPause` symmetrisch in de/en; Schichten strukturell eingehalten.                                                                                                                                |

Alle bis auf 11 (bewusst FM11) und die Meta-/Manuell-Punkte sind objektiv erfüllt; keines ist
**nur** durch einen ungelaufenen Test belegt, das Design trägt jedes für sich (die itests sind
Zusatzbeleg, siehe NB1).

---

## Planer-Inventur (unabhängig im ganzen Repo gesucht)

Gesucht nach allen Pfaden, die eine DataForSEO-Abfrage für eine Einheit auslösen können
(`provider.enqueue`, `serpEnqueue`, `fetchSerpTaskResult`, `planRetry`, Admin-Tools
`recover`/`reconcile`/`reprocess`, Postback, Ketten-Tick, MCP, API unter `admin/` und
`projects/[cuid]/`).

| Pfad                          | Datei:Zeile                                                                         | Löst neue Abfrage aus?                                                          | Filter auf aktives Tracking?                                                                                                                                                                                             | Bewertung                 |
| ----------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------- |
| Cron 04:00                    | `enqueue.ts:64` → `findAllMeasurable`                                               | ja                                                                              | ja (`active AND activeTrackingExists`)                                                                                                                                                                                   | korrekt                   |
| Explizite IDs / Retry         | `enqueue.ts:63` → `findMeasurableByIds`; Retry `measurement.ts:152` → `serpEnqueue` | ja                                                                              | ja (`activeTrackingExists`, Admin-Flag bewusst ausgelassen)                                                                                                                                                              | korrekt                   |
| Suchvolumen                   | `serp-volume-enqueue.ts:38` → `selectPendingVolumeUnits`                            | ja                                                                              | ja (`active AND activeTrackingExists`)                                                                                                                                                                                   | korrekt                   |
| Be-sure-Kette, Start          | `enqueue.ts:100` → `splitByMeasureMode` → `startChains` → `measure-chain.ts:149`    | ja                                                                              | ja: die `rows` stammen schon aus `findAll/ByIds Measurable`; `listBeSureSerpKeywordIds` filtert zusätzlich `t.active AND k.active`                                                                                       | korrekt                   |
| Be-sure-Kette, Fortsetzung    | `measure-chain-tick.ts:76,105`                                                      | ja (Folgeabfragen)                                                              | ja: `loadChainContext` liest **live** (`measure-chain.ts:62-79`); `stillBeSure=false` → `decideChainStep` dispatcht nicht, Abschluss bei Deadline. `findByIds:97` lädt nur Einheiten für bereits beschlossene Dispatches | korrekt (A1b unverändert) |
| Ketten-Domains / Miss-Recheck | `measure-chain.ts:73`, `miss-recheck.ts:50`                                         | nein (Leser; Miss-Recheck sendet keine Abfrage)                                 | filtert `tracking.active`/`p.active`                                                                                                                                                                                     | korrekt                   |
| Postback                      | `api/serp/postback/[secret].post.ts:60,75`                                          | nein (nur Import)                                                               | ungefiltert — **gewollt** (Kriterium 8)                                                                                                                                                                                  | korrekt                   |
| Reconcile Sweep 1–3           | `reconcile.ts:76,79,112`                                                            | nein (`fetchReady…`/`fetchSerpTaskResult` holen **bereits abgeschickte** Tasks) | n/a — beendet laufende Abfragen (gewollt)                                                                                                                                                                                | korrekt                   |
| Reconcile Sweep 4             | `reconcile.ts` → `listActiveUnitsLackingRowOn`                                      | nein (schreibt Platzhalter)                                                     | ja (`active AND aktives Tracking seit vor dem Tag`)                                                                                                                                                                      | korrekt                   |
| Admin `recover-tasks`         | `api/admin/dataforseo/recover-tasks.post.ts` → `recoverSerpTasksByProviderId`       | nein (holt Ergebnisse vorhandener Provider-Tasks)                               | n/a — beendet laufende Abfragen (gewollt)                                                                                                                                                                                | korrekt                   |
| Reprocess                     | `reprocess.ts:174` (`fetchSerpTaskResult`)                                          | nein (holt vorhandenen Task; **kein** `provider.enqueue`)                       | n/a                                                                                                                                                                                                                      | korrekt                   |

**Ergebnis:** Genau zwei Stellen lösen neue Abfragen aus (`enqueue.ts:130`,
`measure-chain.ts:149`), und beide sind korrekt auf ein aktives Tracking gefiltert — die erste über
das Prädikat, die zweite über den live gelesenen Ketten-Kontext bei unverändertem A1b-Code. **Kein
Pfad misst noch pausierte oder verwaiste Einheiten;** die ergebnisholenden Pfade (Postback,
Reconcile, Recover, Reprocess) bringen bewusst bereits laufende Abfragen zu Ende und speichern
(Kriterium 8).

---

## Bewertung der Abweichungen (Spec §9)

- **`harness.ts` unverändert:** bestätigt (`git diff` leer). Die Migration legt keine neue Tabelle
  an, `tracked_keywords` steht bereits in der Leerungsliste. Tragbar.
- **Sweep-4-Kopie des `EXISTS` als rohes SQL** statt `activeTrackingExists`: korrekt begründet —
  das Fragment kann die Zusatzbedingung `t.activated_at < …` nicht ausdrücken. Beide Stellen durch
  Quelltext-Test gepinnt (mit der Einschränkung NB1). Tragbar.
- **Neue Fabrik `makeMeasurableSerpKeyword`** + `activatedAt` in `makeTrackedKeyword`: sauber
  (`factories.ts:773-795`). Legt Einheit + Owner + Projekt + ein Tracking an, `trackingActive:false`
  für pausiert. Bestehende Charakterisierungstests ziehen korrekt nach (Einheiten, die nur mit
  aktivem Tracking „measurable" sind). Gut.
- **Anpassung bestehender Integrationstests:** plausibel und konsistent; Spaltennamen
  (`activatedAt`, `createdAt`) existieren, Tabellenreihenfolge wird durch `withCleanDb`/`truncateAll`
  gelöst. Erwartbar lauffähig beim ersten echten Lauf (NB1/NB2 ausgenommen).

---

## SQL und Migration

- **`activeTrackingExists`** (`tracked-keyword.repo.ts:25`): `EXISTS (SELECT 1 FROM tracked_keywords
t WHERE t.serp_keyword_id = <unitId> AND t.active)`. Syntax/Korrelation korrekt; `unitId` wird als
  Spalte/`SQL` eingesetzt. Nutzt `tracked_keywords_serp_keyword_idx` (`schema.postgres.ts:1415`,
  **vorhanden**) mit `active` als Nachfilter. Für den 04:00-Lauf ein Semi-Join mit N Index-Proben —
  funktional in Ordnung; partieller Index optional (Spec N4), nicht blockierend.
- **Sweep-4-Prädikat** (`serp-measurement.repo.ts:248-250`): `t.activated_at < (${date}::date)::timestamp
AT TIME ZONE 'UTC'`. `(date::date)::timestamp` ergibt Mitternacht ohne Zeitzone, `AT TIME ZONE 'UTC'`
  interpretiert das als UTC-Instant. Vergleich `timestamptz < timestamptz` korrekt. Reaktivierungstag
  (`activated_at ≥ Mitternacht UTC`) fällt raus, Vortag (`< Mitternacht`) zählt. Durchgerechnet gegen
  die itest-Fälle `sameDay`/`later`/`dayBefore` — stimmt.
- **NULL-Verhalten `activated_at`:** nach Migration NOT NULL mit Default `now()`; kein NULL möglich.
  Die defensive Prüfung `if (row.activatedAt)` (`mcp-serp-measurements.ts:51`) schadet nicht.
- **Migration `0040`** (handgeschrieben): `ADD COLUMN IF NOT EXISTS` nullable (Metadaten),
  Backfill-UPDATE mit `created_at AT TIME ZONE 'UTC'` (deterministischer UTC-Cast, Spec N1 umgesetzt),
  dann `SET DEFAULT now()` + `SET NOT NULL`. Nur UPDATE, kein DELETE. Sperrkommentar vorhanden (N2).
  Reihenfolge korrekt: Spalte existiert vor dem Backfill, Backfill vor NOT NULL.
- **Journal:** `idx:40, version:"7", when:1788200000005, tag:0040_…` — monoton nach `0039`
  (`1788200000004`), `version` konsistent mit 0037–0039. Korrekt.
- **`schema.postgres.ts:1401-1406`:** `activatedAt timestamp withTimezone notNull defaultNow()` —
  passt zum Migrationsendzustand.
- **`withActivatedAt`** (`tracked-keyword.repo.ts:30-40`): nur bei `patch.active === true` wird
  `activated_at = CASE WHEN active THEN activated_at ELSE now() END` ergänzt. Postgres wertet die
  SET-RHS gegen den **alten** Zeilenwert → `false→true` ⇒ `now()`, `true→true` ⇒ unverändert, Pause
  und Nur-andere-Felder ⇒ kein Stempel. Korrekt und kommentiert (N3).

**Alle Schreibstellen von `tracked_keywords.active` stempeln `activated_at`:**
`update` (`:176`, Nutzer-Pause/Reaktivieren + Massenaktion via `writes.ts:109`),
`updateReturningIdAndSerpKeywordId` (`:262`, Admin-Toggle via `keyword-units.ts:80`),
`insertIgnoringDuplicate` (Neuanlage → Spalten-Default `now()`). Die Massen-Updates
`updateFetchFrequencyByProjectAndCuids`/`updateMeasureModeByProjectAndCuids` fassen `active` **nicht**
an — korrekt keine Stempelung nötig. Grep nach `.set(` mit `active` auf `tracked_keywords` findet
keine weitere Stelle. **Keine Lücke.**

---

## A1b-Kette

- `git diff` für `measure-chain.ts`, `measure-chain-tick.ts`, `shared/utils/serp-measure-chain.ts`,
  `serp-measure-mode.ts`, `serp-measure-chain`-Processor, `miss-recheck.ts`, `reconcile.ts`,
  `measurement.ts`, `import.ts` ist **leer** — bestätigt: A1b-Code unverändert, nur neue itests.
- **Pausieren des letzten be_sure-Trackings:** `loadChainContext` liest live
  (`measure-chain.ts:62-79`); `stillBeSure=false`. Mit Probe schließt die Kette `mode_changed`, ohne
  Probe wartet `decideChainStep` und sendet keine Abfrage, die Deadline (2 h) schließt `deadline`.
  itests `measure-chain.itest.ts:352-388` prüfen beide Fälle und `provider.enqueue` bleibt bei 1.
- **Reaktivierung mitten in der Kette:** `loadChainContext` liest live, Kette läuft normal weiter.
- **Bereits laufende Abfrage nach Pause:** Ergebnis wird via Postback/Reconcile ungefiltert
  gespeichert (Kriterium 8).

---

## Kostentexte und Admin

- **`costEstimate.bulkPause`/`bulkReactivate`** → „spart bis zu"/„bis zu +" in de und en. Rechnung
  in `cost-estimate.ts` **unverändert** (`git diff` leer). `current` = eigener Monatsbedarf der
  aktiven Auswahl = echte **Obergrenze** der Ersparnis. Leckt nichts Fremdes: der Betrag ist der
  eigene Bedarf, kein Hinweis darauf, ob ein anderes Projekt die Einheit auch trägt. „bis zu" ist
  damit ehrlich. Typ-Kommentar (`serp-cost-estimate.ts:202-207`) erklärt das korrekt.
- **`serpPause`-Namensraum:** in de.ts und en.ts, je `idle`+`idleHint`, Parität erhalten, Englisch
  sinnvoll. Direkt vor `serp` platziert (eigener Top-Level-Block, merge-freundlich).
- **Badge „Ruht"** (`dataforseo.vue:272-279`): erscheint bei `row.active && activeTrackedByCount===0`
  (admin-aktiv, aber kein aktives Tracking). `countBySerpKeywordId` liefert
  `count(*) FILTER (WHERE active)` (`tracked-keyword.repo.ts:338-341`); Service reicht es durch,
  default 0 für unverfolgte Einheiten (`dataforseo.ts:158-160`). Unit-Test `dataforseo-idle.test.ts`
  deckt alle drei Fälle (teils aktiv / nur pausiert / niemand).
- **`admin_serp_health`:** Tage mit `activatedAt ≥ Tagesbeginn UTC` zählen nicht als „ohne Messung"
  (`mcp-serp-measurements.ts:386-389`). Test `mcp-serp-measurements.test.ts:330-360` bestätigt
  Reaktivierungstag und Pausentage. Semantik pro Projekt (NB3).

---

## Schichten, Sicherheit, Regeln

- **Schichten:** SQL/`drizzle`/`sql` nur in Repositories. `serp-keyword.repo` importiert
  `activeTrackingExists` aus `tracked-keyword.repo` (Repo→Repo erlaubt, Präzedenz
  `serp-measurement.repo`). Service `enqueue.ts` tauscht nur Repo-Funktionen. Adapter
  (`dataforseo.vue`, Postback, Routen) unberührt. Strukturell regelkonform (eslint nicht ausgeführt,
  siehe unten).
- **Besitz:** `requireOwnedProject`/`asSystem` unverändert; `mcp-serp-measurements.ts` behält
  `requireOwnedProject` im `resolveScope`.
- **Besitzgrenzen FM11:** `alert-rules.ts`, `ranking-alerts.ts`, `list.ts`, `cost-estimate.ts`,
  `KeywordBulkActionBar.vue` **unberührt** (`git diff` leer). Geänderte Dateien = exakt Spec §8,
  kein Scope-Creep.
- **Wortwahl:** grep „Lesung" über Diff, Texte, Kommentare und Commit-Nachrichten = **0**. „Messung"
  und „Abfrage" durchgehend korrekt verwendet.

---

## Bestand und Risiko

- **Deploy:** Bestandszeilen bekommen `activated_at = created_at` (UTC-Cast). Das wirkt **nur** auf
  Sweep 4 (Platzhalter-Diagnose), nicht auf die Enqueue-Planer. Bestehende pausierte und verwaiste
  Einheiten fallen ab Deploy aus allen Planern — **gewollt**, spart Kosten.
- **Schlimmster Fall (stille Messausfälle aktiver Keywords): ausgeschlossen.** Die Enqueue-Planer
  prüfen `activeTrackingExists` = schlicht `t.active` ohne `activated_at`. Ein Fehler in
  `activated_at` (Zukunftswert, UTC-Fehler) kann daher **keine** Messung stoppen, sondern höchstens
  einen Sweep-4-Platzhalter zu viel/zu wenig schreiben (Diagnose, keine Messung). Der Filter fügt den
  Planern nur die Zusatzbedingung „aktives Tracking existiert" hinzu; jede Einheit mit aktivem
  Tracking bleibt per Definition drin. Es gibt keinen Pfad, auf dem eine aktiv getrackte, admin-aktive
  Einheit herausfällt.
- **Rollback:** Code-Revert genügt; die Spalte `activated_at` bleibt dann ungenutzt und schadet nicht
  (kein Reader außerhalb FM10). Ein Zurückrollen der Migration ist nicht nötig.

---

## Was ich geprüft habe und wie

Nur lesend, keine DB, kein Server, kein Install. Vollständiger Produktionsdiff gelesen. Unabhängige
Repo-weite Suche nach jedem Abfrage-auslösenden Pfad (`provider.enqueue`, `serpEnqueue`,
`fetchSerpTaskResult`, Admin-/Reconcile-/Reprocess-/Postback-Routen, Ketten-Tick, MCP) — nur zwei
Enqueue-Stellen, beide gefiltert. `withActivatedAt` und alle `active`-Schreibstellen von
`tracked_keywords` durchgegangen. Sweep-4-SQL und `activeTrackingExists` Zeichen für Zeichen gegen
die itest-Grenzfälle gerechnet. Migration, Journal (`0037`–`0040`) und Schema geprüft. A1b-Unverändert
und B1-Unberührt per `git diff` bestätigt. „Lesung"-grep = 0. Index `tracked_keywords_serp_keyword_idx`
verifiziert. Die neuen/angepassten Tests gelesen und auf Lauffähigkeit beurteilt.

**Ein einziger Test ausgeführt** (vor dem Hinweis, nur Quelltext-/Mock-Ebene, kein Build nötig):
`server/workers/processors/__tests__/serp-enqueue.test.ts` — 10/10 grün (pinnt die Planer-Prädikate).
Danach **keine weiteren Testläufe**, da der Worktree nicht vollständig gebaut ist (es wurden nur
`tsconfig*.json`/`eslint.config.mjs` nach `.nuxt/` kopiert, kein voller Build).

## Was ich nicht prüfen konnte

- **Typecheck, `npx eslint .`, voller Testlauf, Locale-Parität-Test** — nicht ausgeführt (kein
  vollständiger Build; Speichergrenze). Schichten/Parität nur strukturell/manuell beurteilt.
- **Alle `*.itest.ts`** — ungelaufen (kein Postgres). Inhaltlich gelesen und für präzise und
  erwartbar lauffähig befunden; sie sind der einzige Beleg für das `activated_at`-Stempeln und die
  Sweep-4-Grenze (NB1).
- **Realer Cron-Lauf / betroffene Einheitenzahl / EXPLAIN unter Last** — ohne Produktion/DB nicht
  prüfbar.
- **`created_at`-Zeitzone der Bestandsdaten** — ohne Datenzugriff nicht belegbar; für Altzeilen ohne
  Folge (nur `now()`-Reaktivierungen sind zeitkritisch, und die sind korrekt).
