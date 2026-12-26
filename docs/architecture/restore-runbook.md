# Wiederanlauf: Test und Ernstfall

Dieses Dokument enthält keine echten Adressen, Bucket-Namen oder Schlüssel.
Die stehen im Passwortspeicher, nicht im Repository.

## 1. Der Wiederanlauf-Test

`scripts/restore-drill/restore-drill.mjs` holt das neueste Datenbank-Backup und
das neueste Rohdaten-Archiv aus S3, stellt beides in einer abgeschotteten
Umgebung wieder her, startet die App ohne Worker, prüft sie und löscht danach
alles. Der Test liest nur aus S3 und ändert nichts an der Produktion.

### Voraussetzungen

- Ein Linux-Rechner mit lokalem Docker und `buildx`, `git`, `ip` und Node 22
  oder neuer. `pnpm install` ist nicht nötig.
- Mindestens 15 GB freier Platz im Docker-Verzeichnis. Die Generalprobe mit
  kleinen Daten brauchte knapp 6 GB (Build-Cache 3,7 GB, App-Image 1,5 GB).
  Dazu kommen Dump, wiederhergestellte Datenbank und zweimal die Rohdaten
  (Archiv und entpackt).
- Zeit: mit kleinen Daten 5 bis 7 Minuten, davon 4 bis 5 Minuten Image-Build.
  Dazu kommen Herunterladen und Restore der echten Datenmenge.
- **Während des echten Laufs darf kein T3-Thread und kein anderer Agent auf
  diesem Rechner arbeiten.** Wer hier Docker bedienen kann, kann die
  wiederhergestellten Daten und die Schlüssel im Speicher lesen.
- Für S3 ein Schlüsselpaar, das nur lesen und auflisten darf.

### Konfiguration

Die nicht geheimen Werte stehen in einer Datei **außerhalb** des Repositories,
zum Beispiel `~/.config/rankheld/restore-drill.conf`:

```
S3_ENDPOINT=https://s3.example.invalid
S3_REGION=<region>
S3_BUCKET=<bucket>
DB_PREFIX=<pfad zu den datenbank-backups>
RAW_PREFIX=<pfad zu den rohdaten-archiven>
```

Weitere Einträge: `GIT_REF` (Vorgabe `origin/main`), `DB_PATTERN`,
`RAW_PATTERN`, `TIMESCALE_VERSION`, `SUBNET_POOL`, `MIN_FREE_GB`. Jeder geht
auch als Option, siehe `--help`.

Erwartete Dateinamen:

- Datenbank: `pg-dump-<db>-<Unix-Zeit>.dmp` (pg_dump im Custom-Format)
- Rohdaten: ein `.tar.gz`, dessen Name `serp_raw` oder `serp-raw` und einen
  Zeitstempel enthält (Unix-Zeit oder `JJJJMMTT-HHMMSS`)

Heißen die Dateien anders, das passende Muster mit der Gruppe `(?<ts>...)`
als `DB_PATTERN` oder `RAW_PATTERN` setzen.

### Starten

Selbst in einer Konsole, aus dem Repository heraus:

```
node scripts/restore-drill/restore-drill.mjs --config ~/.config/rankheld/restore-drill.conf
```

(`pnpm restore:drill --config ...` tut dasselbe.)

Nach der Vorprüfung fragt der Test drei Werte verdeckt ab:

| Abfrage             | Inhalt                                    |
| ------------------- | ----------------------------------------- |
| `RESTORE_GSC_KEY`   | der Wert von `GSC_TOKEN_ENC_KEY` (64 Hex) |
| `RESTORE_S3_KEY`    | Zugriffsschlüssel für den Backup-Speicher |
| `RESTORE_S3_SECRET` | das Geheimnis dazu                        |

Strg+C bricht jederzeit ab und räumt auf. Währenddessen nicht das Fenster
schließen; die Meldung `nichts übrig` abwarten.

### Ergebnis lesen

