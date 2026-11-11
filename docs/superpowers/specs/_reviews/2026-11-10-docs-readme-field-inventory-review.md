# Review: README, Architektur-Doku, Repo-Hygiene und Feld-Inventur (D1a, F3, C1a)

**Reviewer:** unabhängig · **Datum:** 2026-11-10 · **Code-Stand geprüft:** Arbeitskopie unter
`/home/christian/.t3/worktrees/rankheld-aio/t3-0136a890` (Stand `068cdf2`) · **Spec:**
`docs/superpowers/specs/2026-11-10-docs-readme-field-inventory-design.md`

## Urteil

**FREIGABE MIT AUFLAGEN.**

Jede tragende Aussage der Spec habe ich am Code nachgeprüft; keine ist falsch. Die
neun `overview.md`-Korrekturen, die ADR-005-Analyse, die Compose-/`.env.example`-Befunde
(inklusive des `docker compose config`-Verhaltens), die Feld-Inventur und die 8/2/5-Einteilung
der Prüfungen stimmen. Die Besitzgrenze ist eingehalten, AGENTS.md wird nicht verletzt, die
Akzeptanzkriterien sind weitgehend objektiv. Es gibt **keine blockierenden Befunde**. Vor der
Umsetzung sind zwei kleine, konkrete Korrekturen einzuarbeiten (Auflagen A1, A2); der Rest sind
Verbesserungen ohne Gewicht.

## Blockierende Befunde

Keine.

## Auflagen (vor Abnahme einzuarbeiten, je klein)

