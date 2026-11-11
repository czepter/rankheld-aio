# README, Architektur-Doku, Repo-Hygiene und Feld-Inventur (D1a, F3, C1a)

**Datum:** 2026-11-10, **Code-Stand:** `068cdf2`

## 1. Ziel und Nicht-Ziele

Die README beschreibt Rankheld statt der Boilerplate, und ein neuer Entwickler kommt mit ihr zur laufenden App. `overview.md` stimmt wieder mit dem Code überein. `package.json` heißt `rankheld`. Eine neue Notiz hält fest, welche Seitenfelder es gibt und welche Prüfungen sich daraus ableiten lassen.

Nicht-Ziele: kein App-, Server- oder Compose-Code, keine Migration, keine Prüfung selbst (das ist C1b).

## 2. Ist-Zustand

### 2.1 README und Schnellstart

- `README.md:1` trägt den Boilerplate-Titel. Brauchbar bleiben der Abschnitt zu `prod:export`/`prod:import` und der Absatz zu den Schichten.
- Veraltet sind Node 20+/pnpm 9+ (real: `package.json:5,7`, Node `>=22.18.0`, pnpm `10.34.5`), der Dienstname `postgres` (real: `timescaledb`) und `export APP_IMAGE` (`docker-compose.prod.yml` kennt die Variable nicht, das Image steht fest in Zeile 43).
- **Der Schnellstart scheitert heute an zwei Stellen.** Ich habe beide mit `docker compose config` geprüft, das parst nur und startet nichts.
  - Compose löst die ganze Datei auf, auch wenn man nur einen Dienst nennt. Ohne `SERVICE_PASSWORD_BROWSERLESS` endet schon `config --quiet timescaledb` mit Exit 1. Die Variable fehlt in `.env.example`. `GOOGLE_CLIENT_ID=` und `GOOGLE_CLIENT_SECRET=` (beide leer, `.env.example:14,15`) scheitern an derselben `:?`-Prüfung (`docker-compose.yml:93,94`, im Dienst `worker` ebenso). Eine leere Variable in der Env-Datei genügt nicht, die Werte müssen in der Umgebung des Compose-Aufrufs stehen (nachgeprüft mit `--env-file .env.example`).
  - `timescaledb`, `redis` und `browserless` veröffentlichen keine Ports (`docker-compose.yml:17-68`), `.env.example:4,5,32` zeigt aber auf `localhost`.
- `.env` lädt der Worker über den `dotenv`-Import in `server/db/index.ts`. Pflicht sind `DATABASE_URL`, `REDIS_URL`, `BETTER_AUTH_URL`, beim Nitro-Server zusätzlich `BETTER_AUTH_SECRET` (`server/infra/env.ts:226`).
- E-Mail-Bestätigung ist in der Entwicklung aus (`server/utils/auth.ts:36-38`). Der erste Nutzer wird Admin (`auth.ts:6-7`).
- Tests lesen `TEST_DATABASE_URL` aus `.env` (`vitest.config.ts:2`, `server/test/global-setup.ts:19`). In `server/test/` lädt nichts eine `.env.test`.
- Das App-Image führt Migrationen beim Start aus (`Dockerfile:72`).
- Nicht verifiziert: der komplette Schnellstart im Lauf, denn Container dürfen hier nicht starten.

### 2.2 `docs/architecture/overview.md`

