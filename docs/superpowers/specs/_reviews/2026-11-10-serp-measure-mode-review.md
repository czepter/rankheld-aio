# Review: Messmodus je Keyword (A1b) — `2026-11-10-serp-measure-mode-design.md`

**Reviewer:** unabhängig, nur lesend. Code-Stand `958756c` (`feat/phase0-integration`).
Keine Datenbank, kein Dienst, kein `pnpm install`. Datum 2026-11-10.

## Urteil

**FREIGABE MIT AUFLAGEN.**

Der Ist-Zustand ist belegt und stimmt mit dem Code überein; ich habe jede
geprüfte Behauptung bestätigt (Liste unten). Die Zustandsmaschine ist
ungewöhnlich sorgfältig und hat keine Lücke gefunden, die den Ablauf zum
Stillstand bringt, doppelte Abfragen erzeugt oder von einem Sweep abgebrochen
wird. Vor der Umsetzung müssen drei Punkte in der Spec geschlossen werden
(B1–B3); sie sind Präzisierungen, kein Neuentwurf. Die Nebenbefunde (a) und (b)
bestätige ich beide mit Fundstelle.

---

## Blockierende Befunde

### B1 — Das `serp-fetch`-Kostenevent je Abfrage ist nicht gegen Doppelzustellung abgesichert

