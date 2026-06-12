# MCP-Server mit OAuth für Codex und Claude Code — Plan

Stand: 2026-06-11

## Zielbild

Rankheld soll einen **remote MCP-Server über Streamable HTTP** bereitstellen, der von Claude Code und Codex genutzt werden kann, um projektbezogenen Rankheld-Kontext sicher abzufragen und kontrollierte Schreiboperationen auszuführen.

Der Server soll vier Kernfähigkeiten abdecken:

1. **Bereitstellen**: Ein öffentlich erreichbarer, versionierter MCP-Endpunkt `/api/mcp` mit OAuth-geschütztem Zugriff.
2. **Analysieren**: Tools, die Projekt-, GSC-, CWV-, Sitemap-, Sync- und Worker-Daten in agententauglichen Kontextpaketen zusammenfassen.
3. **Maßnahmen & Annotations erstellen**: Tools, die Maßnahmen als Performance-Annotations anlegen und damit das bestehende Annotation-Modell wiederverwenden, statt parallele Action-Tabellen einzuführen.
4. **Context setzen**: Persistente, projektspezifische Agent-Kontexte definieren, die spätere MCP-Aufrufe als Arbeitsrahmen verwenden.

## Aktuelle Ausgangslage im Repository

Die bestehende Architektur ist für einen MCP-Server gut vorbereitet:

- Nuxt/Nitro stellt bereits API-Endpunkte und Server-Utilities bereit; die Zielarchitektur beschreibt eine App-Server/Worker/Postgres/Redis/Browserless-Topologie.
- Better Auth ist die primäre App-Authentifizierung; OAuth-Anteile existieren bereits für Google Search Console.
- PostgreSQL/Drizzle enthält bereits nutzbare Projekt-, GSC-, CWV-, Sync-, Annotation- und Worker-Event-Modelle.
- Die vorhandenen `performance_annotations` Tabellen sind das zentrale Schreibziel für MCP-Annotations und Maßnahmen; es sollen keine separaten `project_actions`-Tabellen entstehen.
- `sync_events` und `worker_task_events` bilden eine Audit- und Analysebasis für Maßnahmenvorschläge, die anschließend als Performance-Annotations persistiert werden.

## Externe Vorgaben und Interop-Annahmen

Die Umsetzung sollte sich am MCP Authorization Standard orientieren:

- OAuth ist bei MCP optional, für diesen Server aber erforderlich, weil Projekt- und Performance-Daten geschützt sind.
- Für HTTP-Transporte muss der Server OAuth Protected Resource Metadata bereitstellen und bei fehlender/ungültiger Authentifizierung über `WWW-Authenticate` auf diese Metadata verweisen.
- Clients senden den Zugriffstoken per `Authorization: Bearer <token>`; Tokens gehören nicht in Query-Strings.
- Resource Indicators (`resource=<canonical MCP URI>`) sind wichtig, damit Tokens an den MCP-Server als Zielressource gebunden sind.
- Access Tokens müssen serverseitig auf Gültigkeit, Scope und Audience/Resource geprüft werden; Token-Passthrough zu Downstream-APIs ist zu vermeiden.

Claude Code ist aktuell der stabilere Zielclient für remote HTTP MCP mit OAuth:

- HTTP ist dort der empfohlene Transport für remote MCP.
- OAuth wird über `/mcp` im Client ausgelöst.
- Claude Code unterstützt feste Callback-Ports, vorab konfigurierte OAuth-Clientdaten, Metadata-Overrides und Scope-Pinning.

Codex sollte als zweiter Zielclient eingeplant werden, aber mit Interop-Risiko:

- Für Codex existieren öffentliche Hinweise auf aktive OAuth-/Remote-MCP-Themen rund um `oauth_resource`, Dynamic Client Registration und Token-Refresh.
- Deshalb sollte der Server standardkonform sein, DCR anbieten, eine manuelle Client-Registrierung ermöglichen und eine fallback-fähige Bearer-Token/CLI-Dokumentation für frühe Tests enthalten.

Referenzen:

- MCP Authorization: <https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization>
- Claude Code MCP: <https://code.claude.com/docs/en/mcp>
- OpenAI Docs MCP: <https://developers.openai.com/learn/docs-mcp>
- Codex MCP OAuth Resource Issue: <https://github.com/openai/codex/issues/23846>

## Architekturentscheidung

