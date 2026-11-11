# Code-Review: Frische der Ranking-Alerts (FM11) — Umsetzung `feat/ranking-alert-freshness`

**Reviewer:** unabhängig, nur lesend. Keine Datenbank, kein Dienst, kein
`pnpm install`, kein Typecheck, keine DataForSEO-Aufrufe. Datum 2026-11-10.
**Prüfgegenstand:** zwei Commits auf FM10 (`83f68e3`): `f0a84e7` (Stufe 1:
Alerts, Marke `tracked_keywords.alert_evaluated_through`, Migration 0041, Mail
mit Messdatum) und `fdf375c` (Stufe 2: Woche ohne Messung zählt nicht als „nicht
gerankt"). Diff `git diff 83f68e3 HEAD` (26 Dateien, +2409/−107).
**Maßstab:** Spec `2026-11-10-ranking-alert-freshness-design.md` und ihr
Spec-Review `_reviews/2026-11-10-ranking-alert-freshness-review.md`.
**Gelaufen (im Worktree, ein Prozess, Repos/Redis gemockt):** `npx vitest run
--project unit` auf `alert-freshness.test.ts`, `summary-rules.test.ts`,
`ranking-alerts-run.test.ts` — **51 Tests grün** (die erste Fassung scheiterte nur
an fehlenden `DATABASE_URL`/`REDIS_URL`/`BETTER_AUTH_URL` in meiner Shell, die der
Logger beim ersten `log.info` prüft; mit gesetzten Dummy-Werten laufen alle
durch, nichts verbindet sich, da alle Repositories und Redis gemockt sind).
Integrationstest nicht gelaufen (kein Postgres), aber gelesen.

## Urteil

**FREIGABE.**

Der Code ist nach meiner Lesung mergefähig. Ich habe **keinen blockierenden
Defekt** gefunden. Die zentrale Zusage — ein Alert je Tracking und Messtag
höchstens einmal, und kein Alert geht verloren (mindestens-einmal) — ist real und
nicht nur im Text: Die Marke eines ausgewerteten Trackings bewegt sich **nur**,
wenn es nichts zu melden gab oder die Mail nachweislich raus ist; ein
fehlgeschlagener Versand, ein geblockter Tag (`deduped`) und ein Absturz zwischen
Versand und Markenschreiben lassen die Marke stehen und melden am nächsten Lauf
erneut. Die reine Regel `alert-freshness.ts` stimmt Zweig für Zeile mit §3.3
überein, die Stufe-2-Änderung an `summary-rules.ts` erfüllt das Ziel „nur
belastbare Veränderungen", Migration 0041 ist additiv/idempotent ohne Backfill,
`advanceAlertEvaluatedThrough` ist über `GREATEST(COALESCE(…))` monoton. Die in
der Spec geführten Alert-Verluste (Kappung über 12, stille Deploy-Übernahme,
Zwischenstand bei Queue-Stau > `ALERT_SETTLE_MS`, Baseline älter als 90 Tage) sind
bewusst gesetzt und dokumentiert, keine Umsetzungslücke.

Die vom Spec-Review FM11 verlangte Auflage **B1** (Messdatum in der Mail) ist in
der Spec nachgetragen (§3.4a) und im Code umgesetzt: `decision.current.date` wird
bis in jedes Alert-Item und die Vorlage durchgereicht, der neue Schlüssel liegt
richtig in `server/emails/i18n.ts` (de + en), ein eigener Paritätstest sichert
ihn. Auflage **N1** (Migration 0041, Journal idx 41) ist erfüllt.

---

## Blockierende Befunde

Keine.

---

## Nicht blockierende Befunde

**NB-1 — `top10` und `top10Delta` der Wochenzusammenfassung nutzen verschiedene
Grundgesamtheiten.** `summary-rules.ts:151-154`: `top10` zählt über **alle**
Zeilen mit `standing` (Messung der Woche, sonst Vorwoche fortgeschrieben),
`top10Delta` dagegen nur über `both` (in beiden Wochen gemessen) als
`position − previousPosition`. Dadurch kann die angezeigte Top-10-Zahl steigen
oder fallen, ohne dass sich das Delta bewegt (z. B. eine Einheit, die nur diese
Woche gemessen wurde und neu in die Top 10 kam: `top10` +1, `top10Delta` 0). Das
ist **gewollt** (§3.5: Bestandswerte per Stand, Veränderungen nur bei zwei
Messungen) und verhindert gerade den Scheinaustritt eines wöchentlichen Keywords;
die Arithmetik „Vorwoche + Delta = heute" geht im Mailtext aber nicht mehr auf.
Kein Defekt, nur ein Lesbarkeitshinweis — belassen oder im Begleittext erwähnen.

**NB-2 — Der Unit-Test „mails a jump once over the eight runs" bezieht die
Eligibility aus dem fehlenden Statuszeile-Fall, nicht aus `status = 'ok'`.**
`ranking-alerts-run.test.ts:235-240`: `weeklyJump` legt keine
`serp_measurements`-Zeile an, also greift in `alert-candidates.ts:72` der
Legacy-Pfad (`status === undefined → eligible`). Das echte Produktiv-Keyword hätte
eine `ok`-Statuszeile. Der Ausgang ist identisch (beide eligible), und der
`ok`-Pfad für `current` ist im Integrationstest abgedeckt (`.itest.ts:112-122`
schreibt eine `ok`-Messung für `2026-11-02`), aber der Service-Test allein prüft
die Status→Eligible-Abbildung nur über den `partial`-Fall. Realismus-Hinweis,
keine Lücke im Verbund.

**NB-3 — Testname leicht irreführend.** Derselbe Test heißt „over the eight runs
that still see the same pair". Tatsächlich rückt die Marke nach Lauf 0 auf den
Messtag vor, sodass die Läufe 1–7 die Regel schon bei Schritt 2 als `none`
verlassen und das Paar gar nicht erneut durch die Alert-Regeln läuft. Die
Behauptung „genau ein Alert über acht Läufe" ist korrekt und belegt, nur der
Mechanismus im Namen (acht Paar-Auswertungen) trifft nicht zu. Kosmetisch.

**NB-4 — Zwischen-Messtage nach ausgefallenen Läufen werden nie als `current`
ausgewertet.** `alert-freshness.ts:122` wählt `current` = jüngste eligible Zeile
`date > marker`; ältere neue Messtage dazwischen werden übersprungen, verglichen
wird nur `current` gegen den zuletzt ausgewerteten Stand. Das ist **gewollt**
(§3.3: „nicht mit einem nie gemeldeten Zwischentag") und über
`alert-freshness.test.ts:147-164` abgesichert. Folge: Fiel ein Keyword an einem
übersprungenen Tag heraus und kehrte bis `current` zurück, wird dieser Ausschlag
nie gemeldet. §7 der Spec zählt diesen Fall nicht unter „wann ein Alert verloren
gehen kann" auf, obwohl §3.3 ihn beschreibt — ein Satz in §7 wäre ehrlicher.
Kein Code-Mangel.

**NB-5 — `advanceAlertEvaluatedThrough` schreibt je Datum ein eigenes UPDATE,
nicht transaktional geklammert.** `tracked-keyword.repo.ts:116-122`: bei mehreren
verschiedenen Messtagen in einem Lauf laufen mehrere UPDATEs nacheinander. Bricht
es nach dem ersten ab, stehen einige Marken, andere nicht. Für
mindestens-einmal unschädlich: eine nicht fortgeschriebene Marke führt am
Folgetag zur akzeptierten Doppelmail, nie zum Verlust. Hinnehmbar.

**NB-6 — Commit-Attribution.** `f0a84e7`/`fdf375c` enden laut Log auf
`Co-Authored-By: Claude Opus 5.5`; die Vorgabe dieser Review-Sitzung nennt
`Claude Opus 4.8`. Kosmetisch, kein Code.

---

## Spec-Treue: Akzeptanzkriterien

| Nr  | Status    | Beleg                                                                                                                                             |
| --- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | erfüllt   | `ranking-alerts-run.test.ts:242-261` (8 Läufe → 1 Alert, Marke auf `DAY0`), gelaufen grün                                                         |
| 2   | erfüllt   | `ranking-alerts-run.test.ts:294-308` (`lost` in genau einem Lauf), gelaufen grün                                                                  |
| 3   | erfüllt   | `alert-freshness.ts:117-120` (busy/Ruhe → `wait`); `alert-freshness.test.ts:44-83`                                                                |
| 4   | erfüllt   | `alert-freshness.ts:122-124,137-143`; `alert-freshness.test.ts:124-145` (Kette am Vortag, Marke älter → einmal)                                   |
| 5   | erfüllt   | `alert-freshness.ts:126-133` (`marker=null` nur Lauftag); Unit `:238-243`, Service `ranking-alerts-run.test.ts:436-461`                           |
| 6   | erfüllt   | `alert-candidates.ts:32,70-73` (`ok`/`unknown_legacy` eligible, sonst nicht); `failed`/`empty` schreiben keine Zeile → `none`                     |
| 7   | erfüllt   | `ranking-alerts.ts:108-124,153,162` (`deduped`/`send_failed` keine `evaluate`-Marke; `sent`/`no_alerts` schon); gelaufen grün                     |
| 8   | nur itest | `tracked-keyword.repo.ts:116` `GREATEST(COALESCE(…))`; `.itest.ts:67-91` (setzt, hebt, senkt nie)                                                 |
| 9   | erfüllt   | `list.ts:77-86` (`listTrackedKeywordDtos` = `buildTrackedKeywordDtos` + `pickLatestTwo`); `list-pick.test.ts`                                     |
| 10  | erfüllt   | `summary-rules.ts:126,133-135` (`leftTop10` nur über `both`); `summary-rules.test.ts` gelaufen grün                                               |
| 11  | teilweise | Unit-Tests grün (gelaufen). **eslint/typecheck nicht gelaufen** (Vorgabe) — Importe von Hand gegen die Schichtenregel geprüft (siehe unten), grün |
| 12  | erfüllt   | `rankingAlert.ts:98-111`, `i18n.ts:122,241` (`detailMeasured` de+en); `ranking-templates.test.ts:270-291`, `i18n-parity.test.ts`                  |
| 13  | erfüllt   | `ranking-alerts.ts:161-170`; `ranking-alerts-run.test.ts:369-388` (Schreibfehler → genau eine Doppelmail), gelaufen grün                          |

## Mindestens-einmal und „genau ein Alert" (Schwerpunkt 1, 2)

Jeden Ausgang von `runRankingAlertsForProject` durchgespielt (`ranking-alerts.ts`):

- **`no_alerts`** (`:108-111`): keine Alerts → `silent`- **und** `evaluate`-Marken
  vor. Richtig: die ausgewerteten Trackings hatten nichts zu melden, dürfen also
  nicht ewig neu ausgewertet werden.
- **`deduped`** (`:121-124`): nur `silent` vor, `evaluate` **nicht**. Der
  Tagesversand lief schon (sonst wäre der Schlüssel nicht gesetzt — bei
  Versandfehler wird er freigegeben, `:149`); neue Messungen seit der ersten Mail
  gehen in den Lauf am Folgetag. Kein Verlust, keine ungewollte Doppelmail
  (`ranking-alerts-run.test.ts:345-367`, gelaufen grün).
- **`send_failed`** (`:143-155`): Schlüssel frei, nur `silent` vor, `evaluate`
  bleibt → nächster Lauf meldet. Geprüft `:323-343`.
- **`sent`** (`:161-171`): Mail raus, dann alle Marken vor. Scheitert genau dieses
  Schreiben, bleibt `sent`, der Fehler wird nur geloggt, der Folgetag meldet
  einmal erneut (Redis sperrt denselben Tag). Geprüft `:369-388`.

Damit bewegt sich eine `evaluate`-Marke nur nach erfolgreichem Versand oder bei
leerer Meldung. Die behauptete Mindestens-einmal-Zustellung hält. Verlust ist nur
in den bewusst gesetzten Fällen möglich: Kappung über `MAX_ALERTS_PER_EMAIL = 12`
(alle `evaluate`-Marken rücken trotzdem vor, `alert-rules.ts:141`), stille
Deploy-Übernahme (§3.6), ausgewerteter Zwischenstand bei Queue-Stau, Baseline
älter als `ALERT_LOOKBACK_DAYS`. Alle vier in §7 akzeptiert; NB-4 ergänzt einen
fünften (Zwischen-Messtag nach ausgefallenen Läufen), der aus derselben Regel
folgt.

„Genau ein Alert je Tracking und Messtag" ruht auf der Marke, nicht auf Redis:
Nach dem Versand steht die Marke auf `current.date`, und `isNew` (`:115`) lässt
nur `date > marker` als neu durch. Für wöchentliche Keywords über acht Läufe und
für den Sprung über mehrere Läufe durch den Service-Test belegt — und der Test
nutzt den **echten** Ladepfad: echter `loadAlertCandidates`, echter
`buildTrackedKeywordDtos`, echte `decideAlertComparison`, echte
`detectProjectAlerts`; gemockt sind nur die vier Repositories als In-Memory-
Tabellen, deren Rückgabeform der echten entspricht (Felder, Datumssortierung
absteigend, Bereichsfilter). Kein Scheinabbild. Einschränkung siehe NB-2/NB-3.

## Die Regel `alert-freshness.ts` (Schwerpunkt 3)

Deckungsgleich mit §3.3, Schritt für Schritt:

1. `wait` bei `unitBusy` oder einer neuen Zeile (`isNew`) mit `fetchedAt > now −
ALERT_SETTLE_MS` (`:117-120`). `ALERT_SETTLE_MS = serpRetryDelayMs(2) + 5 min =
15 min`, als Testbehauptung `alert-freshness.test.ts:37-41` nachgerechnet.
   Eine frisch überschriebene Zeile mit `date ≤ marker` hält nichts auf
   (`isNew` falsch) — die in der Spec genannte Präzisierung gegenüber „die jüngste
   Zeile", gleicher Ausgang, geprüft `:85-97`. Vertretbar.
2. `current` = jüngste eligible neue Zeile, sonst `none` (`:122-123`).
3. `marker = null`: `evaluate` nur, wenn `current.date` = UTC-Lauftag
   (`ALERT_INITIAL_MAX_AGE_DAYS = 0`) **und** `activatedAt` vor 00:00 UTC dieses
   Tages (`:126-133`); sonst `silent`. `activatedAt` statt `createdAt` deckt das
   am Lauftag reaktivierte Tracking still ab. Geprüft `:225-258`.
4. `active = false` → `silent` (`:135`), nach Schritt 3. Reihenfolge korrekt: ein
   `marker=null`-Lauftags-Treffer eines inaktiven Trackings fällt durch Schritt 3
   und wird in Schritt 4 still übernommen.
5. `baseline` = jüngste eligible Zeile `≤ marker` (bzw. `< current.date`), sonst
   `null` → `evaluate` (`:137-143`). `partial` nie als Baseline (`:208-223`).

UTC-/Datumsgrenzen: `date` ist ein UTC-Tag aus dem Import, nur Schritt 3 zieht den
Lauftag aus `now.toISOString()` (immer UTC) — unabhängig von der Prozess-Zeitzone.
`unitBusy` zählt nur offene `serp_task_log`-Zeilen; eine Dauerblockade ist durch
den 3-Tage-Give-up-Sweep ausgeschlossen (Spec §7, N3). Keine Abweichung, die mich
stört.

## Migration 0041 und die Marke (Schwerpunkt 4)

`0041_tracked_keyword_alert_marker.sql`: `ADD COLUMN IF NOT EXISTS …
alert_evaluated_through date`, additiv, **kein** Backfill, **kein** DELETE,
Metadaten-ALTER ohne Default → regelkonform und idempotent. Journal-Eintrag
`idx 41`, `when 1788200000006`, `tag 0041_…`, direkt nach FM10
(`idx 40`/…000005) — korrekt und ohne Kollision. Handgeschrieben wie 0038–0040
(kein `drizzle-kit generate` ohne `DATABASE_URL`, Snapshots in `meta/` enden
früh); projektkonform, keine neue `meta/`-Snapshotpflicht. Schema:
`alertEvaluatedThrough: date("alert_evaluated_through")` landet automatisch in
`$inferSelect`, also in `listByProjectOrderedByCreatedAtDesc` — die Regel liest
die Marke ohne zweite Abfrage. `harness.ts` braucht keine Änderung (keine neue
Tabelle).

`advanceAlertEvaluatedThrough` (`:100-123`): dedupliziert `entries` je `id` auf
das jüngste Datum, gruppiert nach Datum, ein UPDATE je Datum mit
`GREATEST(COALESCE(col, date), date)` → die Marke steigt nur, nie zurück, auch
bei manuellem Lauf, doppelten ids oder älterem Datum. `updated_at` bleibt
tatsächlich unberührt: `helpers.ts:15-18` definiert `updatedAt` nur mit
`defaultNow()`, **ohne** `$onUpdate`, der Kommentar stimmt also. Monotonie im
Integrationstest belegt (`.itest.ts:67-91`), leeres `entries` ist ein No-op.

## Mail und i18n (Schwerpunkt 5)

`decision.current.date → EvaluatedKeyword.measuredOn (ranking-alerts.ts:99) →
base.measuredOn (alert-rules.ts:64) → RankingAlertItem → detail()
(rankingAlert.ts:98-111)`. Die Detailzeile wird mit `detailMeasured`
(`{detail} · Messung vom {date}` / `… · measured on {date}`) umhüllt, auch bei
`overtaken`. Neuer Schlüssel in `server/emails/i18n.ts` de + en (nicht
`i18n/locales`), wie B1 verlangt. Der Kontextsatz ist geändert
(„Messungen, die seit dem letzten Alarm-Lauf neu sind"), der Laufzeitstempel im
Eyebrow bleibt. `isoDay` wurde aus `rankingSummary.ts` (`dayMonth`) nach
`ranking-parts.ts` verschoben, zeichengleich; `rankingSummary.range` nutzt es
jetzt — **keine** Verhaltensänderung des Wochenberichts (gleiches Format). Der
neue `i18n-parity.test.ts` prüft gleiche Blöcke/Schlüssel, gleiche Platzhalter je
Schlüssel und keine leeren Texte — sinnvoll und fängt genau das `{date}`-Risiko
in einer Sprache. `ranking-templates.test.ts` prüft das gerenderte Datum de + en
inkl. `overtaken` und wehrt mit `not.toContain("Messung")` das Durchschlagen der
de-Zeichenkette in die en-Mail ab.

## Stufe 2: Wochenzusammenfassung (Schwerpunkt 6)

`summary-rules.ts`: `comparable = measuredCurrent && measuredPrevious`,
`standing = measuredCurrent ? position : previousPosition`. Bewegungen
(`change`, Gewinner, Verlierer, `enteredTop10/3`, `leftTop10`, `top10Delta`,
`quiet` über `biggestMove`) laufen über `both`; Bestandswerte (`top10`,
`topRankings`) über `standing`. Randfälle durchgerechnet:

- **Nie gemessen:** `standing = null` → nicht in Top 10, nicht `comparable` → keine
  Bewegung. Korrekt.
- **Lücke von Wochen / erste Woche:** `measuredPrevious = false` → `comparable`
  falsch → kein `enteredTop10`/Gewinn aus der ersten Messung; `standing = position`
  zählt aber im Bestand. Erfüllt „erste Messung zählt nicht als Eintritt".
- **Gemessene Woche ohne eigene Domain:** `measuredCurrent = true`,
  `position = null`, beide Wochen gemessen → `leftTop10` greift weiter. Korrekt.

`loadKeywordWeeks` (`ranking-summary.ts:102-103`) setzt die Flags aus
`Map.has`, nicht aus dem Rang — „keine Zeile" wird von „Zeile ohne Domain"
unterschieden. `summary-rules.test.ts` ist gelaufen (grün) und prüft diese Fälle
am Verhalten, nicht an der Implementierung. Einzige Beobachtung NB-1.

## Anzeige und Aufrufer (Schwerpunkt 7)

`listTrackedKeywordDtos` ruft `buildTrackedKeywordDtos` mit
`recentRankingsLowerBound()` und `pickLatestTwo` — die alte Paar- und
Fensterwahl. Die DTO-Erzeugung ist unverändert in den Schleifenkörper gezogen; die
neun Aufrufer aus §2.5 erhalten weiter `TrackedKeywordDto[]`. Keine Doppelladung:
`buildTrackedKeywordDtos` liest die Trackings einmal, der Alert-Pfad reicht sein
`pick` hinein und lädt nur zusätzlich Messstatus und offene Tasks für dieselben
Einheiten. `list-pick.test.ts` sichert die Gleichheit der Paarwahl ab.

## Wechselwirkung mit FM10/A1b (Schwerpunkt 8)

- Pausiert → `active = false` → `silent` in `alert-freshness.ts`, gelangt nie als
  `evaluate`-DTO in `detectProjectAlerts`. `detectKeywordAlerts` hat daher **keine**
  `active`-Prüfung (Review N2 erfüllt; FM10 muss seine streichen — Auflage an FM10,
  nicht an FM11). Beim Reaktivieren vergleicht die erste neue Messung gegen den
  Vor-Pause-Stand, keine Sammelmeldung (`ranking-alerts-run.test.ts:424-433`).
- `activatedAt` aus FM10 (Migration 0040) trägt die stille Erstübernahme.
- A1b-Messketten: Vor Kettenabschluss gibt es keine Tageszeile; ist eine Kette
  offen, hält `unitBusy`, dazu das Ruhefenster. Ein Zwischenstand löst keinen
  Alert aus; `current` ist stets die jüngste **eligible** Zeile (`ok`/`legacy`),
  `partial` ist nicht eligible. Eine Einheit hat höchstens eine Zeile je Tag, also
  keine Doppelzählung.

## Tests und Integrationstest (Schwerpunkt 9)

Die Tests prüfen Verhalten, nicht Implementierung: `alert-freshness.test.ts`
(reine Regel, jeder Zweig von §3.3, gelaufen grün), `ranking-alerts-run.test.ts`
(echter Verbund über In-Memory-Repos, alle Marken-/Versandausgänge, gelaufen
grün), `summary-rules.test.ts` (gelaufen grün). Die Repo-Mocks sind dünn und
geben echte Rückgabeformen — keine Tautologie.

`ranking-alert-freshness.itest.ts` ist **ungelaufen**. Kritisch gelesen, er würde
laufen: die Factories existieren und nehmen die genutzten Felder
(`makeSerpRanking` mit `items`/`fetchedAt`, `makeTrackedKeyword` mit
`activatedAt`); der direkte `serp_measurements`-Insert liefert alle
NOT-NULL-Spalten ohne Default (`serpKeywordId`, `date`, `status`,
`depthRequested`, `pagesRequested`, `pagesOk`, `startedAt`, `finishedAt`); die
Migration 0041 steht im Journal, das Test-Setup wendet sie an; `reserve`/`send`
sind injiziert, kein echtes Redis/SMTP. **Nur** er deckt ab: die reale Migration
0041 gegen eine echte Tabelle, die echte SQL-Monotonie von
`advanceAlertEvaluatedThrough` (`GREATEST`), und den End-to-end-Lauf über einen
echten DTO aus echten Ranking-Zeilen mit einer `ok`-Statuszeile (ergänzt den
Legacy-Eligible-Pfad des Service-Tests, NB-2).

## Schichten (Schwerpunkt 10)

Importe von Hand geprüft: `alert-freshness.ts` ist rein (nur
`services/serp/constants` und `#server/utils/date-window`, kein Repo/`db`).
`alert-candidates.ts` ist Dienst → Repositories (`serp-measurement`,
`serp-task-log`) und Dienst (`serp/list`) und Typen — zulässige Richtung, kein
`#server/db`/`drizzle-orm`. Das SQL liegt in `tracked-keyword.repo.ts`.
`ranking-alerts.ts` importiert Repos/Dienste/`emails`/`utils`; die `emails`-
Importe sind **Bestand** (nicht im Diff) — keine neue Schichtverletzung. Kein neues
Verzeichnis unter `server/`, also keine `eslint.config.mjs`-Pflege. `ServiceError`:
nicht einschlägig — dieser Pfad ist ein Worker-Dienst, der Ergebnisobjekte
zurückgibt und Fehler loggt, kein Adapter übersetzt hier Status. eslint/typecheck
selbst habe ich nicht laufen lassen (Vorgabe).

## Was ich geprüft habe und wie

Ganz gelesen: `alert-freshness.ts`, `alert-candidates.ts`, `ranking-alerts.ts`,
`alert-rules.ts`, `list.ts`, `summary-rules.ts`, Diff `ranking-summary.ts`,
`rankingAlert.ts`/`ranking-parts.ts`/`rankingSummary.ts`/`i18n.ts`, Migration
0041, `_journal.json`, Schema-Diff (`trackedKeywords`, `serpMeasurements`),
`helpers.ts` (timestamps), Diff `tracked-keyword.repo.ts`, die neuen/angepassten
Tests (`alert-freshness`, `ranking-alerts-run`, `ranking-alert-freshness.itest`,
`i18n-parity`, `ranking-templates`, `ranking-alerts`, `summary-rules`,
`list-pick`-Kopf, `ranking-summary-weeks`-Kopf), `factories.ts`
(`makeSerpRanking`/`makeTrackedKeyword`). Spec und Spec-Review gegengelesen.
Gelaufen: `npx vitest run --project unit` auf drei DB-freie Dateien (51 grün, nach
Dummy-Env). `ALERT_SETTLE_MS` und die Markenlogik von Hand nachgerechnet, alle
fünf Ausgänge von `runRankingAlertsForProject` durchgespielt.

## Was ich nicht prüfen konnte

- **Typecheck** (Vorgabe) — AC11 „typecheck grün" unbestätigt; das nun verpflichtende
  `measuredOn` ist von Hand gegen alle Konstruktionsstellen geprüft (nur über
  `…base` in `alert-rules.ts`), kein offensichtlicher Bruch.
- **eslint** (Vorgabe) — Schichten nur durch Lesen der Importe geprüft, grün.
- **Integrationstest** (kein Postgres) — Kriterium 8 und der End-to-end-Lauf nur
  gelesen, nicht gelaufen.
- **Realer Deploy** / Zahl der am ersten Lauf betroffenen Einheiten / Worker-
  Zeitzone zur Laufzeit — ohne Datenbank nicht einsehbar.
