# Navigationsbeschriftungen in den Locale-Dateien (D4)

**Datum:** 2026-11-10 · **Stand:** `068cdf2` · **Besitzgrenze:** D4 (`useAppNav.ts`, seine Tests, Nav-/Breadcrumb-Schlüssel, `AppSidebar.vue`)

**Entscheidungen des Auftraggebers (verbindlich):** Stufe 1 und Stufe 2 werden umgesetzt, D4 besitzt `AppSidebar.vue`. Die Titel der Inline-Breadcrumb-Gruppen laufen über `navGroup` (Abschnitt 3, Review-Auflage 1), Testfall 7 deckt die deutschen Inline-Breadcrumbs ab (Review-Auflage 2). Die Gesamtparität in `locale-parity.test.ts` folgt erst nach Phase 0, der Nav-Eintrag für A9a wird vom Auftraggeber nach der Umsetzung ergänzt.

## 1. Ziel und Nicht-Ziele

Ziel: Sidebar und Breadcrumb beziehen jede Beschriftung aus `i18n/locales/{de,en}.ts`. Unter `/en/...` erscheint die Navigation englisch, die deutsche Anzeige bleibt zeichengleich. Ein Test verhindert neuen Klartext in der Nav.

Nicht-Ziele: die übrigen fest verdrahteten deutschen Texte in `app/` (Abschnitt 7), ein Sprachumschalter im App-Layout, Umbenennungen deutscher Labels, der Nav-Eintrag von A9a selbst.

## 2. Ist-Zustand

**Abweichung vom Plan.** Die Locale-Dateien sind `.ts`, nicht `.json` (`nuxt.config.ts:210,217`). Der Plan sagt zu D4 „Paritätstest deckt sie dann ab“. Das stimmt nicht: `i18n/__tests__/locale-parity.test.ts:13-36` prüft nur `serp.competitors` und `serp.competitors.detail`. Ein Schlüssel unter `nav` wäre dort nicht abgedeckt. Heute sind die Bäume trotzdem deckungsgleich (je 668 Blätter, per Skript gezählt), aber kein Test erzwingt das.

**`app/composables/useAppNav.ts`:**

- 26 Literale: 19 Item-Labels (Z. 47-184), 5 Gruppen in Großschrift (Z. 43, 54, 80, 116, 145), dazu `PROPERTIES` (Z. 206) und `EINSTELLUNGEN` (Z. 210), die nur der Breadcrumb verwendet.
- `titleCase` und `CASED` (Z. 17-29) formen die Großschrift-Gruppen für den Breadcrumb zurück. `gsc` und `cwv` in `CASED` sind ungenutzt.
- Breadcrumb (Z. 203-227): liefert `{ parent, leaf }`. Die Dublettenregel (Z. 220) vergleicht Strings: `parent === item.label` blendet den Parent bei „Annotationen“ und „Properties“ aus.
- Das Modul-Top-Level (Z. 1-29) nutzt keine Auto-Imports; `useRoute`, `computed` usw. erscheinen erst im Funktionskörper. Der Import in Node ist also ohne Nuxt möglich.

**Aufrufer:** nur `AppSidebar.vue:6-13` (`projectNavGroups`, `globalNav`, `bottomNav`, `isActive`) und `AppTopbar.vue:4` (`breadcrumb`). Beide rendern `group.label`, `item.label`, `breadcrumb.parent` und `breadcrumb.leaf` als Text. Die Sidebar setzt Großschrift nicht per CSS (`AppSidebar.vue:142`), sie steckt im Wert. `:key="group.label"` (Z. 141) braucht eindeutige Gruppennamen. `layouts/app.vue` enthält keine Texte. `SerpResultRow.vue:87-90` zeigt einen SERP-Pfad aus Messdaten und ist keine Navigation.