### Empfohlener Pfad: In-App MCP Resource Server + interner OAuth Authorization Server

Der MCP-Server sollte in der bestehenden Nuxt/Nitro-App laufen, nicht als separater Dienst. Das minimiert Deployment-Aufwand, nutzt bestehende Session-, DB- und Utility-Schichten und vermeidet zusätzliche Container.

```text
Claude Code / Codex
        │
        │ Streamable HTTP + Bearer Token
        ▼
/api/mcp  ───────────────► MCP Tools
        │                  ├─ Analyse: Projekt/GSC/CWV/Sitemap/Sync
        │                  ├─ Maßnahmen: performance_annotations schreiben
        │                  ├─ Annotation-Timeline: performance_annotations lesen/aktualisieren
        │                  └─ Context: agent context setzen/lesen
        │
        ├─ /.well-known/oauth-protected-resource
        ├─ /.well-known/oauth-authorization-server
        ├─ /api/oauth/authorize
        ├─ /api/oauth/token
        └─ /api/oauth/register optional DCR
```

OAuth sollte in zwei Schichten betrachtet werden:

1. **Resource Server**: `/api/mcp` prüft Bearer Tokens, Scopes, Audience/Resource und User/Projekt-Zugriff.
2. **Authorization Server**: Rankheld stellt Tokens für eingeloggte Rankheld-User aus. Bestehende Better-Auth-Sessions dienen nur zur Login-/Consent-Phase, nicht als MCP Bearer Tokens.

### Alternative: OAuth-Gateway vor MCP

Ein externes Gateway vor `/api/mcp` wäre nur sinnvoll, wenn ein vorhandener Identity Provider zwingend vorgeschrieben ist. Für Rankheld erhöht es aktuell die Komplexität, erschwert Tool-spezifische Scopes und macht Projekt-Autorisierung schwieriger nachvollziehbar.

## OAuth-Design

### Endpunkte

| Endpunkt                                      | Zweck                                                                                        |
| --------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `GET /.well-known/oauth-protected-resource`   | RFC 9728 Resource Metadata mit `resource`, `authorization_servers` und unterstützten Scopes. |
| `GET /.well-known/oauth-authorization-server` | RFC 8414 Metadata für Authorize/Token/Register/JWKS.                                         |
| `POST /api/oauth/register`                    | Dynamic Client Registration für Claude/Codex, sofern Client es unterstützt.                  |
| `GET /api/oauth/authorize`                    | Authorization-Code-Flow mit PKCE; nutzt bestehende Rankheld-Session und Consent-Seite.       |
| `POST /api/oauth/token`                       | Code-gegen-Token und Refresh-Token-Flow.                                                     |
| `POST /api/oauth/revoke`                      | Token widerrufen.                                                                            |
| `GET /api/mcp` und `POST /api/mcp`            | Streamable HTTP MCP-Endpunkt.                                                                |

### Tokenformat

Empfohlen: signierte JWT Access Tokens mit kurzer Laufzeit und rotierende Refresh Tokens.

Access Token Claims:

| Claim                 | Inhalt                                                                     |
| --------------------- | -------------------------------------------------------------------------- |
| `iss`                 | `BETTER_AUTH_URL` bzw. kanonische Rankheld-URL.                            |
| `sub`                 | Rankheld `user.id`.                                                        |
| `aud`                 | Kanonische MCP Resource URI, z. B. `https://rankheld.example.com/api/mcp`. |
| `scope`               | Leerzeichengetrennte MCP-Scopes.                                           |
| `client_id`           | Registrierter MCP-Client.                                                  |
| `exp` / `iat` / `jti` | Laufzeit und Widerrufsbarkeit.                                             |

Refresh Tokens sollten gehasht in Postgres gespeichert werden. Access Tokens sollten nicht persistiert werden; für Audit reicht `jti`, Client, User und Scope.

### Scopes

Minimaler Scope-Satz für die erste Version:

| Scope                       | Bedeutung                                                            |
| --------------------------- | -------------------------------------------------------------------- |
| `rankheld:project:read`     | Projekte, Metriken, Snapshots und Basisdaten lesen.                  |
| `rankheld:analysis:read`    | Analysepakete, Sync-/Worker-Events und abgeleitete Insights lesen.   |
| `rankheld:annotation:write` | Performance-Annotations inklusive Maßnahmen erstellen/aktualisieren. |
| `rankheld:context:write`    | Agent-Kontext für ein Projekt setzen.                                |
| `offline_access`            | Refresh Tokens für wiederkehrende Client-Nutzung.                    |

