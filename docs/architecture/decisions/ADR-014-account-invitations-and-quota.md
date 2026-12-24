# ADR-014: Registrierung nur mit Einladung, Kontingent je Konto (RANKH-105)

## Status

**Akzeptiert** (2026-12-23).

## Context

Wer die Adresse der Instanz kannte, konnte ein Konto anlegen und damit kostenpflichtige Anbieterabfragen auslösen. Rankheld soll in einem geschlossenen Test laufen: Der Betreiber entscheidet, wer ein Konto bekommt, und jedes neue Konto startet mit einem Kontingent (RANKH-106).

## Decision

- **Einstellung `registration.inviteOnly`, Standard an.** Fehlt die Zeile oder ist ihr Wert ungültig, bleibt die Registrierung geschlossen. Das erste Konto einer leeren Instanz braucht keine Einladung.
- **`account_invitations`**: nur der SHA-256 des Tokens, Notiz, Messungen pro Woche, Budget pro Monat, 14 Tage gültig, einmalig, widerrufbar. Nicht an eine Adresse gebunden.
- **Reservierung mit Frist.** Vor der Registrierung wird die Einladung in einem einzigen `UPDATE` reserviert (`claimed_at`, 60 Sekunden). Scheitert die Registrierung, wird sie freigegeben; bleibt das aus, läuft die Frist ab.
- **Fence.** Eingelöst wird nur mit dem eigenen `claimed_at`. Eine Registrierung, deren Frist abgelaufen ist und die überholt wurde, kann nicht mehr einlösen.
- **Eine Transaktion.** Better Auth läuft mit echten Transaktionen, und zwar in `runInTransaction`: Nutzer, Anmeldedaten, Einlösung und Kontingent werden gemeinsam geschrieben oder gar nicht. Verifikationsmails gehen erst nach dem Commit raus.
- **Der Datenbank-Hook ist die Tür.** `user.create.before` lehnt jeden Weg ab, auf dem Better Auth ohne Zulassung einen Nutzer anlegen würde, nicht nur `/sign-up/email`.
- **Das Token steht im Fragment des Links und im Request-Body**, nie in Pfad, Query oder Header.
- **Eine Ablehnung für alles** (422, `INVITATION_REQUIRED`), ob die Adresse bekannt ist oder nicht. Nicht 403: Daraus macht Better Auth bei der Nutzeranlage einen Scheinerfolg.
- **Kostendeckel je Konto (`monthly_spend_usd`, RANKH-106).** Er gilt je UTC-Monat für den Besitzer der Property, egal wer handelt, als Scope `account_month` im vorhandenen Spend Guard. `null` oder keine Zeile heißt unbegrenzt.
- **Geplante Rankings haben Vorrang.** Sie dürfen den ganzen Deckel nutzen. Alles andere, auch erste Messungen, bekommt nur Deckel minus Ausgaben minus offene Reservierungen minus erwartete Kosten der bis Monatsende noch ausstehenden geplanten Rankings.
- **Der Besitzer wird beim Start der Anfrage festgehalten.** Reservierung (`owner_id`) und Tagessumme (`account_spend_daily`) tragen ihn selbst. Löschen oder Übertragen einer Property ändert den Verbrauch nicht.
- **SERP-Tiefe je Konto (`serp_depth`, RANKH-106).** Erlaubt sind 10 bis 100 in Zehnerschritten; `null` heißt Instanzwert (`DATAFORSEO_SERP_DEPTH`). Eine Funktion entscheidet: `effectiveSerpDepth` in `server/infra/serp-depth.ts`, Konto vor Instanz, bei jedem Aufruf neu gelesen. Eine Einladung trägt die Tiefe (Startwert `INVITATION_SERP_DEPTH` = 30, nur dort definiert) und gibt sie bei der Registrierung ans Konto weiter. Ältere offene Einladungen haben `null` und geben den Instanzwert weiter.
- **Geteilte Einheit: gemessen wird mit der größten Tiefe der zahlenden Konten.** Jedes Konto wird zum Preis seiner eigenen Tiefe belastet. Vorausschau, Reservierung und Deckel rechnen ebenso mit der Tiefe des Kontos. Ein Konto über seinem Deckel zahlt nicht und macht die Messung nicht tiefer.
- **Sichtbar ist nur, was die aktuelle Tiefe des Besitzers abdeckt.** Die projektbezogenen Lesefunktionen der Repositories, dieselben, die zurückgehaltene Tage ausblenden (`visibleToProject`), kürzen Einträge, eigene Position und gemessene Tiefe darauf (`server/repositories/serp-viewer.ts`). Gespeichert bleibt alles. Weil alte und neue Tage gleich gekürzt werden, erscheint eine Umstellung weder in der Liste noch in Alarmen als Rankingverlust.
- **Einstellungen über dem Deckel werden abgelehnt.** Würden die geplanten Rankings eines vollen Monats durch eine Änderung über den Deckel steigen, wird sie als Ganzes zurückgerollt. Pausieren und Verringern gehen immer. Das gilt auch für die SERP-Tiefe, die ein Admin setzt oder auf den Instanzwert zurücksetzt: Dieselbe Planrechnung mit der neuen Tiefe; liegt sie über dem Deckel, antwortet die Instanz mit 422 und nennt dem Admin geplante Kosten und Deckel.