Am Ende steht je Prüfung `bestanden` oder `NICHT bestanden`, dann Dauer, Platz
und das Gesamturteil. Der Exitcode ist 0 nur, wenn alles bestanden ist und
nichts liegen blieb. Die Ausgabe enthält Zahlen und Daten, keine Adressen,
Namen, Domains oder Suchbegriffe.

| Prüfung                | Bestanden heißt                                                                   |
| ---------------------- | --------------------------------------------------------------------------------- |
| Anmeldung              | ein Konto der Kopie meldet sich an, ein falsches Passwort wird abgewiesen         |
| Projekte je Konto      | die App liefert genau die eigenen und geteilten Projekte, ein fremdes nicht       |
| Ranking-Verlauf        | Messpunkte sind da und die App liefert sie aus                                    |
| Entschlüsselung        | jedes gespeicherte Token lässt sich mit dem Schlüssel lesen                       |
| Rohdaten               | jede in der Datenbank genannte Datei ist im Archiv und gültiges JSON              |
| Kein Zugang nach außen | DNS, Internet und Host sind aus App, Datenbank und Prüfcontainer nicht erreichbar |

Die Anmeldung setzt dafür **in der Kopie** das Passwort eines Kontos neu.

Bei den Rohdaten zählt `neuer als das Archiv` die Dateien, die erst nach dem
Archiv entstanden sind. Sie sind kein Fehler, aber sie wären im Ernstfall weg.

Häufige Meldungen:

| Meldung                               | Ursache                                                                |
| ------------------------------------- | ---------------------------------------------------------------------- |
| `S3 lehnt die Zugangsdaten ab`        | Schlüssel oder Geheimnis falsch, oder ohne Leserecht                   |
| `Kein ... gefunden`                   | Präfix oder Dateinamen-Muster passt nicht                              |
| Entschlüsselung `nicht lesbar`        | falscher `GSC_TOKEN_ENC_KEY`, oder er wurde seit dem Verbinden ersetzt |
| `Das Datenbank-Backup ist beschädigt` | Dump unvollständig; das nächstältere prüfen                            |
| `rolle-fehlt`                         | der Dump stammt von einem anderen Datenbank-Benutzer als `app`         |
| `... fehlen` bei den Rohdaten         | Archiv unvollständig                                                   |

Ein fehlgeschlagener Test heißt: Das Backup taugt so nicht für den Ernstfall.
Die Ursache jetzt beheben.

### Reste löschen

Der Test räumt selbst auf, auch nach Fehlern und Strg+C. Nach `kill -9`,
Stromausfall oder Neustart:

```
node scripts/restore-drill/restore-drill.mjs cleanup
node scripts/restore-drill/restore-drill.mjs cleanup --run-id rd-<...>
```

Ohne `--run-id` entfernt `cleanup` die Reste **aller** Läufe, auch eines gerade
laufenden. Entfernt wird nur, was das Label `rankheld.restore-drill` oder den
Namensvorsatz `rankheld-rd-` trägt, dazu die Images, die der Lauf selbst
geholt hat.

### Was beim Umgang mit den Schlüsseln garantiert ist

Zugesichert und in der Generalprobe nachgeprüft: Die drei Werte werden nicht
angezeigt und stehen nicht in Kommandozeilen, in `docker inspect`, in
Container-Logs oder in Dateien. Sie gehen nur über stdin in die Container.

Nicht zu verhindern:

- `root` und jeder mit Docker-Zugriff kann während des Laufs den
  Arbeitsspeicher und `/proc/<pid>/environ` der inneren Prozesse lesen. Im
  Abhol-Container liegt das S3-Schlüsselpaar so in der Umgebung von `rclone`.
- Speicherseiten können in den Swap geraten.
- Die wiederhergestellten Daten liegen während des Laufs unverschlüsselt in
  Docker-Volumes. Löschen überschreibt sie nicht.
- Was beim Einfügen in der Zwischenablage liegt, bleibt dort.

Die Passwörter und Geheimnisse, die der Test selbst für Datenbank und App
erzeugt, sind Wegwerfwerte und in `docker inspect` sichtbar.

### Generalprobe

