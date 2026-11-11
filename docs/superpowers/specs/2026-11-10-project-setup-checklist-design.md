# Setup-Checkliste je Projekt (D2) — Design

**Datum:** 2026-11-10 · **Stand:** `068cdf2` · **Maßnahme:** D2 aus Phase 0

## 1. Ziel und Nicht-Ziele

Das Projekt-Dashboard zeigt eine Checkliste mit fünf Schritten. Ihr Zustand wird bei jedem Abruf aus vorhandenen Daten abgeleitet. Sie verschwindet bei Vollständigkeit, lässt sich je Projekt wegklicken und kommt nur zurück, wenn ein Pflichtschritt neu fehlt.

Nicht-Ziele: kein globales Banner im Layout, keine Migration, keine Änderung am Onboarding (`app/pages/onboarding.vue`) oder am Sync-Verhalten.

## 2. Ist-Zustand

Alles durch Lesen des Codes belegt. **Nicht verifiziert:** Verhalten gegen Echtdaten und Abfragepläne, es läuft keine Datenbank.

**Prüfung der fünf Schritte**

| Schritt laut Auftrag                    | Urteil                                                                                                           | Beleg                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. GSC verbunden, Property gewählt      | Bestätigt. Quelle ist die Property-Zeile samt Verbindung, `gsc_connections` allein sagt nichts über das Projekt. | Höchstens eine Property je Projekt (`schema.postgres.ts:314`). Trennen löscht die Zeile (`services/gsc/sync-overview.ts:223`). `reauth_required_at` markiert widerrufenen Zugriff (`schema.postgres.ts:291`).                                                                                                                                                                                                                                                                                                                                     |
| 2. Erster GSC-Sync abgeschlossen        | **Geändert** in „Erste Daten importiert“. `sync_jobs` ist als Quelle verworfen.                                  | `connectGscProperty` reiht Backfills ein, ohne Jobzeilen anzulegen (`services/gsc/connect.ts:81`). `insertJobs` rufen nur `sync-overview.ts:151,174` auf. Der Worker aktualisiert per `UPDATE` die neueste Zeile (`sync-job.repo.ts:57`), trifft nach dem Erstverbinden also nichts. `last_sync_status` springt bei jedem neuen Sync auf `queued` zurück (`sync-overview.ts:145`). Tragfähig ist `last_sync_at`: nur gesetzt, nie zurückgesetzt, aber **schon nach der ersten von sieben Ebenen** (`gsc-backfill.ts:252`, `utils/gsc-sync.ts:4`). |
| 3. Mindestens ein SERP-Keyword          | Bestätigt, nur `active = true`.                                                                                  | `tracked_keywords.active` (`schema.postgres.ts:1391`), Index `:1402`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 4. Sitemap erkannt oder Seiten entdeckt | Bestätigt, nur `fetch_status = 'ok'`, Hypertabelle mit Zeitgrenze.                                               | `sitemap_fetch_events` ist auf 7-Tage-Chunks partitioniert (`0007_sitemap_events.sql`). `error`-Zeilen entstehen bei Abruffehlern (`services/sitemaps/write.ts:74`), 404 schreibt nichts (`page-discovery.ts:465`). Discovery startet nach Ebene `daily_page` (`gsc-backfill.ts:286`) und täglich (`cron-scheduler.ts:395`). `pages` hat Index auf `project_id` (`schema.postgres.ts:996`) und entsteht nur dort (`services/pages/discovery.ts:59`).                                                                                              |
| 5. Erste Annotation                     | Bestätigt, aber die Aktion darf **nicht** auf `annotations.vue` zeigen.                                          | Die Seite kann nichts anlegen (`annotations.vue:79`). Anlegen geht über `openAnnotationDialog` des Charts (`PrototypeTrendChart.vue:810`, `:1026`), der Dialog öffnet auch ohne Daten (`shared/utils/project-performance-chart.ts`, `max` ist heute). Automatische Schreiber gibt es nicht (nur `services/annotations/writes.ts`, `mcp.ts`).                                                                                                                                                                                                      |

