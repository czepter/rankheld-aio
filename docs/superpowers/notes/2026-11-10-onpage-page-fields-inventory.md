# OnPage: welche Seitenfelder es gibt und welche Prüfungen sich daraus ableiten lassen

## 1. Zweck und Stand

Grundlage für C1b (OnPage-Prüfkatalog). Die Notiz hält fest, was Rankheld heute pro Seite speichert, wo es herkommt, welche Vorbehalte jede Auswertung kennen muss, und welche Prüfungen ohne neue Felder möglich sind.

- **Code-Stand:** `068cdf2` (Merge von PR #86). Zeilenangaben beziehen sich darauf.
- **Methode:** reine Codeanalyse. Keine Datenbankabfrage, kein Browserless-Aufruf, kein Container. Was nur mit Laufzeitdaten zu klären wäre, ist als „nicht verifiziert“ markiert.
- **Entstanden aus:** `docs/superpowers/specs/2026-11-10-docs-readme-field-inventory-design.md`, Abschnitt 2.5 und 3.3. Jede Angabe der Spec wurde gegen den Code nachgeprüft. Abweichungen und Ergänzungen stehen in Abschnitt 4 (V11 bis V15) und in der Tabelle in Abschnitt 8.
- Die Notiz ändert keinen Code. Der mögliche Fehler in V9 ist nur dokumentiert, nicht behoben.

## 2. Feldmatrix

„Historie“ heißt: ältere Werte lassen sich später noch abfragen. `page_state_events` bekommt bei jedem Status-Check eine Zeile (`insertPageStateEvent` ist ein einfaches `INSERT`, `server/repositories/page.repo.ts:230-234`; Aufruf bei jedem Lauf in `page-status-check.ts:783`, im Fehlerfall zusätzlich `:817`). Die Tabelle ist eine Hypertable mit 7-Tage-Chunks und Kompression nach 30 Tagen (`server/db/migrations/postgres/0004_melted_unus.sql:44-52`). Eine Retention-Policy fand `git grep` in `server/db` nicht.

| Feld                        | `pages` (`schema.postgres.ts:976-1006`) | `page_state_events` (`:1009-1026`) | Extraktion                                                                                                                          | Historie         |
| --------------------------- | --------------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| Titel                       | `title` (`:984`)                        | nein                               | `extractTitle`, `page-status-check.ts:129-153`, gekürzt auf 512 Zeichen (`:127`)                                                    | nein             |
| Meta-Beschreibung           | nein                                    | nein                               | nirgends                                                                                                                            | nein             |
| H1-Anzahl                   | nein                                    | nein                               | nirgends                                                                                                                            | nein             |
| Wortzahl                    | nein                                    | nein                               | nirgends                                                                                                                            | nein             |
| Canonical                   | `canonical_url` (`:989`)                | `canonical_url` (`:1022`)          | `extractCanonicalHref`, `:86-109`: erstes `<link rel~=canonical>` mit `href`                                                        | ja               |
| Meta-Robots                 | `meta_robots` (`:990`)                  | `meta_robots` (`:1023`)            | `extractMetaRobotsContent`, `:111-125`: erster nicht leerer `<meta name=robots\|googlebot>`                                         | ja               |
| `X-Robots-Tag`              | nein                                    | nein                               | nirgends (`git grep -i x-robots` in `server`, `app`, `shared`: 0 Treffer)                                                           | nein             |
| robots.txt                  | `robots_blocked` (`:991`)               | `robots_blocked` (`:1024`)         | `readRobotsBlocked`, `:224-268`, Regeln in `isBlockedByRobotsTxt`, `:177-219`                                                       | ja               |
| Statuscode, erster Hop      | `status_code` (`:988`)                  | `status_code` (`:1019`)            | `checkedUrlStatusCode ??= statusCode`, `:321`, zurückgegeben `:394`                                                                 | ja               |
| Endstatus (nach Weiterl.)   | nein                                    | nein                               | wird im Lauf berechnet (`statusCode`, `:306`), aber nicht gespeichert                                                               | nein             |
| Redirect-Kette              | nein                                    | `redirect_chain` jsonb (`:1020`)   | `redirectTargets.slice(0, -1)`, `:396`                                                                                              | ja               |
| Finale URL                  | nein                                    | `final_url` (`:1021`)              | `currentUrl` der letzten Antwort, `:395`                                                                                            | ja               |
| Content-Type                | nein                                    | nein                               | nur gelesen, um HTML zu erkennen, `:155-162`                                                                                        | nein             |
| Antwortzeit                 | nein                                    | nein                               | nirgends im Status-Check. `rendering-detect.ts:63,113` misst `executionTime`, speichert sie nicht                                   | nein             |
| TTFB                        | nein                                    | nein                               | `ttfb` aus Audit `server-response-time` geparst (`server/workers/lib/browserless.ts:318`, Einheit ms, `:209`), nirgends gespeichert | nein             |
| Bildanzahl                  | nein                                    | nein                               | nirgends                                                                                                                            | nein             |
| Fehlertext des Laufs        | nein                                    | `error_message` (`:1025`)          | `errorMessage` in den Rückgaben von `fetchUrlWithRedirectTracking`                                                                  | ja               |
| Zeitpunkt des letzten Laufs | `last_status_check_at` (`:992`)         | `captured_at` (`:1016`)            | `processPageStatusCheck`, `:741-753`                                                                                                | `captured_at` ja |
| Rendering-Modus der Seite   | `rendering_mode` (`:987`)               | nein                               | Override pro Seite, sonst Projekt, siehe Abschnitt 3                                                                                | nein             |

Weitere Tabellen mit Seitenbezug:

- `page_snapshots` (`:1219-1250`): GSC-Werte (`clicks`, `impressions`, `ctr`, `position`), `status_code`, `rendering_mode`, `avg_cwv_score`. Tägliche abgeleitete Stände, kein Titel und keine Canonical-Information.
- `cwv_runs` (`:1065-1094`): `lcp`, `fid`, `inp`, `cls`, `fcp`, vier Lighthouse-Scores (Performance, Accessibility, Best Practices, SEO), `error_message`, `device`. Die Spalten `run_duration_ms`, `lighthouse_version` und `raw_json_url` schreibt kein Prozessor: die Inserts in `cwv-on-discovery.ts:139-152` und `cwv-scheduled.ts:163-176` setzen sie nicht, `git grep` findet außerhalb des Schemas keinen Schreibzugriff. `device` ist fest `"mobile"`.
- `onpage_daily` (`:1131-1165`): nur Projektsummen je Tag (Seiten live/pending/unreachable, HTTP-Klassen, CWV gut/gesamt, Sitemap-Abdeckung). Keine Seitenfelder.

## 3. Extraktion

**Auslöser.** Der tägliche Discovery-Lauf (`0 2 * * *`, `server/workers/lib/cron-scheduler.ts:11`) sammelt URLs aus GSC-Seitendaten und Sitemaps (`page-discovery.ts:348-503`) und reiht danach für jede gefundene URL einen `page-status-check` ein (`:565-572`). Auf diesem Weg wird nichts anderes geprüft (V7).

**Statischer Pfad** (`fetchUrlWithRedirectTracking`, `page-status-check.ts:272-423`). Läuft in jedem Fall zuerst (`:698-699`).

- SSRF-Prüfung vor jedem Hop (`validateUrl`), Weiterleitungen manuell (`redirect: "manual"`), höchstens 10 (`:309-311`), Timeout 10 s, User-Agent `RankHeld/1.0 (+https://rankheld.io)` (`:316`).
- Erst die Endantwort wird gelesen: nur bei `Content-Type` mit `text/html` (`:158-163`), der ganze Body per `response.text()` ohne Größenlimit, danach drei Regex-Extraktoren. Das gilt für jeden Endstatus, auch 404 und 500 (`:392-393`).
- `robots.txt` wird je Prüfung einmal vom Origin der Endadresse geholt (`:400`, 10 s, Limit 512 KiB).

**Dynamischer Pfad** (`fetchUrlWithBrowserless`, `:521-648`), wenn der Modus der Seite `dynamic` ist (`:709`) und Browserless konfiguriert ist (`:715`).

- Ein Aufruf `/performance` für Statuscode und finale URL (`:563-587`), ein zweiter `/content` für das gerenderte DOM, auf das dieselben drei Extraktoren laufen (`fetchRenderedHtmlSignals`, `:471-519`).
- Übernommen wird nur, was der Browser liefert und der statische Abruf nicht hatte: Titel, Canonical und Meta-Robots überschreiben die statischen Werte, wenn sie nicht `null` sind (`:731-734`). Statuscode, finale URL und Fehlertext kommen nur dann aus Browserless, wenn der statische Abruf keinen HTTP-Status geliefert hat (`:722-729`). `robots_blocked` bleibt immer der statische Wert (`:610`).
- Scheitert Browserless oder ist es nicht konfiguriert, bleibt das statische Ergebnis (`:715-718`, `:735-737`).

**Modus-Auswahl** (`server/services/pages/status-check.ts:31-57`): Override der Seite, sonst Projekt. Projekt `dynamic` und `auto` ergeben beide `dynamic` (`:47-54`); nur `static` oder ein fehlendes Projekt ergeben `static`.

**Erkennung** (`rendering-detect.ts`): wöchentlicher Cron `0 3 * * 0` (`cron-scheduler.ts:13`, `:643-676`) und der Admin-Zeitplan (`worker-task-schedules.ts:607`). Weitere Einreihungen von `renderingDetect` fand `git grep` nicht.

### ADR-007 gegen den Code

| ADR-007                                                                       | Code                                                                                                                                                           |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stichprobe 3 bis 5 URLs aus der Sitemap oder Root plus erste Funde            | 4 zufällige verschiedene URLs aus `pages` (`rendering-detect.ts:331`, `page.repo.ts:247`)                                                                      |
| Vergleich: Textlänge, Titel und Meta-Beschreibung im Rohtext, finale URL      | DOM-Größe, Textgleichheit, Hydration-Marker im HTML und Laufzeit des Browser-Abrufs (`:182-209`). Kein Vergleich von Titel, Meta-Beschreibung oder finaler URL |
| Regel „≥3/5 statisch oder dynamisch, sonst `auto`“                            | Punktwerte, `dynamic` wenn Dynamic-Punkte mehr als das 1,5-Fache der Static-Punkte betragen und umgekehrt, sonst `auto` (`:253-302`)                           |
| Auslöser: Projekt anlegen, Root-URL ändern, wöchentlich                       | Nur wöchentlicher Cron und Admin-Zeitplan (siehe oben)                                                                                                         |
| `auto` ohne klares Ergebnis fällt auf Browserless zurück                      | `auto` wird immer wie `dynamic` behandelt (`status-check.ts:50-54`), unabhängig vom Erkennungsergebnis                                                         |
| Statische Projekte werden mit rohem HTTP geprüft, dynamische mit Browserless  | Es wird immer zuerst statisch abgerufen, bei `dynamic` kommt Browserless dazu (`:698-739`)                                                                     |
| Suspicion-Hochstufung (leerer Body, kein Titel) setzt die Seite auf `dynamic` | Nicht vorhanden (`git grep -i suspicion` trifft nur die ADR)                                                                                                   |

Ohne konfiguriertes Browserless liefert `fetchUrl(..., true)` denselben statischen Abruf noch einmal (`rendering-detect.ts:87,109-127`); die Erkennung vergleicht dann zweimal dasselbe.

## 4. Vorbehalte

V1 bis V10 stammen aus der Spec und sind am Code geprüft. V11 bis V15 sind Ergänzungen aus der Nachprüfung.

- **V1: `status_code` ist der des ersten Hops.** `:394` (Endantwort) und `:413` (zu viele Weiterleitungen) geben `checkedUrlStatusCode ?? statusCode` zurück. Ein 301 auf eine 404 steht als 301 in der Tabelle, der Endstatus geht verloren. Ausnahme: Die Fälle „Weiterleitung ohne `Location`“ (`:331-335`) und „`Location` nicht lesbar“ (`:350-354`) geben den Status des **aktuellen** Hops zurück, bei mehr als einer Weiterleitung also nicht den ersten.
- **V2: Titel, Canonical und Robots stammen von der Endantwort** (`:392-400`). Eine weiterleitende Seite trägt die Werte ihres Ziels in `pages`, obwohl ihr eigener Status 3xx ist.
- **V3: `redirect_chain` lässt das letzte Ziel weg** (`:396`). Ein Hop ergibt `[]`, zwei Hops ein Element. Die Hop-Anzahl (`redirectCount`) wird zurückgegeben, aber nicht gespeichert (`recordPageStatusEvent` in `:783-793` übergibt sie nicht, die Tabelle hat keine Spalte). Einen Hop erkennt man nur an `final_url ≠ url`.
- **V4: Bei technischem Fehler bleiben die alten Werte in `pages` stehen** (`:755-766`: nur bei `statusCode !== null` werden Status, Canonical, Meta-Robots, Titel und robots-Flag überschrieben). Den aktuellen Ausfall zeigt nur das neueste Event.
- **V5: Nicht-HTML liefert `title = null`** (`:158-163`), `Content-Type` wird nicht gespeichert. Ein PDF sähe aus wie „Titel fehlt“.
- **V6: `X-Robots-Tag` wird nicht gelesen** (0 Treffer). Mehrere Canonicals erkennt der Check nicht: `extractCanonicalHref` liefert das erste, und ist dessen `href` nicht auswertbar oder kein http(s), gibt er sofort `null` zurück, ohne weiterzusuchen (`:95-105`). Titel, Canonical und Meta-Robots werden per Regex gelesen, nicht mit einem HTML-Parser; ein `<link rel=canonical>` im Body zählt ebenso wie eines im Head.
- **V7: Geprüft wird nur, was der tägliche Discovery-Lauf noch findet** (`page-discovery.ts:505,565`). Verschwundene URLs veralten, ohne dass ein Ereignis das anzeigt.
- **V8: Gemessenes geht verloren.** `ttfb` wird geparst (`browserless.ts:318`) und verworfen. `raw_json_url`, `run_duration_ms` und `lighthouse_version` schreibt niemand (Abschnitt 2). Die Lighthouse-SEO-Audits laufen (`createBrowserlessPerformancePayload`, `browserless.ts:185`), gespeichert wird nur der Gesamtscore. Als Hauptquelle taugen sie wegen der Teilabdeckung (5 Seiten je Projekt und Monat, `server/services/cwv/scheduled.ts:21`) ohnehin nicht.
- **V9: `auto` ist faktisch `dynamic`, und die Erkennung ist wahrscheinlich wirkungslos.** Siehe Abschnitt 5.
- **V10: ADR-007 weicht vom Code ab** (Tabelle in Abschnitt 3). Maßgeblich ist der Code.
- **V11: robots.txt-Auswertung.** Bewertet wird für `User-agent: *` oder einen Agenten, dessen Name `rankheld` enthält (`:197`), **nicht** für Googlebot. Jede `User-agent`-Zeile setzt die Gruppe neu (`:197`): bei zwei aufeinanderfolgenden Zeilen (`User-agent: *` gefolgt von `User-agent: googlebot`) gilt nur die letzte. Von den Mustern wird nur ein abschließendes `*` entfernt (`:173-175`), `$` und `*` in der Mitte werden nicht ausgewertet. Antwort ohne 2xx ergibt `false` („nicht blockiert“, `:239-242`), Fehler, Timeout und mehr als 512 KiB ergeben `null` (`:253-262`). `robots_blocked = true` heißt also: ein einfaches Präfix-Muster verbietet den Pfad für `*`.
- **V12: Nicht-2xx-Endantworten überschreiben Titel und Co. mit `null`.** Alle Rückgaben für Weiterleitungsschleife (`:412-422`), fehlende oder unlesbare `Location` (`:331-361`) liefern einen Status und `null` für Titel, Canonical, Meta-Robots und robots-Flag. Weil der Status nicht `null` ist, überschreibt `:755-763` die Werte in `pages`. Eine Schleifen-Seite steht also mit Status 301 und ohne Titel in der Tabelle, nicht mit den alten Werten.
- **V13: Fehlertext je Ereignis.** `errorMessage` wird seit der Korrektur in `:775-782` immer gespeichert. Ältere Ereignisse einer Schleife tragen die Meldung „Too many redirects“ nicht. Eine Schleife trennt man von einer langen Kette an wiederholten URLs in `redirect_chain`; bei zu vielen Weiterleitungen hat die Kette 9 Einträge (`:415`).
- **V14: Statuscodes außerhalb 200 bis 599 werden zu `null`** (`:56-64`), also auch 1xx. Ein `null` heißt daher „technischer Fehler“ oder „ungültiger Status“, nicht „Seite fehlt“.
- **V15: Dynamischer Pfad, Statuscode aus `/performance`.** `:581-587` liest `data.data.statusCode` und `data.data.finalUrl`. `browserless.ts:260-267` dokumentiert, dass `/performance` das Lighthouse-Ergebnis ohne diese Hülle liefert. Wahrscheinlich ist dieser Rückfall damit leer; er greift ohnehin nur, wenn der statische Abruf scheitert (`:722-729`). Nicht verifiziert gegen ein laufendes Browserless.

## 5. Möglicher Fehler: `/content` wird an zwei Stellen unterschiedlich gelesen (V9, E5)

Beide Stellen rufen denselben Endpunkt mit derselben Payload auf (`createBrowserlessContentPayload`), lesen die Antwort aber verschieden:

- `rendering-detect.ts:121-124` erwartet JSON: `json.data?.html`.
- `page-status-check.ts:503` liest `response.text()`.

Höchstens eine Lesart kann stimmen. **Wahrscheinlich ist `rendering-detect.ts:123` die falsche Stelle** und `page-status-check.ts:503` die richtige. Die Sicherheit ist hoch, aber nicht endgültig: Es wurde kein Browserless aufgerufen.

Begründung:

1. Browserless liefert für `/content` rohes HTML im Body. Die JSON-Hülle `{data: …}` gehört zu anderen Endpunkten. (Wissen über Browserless, in diesem Repo nicht prüfbar.)
2. `browserless.ts:260-267` beschreibt dieselbe Fehlerklasse schon einmal: Leser nahmen eine JSON-Form an, die Browserless nicht zurückgibt, und über 7000 `cwv_runs` standen mit lauter `NULL`.
3. Der JSON-Pfad stammt vom 2026-05-29 (`4ae1134`), der Text-Pfad vom 2026-07-28 (`ba3e6ec`) und trägt eine Begründung (`page-status-check.ts:589-594`). Dieselbe Änderung nennt die Erkennung zuvor „never run“, sie wurde seither also nicht gegen Browserless nachgeprüft.

Folge, falls es zutrifft: `response.json()` wirft auf HTML, `analyzeUrl` fängt und gibt `null` zurück (`rendering-detect.ts:221-225`), `signals` bleibt leer, `detectRenderingMode([])` gibt `auto` (`:257-259`), das wird gespeichert (`:396-401`). Weil `auto` wie `dynamic` behandelt wird (`status-check.ts:50-54`), läuft Browserless dann für jede Seite, und die Einsparung aus ADR-007 tritt nie ein. Das deckt sich mit „bliebe jedes Projekt auf `auto`“ in der Spec.

Prüfung für C1b, ohne Eingriff in Daten: mit `AGENT_DATABASE_URL` (nur lesend) `projects.rendering_mode` und `rendering_detected_at` auswerten. Stehen alle Projekte auf `auto`, obwohl die Erkennung seit Ende Juli wöchentlich läuft, stützt das die Annahme. Dann ist `rendering-detect.ts:123` zu korrigieren (E5). Diese Notiz ändert den Code nicht.

## 6. Prüfmatrix

Die Schwellen sind Vorschläge für C1b. Status: **Ableitbar** (nur mit vorhandenen Feldern), **Teilweise**, **Neu** (braucht ein Feld aus Abschnitt 7). Alle Prüfungen laufen je Projekt über `pages` und, wo genannt, das neueste Ereignis je Seite (Index `page_state_events_page_captured_idx`, `0004_melted_unus.sql:54`).

| #   | Prüfung                      | Quelle                                                                 | Status                                                                                                                                                           |
| --- | ---------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Titel fehlt                  | `pages.title IS NULL`, nur 2xx                                         | Ableitbar, V5 (PDF, Bilder), V12                                                                                                                                 |
| 2   | Titel doppelt                | Gruppierung nach `title` je Projekt, nur 2xx                           | Ableitbar, V2                                                                                                                                                    |
| 3   | Titel zu lang (> 60 Zeichen) | `length(title)`                                                        | Ableitbar; Zeichen, nicht Pixel; Werte sind ab 512 Zeichen gekürzt (`:127`)                                                                                      |
| 4   | Titel zu kurz (< 30 Zeichen) | `length(title)`                                                        | Ableitbar                                                                                                                                                        |
| 5   | Meta-Beschreibung fehlt      | nicht gespeichert                                                      | Neu (E1)                                                                                                                                                         |
| 6   | Meta-Beschreibung doppelt    | nicht gespeichert                                                      | Neu (E1)                                                                                                                                                         |
| 7   | H1 fehlt                     | nicht gespeichert                                                      | Neu (E1)                                                                                                                                                         |
| 8   | H1 mehrfach                  | nicht gespeichert                                                      | Neu (E1)                                                                                                                                                         |
| 9   | Thin Content (< 200 Wörter)  | nicht gespeichert                                                      | Neu (E1)                                                                                                                                                         |
| 10  | Redirect-Kette (≥ 2 Hops)    | neuestes Ereignis, `jsonb_array_length(redirect_chain) >= 1`           | Ableitbar, V3                                                                                                                                                    |
| 11  | Redirect-Schleife            | neuestes Ereignis, `error_message = 'Too many redirects'`              | Ableitbar; ältere Ereignisse tragen die Meldung nicht (V13); wiederholte URLs in der Kette trennen Schleife von langer Kette                                     |
| 12  | Canonical-Konflikt           | `canonical_url` ≠ `url` nach Normalisierung, Ziel in `pages` nicht 2xx | Ableitbar, V2, V6. `canonical_url` ist absolut und normalisiert (`new URL().toString()`, `:99-102`), `pages.url` nicht zwingend, also vergleichend normalisieren |
| 13  | noindex                      | `meta_robots ~* 'noindex'`                                             | Teilweise: Header `X-Robots-Tag` fehlt (E2); V6                                                                                                                  |
| 14  | Serverfehler                 | `status_code` 500 bis 599                                              | Ableitbar, V1 (Weiterleitung auf eine 5xx-Seite bleibt unsichtbar)                                                                                               |
| 15  | Kaputte Seite                | 4xx, oder neuestes Ereignis ohne Status mit `error_message`            | Teilweise: Weiterleitung auf eine Fehlerseite fehlt ohne Endstatus (E3); V4, V14                                                                                 |

Ergebnis: 8 voll ableitbar (1 bis 4, 10, 11, 12, 14), 2 teilweise (13, 15), 5 brauchen neue Felder (5 bis 9).

## 7. Erweiterungen mit Aufwand

Vorschläge für C1b. Alle halten die Schichten ein (Worker → Service → Repository → DB). Die Aufwände sind Schätzungen in Personentagen (PT).

| Erweiterung | Inhalt                                                                                                                                             | PT   |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| E1          | `meta_description`, `h1_count`, `word_count`, `image_count` in `HtmlIndexSignals` (`:149-153`), beide Pfade, Spalten auf `pages`, Migration, Tests | 1,0  |
| E2          | `X-Robots-Tag` und `Content-Type` speichern (löst V5, V6 für den Header)                                                                           | 0,5  |
| E3          | Endstatus, Hop-Anzahl und Antwortzeit auf `page_state_events` (V1, V3)                                                                             | 0,5  |
| E4          | `ttfb` in `cwv_runs` (optional; `run_duration_ms` und `lighthouse_version` füllen)                                                                 | 0,25 |
| E5          | `/content`-Auswertung klären und korrigieren (V9, Abschnitt 5), dazu `rendering_mode` je Projekt auswerten                                         | 0,25 |

E3 erweitert eine komprimierte Hypertable um nullable Spalten. Nicht verifiziert gegen eine laufende Datenbank.

## 8. Abweichungen und Ergänzungen gegenüber der Spec

| Spec                                                           | Befund am Code                                                                                                                 |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| V1: „Status des ersten Hops (`:394`)“                          | Stimmt für Endantwort und Schleife; drei frühe Rückgaben weichen ab (V1).                                                      |
| `cwv_runs` „hat … `run_duration_ms`“                           | Spalte existiert, wird nie geschrieben; gleiches gilt für `lighthouse_version` (Abschnitt 2, V8).                              |
| V4: alte Werte bleiben bei technischem Fehler                  | Stimmt. Bei Status ohne Signale (Schleife, fehlende `Location`) werden die Werte dagegen auf `null` gesetzt (V12).             |
| V9: „eines von beiden ist falsch“                              | Richtung festgehalten: wahrscheinlich `rendering-detect.ts:123` (Abschnitt 5).                                                 |
| V10: „4 Stichproben, gewichtete Punkte, immer zuerst statisch“ | Bestätigt, dazu: kein Vergleich von Titel, Meta-Beschreibung, finaler URL; Auslöser nur Cron und Admin-Zeitplan (Abschnitt 3). |
| `pages` laut Spec 976-994                                      | Spalten stehen auf `:983-992`, die Tabelle endet bei `:1006` (mit Indizes).                                                    |

## 9. Quellen

- `server/db/schema.postgres.ts`: `pages` `:976-1006`, `page_state_events` `:1009-1026`, `cwv_runs` `:1065-1094`, `onpage_daily` `:1131-1165`, `page_snapshots` `:1219-1250`
- `server/db/migrations/postgres/0004_melted_unus.sql:44-54`
- `server/workers/processors/page-status-check.ts`: Extraktoren `:86-153`, Robots `:173-268`, statischer Abruf `:272-423`, dynamischer Abruf `:471-648`, Prozessor `:653-832`
- `server/workers/processors/rendering-detect.ts`: Abruf `:55-137`, Analyse `:160-226`, Bewertung `:253-302`, Prozessor `:307-427`
- `server/workers/processors/page-discovery.ts:322-585`
- `server/workers/processors/cwv-on-discovery.ts:139-152`, `server/workers/processors/cwv-scheduled.ts:163-176`
- `server/workers/lib/browserless.ts:164-196` (Payloads), `:260-330` (Lighthouse-Auswertung)
- `server/workers/lib/cron-scheduler.ts:11-31`, `:643-676`
- `server/services/pages/status-check.ts:31-70`, `server/services/cwv/scheduled.ts:21`, `server/services/scheduling/worker-task-schedules.ts:607`
- `server/repositories/page.repo.ts:91-101,230-255,445-461`
- `docs/architecture/decisions/ADR-007-adaptive-rendering-detection.md`
- Commits `4ae1134` (2026-05-29) und `ba3e6ec` (2026-07-28) für die Herkunft der beiden `/content`-Lesarten