`scripts/restore-drill/rehearse/rehearse.mjs` spielt den Test samt Fehlerfällen
mit erfundenen Daten und Schlüsseln gegen ein lokales Wegwerf-S3 durch. Sie
braucht `pnpm install` und dauert rund 30 Minuten:

```
node scripts/restore-drill/rehearse/rehearse.mjs --work /tmp/restore-probe
```

## 2. Ernstfall: Wiederanlauf auf einem neuen Server

### Schlüssel und Zugänge

Die Namen entsprechen `docker-compose.coolify.yml`. Unter Coolify kommen
mehrere Werte aus automatisch erzeugten `SERVICE_...`-Variablen; auf einem
neuen Server sind das **neue** Zufallswerte, die man bewusst überschreiben muss.

**Muss vom alten Stand kommen.** Außerhalb des Servers aufbewahren.

| Variable                                         | Ohne den alten Wert                                                                                                                                                                          |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GSC_TOKEN_ENC_KEY` (`SERVICE_BASE64_GSC_TOKEN`) | alle gespeicherten Verbindungen zu Google, Bing und Analyse-Quellen sind unlesbar und müssen neu verbunden werden. Muss 64 Hex-Zeichen haben; ein neu erzeugter Wert von Coolify passt nicht |

Dazu die Zugangsdaten zum Backup-Speicher, sonst gibt es nichts
wiederherzustellen.

**Aus dem jeweiligen Anbieterkonto neu zu beschaffen:** `GOOGLE_CLIENT_ID`,
`GOOGLE_CLIENT_SECRET`, `BING_CLIENT_ID`, `BING_CLIENT_SECRET`,
`DATAFORSEO_LOGIN`, `DATAFORSEO_PASSWORD`, `NUXT_SMTP_HOST`, `NUXT_SMTP_PORT`,
`NUXT_SMTP_USER`, `NUXT_SMTP_PASS`, `NUXT_SMTP_SECURE`, `NUXT_MAIL_FROM`.
Bei einem neuen OAuth-Client müssen alle Verbindungen neu hergestellt werden.

**Neu erzeugbar:**

| Variable                                              | Folge eines neuen Werts                                                                                           |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `BETTER_AUTH_SECRET` (`SERVICE_BASE64_BETTER_AUTH`)   | alle sind abgemeldet, offene Bestätigungs- und Passwort-Links sind ungültig, MCP-Clients müssen sich neu anmelden |
| `OAUTH_STATE_SECRET` (`SERVICE_BASE64_OAUTH`)         | gerade laufende Verbindungs-Dialoge brechen ab                                                                    |
| `DATAFORSEO_POSTBACK_SECRET`                          | Rückmeldungen zu vorher beauftragten Messungen werden abgewiesen; der Worker holt Ergebnisse beim Abgleich nach   |
| `OG_IMAGE_SECRET` (`SERVICE_BASE64_OGIMAGE`)          | alte Vorschaubild-Adressen werden ungültig                                                                        |
| `APP_KEY` (`SERVICE_BASE64_APPKEY`)                   | keine; der Server-Code liest ihn nicht                                                                            |
| `SERVICE_PASSWORD_DB`, `SERVICE_PASSWORD_BROWSERLESS` | keine                                                                                                             |
| `ADMIN_MCP_TOKEN` (optional)                          | im Client neu eintragen                                                                                           |

Ohne Geheimnis: `BETTER_AUTH_URL` (öffentliche Adresse),
`NUXT_PUBLIC_LEGAL_IMPRINT_URL`, `NUXT_PUBLIC_LEGAL_PRIVACY_URL`,
`DATAFORSEO_BASE_URL`, `DATAFORSEO_SERP_DEPTH`.

### Reihenfolge

**Der Worker startet zuletzt.** Er verschickt Mails, beauftragt kostenpflichtige
Messungen und führt Aufräum-Jobs aus, auch auf einem halb wiederhergestellten
Stand. Kann die Plattform nur den ganzen Stack starten, den Dienst `worker`
vorher abschalten.

1. **Schlüssel eintragen**, alle aus den Tabellen oben.
2. **Nur `timescaledb` und `redis` starten.**
3. **Datenbank wiederherstellen.** Das Image legt die Erweiterung in der
   neuesten Version an; der Dump braucht seine eigene. Deshalb die Datenbank
   leer neu anlegen (`<db-container>` ist der Datenbank-Container):

   ```
   docker cp <dump>.dmp <db-container>:/tmp/db.dmp
   # Version, mit der der Dump entstand (Zeile timescaledb_version):
   docker exec <db-container> pg_restore --data-only -n _timescaledb_catalog -t metadata -f - /tmp/db.dmp

   docker exec <db-container> psql -U app -d postgres -c "DROP DATABASE app WITH (FORCE)"
   docker exec <db-container> psql -U app -d postgres -c "CREATE DATABASE app TEMPLATE template0"
   docker exec <db-container> psql -U app -d app -c "CREATE EXTENSION timescaledb VERSION '<version>'"
   docker exec <db-container> psql -U app -d app -c "SELECT timescaledb_pre_restore()"
   docker exec <db-container> pg_restore --no-owner --no-privileges -U app -d app /tmp/db.dmp
   docker exec <db-container> psql -U app -d app -c "SELECT timescaledb_post_restore()"
   docker exec <db-container> psql -X -U app -d app -c "ALTER EXTENSION timescaledb UPDATE"
   docker exec <db-container> rm /tmp/db.dmp
   ```

   Meldet `pg_restore` etwas anderes als `extension "timescaledb" already