**Merken des Wegklickens.** `pinia-plugin-persistedstate` ist eingebunden (`nuxt.config.ts:136`), wird aber von keinem Store genutzt. `useChartMetricPreferences` speichert in `user_properties` (`useChartMetricPreferences.ts:54`, Tabelle `schema.postgres.ts:42`). Dieses Muster gilt hier: geräteübergreifend und ohne SSR-Flackern. Der generische Endpunkt lässt nur feste Schlüssel zu (`services/users/properties.ts:67`), passt also nicht für Schlüssel je Projekt.

**SSE.** `useProjectEvents` verbindet bei `onMounted`, trennt bei `onUnmounted` und hat keine Stop-API (`useProjectEvents.ts:105`). Jeder Client belegt eine eigene Redis-Verbindung (`events.get.ts`), das Dashboard nutzt SSE bisher nicht. Nach 5 Minuten ohne Ereignis schließt der Server den Stream (`events.get.ts:44`). ADR-008 beschreibt `snapshot`-Ereignis, Heartbeat und `/sync-state`-Polling (`:20`, `:40`), **nichts davon existiert im Code**. Ereignisse während der Lücke gehen also verloren. Muster für entprellten Refresh: `serp-tracking/keywords/index.vue:64`.

**Prototyp-Modus.** `isVisualPrototypeMode` steuert nur `middleware/auth.ts:5` und `useProjectData.ts:267`. Die übrigen Dashboard-Abrufe scheitern dort und fallen auf `default` zurück.

**Mehrprojekt/Admin.** Ein Projekt hat genau einen Eigentümer (`projects.user_id`), `requireOwnedProject` antwortet sonst 404 (`services/projects/ownership.ts:25`). Impersonation gibt es nicht, `app/pages/admin` verlinkt keine Projektseiten.

**Korrekturen am Brief.** Die Locale-Dateien sind `i18n/locales/{de,en}.ts`, nicht `.json`. Der Paritätstest prüft nur benannte Namensräume (`i18n/__tests__/locale-parity.test.ts`), neue Schlüssel brauchen einen eigenen Test.

## 3. Entwurf

**Schichten bestätigt:** Route → Service → Repository, keine Adapter-Importe von Repositories oder DB, kein `drizzle-orm` im Service. **Keine Migration.**

**Geteilt, `shared/utils/project-setup-checklist.ts`:** Typen, Schrittreihenfolge, `REQUIRED_SETUP_STEPS`, Schlüssel-Builder, `normalizeDismissal`, `isChecklistVisible`.

**Repository, `server/repositories/project-setup.repo.ts`:** `findSetupFactsByProjectId(projectId, sitemapSince)`, eine einzige Abfrage ab `projects` mit `LEFT JOIN` auf Property und Verbindung plus skalaren `EXISTS`. Sie liefert nur Booleans, daher keine Timestamp-Decoder-Falle. Eine eigene Datei, weil die Abfrage in keine Einzeltabellen-Datei passt (Präzedenz: `gsc-sync.repo.ts:15`, `project-delete.repo.ts`). Das `EXISTS` auf `sync_events` steht in einem `CASE WHEN last_sync_at IS NULL`, wird also nur für neue Projekte ausgewertet, und ist auf `project_gsc_property_id = <Property des Projekts>` und `type = 'error'` eingegrenzt (Review A2): Fehler ohne Property-Bezug, etwa aus Core Web Vitals, zählen nicht. `sitemapSince` ist 90 Tage (Konvention aus `sitemap-event.repo.ts:24`, `utils/date-window.ts:1`).

**Service, `server/services/projects/setup-progress.ts`:** `getProjectSetupProgress(userId, cuid, now?)` und `dismissProjectSetupChecklist(userId, cuid, now?)`. Beide rufen `requireOwnedProject`, die Lesepfade laufen in `withDbRetry` wie `services/performance/attention.ts:63`. Fehler sind `ServiceError`.

