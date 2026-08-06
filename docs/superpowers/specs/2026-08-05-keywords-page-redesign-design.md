# Keywords-Seite — Redesign

Date: 2026-08-05
Branch: `feat/serp-ui-overhaul`
Surface: `app/pages/project/[project]/serp-tracking/keywords/index.vue`

## Problem

Die Seite wurde am 03.08. als "pure tabular listing" gebaut
(`2026-08-03-serp-tracking-ui-redesign-design.md`, Abschnitt 2). Im Betrieb mit
echten Daten trägt die Tabelle ihre Breite nicht.

**Vier von zehn Spalten sind konstant.** Gerät, Häufigkeit, Status und Zuletzt
gemessen zeigen bei jeder Zeile denselben Wert. Sie belegen zusammen rund ein
Drittel der Tabellenbreite für null Unterscheidung. Häufigkeit und Status sind
Einstellungen, keine Messwerte — sie gehören nicht in eine Analyse-Tabelle.

**Zwei leere Zustände rendern identisch.** `index.vue:175` mappt sowohl
`pending` (noch nie gemessen) als auch `position === null` (gemessen, nicht in
den Ergebnissen) auf `"—"`. Die Unterscheidung liegt im DTO (`pending: boolean`,
`list.ts:117`) und wird in der Anzeige weggeworfen. Sechs von elf Zeilen sehen
dadurch aus wie ein Defekt statt wie ein Messergebnis.

**Die Ranking-URL beantwortet die falsche Frage.** Die Spalte zeigt einen
gekürzten Pfad. Die eigentliche Frage — rankt die _richtige_ Seite für dieses
Keyword — lässt sich an einem Pfad nicht beantworten. Der Title des rankenden
Ergebnisses liegt in `list.ts` bereits geladen vor (`currentItem`, Feld `title`
auf `SerpResultItem`) und wird verworfen.

**Wettbewerb fehlt vollständig.** Das Projekt trackt fünf Competitors mit
45–64% Coverage. Auf der Keywords-Liste ist davon nichts sichtbar, obwohl
`matchKeywordCompetitors` existiert und die dafür nötigen SERP-Items in `list.ts`
schon im Speicher liegen.

**Zeilennavigation funktioniert, sieht aber nicht so aus.** `rowTo` ist gesetzt
und `navigateToRow` löst korrekt aus. Aber die Zeile ist kein `<a>`: kein
Cmd-Klick, kein Mittelklick, keine Ziel-URL in der Statusleiste. `role="link"`
auf dem `<tr>` (`PrototypeDataTable.vue:222`) zerstört zusätzlich die
Tabellensemantik für Screenreader.

**Die Δ-Spalte ist strukturell leer.** `change` braucht zwei gemessene Tage
(`list.ts:81`). Solange nur eine Messung existiert, sind alle Werte `null` und
die Spalte rendert ausschließlich Bindestriche.

## Entscheidungen

| Frage              | Entscheidung                                                                         |
| ------------------ | ------------------------------------------------------------------------------------ |
| Zeilen-Anatomie    | Eigene zweizeilige Spalte „Rankende Seite" (Title + Pfad)                            |
| Competitor-Zelle   | Bester getrackter Competitor mit Rang + Anzahl der voraus liegenden                  |
| Filterleiste       | Segmented Control für Status, übrige Filter im Popover, aktive Filter als Chips      |
| Ungerankte Zeilen  | Kein Sonderblock, keine Trennzeile — normale Zeilen                                  |
| Leere Zustände     | „nicht gelistet" / „nicht gemessen" statt „—"                                        |
| Default-Sortierung | Rang aufsteigend, Sekundärschlüssel Volumen absteigend                               |
| Δ-Spalte           | Wird erst gerendert, wenn mindestens ein geladenes Keyword ein `change !== null` hat |
| Aggregation        | Kein KPI-Streifen — bleibt auf der Rankings-Seite                                    |

## 1. Spaltenmodell

Elf Spalten werden sieben.

| Spalte         | Ausrichtung | Inhalt                                                                                                                  |
| -------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------- |
| Auswahl        | —           | Checkbox, unverändert                                                                                                   |
| Keyword        | links       | Keyword als `<a>` zur Detailseite; Mobile-Icon nur bei `device === "mobile"`; Pausiert-Badge nach Regel aus Abschnitt 4 |
| Rang           | rechts      | Zahl, oder „nicht gelistet", oder „nicht gemessen"                                                                      |
| Δ              | rechts      | Nur wenn mindestens ein geladenes Keyword einen Wert hat                                                                |
| Volumen        | rechts      | unverändert                                                                                                             |
| Rankende Seite | links       | Zeile 1: Title + ↗ · Zeile 2: Pfad + Kannibalisierungs-Warnung                                                          |
| Competitor     | links       | Zeile 1: `#Rang domain` · Zeile 2: Abstand + Anzahl voraus                                                              |
| SERP           | links       | Feature-Icons, gestapelt, gedämpft                                                                                      |

