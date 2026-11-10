# Code-Review: Messmodus je Keyword (A1b) — Umsetzung `feat/serp-measure-mode`

**Reviewer:** unabhängig, nur lesend. Keine Datenbank, kein Dienst, kein
`pnpm install`, keine DataForSEO-Aufrufe. Datum 2026-11-10.
**Prüfgegenstand:** vier Commits auf `feat/phase0-integration` (958756c):
`b6cda06` (Stufe 0), `9a0d10f` (Stufe 1), `32aca60` (Stufe 2), `77901a2`
(Stufe 3). Diff `git diff 958756c HEAD` (64 Dateien, +5172/−52).
**Gelaufen (im Worktree, je ein Prozess):** `npx eslint` auf den 12 zentralen
Quelldateien (grün); `npx vitest run --project unit` auf 14 Dateien
(serp-measure-chain, serp-measure-mode, measure-chain, measure-chain-tick,
cost-estimate ×2, i18n-namespace, locale-parity, import-chain-switch,
reconcile-chain, enqueue-drop, writes-measure-mode, cron, queues) — **161
Tests grün**. Integrationstest nicht gelaufen (kein Postgres), aber gelesen.

## Urteil

**FREIGABE MIT AUFLAGEN.**

Der Code ist nach meiner Lesung mergefähig. Ich habe **keinen blockierenden
Defekt** gefunden, der falsche Messungen schreibt, Kosten doppelt zählt,
Deadlocks erzeugt, eine Kette stillstehen lässt, SQL-Injektion zulässt oder den
einfachen Pfad verändert. Die Zustandsmaschine stimmt Zeile für Zeile mit
Tabelle 3.5 überein, die Idempotenz ist real (nicht nur im Text) über
`received_at IS NULL` + Zeilen-Sperre, B1/B2/B3 sind umgesetzt. Die Auflagen
sind **nicht Code**, sondern vor dem Scharfschalten zu erledigen:

- **A1 (aus der Spec selbst, Stufe 0):** Die P90-Laufzeit-Abfrage aus 2.5 ist
  nicht gelaufen. Liegt P90 der Queue über ~40 Minuten, schneidet die
  2-Stunden-Grenze regelmäßig die dritte Abfrage ab (3.1 wäre neu zu
  entscheiden). Vor dem Ausrollen über `AGENT_DATABASE_URL` messen.
- **A2:** Die Takt-Queue läuft mit `attempts: 2` (Code), die Spec 3.2 nennt
  „Versuche 1". Die Abweichung ist sicher (siehe Bewertung), steht aber nur im
  Queue-Kommentar, nicht in 3.14. Entweder in 3.14 nachtragen oder auf 1 setzen.
- **A3 (bewusst entscheiden):** Ein Worker-Absturz im Enqueue-Fenster
  (nach `claimChain`, vor/während des Batch-Sends) hinterlässt je betroffener
  Einheit eine `failed`-Tageszeile statt gar nichts — der einfache Pfad ist hier
  robuster (NB-2). Akzeptieren oder absichern.

---

## Blockierende Befunde

Keine.

---

## Nicht blockierende Befunde

**NB-1 — Reservierter, aber nie gesendeter Query-Slot wartet bis zur Frist.**
`measure-chain-tick.ts:77-107` und `startChains` (`measure-chain.ts:216-236`):
der Slot wird in der Sperre committet (`insertQuery`, `setNextCheckAt`), der
echte Versand (`sendChainQueries`) läuft **danach, außerhalb** der Sperre.
Stirbt der Prozess dazwischen, bleibt die Abfrage `pending` **ohne** Task-Id;
`listOpenWithTaskId` (`serp-measurement-query.repo.ts:63-83`) pollt sie nie,
`decideChainStep` behandelt sie als offen und wartet bis `deadline`
(`serp-measure-chain.ts:258,278`). Kein Doppelversand (Unique `(chain_id,seq)`),
aber eine verlorene Abfrage und bis zu 115 Minuten Leerlauf. 3.12 deckt nur den
Absturz _nach_ dem Senden. **Vorschlag:** hinnehmbar, im Betrieb selten;
optional den Slot erst nach erfolgreichem Send anlegen oder einen
„reserved-without-taskid"-Sweep ergänzen.