| Schritt (`key`)   | Pflicht | `done`                                                                     | sonst                                                                                                             |
| ----------------- | ------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `gscConnected`    | ja      | Property mit Verbindung, ohne Reauth                                       | Reauth: `attention`, Detail `reauth`; sonst `todo`                                                                |
| `gscFirstData`    | ja      | `last_sync_at` gesetzt                                                     | keine Property: `todo`; `sync_events.type='error'` zur Property: `attention`, Detail `syncError`; sonst `running` |
| `serpKeyword`     | nein    | aktives Keyword                                                            | `todo`                                                                                                            |
| `pagesDiscovered` | nein    | `pages` vorhanden oder Sitemap `ok` (Detail `noSitemap`, wenn nur `pages`) | `todo`                                                                                                            |
| `firstAnnotation` | nein    | Annotation vorhanden                                                       | `todo`                                                                                                            |

Antwort: `{ steps: [{ key, state, required, detail }], doneCount, totalCount, visible, dismissalStale }`. Titel und Links liegen im Client, damit de/en greifen.

**Sichtbarkeit.** Beim Wegklicken speichert der Server unter `project-setup-checklist-dismissed:<cuid>` den Wert `{ openRequired, dismissedAt }`, wobei `openRequired` die gerade offenen Pflichtschritte sind. Er speichert sie selbst, ohne Client-Angabe. Direkt über `userPropertyRepo`, damit Eigentum geprüft ist und die Zeilenzahl an den Projekten hängt.

`visible` ist `false`, wenn alle Schritte erledigt sind. Ohne Dismissal ist es `true`. Mit Dismissal ist es nur `true`, wenn ein offener Pflichtschritt **nicht** in `openRequired` steht. Fehlende optionale Schritte holen die Liste nie zurück.

`dismissalStale` ist `true`, wenn ein Eintrag aus `openRequired` inzwischen erledigt ist. Der Client ruft dann einmal `dismiss` auf und verkürzt die Liste, sonst bliebe „wegklicken, verbinden, wieder trennen“ unbemerkt.

**API:** `server/api/projects/[cuid]/setup-progress.get.ts` und `.../setup-progress/dismiss.post.ts`, aufgebaut wie `attention.get.ts` (Session, Service, `handleServiceError`). Eigentumsprüfung im Service.

**UI:** `app/components/app/ProjectSetupChecklist.vue` (Auto-Import `AppProjectSetupChecklist`), Prop `projectId`, Karte `prototype-card`, Kopf mit Fortschritt und Schließen-Knopf, geordnete Liste mit Icon, Text-Status, Hinweis und Aktion.

- Abruf per nicht erwartetem `useAsyncData` wie `useChartMetricPreferences.ts:54`, `default: () => null`, Cookie-Header im SSR. Fehler oder 404 rendern nichts und blockieren das Dashboard nie.
- Ziele, projektrelativ aus der `projectId` gebaut (`/project/<cuid>/…`, Review A1): Schritte 1 und 2 `/settings/syncs` (enthält Verbinden und Reauth, `syncs.vue:343,406`), Schritt 3 `/serp-tracking/keywords`, Schritt 4 `/onpage/sitemaps`, Schritt 5 Emit `add-annotation`. Erledigte Schritte haben keine Aktion, außer Detail `noSitemap`.
- Wegklicken blendet sofort lokal aus und speichert ohne Fehlermeldung, wie im Muster.
- `index.vue` nur minimal: Einfügung vor Z. 936 mit `ref` und `@add-annotation="performanceChartRef?.openAnnotationDialog()"`, eine `ref`-Zeile, ein `@annotation-created` am Chart (Z. 1016), das `refresh` der Checkliste auslöst.
- `PrototypeTrendChart.vue`: neues Emit `annotation-created` (Z. 95) nach erfolgreichem Speichern (Z. 901). Ohne dieses Signal hakt sich Schritt 5 erst beim nächsten Laden ab.