### Client-Registrierung

Für beste Interoperabilität sollten beide Wege unterstützt werden:

1. **Dynamic Client Registration**: Standardpfad für Clients, die DCR nutzen.
2. **Manuelle Client-Registrierung**: Admin-UI oder Seed-Konfiguration für feste `client_id`, optionale `client_secret`, feste Callback-Ports und erlaubte Redirect-URIs.

Claude Code kann damit direkt über `--client-id`, `--client-secret` und `--callback-port` angebunden werden. Für Codex kann zusätzlich dokumentiert werden, wie `oauth_resource` bzw. die kanonische Resource-URI gesetzt wird, falls der jeweilige Codex-Stand dies benötigt.

## MCP-Tool-Katalog

### Read-only Tools

| Tool                               | Zweck                                                                                                        | Benötigter Scope         |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------ |
| `rankheld_list_projects`           | Projekte des Users mit CUID, Root-URL und Status auflisten.                                                  | `rankheld:project:read`  |
| `rankheld_get_project_context`     | Kompakten Projektkontext liefern: Domain, GSC-Property, letzte Syncs, wichtigste KPIs, bekannte Constraints. | `rankheld:project:read`  |
| `rankheld_analyze_performance`     | Performance-Zeitraum analysieren: Gewinner/Verlierer, Query/Page-Korrelation, CWV-Bezug.                     | `rankheld:analysis:read` |
| `rankheld_list_sync_events`        | Sync- und Worker-Ereignisse für Diagnose bereitstellen.                                                      | `rankheld:analysis:read` |
| `rankheld_get_annotation_timeline` | Bestehende Performance-Annotations für einen Zeitraum laden.                                                 | `rankheld:analysis:read` |
| `rankheld_get_measure_board`       | Maßnahmen-Annotations nach Status, Priorität und Zielobjekten gruppiert laden.                               | `rankheld:analysis:read` |

### Write Tools

| Tool                           | Zweck                                                                                                                                    | Benötigter Scope            | Sicherheitsregel                                  |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | ------------------------------------------------- |
| `rankheld_create_annotation`   | Eintrag in `performance_annotations` plus Keyword/Page-Zuordnungen erstellen; Maßnahmen werden über Annotation-Typ/Metadaten abgebildet. | `rankheld:annotation:write` | Nur für Projekte des Token-Users.                 |
| `rankheld_update_annotation`   | Bestehende Performance-Annotation aktualisieren, z. B. Maßnahmenstatus oder Evidenz.                                                     | `rankheld:annotation:write` | Nur für Annotationen des Token-Users/Projekts.    |
| `rankheld_set_project_context` | Persistenten Agent-Kontext setzen/ersetzen.                                                                                              | `rankheld:context:write`    | Kontextgröße begrenzen, sensible Inhalte blocken. |

## Datenmodell-Erweiterungen

### Neue Tabellen

```text
mcp_oauth_clients
mcp_oauth_authorization_codes
mcp_oauth_refresh_tokens
mcp_oauth_consents
mcp_tool_invocations
mcp_project_contexts
```

### `performance_annotations` als Maßnahmenmodell

Maßnahmen dürfen nicht als separates Action-Modell dupliziert werden. Stattdessen bleibt `performance_annotations` die fachliche Quelle für:

- klassische Ereignisnotizen, z. B. Relaunch, Content-Update, technische Änderung;
- agentenerstellte Maßnahmenvorschläge;
- geplante, laufende oder erledigte Maßnahmen;
- Evidenz zu Queries, Pages, CWV-Metriken, Sync-Events und Worker-Events.

Falls die bestehenden Felder `date`, `note` sowie Keyword-/Page-Zuordnungen für Maßnahmenstatus und Evidenz nicht ausreichen, sollte `performance_annotations` gezielt erweitert werden, z. B. um optionale Felder wie:

- `kind`: `note`, `measure`, `incident`, `experiment`;
- `status`: `suggested`, `planned`, `in_progress`, `done`, `dismissed`;
- `priority`: `low`, `medium`, `high`, `critical`;
- `evidence`: JSON mit Metriken, Zeitraum, betroffenen URLs/Queries und Tool-Input-Zusammenfassung;
- `created_by_client_id` für MCP-Audit.