**Dynamische Breadcrumb-Teile: keine.** Es gibt nur statische Nav-Labels, Projektname oder Keyword tauchen nicht auf. `competitors/[competitor].vue` zeigt per Präfix „SERP Tracking › Competitors“. `search-console/keywords/[query].vue` und `rankings/[keyword].vue` treffen keinen Eintrag, `leaf` bleibt leer und `AppTopbar.vue:19` blendet den Breadcrumb aus. Die Domain steht nur im Sidebar-Umschalter (`AppSidebar.vue:89`). `t()` bekommt also nie Nutzerdaten.

**Fest verdrahtet in der Sidebar selbst** (außerhalb von `useAppNav.ts`): `AppSidebar.vue:70` „SEO Dashboard“, `:89` „Property wählen“, `:101` „Properties“, `:125` „Alle Properties“, `:131` „Property hinzufügen“, `:168` „PROPERTIES“. `AppTopbar.vue:21,41`: `aria-label` „Breadcrumb“ und „Account“.

**Tests:** Vitest läuft in Node (`vitest.config.ts`), `@nuxt/test-utils` und `@vue/test-utils` sind nicht installiert (`package.json`). Drei Dateien lesen `useAppNav.ts` als Text: `app-sidebar-sections.test.ts` (Labels Z. 14-22, 63), `project-annotations-ui.test.ts:188` und `project-dashboard-nav.test.ts` (nur `to: localePath(...)` und `exact`). Vorbild für echte Composable-Tests: `useProjectData.test.ts:68-70` importiert das Composable direkt und stubbt Nuxt-Globals mit `vi.stubGlobal`.

**i18n-Konvention:** `account.nav.*` (`de.ts:164`) und `admin.nav.*` (`de.ts:199`), genutzt als `label: t("admin.nav.dashboard")` in `app/components/admin/AdminSidebar.vue:17`. Composable-Vorbild: `useSerpKpiCards.ts:39,53`. Einen Top-Level-Schlüssel `nav` gibt es noch nicht.

**Sprachwechsel:** Das App-Layout hat keinen Umschalter, nur `AdminTopbar.vue:121` und `layout/Header.vue:102`. Englisch ist im App-Bereich per `/en/...` erreichbar. SSR ist aktiv (`nuxt.config.ts` setzt kein `ssr`).

**Nicht verifiziert:** Die Strategie `prefix_except_default` ist nur der Standard von `@nuxtjs/i18n` 10.6.0 (Lockfile); `nuxt.config.ts:203-220` setzt sie nicht, und `node_modules` fehlt in diesem Checkout. Das Verhalten im Browser (Hydration, Umschalten) wurde nicht geprüft, Tests liefen nicht.

## 3. Entwurf

**Entscheidung: Composable mit `useI18n`, kein getrenntes Datenmodul mit Schlüsseln.**

| Frage       | Antwort                                                                                                                                                                                                                         |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Form        | `label: t("nav.…")` direkt in `useAppNav`, wie `components/admin/AdminSidebar.vue` und `useSerpKpiCards`. `AppTopbar` bleibt unverändert und `AppSidebar` bekommt nur die Stufe-2-Zeilen, weil weiter fertige Strings ankommen. |
| Reaktivität | Alle `t()`-Aufrufe liegen in den vorhandenen `computed`, nie im Setup-Körper. Die Berechnung hängt damit an der aktiven Locale.                                                                                                 |
| SSR         | Server und Client lesen dieselbe Locale aus der URL, `to` kommt schon heute so aus `localePath`.                                                                                                                                |
| `await`     | `AppSidebar.vue:5` ruft `useAppNav()` erst nach einem `await`. Das ist unkritisch: `useSerpKpiCards` ruft `useI18n` ebenso nach `await` (`project/[project]/index.vue:74,843`).                                                 |
| Testbarkeit | `vi.stubGlobal` wie in `useProjectData.test.ts`, ohne Nuxt-Kontext.                                                                                                                                                             |

Verworfen: reine Daten mit `labelKey` und Übersetzung im Aufrufer. Das braucht zweite Typen und ändert die `to:`-Zeilen samt `project-dashboard-nav.test.ts` oder zwingt die Komponenten außerhalb der Besitzgrenze zum Übersetzen, ohne Testvorteil.