| Zeile | Behauptung                                | Befund am Code                                                                                                                                                                                | Änderung                                                 |
| ----- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| 15    | MCP „planned“                             | Ausgeliefert: `server/api/mcp/`, `server/utils/mcp/tools/`, `server/utils/mcp/admin/tools/`                                                                                                   | Auf `mcp-runbook.md` und `mcp-client-setup.md` verweisen |
| 23    | Lighthouse auf allen 2xx-Seiten           | Monatlich 5 Seiten je Projekt (`server/services/cwv/scheduled.ts:21`), dazu je Discovery-Lauf ein Job je URL bei `cwvEnabled` (`page-discovery.ts:575`). Der Prozessor filtert nicht nach 2xx | Satz korrigieren                                         |
| 31-32 | DataForSEO und SERP außerhalb des Umfangs | Falsch: `serp-enqueue.ts`, `serp-reconcile.ts`, `server/workers/lib/serp/`, Seiten unter `serp-tracking/`                                                                                     | Nach „In scope“ verschieben                              |
| 33    | Multi-Tenant-RBAC außerhalb               | **Stimmt weiter:** nur `role: user\|admin` (`schema.postgres.ts:28`), Projekte gehören einem `userId` (`:174`), keine Team-Tabellen                                                           | Bleibt                                                   |
| 34    | 2FA „per existing README“                 | Kein 2FA im Schema oder in `auth.ts`, aber die README ändert sich                                                                                                                             | Bleibt, Verweis entfällt                                 |
| 84-92 | 5 Dienste, `workers`, `postgres`, pg16    | `docker-compose.yml`: `worker`, `timescaledb`, `latest-pg18`, 6 Dienste mit Mailpit                                                                                                           | Namen und Image korrigieren                              |
| 98    | T1-Beispiele                              | `serp_rankings` ist Hypertable (Migration `0024:80`)                                                                                                                                          | Ergänzen                                                 |
| 152   | Browserless down: Job-Retry               | Statischer Abruf bleibt erhalten (`page-status-check.ts:715-737`)                                                                                                                             | Korrigieren                                              |
| 155   | `docker-compose.test.yml`                 | Datei fehlt. CI nutzt Service-Container (`test.yml:165,189`)                                                                                                                                  | Korrigieren                                              |

Dazu kommen eine Zeile „SERP rank tracking, braucht DataForSEO-Zugang“ in der Capability-Matrix und ein kurzer Abschnitt „Shipped since the original plan“ mit SERP-Tracking, Wettbewerbern, Annotationen, Keyword- und Seitengruppen, MCP und `onpage_daily`.

### 2.3 ADR-005

Überschrift (Zeile 1) und Text nennen durchgehend vier Rollen. „Triple“ steht nur im Dateinamen und in der Statuszeile, die die Herkunft erklärt (Zeile 5). Der Punkt „Titel korrigieren“ aus dem Plan ist damit gegenstandslos. Ich empfehle **keine Umbenennung**: mindestens sechs Dateien verlinken sie (`rollout.md`, ADR-001, ADR-008, `overview.md` zweimal, dazu die Specs `2026-05-28-caching-design.md` und `2026-05-28-realtime-events-design.md` außerhalb der Besitzgrenze), und ADR-Dateinamen sind stabile Kennungen.

### 2.4 Boilerplate-Reste und Hygiene (F3)

| Fund                                                                                                                                                                                                                                                                                                   | Entscheidung                       | Grund                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `package.json:2`                                                                                                                                                                                                                                                                                       | **Ändern** auf `rankheld`          | Nichts liest das Feld, `pnpm-lock.yaml` enthält den Namen nicht                                        |
| `README.md`                                                                                                                                                                                                                                                                                            | **Ändern**                         | D1a                                                                                                    |
| `LICENSE` „Copyright (c) 2026 yusufalitangoz“                                                                                                                                                                                                                                                          | Lassen                             | MIT verlangt den Erhalt des Hinweises                                                                  |
| `docs/AUTH.md`, `docs/email-verification-honest-send.md`                                                                                                                                                                                                                                               | Lassen                             | Außerhalb der Besitzgrenze. Beide sind bewusst portable Notizen, die Aussage „boilerplate-wide“ stimmt |
| Kommentare `server/emails/templates/layout.ts:4`, `server/db/run-migrations.ts:4`                                                                                                                                                                                                                      | Lassen                             | „boilerplate“ als Gattungswort                                                                         |
| `screenshots/audit-*/report.json`                                                                                                                                                                                                                                                                      | Lassen                             | Historische Artefakte                                                                                  |
| `app/pages/about.vue` (leere `<section>`, verlinkt in `app/stores/link-groups.ts:9`)                                                                                                                                                                                                                   | Lassen, Folge-Ticket               | App-Code                                                                                               |
| Docker-Labels                                                                                                                                                                                                                                                                                          | Nichts zu tun                      | `Dockerfile` hat kein `LABEL`                                                                          |
| Compose ohne `name:`; `ghcr.io/rankheld/...` in `prod`/`ci` (`docker-compose.prod.yml:43,106`, `docker-compose.ci.yml:45,78`), `ghcr.io/czepter/...` in `coolify` und `docker-compose.yml:71,117`; der CI-Push (`docker-ci.yml:50`) nutzt `ghcr.io/${{ github.repository }}`, nicht einen festen Namen | Lassen, Folge-Ticket               | Compose gehört nicht zur Besitzgrenze                                                                  |
| `.env.test.example`                                                                                                                                                                                                                                                                                    | Lassen, in der README nicht nennen | Liegt außerhalb, wird nicht gelesen                                                                    |
| **`.env.prod-deployed` im Git**, dazu `.tmp-cookie.txt`, `.tmp-sign.mjs`                                                                                                                                                                                                                               | **Melden, nicht anfassen**         | Siehe Abschnitt 7                                                                                      |

