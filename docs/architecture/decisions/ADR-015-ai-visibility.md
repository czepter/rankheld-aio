# ADR-015: KI-Sichtbarkeit (RANKH-110)

## Status

**Akzeptiert** (2026-12-24).

## Kontext

Antworten von KI-Diensten ersetzen einen Teil der klassischen Trefferliste. Ein Projekt soll sehen, ob seine Marke in diesen Antworten genannt und seine Website verlinkt wird. Jede Antwort kostet Geld beim Anbieter, und dieselbe Frage liefert von Woche zu Woche verschiedene Antworten.

## Entscheidung

- **Wöchentlich und über die Warteschlange.** Eine Antwort kostet im Listenpreis 0,0012 $. Höchstens 10 aktive Fragen je Projekt.
- **Abholen durch Nachfragen.** Ein Sweep fragt alle paar Minuten `task_get` für offene Ergebnisse ab. Das Posten wird berechnet, das Abholen nicht. Nach 24 Stunden gilt ein Ergebnis als fehlgeschlagen.
- **Engine-Registry.** Jede Engine ist eine Datei und eine Zeile. Gebaut sind ChatGPT, Gemini und Google AI Mode.
- **Ein Lauf je Projekt und ISO-Woche** (UTC, ab Montag). Die Zeile in `ai_visibility_runs` ist der Idempotenzschlüssel: Ein wiederholter Job postet und bezahlt nichts. Nur ein übersprungener Lauf ohne ein einziges Ergebnis darf in derselben Woche neu beginnen. `period_start` (der Montag) ist Schlüssel und Ordnung der Wochen; angezeigt wird der Tag, an dem der Lauf stattfand (`created_at`, UTC-Tag, beim Übernehmen neu gesetzt, RANKH-140). Ob Einschalten sofort einen Lauf startet, sagt der Server nach derselben Regel wie die Übernahme (`switchOnRunsNow`, RANKH-141); sonst nennt die Kostenleiste den nächsten Montag.
- **Ein Fehler ist nie „nicht genannt“.** `mentioned` und `linked` sind nur bei `done` gesetzt. Verweigert das Ausgabenlimit eine Engine, stehen ihre Ergebnisse als fehlgeschlagen mit Grund da; verweigert es alle, ist der Lauf übersprungen.
- **Keine Antwort ist ein eigener Zustand** (`no_answer`): leerer Antworttext, kein AI Overview oder Status 40102. Abgeholt und gebucht wie `done`, ohne Urteil. Eine Antwort in unerwarteter Form ist `failed` (`unreadable_answer`).
- **Fragen sind versioniert.** Ein geänderter Text ist eine neue Version, alte Ergebnisse bleiben bei ihrer.
- **Erkennung ohne Sprachmodell.** Markenname, Schreibweisen oder Domain als ganzes Wort; verlinkt heißt, eine Quelle oder ein Link zeigt auf die Domain oder eine Subdomain. Bei Gemini gilt ein Link, dessen Text nur seine eigene Domain ist, als Quellenangabe und nicht als Nennung.
- **Fremde Inhalte** werden als reiner Text ohne Steuerzeichen und begrenzt gespeichert, URLs nur mit `http` oder `https`.
- **Zugang in drei Stufen** (`aiVisibility.access`, Standard `off`; fehlend oder ungültig heißt `off`). `off`: jede Route 404, nichts wird gepostet oder abgeholt. `admins`: nur Projekte, deren Eigentümer aktiver Instanz-Admin ist, und nur für angemeldete Admins. `everyone`: alle Projekte. So testet Christian nach dem Release mit echten Antworten in Produktion (`admins`), bevor jemand anderes etwas sieht (`everyone`). `gate.ts` entscheidet allein; Cron und Jobs entscheiden nach dem Eigentümer und prüfen beim Lauf erneut. Bereits bezahlte Antworten werden in jeder Stufe außer `off` abgeholt.
- **KI-Suchen einzeln abschaltbar** (`aiVisibility.engines`, Standard alle drei, mindestens eine), weil Deutsch bei Gemini unbestätigt ist. Eine abgeschaltete wird nicht gepostet und nicht geschätzt; offene Antworten werden noch abgeholt, alte Ergebnisse bleiben lesbar.
- **Zustimmung zu den Kosten** vor dem Einschalten. Einschalten, Fragen anlegen und fortsetzen verlangen `project.spend`.
- **Eigene Kosten immer in Dollar** (Entscheidung vom 24.12.2026). Schätzungen, Kostenvorschau und Zustimmung dieser Funktion zeigen den Betrag auch bei ausgeschaltetem `spend.ownersSeeAmounts`, weil man einer wöchentlich bezahlten Prüfung nur mit Preis zustimmt. Die Zustimmung verlangt deshalb immer `maxCostUsd`, `confirmed` allein reicht nicht. Limit, Verbrauch und Rest des Projekts bleiben verborgen wie eingestellt, Limit-Ablehnungen ebenso. Die Ausnahme steht an einer Stelle (`AI_VISIBILITY_OWN_COST_VISIBLE` in `consent.ts`), alle anderen Funktionen bleiben unberührt.
- **Zustimmung gilt für die genannten KI-Suchen** (RANKH-129). `cost_confirmed_engines` hält fest, welche bestätigt sind; nur diese werden gefragt und bepreist. Schaltet die Instanz eine weitere ein, wartet sie auf eine neue Zustimmung (`POST .../ai-visibility/confirm`). Jede Zustimmung nennt die gezeigten KI-Suchen, sonst 409 `engines_changed`.

## Verworfen

- **Live-Abfragen:** teurer, und niemand wartet auf das Ergebnis.
- **Postback:** verlangt eine von außen erreichbare Instanz und eine weitere abgesicherte Route.
- **Tägliche Läufe:** siebenfache Kosten für Werte, die ohnehin schwanken.
- **Suchergebnisse des Modells als Quellen:** Sie zeigen, was es angesehen, nicht was es zitiert hat.

## Folgen

- Ergebnisse sind Stichproben: eine Antwort je Frage, Engine und Woche.
- Eine wieder zugeschaltete KI-Suche erhöht die Kosten eingeschalteter Projekte ohne neue Zustimmung.
- **Unbestätigt:** Für Gemini führt der Anbieter keine Sprachliste („über 40 Sprachen“). Deutsch und Deutschland sind dort nicht einzeln bestätigt. Lehnt der Anbieter den Markt ab, erscheinen fehlgeschlagene Ergebnisse mit seinem Statuscode.
- Für Google AI Mode und ChatGPT ist Deutsch in der Sprachliste des Anbieters aufgeführt.
- Geht die Antwort auf das Posten verloren, fehlt die Task-ID; das Ergebnis läuft in den Timeout.
- Die Preise stehen in `shared/utils/ai-visibility-prices.ts` und dienen nur der Schätzung; gebucht wird, was der Anbieter meldet.