**Änderungen in `useAppNav.ts` (Stufe 1):**

1. `const { t, locale } = useI18n();` am Funktionsanfang.
2. `NavGroup` wird `{ label: string; title: string; items: NavItem[] }`. `label` ist die Sidebar-Form in Großschrift, `title` die Breadcrumb-Form.
3. Interner Helfer `navGroup(key, items)`: `title = t(key)`, `label = title.toLocaleUpperCase(locale.value)`. Die Locale speichert die Titelform („SERP Tracking“, „OnPage“), Großschrift wird abgeleitet. `CASED` und `titleCase` entfallen, denn sie funktionieren nur für bekannte Wörter.
4. Alle Item-Labels werden `t("nav.…")`, die `to:`-Zeilen bleiben wörtlich gleich.
5. Die zwei Inline-Gruppen im Breadcrumb laufen **verbindlich** über denselben Helfer: `navGroup("nav.groups.properties", globalNav.value)` (als `computed` `globalGroup`, weil die Sidebar daraus `globalGroupLabel` liest) und `navGroup("nav.groups.settings", bottomNav.value)`. Keine hartcodierten Großbuchstaben-Strings und kein `title` gleich dem Großschrift-`label`, sonst läse der deutsche Breadcrumb „EINSTELLUNGEN › Settings“ statt „Einstellungen › Settings“.
6. Breadcrumb: `const parent = group.title;`. Die Einträge Annotationen und Properties nutzen als Item-Label denselben Schlüssel wie ihre Gruppe, damit die Dublettenregel (Z. 220) in jeder Sprache greift.

**Stufe 2 (`AppSidebar.vue`, freigegeben):** `:89`, `:125`, `:131` auf `t("nav.sidebar.…")`, `:101` auf `t("nav.groups.properties")`, `:168` auf die von `useAppNav` gelieferte Großschrift-Form `globalGroupLabel`; `const { t } = useI18n()` steht im Sidebar-Setup vor dem `await`. Die Texte „SEO Dashboard“, „Breadcrumb“ und „Account“ sind in beiden Sprachen gleich und bleiben außen vor.

**Schichten:** nur Frontend und Locale-Dateien, `server/` bleibt unberührt, ESLint-Schichtregeln sind nicht betroffen. Kein Datenmodell, keine Migration, keine API.

**A9a:** Der Schlüssel `nav.searchConsole.opportunities` ist reserviert und wird nicht vorab angelegt (die Waisenprüfung würde ihn ablehnen). Der Nachtrag sind ein Eintrag hinter „Keyword-Gruppen“ (`useAppNav.ts:72-76`), je eine Zeile in `de.ts` und `en.ts` und eine Zeile in der Referenzliste des Tests. Route und Text legt A9a fest; eine A9a-Spec lag beim Schreiben noch nicht im Checkout.

## 4. Texte und i18n

Neuer Top-Level-Block `nav`, direkt vor `common` (`de.ts:435`, `en.ts:424`), nicht am Dateiende, wo parallele Maßnahmen anhängen.