**NB-2 — Absturz im Enqueue-Batch erzeugt `failed`-Tageszeilen.** `startChains`
committet alle `claimChain` zuerst (Schleife, je eigene Transaktion), sendet
dann **einen** Batch (`enqueue.ts:98-107` → `sendChainQueries`). Stirbt der
Worker nach den Claims, bleiben alle Einheiten mit `seq 1` `pending`/ohne
Task-Id; der Takt schließt sie an der Frist als `no_result` ab, und
`writeChainResult` (`measure-chain.ts:293-322`, payload-null-Zweig) schreibt eine
`failed`-`serp_measurements`-Zeile. Der einfache Pfad schriebe hier **nichts**
und liefe am Folgetag erneut. Folge gering: kein Ranking geschrieben
(no_result), rang-gated, selbstheilend am Folgetag, kein Alert (Alerts lesen
Rankings). Aber eine bewusste Regression gegenüber dem einfachen Pfad.

**NB-3 — `loadChainContext` liegt außerhalb der Sperre.**
`recordChainQueryResult` (`measure-chain.ts:571-573`) liest Domains und
`stillBeSure` **vor** `withLockedChain`; die Positionen werden mit diesen
Domains gespeichert, die Entscheidung nutzt denselben Kontext. Ändert sich eine
Domain zwischen Lesen und Sperre, sind die Positionen minimal veraltet.
Vernachlässigbar, da Transitionen seriell laufen und Domains selten wechseln.

**NB-4 — `resolveChainQueryId` kostet im Fehlerzweig einen Extra-Treffer.**
`import.ts:196` ruft es für **jeden** nicht-ok-Status (auch einfacher Pfad);
ohne Tag folgt `findByProviderTaskId` (ein SELECT). Nur Mikro-Last.

