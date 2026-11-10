# Review: Auswertung der SERP-Messqualität (A1a)

**Geprüfte Spec:** `docs/superpowers/specs/2026-11-10-serp-quality-report-design.md`
**Reviewer:** unabhängig, nur lesend gegen Repo-Stand `068cdf2`. Keine Datenbankverbindung.
**Datum:** 2026-11-10

## Urteil

**FREIGABE MIT AUFLAGEN.**

Der Ist-Zustand ist außergewöhnlich sauber belegt — ich habe jede tragende
Aussage im Code nachgeschlagen und **keinen einzigen Faktenfehler** gefunden.
Die Statistik (Wilson-Obergrenze, Schwellen) ist korrekt gerechnet, und die
Datenbanksicherung ist ein tragfähiges Verteidigungs­modell in der Tiefe. Eine
Auflage ist blockierend: die Entscheidungsregel benutzt die **Ausfall-Zacke (A)**
als gleichberechtigten Bau-Auslöser, obwohl genau dieser Fall im gewählten
Bewertungsfenster schon vom Miss-Recheck abgefangen wird — die Spec sägt sich
den Ast mit ihren eigenen Ist-Befunden ab. Das muss geklärt werden, bevor dem
Entscheidungsblock des Berichts zu trauen ist. Zwei kleinere Auflagen (siehe
unten) sind leicht erledigt.

## Blockierende Befunde

### B1 — Die Ausfall-Zacke (A) ist im Bewertungsfenster zirkulär/neutralisiert

**Fundstelle Spec:** Entscheidungsregel 3.7, Tabelle Zeile „A1b bauen … `L(A) ≥ 0,5 %`"
(Spec Z. 133); Definition der Ausfall-Zacke 3.5 (Spec Z. 93); Bewertungsfenster
„vollständige ISO-Wochen ab `--decision-from` (Standard 2026-10-19 …)" (Spec Z. 126);
`A = Ausfall-Zacken / N` (Spec Z. 128).
**Fundstelle Code:** `server/services/serp/import.ts:228-238` (ok-Messung mit
verlorenem Rang bekommt genau einen Recheck, `previousRetries === 0 && shouldRecheckMiss`),
`server/services/serp/miss-recheck.ts:19-34` (`previous <= ALERT_MAX_POSITION` und
jetzt null), `server/services/notifications/alert-rules.ts:18` (`ALERT_MAX_POSITION = 30`),
`server/repositories/serp-measurement.repo.ts:66-86` (`recordMeasuredResult`
überschreibt die Ranking-Items des Tages beim Recheck-Import).

**Das Problem.** Eine Ausfall-Zacke ist definiert als: eigene Projekt-Domain an
D−1 gerankt (`a ≤ depth_requested − 2`, also ≤ 18 bei Tiefe 20), an D **fehlend**
bei `status = ok`, an D+1 zurück (`|c − a| ≤ 1`). Triple brauchen
kalender­benachbarte Tage, kommen also nur bei täglichen Einheiten vor (Spec Z. 31
korrekt). Für genau diese Einheiten feuert seit dem 15.10. der Miss-Recheck: Rang
an D−1 ≤ 30 vorhanden, an D null ⇒ zweite, unabhängige Messung, deren Ergebnis die
Tageszeile überschreibt. Findet der Recheck die Domain → kein Ausfall mehr in den
Daten. Findet er sie **nicht** → gespeicherter Ausfall, aber von zwei Crawls
bestätigt, also eine **echte** Eintagslücke, kein Messartefakt.

Das Bewertungsfenster beginnt bewusst am 19.10., also **nach** dem Recheck. Damit
misst `A` in genau der Ära, in der es neutralisiert ist: entweder ≈ 0 (Artefakte
schon korrigiert) oder > 0, dann aber echte Bewegung. Beide Male ist `L(A) ≥ 0,5 %`
ein ungeeigneter Auslöser für „A1b bauen" — der erste A1b-Auslöser ist bereits
gebaut (das sagt die Spec selbst in Z. 121 und Z. 175, zieht die Konsequenz aber
nicht bis in die Entscheidungstabelle durch).