Die bestehenden Tabellen `performance_annotation_keywords` und `performance_annotation_pages` bleiben die Zielobjekt-Zuordnung. Ein separates `project_actions`/`project_action_targets`-Modell ist ausdrücklich nicht vorgesehen.

### `mcp_project_contexts`

Vorgeschlagene Felder:

- `project_id`, `user_id`, `context_key`
- `content`: Markdown oder JSON, max. z. B. 32 KB.
- `visibility`: `private`, später optional `team`.
- `source_client_id`
- `created_at`, `updated_at`

### `mcp_tool_invocations`

Auditfelder:

- `user_id`, `client_id`, `tool_name`, `project_id`
- `request_id`, `scopes`, `status`, `duration_ms`
- `input_hash`, `output_summary`, `error_message`
- Keine vollständigen Token, keine vollständigen sensiblen Payloads.

## Context-Strategie

Der MCP-Server sollte bei jedem Analyseaufruf einen deterministischen Kontext zusammensetzen:

1. **Identity Context**: User-ID, Locale, freigegebene Scopes, Client-ID.
2. **Project Context**: Projekt-CUID, Root-URL, GSC-Property, Backfill-/Sync-Status.
3. **Metric Context**: Zeitraum, Top Queries/Pages, CWV-Verteilung, Sitemap-Deltas.
4. **Operational Context**: letzte Sync-/Worker-Events, aktive Jobs, bekannte Fehler.
5. **Persisted Agent Context**: vom User oder Agent gesetzte Projektregeln, z. B. „keine Maßnahmen für `/blog/legacy/*`“.
6. **Safety Context**: erlaubte Schreiboperationen, verlangte Confirmation-Ebene, Datenschutzregeln.

`rankheld_set_project_context` sollte nur den persistierten Agent-Kontext ändern. Der restliche Kontext wird serverseitig berechnet und bleibt dadurch reproduzierbar.

## Sicherheits- und Datenschutzregeln

- MCP-Endpunkt ausschließlich über HTTPS veröffentlichen.
- Jeder MCP-Request muss Bearer Token, Scope und Audience prüfen.
- Kein Token-Passthrough zu Google APIs; Google-Zugriffe laufen weiter über gespeicherte `gsc_connections` des Rankheld-Users.
- Schreibtools müssen idempotent werden oder einen `idempotency_key` akzeptieren.
- Tool-Ausgaben sollten begrenzt und paginiert sein, damit Clients nicht unnötig viele personenbezogene oder geschäftskritische Daten erhalten.
- Tool-Inputs und Tool-Outputs nicht ungefiltert loggen; stattdessen Hashes und Zusammenfassungen speichern.
- Projektzugriff immer über `projects.userId = token.sub` validieren.
- Für `rankheld_create_annotation` und `rankheld_update_annotation` klare Servervalidierung mit Zod-Schemas verwenden.

## Maßnahmenplan

### Phase 0 — Spezifikation und Spike

- MCP SDK auswählen: TypeScript SDK bevorzugt, sofern Nitro/Node-Deployment kompatibel ist.
- Minimalen `/api/mcp` Streamable-HTTP-Prototyp lokal ohne OAuth gegen MCP Inspector testen.
- Prüfen, ob Better Auth als OAuth Authorization Server erweitert werden kann oder ob schlanke eigene OAuth-Tabellen schneller und kontrollierbarer sind.

Exit: `tools/list` funktioniert lokal; OAuth-Entscheidung dokumentiert.

### Phase 1 — OAuth Foundation

- DDL/Migrationen für OAuth-Clients, Codes, Refresh Tokens, Consents und Tool-Audit anlegen.
- Protected Resource Metadata und Authorization Server Metadata ausliefern.
- Authorization-Code-Flow mit PKCE implementieren.
- DCR plus manuelle Client-Registrierung unterstützen.
- JWT-Signatur/JWKS und Token-Validation implementieren.

Exit: Claude Code kann sich gegen Staging authentifizieren und `tools/list` abrufen.

### Phase 2 — Read-only Analyse

- `rankheld_list_projects`, `rankheld_get_project_context`, `rankheld_analyze_performance` und `rankheld_list_sync_events` implementieren.
- Tool-Ausgaben auf kompakte, agentenfreundliche JSON-Schemas normalisieren.
- Paginierung und `date_range`-Limits erzwingen.

Exit: Ein Agent kann ohne Copy/Paste eine Projektanalyse erstellen.