| Schlüssel                                         | de                    | en               |
| ------------------------------------------------- | --------------------- | ---------------- |
| `nav.groups.dashboard`                            | Dashboard             | Dashboard        |
| `nav.groups.searchConsole`                        | Search Console        | Search Console   |
| `nav.groups.serpTracking`                         | SERP Tracking         | SERP Tracking    |
| `nav.groups.onpage`                               | OnPage                | OnPage           |
| `nav.groups.annotations`                          | Annotationen          | Annotations      |
| `nav.groups.properties`                           | Properties            | Properties       |
| `nav.groups.settings`                             | Einstellungen         | Settings         |
| `nav.dashboard.performance`                       | Performance           | Performance      |
| `nav.searchConsole.overview`                      | Übersicht             | Overview         |
| `nav.searchConsole.queries`                       | Suchanfragen          | Queries          |
| `nav.searchConsole.pages`                         | Seiten                | Pages            |
| `nav.searchConsole.groups`                        | Keyword-Gruppen       | Keyword groups   |
| `nav.serpTracking.overview`                       | Übersicht             | Overview         |
| `nav.serpTracking.keywords`                       | Keywords              | Keywords         |
| `nav.serpTracking.groups`                         | Gruppen               | Groups           |
| `nav.serpTracking.competitors`                    | Competitors           | Competitors      |
| `nav.serpTracking.settings`                       | Einstellungen         | Settings         |
| `nav.onpage.overview`                             | Übersicht             | Overview         |
| `nav.onpage.pages`                                | Seiten                | Pages            |
| `nav.onpage.pageGroups`                           | Seitengruppen         | Page groups      |
| `nav.onpage.sitemaps`                             | Sitemaps              | Sitemaps         |
| `nav.bottom.projectSettings`                      | Projekt-Einstellungen | Project settings |
| `nav.bottom.account`                              | Settings              | Settings         |
| `nav.bottom.admin`                                | Admin                 | Admin            |
| `nav.sidebar.selectProperty` (Stufe 2, umgesetzt) | Property wählen       | Select property  |
| `nav.sidebar.allProperties` (Stufe 2, umgesetzt)  | Alle Properties       | All properties   |
| `nav.sidebar.addProperty` (Stufe 2, umgesetzt)    | Property hinzufügen   | Add property     |

Mehrfachnutzung: Die Gruppen-Schlüssel `nav.groups.annotations` und `nav.groups.properties` dienen zugleich als Item-Label der Einträge „Annotationen“ (`useAppNav.ts`) und „Properties“ (`globalNav`), deshalb gibt es dafür keinen eigenen Item-Schlüssel (Dublettenregel, Abschnitt 3 Punkt 6). `nav.groups.properties` wird außerdem für die Dropdown-Überschrift der Sidebar verwendet, `nav.groups.settings` nur im Breadcrumb.

Unter `en` gilt für `/account`: Parent und Leaf heißen beide „Settings“, die Dublettenregel zeigt nur den Leaf. Unter `de` bleibt „Einstellungen › Settings“ wie heute.

## 5. Tests

**Neu: `app/composables/useAppNav.test.ts`** (Nuxt ignoriert `**/*.test.ts`, `nuxt.config.ts:67-72`). Stubs per `vi.stubGlobal`: `computed` (echt aus `vue`), `useRoute`, `useLocalePath`, `useAuth`, `useI18n`. Die Läufe decken drei Kontexte ab: Projekt mit Admin, Projekt ohne Admin, kein Projekt mit Admin. Jeder Lauf liest alle `computed` einschließlich `breadcrumb`, weil `nav.groups.settings` nur dort angefordert wird.

1. **Kein Klartext.** `t` liefert `"§" + key`. Jedes Item-`label` und jedes Gruppen-`title` beginnt mit `§nav.`, jedes Gruppen-`label` ist `title.toLocaleUpperCase()`. Ein neuer Eintrag mit Literal schlägt fehl, ohne dass der Test angepasst werden muss.
2. **Schlüssel existieren.** Jeder an `t` übergebene Schlüssel ist ein Blatt in `de` und `en` mit nichtleerem Wert.
3. **`nav`-Parität.** `flatten(de.nav)` gleich `flatten(en.nav)`. Das schließt die Lücke aus Abschnitt 2 für die Nav.
4. **Keine Waisen.** Jeder Schlüssel aus `de.nav` wird in den Läufen oder in `AppSidebar.vue` angefordert.
5. **Deutsch unverändert.** Referenzliste aller Labels aus Abschnitt 2 mit `de`-Locale, Gruppen in Großschrift.
6. **Reaktivität.** Stub-`t` liest eine echte `ref`; nach `locale.value = "en"` zeigt `projectNavGroups` englische Labels.
7. **Breadcrumb.** `/project/p/search-console/queries` ergibt Search Console › Suchanfragen, `/project/p/annotations` nur den Leaf, in `de` und `en`. `/en/account` ergibt nur „Settings“. Deutsche Inline-Gruppen (Review-Auflage 2, Ist-Zustand unverändert): `/account` ergibt „Einstellungen › Settings“, `/admin` (Admin-Lauf) „Einstellungen › Admin“, `/project/p/settings` „Einstellungen › Projekt-Einstellungen“, `/dashboard` nur das Blatt „Properties“.
8. **Sidebar.** `AppSidebar.vue` enthält keine der drei deutschen Texte mehr; jeder dort per `t("nav.…")` genutzte Schlüssel zählt für die Waisenprüfung (Fall 4) als angefordert, damit `nav.sidebar.*` mitgeprüft ist.