**Warum S (M6) nicht betroffen ist** und die Regel trotzdem halten kann: Der
Recheck läuft nur für **getrackte** Domains. Die SERP-Anomalie M6 wertet die
**Vergleichs-Domains** aus; Einheit-Tage, an denen die eigene Domain nicht fiel
(oder gar nicht ≤ 30 rankt), lösen keinen Recheck aus und bleiben unkorrigiert.
M6 fängt also den Rest, den der Recheck nicht sieht — deshalb ist die Spec-Aussage
„M6 beantwortet die Ausgangsfrage am direktesten" (Z. 94) richtig und konsequent.

**Korrekturvorschlag (klein):** `L(A)` als Bau-Auslöser im Post-Recheck-Fenster
streichen. „A1b bauen" auf `L(S) ≥ 0,5 %` **oder** (`U ≥ 1,0 %` und Vorzeichentest)
stützen. Ausfall-Zacken weiter ausweisen, aber nur **deskriptiv und auf die
Alt-Ära vor dem 15.10. begrenzt**, wo kein Recheck existierte und das Fehlen
tatsächlich etwas beweist. Alternativ, falls A bleiben soll: ausdrücklich den
einzigen Schlupf benennen, den der Recheck lässt (eine ok-Messung, die **nicht**
das erste Sample der Nacht ist, `previousRetries > 0`, siehe `import.ts:235`), A
darauf einschränken und zeigen, dass diese Teilmenge überhaupt N ≥ 400 erreicht —
sonst ist der Auslöser toter Code.

## Nicht blockierende Befunde

### N1 — „Alle vorhandenen Admin-Tools" ist zu absolut formuliert

**Spec Z. 40:** „Alle sind projektgebunden und auf 92 Tage begrenzt." Für die vier
davor genannten Diagnose-Tools stimmt das (`server/utils/mcp/admin/tools/serp-measurements.ts:12`,
`serp-coverage.ts:8`, je `MAX_DAYS = 92`, `project_cuid` Pflicht). Es gibt aber mit
`admin_repair_goto_rankings` ein Admin-Tool, das **weder** projektgebunden
(arbeitet per Task-ID) **noch** 92-Tage-begrenzt ist und zudem schreibt
(`server/utils/mcp/admin/tools/dataforseo-repair-goto.ts:14`). Formulierung auf „die
vier Diagnose-Tools" einschränken, sonst ist der Satz wörtlich falsch.

### N2 — Länge über Vorgabe

2450 Wörter bei „max. ca. 3 Seiten". Kürzbar ohne Substanzverlust: die
Gegenmaßnahmen-Tabelle in 3.5 (Z. 98-107) überlappt stark mit der Prosa darüber;
die Begründung der Entscheidungszahlen 3.7 (Z. 137) wiederholt Teile von 3.7
oben; „Nicht verifiziert" (2.) und die Risiken (7.) nennen `goto`-Altdaten und den
Recheck je zweimal. Ziel ~1600-1800 Wörter.

### N3 — `U` ist disclosed-asymmetrisch, aber nicht im Entscheidungssatz markiert

Die Spec räumt in 7. (Z. 171) ein, dass Aufwärts-Zacken keine reine Kontrolle sind
(fehlende Ergebnisse oberhalb der Domain heben sie scheinbar), `U` also Artefakte
**unterschätzt**. Das ist für einen Bau-Auslöser konservativ (eher zu selten bauen)
und damit vertretbar; ein Halbsatz an der Tabelle 3.7, dass `U` eine Untergrenze
ist, würde Fehldeutung vermeiden. Keine Nacharbeit zwingend.

### N4 — M3-Heuristik ist genau das, nur das sollte dastehen

