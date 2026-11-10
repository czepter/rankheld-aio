# Review: Setup-Checkliste je Projekt (D2)

**Reviewer:** unabhängig · **Datum:** 2026-11-10 · **Code-Stand:** `068cdf2`
**Spec:** `docs/superpowers/specs/2026-11-10-project-setup-checklist-design.md`

## Urteil

**FREIGABE MIT AUFLAGEN.**

Die tragenden Ist-Zustand-Aussagen habe ich im Code nachgeschlagen und bestätigt
gefunden — insbesondere den heiklen Kern (Schritt 2): `connectGscProperty` legt
keine `sync_jobs` an, `last_sync_at` wird erst nach einer abgeschlossenen
Backfill-Ebene gesetzt. Die Schichten- und Besitzgrenzen sind eingehalten. Es
gibt **keine blockierenden Faktenfehler**. Zwei Punkte müssen aber vor der
Umsetzung präzisiert werden (Auflagen), weil die Spec sie unterspezifiziert und
eine wörtliche Umsetzung falsch wäre.

## Auflagen (müssen vor/bei der Umsetzung geklärt werden)

### A1 — Aktions-Links sind projektrelativ, nicht absolut

- **Spec:** Abschnitt 3, UI, Z. 66: „Ziele: Schritte 1 und 2 `/settings/syncs`
  … Schritt 3 `/serp-tracking/keywords`, Schritt 4 `/onpage/sitemaps`".
- **Code:** Diese Seiten liegen unter `app/pages/project/[project]/…`
  (`app/pages/project/[project]/settings/syncs.vue` existiert, 585 Zeilen; eine
  globale `app/pages/settings/syncs.vue` gibt es nicht). Die echten Routen sind
  `/project/<cuid>/settings/syncs` usw.
- **Risiko:** Wörtlich verlinkt (`to="/settings/syncs"`) führt jeder Link ins
  Leere (404). Die Karte sitzt zwar schon im Projektkontext, aber die Spec nennt
  die Pfade absolut.
- **Korrektur:** In der Spec (oder spätestens in der Komponente) festhalten, dass
  die Links aus der `projectId`-Prop projektrelativ gebaut werden
  (`/project/${cuid}/settings/syncs`, `/serp-tracking/keywords`,
  `/onpage/sitemaps`). AK sollte den Zielpfad eines Schritts mitprüfen.

### A2 — `sync_events`-Fehler-EXISTS (Schritt 2 „attention") muss auf die Property eingegrenzt sein

- **Spec:** Abschnitt 3, Tabelle `gscFirstData`, Z. 48: „`sync_events.type='error'`
  zur Property: `attention`".
- **Code:** `sync_events` hat `type` **und** `project_gsc_property_id`
  (`schema.postgres.ts:358,351`, letzteres `ON DELETE set null`). Fehler werden
  über `recordProjectSyncEvent` persistiert (`services/events/project-events.ts:87`,
  `type: event.type`). **Nicht nur GSC** schreibt `type='error'`: der
  CWV-Pfad tut es ebenfalls (`createErrorEvent`, Beleg u. a.
  `workers/processors/cwv-on-discovery.test.ts:70,203`), und zwar ohne
  Property-Bezug (`project_gsc_property_id` = NULL).
- **Risiko:** Wird das EXISTS nur auf `project_id` + `type='error'` gefiltert,
  kann ein nicht-GSC-Fehler auf einem frischen Projekt (`last_sync_at` NULL)
  `gscFirstData` fälschlich auf `attention` kippen. Der Wortlaut „zur Property"
  deutet die richtige Eingrenzung an, die Spec macht sie aber nicht explizit.
