# Review: Navigationsbeschriftungen in den Locale-Dateien (D4)

**Geprüfte Spec:** `docs/superpowers/specs/2026-11-10-nav-i18n-design.md` · **Stand Code:** `068cdf2` · **Rolle:** unabhängiger Reviewer, nur lesend

## Urteil

**FREIGABE MIT AUFLAGEN.**

Die Spec ist fachlich tragfähig, schichtenneutral und bleibt innerhalb der Besitzgrenze. Alle tragenden Ist-Zustand-Aussagen habe ich im Code nachgeschlagen und bestätigt gefunden (siehe unten); keine falsche Annahme wie im ersten Bericht. Die deutsche Anzeige bleibt mit dem gewählten Verfahren (Titelform speichern, Großschrift per `toLocaleUpperCase` ableiten) zeichengleich. Zwei Lücken betreffen aber genau die Garantie „Deutsch unverändert“ am Breadcrumb und sind weder im Entwurf festgelegt noch durch einen Test abgesichert. Beide müssen vor der Umsetzung geschlossen werden, sonst kann eine typkonforme, grüne Implementierung die deutsche Breadcrumb-Elternzeile stillschweigend verfälschen.

## Blockierende Befunde

### 1. Titel der zwei Inline-Breadcrumb-Gruppen (PROPERTIES, EINSTELLUNGEN) ist nicht festgelegt

**Spec:** Abschnitt 3, Änderung 2 („`NavGroup` wird `{ label; title; items }`“) und Änderung 5 („`const parent = group.title;`“). **Code:** `app/composables/useAppNav.ts:206` (`{ label: "PROPERTIES", items: globalNav.value }`) und `:210` (`{ label: "EINSTELLUNGEN", items: bottomNav.value }`). Diese beiden Gruppen werden nicht über `navGroup(key, items)` erzeugt, sondern inline im `breadcrumb`-`computed`. Nach Einführung von `title` in `NavGroup` muss jede der beiden ein `title` setzen, sonst bricht `pnpm typecheck` (das fängt das Fehlen immerhin ab) — aber die Spec sagt nicht, **welchen Wert**. Setzt der Entwickler `title` typkonform gleich dem Großschrift-`label` (`"EINSTELLUNGEN"`, `"PROPERTIES"`), liefert der Breadcrumb unter `/account`, `/admin` und `/dashboard` als Eltern „EINSTELLUNGEN“/„PROPERTIES“ statt des heutigen „Einstellungen“/„Properties“ (heute via `titleCase(group.label)`, `useAppNav.ts:217`). Das ist eine sichtbare deutsche Regression, die kein geplanter Test erkennt (Fall 5 prüft Labels, Fall 7 prüft diese Gruppen nicht in `de`).

**Korrektur:** In Abschnitt 3 ausdrücklich festhalten, dass die Inline-Gruppen über denselben Helfer laufen, d. h. `navGroup("nav.groups.properties", globalNav.value)` bzw. `navGroup("nav.groups.settings", bottomNav.value)`, womit `title = t(key)` (Titelform) und `label = title.toLocaleUpperCase(locale.value)`. Die Schlüssel `nav.groups.properties`/`nav.groups.settings` existieren bereits in Abschnitt 4.

### 2. Fall 7 sichert die deutsche Breadcrumb-Elternzeile der Inline-Gruppen nicht ab

**Spec:** Abschnitt 5, Testfall 7 prüft `search-console/queries` (de), `annotations` (nur Leaf) und `/en/account` → „Settings“, sowie Abschnitt 4: „Unter `de` bleibt ‚Einstellungen › Settings‘ wie heute.“ **Lücke:** Für den bottomNav-/globalNav-Pfad (`useAppNav.ts:166-189`, `157-164`) wird die deutsche Elternzeile nie geprüft. Gerade dieser Pfad ist der aus Befund 1 gefährdete. Ohne Assertion kann eine falsche Titelwahl die sieben Fälle grün passieren lassen und trotzdem „EINSTELLUNGEN › Settings“ rendern.

**Korrektur:** Fall 7 um deutsche Erwartungen für die Inline-Gruppen erweitern: `/account` (de) → „Einstellungen › Settings“, `/admin` (de, Admin-Lauf) → „Einstellungen › Admin“, `/dashboard` (de, kein Projekt) → nur Leaf „Properties“. Damit ist die Zeichengleichheit auch für diese drei Breadcrumbs festgenagelt.

