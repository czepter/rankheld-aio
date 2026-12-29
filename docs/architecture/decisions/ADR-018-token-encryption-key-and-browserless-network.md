# ADR-018: Auswahl des Token-Schlüssels und Netztrennung für Browserless

## Status

**Akzeptiert** (2026-12-29).

## Kontext

1. **Verschlüsselung gespeicherter Provider-Tokens (`GSC_TOKEN_ENC_KEY`):**
   Alle gespeicherten OAuth- und API-Tokens (Google Search Console, Google Analytics, Bing Webmaster Tools, weitere Analytics-Quellen) werden mit AES-256-GCM (32-Byte-Schlüssel, 64 Hex-Zeichen) verschlüsselt. In `docker-compose.coolify.yml` erzeugt Coolify für Neuinstallationen einen Hex-Schlüssel über `${SERVICE_HEX_64_GSCTOKEN}`, während bestehende Installationen ihren 64-Hex-Schlüssel in `${SERVICE_BASE64_GSC_TOKEN}` halten. Zudem erzeugen Coolify-Versionen vor v4.0.0 (`coollabsio/coolify#9820`) für `SERVICE_HEX_64_*` 128 Hex-Zeichen (64 Zufallsbytes) statt 64 Hex-Zeichen.

2. **Netzwerktopologie von `browserless`:**
   `browserless` führt einen Headless-Chromium-Prozess für Rendering-Erkennung, Site-Audits und Lighthouse aus und lädt externe Zielseiten aus dem Internet. Für diese Aufgabe benötigt der Container ausschließlich ausgehenden Internetzugang und Erreichbarkeit aus `app` und `worker`, aber keinen Netzwerkzugriff auf `timescaledb` oder `redis`.

## Entscheidung

### 1. Token-Verschlüsselungsschlüssel (`server/infra/token-encryption-key.ts`, `server/infra/env.ts`, `server/utils/google-oauth.ts`)

- **Beide Coolify-Variablen bleiben als Magic Envs erhalten:** `docker-compose.coolify.yml` übergibt an `app` und `worker` sowohl `GSC_TOKEN_ENC_KEY=${SERVICE_HEX_64_GSCTOKEN}` als auch `GSC_TOKEN_ENC_KEY_LEGACY=${SERVICE_BASE64_GSC_TOKEN}`.
- **64- und 128-Hex in `GSC_TOKEN_ENC_KEY`:** `GSC_TOKEN_ENC_KEY` akzeptiert 64 Hex-Zeichen direkt oder 128 Hex-Zeichen (verwendet werden die ersten 64 Hex-Zeichen als 32-Byte-Schlüssel). Damit starten Neuinstallationen sowohl auf Coolify vor v4.0.0 als auch ab v4.0.0.
- **Aktiver Verschlüsselungsschlüssel und Fallback beim Entschlüsseln:** Ist `GSC_TOKEN_ENC_KEY_LEGACY` ein gültiger 64-Hex-Wert, wird damit verschlüsselt; andernfalls wird mit einem gültigen `GSC_TOKEN_ENC_KEY` verschlüsselt. Sind beide Werte gültig und verschieden, dient der jeweils andere beim Entschlüsseln als Fallback. Nicht-Hex-Werte in `GSC_TOKEN_ENC_KEY_LEGACY` (wie von Coolify bei Neuinstallationen für `SERVICE_BASE64_*` erzeugt) werden ignoriert.
- **Startprüfung:** Der Prozessstart scheitert nur dann an der Schlüsselprüfung, wenn mindestens eine der beiden Variablen gesetzt ist, aber keine der beiden einen brauchbaren Schlüssel liefert.

### 2. Netztrennung für Browserless (`docker-compose*.yml`)

- **`browserless` hängt ausschließlich im eigenen Bridge-Netz `browserless-network`.**
- **`timescaledb`, `redis` (sowie `cloudflared` bzw. `mailpit`) hängen nicht in `browserless-network`.**
- **`app` und `worker` hängen in beiden Netzen** (`rankheld-network` bzw. `default` sowie `browserless-network`), sodass `http://browserless:3000` unverändert erreichbar bleibt und gleichzeitig die Datenspeicher im Backend-Netz von `browserless` getrennt sind.
- **Explizite Netzdeklaration in Coolify-Stacks:** `docker-compose.coolify.yml` und `docker-compose.coolify-dev.yml` deklarieren neben `browserless-network` auch `default` explizit im Top-Level-Block `networks:`.

## Gründe und Folgen

- **Bestehende Installationen und Rollback:** Weil ein gültiger 64-Hex-Wert in `GSC_TOKEN_ENC_KEY_LEGACY` beim Verschlüsseln Vorrang behält, bleiben alle gespeicherten und neu angelegten Verbindungen mit dem bisherigen Schlüssel verschlüsselt. Ein Upgrade kommt ohne Datenmigration und ohne manuelle Änderung in Coolify aus, und ein Rückweg auf v0.3.1 liest alle Verbindungen weiterhin.
- **Neuinstallationen:** Über `SERVICE_HEX_64_GSCTOKEN` steht sofort ein gültiger 64- oder 128-Hex-Schlüssel bereit; der automatisch erzeugte Base64-Wert in `SERVICE_BASE64_GSC_TOKEN` stört weder den Start noch die Laufzeit.
- **Schlüssel-Schwärzung:** Sowohl `GSC_TOKEN_ENC_KEY` als auch `GSC_TOKEN_ENC_KEY_LEGACY` sind in `server/infra/logger.ts` als geheim markiert.
- **Netzsegmentierung und architektonische Grenzen:**
  - `browserless` kann die internen Datendienste (`timescaledb`, `redis`) sowie `cloudflared` und `mailpit` in Standard-Docker-Compose-Stacks über Docker-DNS und Routing nicht mehr erreichen, während `app` und `worker` `browserless:3000` wie gewohnt ansprechen.
  - Da `browserless-network` eine bidirektionale Bridge zwischen `browserless`, `app` und `worker` ist, bleibt `app:3000` aus Sicht von `browserless` über dieses Netz erreichbar. Schutz vor Zugriffen auf interne App-Endpunkte erfolgt daher zusätzlich auf Anwendungsebene (Authentifizierung, URL-Validierung) und nicht allein durch die Netztopologie.
  - Link-Local- und Cloud-Metadaten-Adressen (`169.254.0.0/16`) sowie Host-Dienste liegen außerhalb der Docker-Compose-Bridge-Isolation; eine Abschottung dagegen erfordert Host-seitige Firewall-/Egress-Regeln.
  - Coolify kann je nach Netzwerkkonfiguration der Instanz ein eigenes Stack-Netz (`<uuid>`) in alle Dienste eines Compose-Stacks injizieren. Die wirksame Isolation zwischen `browserless` und den Backend-Diensten hängt auf Coolify daher zusätzlich von der dortigen Netzwerkkonfiguration ab.