`ok` ohne Seite 2 (`max(rank) ≤ 10`) ist ein **Indiz**, kein Beweis der blinden
Stelle: eine SERP mit echt < 10 organischen Treffern auf Seite 2 sähe gleich aus
(die Spec flaggt die `depth`-Zählfrage korrekt als „nicht verifiziert"). Die
getrennte Folge aus M3 (3.7 unten) sollte „Kandidaten, manuell gegen Raw prüfen"
sagen, nicht „Klassifikationsfehler". Wording.

## Was ich geprüft habe und wie

**Faktenprüfung tragender Aussagen (alle bestätigt, Code gelesen):**

- Recheck auch bei `ok`, nur erstes Nacht-Sample, Schwelle ≤ 30:
  `import.ts:228-238`, `miss-recheck.ts:19-34`, `ALERT_MAX_POSITION = 30`
  (`alert-rules.ts:18`). ✓
- `ok ⇔ depth_fetched ≥ depth_requested` und „< ⇔ nicht ok":
  `shared/utils/serp-measurement.ts:85-96` (`classifyMeasurement`). ✓
- Blinde Stelle „ok ohne letzte Seite, depth_fetched bleibt 20":
  `inferFailedPages` meldet nachlaufende Leerseiten nicht
  (`serp-measurement.ts:116-140`) ⇒ `failedPages=[]` ⇒ `contiguous=pagesRequested`
  ⇒ `depthFetched=20`, `status=ok`. ✓
- Späterer `partial` ersetzt Items unter `ok`-Messzeile: `upsertRanking`
  überschreibt bedingungslos (`serp-ranking.repo.ts:49-75`), `upsertMeasurement`
  nur bei `STATUS_RANK(excluded) ≥ STATUS_RANK(bestand)`, mit ok=3 > partial=2
  (`serp-measurement.repo.ts:20-23,50-52`); beide im selben `recordMeasuredResult`-
  Transaktion (`:66-86`). ✓
- Platzhalter „Messung ausgeblieben" = `failed` + `provider_task_id IS NULL`
  (`measurement.ts:388-400`); `empty` schreibt keine Ranking-Zeile
  (`import.ts:261-263`). ✓
- Position: `projectDomain(root_url)` = Host ohne `www.`, klein
  (`constants.ts:16-26`); `ownItemForDomain` = Domain/Subdomain, kleinster `rank`
  (`dataforseo.ts:418-431`), `rank = rank_group` (`:356`); `root_url` steckt als
  Alias `projectName` in `tracked-keyword.repo.ts:230`, daher stimmt
  `miss-recheck.ts:51 projectDomain(p.projectName)`. ✓
- `goto`: `isGotoUrl`/`GOTO_URL_RE` (`dataforseo.ts:443-448`), Import-Pfad
  (`import.ts:189-193`), Reparatur nur per Task-ID, ~30 Tage, nur abgeleitete
  Spalten (`dataforseo-repair-goto.ts:14`). ✓
- Standardfrequenz `medium`/7 Tage, nur `high` täglich
  (`schema.postgres.ts:1309`, `measurement.ts:332,339-352`). ✓
- Admin-Diagnose-Tools 92 Tage + projektgebunden (`serp-measurements.ts:12`,
  `serp-coverage.ts:8`); `STABLE_POSITION_SPREAD = 3`, Grenze `> 3`
  (`serp-diagnosis.ts:8,107`), `diagnoseTimeline:63`. ✓
- Schema-Zeilen stichprobenhaft: `serp_keywords:1297-1328`, `serp_rankings:1488`,
  `tracked_keywords:1370-1407` (unique Projekt×Einheit), Migration `0038:10-12`
  (keine Rückfüllung, `unknown_legacy` beim Lesen). ✓

**Statistik.** Wilson-Obergrenze für `0/n` nachgerechnet: geschlossene Form
`z²/(n+z²)`; mit `z² = 3,8416`, `n = 400` ⇒ `3,8416/403,8416 = 0,00951 ≈ 0,95 %`
— exakt die Spec-Angabe `3,84/403,84`, knapp unter 1 %. Die „≥ 400"-Grenze ist
damit korrekt begründet (bei 0 Ereignissen gerade noch `H < 1 %`). Zahlenbeispiele
geprüft: 1 % × 365 ≈ 3,65/Jahr; 100 Keywords × 1 % ≈ 1/Tag; Kosten `0,0144/6`
Tasks × 50 × 30 ≈ 3,60 $/Monat — alle stimmen. Entscheidungstabelle ist durch
„erste zutreffende Zeile" deterministisch, die vier Ausgänge sind erreichbar.
Gegenmaßnahmen gegen echte Bewegung: Rückkehr-Pflicht und D−2-Stabilität filtern
echte Umzüge sauber (keine Zirkel); `U` als Überschuss (ab − auf) über den
Vorzeichentest ist ein valider Asymmetrie­test; M6 (Mitbewegung ≥ 5 Domains) ist
die direkteste Artefakt­signatur. Einzige logische Schwäche ist B1 (A).

**Datenbanksicherheit (Kernprüfung).** Vier Sicherungen bewertet:

1. Rolle `rankheld_agent_ro`: `scripts/db-create-agent-role.mjs:82-84` `REVOKE
INSERT,UPDATE,DELETE,TRUNCATE`, zusätzlich nur `GRANT SELECT` — **physischer**
   Schreibschutz durch Postgres, nicht durch Konvention. Skript liest nur
   `AGENT_DATABASE_URL` ohne Fallback.
2. Start-Prüfung `current_user = rankheld_agent_ro` und
   `has_table_privilege(...,'INSERT, UPDATE, DELETE, TRUNCATE') = false`: korrekt,
   `has_table_privilege` mit Kommaliste ist ODER-Semantik, „false" heißt also
   keines der vier Rechte.
3. `read only`-Transaktion: dritte Schicht, verweigert Schreiben selbst bei
   falsch konfigurierter Rolle.
4. Statischer Test: fängt die **offensichtlichen** Fehler (`DATABASE_URL` via
   `(?<!AGENT_)DATABASE_URL`, `sql.unsafe`, `#server/`, `node:fs`,
   DDL/DML-Schlüsselwörter). Plain-Node-Verbindung ohne `#server/db` ist machbar:
   `postgres@^3.4.9` und `dotenv@^17.4.2` sind Dependencies, `db-create-agent-role.mjs`
   macht es vor; `package.json` hat **kein** `imports`-Feld, daher kann eine `.mjs`
   `#server/db` gar nicht auflösen — der ESM-Hoisting-Unfall aus AGENTS.md ist
   strukturell ausgeschlossen. **Grenzen des statischen Tests** (die Spec stützt
   sich zu Recht nicht allein darauf): er fängt keine fest einkodierte
   Verbindungs-URL, kein dynamisch zusammengesetztes `"DATA"+"BASE_URL"`, keine
   schreibende volatile Funktion hinter einem SELECT. Gegen all das greift aber
   die RO-Rolle (1) plus read-only-Transaktion (3). `scripts/serp-diag.mjs:14,27`
   verbindet tatsächlich mit `DATABASE_URL` — bestätigt, korrekt als Verstoß an den
   Auftraggeber zu melden, nicht in A1a anzufassen.

**Regeln/Besitzgrenze.** Nur `scripts/`, `docs/`, neue Tests — passt. Schichtregeln
gelten für `scripts/` nicht; das Skript dupliziert zwar Position/`goto`/`projectDomain`
(unvermeidbar, weil es `server/` nicht importieren darf), fängt das aber mit
Paritätstests ab. Diese Tests sind zulässig: Tests sind laut AGENTS.md
schicht-ausgenommen, und der Import der echten `ownItemForDomain`/`isGotoUrl` aus
`dataforseo.ts` in eine `vitest`-`.ts` ist bewiesen machbar — bestehende Tests tun
es bereits (`server/services/serp/__tests__/import.test.ts`,
`workers/lib/serp/__tests__/dataforseo-goto.test.ts`), und `dataforseo.ts` hat keinen
Import-Zeit-Seiteneffekt außer einem Logger. `vitest.config.ts` erfasst
`server/**/__tests__/**/*.ts` als Unit und schließt `*.itest.ts` aus — die
Dateiplatzierung der Spec passt.

## Was ich nicht prüfen konnte

- **Echte Daten:** keine Datenbankverbindung (Vorgabe). Datenmenge, Anteil
  täglicher Einheiten und ob N ≥ 400 überhaupt erreicht wird, bleiben offen — die
  Spec flaggt das selbst als wahrscheinliches „nicht entscheidbar".
- **Laufzeitverhalten von `postgres`** (`.cursor(500)`, `sql.begin('… read only')`):
  `node_modules` ist in diesem Worktree nicht ausgepackt; API-Konformität nur aus
  Bibliothekskenntnis, wie die Spec korrekt als „nicht verifiziert" kennzeichnet.
- **Rollen-/`.env`-Realität:** ob `rankheld_agent_ro` in der laufenden Umgebung
  existiert und welche URL in `AGENT_DATABASE_URL` steht, ist ohne `.env` nicht
  prüfbar.
- **`depth` zählt Nicht-Organik?** Nicht entscheidbar ohne Roh-Payload; betrifft nur
  die Feinkalibrierung von M3.
