# Review: Frische der Ranking-Alerts (FM11)

**Geprüfte Spec:** `docs/superpowers/specs/2026-11-10-ranking-alert-freshness-design.md`
**Code-Stand:** Worktree `phase0-integration`, Branch `feat/phase0-integration` (Phase 0 + A1b)
**Reviewer:** unabhängig, nur lesend, keine Datenbank/Server/Mails.

## Urteil

**FREIGABE MIT AUFLAGEN.**

Der zentrale Befund (positionelle Alert-Logik ohne Datums-/Statusfrische, Redis als
einziger Wiederholungsschutz je Projekt/Tag, 8-Läufe-Wiederholung bei wöchentlichem
Takt) ist Zeile für Zeile korrekt. Der Entwurf (Marke `alert_evaluated_through` in
Messtagen, Ruhefenster, stille Initialisierung, mindestens-einmal-Zustellung) ist
tragfähig; alle Zweige von 3.3 und die Randfälle von 3.6/3.7 habe ich durchgerechnet
und halte sie für konsistent. Es bleibt **eine** blockierende Auflage: die vom
Auftraggeber FM11 zugewiesene Mail-Änderung (Messdatum) ist in der Spec nicht
umgesetzt, sondern als offene Frage geführt — das muss vor der Umsetzung nachgezogen
werden, inklusive des richtigen i18n-Orts. Die Migrationsnummer ist nicht blockierend
(Auftraggeber-Entscheidung 0041).

## Blockierende Befunde

### B1 — Mail-Messdatum: Auftraggeber-Entscheidung nicht in der Spec abgebildet, falscher i18n-Ort

**Fundstelle Spec:** §1 Nicht-Ziele nennt es nicht; §4 „Keine neuen Texte …
Locale-Dateien (`i18n/locales/de.ts`, `en.ts`) bleiben unverändert"; §6 kein
Kriterium dafür; §7 „Offen: Soll die Mail das Messdatum je Alert zeigen … Das ist
hier nicht umgesetzt"; §8 keine Template-/i18n-Dateien.

**Fundstelle Code:** Die Alert-Mail zeigt heute den Laufzeitstempel
(`ranking-alerts.ts:84-90` `timestamp: formatTimestamp(at, …)`, verwendet in
`server/emails/templates/rankingAlert.ts:156` als `eyebrow`). Die Mailtexte liegen in
**`server/emails/i18n.ts`** (Block `rankingAlert` ab `:222`, Schlüssel `eyebrow:
"Ranking alert · {timestamp}"`), **nicht** in `i18n/locales/*.ts`. Der
Paritätstest `i18n/__tests__/locale-parity.test.ts` deckt `server/emails/i18n.ts`
also gar nicht ab.

**Problem:** Der Auftraggeber hat als gegeben entschieden: „Die Alert-Mail zeigt
künftig das Messdatum (kleine Änderung an Vorlage und i18n gehört in FM11)." Die Spec
tut das Gegenteil (deferral als offene Frage). Ein Implementierer, der der Spec folgt,
baut es nicht. Zudem ist es keine reine Template-Kosmetik: `RankingAlertItem`/
`RankingAlertProps` tragen heute keine Messdatum-Information je Alert — der neue
`alert-candidates`-Pfad müsste `current.date` bis in das Alert-Item durchreichen
(detectKeywordAlerts/Template), und der Text gehört nach `server/emails/i18n.ts`
(de + en), nicht in `i18n/locales`.