## Nicht blockierende Befunde

1. **Pfadangabe `AdminSidebar.vue` ungenau.** Spec Abschnitt 2 (i18n-Konvention) und 3 verweisen auf „`AdminSidebar.vue:17`“. Zeile 17 ist korrekt (`label: t("admin.nav.dashboard")`), die Datei liegt aber unter `app/components/admin/AdminSidebar.vue`, nicht unter `app/components/app/` (die Kürzel-Konvention `C/` der Spec = `components/app/`). Nur zur Vermeidung von Verwechslung; die Aussage selbst stimmt.
2. **„`title` in `definePageMeta` auf 18 Seiten“ (Abschnitt 7) ist zu niedrig.** Ich zähle 48 Seiten unter `app/pages` mit einem `title:` im `definePageMeta`. Betrifft nur den ausdrücklich außerhalb von D4 liegenden Folgearbeits-Abschnitt, ändert nichts am Umfang, sollte aber nicht als belegte Zahl stehen bleiben („mindestens“ oder korrigieren).
3. **Abschnitt 4 könnte die Mehrfachnutzung der Gruppen-Schlüssel sichtbarer machen.** Dass die Item-Labels „Annotationen“ (`useAppNav.ts:150`) und „Properties“ (`:161`) bewusst denselben Schlüssel wie ihre Gruppe verwenden, steht nur in Abschnitt 3, Änderung 5. In der Schlüsseltabelle (Abschnitt 4) fehlt ein Item-Eintrag für beide, was beim Querlesen wie eine Lücke wirkt. Eine Fußnote an der Tabelle würde Rückfragen vermeiden.

## Was ich geprüft habe und wie

Alle Prüfungen lesend im Checkout `t3-0136a890`.

