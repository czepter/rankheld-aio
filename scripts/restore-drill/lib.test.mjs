import { describe, expect, it, vi } from "vitest";

import { encryptToken } from "#server/utils/google-oauth";

import {
  classifyRestoreStderr,
  ConfigError,
  decryptValue,
  DEFAULT_DB_PATTERN,
  DEFAULT_RAW_PATTERN,
  extractOriginBranch,
  findRawRoot,
  isValidGitRef,
  makeRunId,
  parseArgs,
  parseBackupName,
  parseConfigFile,
  parseTimescaleVersion,
  parseTimestamp,
  pickSubnets,
  redact,
  resolveConfig,
  RUN_ID_PATTERN,
  selectNewest,
  summariseErrors,
  validateSecrets,
} from "./lib.mjs";

describe("Dateinamen", () => {
  it("liest Epoch-Sekunden und Datumsformen", () => {
    expect(parseTimestamp("1700000000").toISOString()).toBe(
      "2023-11-14T22:13:20.000Z",
    );
    for (const text of [
      "20260102-030405",
      "20260102_030405",
      "20260102T030405",
      "2026-01-02T03:04:05Z",
    ]) {
      expect(parseTimestamp(text).toISOString()).toBe(
        "2026-01-02T03:04:05.000Z",
      );
    }
    expect(parseTimestamp("20261340-030405")).toBeNull();
    expect(parseTimestamp("gestern")).toBeNull();
  });

  it("erkennt Datenbank- und Rohdaten-Namen", () => {
    expect(
      parseBackupName("pg-dump-app-1700000000.dmp", DEFAULT_DB_PATTERN),
    ).not.toBeNull();
    expect(
      parseBackupName("pg-dump-app-1700000000.dmp.tmp", DEFAULT_DB_PATTERN),
    ).toBeNull();
    for (const name of [
      "volume-serp_raw_data-1700000000.tar.gz",
      "serp-raw-20260102-030405.tgz",
    ]) {
      expect(parseBackupName(name, DEFAULT_RAW_PATTERN)).not.toBeNull();
    }
    expect(
      parseBackupName("redis_data-1700000000.tar.gz", DEFAULT_RAW_PATTERN),
    ).toBeNull();
  });

  it("wählt nach dem Zeitstempel im Namen, nicht nach der Änderungszeit", () => {
    const entry = (Path, ModTime) => ({ Path, ModTime, Size: 1 });
    const newest = selectNewest(
      [
        entry("a/pg-dump-app-1700000000.dmp", "2030-01-01T00:00:00Z"),
        entry("b/pg-dump-app-1700090000.dmp", "2020-01-01T00:00:00Z"),
        entry("b/notiz.txt", "2031-01-01T00:00:00Z"),
        { Path: "pg-dump-app-1999999999.dmp", IsDir: true },
      ],
      DEFAULT_DB_PATTERN,
    );
    expect(newest.path).toBe("b/pg-dump-app-1700090000.dmp");
    expect(newest.matches).toBe(2);
    expect(selectNewest([], DEFAULT_DB_PATTERN)).toBeNull();
  });
});

describe("pg_restore", () => {
  const stderr = [
    'pg_restore: error: could not execute query: ERROR:  extension "timescaledb" already exists',
    "Command was: CREATE EXTENSION timescaledb WITH SCHEMA public;",
    'pg_restore: error: could not execute query: ERROR:  duplicate key value violates unique constraint "geheim_pkey"',
    "DETAIL:  Key (email)=(person@example.invalid) already exists.",
    "Command was: COPY public.user (id, email) FROM stdin;",
    'pg_restore: error: COPY failed for table "bgw_job": ERROR:  role "postgres" does not exist',
    "pg_restore: warning: errors ignored on restore: 3",
  ].join("\n");

  it("übergeht nur Bekanntes und gibt keine Daten weiter", () => {
    const { ignored, errors } = classifyRestoreStderr(stderr);
    expect(ignored).toEqual([{ category: "extension-existiert" }]);
    expect(errors).toEqual([
      { category: "doppelter-schluessel", statement: "COPY" },
      { category: "rolle-fehlt", statement: "COPY" },
    ]);
    const summary = summariseErrors(errors);
    expect(summary).not.toMatch(/example|geheim|bgw_job|postgres/);
  });

  it("wertet Abbrüche durch eine kaputte Datei als Fehler", () => {
    const { errors } = classifyRestoreStderr(
      "pg_restore: error: could not read from input file: end of file",
    );
    expect(errors[0].category).toBe("dump-beschaedigt");
  });

  it("liest die TimescaleDB-Version aus den Metadaten", () => {
    expect(
      parseTimescaleVersion(
        "COPY _timescaledb_catalog.metadata (key, value) FROM stdin;\ntimescaledb_version\t2.27.2\tf\n",
      ),
    ).toBe("2.27.2");
    expect(parseTimescaleVersion("")).toBeNull();
  });
});

describe("Subnetze", () => {
  it("überspringt belegte Netze und Routen jeder Größe", () => {
    expect(
      pickSubnets(
        "10.213.0.0/16",
        [
          "default",
          "0.0.0.0/0",
          "10.213.0.0/24",
          "10.213.2.0/23",
          "10.213.1.77",
          "192.0.2.0/24",
          "fe80::/64",
        ],
        2,
      ),
    ).toEqual(["10.213.4.0/24", "10.213.5.0/24"]);
  });

  it("bricht ab, wenn ein größeres Netz den Vorrat verdeckt", () => {
    expect(() => pickSubnets("10.213.0.0/16", ["10.0.0.0/8"], 1)).toThrow(
      ConfigError,
    );
    expect(() => pickSubnets("10.213.0.0/30", [], 1)).toThrow(ConfigError);
  });
});