### Phase 3 — Annotations und Maßnahmen

- Bestehende `performance_annotations` als einziges Schreibmodell für Annotations und Maßnahmen verwenden.
- Nur falls nötig: `performance_annotations` minimal um optionale Felder für `kind`, `status`, `priority`, `evidence` und `created_by_client_id` erweitern.
- `rankheld_create_annotation` und `rankheld_update_annotation` implementieren; Maßnahmen sind Annotationen mit `kind = measure`.
- Bestehende Annotation-Timeline bzw. eine darauf aufbauende Maßnahmenansicht ergänzen, damit agentenerstellte Maßnahmen in Rankheld sichtbar werden.

Exit: Agent erstellt eine Maßnahmen-Annotation, die auditierbar ist und im bestehenden Annotation-Konzept sichtbar bleibt.

### Phase 4 — Persistenter Projektkontext

- `mcp_project_contexts` einführen.
- `rankheld_set_project_context` und Kontextauflösung in Analyse-Tools integrieren.
- Sicherheitsfilter gegen Secrets, zu große Inhalte und fremde Projekt-IDs einbauen.

Exit: Ein Agent kann Projektregeln setzen, und spätere Analysen berücksichtigen diese Regeln.

### Phase 5 — Produktionshärtung

- Rate Limits pro User, Client und Tool.
- Observability: Tool-Latenz, Fehlerquote, Scope-Denials, Token-Refresh-Erfolge.
- E2E-Tests mit Claude Code und Codex CLI dokumentieren.
- Runbook für Client-Registration, Token-Revoke und Incident Response erstellen.

Exit: Stabile Nutzung in produktionsähnlicher Umgebung mit dokumentierter Wiederherstellung.

## Teststrategie

| Ebene       | Checks                                                                                                 |
| ----------- | ------------------------------------------------------------------------------------------------------ |
| Unit        | OAuth-State, PKCE, JWT-Claims, Scope-Guard, Tool-Zod-Schemas.                                          |
| Integration | Nitro-Endpunkte für Metadata, Authorize, Token, MCP `tools/list`, einzelne Tool Calls.                 |
| Security    | Audience mismatch, abgelaufener Token, fehlender Scope, fremde Projekt-CUID, ungültige Redirect-URI.   |
| Client E2E  | Claude Code: `claude mcp add --transport http ...`; Codex: Config mit `url` und ggf. `oauth_resource`. |
| Regression  | Bestehende GSC-, CWV- und Worker-Tests unverändert grün.                                               |

## Beispiel-Konfigurationen

### Claude Code

```bash
claude mcp add --transport http \
  --callback-port 8080 \
  rankheld https://rankheld.example.com/api/mcp
```

Mit vorab registriertem Client:

```bash
claude mcp add --transport http \
  --client-id rankheld-claude-code \
  --client-secret \
  --callback-port 8080 \
  rankheld https://rankheld.example.com/api/mcp
```

### Codex

```toml
[mcp_servers.rankheld]
url = "https://rankheld.example.com/api/mcp"
oauth_resource = "https://rankheld.example.com/api/mcp"
```

Anschließend, abhängig vom installierten Codex-Stand:

```bash
codex mcp login rankheld
```

Falls der verwendete Codex-Stand DCR oder `oauth_resource` nicht korrekt unterstützt, sollte für Tests ein kurzlebiger, manuell erstellter Bearer Token mit eng begrenzten Scopes vorgesehen werden.

## Offene Entscheidungen

1. Soll OAuth vollständig in Rankheld implementiert werden oder über eine Better-Auth-Erweiterung laufen?
2. Werden MCP-Clients pro User, pro Deployment oder global registriert?
3. Welche optionalen Felder braucht `performance_annotations`, damit Maßnahmenstatus und Evidenz ohne separates Action-Modell abgebildet werden können?
4. Welche maximale Kontextgröße ist pro Projekt zulässig?
5. Soll ein Admin alle MCP-Consents organisationsweit widerrufen können?

## Empfohlener nächster Schritt

Als nächstes sollte Phase 0 umgesetzt werden: ein kleiner MCP-HTTP-Spike ohne produktive Schreibtools, aber mit finaler URL-Struktur, Metadata-Formaten und einem read-only `rankheld_list_projects` Tool. Dadurch werden Client-Interop-Fragen früh sichtbar, bevor OAuth-Felder und mögliche Annotation-Erweiterungen festgeschrieben werden.