## Alternatives rejected

- **An eine E-Mail-Adresse gebundene Einladungen:** Der Betreiber kennt die Adresse oft nicht, und Mailversand wäre Voraussetzung.
- **`disableSignUp`:** schaltet die Registrierung ganz ab, auch für Eingeladene.
- **Nur ein Hook ohne Reservierung:** Zwei gleichzeitige Registrierungen könnten dieselbe Einladung nutzen.
- **Kontingent im `after`-Hook anlegen:** Ein Fehler dort hinterließe ein Konto ohne Kontingent, also ohne Grenze.
- **Feste Prozentgrenze für Zusatzaktionen:** Sie sperrt Geld, das kein Ranking braucht, oder lässt zu wenig übrig, je nach Zahl der Keywords.
- **Gekürzt nach der Tiefe, die am Messtag bezahlt wurde:** Dann sähe eine Senkung von 50 auf 30 wie ein Verlust aus, solange nicht jeder Vergleich beide Tage auf die kleinere Tiefe kürzt. Das wären Trend, Alarme, Erfolge und Vergleiche einzeln.
- **Jede Tiefe als eigene Messung:** zwei bezahlte Abfragen für dieselbe Ergebnisliste.
- **Ausgaben über den aktuellen Besitzer der Property summieren:** Löschen würde den Verbrauch zurücksetzen, eine Übertragung ihn dem neuen Besitzer anlasten.

## Consequences

- Der Betreiber gibt Links selbst weiter; die Instanz verschickt keine.
- Wer jemanden zu einer Property oder einem Team einlädt, kann damit kein Konto anlegen. Die Person braucht zusätzlich eine Konto-Einladung.
- `account_spend_daily` und `owner_id` haben keinen Fremdschlüssel auf das Konto, damit ein gelöschtes Konto keine laufende Buchung bricht. Die Zeilen bleiben stehen.
- `spend_reservations.project_id` wird beim Löschen einer Property auf `null` gesetzt, damit die offene Reservierung weiter zählt.
- Die Vorausschau ist eine Schätzung ohne Wiederholungen. Teilen sich mehrere Konten eine Messung, zahlt jedes deren gemeinsames Intervall; ein fremdes, dichteres Intervall kann die geplanten Kosten also erhöhen. Der Deckel selbst hält trotzdem.
- `NUXT_PUBLIC_LEGAL_IMPRINT_URL` und `NUXT_PUBLIC_LEGAL_PRIVACY_URL` müssen auf einer öffentlichen Instanz gesetzt sein.
- Wird die Tiefe erhöht, sieht das Konto auch an alten Tagen Plätze bis zur neuen Tiefe, soweit die Messung damals tiefer war, etwa weil ein anderes Konto sie bezahlt hat.
- Eine Messung kostet den Preis der größten Tiefe, und genau ein zahlendes Konto trägt ihn selbst. Die Belastungen decken die Kosten also immer.
- Wer eine gültige Einladung besitzt, kann daran, dass sie offen bleibt, erkennen, dass eine Adresse schon registriert war.
