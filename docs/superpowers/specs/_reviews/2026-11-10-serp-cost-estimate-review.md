# Review: Kostenschätzung vor DataForSEO-Läufen (A2)

**Review-Datum:** 2026-11-10 · **Geprüfte Spec:** `docs/superpowers/specs/2026-11-10-serp-cost-estimate-design.md` · **Code-Stand:** `068cdf2` · **Reviewer:** unabhängig, nur lesend

## Urteil

**FREIGABE MIT AUFLAGEN.**

Die Spec ist außergewöhnlich gut belegt. Jede tragende Ist-Zustand-Aussage, die ich gegen den Code geprüft habe, stimmt; die Beispielrechnungen sind intern konsistent; die Preise stimmen mit der aktuellen öffentlichen DataForSEO-Preisliste überein, inklusive der Widerlegung des OpenSEO-Werts. Es gibt **keine blockierenden Befunde** — kein tragender Sachverhalt ist falsch, die Stufe 1 ist ohne Rückfragen umsetzbar. Die Freigabe trägt vier Auflagen (unten), die ohne erneute Review erledigt werden können.

## Blockierende Befunde

Keine.

## Auflagen (vor/bei Umsetzung zu erledigen, keine erneute Review nötig)

1. **Operatoren-Regel präzisieren.** Spec §3 (`serp-cost-estimate.ts`, `serpTaskUsd`) rechnet bei mehreren Operatoren `5 × operatorCount` (2 Operatoren → ×10). Die öffentliche Preisseite sagt „x5 base price per operator used", die Doku „charge per task will be multiplied by 5" (Singular). Die Wirkung mehrerer Operatoren ist öffentlich nicht eindeutig (die Spec kennzeichnet das korrekt unter „Nicht verifiziert"). **Auflage:** Default auf **flache ×5** setzen (`operatorCount > 0 ? 5 : 1`) — das ist die konservative, dokumentennahe Lesart und einfacher zu erklären; `5 × count` als Obergrenze ist nur haltbar, wenn real kompoundiert wird (5^count), was niemand belegt hat. Außerdem die **15 Operatoren enumerieren**: die Preisseite listet `site:`, `inurl:`, `intitle:`, `intext:`, `filetype:`, `link:`, `define:`, `id:`, `info:`, `inanchor:` plus die `allin*`-Varianten (`allinurl`/`allintitle`/`allintext`/`allinanchor`) — das sind 14, nicht „15"; die genaue Liste gehört in die Spec oder in einen Konstanten-Kommentar, damit die Erkennung testbar ist und keine Keywords mit Doppelpunkt fälschlich treffen (`define:` vs. Alltagstext).

2. **Neuen Composable gegen die Besitzgrenze ausweisen.** §8 begründet die Abweichungen von der Besitzgrenze (die eine Zeile in `serp-tracking/index.vue`, Stufe-2-Dateien), erwähnt aber den **neuen** `app/composables/useSerpCostEstimate.ts` nicht. Neue Dateien unter `app/composables/` sind nicht verboten, aber die Besitztabelle nennt sie nicht; ein Satz im Abgleich schließt die Lücke.

3. **Länge kürzen.** Die Spec liegt mit ~2200 Wörtern über der Vorgabe „max. ca. 3 Seiten, keine Füllsätze". Substanzlos kürzbar: (a) die fünfzeilige Lücken-Tabelle a–e in §2 — das ist Stufe-2-Begründung und Stufe 2 bleibt „vorerst nur Spec"; zwei Sätze reichen. (b) Der Stufe-2-Fließtext in §3 (Umlage, Migrations-Mechanik) überschneidet sich mit §8. (c) Die Wiederholung der berührten Dateien zwischen §3 und §8. Die Ehrlichkeits-Absätze („Nicht verifiziert", Risiken) bleiben.

4. **Zwei Zitate schärfen** (kein Sachfehler, nur Fundstellen): (a) „je Ort und Sprache ein Task … (`serp-volume-enqueue.ts:8`)" — die Gruppierung nach Ort+Sprache steht tatsächlich in `dataforseo.ts:685-692` (`buildVolumeTaskPostBody`); `serp-volume-enqueue.ts:8` ist nur der Monats-Guard-Kommentar. (b) Der Routen-Verweis „Muster wie `bulk-frequency.post.ts`" — diese Datei liegt unter `server/api/projects/[cuid]/tracked-keywords/`, die neue Route platziert die Spec direkt unter `[cuid]/`. Platzierung ist legitim, der Pfad sollte aber stimmen.

## Nicht blockierende Befunde / Hinweise

- **Monatsprognose-Worst-Case ist eine sehr lose Obergrenze.** `worst = 1 + MAX_RETRIES` (×3) unterstellt, dass _jede_ Messung _jedes_ Keywords den ganzen Monat zweimal nachläuft. Real passiert das nur bei Partial/Failed/Empty. Die UI beschriftet es korrekt als „höchstens", die Zahlen sind klein (AK2: 1,57 gegen 0,52). Erwähnenswert, kein Fehler — die „Obergrenze"-Rahmung ist durchgängig konsistent.
- **Per-Projekt-Prognose kann die Kontokosten über- und die reale Messhäufigkeit unterschätzen.** Die Prognose rechnet mit dem _eigenen_ Projekt-Takt und ignoriert, dass die technische Einheit real im schnellsten Takt aller Projekte misst (`schema.postgres.ts:1306-1309`). Das ist eine bewusste Entscheidung (kein Verrat fremder Projekte) und in §7 benannt. In Ordnung, aber die Prognose ist damit weder eine echte Ober- noch Untergrenze der Kontokosten, sondern „Eigenbedarf" — die Spec sagt das.
- **Volumen-Guard-Risiko korrekt und korrekt ausgelagert.** Der in §7 abgeleitete Tageskosten-Fall ist real: eine fehlende Antwortzeile in `importVolumeResult` (`import.ts:343-366`, hier verifiziert) erzeugt nie eine `keyword_search_volume`-Zeile, `selectPendingVolumeUnits` (`serp-keyword.repo.ts:151-183`, verifiziert) wählt sie dann täglich erneut. Richtig als eigene Folgemaßnahme markiert.

## Preisprüfung mit Quelle

Abgerufen **2026-11-10** über WebFetch (öffentliche Seiten, keine Anmeldung, kein API-Aufruf).

| Behauptung der Spec                               | Befund                                   | Quelle (wörtlich)                                                                                                                                                                                            |
| ------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0,0006 $ je Seite (10 Ergebnisse), Standard-Queue | **bestätigt**                            | Preisseite Google Organic: „Per SERP 10 results" = **$0.0006** (Standard queue; Priority = $0.0012). `https://dataforseo.com/pricing/serp/google-organic-serp-api`                                           |
| Tiefe 20 = 2 Seiten = 0,0012 $                    | **bestätigt**                            | 2 × $0.0006; FAQ: Tiefe wird auf die nächste Zehn aufgerundet (Tiefe 15 → 2 SERPs)                                                                                                                           |
| Jede weitere Seite = **voller** Grundpreis        | **bestätigt**                            | Tabelle: „+1 base price per each additional 10 results"                                                                                                                                                      |
| OpenSEO-Wert 0,00045 $ je Folgeseite              | **widerlegt**                            | Es gibt keinen rabattierten Folgeseiten-Preis; jede weitere 10er-Seite kostet den vollen Grundpreis                                                                                                          |
| Operatoren-Aufschlag Faktor 5                     | **bestätigt** (für _einen_ Operator)     | Tabelle: „x5 base price per operator used"; Doku `task_post`: „multiplied by 5". Mehrere Operatoren: öffentlich nicht eindeutig (siehe Auflage 1)                                                            |
| Volumen-Task 0,06 $ (Standard)                    | **bestätigt**                            | Preisseite Google Ads: „the price for setting a task is $0.06 in the Standard mode" (gilt für `/keywords_data/google_ads/*`, inkl. Search Volume). `https://dataforseo.com/pricing/keywords-data/google-ads` |
| Gerät: kein Aufschlag                             | **plausibel, nicht separat ausgewiesen** | Die Preisseite listet keinen Geräte-Multiplikator; `device` ist ein normaler `task_post`-Parameter. Kein Gegenbeleg gefunden                                                                                 |

**Fazit Preisprüfung:** Alle vier von der Spec in `serp-cost-prices.ts` festgelegten Werte (0,0006 $/Seite, Aufrundung auf Zehner, ×5 je Operator, 0,06 $/Volumen-Task) sowie die Behauptung „jede Folgeseite kostet den vollen Grundpreis" sind durch die aktuellen öffentlichen Preisseiten gedeckt. Der einzige offene Punkt ist die Wirkung _mehrerer_ Operatoren in einem Keyword, die DataForSEO öffentlich nicht eindeutig beschreibt und die die Spec selbst als „nicht verifiziert" kennzeichnet.

## Was ich geprüft habe und wie

Gegen den echten Code (`068cdf2`, nur gelesen):

- **Takt 30/7/1 und `isSerpKeywordDue`** — `shared/utils/serp-fetch-frequency.ts:21-25,49-61`: medium=7, low=30, high=immer. ✓
- **DEFAULT_SERP_DEPTH=20** — `constants.ts:57-58`; in **Web und Worker** gesetzt: `docker-compose.yml:110` (web) und `:145` (worker), beide `${DATAFORSEO_SERP_DEPTH:-20}`. Die web-seitige Schätzung nutzt also dieselbe Tiefe wie der Worker. ✓
- **SERP_MEASUREMENT_MAX_RETRIES=2** — `constants.ts:61-64`; `planRetry` deckelt bei 2 (`measurement.ts:140-146`); Miss-Recheck teilt sich dasselbe `retryCount`-Budget (`import.ts:232-238`). Max 3 Tasks/Messtag. ✓
- **Task-Aufbau** — `buildSerpTaskPostBody` (`dataforseo.ts:662-678`) sendet `depth`, kein `priority`, kein `max_crawl_pages` → Standard-Queue. ✓
- **Einheit je Gerät** — Unique-Index Keyword×Ort×Sprache×Gerät (`schema.postgres.ts:1317-1322`); Dialog sendet ein Gerät (`TrackKeywordDialog.vue:16,62`). ✓ (Datei liegt unter `app/components/app/`, nicht `.../serp/`.)
- **Trigger beim Hinzufügen** — `tracked-keywords/index.post.ts:60-61` (Erstmessung + Volumen-Job); `serpKeywordIds` nur für neu angelegte Tracking-Zeilen des Projekts (`keyword-units.ts:156-158`); explizite IDs umgehen die Fälligkeit, nur offene Tasks übersprungen (`enqueue.ts:47-56,79-82`); Cap 500 (`index.post.ts:26`). ✓
- **Massenaktionen** — `KeywordBulkActionBar.vue:37-42` feuert `set-frequency`/`set-active` sofort ohne Bestätigung, kein Task; Cap 200 (`writes.ts:120`). ✓
- **Volumen** — Cron 06:00 (`cron-scheduler.ts:17`), Monats-Guard (`serp-keyword.repo.ts:151-183`), Gruppierung Ort+Sprache bis 1000 Keywords (`dataforseo.ts:685-692`). ✓
- **cost-Verlust (Lücken a–e)** — `parseSerpPayload` liest `cost` (`dataforseo.ts:392`, fehlend → 0); `task_post`-Antwort verwirft `cost` (`dataforseo.ts:722-732`); `recordAbandonedTasks` ruft kein `announceMeasurement` (`measurement.ts:297-325`); terminaler Fehler schreibt `cost:null` (`measurement.ts:290`); jeder `importSerpResult` schreibt neues Event (`import.ts:297`, Recovery `import.ts:417`) → Doppelzählung; Admin-Lesung nur `taskName="serp-fetch"` (`worker-task-event.repo.ts:73-88`, `admin/dataforseo.ts:30,66-104`), Volumen fehlt. Alle fünf ✓.
- **serp_task_log** — keine Kostenspalte, `serp_keyword_id` NOT NULL, `provider_task_id` unique, reguläre Tabelle (keine Hypertable) (`schema.postgres.ts:1336-1360`). ✓
- **Beispielrechnungen** — AK1 (Tiefe 15/20→0,0012; 21→0,0018; 100→0,006; 1 Operator/Tiefe20→0,006), AK2 (100 Kw, medium, 2 Retries → 0,5218 / 1,5654 mit 30,4375/7) und AK3 (1 neues Kw → 0,0612 / 0,0636 inkl. 0,06 Volumen) nachgerechnet, alle korrekt. ✓
- **Schichten/Implementierbarkeit** — `findByIds` (`serp-keyword.repo.ts:83`) und `listByProject` (`tracked-keyword.repo.ts:40`) existieren; `listByProject` liefert `fetchFrequency`/`active`/`serpKeywordId` (Projekt-Takt), `findByIds` die Ort/Sprache/Gerät der Einheit für die Volumen-Gruppierung. Service kommt ohne `#server/db`/`drizzle-orm` aus. `requireOwnedProject` im Adapter vorhanden und genutzt. ✓
- **i18n** — Locale-Dateien sind `de.ts`/`en.ts` (nicht `.json`); die Spec korrigiert den Brief zu Recht. `locale-parity.test.ts` prüft **nur** `serp.competitors`/`…detail`, keine projektweite Schlüssel-Parität — der vorgeschlagene eigene `cost-estimate-namespace.test.ts` ist damit berechtigt. ✓

Gegen die öffentliche DataForSEO-Doku: zwei Preisseiten (SERP Google Organic, Keywords Data/Google Ads) per WebFetch, siehe Preisprüfung.

## Was ich nicht prüfen konnte

- **Echte `cost`-Werte** aus der API (kein DataForSEO-Zugang; `AGENT_DATABASE_URL` in dieser Sitzung nicht gesetzt, keine echten Task-Daten gelesen) — der tatsächliche `summary.cost` eines Tiefe-20-Tasks bleibt unverifiziert; die Spec kennzeichnet das ebenfalls. Der manuelle Vergleichstest in §5 bleibt der einzige Weg.
- **Mehrere Operatoren in einem Keyword**: Preisseite („per operator used") und Doku („multiplied by 5", Singular) widersprechen sich nicht ausdrücklich, geben die Kombinationsregel aber nicht her. Nicht aus öffentlichen Quellen auflösbar (Auflage 1).
- **Erstattung nicht gelieferter Seiten**: Die Spec stützt die „Obergrenze je Task"-Aussage auf die FAQ; den genauen Erstattungsmechanismus in `task_get` habe ich nicht gegen Live-Daten prüfen können.
- **Integrationstests** (`*.itest.ts`) ungelaufen — kein Postgres in dieser Sitzung; nur die Testbeschreibung in §5 geprüft, nicht die Ausführung.