### 2.5 Seitenfelder und Seiten-Check

Gespeichert wird: `pages` (`schema.postgres.ts:976-994`) mit `title`, `status_code`, `canonical_url`, `meta_robots`, `robots_blocked`, `rendering_mode`, `last_status_check_at`. `page_state_events` (`:1009-1026`) hat `status_code`, `redirect_chain`, `final_url`, `canonical_url`, `meta_robots`, `robots_blocked`, `error_message`, aber keinen Titel. `page_snapshots` (`:1219-1239`) hat GSC-Werte, Status und `avg_cwv_score`. `cwv_runs` (`:1065-1093`) hat Web Vitals, vier Lighthouse-Scores und `run_duration_ms`. `onpage_daily` (`:1131-1153`) hat nur Projektsummen.

Der Check liest per Regex genau drei Werte aus dem HTML: Titel, erstes Canonical, ersten nicht leeren `robots`/`googlebot`-Meta-Tag (`page-status-check.ts:86-147`). **Meta-Beschreibung, H1, Wortzahl, Bildanzahl, Antwortzeit gibt es nirgends.** Vorbehalte, die jede spätere Prüfung kennen muss:

- V1: `status_code` ist der des **ersten** Hops (`:394`). Ein 301 auf eine 404 steht als 301 in der Tabelle, der Endstatus geht verloren.
- V2: Titel, Canonical und Robots stammen von der **Endantwort** (`:392`). Eine weiterleitende Seite trägt die Werte ihres Ziels.
- V3: `redirect_chain` lässt das letzte Ziel weg (`:396`). Ein Hop ergibt `[]` und ist nur über `final_url` erkennbar, die Hop-Anzahl speichert niemand.
- V4: Bei technischem Fehler bleiben die alten Werte in `pages` stehen (`:755-766`). Den aktuellen Ausfall zeigt nur das neueste Event.
- V5: Nicht-HTML liefert `title = null` (`:159-162`), `Content-Type` wird nicht gespeichert. Ein PDF sähe aus wie „Titel fehlt“.
- V6: `X-Robots-Tag` liest der Check nicht, mehrere Canonicals erkennt er nicht.
- V7: Geprüft wird nur, was der tägliche Discovery-Lauf noch findet (`page-discovery.ts:505,565`). Verschwundene URLs veralten.
- V8: `ttfb` wird geparst (`browserless.ts:318`) und verworfen, `raw_json_url` schreibt niemand. Die Lighthouse-SEO-Audits laufen (`browserless.ts:185`), ihre Einzelergebnisse gehen verloren. Sie taugen wegen der Teilabdeckung ohnehin nicht als Hauptquelle.
- V9: `auto` wird immer als `dynamic` behandelt (`server/services/pages/status-check.ts:50-54`). `rendering-detect.ts:123` erwartet von `/content` JSON, `page-status-check.ts:503` liest vom selben Endpunkt Text. Eines von beiden ist falsch, und zwar **wahrscheinlich** `rendering-detect.ts:123` (erwartet JSON `data.html`), während `page-status-check.ts:503` (`.text()`) vermutlich stimmt, weil Browserless `/content` rohes HTML liefert. Hohe, nicht endgültige Sicherheit, ohne Browserless-Aufruf gewonnen (Begründung in der Notiz, Abschnitt 3). Scheitert die Erkennung, bliebe jedes Projekt auf `auto`.
- V10: ADR-007 weicht vom Code ab. Der Code nimmt 4 Stichproben und gewichtete Punkte statt der ≥3/5-Regel, ruft immer zuerst statisch ab, und die Suspicion-Hochstufung fehlt.