**Live-Aktualisierung:** renderlose `ProjectSetupChecklistLive.vue` mit `useProjectEvents`, nur gemountet bei `visible`, `gscConnected` erledigt und `gscFirstData` oder `pagesDiscovered` offen. Das `v-if` öffnet und schließt den Stream, etablierte Projekte belegen keine Verbindung. Sie reagiert auf `gsc-backfill-complete`, `gsc-incremental-complete`, `page-discovery`, `error` mit 1 s Entprellung, außerdem auf jedes erneute `isConnected = true`, um die Lücke nach dem Idle-Close zu schließen. Nutzeraktionen wirken beim Rückweg, weil die Seite neu mountet.

**Prototyp-Modus:** Bei `isVisualPrototypeMode(route.query)` kommt der Stand aus `app/data/setup-progress.ts` (gemischte Zustände), kein Netz, kein SSE, Wegklicken nur lokal.

## 4. Texte und i18n

Neuer Top-Level-Block `setupChecklist` am Ende von `de.ts` und `en.ts`.

| Schlüssel                     | de                                                                 | en                                                            |
| ----------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------- |
| `title`                       | Projekt einrichten                                                 | Set up your project                                           |
| `progress`                    | {done} von {total} erledigt                                        | {done} of {total} done                                        |
| `dismiss`                     | Checkliste ausblenden                                              | Hide checklist                                                |
| `optional`                    | Optional                                                           | Optional                                                      |
| `state.done` / `running`      | Erledigt / Läuft                                                   | Done / Running                                                |
| `state.attention` / `todo`    | Prüfen / Offen                                                     | Needs attention / To do                                       |
| `steps.gscConnected.title`    | Google Search Console verbinden                                    | Connect Google Search Console                                 |
| `….hint`                      | Verbinde dein Google-Konto und wähle die Property dieses Projekts. | Connect your Google account and pick this project's property. |
| `….hintReauth`                | Google hat den Zugriff widerrufen. Verbinde das Konto neu.         | Google revoked access. Reconnect your account.                |
| `….action` / `….actionReauth` | Verbinden / Neu verbinden                                          | Connect / Reconnect                                           |
| `steps.gscFirstData.title`    | Erste Search-Console-Daten importieren                             | Import your first Search Console data                         |
| `….hint`                      | Startet automatisch, sobald die Property gewählt ist.              | Starts automatically once a property is selected.             |
| `….hintRunning`               | Der Import läuft im Hintergrund.                                   | The import is running in the background.                      |
| `….hintSyncError`             | Der Import meldet einen Fehler.                                    | The import reported an error.                                 |
| `….action`                    | Syncs ansehen                                                      | View syncs                                                    |
| `steps.serpKeyword.title`     | Erstes Keyword verfolgen                                           | Track your first keyword                                      |
| `….hint`                      | Miss die Google-Position deiner wichtigsten Suchbegriffe.          | Measure the Google position of your key search terms.         |
| `….action`                    | Keywords öffnen                                                    | Open keywords                                                 |
| `steps.pagesDiscovered.title` | Seiten erkennen                                                    | Discover pages                                                |
| `….hint`                      | Läuft automatisch nach dem ersten Import und danach täglich.       | Runs automatically after the first import, then daily.        |
| `….hintNoSitemap`             | Seiten gefunden, aber keine Sitemap.                               | Pages found, but no sitemap.                                  |
| `….action`                    | Sitemaps ansehen                                                   | View sitemaps                                                 |
| `steps.firstAnnotation.title` | Erste Annotation setzen                                            | Add your first annotation                                     |
| `….hint`                      | Notiere Änderungen, um ihre Wirkung im Verlauf zu sehen.           | Note changes to see their effect over time.                   |
| `….action`                    | Annotation anlegen                                                 | Add annotation                                                |