**A1 — Akzeptanzkriterium 4 ist so wie formuliert nicht lauffähig.**
Fundstelle Spec: Abschnitt 6, Kriterium 4 („Jeder Dienst in `docker compose up` der README steht
in `docker compose config --services`"). Belegt am Code/Verhalten: `docker compose config`
interpoliert die **gesamte** Datei vor der Dienst-Auswahl. Ohne `SERVICE_PASSWORD_BROWSERLESS`,
`GOOGLE_CLIENT_ID` und `GOOGLE_CLIENT_SECRET` bricht auch `config --services` mit Exit 1 ab
(selbst von mir ausgeführt: `docker compose --env-file /dev/null config --quiet timescaledb` →
`error while interpolating services.app.environment.BROWSERLESS_TOKEN: required variable
SERVICE_PASSWORD_BROWSERLESS is missing a value`, Exit 1; die Datei hat keine `.env`). Das ist
genau der Befund, den die Spec in Abschnitt 2.1 selbst belegt — das Kriterium widerspricht ihm.
Korrektur: Kriterium 4 muss dieselben Platzhalter voranstellen wie der Schnellstart, z. B.
`SERVICE_PASSWORD_BROWSERLESS=x GOOGLE_CLIENT_ID=x GOOGLE_CLIENT_SECRET=x docker compose config --services`,
sonst ist es nicht wie geschrieben prüfbar.

**A2 — Ist-Zustand 2.1 nennt nur `GOOGLE_CLIENT_ID`, nicht `GOOGLE_CLIENT_SECRET`.**
Fundstelle Spec: Abschnitt 2.1, zweiter Aufzählungspunkt unter „scheitert heute an zwei Stellen".
Belegt am Code: `docker-compose.yml:93` (`GOOGLE_CLIENT_ID:?`) **und** `:94`
(`GOOGLE_CLIENT_SECRET:?`) tragen beide die `:?`-Prüfung; `.env.example:14,15` sind beide leer.
Der `config`-Lauf oben wirft für beide einen Fehler. Der Schnellstart in 3.1 setzt beide korrekt
(`GOOGLE_CLIENT_SECRET=unused`), also ist nur die Bestandsaufnahme unvollständig, nicht der Fix.
Korrektur: `GOOGLE_CLIENT_SECRET` in 2.1 mitnennen, damit Ist-Zustand und Lösung deckungsgleich
sind.

## Nicht blockierende Befunde

**N1 — ADR-005: „fünf Links" ist zu niedrig gezählt.**
Spec 2.3 schreibt „fünf Links zeigen auf die Datei, zwei davon in Specs". Tatsächlich referenzieren
`ADR-005` (ohne die ADR-Datei selbst und ohne diese Spec) **sechs** Dateien:
`docs/architecture/rollout.md`, `ADR-008`, `ADR-001`, `docs/architecture/overview.md` sowie die
beiden Specs `2026-05-28-caching-design.md` und `2026-05-28-realtime-events-design.md`
(`overview.md` verlinkt zweimal). Die Schlussfolgerung — **nicht umbenennen** — bleibt richtig und
sogar stärker. Nur die Zahl anpassen (z. B. „mindestens sechs Dateien, zwei davon Specs außerhalb
der Besitzgrenze").

**N2 — V9/`/content`: Richtung des Bugs kann die Notiz dem C1b-Implementierer abnehmen.**
Die Spec bleibt bewusst neutral („Eines von beiden ist falsch … Nicht verifiziert gegen ein
laufendes Browserless"). Das ist vertretbar. Meine unabhängige Prüfung der beiden Stellen und der
Browserless-Nutzung ergibt mit **hoher, aber nicht endgültiger Sicherheit** (kein Zugriff auf ein
laufendes Browserless), dass `rendering-detect.ts:123` die falsche Seite ist, nicht
`page-status-check.ts:503`. Begründung:

- Beide POSTen an **denselben** Endpunkt `/content` mit identischer Payload
  (`createBrowserlessContentPayload`, `createBrowserlessRequest("/content")`), lesen die Antwort
  aber unterschiedlich: `rendering-detect.ts:121-124` als JSON `{data:{html}}`,
  `page-status-check.ts:503` als `response.text()`. Höchstens eine Lesart kann stimmen.
- Der `/content`-REST-Endpunkt von Browserless liefert rohes HTML (`text/html`) im Body; die
  JSON-Hülle `{data:{…}}` gehört zu anderen Endpunkten. Damit ist `.text()` korrekt.
- `browserless.ts:260-271` dokumentiert exakt diese Fehlerklasse schon einmal: frühere Leser nahmen
  eine JSON-Form an, „die Browserless nicht zurückgibt", Folge waren 7000+ NULL-`cwv_runs`. Das
  `/content`-JSON in `rendering-detect.ts` passt in dasselbe Muster und ist der ältere, unkorrigierte
  Pfad; der `/content`-Text-Pfad in `page-status-check.ts` trägt einen frischen, begründeten
  Kommentar (589-594) als Fehlerbehebung.
- Folge, falls so: Ist Browserless konfiguriert, wirft `response.json()` auf rohem HTML, `analyzeUrl`
  fängt und liefert `null`, `signals` bleibt leer, `detectRenderingMode([])` gibt `auto` zurück
  (`rendering-detect.ts:257-259`). Das deckt sich mit der V9-Aussage „bliebe jedes Projekt auf auto".
  Empfehlung: diese Richtung samt Begründung in der Inventur-Notiz (Abschnitt E5) als „wahrscheinlich"
  festhalten, ohne sie als verifiziert auszugeben. Spart C1b eine Sackgasse.

**N3 — F3: `docker-ci.yml:50` ist nicht hart `ghcr.io/czepter`, sondern `ghcr.io/${{ github.repository }}`.**
Spec 2.4 nennt „CI-Push (`docker-ci.yml:50`)" als `ghcr.io/czepter/...`. Die Zeile lautet real
`images: ghcr.io/${{ github.repository }}` und löst für das Repo `czepter/rankheld-aio` zu genau
diesem Wert auf. Inhaltlich richtig (die Namensraum-Inkonsistenz `rankheld` in
`prod`/`ci` vs. `czepter` in `coolify`/`compose` besteht — `docker-compose.prod.yml:43`
`ghcr.io/rankheld`, `docker-compose.coolify.yml:49,98` `ghcr.io/czepter`,
`docker-compose.yml:71,117` `ghcr.io/czepter`), nur die Formulierung „hart" täuscht. Da F3 hier
ohnehin „Lassen, Folge-Ticket" beschließt, nur kosmetisch.

**N4 — `.env.prod-deployed` / Secrets: Handhabung der Spec ist korrekt.**
Abschnitt 7 meldet die getrackten Dateien, kopiert keine Werte und fasst sie nicht an — genau die
vom Auftraggeber vorgegebene Behandlung. Kein Handlungsbedarf für die Umsetzung; ich gebe hier
keine Werte aus, nur die bereits in der Spec genannten Schlüsselnamen.

## Was ich geprüft habe und wie

Alles gegen die Arbeitskopie, nur lesend. Nichts gestartet außer `docker compose config` (parst,
startet nichts; vom Auftrag ausdrücklich erlaubt). Keine DB-Verbindung.

- **Neun `overview.md`-Korrekturen — vollständig geprüft, alle zutreffend:**
  - Z. 15 „planned … MCP" vs. ausgeliefert (`server/api/mcp/` existiert). Korrektur berechtigt.
  - Z. 23 „on all 2xx pages" vs. monatlich 5 Seiten (`MONTHLY_CWV_CRON="0 3 1 * *"` in
    `cron-scheduler.ts`, `SAMPLE_SIZE = 5` in `services/cwv/scheduled.ts`) plus je Discovery ein Job
    je URL bei `cwvEnabled` (`page-discovery.ts` ~575, bestätigt). Richtig.
  - Z. 31-32 „Dataforseo/SERP out of scope" vs. ausgeliefert (Migration `0024`, SERP-Worker/Seiten).
    Richtig.
  - Z. 33 Multi-tenant-RBAC bleibt out of scope — stimmt (`schema.postgres.ts`: nur `role`,
    `projects.userId`, keine Team-Tabellen). Richtig „Bleibt".
  - Z. 34 2FA — kein 2FA im Code; Verweis entfällt. Plausibel.
  - Z. 84-92 „5 Dienste, `postgres`, pg16" vs. real **6** Dienste inkl. `mailpit`, Dienst `worker`,
    `timescaledb`, `timescale/timescaledb:latest-pg18` (`docker-compose.yml:17-18,116`). Richtig.
  - Z. 98 T1-Beispiele: `serp_rankings` ist Hypertable — belegt `0024_serp_rank_tracker.sql:80`
    (`create_hypertable('serp_rankings', 'date', …)`). Ergänzung berechtigt.
  - Z. 152 „Browserless down → Job-Retry" vs. statischer Abruf bleibt
    (`page-status-check.ts:715-737`: ist Browserless nicht konfiguriert oder wirft es, bleibt das
    statische Ergebnis). Richtig.
  - Z. 155 `docker-compose.test.yml` fehlt; CI nutzt Service-Container
    (`.github/workflows/test.yml` ~165 `services: postgres: timescale/timescaledb:latest-pg18`,
    ~189 `redis`). Keine `docker-compose.test.yml` im Repo. Richtig.
- **ADR-005:** Überschrift Zeile 1 lautet bereits „Redis serves **four** roles"; „triple" nur im
  Dateinamen und Statuszeile 5 („Originally framed as triple role … expanded"). Der Plan-Punkt
  „Titel korrigieren" ist damit gegenstandslos — die Spec hat recht. Umbenennungs-Verzicht sinnvoll
  (siehe N1 zur Zählung).
- **Compose / `.env.example`:** `SERVICE_PASSWORD_BROWSERLESS` fehlt in `.env.example` (0 Treffer);
  `GOOGLE_CLIENT_ID=`/`GOOGLE_CLIENT_SECRET=` leer (`:14,15`); `:?`-Prüfungen in
  `docker-compose.yml:58,92,93,94,136,137,138`; keine Ports an `timescaledb`/`redis`/`browserless`;
  `.env.example:4,5,32` zeigen auf `localhost`. `docker compose config --quiet timescaledb` von mir
  ausgeführt → Exit 1 mit genau den erwarteten Interpolationsfehlern. Alles bestätigt.
- **Fehlende, aber genutzte Variablen (3.1 Schritt 5):** `AGENT_DATABASE_URL`
  (`scripts/db-create-agent-role.mjs`, `AGENTS.md`), `SERP_MEASUREMENT_MAX_RETRIES`
  (`services/serp/measurement.ts`, `constants.ts`), `PROD_SSH_HOST` (`scripts/prod-export.mjs`),
  `SERP_RAW_BASE` (`server/infra/serp-raw-storage.ts`, `env.ts`) — alle im Code vorhanden, alle 0×
  in `.env.example`. Richtig.
- **Weitere Ist-Zustand-Belege:** `BETTER_AUTH_SECRET` nur Server-Pflicht
  (`env.ts` `ENTRY_POINT_REQUIREMENTS = { server: ["BETTER_AUTH_SECRET"], worker: [] }`);
  E-Mail-Verifikation in dev aus (`auth.ts:36-38`); erster Nutzer Admin (`auth.ts:6-7` +
  `promoteFirstUserToAdmin`); `dotenv` in `server/db/index.ts:3` und `vitest.config.ts:2`;
  `TEST_DATABASE_URL` in `global-setup.ts`; Migrationen beim Start (`Dockerfile` CMD
  `pnpm run db:migrate && …`). Alle bestätigt.
- **Feld-Inventur (schema.postgres.ts):** `pages` (976-1006) mit `title`, `status_code`,
  `canonical_url`, `meta_robots`, `robots_blocked`, `rendering_mode`, `last_status_check_at`;
  `page_state_events` (1009-1026) mit `status_code`, `redirect_chain`, `final_url`, `canonical_url`,
  `meta_robots`, `robots_blocked`, `error_message`, **kein** Titel; `page_snapshots` (1219-1250):
  GSC-Werte, `status_code`, `avg_cwv_score`; `cwv_runs` (1065-1102): Web Vitals, vier
  Lighthouse-Scores, `run_duration_ms` (plus `raw_json_url`, `ttfb` fehlt als Spalte);
  `onpage_daily` (1131-1165): nur Projektsummen. Deckungsgleich mit 2.5.
- **Extraktion:** Der Check liest per Regex genau drei Werte — Titel (`extractTitle`), erstes
  Canonical (`extractCanonicalHref`, `return` beim ersten Treffer), erster nicht leerer
  `robots`/`googlebot`-Meta (`extractMetaRobotsContent`). Meta-Description, H1, Wortzahl,
  Bildanzahl, Antwortzeit: nirgends. Bestätigt.
- **Vorbehalte V1-V10 — stichprobenartig geprüft, tragfähig:** V1 erster Hop
  (`checkedUrlStatusCode ??= statusCode`, Rückgabe `:394`); **V3 bestätigt die vom Auftrag eigens
  gestellte Frage**: `redirect_chain = redirectTargets.slice(0, -1)` (`:396`), ein **einzelner**
  Redirect ⇒ `redirectTargets=[Ziel]` ⇒ `slice(0,-1) = []`, Hop-Anzahl wird nirgends gespeichert
  (`recordPageStatusEvent` übergibt `redirectCount` nicht, Tabelle hat keine Spalte) — **wahr**; V4
  alte Werte bleiben bei `statusCode===null` (`:755-763`); V5 Nicht-HTML ⇒ `title=null` (`:159-162`),
  kein `Content-Type` gespeichert; V8 `ttfb` geparst (`browserless.ts:318`) aber keine Spalte,
  `raw_json_url` wird **nirgends** geschrieben (grep: 0 Schreibzugriffe außerhalb Schema/Migration),
  Lighthouse läuft voll (`browserless.ts:185` `extends: "lighthouse:default"`), nur Aggregat-Score
  gespeichert; V9 `auto`→`dynamic` (`services/pages/status-check.ts:50-54`); V10 ADR-007 Zeile 22
  nennt „≥3/5-Regel", Code nutzt 4 Stichproben (`sampleProjectUrls(projectId, 4)`) und gewichtete
  Punkte (`detectRenderingMode`), ruft immer zuerst statisch ab, Suspicion-Hochstufung (ADR-007
  Z. 43) im Code nicht vorhanden (grep leer). Alles belegt.
- **8 voll / 2 teilweise / 5 neu:** Die 15 Zeilen der Prüfmatrix durchgezählt — Ableitbar:
  #1,2,3,4,10,11,12,14 (8); Teilweise: #13 (noindex, Header via E2), #15 (kaputte Seite, E3) (2);
  Neu/E1: #5,6,7,8,9 (5). Intern konsistent und mit den Vorbehalten korrekt verknüpft (z. B. #10
  `jsonb_array_length(redirect_chain) >= 1` fängt ≥2 Hops, passt zu V3; #11 `error_message = 'Too
many redirects'` exakt der String aus `page-status-check.ts:421`).
- **Bug-Prüfung (Auftrag 2):** Beide Stellen gelesen, Browserless-Helfer und beide Aufrufpfade
  geprüft. Ergebnis in N2. Browserless **nicht** aufgerufen.
- **README-Entwurf:** Alle genannten `pnpm`-Befehle existieren in `package.json`
  (`db:migrate`, `dev:all`, `test:unit`, `db:test:reset`, `test:integration(:batched)`, `db:dump`,
  `prod:export`, `prod:import`, `db:generate`); `node .output/server/workers/index.mjs` deckt sich
  mit `build:worker`-Outfile; Health-Routen `/api/health/live`, `/api/health/worker` existieren
  (`server/api/health/live.get.ts`, `worker.get.ts`), `/admin/workers` existiert
  (`app/pages/admin/workers.vue`); Cron-Tabelle `cron-scheduler.ts:11-31` vorhanden; „Prüfen wie
  CI: `npx eslint .`, `npx tsc --noEmit`" deckt sich mit `test.yml:267,270`; Warnung „`pnpm lint`
  schreibt in Dateien" stimmt (`lint` = `eslint . --fix && prettier --write`). Kein Marketington
  im Entwurf. Sprachwahl Englisch ist begründet (verlinkte Ziele — ADRs, `docs/architecture/`,
  `.env.example` — sind englisch; Repo privat, GitHub-Argument allein trägt nicht) und
  nachvollziehbar.
- **F3-Hygiene:** `package.json`-Name `nuxt-4-shadcn-boilerplate` (Z. 2), `pnpm-lock.yaml` enthält
  den Namen **nicht** (0 Treffer) — Umbenennung risikoarm. Übrige „Lassen"-Entscheidungen plausibel.
- **Besitzgrenze/AGENTS.md:** Berührte Dateien (`README.md`, `docs/architecture/overview.md`,
  `package.json` nur Feld `name`, neue Notiz unter `docs/superpowers/notes/`) liegen vollständig in
  der zugewiesenen Grenze. Kein App-/Server-/Compose-Code wird geändert; der Override-Block ist
  reine README-Dokumentation einer **nicht** eingecheckten Datei. Keine DB-Verbindung, kein
  Container-Start durch die Umsetzung.

## Was ich nicht prüfen konnte

- **`/content`-Rückgabeformat gegen ein laufendes Browserless** (N2) — kein Zugriff, laut Auftrag
  verboten. Urteil daher aus Code-Indizien, hohe aber nicht endgültige Sicherheit.
- **Der Schnellstart Ende-zu-Ende auf frischem Klon in < 30 min** (Akzeptanzkriterium 10) — setzt
  Container-Starts voraus, hier untersagt. Die Spec kennzeichnet das selbst als manuell/„nicht
  verifiziert"; der Override-Mechanismus und die zusammengeführten Ports sind
  konstruktiv schlüssig, aber ungelaufen.
- **Gültigkeit/Form der Werte in `.env.prod-deployed`** — bewusst nicht gelesen; separate
  Behandlung durch den Auftraggeber.
- **Monatlicher CWV-/Rollup-Lauf im echten Betrieb** — nur statisch über Cron-Konstanten und
  `SAMPLE_SIZE` bestätigt, nicht zur Laufzeit.