## 3. Entwurf

### 3.1 README.md (Englisch)

Englisch, weil alles, worauf sie verlinkt, englisch ist: ADRs, `docs/architecture/`, Code-Kommentare, `.env.example`. Das Repo ist privat (`gh repo view`), das GitHub-Argument allein trägt also nicht. Deutsch bleiben die internen Specs. Keine Marketingsprache, keine Adjektive ohne Messwert.

Gliederung:

1. **What is Rankheld.** Drei Sätze: selbst gehostetes SEO-Tool, das GSC archiviert, Rankings über DataForSEO misst und Seiten prüft.
2. **Features.** Nur Vorhandenes, nach Bereich: Search Console, OnPage (Discovery, Status-Check, Sitemaps, Seitengruppen, Lighthouse), SERP-Tracking (Keywords, Wettbewerber, Suchvolumen, Alert- und Wochenmails), Annotationen, MCP (Nutzer- und Admin-Tools mit OAuth), Admin. Darunter „Not included“: kein Site-Crawler, kein Issue-Katalog, keine Teams, kein 2FA.
3. **Architecture.** Höchstens 10 Zeilen, Prozesse (Nuxt, Worker), Speicher (TimescaleDB, Redis), Browserless, Schichten, Link auf `overview.md`.
4. **Quick start.** Exakt so, mit Hinweis auf `localhost` statt `127.0.0.1` wegen `BETTER_AUTH_URL`:

```bash
corepack enable && pnpm install
cp .env.example .env     # set BETTER_AUTH_SECRET, e.g. openssl rand -base64 32
# docker-compose.override.yml (do not commit):
#   services: { timescaledb: { ports: ["5432:5432"] },
#               redis: { ports: ["6379:6379"] }, browserless: { ports: ["3000:3000"] } }
SERVICE_PASSWORD_BROWSERLESS=changeme-local-dev GOOGLE_CLIENT_ID=unused GOOGLE_CLIENT_SECRET=unused \
  docker compose up -d mailpit timescaledb redis browserless
pnpm db:migrate
pnpm dev:all             # http://localhost:9999, then /register; first user is admin
```

Die Platzhalter stehen nur vor dem Compose-Aufruf, damit die App sie nicht für echte GSC-Daten hält. `SERVICE_PASSWORD_BROWSERLESS` muss zu `BROWSERLESS_TOKEN` passen. In der README steht die Override-Datei als echter YAML-Block. Die zusammengeführten Ports habe ich mit `docker compose config` bestätigt.

5. **Configuration.** Tabelle nach Gruppen aus `.env.example` und `server/infra/env.ts`: Pflicht, GSC (Link `docs/google-gsc-setup.md`), DataForSEO, Browserless, MCP, Mail, Logging. Zusätzlich fünf Variablen, die in `.env.example` fehlen: `SERVICE_PASSWORD_BROWSERLESS` (nur Compose), `AGENT_DATABASE_URL`, `SERP_RAW_BASE`, `SERP_MEASUREMENT_MAX_RETRIES`, `PROD_SSH_HOST`.
6. **Operations.** Worker als eigener Prozess (`node .output/server/workers/index.mjs`), Cron-Tabelle aus `cron-scheduler.ts:11-31`, Health-Routen `/api/health/live` und `/api/health/worker`, `/admin/workers`, Migrationen beim Start, `docker-compose.coolify.yml` als Deployment-Vorlage, `pnpm db:dump`, `prod:export`/`prod:import` samt Warnung vor echten, bezahlten SERP-Tasks.
7. **Testing.** `pnpm test:unit`. Integration: `TEST_DATABASE_URL` in `.env`, `pnpm db:test:reset`, `pnpm test:integration` oder `:batched`. Prüfen wie CI: `npx eslint .`, `npx tsc --noEmit`. Warnung: `pnpm lint` schreibt in Dateien.
8. **Contributing.** Basis-Branch `dev`, Verweise auf `AGENTS.md`, Datenbankregeln (nie `DATABASE_URL` für Automatisierung), Schichtregeln, ADR-009, `pnpm db:generate`, i18n-Paritätstest.
9. **License.** MIT.

### 3.2 Übrige Änderungen

`overview.md` nach Tabelle 2.2. In `package.json` nur Zeile 2. ADR-005 bleibt unverändert.