**Anzupassen:** `app-sidebar-sections.test.ts:14-22,63` und `project-annotations-ui.test.ts:188` prüfen die Schlüsselnamen (`navGroup("nav.groups.…"`, `nav.bottom.projectSettings`, `nav.groups.annotations`) statt der deutschen Literale. `project-dashboard-nav.test.ts` bleibt unverändert.

**Integrationstests:** keine. **Nur manuell** (Dev-Server startet der Nutzer): `/en/project/<id>/search-console` zeigt englische Sidebar und Breadcrumb, keine Hydration-Warnung in der Konsole, `/project/<id>/...` sieht aus wie vorher.

## 6. Akzeptanzkriterien

1. `useAppNav.ts` enthält keine Zuweisung `label: "…"` mit Literal mehr, `CASED` und `titleCase` sind entfernt.
2. Alle Schlüssel aus Abschnitt 4 (Stufe 1) stehen in `de.ts` und `en.ts`.
3. `AppTopbar.vue` ist ohne Diff; `AppSidebar.vue` ändert nur die in Abschnitt 3 genannten Stufe-2-Stellen.
4. `pnpm test:unit` ist grün, inklusive der acht neuen Fälle.
5. Ein testweise eingefügtes `label: "Foo"` in `useAppNav.ts` lässt Fall 1 scheitern.
6. `npx eslint .` und `pnpm typecheck` sind grün.
7. Die Titel der beiden Inline-Breadcrumb-Gruppen entstehen über `navGroup("nav.groups.properties", …)` und `navGroup("nav.groups.settings", …)`; der deutsche Breadcrumb unter `/account`, `/admin` und `/dashboard` bleibt „Einstellungen › Settings“, „Einstellungen › Admin“, „Properties“ (Testfall 7).
8. Manuelle Prüfung aus Abschnitt 5 durchgeführt und im Bericht vermerkt, oder ausdrücklich als offen gemeldet.

## 7. Risiken, offene Fragen, Nicht-Umgesetztes

**Risiken:** `toLocaleUpperCase` ändert Sonderfälle wie „ß“; die Liste enthält keins, und Fall 5 fängt Änderungen ab. Quelltext-Tests anderer Maßnahmen, die deutsche Nav-Labels in `useAppNav.ts` suchen, würden brechen; heute gibt es außer den genannten keine.

**Offene Fragen:**

1. **Besitzgrenze `AppSidebar.vue`.** Entschieden: D4 besitzt die Datei, Stufe 2 wird umgesetzt.
2. **A9a-Nachtrag.** A9a darf `useAppNav.ts` nicht ändern. Wer den Eintrag nach dem Merge von D4 setzt, ist offen. Entschieden: Der Auftraggeber ergänzt den Eintrag nach der Umsetzung von D4.
3. **Gesamtparität.** `expect(flatten(de)).toEqual(flatten(en))` wäre ein Einzeiler in `locale-parity.test.ts` und liefe heute grün, liegt aber außerhalb von D4. Entschieden: nach Abschluss von Phase 0, nicht in D4.