**Entfallen:** Gerät, Häufigkeit, Status, Zuletzt gemessen, Ranking-URL (geht in
„Rankende Seite" auf).

Die Bedingung für die Δ-Spalte prüft **alle geladenen** Keywords, nicht die
gefilterte Teilmenge. Sonst würde die Spalte beim Filtern erscheinen und
verschwinden und dabei die Spaltenbreiten der ganzen Tabelle verschieben.

Gerät, Häufigkeit und Status werden zu Filtern (Abschnitt 4). „Zuletzt gemessen"
wird eine einzelne Zeile in der Kopfleiste, weil der Wert projektweit gilt und
nicht pro Zeile variiert.

### Mobile-Kennzeichnung

`serp_keywords_unit_unique` ist `(normalizedKeyword, locationCode, languageCode,
device)`. Dasselbe Keyword für Desktop und Mobile erzeugt zwei
`serp_keywords`-Zeilen und damit zwei Zeilen in derselben Projektliste. Ohne
Gerät-Spalte wären das zwei optisch identische Zeilen mit verschiedenen Rängen.

Deshalb: ein Mobil-Icon direkt am Keyword, ausschließlich bei
`device === "mobile"`. Reine Desktop-Projekte sehen davon nichts, gemischte
Projekte behalten die Unterscheidbarkeit ohne eine eigene Spalte.

## 2. Leere Zustände in der Rang-Spalte

Drei Zustände, drei Darstellungen:

| Zustand        | Bedingung                       | Rang-Zelle       | Rankende Seite |
| -------------- | ------------------------------- | ---------------- | -------------- |
| gerankt        | `position !== null`             | `18`             | Title + Pfad   |
| nicht gelistet | `!pending && position === null` | „nicht gelistet" | „—"            |
| nicht gemessen | `pending === true`              | „nicht gemessen" | „—"            |

„Nicht in den Top 100" erscheint nicht im Label. Die Abrufbreite ist ein
Implementierungsdetail (DataForSEO-Default, siehe `schema.postgres.ts:1453`), das
der Nutzer nicht kennt. Falls ein Hinweis nötig wird, gehört er in ein `title`-
Attribut, nicht in den sichtbaren Text.

## 3. Sortierung

Default: **Rang aufsteigend**. Sortierung bleibt per Header-Klick umschaltbar
(bestehendes Verhalten von `PrototypeDataTable`).

Die Rang-Spalte hat drei Sortierklassen, aber nur einen Anzeigewert.
`compareTableCellValues` sortiert Strings alphabetisch — „nicht gelistet" und
„nicht gemessen" würden vor jede Zahl rutschen. Deshalb braucht die Tabelle
einen vom Anzeigewert getrennten Sortierwert.

Sortierregeln:

- Gerankte Zeilen sortieren nach `position`.
- „Nicht gelistet" sortiert hinter jede gerankte Zeile.
- „Nicht gemessen" sortiert **immer ans Ende**, unabhängig von Sortierrichtung
  und aktiver Spalte. Es ist kein Ergebnis, sondern ein fehlendes Ergebnis, und
  gehört nicht in die Rangfolge.
- Bei Gleichstand entscheidet Volumen absteigend. Das betrifft vor allem den
  „nicht gelistet"-Block, in dem sonst die Einfügereihenfolge gilt.

`sortedByPosition` in der Page entfällt — die Sortierung wandert vollständig in
die Tabellenkomponente, damit sie einen Header-Klick überlebt.

## 4. Filterleiste

Aufbau von links nach rechts:

1. Suchfeld (unverändert)
2. Segmented Control: Aktiv | Pausiert | Alle — ersetzt das Status-`<select>`
3. Button „Filter" mit Zähler der aktiven Filter, öffnet ein Popover
4. rechtsbündig: „`n` von `m` Keywords · zuletzt gemessen `<relativ>`"

Im Popover: Gruppe, Gerät, Häufigkeit.

Unter der Leiste eine Chip-Zeile mit je einem entfernbaren Chip pro gesetztem
Filter plus „alle zurücksetzen". Die Zeile existiert im DOM nur, wenn mindestens
ein Filter gesetzt ist.

**Warum Status offen bleibt:** `statusFilter` steht per Default auf `"active"`.
Die Seite filtert also schon beim ersten Aufruf, ohne das anzuzeigen. Ein
verstecktes Status-Steuerelement macht aus diesem stillen Default die häufigste
Support-Frage („meine Keywords sind weg"). Der Zähler „`n` von `m`" macht
denselben Default zusätzlich sichtbar, ohne ihn aufzugeben.

**Status als Badge:** keine eigene Spalte. In den Filterzuständen „Pausiert" und
„Alle" trägt die Keyword-Zelle einen Pausiert-Badge neben dem Keyword; aktive
Keywords bekommen keinen Badge. Im Zustand „Aktiv" wird gar kein Badge
gerendert, weil er dort bei 100% der Zeilen identisch wäre.

Der Status erscheint nicht als Chip — er hat mit dem Segmented Control bereits
ein permanent sichtbares Steuerelement. Chips gibt es nur für die Filter aus dem
Popover.

**Häufigkeit-Feedback:** `AppKeywordBulkActionBar` schreibt per `@set-frequency`
auf die Auswahl. Ohne sichtbare Häufigkeit wäre das ein Schreibvorgang ohne
Sichtprüfung. Nach erfolgreichem Bulk-Write setzt die Seite den
Häufigkeit-Filter auf den geschriebenen Wert, sodass das Ergebnis unmittelbar
sichtbar ist.

## 5. Datenfluss

### DTO-Erweiterung

`TrackedKeywordDto` (`shared/types/serp-rankings.ts:65`) bekommt zwei Felder:

- `rankingTitle: string | null` — Title des eigenen rankenden Ergebnisses
- `topCompetitor: { domain: string; rank: number; placesAhead: number | null } | null`
- `competitorsAhead: number` und `competitorsOnSerp: number` — Basis für
  „3 von 5 voraus"

### `server/services/serp/list.ts`

Beide Ergänzungen arbeiten auf bereits geladenen Daten. `currentItems` wird
heute schon für `ownItemForDomain` und `ownDuplicateUrls` materialisiert; der
teure Teil (JSONB laden und parsen) ist bezahlt.

- `rankingTitle` ist `currentItem?.title ?? null` — ein Feldzugriff.
- Die Competitor-Felder entstehen aus `matchKeywordCompetitors(tracked, currentItems,
currentRank, avgPositionByDomain)`. Die Funktion existiert bereits und wird
  von der Detailseite genutzt.
- Die getrackten Competitor-Domains werden **einmal pro Request** geladen, nicht
  pro Keyword. Ohne getrackte Competitors bleiben die Felder `null` / `0` und es
  wird nichts berechnet.

Der beste Competitor ist der mit dem niedrigsten nicht-`null`-Rang.
`competitorsAhead` zählt die Competitors mit `rank < ownRank`; ist die eigene
Position `null`, zählen alle gelisteten Competitors als voraus.
`competitorsOnSerp` zählt die Competitors mit `rank !== null`.

### Leerzustand der Competitor-Zelle

Kein getrackter Competitor überschreitet 64% Coverage. Die Zelle ist bei jedem
dritten bis zweiten Keyword leer — das ist der Normalfall, nicht der Randfall.
Leerdarstellung: „keiner getrackt gelistet", gedämpft, kursiv. Bei null
getrackten Competitors im Projekt wird die Spalte gar nicht gerendert.

## 6. Komponentenänderungen

### `AppPrototypeDataTable`

- **Sortierwert getrennt vom Anzeigewert.** Neue optionale Prop, über die eine
  Zeile pro Spalte einen numerischen Sortierschlüssel liefern kann. Ohne
  Angabe gilt weiter `compareTableCellValues` auf dem Anzeigewert, damit
  bestehende Aufrufer unverändert funktionieren.
- **Zeilen-Anker statt `role="link"`.** `role="link"` und `tabindex` auf dem
  `<tr>` entfallen. Stattdessen rendert die erste inhaltliche Zelle ein `<a>` mit
  echtem `href`, das per Stretched-Link die Zeilenfläche abdeckt. Der bestehende
  `@click`-Handler entfällt damit; Cmd-/Mittelklick und Statusleiste funktionieren
  wieder, und die Tabellensemantik bleibt intakt.
- **Zeilen-Ende-Sortierung.** Zeilen können als „immer ans Ende" markiert werden,
  für „nicht gemessen".

Die Änderungen sind additiv. `PrototypeDataTable` wird von mehreren Seiten
genutzt; bestehende Aufrufer dürfen nicht angepasst werden müssen.

### Neue Zellkomponenten

- `AppKeywordRankCell` — Zahl / „nicht gelistet" / „nicht gemessen"
- `AppRankingPageCell` — Title + ↗ + Pfad + Kannibalisierungs-Warnung
- `AppKeywordCompetitorCell` — bester Competitor + Abstand + Anzahl voraus
- `AppKeywordFilterBar` — Segmented Control, Popover, Chips, Zähler

Die Page selbst schrumpft: `sortedByPosition`, `formatLastMeasured` (wandert in
die Filterleiste), die Spaltendefinitionen für Gerät/Häufigkeit/Status und deren
`rowFor`-Zweige entfallen.

## 7. SERP-Features

„Related" wird aus der Anzeige entfernt. Das Feature ist bei 11 von 11 Keywords
präsent und trennt damit nichts. Es bleibt im DTO und auf der Detailseite.

Die übrigen Features rendern als Icon plus Kurzlabel, vertikal gestapelt statt
als umbrechende Badge-Wolke, in gedämpfter Schrift statt in der Akzentfarbe.
Mehr als drei werden zu „+`n`" zusammengefasst, die vollständige Liste steht auf
der Detailseite.

`featureOwnership` steht auf der Liste nicht zur Verfügung — das DTO trägt nur
`features: SerpFeatureFlag[]`, also reine Präsenz. Die Zelle behauptet deshalb
keine Ownership; „Local" heißt „ein Local Pack war da", nicht „du bist drin".

## 8. Kein KPI-Streifen

Die Aufteilung aus dem Spec vom 03.08. gilt weiter: Rankings ist Überblick und
Aggregation, Keywords ist die tabellarische Liste. Ein KPI-Block auf dieser
Seite wäre dieselbe Doppelung, die auf der Rankings-Seite gerade entfernt wurde.

Die einzige Aggregation hier ist die Zeile „`n` von `m` Keywords · zuletzt
gemessen `<relativ>`" in der Filterleiste — sie erklärt den aktiven Filter und
ersetzt die entfallene Spalte „Zuletzt gemessen".

## 9. i18n

Neue Schlüssel unter `serp.keywordsPage` in `i18n/locales/de.ts` und `en.ts`:

- `rank.notListed`, `rank.notMeasured`
- `columns.rankingPage`, `columns.competitor`, `columns.serpFeatures`
- `competitor.noneOnSerp`, `competitor.placesAhead`, `competitor.aheadOfYou`,
  `competitor.behindYou`
- `filterBar.filters`, `filterBar.resetAll`, `filterBar.countOfTotal`,
  `filterBar.lastMeasured`
- `deltaColumn.pendingSecondMeasurement`

Entfallende Schlüssel (`columns.device`, `columns.frequency`, `columns.status`,
`columns.lastMeasured`, `columns.rankingUrl`) werden entfernt, sofern sie
nirgends sonst verwendet werden.

## 10. Tests

`app/pages/project-serp-keywords-management.test.ts` deckt die Seite ab. Zu
ergänzen:

- Rang-Zelle rendert „nicht gelistet" bei `pending: false, position: null` und
  „nicht gemessen" bei `pending: true` — als zwei getrennte Assertions, damit die
  Zustände nicht wieder zusammenfallen können.
- Δ-Spalte fehlt im DOM, wenn alle `change` `null` sind; sie erscheint, sobald
  eine Zeile einen Wert hat.
- „Nicht gemessen"-Zeilen stehen am Ende, auch nach einem Header-Klick auf eine
  andere Spalte.
- Sekundärsortierung nach Volumen innerhalb gleicher Ränge.
- Keyword-Zelle rendert ein `<a>` mit korrektem `href`; das `<tr>` trägt kein
  `role="link"` mehr.
- Competitor-Spalte fehlt vollständig, wenn das Projekt keine Competitors
  trackt.
- Entfernte Spalten sind nicht mehr im DOM.

Für `server/services/serp/list.ts`: `rankingTitle` wird aus dem eigenen Item
übernommen; `topCompetitor` ist `null`, wenn kein getrackter Competitor auf dem
SERP gelistet ist; `competitorsAhead` zählt bei eigener Position `null` alle
gelisteten Competitors.

## Nicht in diesem Umfang

- Rankings-, Gruppen- und Detailseite bleiben unverändert.
- Die CTR-Kurve (`VISIBILITY_WEIGHTS`) wird nicht angefasst. Ein „Chance"-Score
  wäre bei ausschließlich Rängen jenseits von 10 zahlenidentisch mit dem reinen
  Volumen und damit heute keine eigene Aussage.
- Kein neuer Endpunkt. Alle Ergänzungen entstehen in `list.ts` aus bereits
  geladenen Daten.
- Keine Änderung an Messfrequenz, Abrufbreite oder Datenerfassung.