### 3.3 `docs/superpowers/notes/2026-11-10-onpage-page-fields-inventory.md`

Der Implementierer erstellt das Dokument aus dem Code und prüft jede Angabe aus diesem Spec nach. Gliederung:

1. **Zweck und Stand** (Commit, Methode, keine DB-Abfrage).
2. **Feldmatrix.** Zeilen: Titel, Meta-Beschreibung, H1-Anzahl, Wortzahl, Canonical, Meta-Robots, `X-Robots-Tag`, robots.txt, Statuscode erster Hop, Endstatus, Redirect-Kette, finale URL, Content-Type, Antwortzeit, TTFB, Bildanzahl. Spalten: je Tabelle, Extraktionsort mit Zeile, Historie ja/nein.
3. **Extraktion.** Statischer und dynamischer Pfad, ADR-007 gegen Code (V9, V10).
4. **Vorbehalte V1 bis V10.**
5. **Prüfmatrix** (Soll-Inhalt unten, Schwellen sind Vorschläge für C1b).
6. **Erweiterungen mit Aufwand.**
7. **Quellen** (Dateien und Zeilen).

| #   | Prüfung                      | Quelle                                                                 | Status                                                                                                            |
| --- | ---------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| 1   | Titel fehlt                  | `pages.title IS NULL`, nur 2xx                                         | Ableitbar, V5                                                                                                     |
| 2   | Titel doppelt                | Gruppierung je Projekt, nur 2xx                                        | Ableitbar, V2                                                                                                     |
| 3   | Titel zu lang (> 60 Zeichen) | `length(title)`                                                        | Ableitbar                                                                                                         |
| 4   | Titel zu kurz (< 30 Zeichen) | `length(title)`                                                        | Ableitbar                                                                                                         |
| 5   | Meta fehlt                   | fehlt                                                                  | E1                                                                                                                |
| 6   | Meta doppelt                 | fehlt                                                                  | E1                                                                                                                |
| 7   | H1 fehlt                     | fehlt                                                                  | E1                                                                                                                |
| 8   | H1 mehrfach                  | fehlt                                                                  | E1                                                                                                                |
| 9   | Thin Content (< 200 Wörter)  | fehlt                                                                  | E1                                                                                                                |
| 10  | Redirect-Kette (≥ 2 Hops)    | Neuestes Event, `jsonb_array_length(redirect_chain) >= 1`              | Ableitbar, V3                                                                                                     |
| 11  | Redirect-Schleife            | `error_message = 'Too many redirects'`                                 | Ableitbar, wiederholte URLs trennen Schleife und lange Kette. Ältere Events tragen die Meldung nicht (`:776-782`) |
| 12  | Canonical-Konflikt           | `canonical_url` ≠ `url` nach Normalisierung, Ziel in `pages` nicht 2xx | Ableitbar, V2                                                                                                     |
| 13  | noindex                      | `meta_robots ~* 'noindex'`                                             | Teilweise, E2 für Header                                                                                          |
| 14  | Serverfehler                 | `status_code` 500 bis 599                                              | Ableitbar, V1                                                                                                     |
| 15  | Kaputte Seite                | 4xx, oder neuestes Event ohne Status mit `error_message`               | Teilweise, E3 für Weiterleitung auf Fehlerseite                                                                   |

Ergebnis: 8 voll, 2 teilweise, 5 brauchen neue Felder. Aufwand der Erweiterungen:

| Erweiterung | Inhalt                                                                                                                                | PT   |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| E1          | `meta_description`, `h1_count`, `word_count`, `image_count` in `HtmlIndexSignals`, beide Pfade, Spalten auf `pages`, Migration, Tests | 1,0  |
| E2          | `X-Robots-Tag` und `Content-Type` speichern (löst V5, V6)                                                                             | 0,5  |
| E3          | Endstatus, Hop-Anzahl, Antwortzeit auf `page_state_events`                                                                            | 0,5  |
| E4          | `ttfb` in `cwv_runs` (optional)                                                                                                       | 0,25 |
| E5          | `/content`-Auswertung klären und korrigieren (V9)                                                                                     | 0,25 |

E3 erweitert eine komprimierte Hypertable um nullable Spalten. Nicht verifiziert gegen eine laufende Datenbank.