**Folgearbeit, nicht in D4.** Heuristik: Umlaute oder häufige deutsche Wörter in String-Literalen und Template-Text, ohne Tests, Locale-Dateien und `components/ui`. Ergebnis außerhalb von Nav und Sidebar: **353 Treffer in 47 Dateien** (192 davon mit Umlaut). Das ist eine grobe Untergrenze, einzelne Wörter ohne Umlaut werden nicht erfasst. Mit `P/` = `app/pages/project/[project]/`, `C/` = `app/components/app/`:

- 10 oder mehr: `P/search-console/keywords/[query].vue` 29, `P/onpage/pages/groups/[groupId].vue` 25, `P/onpage/pages/[slug].vue` 22, `P/settings/syncs.vue` 21, `P/index.vue` 20, `P/search-console/groups/[groupId].vue` 18, `app/pages/dashboard.vue` 17, `P/settings/index.vue` 17, `P/search-console/index.vue` 16, `C/PrototypeTrendChart.vue` 13, `P/search-console/groups/index.vue` 11, `C/AnnotationDetailModal.vue` 10, `P/search-console/pages/index.vue` 10.
- 5 bis 9: `C/DailyPerformanceDrilldown.vue` 8, `P/daily-performance/[date].vue` 8, `P/onpage/index.vue` 8, `C/KeywordGroupRuleBuilderNode.vue` 7, `C/SerpLocationPicker.vue` 7, `P/search-console/queries.vue` 7, `C/KeywordGroupForm.vue` 6, `C/TrackedKeywordGroupForm.vue` 6, `P/annotations.vue` 6, `C/GscPropertySelectApp.vue` 5, `P/gsc-select.vue` 5.
- 1 bis 4: `C/PageGroupForm.vue` 4, `C/PrototypeDateRangeFilter.vue` 4, `app/utils/keyword-group-rule-display.ts` 4, `C/GscPropertySelectOnboarding.vue` 3, `app/data/pages.ts` 3, `app/pages/admin/dataforseo.vue` 3, `P/onpage/pages/groups/index.vue` 3, `app/utils/project-keyword-target-pages.ts` 3, `app/utils/project-performance-filters.ts` 3, `C/CwvDistribution.vue` 2, `app/data/projects.ts` 2, `P/onpage/pages/index.vue` 2, `P/onpage/sitemaps/[sitemapCuid].vue` 2, `P/onpage/sitemaps.vue` 2, `app/utils/project-page-status.ts` 2, `app/utils/prototype-data-table-sort.ts` 2, `C/AnnotationLinkEditor.vue` 1, `C/CwvBadge.vue` 1, `C/DistributionBars.vue` 1, `C/PropertyCard.vue` 1, `C/PrototypeDataTable.vue` 1, `C/SourceStatusStrip.vue` 1, `app/data/sitemaps.ts` 1.

Zusätzlich, von der Heuristik nicht erfasst: `title` in `definePageMeta` auf 43 Seiten (27 mit festem Klartext, 16 bereits als Schlüssel; Zählung per Klammerabgleich über alle `app/pages/**/*.vue`, 51 Seiten rufen `definePageMeta` auf; die Review nannte 48 mit gröberer Zählung), sichtbar über `app/app.vue:12`, und die Fußzeile der Sidebar, `app/utils/project-last-updated.ts:1,17-36` („Letzte Aktualisierung“, festes `de-DE`). Unter `/en` bleiben diese Texte deutsch; das Kriterium aus dem Plan („Englisch zeigt englische Navigation“) gilt nur für die Navigation.

## 8. Berührte Dateien und Aufwand

Stufe 1 (innerhalb der Besitzgrenze):

- `app/composables/useAppNav.ts`
- `app/composables/useAppNav.test.ts` (neu)
- `app/components/app/app-sidebar-sections.test.ts`
- `app/pages/project-annotations-ui.test.ts` (nur Z. 188)
- `i18n/locales/de.ts`, `i18n/locales/en.ts` (nur Block `nav`)

Stufe 2 (freigegeben): `app/components/app/AppSidebar.vue`.

**Aufwand:** Stufe 1 ca. 0,75 PT, Stufe 2 ca. 0,25 PT, zusammen 1 PT.