## 5. Tests

**Unit:** `shared/utils/project-setup-checklist.test.ts` (Sichtbarkeitsmatrix, ungültige Dismissal-Werte). `server/services/projects/__tests__/setup-progress.test.ts` mit `vi.hoisted`/`vi.mock` wie `services/serp/__tests__/detail-gsc-overlay-scoping.test.ts` (Zustandstabelle, 404, gespeicherte `openRequired`). `app/pages/project-setup-checklist.test.ts` als Quelltext-Test (Einfügung vor `AppSourceStatusStrip`, Prototyp-Zweig, `useProjectEvents` nur in `*Live.vue`, kein Link auf `/annotations`). `i18n/__tests__/setup-checklist-locale.test.ts` (Parität, eigene Datei gegen Merge-Konflikte).

**Integration (`server/services/projects/__tests__/setup-progress.itest.ts`, ungelaufen):** leeres Projekt; jeder Fakt einzeln; Property mit `last_sync_at` ohne `sync_jobs`; Sitemap `error` zählt nicht; Sitemap vor 91 Tagen zählt nicht; pausiertes Keyword zählt nicht; Error-Ereignis einer anderen Property zählt nicht; fremder Nutzer 404; Dismissal je Projekt getrennt. Factories vorhanden, Reauth per direktem Update.

**Nur manuell** (Dev-Server startet der Nutzer): Optik, SSR-Ausgabe ohne Flackern, Live-Abhaken während eines Backfills, `?visual-prototype=1`.

## 6. Akzeptanzkriterien

1. Ein neues Projekt zeigt die Karte mit fünf Schritten, Schritt 1 ist `todo`.
2. Eine Property ohne `sync_jobs`, aber mit `last_sync_at` meldet `gscFirstData` als `done`.
3. Reauth setzt `gscConnected` auf `attention`.
4. Ein Sitemap-Ereignis mit `fetch_status='error'` allein lässt `pagesDiscovered` auf `todo`.
5. Sind alle fünf Schritte `done`, rendert die Karte nichts.
6. Nach dem Wegklicken bleibt die Karte beim Neuladen weg, in anderen Projekten bleibt sie sichtbar.
7. Fehlt nach dem Wegklicken nur ein optionaler Schritt, bleibt `visible` `false`. Fehlt ein zuvor erledigter Pflichtschritt, ist es `true`.
8. Fremdes Projekt: GET und POST antworten 404.
9. Das Repository stellt je GET genau eine Abfrage für die Fakten.
10. Ohne offene automatische Schritte öffnet die Seite keinen `EventSource`.
11. Der Klick auf Schritt 5 öffnet den Chart-Dialog, nach dem Speichern ist der Schritt `done`, ohne Neuladen.
12. Mit `?visual-prototype=1` entstehen keine Aufrufe von `setup-progress`.
13. `npx eslint .` und `pnpm test:unit` sind grün, `git diff --stat` zeigt für `index.vue` höchstens 12 geänderte Zeilen (Auftraggeber-Entscheidung; umgesetzt: 8).
14. Jeder Aktions-Link ist `/project/<cuid>/…` und zeigt auf eine vorhandene Seite unter `app/pages/project/[project]/` (Test in `shared/utils/__tests__/project-setup-checklist.test.ts`).
15. Ein `error`-Ereignis ohne Property-Bezug lässt Schritt 2 auf `running` (Integrationstest, ungelaufen).

## 7. Risiken, offene Fragen, Nicht-Umgesetztes

