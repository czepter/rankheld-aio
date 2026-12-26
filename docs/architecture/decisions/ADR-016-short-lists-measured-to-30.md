# ADR-016: Kurze Google-Listen ab Platz 30 gelten als gemessen (RANKH-169)

## Status

**Akzeptiert** (2026-12-26).

## Kontext

Google beendet die Trefferliste oft bei Platz 30, auch wenn das Konto mit Tiefe 50 misst. Seit RANKH-115 galt eine solche Liste als unvollständig: Eine Domain, die darin fehlte, hatte eine unbekannte Position. Seit RANKH-138/160 blieb jeder Tag mit einem solchen Keyword ohne Werte und wurde als Lücke gezeichnet. An Tagen, an denen Google viele Listen bei 30 beendet, blieben dadurch ganze Verläufe leer, obwohl die ersten 30 Plätze lückenlos vorlagen.

## Entscheidung

- **Eine Liste, die ohne Loch bei Platz 30 oder später endet, gilt als gemessen**, bis zu der Tiefe, die sie erreicht hat. Eine Domain, die darin fehlt, ist an dem Tag nicht gefunden, nicht unbekannt. Die Schwelle steht an einer Stelle (`SHORT_LIST_MEASURED_DEPTH` in `shared/utils/serp-coverage.ts`). Bei kleinerer Messtiefe gilt die Messtiefe (`min(Messtiefe, 30)`).
- **Die Regel steht nur in `listCoverage`.** Die Leser übernehmen `complete` und `checkedDepth` von dort, ohne eigene Sonderfälle. `checkedDepth` ist die wirklich gelieferte Tiefe (z. B. 30), nicht die Messtiefe.
- **Ein Loch hält die Liste unvollständig.** Ein Loch ist eine fehlgeschlagene Seite vor dem Ende der Liste, abgelesen an `failed_pages` oder daran, dass die lückenlose Tiefe kürzer ist als die gespeicherten Ergebnisse. Die Ergebnisanzahl allein übersieht ein Loch, wenn die Seiten um das Loch weniger als zehn organische Treffer hatten. Deshalb wird `failed_pages` mitgelesen, wo der Leser es hat.
- **Alarme und Kontrollmessung bleiben streng.** `ListCoverage.fullDepth` ist nur wahr, wenn die Liste die bestellte Messtiefe oder ihr natürliches Ende erreicht hat. Danach richten sich die Alarmkandidaten (`alert-candidates.ts`) und die Kontrollmessung (`miss-recheck.ts`). Bei Messtiefe 30 ist eine Liste bis 30 voll und löst einen „lost“-Alarm wie bisher aus. Bei Messtiefe 50 löst sie keinen aus.
- **Beschriftungen nennen die geprüfte Tiefe.** Fehlt ein Keyword in einer Liste bis 30, steht dort „nicht in den Top 30“, nicht „nicht in den Top 50“. Wo eine Zeile für viele Keywords spricht (Verteilung eines Tages, Legende der Wettbewerber-Matrix), steht die kleinste geprüfte Tiefe. Diese Aussage stimmt für jedes Keyword.
- **Gespeicherte Messungen bleiben, wie sie sind.** Keine Migration. Die Zeilen vom 16./17.12.2026 (`ok`, `depth_fetched` 50, aber 30 Ergebnisse) werden über ihre Ergebnisanzahl als Tiefe 30 gelesen, auch im Trend (`measuredDepth`). `isShortList` beim Import bleibt unverändert, eine kurze Liste bekommt also weiter keine Wiederholung und keine Kontrollmessung.

## Verworfen

- **Lücken-Regel beibehalten:** Sie lässt Tage leer, an denen die ersten 30 Plätze lückenlos bekannt sind.
- **Kurze Listen zur Messtiefe auffüllen und Platz 31 bis 50 als „nicht gefunden bis 50“ werten:** Dann stünde in den Daten etwas, das niemand geprüft hat.
- **Alarme nach dem neuen Maßstab:** Eine kurze Liste bekommt keine Kontrollmessung. Ein „lost“ darauf wäre ungeprüft. Außerdem könnte der erste Alarmlauf nach dem Update Alarme zu vergangenen Tagen erzeugen.
- **Eine feste Tiefe als Alarmmaßstab:** Ein Projekt mit Messtiefe 30 verlöre seine Alarme. Maßstab ist deshalb die bestellte Tiefe.

## Folgen

- An solchen Tagen zählen Platz 31 bis 50 als nicht gefunden. Ein Keyword, das am Vortag auf Platz 40 stand, gilt in einer Liste bis 30 nicht als gefallen: Bewegungen vergleichen nur die Tiefe, die beide Listen abdecken (`rankMovement`).
- Verlauf, Kacheln, Wettbewerber-Verlauf, Wochen-Mail und Freigabe haben an diesen Tagen Werte statt einer Lücke. Übernommene Wochen- und Monatsmessungen folgen derselben Regel. Fehlgeschlagene, leere oder ausgebliebene Messungen bleiben Lücken mit ihrem Grund.
- Listen, die vor Platz 30 enden, bleiben unvollständig wie bisher.
- Alarme und bezahlte Kontrollmessungen bleiben gleich: gleiche Alarme, gleiche Zahl bezahlter Abfragen.
- Die Tiefe wird in ganzen Ergebnisseiten gelesen (`depthOfResultCount`). Endet die Liste mit Platz 21 bis 30, hat sie Seite 3 erreicht und zählt als 30.