**Korrekturvorschlag:** In §3 einen Unterpunkt „Mail" ergänzen: `current.date` je
`evaluate`-Alert bis in `RankingAlertItem` durchreichen; Template `rankingAlert.ts`
zeigt das Messdatum je Zeile (oder im Kontext statt/zusätzlich zum Laufzeitstempel).
§4 korrigieren: neuer Schlüssel in **`server/emails/i18n.ts`** de + en, mit explizitem
Hinweis, dass die de/en-Parität dort von `locale-parity.test.ts` **nicht** erzwungen
wird (also per Augenschein/`ranking-templates.test.ts` sichern). §6 ein Kriterium
ergänzen („Alert-Mail nennt je Alert das Messdatum, de + en"). §8 Dateien
(`server/emails/templates/rankingAlert.ts`, `server/emails/i18n.ts`) und ~0,25 PT
aufnehmen.

## Nicht blockierende Befunde

### N1 — Migrationsnummer und Journal-Eintrag (Auftraggeber: 0041)

§3.2/§8 nennen `0040_tracked_keyword_alert_marker.sql` und Journal „idx 40, when
1788200000005". FM10 (`serp-pause-stops-measuring-design.md` §3.2/§8) belegt `0040`
(idx 40, when …000005) bereits. Per Auftraggeber nimmt FM11 **0041**. Zu ändern ist
nicht nur der Dateiname: Journal-Eintrag muss `idx 41`, `when 1788200000006`,
`tag "0041_tracked_keyword_alert_marker"` werden. Letzter echter Eintrag im Repo ist
idx 39 / when 1788200000004 (`meta/_journal.json`), 0040 ist für FM10 reserviert.

### N2 — Koexistenz mit FM10 auf `alert-rules.ts`

FM10 §3.3/§8 ändert heute `detectKeywordAlerts` (`if (!keyword.active) return []`).
Der Auftraggeber hat `alert-rules.ts` FM11 zugewiesen und FM10 davon entbunden. Das
ist sauber umsetzbar: FM11 unterdrückt pausierte Trackings bereits über
`alert-freshness.ts` (Schritt 4 `active=false → silent`), sodass sie gar nicht in
`detectProjectAlerts` gelangen (§3.4, Schritt 1 wertet nur `evaluate`-DTOs aus).
`detectKeywordAlerts` braucht also keine `active`-Prüfung. **Auflage an FM10, nicht an
FM11:** FM10 muss seine `alert-rules.ts`-Änderung streichen. FM11 bleibt wie
entworfen (nur Kommentaränderung an `:64-66`). Weitere geteilte Dateien
(`schema.postgres.ts` `trackedKeywords`, `tracked-keyword.repo.ts`, `_journal.json`)
sind rein additiv und textlich benachbart — mergebar, aber bewusst zu koordinieren.

### N3 — Ruhefenster: Verhungern ist zeitlich begrenzt, aber unerwähnt

Brief-Frage „kann `wait` dauerhaft greifen?": Nein. `unitBusy` kommt aus
`serpTaskLogRepo.findOpenSerpKeywordIds`, das nur Zeilen mit `retrieved_at IS NULL AND
abandoned_at IS NULL` zählt (`serp-task-log.repo.ts:15-29`). Ein hängender Task wird
spätestens vom 3-Tage-Give-up-Sweep abgebrochen (`abandonPastGiveUp`,
`:89-109`), danach ist die Einheit nicht mehr „busy". Ein Alert kann also um bis zu
~3 Tage verzögert werden, aber nicht dauerhaft verhungern. §7 sollte diese obere
Schranke nennen (derzeit steht dort nur „Queue-Stau > 15 min").

### N4 — Kleinere Zeilen-Ungenauigkeiten im Ist-Zustand

- §2.2: „Cron nimmt `now` zu Beginn (`enqueue.ts:59`)" → tatsächlich `:60`.
  „gestempelt … (`enqueue.ts:177-179`)" → der Stempel ist
  `updateLastEnqueuedAtByIds(acceptedIds, new Date())` in **`:170`**; `:177-179` ist
  das `return`. Inhalt korrekt, nur Zeilenangabe.
- §2 Tabelle 2.3: `serp-measurement.repo.ts:190-206` für `listByUnitsInRange` →
  tatsächlich `:191-208`. Marginal.
  Diese Drift ändert keinen Befund, sollte aber korrigiert werden, da die Spec sich auf
  exakte Belege beruft.

### N5 — Zeitzone kann stärker belegt werden (Pluspunkt)

§2.1/§7 führen „läuft der Worker in UTC?" als „nicht verifiziert". Das lässt sich
auflösen: Laufzeit-Image ist `node:24-alpine` (`Dockerfile:28`), und **nirgends** ist
`TZ` gesetzt (kein `ENV TZ`, keine `TZ=` in `docker-compose*.yml`, kein
`process.env.TZ` im Code). Alpine liefert ohne `tzdata` keine lokale Zone, Node
fällt dann auf UTC zurück; Croner ohne Zeitzone nutzt diese Prozesszeit. Der
`15 6 * * *`-Lauf feuert damit um 06:15 UTC wie beabsichtigt. Zudem leitet der
Entwurf den „Lauftag" ohnehin aus `now().toISOString()` (immer UTC) ab, nicht aus
dem Cron — die Regel ist gegen die Prozess-TZ robust. Empfehlung: §7 auf „UTC durch
Alpine ohne TZ; bricht nur, wenn jemand `TZ` setzt oder das Basis-Image wechselt"
hochstufen.

### N6 — Länge

Innerhalb der ~3-Seiten-Grenze. Kürzbar ohne Verlust: die Optionstabelle in §3.1
(b)/(d) kann je ein Satz werden; §2.3 Zeile „be sure" ist sehr dicht, trägt aber den
Beleg, dass der Lauf nie Ketten-Zwischenstände sieht — belassen.

## Bestätigung/Widerlegung der Faktenaussagen (Punkt 1)

| Aussage der Spec                                                                         | Ergebnis                                       | Beleg                                                                                                                                                                    |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `list.ts` nimmt die zwei jüngsten Ranking-Zeilen ohne Datums-/Statusprüfung              | **bestätigt**                                  | `list.ts:70-78` (erste Zeile → `current`, zweite → `previous`, kein Datum/Status)                                                                                        |
| `alert-rules.ts` vergleicht rein positionell                                             | **bestätigt**                                  | `alert-rules.ts:44-121` (nur `position`/`previousPosition`/`change`/`wasAhead`)                                                                                          |
| Einziger Wiederholungsschutz: Redis-Schlüssel je Projekt+Tag, TTL 20 h, SET NX           | **bestätigt**                                  | `ranking-alerts.ts:18,73,76`; `dedupe.ts:19-25`; keine Benachrichtigungstabelle                                                                                          |
| `medium` effektiv alle 8 statt 7 Tage                                                    | **bestätigt**                                  | `serp-fetch-frequency.ts:24` (7 Tage) + `:58-60`; `now` bei `enqueue.ts:60`, Stempel `new Date()` bei `:170` → am Tag 7 fehlen Sekunden, Messung am Tag 8                |
| Ein Sprung meldet sich an 8 Läufen                                                       | **bestätigt** (Rechnung unten)                 | unveränderter Paar `(Tag 0, Vormessung)` an den Alert-Läufen Tag 0–7                                                                                                     |
| Kommentar `:64-66` „survived two crawls" nur gültig, wenn Recheck vor dem Lauf ankam     | **bestätigt**                                  | Miss-Recheck ist verzögerter Job (`measurement.ts:140-159`), erste (Miss-)Abfrage wird sofort geschrieben (`import.ts:364-370`)                                          |
| Fire-and-forget zeigt Zwischenstände, die ein Recheck überschreibt                       | **bestätigt**                                  | `import.ts:265-289,364-376` schreibt sofort; späterer Recheck überschreibt dieselbe Tageszeile                                                                           |
| `upsertRanking` überschreibt die Ranking-Zeile immer, auch bei spätem partial            | **bestätigt**                                  | `serp-ranking.repo.ts:49-75` (keine Statusprüfung; `fetchedAt: new Date()`). Nur `serp_measurements` hat den `STATUS_RANK`-Gate (`serp-measurement.repo.ts:22-25,52-54`) |
| Wochenzusammenfassung wiederholt nichts (Schlüssel an der Woche)                         | **bestätigt**                                  | `ranking-summary.ts:264` `ranking-summary:<projectId>:<startDate>`                                                                                                       |
| „Woche ohne Messung zählt als nicht gerankt"                                             | **bestätigt**                                  | `ranking-summary.ts:96-97` (`?? null`); `summary-rules.ts:91-93` (`leftTop10`), `:86` (`inTop(null)=false`)                                                              |
| „Nutzer ohne Alert-Einstellung gibt es nicht"                                            | **bestätigt**                                  | `project.repo.ts:177-193` (join `projects→user`, keine Alert-Spalte); kein Schema-Treffer für Alert/Notif                                                                |
| Cron Alerts `15 6 * * *`, Zusammenfassung Mo `0 7 * * 1`, Croner ohne Zeitzone           | **bestätigt**                                  | `cron-scheduler.ts:30,32,78` (neues `Cron(expr, …)` ohne TZ-Argument)                                                                                                    |
| Worker läuft in UTC                                                                      | **bestätigt, über „nicht verifiziert" hinaus** | `node:24-alpine`, kein `TZ` in Docker/Compose/Code → UTC (siehe N5)                                                                                                      |
| 9 Aufrufer von `listTrackedKeywordDtos`; `detect*Alerts` nur in `ranking-alerts.ts`+Test | **bestätigt**                                  | grep: genau die 9 Aufrufstellen aus §2.5; `detect*` nur `ranking-alerts.ts`/`alert-rules.ts`/Test                                                                        |

**8-Läufe-Rechnung.** Messung an Tag 0 (04:00, gestempelt ~04:00+ε); da der Stempel
strikt nach dem Croner-`now` liegt, ist am Tag 7 `elapsed = 7 d − ε < 7 d` → nicht
fällig, nächste Messung Tag 8. Das Paar `(current=Tag 0, previous=Vormessung)` bleibt
zwischen Tag 0 04:00 und Tag 8 04:00 unverändert; der Redis-Schlüssel sperrt nur je
Kalendertag. Alert-Läufe, die dieses Paar sehen: Tag 0, 1, 2, 3, 4, 5, 6, 7 = **8
Läufe** (Messtag + 7 Nächte); am Tag 8 06:15 ist das Paar `(Tag 8, Tag 0)`. **8
bestätigt.** Kriterium 1 (genau ein Alert über 8 Läufe) ist damit die korrekte
Zielvorgabe; der 9-Läufe-Test in §5 prüft zusätzlich, dass Tag 8 nur bei neuer
Bewegung auslöst — konsistent.

**Zeitzone (ein Satz).** Der Worker läuft faktisch in UTC, weil das Laufzeit-Image
`node:24-alpine` ist und weder Dockerfile, Compose noch Code ein `TZ` setzen (Alpine
ohne `tzdata` ⇒ UTC); der Entwurf leitet den Lauftag ohnehin UTC-fest aus
`toISOString()` ab und ist damit gegen die Prozess-TZ robust.

## Prüfung von Marke und Auswertung (Punkt 2)

Alle Zweige durchgespielt, Ergebnis tragfähig:

- **Erste Messung ohne Vorgängerin:** `baseline = null` → `evaluate(current, null)`;
  die positionellen Regeln brauchen zwei Ränge, `lost`/`drop`/… feuern nicht → kein
  Alert, Marke rückt vor. Korrekt.
- **failed/empty heute:** keine Ranking-Zeile (`import.ts:270-289`), also **none**,
  Marke bleibt. Kein „Verfehlung"-Alert. Korrekt.
- **partial heute:** nicht eligible; jüngste eligible Zeile entscheidet. Korrekt —
  aber mit dem in §7 genannten Vorbehalt, dass `upsertRanking` `items` ohne
  Statusgate überschreibt, sodass eine als `ok` markierte Zeile partial-`items`
  tragen kann (Nebenbefund außerhalb FM11, richtig verortet).
- **Lücke (wöchentlich):** `current.date > marker`, `baseline = date ≤ marker` →
  genau ein Vergleich gegen den zuletzt ausgewerteten Stand. Korrekt.
- **Später überschriebene Tageszeile:** `date ≤ marker` → kein zweiter Alert. Korrekt
  (Nicht-Ziel).
- **Pausieren/Reaktivieren:** während Pause `active=false → silent`, Marke folgt der
  (unveränderten) letzten Messung; bei Reaktivierung vergleicht die erste neue
  Messung gegen den Vor-Pause-Stand — eine Meldung, keine Sammelmeldung. Konsistent
  mit FM10 (das die Messung stoppt) und mit N2.
- **Neuanlage tagsüber:** `createdAt` am Lauftag ⇒ Schritt 3 **silent**. Korrekt.
- **Mehrere Projekte je Einheit:** Marke je Tracking, Auswertung je eigener Domain;
  `busy`/Ruhe gelten für die Einheit. Zuordnung Tracking→Einheit→Projekt stimmt
  (`tracked_keywords.serp_keyword_id`, `projectId`; `tracked_keywords_project_serp_unique`).
- **Ruhebedingung/„offener Task":** Quelle `serpTaskLogRepo.findOpenSerpKeywordIds`
  - Frische `fetchedAt < now − ALERT_SETTLE_MS`. Dauerblockade ausgeschlossen, aber
    bis zu 3 Tage möglich (N3). `ALERT_SETTLE_MS = serpRetryDelayMs(2) + 5 min = 10+5 =
15 min` rechnerisch bestätigt (`constants.ts:61-69`).
- **Idempotenz bei Absturz (mindestens-einmal):** Reihenfolge Versand → Redis-Schlüssel
  (bereits vor Versand reserviert) → Marke (nach Versandserfolg). Bei Absturz zwischen
  SMTP-Erfolg und Markenschreiben: am selben Tag sperrt Redis, am nächsten Tag
  Doppelmail — vertretbar und konsistent mit `dedupe.ts:14-17`.
- **Erster Lauf nach Deploy:** nur Messungen vom UTC-Lauftag bei vor Mitternacht
  angelegten Trackings werden ausgewertet (= genau die ohnehin heute fälligen
  Alerts), alle älteren Paare **silent** → kein Sturm; Verlust höchstens eine Messung
  je Tracking (zwischen gestrigem 06:15 und Mitternacht). Korrekt, Kriterium 5 deckt es.

## Migration (Punkt 3)

Handgeschrieben begründet (kein `drizzle-kit generate` ohne `DATABASE_URL`;
Snapshots in `meta/` enden früh — belegt). `ALTER TABLE … ADD COLUMN IF NOT EXISTS
… date` ist additiv, **kein** Backfill, **kein** DELETE → regelkonform. Journal- und
Schema-Konvention stimmen (Spalte landet automatisch in `$inferSelect`, daher in
`listByProjectOrderedByCreatedAtDesc`). **Auflage N1-nah:** Nummer/idx/when/tag auf
0041/41/…000006 (N1 oben ist B1; dieser Punkt ist N1). NULL-Bedeutung
(„nie ausgewertet") ist sauber im Regelwerk (Schritt 3) behandelt, keine Sperrdauer-
Sorge (kein `NOT NULL`/Default/Backfill, nur Spaltenanfügung). `GREATEST(COALESCE(…))`
in `advanceAlertEvaluatedThrough` garantiert monotone Marke (Kriterium 8).

## Anzeige und Aufrufer (Punkt 4)

`buildTrackedKeywordDtos(projectId, domain, pick)` mit `pickLatestTwo` reproduziert
`list.ts:70-78`; die 9 Aufrufer (grep bestätigt genau die aus §2.5) erhalten weiter
`TrackedKeywordDto[]`. `detectKeywordAlerts`/`detectProjectAlerts` werden nur von
`ranking-alerts.ts` + Test benutzt — kein anderer Aufrufer teilt die Alert-Logik,
also bricht keiner. Delta-Anzeige („+3 seit letzter Messung") bleibt unverändert
(Kriterium 9, `list-pick.test.ts`). Bestehende Tests: `ranking-alerts.test.ts` bleibt
grün (Regeln unverändert; `:160-164` testet `position:null, previousPosition:null`,
also die fehlerhafte Prämisse selbst — unberührt). `groups.test.ts` mockt `../list`
mit `listTrackedKeywordDtos` (Exportname bleibt) → grün. `tracked-keyword-groups-
crud.test.ts` ist ein Quelltext-Test und prüft `listTrackedKeywordGroupDtos`
(nicht `listTrackedKeywordDtos`) → unberührt. Mail-Snapshots bleiben nur grün,
solange B1 (Messdatum) nicht umgesetzt ist — nach B1 ist `ranking-templates.test.ts`
anzupassen; das gehört in die B1-Auflage.

## Mail und Texte (Punkt 5)

Siehe **B1**: Mailtexte liegen in `server/emails/i18n.ts` (Block `rankingAlert`
`:222-…`), **nicht** in `i18n/locales/*.ts`; der Paritätstest greift dort nicht. Die
in §4 behauptete „keine neuen Texte" kollidiert mit der Auftraggeber-Entscheidung
zum Messdatum.

## Regeln, Tests, Umsetzbarkeit (Punkt 6)

- **Schichten:** `alert-freshness.ts` rein (kein Repo-Import, wie `alert-rules.ts`),
  `alert-candidates.ts`/`ranking-alerts.ts` Services (nur Repo/Service-Importe), SQL
  in `tracked-keyword.repo.ts`. Kein `#server/db`/`drizzle-orm` außerhalb Repos.
  Regelkonform (§3.4/Schichten).
- **Besitzgrenzen:** FM11-Dateien überschneiden sich mit FM10 nur bei `alert-rules.ts`
  (per Auftraggeber FM11), `schema.postgres.ts`/`tracked-keyword.repo.ts`/
  `_journal.json`/Migration — koordinierbar (N2). Keine Berührung von A1b-
  Messketten-Code außer lesend.
- **Akzeptanzkriterien:** 11, nummeriert, objektiv prüfbar, inkl. „8 Läufe → genau
  ein Alert" (Kriterium 1). Nach B1 ist ein 12. Kriterium (Messdatum in der Mail)
  zu ergänzen.
- **Stufen:** Stufe 2 (Wochenzusammenfassung, nur `ranking-summary.ts`/
  `summary-rules.ts`) hängt nicht an der Marke/Migration → einzeln auslieferbar.
  Stufe 1 ebenso in sich geschlossen. Bestätigt.
- **Aufwand:** 2,5 PT für Stufe 1+2 ist knapp, aber plausibel; mit B1 (Mail +
  Durchreichen von `current.date` + i18n) ~0,25 PT zusätzlich → ehrlicher 2,75 PT.
- **Umsetzbarkeit:** mit B1 und N1/N2 geklärt ohne Rückfragen umsetzbar.

## Was ich geprüft habe und wie

Gelesen und gegen die Spec abgeglichen: `list.ts`, `alert-rules.ts`,
`ranking-alerts.ts`, `dedupe.ts`, `enqueue.ts`, `serp-fetch-frequency.ts`,
`cron-scheduler.ts`, `project.repo.ts`, `serp-ranking.repo.ts`,
`serp-measurement.repo.ts`, `import.ts`, `miss-recheck.ts`, `serp-task-log.repo.ts`,
`constants.ts`, `measurement.ts` (planRetry), `measure-chain.ts` (chain-date/TTL),
`serp-measure-mode.ts`, `tracked-keyword.repo.ts`, `ranking-summary.ts`,
`summary-rules.ts`, `schema.postgres.ts` (`trackedKeywords`, `serp_rankings_unique`),
`meta/_journal.json`, `server/emails/i18n.ts`, `rankingAlert.ts`, die bestehenden
Tests (`ranking-alerts.test.ts`, `groups.test.ts`, `tracked-keyword-groups-
crud.test.ts`), sowie `Dockerfile`/`docker-compose*.yml` für die Zeitzone. Die
8-Läufe-Rechnung und `ALERT_SETTLE_MS` von Hand nachgerechnet. Aufrufer per grep
verifiziert (genau 9). FM10-Spec vollständig gelesen und auf Datei-/Nummernkonflikte
geprüft.

## Was ich nicht prüfen konnte

- Reales Deploy-Verhalten und die tatsächliche Anzahl heute betroffener Einheiten
  (keine Datenbank, nur `AGENT_DATABASE_URL` wäre erlaubt gewesen, nicht genutzt).
- Dass der Worker-Container zur Laufzeit wirklich kein `TZ` aus der Umgebung erbt
  (geprüft sind Dockerfile/Compose/Code; eine externe Env-Injektion in der
  Orchestrierung konnte ich nicht einsehen) — Schlussfolgerung UTC gilt unter der
  Annahme, dass niemand `TZ` von außen setzt.
- Integrationstests (`*.itest.ts`) blieben ungelaufen (kein Postgres), wie vom
  Rahmen vorgesehen.
