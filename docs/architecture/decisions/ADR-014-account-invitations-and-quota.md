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

## Alternatives rejected

- **An eine E-Mail-Adresse gebundene Einladungen:** Der Betreiber kennt die Adresse oft nicht, und Mailversand wäre Voraussetzung.
- **`disableSignUp`:** schaltet die Registrierung ganz ab, auch für Eingeladene.
- **Nur ein Hook ohne Reservierung:** Zwei gleichzeitige Registrierungen könnten dieselbe Einladung nutzen.
- **Kontingent im `after`-Hook anlegen:** Ein Fehler dort hinterließe ein Konto ohne Kontingent, also ohne Grenze.

## Consequences

- Der Betreiber gibt Links selbst weiter; die Instanz verschickt keine.
- Wer jemanden zu einer Property oder einem Team einlädt, kann damit kein Konto anlegen. Die Person braucht zusätzlich eine Konto-Einladung.
- `monthly_spend_usd` wird gespeichert, aber erst mit Teil B von RANKH-106 ausgewertet.
- `NUXT_PUBLIC_LEGAL_IMPRINT_URL` und `NUXT_PUBLIC_LEGAL_PRIVACY_URL` müssen auf einer öffentlichen Instanz gesetzt sein.
- Wer eine gültige Einladung besitzt, kann daran, dass sie offen bleibt, erkennen, dass eine Adresse schon registriert war.
