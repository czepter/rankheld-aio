# ADR-019: Anmeldelimits, Caching angemeldeter Antworten und Lebensdauer von Zugangsdaten

## Status

**Akzeptiert** (2027-01-01).

## Entscheidung

### Passwort-Reset anfordern

`sendResetPassword` stößt den Mailversand an und wartet nicht darauf. Fehler werden ohne Adresse und ohne Link geloggt.

### Anmeldelimit je Konto

- `/sign-in/email` hat zusätzlich zum IP-Limit ein Budget von 10 Fehlversuchen in 15 Minuten je Konto. Der Redis-Schlüssel ist der SHA-256-Hash der normalisierten E-Mail-Adresse.
- Der Platz wird vor der Passwortprüfung atomar reserviert und freigegeben, wenn der Versuch nicht mit 401 endet. Eine erfolgreiche Anmeldung und ein Passwort-Reset löschen den Zähler.
- Das Fenster ist fest: Versuche während der Sperre verlängern es nicht. Es gibt keine dauerhafte Sperre.
- Ist Redis nicht erreichbar, bleibt die Anmeldung möglich; das IP-Limit gilt weiter.

### Caching angemeldeter Antworten

- Angemeldete Seiten und ihre Daten-Antworten tragen `Cache-Control: private, no-store`. Die Pfadliste steht in `shared/utils/auth-cache-routes.ts`; ein neuer angemeldeter Bereich gehört dort hinein.
- Öffentliche Seiten und statische Assets bleiben cachebar.
- Wird eine angemeldete Seite aus dem Back/Forward-Cache wiederhergestellt, prüft der Client die Sitzung neu. Abmelden verwirft die geladenen Nuxt-Daten und lädt `/login` als neues Dokument.

### Zugangsdaten nach einem Passwortwechsel

Ändern und Zurücksetzen des Passworts widerrufen für diesen Nutzer alle API-Schlüssel, MCP-Zustimmungen, Refresh-Tokens und offenen Autorisierungscodes und beenden die anderen Web-Sitzungen (beim Zurücksetzen alle).

- Eine Stelle: `revokeUserMcpCredentials` (`server/services/auth/credentials.ts`), aufgerufen, bevor Better Auth das neue Passwort speichert. Schlägt der Widerruf fehl, wird das Passwort nicht gespeichert und die Anfrage antwortet mit 500.
- Access-Tokens sind signierte JWTs. Sie werden abgelehnt, wenn keine aktive Zustimmung besteht oder das Token älter als die Zustimmung ist. Deren `createdAt` kommt deshalb aus derselben Uhr wie `iat`.

## Folgen

- Nach einem Passwortwechsel müssen API-Schlüssel neu angelegt und MCP-Clients neu verbunden werden. Die Formulare sagen das vorher.
- Wer eine E-Mail-Adresse kennt, kann die Anmeldung dieses Kontos für höchstens 15 Minuten blockieren. Der Passwort-Reset hebt die Sperre auf.
- Scheitert nach dem Widerruf das Speichern des Passworts, bleiben die Zugangsdaten widerrufen.
- Nach einem fehlgeschlagenen Zurücksetzen kann der Link verbraucht sein; dann ist ein neuer nötig.