- **Entschieden: Pflichtschritte.** Nur Schritte 1 und 2, weil SERP kostet und `DATAFORSEO_LOGIN` optional ist (`env.ts:100`). Fehlt DataForSEO, bleibt Schritt 3 offen, die Karte lässt sich dann nur wegklicken.
- **Entschieden: Bestandsprojekte.** Beim Deploy erscheint die Karte auch auf alten Projekten mit offenem Schritt 3 oder 5, bis sie einmal weggeklickt wird.
- **Entschieden: Chart-Emit.** Die zwei Zeilen in `PrototypeTrendChart.vue` sind erlaubt, weil keine andere Maßnahme die Datei besitzt.
- **Nebenbefund, nicht Teil von D2:** Fehlende `sync_jobs` beim Erstverbinden lassen Jobstatus nach Connect leerlaufen. Vollständigkeit aller sieben Ebenen ist deshalb nicht ableitbar, „Erste Daten“ ist die ehrliche Aussage. ADR-008 weicht vom Code ab (Abschnitt 2), die Korrektur gehört zu D1a.
- **Last ungemessen:** höchstens rund 14 Chunks für das Sitemap-`EXISTS`, unkomprimiert. Ein `EXPLAIN` gegen Echtdaten steht aus.
- **Nicht umgesetzt:** Löschen der Dismissal-Zeile beim Projekt-Löschen. Geprüft: `user_properties` hängt nur per Fremdschlüssel an `user` (`schema.postgres.ts:47`, `ON DELETE CASCADE`), nicht am Projekt, und `deleteProjectForUser` (`project-delete.repo.ts`) kennt die Tabelle nicht. Die Zeile bleibt also bis zum Löschen des Nutzers verwaist (ein kleiner JSON-Wert je gelöschtem Projekt, cuids werden nicht wiederverwendet). Kein Rückgängig für das Wegklicken.

## 8. Berührte Dateien und Aufwand

Neu: `shared/utils/project-setup-checklist.ts` (+Test), `server/repositories/project-setup.repo.ts`, `server/services/projects/setup-progress.ts` (+Test, +itest), `server/api/projects/[cuid]/setup-progress.get.ts`, `.../setup-progress/dismiss.post.ts`, `app/components/app/ProjectSetupChecklist.vue`, `ProjectSetupChecklistLive.vue`, `app/data/setup-progress.ts`, `app/pages/project-setup-checklist.test.ts`, `i18n/__tests__/setup-checklist-locale.test.ts`.

Geändert: `app/pages/project/[project]/index.vue` (minimal), `i18n/locales/de.ts`, `en.ts` (nur Block `setupChecklist`), `app/components/app/PrototypeTrendChart.vue` (zwei Zeilen, siehe offene Frage).

Nicht berührt: `useAppNav.ts`, Search-Console-Seiten, SERP-Dialoge.

**Aufwand:** 2 Personentage.

## 9. Umsetzungsstand und Abweichungen

Zeilenverweise gegen den Stand `068cdf2` geprüft: `annotations.vue:78` war `:79`, `attention.ts` liegt unter `services/performance/`. Die vom Review vermuteten Versätze bei `schema.postgres.ts:314` und `:996` bestehen im Code nicht, die Spec-Angaben stimmten.

- **Schritt 2 bei widerrufenem Zugriff:** ohne `last_sync_at`, mit Property, aber Reauth oder fehlender Verbindung, steht `gscFirstData` auf `todo` statt `running`, weil dann nichts importiert. Verfeinerung der Zustandstabelle.
- **Zustandslogik** liegt als reine Funktion `deriveSetupSteps` in `shared/utils/project-setup-checklist.ts` und ist dort einzeln getestet; der Service reicht nur Fakten durch.
- **Veraltetes Wegklicken:** der Client ruft `dismiss` nur bei `dismissalStale && !visible`, sonst würde eine sichtbare Karte versehentlich ausgeblendet.
- **Nicht in D2, Folgemaßnahme:** `connectGscProperty` legt beim Erstverbinden keine `sync_jobs` an (`services/gsc/connect.ts:81`). Die Checkliste umgeht das über `last_sync_at`, die Syncs-Seite zeigt nach dem Erstverbinden weiterhin keinen Jobstatus.