- **Korrektur:** EXISTS auf `project_gsc_property_id = <property.id>` (und
  idealerweise `type='error'`) einschränken und das in einem Itest-Fall
  absichern („Fehlerereignis ohne Property-Bezug kippt Schritt 2 nicht").
  Hinweis: Nach Reconnect auf eine **andere** Property hat die neue Zeile eine
  neue `id`, alte Fehlerzeilen zählen dann korrekt nicht mehr mit — das ist
  gewünscht und sollte so getestet werden.

## Nicht blockierende Befunde

### N1 — Schritt 2 „done" bleibt done bei später scheiterndem Backfill

`markGscPropertySynced` wird nach **jeder** abgeschlossenen Ebene aufgerufen
(`workers/processors/gsc-backfill.ts:252`) und setzt `last_sync_at` +
`last_sync_status='completed'` (`gsc/incremental-sync.ts:25-33`,
`gsc-property.repo.ts:95`). Die erste Ebene ist `daily`
(`utils/gsc-sync.ts:4`). Folge: Nach Ebene 1 ist Schritt 2 `done`, auch wenn eine
spätere Ebene scheitert oder der Rest noch läuft. Die Spec nennt den Schritt
ehrlich „Erste Daten importiert" und der Auftraggeber hat genau das entschieden
— kein Blocker. Empfehlung: Der `done`-Hinweis sollte nicht suggerieren, der
Import sei vollständig; der laufende Resttransfer bleibt über Schritt-4-Live und
die Syncs-Seite sichtbar.

### N2 — AK 13: 8-Zeilen-Budget für `index.vue` ist knapp

`index.vue` hat `performanceChartRef` (Z. 170) und `ref="performanceChartRef"` am
Chart (Z. 1015-1016) **bereits** — `openAnnotationDialog` ist exponiert
(`PrototypeTrendChart.vue:1026-1028`). Das spart Zeilen. Nötig bleiben: das
Checklisten-Element inkl. eigener `ref`, `:project-id`, `@add-annotation` (vor
`AppSourceStatusStrip`, heute Z. 936), eine Script-`ref`-Zeile für die
Checkliste und `@annotation-created` am Chart (Z. 1016). Ein mehrzeilig
geschriebenes Element reißt die 8 schnell. Empfehlung: AK 13 auf „≤ 10 Zeilen"
lockern oder das Element kompakt halten.

### N3 — Dismissal-Persistenz koppelt nicht an Projektlöschung

`user_properties` kaskadiert nur über `user_id`
(`schema.postgres.ts:44-47`), nicht über das Projekt. Der Schlüssel
`project-setup-checklist-dismissed:<cuid>` bleibt nach Projektlöschung verwaist.
Die Spec nennt das korrekt unter „Nicht umgesetzt" (Z. 138). `userPropertyRepo`
bietet `findByUserAndKey` und `upsert` (`user-property.repo.ts:25,43`), beides für
den Direkt-Schreibpfad ausreichend. Kein Blocker.

### N4 — Kleinere Fundstellen-Versätze (Spec zitiert leicht daneben)

Jeweils Aussage korrekt, Zeilennummer unpräzise:

- „Höchstens eine Property je Projekt (`schema.postgres.ts:314`)": Der
  `uniqueIndex` auf `project_id` steht bei ~`:319`
  (`project_gsc_properties_project_unique`); `:314` ist `last_sync_status`. Die
  Aussage selbst stimmt.
- „`pages` hat Index auf `project_id` (`schema.postgres.ts:996`)": Der
  `uniqueIndex (project_id, url)` steht `:995`, der
  `pages_project_status_check_idx` `:996` — beide mit `project_id` als Präfix,
  EXISTS ist bedienbar.
- „`withDbRetry` wie `attention.ts:63`": Datei ist
  `server/services/performance/attention.ts` (nicht `services/projects/`);
  `withDbRetry` dort tatsächlich `:63`. Pfad in der Spec fehlt.
- Belege, die ich exakt bestätigt habe: `reauth_required_at`
  `schema.postgres.ts:291`; `tracked_keywords.active` `:1391`, Index `:1402`;
  `user_properties` `:42`; `insertJobs` nur `sync-overview.ts:151,174`;
  `updateLatestByPropertyAndKind` `sync-job.repo.ts:57` (UPDATE auf
  `max(id)`); `SITEMAP_EVENT_LOOKBACK_DAYS = 90` `sitemap-event.repo.ts:24`.

### N5 — `CASE WHEN last_sync_at IS NULL` als Short-Circuit

Die Spec verlässt sich darauf, dass das `sync_events`-EXISTS nur für neue
Projekte ausgewertet wird (Z. 41). Postgres garantiert die
CASE-Kurzschlussauswertung pro Zeile, das trägt. Das Planen des Subplans ist
davon unberührt; nur die Ausführung ist bedingt. In Ordnung, aber die Last ist
wie in der Spec vermerkt ungemessen (hypertable `sitemap_fetch_events`,
7-Tage-Chunks, bis ~13 Chunks im 90-Tage-Fenster; Index
`(project_id, sitemap_id, captured_at)` — `captured_at` steht hinter
`sitemap_id`, der Zeitfilter ist also kein reiner Range-Seek). Für das
Dashboard, das bei jedem Aufruf lädt, vor Go-live ein `EXPLAIN` gegen Echtdaten
einplanen.

### N6 — SSE: native Reconnect-Lücke

`useProjectEvents` reconnectet nach Server-seitigem Idle-Close selbst (onerror →
`scheduleReconnect`, `useProjectEvents.ts:69-103`), setzt dabei `isConnected`
neu auf `true`. Die geplante `ProjectSetupChecklistLive.vue` reagiert laut Spec
„auf jedes erneute `isConnected = true`" — das deckt die Lücke ab. Gut. Kein
`snapshot`/Heartbeat/`/sync-state` im Code (siehe „Was ich geprüft habe"),
daher ist der `isConnected`-Trigger die richtige Wahl, nicht die ADR-008-Mechanik.

## Was ich geprüft habe und wie (nur lesend, keine DB)

- **Schritt 2 / Kernaussage:** `services/gsc/connect.ts` (ruft nur
  `enqueueGscBackfill`, `:81`, keine Jobzeilen), `utils/gsc-sync.ts`
  (`GSC_BACKFILL_LEVELS`, 7 Ebenen, `daily` zuerst), `services/gsc/sync-overview.ts`
  (`insertJobs` nur `:151,174`; `last_sync_status`-Reset `:145`),
  `repositories/sync-job.repo.ts:57` (UPDATE auf `max(id)` → trifft nach Connect
  nichts), `workers/processors/gsc-backfill.ts:252` (`markGscPropertySynced` je
  Ebene), `gsc/incremental-sync.ts:25`, `gsc-property.repo.ts:95` (setzt
  `last_sync_at`), `schema.postgres.ts:309` (`last_sync_at`).
- **Schritte 1/3/4/5:** `schema.postgres.ts` (Property-Unique `:~319`,
  `reauth_required_at:291`, `tracked_keywords.active:1391`/Index `:1402`,
  `pages`-Indizes `:995/996`, `sync_events:344-370`), Migration
  `0007_sitemap_events.sql` (7-Tage-Hypertable, Spalten `fetch_status`,
  `captured_at`), `services/sitemaps/write.ts` (`ok` `:39`, `error` `:74`),
  `workers/processors/page-discovery.ts:~465` (404 schreibt nichts),
  `workers/lib/cron-scheduler.ts:~395` (täglich 02:00 UTC),
  `services/pages/discovery.ts` (`createPage`→`insertPage`),
  `sitemap-event.repo.ts:24` + `utils/date-window.ts` (90-Tage-Fenster).
  Annotationen: `pages/project/[project]/annotations.vue:~78`
  („Neue Annotationen können hier noch nicht erstellt werden"),
  `PrototypeTrendChart.vue` (`defineExpose openAnnotationDialog :1026`,
  `saveAnnotation` POST + Dialog-Schließen `:901`, `defineEmits :95` hat heute
  **kein** `annotation-created`), Dashboard-Chart hat `:annotation-endpoint`
  gesetzt (`index.vue:1023`) → gespeicherte Annotation ist echt, AK 11 tragbar.
- **Dismissal-Mechanik:** `services/users/properties.ts:67`
  (`allowedUserPropertyKeys`, nur feste Schlüssel → generischer Endpunkt für
  Projekt-Schlüssel ungeeignet), `useChartMetricPreferences.ts` (speichert über
  `/api/user/properties/:key` in `user_properties`, nicht Pinia),
  `user-property.repo.ts` (Direkt-Schreibpfad vorhanden),
  `services/projects/ownership.ts:25` (`requireOwnedProject` → `ServiceError(404)`).
- **SSE/ADR:** `api/projects/[cuid]/events.get.ts` (eigene Redis-`duplicate`
  je Client, 5-Min-Idle-Close, Kanal `projects:<id>:events`, sendet
  `event:"connected"`), `useProjectEvents.ts` (onMounted/onUnmounted, keine
  Stop-API, Auto-Reconnect), `shared/types/events.ts` (Typen
  `gsc-backfill-complete`, `gsc-incremental-complete`, `page-discovery`,
  `error` existieren), `ADR-008` (beschreibt `snapshot`-Event, Heartbeat,
  `/sync-state`-Polling — **keines davon im Code**, per Grep über `api/`,
  `services/events`, `utils/metrics` bestätigt).
- **Schichten/Besitz/i18n/Tests:** Locale-Dateien sind `.ts`
  (`i18n/locales/de.ts`, `en.ts`), Paritätstest prüft nur benannte Namensräume
  (`i18n/__tests__/locale-parity.test.ts`) → eigener Test für `setupChecklist`
  nötig, wie geplant. Service-Test-Vorbild
  `services/serp/__tests__/detail-gsc-overlay-scoping.test.ts` existiert,
  Seiten-Test-Muster `app/pages/*.test.ts` (inkl.
  `project-serp-keywords-sse-refresh.test.ts`) existiert.
  `isVisualPrototypeMode` nur in `middleware/auth.ts:5`, `useProjectData.ts:267`.

## Was ich nicht prüfen konnte

- **Laufzeit/Abfragepläne:** Keine DB verbunden (Regel). Die „eine Abfrage mit
  mehreren EXISTS"-Last (N5) und die Timestamp-Freiheit der Rückgabe sind
  statisch plausibel, aber nicht gegen Echtdaten gemessen. `EXPLAIN` steht aus.
- **Integrationstests:** Die geplanten `*.itest.ts` brauchen Postgres; keiner
  läuft. Inhaltlich decken die aufgezählten Fälle die kritischen Pfade ab
  (Teil-Backfill, Sitemap-`error`, 91-Tage-Grenze, Fremdnutzer-404,
  getrennte Dismissal). Empfehlung: die zwei Auflagen-Fälle (A2:
  Fehler ohne Property-Bezug; Reconnect-auf-andere-Property) ergänzen.
- **Pinia-persistedstate-Aussage** (`nuxt.config.ts:136`, „eingebunden, aber von
  keinem Store genutzt") habe ich nicht gegengeprüft; sie ist nicht
  tragend für den Entwurf (Begründung der Speicherwahl, nicht die Wahl selbst).
- **Exakte 2-Zeilen-Grenze** in `PrototypeTrendChart.vue`: Die Stellen (Emit-Typ
  `:95`, Emit-Aufruf nach `:901`) sind korrekt; ob es am Ende exakt zwei
  Diff-Zeilen werden, hängt von der Formatierung ab.