**Spec:** 3.5 („Eintreffen ist idempotent über `WHERE received_at IS NULL`"),
3.7 („`announceMeasurement` wird geteilt: Das `serp-fetch`-Event mit `cost`
entsteht je Abfrage"), Akzeptanzkriterium 11.
**Code:** `server/services/serp/import.ts:297-301` ruft `announceMeasurement`
**bedingungslos** am Ende jedes Imports auf; `announceMeasurement`
(`server/services/serp/measurement.ts:177-204`) schreibt das `serp-fetch`-Event
mit `cost`, aus dem der Admin die Ausgaben rechnet
(`server/services/admin/dataforseo.ts:62-88`).

Eine Kettenabfrage hat **drei** mögliche Lieferwege, die alle durch
`importSerpResult` laufen: Postback (`server/api/serp/postback/[secret].post.ts:75`),
der 5-Minuten-Takt (3.2, poll per `fetchSerpTaskResult`) und — weil die Kette
offene `serp_task_log`-Zeilen hat (siehe B3) — der Stale-Sweep
(`reconcile.ts:109-118`). Die Idempotenz `received_at IS NULL` schützt nur den
**Schreibvorgang** in die Abfragezeile. Die Spec sagt nicht, dass das
`cost`-Event **innerhalb** desselben Übergangs liegt. Portiert man
`announceMeasurement` so, wie `importSerpResult` es heute aufruft (nach dem
Schreiben, ungated), zählt jede Doppelzustellung die Kosten doppelt. Genau das
untergräbt das Kostenargument des gesamten Features.

**Korrektur:** In 3.7 ausdrücklich festlegen, dass das `serp-fetch`-/`cost`-Event
nur beim Übergang `pending → received` (unter demselben `received_at IS NULL`,
in derselben Transaktion) entsteht, nie beim erneuten Eintreffen (Regel 15).
Akzeptanzkriterium 11 ergänzen: „… und bei doppelter Zustellung (Postback und
Takt) genau einmal". Testfall in 5 (Integration „doppelte Zustellung") muss die
Event-Zahl prüfen, nicht nur die Messzeile.

### B2 — Stufen 0–2 liefern toten, nicht abnehmbaren Code; „jede Stufe einzeln mergen" ist für Stufe 2 unzutreffend

**Spec:** 8, Stufentabelle und Schlusssatz „Jede Stufe lässt sich einzeln
mergen. Stufe 2 bleibt ohne UI unerreichbar, weil niemand `be_sure` setzen
kann." Prüfauftrag: Umgesetzt werden zunächst Stufen 0–2.

Stufe 2 ist der Ketten-Worker (Aufteilung, Weiche, Takt, Abschluss). Das Setzen
von `measure_mode = 'be_sure'` kommt erst in Stufe 3 (API/UI). Ohne Stufe 3 kann
kein Keyword jemals `be_sure` werden, also läuft in Stufe 2 nie eine Kette: der
gesamte Pfad ist toter Code, der sich **nicht** end-to-end gegen die reale App
abnehmen lässt — er lässt sich nur über Unit-/Integrationstests ausüben. Der
Spec-Satz „kein halber Zustand" aus Prüffokus 7 ist damit für den Schnitt 0–2
nicht erfüllt: der ausgelieferte Stand hat keine beobachtbare Wirkung und keine
manuelle Prüfbarkeit.

**Korrektur:** Eine von zwei Varianten in 8 festschreiben:
(1) Stufen 2 und 3 als **eine** auslieferbare Einheit zusammenfassen (die PT
bleiben), oder (2) in Stufe 2 einen minimalen Schreibweg aufnehmen (z. B. das
bestehende Admin-Patch `tracked-keywords/[id].patch.ts` um `measureMode`
erweitern, das ohnehin in 3.8 angefasst wird), damit `be_sure` gesetzt und die
Kette real durchlaufen werden kann. So bleibt „einzeln mergen" wahr.

### B3 — Ob eine Kettenabfrage eine `serp_task_log`-Zeile schreibt, ist nur implizit; davon hängen Stale-/Give-up-Sweep ab

**Spec:** 3.7 („setzt `abandoned_at` auf offene Task-Zeilen der Kette";
„der Stale-Sweep bleibt die Rückfallebene"), Regel 13 („offene Task-Zeilen
schließen"), Akzeptanzkriterium 9. **Code:** `serp-task-log.repo.ts:66-109`
(`findStaleOpenRows`, `abandonPastGiveUp`), `reconcile.ts:100-145`.

Aus Regel 13, 3.7 und Kriterium 9 folgt zwingend, dass jede Kettenabfrage eine
`serp_task_log`-Zeile anlegt (sonst gibt es nichts zu „schließen" und keinen
Stale-Rückfall). Die Spec sagt es aber **nirgends ausdrücklich**; 3.3/3.7
beschreiben nur `serp_measurement_queries`. Folgen, die geklärt gehören:

- **Sweep 2** (`findStaleOpenRows`, > 30 min) holt eine langsame Kettenabfrage
  parallel zum Takt ab und importiert sie über `importSerpResult`. Das ist durch
  `FOR UPDATE` + `received_at IS NULL` idempotent, aber der Takt pollt dieselbe
  Abfrage ohnehin aktiv (3.2) — der Stale-Sweep ist für die Kette also **redundant**,
  nicht „die Rückfallebene". Die Formulierung in 3.7 ist irreführend.
- **Sweep 3** (`abandonPastGiveUp`, ≥ 3 Tage, `measurement.ts:297-325`
  `recordAbandonedTasks`) schreibt bei Worker-Stillstand > 3 Tagen eine
  `failed`-Messzeile für den Tag der Kettenabfrage, bevor die Kette finalisiert.
  Das kollidiert mit der späteren Ketten-Messung nur rangbasiert
  (`serp-measurement.repo.ts:20-23`, `ok > failed`), ist also tolerierbar — aber
  die Spec erwähnt diesen Fall nicht.

**Korrektur:** In 3.3/3.7 einen Satz ergänzen, dass `claimChain`/der Dispatch je
Abfrage eine `serp_task_log`-Zeile schreibt (für `started_at`/`findEnqueuedAt`
und als Backstop), und in 2.2 die Zeile zu Sweep 2/3 so korrigieren, dass der
Takt der primäre Abholweg ist und der Stale-Sweep nur ein idempotenter Backstop,
der die Kette nie doppelt schreibt. Alternativ ausdrücklich festlegen, dass die
Kette **keine** `serp_task_log`-Zeile schreibt — dann aber Regel 13/3.7/Kriterium 9
umformulieren (es gibt dann keine „offenen Task-Zeilen der Kette").

---

## Nicht blockierende Befunde

1. **`task_get`-Kosten des Takts.** 3.2 pollt je offener Abfrage alle 5 min
   `fetchSerpTaskResult`. Ist `task_get` nicht kostenlos, skaliert das mit der
   Kettenzahl. 2.5 führt das als unverifiziert. Der bestehende Reconcile nutzt
   `fetchSerpTaskResult` bereits ohne Kostenvorbehalt (`reconcile.ts:78,111`),
   das Risiko ist also gering — aber vor Stufe 2 bestätigen.

2. **Einigung zweier `null` zertifiziert einen möglichen Fehlalarm.** 3.12:
   „Nur `null` in beiden → einig, Domain nicht gerankt"; „5, `null`, `null` gilt
   `null`". Die Regel „kleinste Abstandssumme" lässt zwei Nicht-Treffer
   übereinstimmen und überschreibt damit einen echten Treffer aus Abfrage 1.
   Das ist genau das False-Negative-Muster, gegen das `be_sure` antritt
   (`miss-recheck.ts:19-34` prüft bewusst nur den Verlust, nicht die Rückkehr).
   Owner-Entscheidung deckt die Einigungsregel, nicht diesen Sonderfall —
   als Owner-Frage (neben der bestehenden Frage 3) aufnehmen.

3. **Kein `SKIP LOCKED` beim Auswählen der fälligen Ketten.** 3.5 nennt
   `FOR UPDATE` je Kette. Bei zwei gleichzeitigen Takt-Läufen (mehrere Worker,
   Queue-Nebenläufigkeit 1 schützt nur je Prozess) blockiert der zweite statt zu
   überspringen. Korrekt, aber langsamer; `FOR UPDATE SKIP LOCKED` in 3.2/3.5
   nennen.

4. **Doppelte Kostendarstellung.** 3.9/2.3-5: Die Modus-Auswahl zeigt den
   **üblichen** Betrag (`once` ×1), die bestehende Massenaktion zeigt
   `worstCaseUsd` (`KeywordBulkActionBar.vue:139,32`, ×3). Zwei Beträge für
   dasselbe Keyword nebeneinander können verwirren. Bewusste Entscheidung,
   aber einen Hinweis in der UI-Beschreibung (3.8) ergänzen.

5. **Transiente Dreifachspeicherung.** `serp_measurement_queries.payload` hält
   die fertigen `ranking`/`measurement`-Objekte (bis zum Abschluss), zusätzlich
   zum Roh-Archiv und später `serp_rankings`. 3.3 nennt Faktor 2–3 fürs Archiv,
   erwähnt die `payload`-Spalte aber nicht als eigene Last. Nennenswert, nicht
   kritisch; Default-Wert `payload` nach Abschluss leeren ist vorgesehen.

6. **Länge.** 374 Zeilen. Ohne Substanzverlust kürzbar: 2.1 und 3.10 doppeln die
   Leserliste; 3.11 (Statistik) und die Zackenmethodik gehören eher in A1a als in
   diese Spec. Die Randfall-Tabelle 3.12 und die Zustandsmaschine 3.5 sind der
   Kern und sollten bleiben.

---

## Nebenbefunde (a) und (b)

**(a) „Pausieren stoppt die Messung nicht." — BESTÄTIGT (hohe Sicherheit).**
Pausieren eines Trackings ruft `recomputeSerpKeywordFrequency`
(`server/services/serp/writes.ts:98-99`, `keyword-units.ts:91-105`). Sind alle
Trackings einer Einheit pausiert, ist die Frequenzliste leer und
`maxSerpFetchFrequency([])` liefert `"medium"`
(`shared/utils/serp-fetch-frequency.ts:37`). `serp_keywords.active` wird dabei
**nicht** angefasst — nur der Admin setzt es (`serp-keyword.repo.ts:289`,
`server/services/admin/dataforseo.ts:165`). Die Einheit bleibt in
`findAllActive` (`serp-keyword.repo.ts:191-193`) und ist per
`isSerpKeywordDue(medium)` wöchentlich fällig. Folge für A2: Der Text
`costEstimate.bulkPause` = „Pausieren spart {amount}/Monat"
(`i18n/locales/de.ts:495`) zeigt `estimate.current.worstCaseUsd`
(`KeywordBulkActionBar.vue:153-154`), also die **volle** aktuelle
Worst-Case-Summe — tatsächlich eingespart wird nur die Differenz zwischen
bisheriger Kadenz und wöchentlich (bei einem Keyword, das schon `medium` ist:
null). Die Schätzung überschätzt die Ersparnis und verursacht weiter reale
Kosten. Nicht geprüft (keine DB): wie viele Einheiten real betroffen sind.

**(b) „Alerts prüfen keine Frische." — BESTÄTIGT (mittlere bis hohe Sicherheit).**
`listTrackedKeywordDtos` nimmt die zwei jüngsten Ranking-Zeilen einer Einheit
ohne Datumsabgleich als `current`/`previous` (`server/services/serp/list.ts:54-74`).
`detectKeywordAlerts` vergleicht `position`/`previousPosition`/`change` rein
positional, ohne Datum (`server/services/notifications/alert-rules.ts:44-93`).
Es gibt keinen Dedup-Speicher über Nächte; der Kommentar zum `overtaken`-Alert
sagt selbst, ein Zustand würde „jede Nacht erneut gemailt"
(`alert-rules.ts:99-103`). Ein wöchentliches Keyword mit Sprung löst denselben
Alert also bis zur nächsten Messung jede Nacht aus. Eine laufende Kette ist davon
nur betroffen, wenn sie um 06:15 (Alerts, `cron-scheduler.ts:29`) noch offen ist;
bei Start 04:00 und Frist ~06:00 ist das knapp, aber eingehalten. Nicht geprüft:
ob der Alert-Mailversand selbst zusätzlich dedupliziert (kein Hinweis im Code
gefunden).

---

## Akzeptanzkriterien (Beurteilung)

Alle 16 sind nummeriert; die meisten objektiv prüfbar. Anmerkungen:

- **1, 2, 14, 15, 16:** objektiv, prüfbar, unkritisch.
- **3, 4, 10, 13:** objektiv, aber nur per Integrationstest (`*.itest.ts`,
  ungelaufen) belegbar — korrekt so gekennzeichnet (5).
- **5, 6:** sauber als reine Funktion `decideChainStep` testbar. Rechnung in 6
  stimmt: 5/6 → 5 (|Δ|=1); 5/11/5 → 5; 5/11/7 → Paar 5·7 (|Δ|=2), bessere 5;
  5/11/20 → Median 11; 5/`null`/12 → Median 12 (`null`=21). Nachgerechnet, korrekt.
- **7:** „entspricht einer tatsächlich gesendeten Abfrage" ist erfüllbar, weil
  immer `final_seq` gewählt wird (3.4). Gut.
- **8:** braucht gestellte Uhr; abhängig davon, dass B2/B3 geklärt sind.
- **9:** hängt direkt an B3 (Schließen der Task-Zeilen).
- **11:** wie B1 — ohne die Einmal-Garantie bei Doppelzustellung nicht
  trennscharf prüfbar. Nachschärfen.
- **12:** prüfbar, sobald B3 festlegt, dass `planRetry`/`shouldRecheckMiss` für
  `mq`-Tags übersprungen werden (Weiche vor `import.ts:172` und vor `:232-238`).

Wirkungsnachweis 3.11: Die „etwa 800 Tripel je Gruppe" sind plausibel —
Zwei-Proportionen-Test 3 %→1 %, 80 % Power, α=5 % ergibt n≈770–790 je Gruppe,
auf 800 gerundet korrekt. „576 Zeilen/Tag" = 288 Takte × 2 Events stimmt.

---

## Was ich geprüft habe und wie (nur Lesen)

- **Ablauf/Weiche:** `import.ts` (ganz), `measurement.ts` (ganz: `planRetry`,
  `recordTaskFailure`, `recordAbandonedTasks`, `fillMissingMeasurements`,
  `announceMeasurement`), `enqueue.ts` (In-Flight-Sperre, Batch, Tag-Schema),
  `reconcile.ts` (Sweeps 1–4), `postback/[secret].post.ts` (goto-Vertagung),
  `miss-recheck.ts`, `constants.ts` (Retries 2, Backoff 5/10/20).
- **Kollision/Zähler:** `serp-measurement.repo.ts` (`recordMeasuredResult`,
  `upsertMeasurement`-Rangfolge, `recordFailedResult`, `insertIgnoringDuplicates`),
  `serp-task-log.repo.ts` (`findOpenSerpKeywordIds`, `findStaleOpenRows`,
  `abandonPastGiveUp`, `markRetrieved`).
- **Modell/Migration:** `drizzle.config.ts` (wirft ohne `DATABASE_URL`, :6-9),
  `meta/` (Snapshots nur bis `0006`), `_journal.json` (39 Einträge, letzter idx
  38, `when 1788200000003`), `schema.postgres.ts` (`serp_measurements` ohne
  Positionsspalte, eindeutig je Einheit+Tag :1546-1577; `serp_rankings` :1488-1539;
  `tracked_keywords.active` :1391), `0024_serp_rank_tracker.sql` (Hypertable +
  Unique-Indizes).
- **Modus/Pausieren/Kosten:** `writes.ts`, `keyword-units.ts`,
  `serp-fetch-frequency.ts`, `tracked-keyword.repo.ts`, `serp-keyword.repo.ts`,
  `cost-estimate.ts` (Service), `shared/utils/serp-cost-estimate.ts`
  (`usdRange` ×(1+maxRetries)=×3), `KeywordBulkActionBar.vue`, `i18n/locales/de.ts`.
- **Leser/Alerts:** `list.ts`, `alert-rules.ts`.
- **goto/Zeitplan:** `cron-scheduler.ts` (alle Zeitpläne, keine `timezone`-Option),
  `dataforseo.ts:266-289` (`taskMeasuredDate`), Commits `45be240`, `eafec30`
  (Postback vertagt goto, Stale-Sweep nach 30 min → „30–60 min" belegt).

## Was ich nicht prüfen konnte

- Reale DataForSEO-Queue-Laufzeit und P90 (kein `AGENT_DATABASE_URL`, keine DB).
  Die 2-Stunden-Grenze gegen „30–60 min bei goto" ist im Code nur über
  Schwellen belegbar (Stale 30 min + `*/30`-Cron ⇒ bis ~60 min), nicht aus Daten.
- Ob `task_get` wirklich kostenlos ist (B-Nicht-blockierend 1).
- Anteil der Abfragen mit goto-Links; Redis-Persistenz; ob 20 min Abstand die
  Fehlerquote senken — alles nur empirisch, nicht aus dem Code.
- Die Preise in `serp-cost-prices.ts` habe ich nicht gegen die DataForSEO-Seite
  gegengeprüft (Vorgabe: Stand 10.11.2026 als gegeben).
- Integrationstests laufen hier nicht (kein Postgres).