**NB-5 — Zwei-`null`-Einigung zertifiziert einen möglichen Fehlalarm.**
`serp-measure-chain.ts:80-95`: zwei Nicht-Treffer (`21`/`21`) haben Abstand 0,
gelten als einig und überschreiben einen echten Treffer aus Abfrage 1 (3.12:
„5, null, null gilt null"). Genau das False-Negative-Muster, gegen das `be_sure`
antritt. **Bereits offene Owner-Frage in der Spec (7, „Offene Frage");** vom
Auftraggeber gedeckt („Einigung über alle aktiven Domains"), hier nur erneut
markiert.

**NB-6 — `retryCount` an der Frist unterzählt.** `writeChainResult`
(`measure-chain.ts:289-291`) zählt nur Status ∉ {ok, pending}. Eine bei
`deadline` noch `pending` hängende (nie gelieferte) Abfrage ist faktisch
unbrauchbar, fließt aber nicht in `retry_count`. Semantische Kleinigkeit.

**NB-7 — Commit-Attribution.** Die vier Commits enden auf
`Co-Authored-By: Claude Opus 5.5`, die Attributions-Vorgabe dieser
Review-Sitzung nennt `Claude Opus 4.8`. Kosmetisch, kein Code; spiegelt das
umsetzende Modell.

---

## Spec-Treue: Akzeptanzkriterien

| Nr                                                                    | Status    | Beleg                                                                                                                              |
| --------------------------------------------------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 1 (Default `once`, kein Backfill)                                     | erfüllt   | `0039…sql:13-16` `DEFAULT 'once'`; Snapshots zeigen `measureMode:"once"`                                                           |
| 2 (keine Kettenzeilen ohne be_sure; einfacher Pfad grün)              | erfüllt   | `splitByMeasureMode` `measure-chain.ts:107-117`; itest „leaves units in mode once"; 4 Snapshots nur +`measureMode`                 |
| 3 (vor Abschluss keine Tageszeile)                                    | nur itest | `import.ts:294-329` routet in `recordChainQueryResult`, kein `recordMeasuredResult`; itest „agrees…": `dayRows` leer vor Abschluss |
| 4 (Abschluss atomar, Fehler = nichts)                                 | nur itest | `recordChainResult` `serp-measurement.repo.ts:116-154` ein Executor; itest „writes nothing when the closing transaction fails"     |
| 5 (nie mehr als 3 Abfragen)                                           | erfüllt   | `decideChainStep` `sent < BE_SURE_MAX_QUERIES` `serp-measure-chain.ts:251`; Unit-Test                                              |
| 6 (5,6→5; 5,11,5→5; 5,11,7→5; 5,11,20→11; 5,null,12→12)               | erfüllt   | nachgerechnet gegen `agreedFinalSeq`/`closestToMedian`; Unit-Tests grün                                                            |
| 7 (Messung = echte Abfrage, `final_seq`)                              | erfüllt   | `writeChainResult` wählt `queries.find(seq===finalSeq)`; itest `providerTaskId` = `task-1`/`task-2`                                |
| 8 (≤120 min bei laufendem Worker)                                     | nur itest | `BE_SURE_DEADLINE_MS = 115 min`; itest „ends within two hours"                                                                     |
| 9 (offene Task-Zeilen blockieren nicht)                               | nur itest | `abandonOpenByProviderTaskIds` + `findOpenSerpKeywordIds` (abandonedAt IS NULL); itest „closes at the deadline … unblocks"         |
| 10 (spätes Ergebnis ändert nichts)                                    | nur itest | `stillCollecting`-Gate `measure-chain.ts:578-591`; itest-Teil „a late answer changes neither"                                      |
| 11 (je Abfrage genau ein `serp-fetch`, Projekt-Event je Kette einmal) | nur itest | `fresh`-Gate `measure-chain.ts:603`; `projectEventType: chain ? null : …`; itest „B1 … counts the cost once" = 1                   |
| 12 (`planRetry`/`shouldRecheckMiss` nicht für Kette)                  | erfüllt   | Weiche `import.ts:294-329` vor dem Retry-Block (`:331-345`)                                                                        |
| 13 (Neustart: keine doppelte `seq`)                                   | erfüllt   | Zustand in Postgres; Unique `(chain_id,seq)`; `nextCheckAt` in Zukunft nach Dispatch                                               |
| 14 (`once` unverändert)                                               | erfüllt   | 4 Snapshots nur +Feld; `usdRange`-Pfad unverändert                                                                                 |
| 15 (API nie aufgelöster Modus)                                        | erfüllt   | DTOs tragen eigenen `measureMode` (`serp-rankings.ts:106,197`), Auflösung nur im Worker (`listBeSureSerpKeywordIds`)               |
| 16 (eslint/typecheck/Parität grün)                                    | teilweise | eslint grün (geprüft), Parität grün (geprüft). **Typecheck nicht gelaufen** (Vorgabe) — nicht bestätigt                            |
| 17 (jede Kettenabfrage eine `serp_task_log`-Zeile, B3)                | nur itest | `sendChainQueries:191` `insertLogRowsIgnoringDuplicates`; itest prüft Länge 1→2                                                    |
| 18 (Sweep 3 keine failed-Zeile, Sweep 2 idempotent, B3)               | nur itest | `reconcile.ts:130-139` filtert Ketten-Task-Ids; itest „B3: sweep 3 … without writing its timeout row"                              |

**Übergangstabelle 3.5** (alle 16 Zeilen gegen `decideChainStep` +
`applyChainStep`): nachvollzogen, **stimmt**. Reihenfolge der Prüfungen:
`agreedSeq` (Z6/10) → `sent≥3 ∧ keine offen` (Z11/12) → `deadline` (Z13) →
`!stillBeSure` (Z14) → Sendefenster (Z1/5/8) bzw. `pollAgain` (Z9) → Rest
(`deadline`/poll). Z1-3 im `splitByMeasureMode`/`startChains`, Z4/7
(speichern) durch das Ignorieren von `wait`/`dispatch` bei `trigger==="arrival"`
(`measure-chain.ts:404`). Z15 (spät) über `stillCollecting?payload:null` +
kein `applyChainStep`. Z16 (gelöscht) über `findById==null` →
`closeTaskLogRow`.

**B1 wirklich umgesetzt:** ja. `recordArrival` schreibt nur unter
`isNull(receivedAt)` und gibt `fresh` zurück; `announceSerpFetch` hängt an
`result.fresh` (`measure-chain.ts:603`), nach dem Commit (eigene Verbindung +
Redis-Publish). Postback/Takt/Sweep liefern dieselbe Abfrage, gezählt wird sie
einmal — unabhängig von der Reihenfolge, weil der Guard an der Zeile hängt, nicht
am Ablauf. Itest bestätigt die Event-Zahl = 1 über drei Lieferwege.

**B2 wirklich umgesetzt:** ja. `updateTrackedKeyword` +
`bulkUpdateTrackedKeywordMeasureMode` (`writes.ts:73,197`) existieren ab Stufe 2
und treiben die Kette im itest ohne UI (`measure-chain.itest.ts:204,342`).

**B3 wirklich umgesetzt:** ja. `serp_task_log`-Zeile je Kettenabfrage
(`sendChainQueries:188-191`); `abandonOpenByProviderTaskIds` schließt offene
Zeilen beim Abschluss (`serp-measurement.repo.ts:135`); Sweep 3 filtert
Ketten-Task-Ids aus `recordAbandonedTasks` (`reconcile.ts:130-139`); Sweep 2
re-importiert idempotent über dieselbe Weiche.

## Bewertung der 11 genannten Abweichungen

1. **Takt-Queue `attempts: 2`** — sicher. Retry re-läuft `advanceDueChains`
   idempotent: fremd-gesperrte Ketten per `SKIP LOCKED` übersprungen, Arrival
   idempotent, bereits versandte Slots haben Task-Id (kein Re-Dispatch),
   reservierte-aber-unversandte Slots sind nicht mehr fällig (`nextCheckAt` in
   Zukunft) → kein Doppelversand. **Auflage A2:** in 3.14 nachtragen.
2. **Eigene Datei `measure-chain-tick.ts`** — korrekt, bricht den Import-Zyklus
   `import.ts ↔ measure-chain.ts`. Schichten grün (eslint).
3. **Sofortiger `deadline`-Abschluss nach Sendeschluss** (`:278`) — korrekt,
   Warten brächte nichts; `stop_reason` leicht irreführend benannt, inhaltlich ok.
4. **HTTP-Fehler bei Abfrage 1 verbraucht einen Platz** (`markSendFailed` im
   `catch`, `measure-chain.ts:159-170`) — korrekt, Kette läuft mit 2/3 weiter;
   `not_started` nur bei Annahme ohne Task-Id (`noTaskId`-Pfad). Konsistent.
5. **`skippedChain` nur wenn > 0** (`enqueue.ts:174`) — korrekt, hält den
   Vertrag des einfachen Pfads unverändert (Snapshots belegen).
6. **`BE_SURE_TICK_SLACK_MS = 60 s`** — korrekt angewandt in `listDueChains`
   (`measure-chain-tick.ts:39-41`), verhindert das Halbieren der Pollrate.
7. **Kostenevent nach dem Commit** — korrekt, begründet (eigene Verbindung);
   Absturz dazwischen verliert ein Event, zählt nie doppelt. Eingepreist.
8. **Sweep 3 schreibt für Kettenabfragen keine Tageszeile** — umgesetzt (B3),
   itest deckt es.
9. **Schlüssel `measureMode.filter.chip`** — vorhanden in de/en, Paritätstest
   grün.
10. **Stufe 4 nicht umgesetzt** — wie beauftragt (nicht Teil dieser Umsetzung).
11. **Co-Authored-By** — siehe NB-7.

## Ergebnis der Tag-Prüfung

Robust: `taskEchoedTag` (`dataforseo.ts:299-303`) liest **beide** Orte
(`task.tag` **oder** `task.data.tag`); die DataForSEO-Doku zu
`serp/google/organic/task_get/advanced` bestätigt, dass `data` „contains the
same parameters that you specified in the POST request" — der gepostete `tag`
wird also in `task.data.tag` gespiegelt, womit der Fallback greift. Zusätzlich
fängt `resolveChainQueryId` (`import.ts:158-166`) einen fehlenden Tag über
`findByProviderTaskId` ab, sodass eine Kettenabfrage nie still im einfachen Pfad
landet; umgekehrt kann ein Einfach-Tag (`:mq`-Regex trifft nicht, Task-Id nicht
in `serp_measurement_queries`) nie als Kettenabfrage gelten. **Still im einfachen
Pfad landen oder die Tageszeile überschreiben: ausgeschlossen** (Weiche greift
vor `recordMeasuredResult`/`planRetry`; Kettenpfad kehrt an `import.ts:328`
zurück).

## SQL, Sperren, Nebenläufigkeit

- **`withLockedChain`** (`serp-measurement-chain.repo.ts:52-70`): `FOR UPDATE`
  (Arrival, wartend) bzw. `FOR UPDATE SKIP LOCKED` (Takt). Korrekt — Postback
  und Takt seriell, zwei Takte kollidieren nicht.
- **`claimChain`**: `onConflictDoNothing((serp_keyword_id,date))`, Query 1 in
  derselben Transaktion. Genau ein Gewinner. Unique-Index deckt das Rennen ab.
- **`recordArrival`**: `UPDATE … WHERE id=? AND received_at IS NULL RETURNING` —
  rennfest auch ohne Ketten-Sperre (zwei Updates serialisieren an der Zeile).
- **`abandonOpenByProviderTaskIds`/`listBeSureSerpKeywordIds`/
  `listUnitIdsWithRowOn`**: Prädikate korrekt; `EXISTS (… k.active)` als
  parametrisiertes `sql`-Fragment mit Spaltenreferenz, **keine** String-
  Interpolation von Nutzereingaben. Kein Injektionsvektor im Diff gefunden.
- **Sperr-Reihenfolge Abschluss** (`recordChainResult`): Kette (gehalten) →
  Ranking → Messung → Task-Log → Queries → Kette. Kein Gegenpfad im Diff nimmt
  diese in umgekehrter Ordnung; Sweep-3-`recordAbandonedTasks` greift Messung +
  Task-Log, will aber nie die Kette → kein Zyklus. **Kein Deadlock gefunden.**
- **Transaktionsschluss:** `db.transaction` schließt bei Wurf (Fehlerpfad rollt
  zurück, itest „writes nothing …" bestätigt). `withDbRetry` nicht im neuen
  Pfad, aber auch nicht nötig (kurze Transaktionen).
- **`payload` jsonb:** Struktur `{ranking, measurement}` typisiert
  (`asStoredPayload`), beim Abschluss geleert (`clearPayloads`), Round-Trip im
  itest „agrees …" geprüft (`payload === null` nach Abschluss). Größe: eine
  Ergebnisliste je Abfrage, nur während der Kette — vertretbar.

## Migration 0039

Handgeschrieben wie 0038, Journal `idx:39 / when 1788200000004 / version "7" /
breakpoints true` konsistent. Spalten, Typen, `NOT NULL`, Defaults, CHECKs
(`measure_mode IN ('once','be_sure')`, `state`, `outcome`, `stop_reason`,
`status`, `seq BETWEEN 1 AND 3`, `error_code`-Domäne identisch zu 0038),
Fremdschlüssel (`ON DELETE CASCADE`), Unique-/Teilindizes **stimmen** mit
`schema.postgres.ts:1585-1657` überein (CHECKs leben wie in 0038 nur in der
Migration — projektkonform). `index` ist importiert (`schema.postgres.ts:16`).
`IF NOT EXISTS`/`ADD COLUMN IF NOT EXISTS` → projekt-idempotent. **`ALTER TABLE
… ADD COLUMN … DEFAULT 'once'`** ist auf Postgres 11+ ein Metadaten-Vorgang
(kein Table-Rewrite, kurze Sperre) — auf einer vollen Tabelle unkritisch.
**Keine Timescale-Falle:** nur `serp_rankings` ist Hypertable
(`0024…sql:80`); die FKs zeigen auf `serp_keywords` (normale Tabelle) bzw. auf
die neue `serp_measurement_chains` (normal) — kein FK auf eine Hypertable.
`harness.ts:82` listet beide Tabellen in korrekter Lösch-Reihenfolge
(Queries → Chains → … → serp_keywords). Der Test-Setup-Migrationslauf wendet sie
an (Journal-Eintrag vorhanden).

## Takt und Zeitlogik

`BE_SURE_TICK_CRON = */5 * * * *` (aus `BE_SURE_TICK_MS`), Cron-Test grün.
`scheduleSerpMeasureChainTick` registriert in `cron-scheduler.ts` +
`index.ts`; Worker Nebenläufigkeit 1. Frist `BE_SURE_DEADLINE_MS` vor jedem
Abschluss geprüft (auch nach Neustart, Zustand in Postgres). Abstand ab
**Senden** der vorigen Abfrage (`queries[sent-1].dispatchedAt + BE_SURE_GAP_MS`,
`serp-measure-chain.ts:261`), Slack korrekt. Bei vielen Ketten:
`MAX_CHAINS_PER_TICK = 500`, sequentielles Polling je offener Abfrage — ein Takt
kann unter Last > 5 min laufen und mit dem nächsten überlappen; `SKIP LOCKED` +
`attempts:2` fangen das sauber ab (Rest ist nächsten Takt wieder fällig). **Rate
Limit** gegen DataForSEO nicht explizit gedrosselt (wie im Bestand) — bei vielen
goto-Links relevant, Spec nennt es. UTC-Tageswechsel: `date` = Tag von Abfrage 1
(`utcDay`), bleibt fest; Payload-Datum zählt nicht für `date`.

## Kosten

`usdRangeForMode` (`serp-cost-estimate.ts:111-126`): `once` → unverändert
`usdRange` (×(1+maxRetries)); `be_sure` typisch ×2, höchstens ×3, **ohne**
`maxRetries`-Faktor → keine Doppelzählung (Fehlschläge stecken in den 3).
Service: `current`/`reactivate`/`byFrequency` nutzen den Modus der Zeile,
`byMeasureMode` variiert den Modus bei fester Kadenz (korrekt für die
Modus-Auswahl), `getProjectMonthlyForecast` steigt um den be_sure-Mehrbetrag.
Alle `monthlyRangeFor`-Aufrufe übergeben einen Modus. Tests grün. Anzeige: die
Modus-Option nennt den **üblichen** Betrag, die Frequenz-Option daneben den
Höchstbetrag — zwei Beträge nebeneinander (NB aus Spec-Review 4), bewusst, Wort
„üblich" steht in der Option. Fremde Projekte bleiben unsichtbar (DTO trägt nur
den eigenen Modus).

## Schichten, Sicherheit, i18n, UI

- **Schichten:** eslint grün auf allen 12 Dateien. `measure-chain*.ts` liegen in
  `services/`, rufen Repositories; Import von `#server/workers/lib/serp/
dataforseo` folgt dem Bestandsmuster (`enqueue.ts`, `import.ts`). Prozessor
  `serp-measure-chain.ts` ist reiner Adapter.
- **IDOR/Auth:** `bulk-measure-mode.post.ts` — 401 ohne Session,
  `requireOwnedProject`, `updateMeasureModeByProjectAndCuids(project.id, ids, …)`
  skopiert hart auf `projectId` → fremde Cuids matchen nicht. `measureMode` per
  `isSerpMeasureMode` validiert (400), leere Id-Liste 400. `[id].patch.ts` über
  `updateTrackedKeyword` (`invalid_measure_mode`). Keine rohe SQL, keine Zod,
  aber identisch zum Bestandsmuster `bulk-frequency`.
- **i18n:** Namespace `measureMode` in de/en, eigener Top-Level-Block (merge-
  sicher), Paritäts- und Platzhalter-Test grün (`gapMinutes`/`maxHours`), Namen
  sprachgleich, **kein „Lesung"** (grep über Code, Texte, Tests, Commits leer).
  Platzhalter am Aufrufort gefüllt (`KeywordTrackingPanel.vue:62-65`:
  `gapMinutes=20`, `maxHours=2`).
- **UI/A11y:** TrackingPanel-Select mit `label for="tracking-measure-mode"`;
  BulkActionBar- und Filter-Selects mit `aria-label`; Filter-Chip, Reset,
  Sprung-nach-Bulk verdrahtet. Kein Klartext in den Komponenten. SSR/Hydration
  unkritisch (statische Optionen, `detail.measureMode`/`k.measureMode` aus DTO).

## Tests

Die 9 neuen/erweiterten Unit-Dateien sind überwiegend aussagekräftig: die
reinen Logik-Tests (`serp-measure-chain.test.ts`, 422 Z.) prüfen Verhalten an
den Grenzen (Toleranz 2/3, null-Regel, Median, Paarwahl mit mehreren Domains,
Obergrenze, Regel 14), nicht Mocks. `measure-chain.test.ts`/
`measure-chain-tick.test.ts` mocken Repositories, prüfen aber die Entscheidungen
und Nebenwirkungen (welche Repo-Aufrufe mit welchen Argumenten) — nicht
tautologisch. `import-chain-switch.test.ts`/`reconcile-chain.test.ts` prüfen die
Weiche und den Sweep-Filter.

**Nur vom ungelaufenen `measure-chain.itest.ts` abgedeckt:** die SQL der Sperren
(`FOR UPDATE [SKIP LOCKED]`), das `claimChain`-Rennen, die Idempotenz in echtem
SQL (`received_at IS NULL`), die Atomarität des Abschlusses (erzwungener
`clearPayloads`-Fehler → Rollback), der Cascade-Delete, der `EXISTS`-Teil von
`listBeSureSerpKeywordIds`, der Sweep-3-Filter, der jsonb-Round-Trip, die
vollständigen Abläufe (agreed/median/deadline/mode_changed) und die Migration.
Der itest ist sauber geschrieben (Factory-Funktionen, `truncateAll`,
Tabellen-Reihenfolge, gefälschte Uhr, `describeIntegration`) und läuft beim
ersten echten Lauf **wahrscheinlich** durch; ich sehe keinen offensichtlichen
Blocker (Payload-Fixture realistisch, `data.tag` gesetzt, `datetime`-Format
parsebar).

**Zwei Mutationen, die die Unit-Tests NICHT fangen (nur der itest):**

1. `recordArrival`: `WHERE received_at IS NULL` entfernen (bedingungsloses
   UPDATE). Unit-Tests mocken das Repo → grün; itest „B1 … counts the cost once"
   fällt (Kosten 3× statt 1×).
2. In `recordChainResult` `markFinalized` **vor** `clearPayloads` ziehen (oder
   die Reihenfolge so brechen, dass ein `clearPayloads`-Fehler die
   Finalisierung nicht zurückrollt). Unit-Tests grün; itest „writes nothing when
   the closing transaction fails" fällt (Kette wäre `finalized` trotz Fehler).

## Was ich geprüft habe und wie

Gelesen (ganz): `shared/utils/serp-measure-chain.ts`, `serp-measure-mode.ts`,
`serp-cost-estimate.ts`; `server/services/serp/measure-chain.ts`,
`measure-chain-tick.ts`, `import.ts`, Diffs von `enqueue.ts`, `reconcile.ts`,
`measurement.ts`, `cost-estimate.ts`, `list.ts`, `detail.ts`, `writes.ts`;
`server/repositories/serp-measurement-chain.repo.ts`,
`serp-measurement-query.repo.ts`, Diffs von `serp-measurement.repo.ts`,
`serp-task-log.repo.ts` (ganz um `findOpenSerpKeywordIds`),
`tracked-keyword.repo.ts`; Migration `0039…sql`, `_journal.json`,
`schema.postgres.ts`-Diff, `harness.ts`-Diff; `dataforseo.ts`-Diff
(`taskEchoedTag`, `taskCrawledAt`, `parseSerpPayload.tag`), `provider.ts`-Diff;
Worker-Wiring (`queues.ts`, `index.ts`, `cron-scheduler.ts`, Prozessor); API-
Routen, UI-Diffs (Panel, Dialog, FilterBar, BulkActionBar, `index.vue`), DTOs,
i18n-Diffs, 4 Snapshots; `measure-chain.itest.ts` (ganz), Unit-Tests
(gelaufen). Lief: `npx eslint` (12 Dateien, grün), `npx vitest run --project
unit` (14 Dateien, 161 grün). WebFetch auf die DataForSEO-task_get-Doku zur
Tag-Verifikation. Übergangstabelle 3.5 und AC 6 von Hand nachgerechnet.

## Was ich nicht prüfen konnte

- **Typecheck** (Vorgabe: nicht laufen lassen) — AC16 „Typecheck grün" unbestätigt.
- **Integrationstest** (kein Postgres) — alle „nur itest"-Kriterien (3, 4, 8, 9,
  10, 11, 17, 18) nur durch Lesen, nicht durch Lauf belegt.
- **Reale DataForSEO-Queue-Laufzeit / P90** (keine DB, `AGENT_DATABASE_URL`
  nicht gesetzt) — Auflage A1 bleibt offen; die 2-Stunden-Grenze gegen „30–60 min
  bei goto" ist nur über Schwellen belegbar, nicht aus Daten.
- Ob `task_get` kostenlos ist; Redis-Persistenz; Anteil goto-Links; ob 20 min
  Abstand die Fehlerquote senken — alles empirisch, nicht aus dem Code.
- Vollständiger Testlauf / UI-Tests im Browser (Vorgabe: ein Prozess, gezielt).