- **Literal- und Schlüsselzählung.** `useAppNav.ts` enthält exakt die 26 angegebenen Literale: 19 Item-Labels (`:48–:185`), 5 Großschrift-Gruppen (`:43,:54,:80,:116,:145`), `PROPERTIES` (`:206`), `EINSTELLUNGEN` (`:210`). Die Schlüsselplanung (Abschnitt 4) deckt sich: 7 Gruppen + 17 eigene Item-Schlüssel (19 Item-Labels minus die zwei gruppengeteilten) = 24 (Stufe 1), +3 `nav.sidebar.*` (Stufe 2). Stimmt.
- **Zeichengleichheit Deutsch.** Für jede Gruppe geprüft: gespeicherte Titelform `.toLocaleUpperCase()` ergibt das heutige Großschrift-Label (`Dashboard→DASHBOARD`, `Search Console→SEARCH CONSOLE`, `SERP Tracking→SERP TRACKING`, `OnPage→ONPAGE`, `Annotationen→ANNOTATIONEN`, `Properties→PROPERTIES`, `Einstellungen→EINSTELLUNGEN`), und die Titelform entspricht exakt dem heutigen `titleCase(group.label)` für die Breadcrumb-Elternzeile. Kein `ß`, kein Umlaut, keine Akronym-Falle (SERP/GSC/CWV/OnPage) in den Gruppen-Titeln; `gsc`/`cwv` in `CASED` sind tatsächlich ungenutzt. Fall 5 (reale `de`-Locale) sichert das ab.
- **`useI18n` nach `await`.** Belegtes Vorbild: `index.vue:74` `await useProjectData(...)`, danach zahlreiche weitere `await` (`:588,:620,:640`), dann `:843` `useSerpKpiCards(...)`, das intern `useI18n()` am Funktionsanfang aufruft (`useSerpKpiCards.ts:39`). Dasselbe Muster wie der geplante Aufruf in `AppSidebar.vue:5-6`. `useI18n` ist Auto-Import (ohne Import in `useSerpKpiCards.ts` und `AdminSidebar.vue:12` genutzt), also per `vi.stubGlobal` stubbar.
- **Locale-Dateien.** `.ts`, nicht `.json` (`nuxt.config.ts:210,217`). Je 668 Blätter, Schlüsselmengen deckungsgleich (eigenes Skript, dieselbe `flatten`-Logik wie `locale-parity.test.ts`). Kein Top-Level-`nav` vorhanden. `common` bei `de.ts:435` / `en.ts:424` — Einfügeort bestätigt. `account.nav` (`de.ts:164`), `admin.nav` (`de.ts:199`) existieren.
- **Paritätstest.** `locale-parity.test.ts:13-36` prüft nur `serp.competitors` und `serp.competitors.detail`; ein Schlüssel unter `nav` wäre dort nicht abgedeckt. Aussage der Spec bestätigt.
- **Tests/Infra.** `@nuxt/test-utils`/`@vue/test-utils` nicht in `package.json` (nur `vitest ^4.1.10`); Unit-Projekt `environment: node`, erfasst `app/**/*.test.ts` und `i18n/**` (`vitest.config.ts`). Nuxt ignoriert `**/*.test.ts` (`nuxt.config.ts:67`). Die drei quelltextlesenden Tests bestätigt: `app-sidebar-sections.test.ts` (Section-Labels `:14-22`, „Projekt-Einstellungen“ `:63` brechen; `to:`/Pfad-Assertions bleiben), `project-annotations-ui.test.ts:188` („Annotationen“ bricht; `:187,:189` bleiben), `project-dashboard-nav.test.ts` prüft nur `to:`/`exact: true` und bleibt unverändert. Mock-Vorbild `useProjectData.test.ts:68-70` (`vi.stubGlobal("computed", computed)`, `useRoute` …) bestätigt und auf die geplanten Stubs übertragbar.
- **i18n-Strategie/SSR.** `nuxt.config.ts:203-220` setzt keine `strategy` und kein `ssr`; die Spec kennzeichnet `prefix_except_default` korrekt als „nicht verifiziert“ (nur Default von `@nuxtjs/i18n`).
- **Heuristik 353/47.** Grob nachgezählt: 45 Dateien unter `app/` (ohne Tests, `components/ui`, Locales, `useAppNav.ts`, `AppSidebar.vue`) mit Umlaut/`ß`, ~228 betroffene Zeilen. Deckt sich mit „47 Dateien, 192 mit Umlaut“ als grober Untergrenze (Nicht-Umlaut-Wörter erhöhen die Gesamtzahl auf 353). Plausibel. `project-last-updated.ts:1,17-36` nutzt bestätigt festes `de-DE` und „Letzte Aktualisierung“; `app/app.vue:11-18` liest `route.meta.title`.
- **Besitzgrenze.** Berührte Dateien (Abschnitt 8) liegen in D4 (`useAppNav.ts` + Tests, Nav-/Breadcrumb-Schlüssel in `de.ts`/`en.ts`); Stufe 2 `AppSidebar.vue` ist durch die Auftraggeber-Entscheidung gedeckt. Die drei offenen Fragen der Spec sind durch die vorgegebenen Entscheidungen (AppSidebar-Besitz, A9a-Nachtrag durch Auftraggeber, Gesamtparität nach Phase 0) beantwortet — keine offene Rückfrage mehr.

## Was ich nicht prüfen konnte

- **Laufzeitverhalten.** `node_modules` fehlt im Checkout; weder Vitest noch `eslint`/`typecheck` ausgeführt, kein Dev-Server (Regel). Reaktivität bei Sprachwechsel, SSR-Hydration und das tatsächliche `/en/...`-Routing sind nur statisch beurteilt — die Spec meldet das selbst als „nicht verifiziert“. Die geplanten Unit-Tests (Fälle 1–7) habe ich auf Umsetzbarkeit, nicht auf grünen Lauf geprüft.
- **Rückgabetyp von `useI18n().locale`.** Dass `locale.value` den BCP-47-tauglichen Code (`"de"`/`"en"`) liefert und nicht `"de-DE"`, ist aus `nuxt.config.ts` (`code: "de"`) abgeleitet, nicht zur Laufzeit bestätigt. Für `toLocaleUpperCase` ist beides unkritisch.
- **Exakte Treffermenge der Folgearbeit-Heuristik (353).** Nur grob reproduziert; die genaue Wortliste der Heuristik ist nicht dokumentiert, daher nur Plausibilitätsurteil.