exists`, anhalten und klären. Der Datenbank-Benutzer muss wie vorher `app`
   heißen.

4. **Rohdaten einspielen** in das Volume `serp_raw_data` (im Container
   `/app/.data/serp-raw`). Die Ordner mit den Zahlen gehören direkt dorthin,
   ein vorangestellter Ordner aus dem Archiv fällt weg. Besitzer ist die
   Benutzer-ID 1000.

   ```
   docker run --rm -v <volume>:/ziel -v <ordner-mit-archiv>:/quelle:ro redis:7-alpine \
     sh -c 'tar -xzf /quelle/<archiv>.tar.gz -C /ziel --strip-components=<n> && chown -R 1000:1000 /ziel'
   ```

5. **`browserless` und `app` starten.** Die App führt beim Start ausstehende
   Migrationen aus.
6. **Prüfen** (siehe unten).
7. **Erst jetzt den `worker` starten.** DNS vorher umstellen, damit
   Rückmeldungen ankommen.

### Woran man den Erfolg erkennt

- `/api/health` antwortet `{"status":"ok"}`.
- Die Anmeldung mit einem bestehenden Konto klappt, die Projekte sind da.
- Ein Ranking-Verlauf zeigt Werte bis zum Tag des Backups.
- Die verbundenen Quellen zeigen keinen Fehler, und eine Synchronisation läuft
  durch (das beweist den richtigen `GSC_TOKEN_ENC_KEY`).
- Nach dem Worker-Start: `/api/health/worker` ist grün, die erste Messung am
  Folgetag kommt an.

### Was seit dem letzten Backup verloren ist

- Alle Änderungen seit dem letzten Datenbank-Backup, bei täglicher Sicherung bis
  zu ein Tag: neue Konten, Projekte, Suchbegriffe, Einstellungen, Messwerte.
  Manches lässt sich nachladen (Search Console, Analyse-Quellen), eigene
  SERP-Messungen dieses Zeitraums nicht.
- Rohdaten seit dem letzten Rohdaten-Archiv. Die ausgewerteten Ergebnisse
  stehen in der Datenbank, nur eine spätere Neuauswertung fehlt für diese Tage.
- Sitzungen, die nach dem Backup entstanden sind; bei neuem
  `BETTER_AUTH_SECRET` alle.
- Der Inhalt von Redis: wartende Jobs, Zwischenspeicher, Zähler für
  Anfrage-Limits. Die Zeitpläne legt der Worker beim Start neu an.