Schichtentreue: Diese Änderung enthält keinen Server-Code. E1 bis E5 sind Vorschläge für C1b und halten die Schichten ein (Worker, Service, Repository).

## 4. Texte und i18n

Keine UI-Texte, keine Locale-Änderung.

## 5. Tests

Keine neuen automatisierten Tests, kein Test liest README oder `overview.md` (per Grep geprüft). Ausführen: `npx prettier --check` auf die geänderten Markdown-Dateien und `pnpm test:unit` nach der `package.json`-Änderung. Integrationstests sind nicht nötig. Nur manuell prüfbar: der Schnellstart auf einem frischen Klon, durch den Nutzer.

## 6. Akzeptanzkriterien

1. `node -p "require('./package.json').name"` gibt `rankheld` aus, `git diff package.json` zeigt genau eine geänderte Zeile.
2. `grep -ic boilerplate README.md` ergibt 0.
3. Jeder `pnpm <name>`-Aufruf in der README ist ein Skript in `package.json` oder ein pnpm-Befehl.
4. Jeder Dienst in `docker compose up` der README steht in der Ausgabe von `SERVICE_PASSWORD_BROWSERLESS=x GOOGLE_CLIENT_ID=x GOOGLE_CLIENT_SECRET=x docker compose config --services` (ohne die Platzhalter bricht die Interpolation mit Exit 1 ab). Die Ports des Override-Blocks prüft `… docker compose -f docker-compose.yml -f <override> config`.
5. Jede Variable der README-Tabelle steht in `.env.example`, `server/infra/env.ts`, einer Compose-Datei oder ist als Skript-Variable belegt.
6. Die README enthält `AGENTS.md`, `DATABASE_URL`-Warnung und den Override-Block.
7. `overview.md` enthält alle Änderungen aus 2.2, „Dataforseo“ steht nicht mehr unter „Out of scope“, „Multi-tenant RBAC“ schon.
8. Die Notiz existiert mit den Abschnitten aus 3.3 und mindestens 12 Prüfungen, jede mit Quelle und Status.
9. `git diff --name-only` nennt nur Dateien aus Abschnitt 8.
10. Manuell, durch den Nutzer: Start auf frischem Klon in unter 30 Minuten.

## 7. Risiken, offene Fragen, Nicht-Umgesetztes

- **Geheimnisse im Git.** `.env.prod-deployed` ist seit Juni 2026 getrackt und hat nicht leere Werte für `POSTGRES_PASSWORD`, `DATABASE_URL`, `BETTER_AUTH_SECRET`, `OG_IMAGE_SECRET`, `BROWSERLESS_TOKEN`, `BROWSERLESS_API_KEY`, `NUXT_SMTP_PASS`. Geprüft habe ich nur Länge und Form, die Werte nicht gelesen. Keiner sieht wie ein Platzhalter aus, ob sie noch gültig sind, ist nicht verifiziert. Das Repo ist privat. Der Implementierer fasst die Datei nicht an, kopiert keine Werte und verweist nicht auf sie.
- Offene Frage 1: Sollen die Secrets rotiert und die Datei aus dem Git entfernt werden? Das braucht eine eigene Entscheidung.
- Offene Frage 2: Soll `docker-compose.yml` die drei Ports selbst veröffentlichen, oder `SERVICE_PASSWORD_BROWSERLESS` in `.env.example` stehen? Das machte den Schnellstart kürzer, liegt aber außerhalb der Besitzgrenze. Bis dahin gilt der Override-Block.
- Offene Frage 3: `about.vue`, Image-Namensräume und V10 als Folge-Tickets anlegen?
- Risiko: Der Override-Block ist nicht gelaufen. Gelingt der manuelle Test nicht, wird die README korrigiert.
- Nicht umgesetzt: ADR-005-Umbenennung, ADR-007-Aktualisierung, E1 bis E5.

## 8. Berührte Dateien und Aufwand

`README.md`, `docs/architecture/overview.md`, `package.json` (Feld `name`), `docs/superpowers/notes/2026-11-10-onpage-page-fields-inventory.md` (neu).

Aufwand: README 0,75 PT, `overview.md` 0,25 PT, `package.json` und F3-Abgleich 0,1 PT, Inventur 0,75 PT, zusammen rund 2 PT. Der Plan sah 3 PT vor.
