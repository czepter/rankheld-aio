# ADR-015: KI-Sichtbarkeit (RANKH-110)

## Status

**Akzeptiert** (2026-12-24).

## Kontext

Antworten von KI-Diensten ersetzen einen Teil der klassischen Trefferliste. Ein Projekt soll sehen, ob seine Marke in diesen Antworten genannt und seine Website verlinkt wird. Jede Antwort kostet Geld beim Anbieter, und dieselbe Frage liefert von Woche zu Woche verschiedene Antworten.

## Entscheidung

- **Wöchentlich und über die Warteschlange.** Eine Antwort kostet im Listenpreis 0,0012 $. Höchstens 10 aktive Fragen je Projekt.
- **Abholen durch Nachfragen.** Ein Sweep fragt alle paar Minuten `task_get` für offene Ergebnisse ab. Das Posten wird berechnet, das Abholen nicht. Nach 24 Stunden gilt ein Ergebnis als fehlgeschlagen.
- **Engine-Registry.** Jede Engine ist eine Datei und eine Zeile. Gebaut sind ChatGPT, Gemini und Google AI Mode.
- **Ein Lauf je Projekt und ISO-Woche** (UTC, ab Montag). Die Zeile in `ai_visibility_runs` ist der Idempotenzschlüssel: Ein wiederholter Job postet und bezahlt nichts. Nur ein übersprungener Lauf ohne ein einziges Ergebnis darf in derselben Woche neu beginnen.
- **Ein Fehler ist nie „nicht genannt“.** `mentioned` und `linked` sind nur bei `done` gesetzt. Verweigert das Ausgabenlimit eine Engine, stehen ihre Ergebnisse als fehlgeschlagen mit Grund da; verweigert es alle, ist der Lauf übersprungen.
- **Keine Antwort ist ein eigener Zustand** (`no_answer`): leerer Antworttext, kein AI Overview oder Status 40102. Abgeholt und gebucht wie `done`, ohne Urteil. Eine Antwort in unerwarteter Form ist `failed` (`unreadable_answer`).
- **Fragen sind versioniert.** Ein geänderter Text ist eine neue Version, alte Ergebnisse bleiben bei ihrer.
- **Erkennung ohne Sprachmodell.** Markenname, Schreibweisen oder Domain als ganzes Wort; verlinkt heißt, eine Quelle oder ein Link zeigt auf die Domain oder eine Subdomain. Bei Gemini gilt ein Link, dessen Text nur seine eigene Domain ist, als Quellenangabe und nicht als Nennung.
- **Fremde Inhalte** werden als reiner Text ohne Steuerzeichen und begrenzt gespeichert, URLs nur mit `http` oder `https`.
- **Instanzschalter `aiVisibility.enabled`, Standard aus.** Aus heißt: jede Route 404, nichts wird gepostet oder abgeholt.
- **Zustimmung zu den Kosten** vor dem Einschalten. Einschalten, Fragen anlegen und fortsetzen verlangen `project.spend`.

## Verworfen

- **Live-Abfragen:** teurer, und niemand wartet auf das Ergebnis.
- **Postback:** verlangt eine von außen erreichbare Instanz und eine weitere abgesicherte Route.
- **Tägliche Läufe:** siebenfache Kosten für Werte, die ohnehin schwanken.
- **Suchergebnisse des Modells als Quellen:** Sie zeigen, was es angesehen, nicht was es zitiert hat.

## Folgen

- Ergebnisse sind Stichproben: eine Antwort je Frage, Engine und Woche.
- **Unbestätigt:** Für Gemini führt der Anbieter keine Sprachliste („über 40 Sprachen“). Deutsch und Deutschland sind dort nicht einzeln bestätigt. Lehnt der Anbieter den Markt ab, erscheinen fehlgeschlagene Ergebnisse mit seinem Statuscode.
- Für Google AI Mode und ChatGPT ist Deutsch in der Sprachliste des Anbieters aufgeführt.
- Geht die Antwort auf das Posten verloren, fehlt die Task-ID; das Ergebnis läuft in den Timeout.
- Die Preise stehen in `shared/utils/ai-visibility-prices.ts` und dienen nur der Schätzung; gebucht wird, was der Anbieter meldet.