describe("Eingaben", () => {
  const base = {
    "s3-endpoint": "https://s3.example.invalid",
    "s3-bucket": "probe",
  };

  it("parst Kommando und Optionen", () => {
    expect(parseArgs(["cleanup", "--run-id", "x"])).toEqual({
      command: "cleanup",
      options: { "run-id": "x" },
    });
    expect(parseArgs(["--", "--ref=main"]).options.ref).toBe("main");
  });

  it("wiederholt bei Fehlern keinen Wert", () => {
    for (const argv of [["--gsc-key=GEHEIM123"], ["GEHEIM123"]]) {
      expect(() => parseArgs(argv)).toThrow(ConfigError);
      try {
        parseArgs(argv);
      } catch (error) {
        expect(error.message).not.toContain("GEHEIM123");
      }
    }
  });

  it("nimmt keine Schlüssel aus der Konfigurationsdatei", () => {
    expect(parseConfigFile('# x\nS3_BUCKET="probe"\n')).toEqual({
      S3_BUCKET: "probe",
    });
    expect(() => parseConfigFile("RESTORE_S3_SECRET=abc")).toThrow(ConfigError);
  });

  it("setzt Vorgaben und lässt die Kommandozeile gewinnen", () => {
    const config = resolveConfig(base, { S3_BUCKET: "alt", GIT_REF: "v1" });
    expect(config.bucket).toBe("probe");
    expect(config.ref).toBe("v1");
    expect(config.subnetPool).toBe("10.213.0.0/16");
  });

  it("verlangt https außer in der Generalprobe", () => {
    const http = { ...base, "s3-endpoint": "http://s3.example.invalid" };
    expect(() => resolveConfig(http, {})).toThrow(/https/);
    expect(
      resolveConfig({ ...http, "rehearsal-s3-network": "n" }, {}).endpoint,
    ).toBe("http://s3.example.invalid");
    expect(() => resolveConfig({}, {})).toThrow(/s3-endpoint/);
  });

  it("prüft die Schlüssel, ohne sie zu nennen", () => {
    const good = { gscKey: "a".repeat(64), s3Key: "k", s3Secret: "s" };
    expect(validateSecrets(good)).toBeNull();
    expect(validateSecrets({ ...good, gscKey: "GEHEIM" })).not.toContain(
      "GEHEIM",
    );
    expect(validateSecrets({ ...good, s3Secret: "" })).toMatch(/S3_SECRET/);
  });

  it("schwärzt Werte in Ausgaben", () => {
    expect(redact("key=abcd1234 und abcd", ["abcd", "abcd1234"])).toBe(
      "key=*** und ***",
    );
  });

  it("erzeugt gültige Lauf-Kennungen", () => {
    expect(makeRunId(new Date("2026-01-02T03:04:05Z"), "0a1b")).toMatch(
      RUN_ID_PATTERN,
    );
  });

  it("lehnt Git-Optionen und ungültige Branch-Namen in --ref ab", () => {
    for (const valid of [
      "main",
      "release/v0.3.0",
      "fix/rankh-172_security.audit",
      "5a6bc8e2",
    ]) {
      expect(isValidGitRef(valid), valid).toBe(true);
      expect(extractOriginBranch(`origin/${valid}`), valid).toBe(valid);
      expect(resolveConfig({ ...base, ref: `origin/${valid}` }, {}).ref).toBe(
        `origin/${valid}`,
      );
    }

    for (const invalid of [
      "",
      "-f",
      "--all",
      "--upload-pack=evil",
      "a..b",
      "a//b",
      "a/",
      "a.",
      ".hidden",
      "a/.hidden",
      "main.lock",
      "foo.lock/bar",
      "a b",
      "a~1",
      "a^1",
      "a:b",
      "a?b",
      "a*b",
      "a[0]",
      "a\\b",
      "a\nb",
    ]) {
      expect(isValidGitRef(invalid), invalid).toBe(false);
      expect(extractOriginBranch(`origin/${invalid}`), invalid).toBeNull();
      expect(
        () => resolveConfig({ ...base, ref: `origin/${invalid}` }, {}),
        `origin/${invalid}`,
      ).toThrow(ConfigError);
    }
    expect(extractOriginBranch("main")).toBeNull();
  });
});

describe("Prüfungen", () => {
  it("entschlüsselt, was die App verschlüsselt", async () => {
    const key = "0f".repeat(32);
    vi.stubEnv("GSC_TOKEN_ENC_KEY", key);
    const encrypted = await encryptToken("erfundenes-token");
    vi.unstubAllEnvs();
    expect(decryptValue(encrypted, key)).toBe("erfundenes-token");
    expect(() => decryptValue(encrypted, "1f".repeat(32))).toThrow();
    expect(() => decryptValue("unsinn", key)).toThrow();
  });

  it("findet die Wurzel des Rohdaten-Archivs", () => {
    const keys = ["1/2026-01-01/a.json", "2/2026-01-01/b.json"];
    expect(findRawRoot(keys, keys)).toBe("");
    expect(
      findRawRoot(
        keys.map((key) => `x/serp-raw/${key}`),
        keys,
      ),
    ).toBe("x/serp-raw");
  });
});
