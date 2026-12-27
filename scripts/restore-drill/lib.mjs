// Reine Funktionen des Wiederanlauf-Tests. Keine Seiteneffekte, nur
// Node-Bordmittel: die Datei läuft auf dem Host und im Prüfcontainer.

import { createDecipheriv } from "node:crypto";

export const LABEL_KEY = "rankheld.restore-drill";
export const NAME_PREFIX = "rankheld-rd-";
export const RUN_ID_PATTERN = /^rd-\d{14}-[0-9a-f]{4}$/;

export const DEFAULT_DB_PATTERN = "^pg-dump-.+-(?<ts>\\d{10})\\.dmp$";
export const DEFAULT_RAW_PATTERN =
  "serp[-_]raw.*?(?<ts>\\d{10}|\\d{8}[-T_]?\\d{6}).*\\.(tar\\.gz|tgz)$";
export const DEFAULT_TIMESCALE_VERSION = "2.27.2";
export const DEFAULT_SUBNET_POOL = "10.213.0.0/16";
export const DEFAULT_MIN_FREE_GB = 15;

/** Bedienfehler; die Meldung enthält nie Werte und darf ausgegeben werden. */
export class ConfigError extends Error {}

export function makeRunId(now, randomHex) {
  const stamp = now.toISOString().replace(/\D/g, "").slice(0, 14);
  return `rd-${stamp}-${randomHex}`;
}

/* ------------------------------------------------------------------ */
/* Dateinamen                                                          */
/* ------------------------------------------------------------------ */

/** Epoch-Sekunden oder `YYYYMMDD[-T_]HHMMSS` / ISO-ähnlich (UTC). */
export function parseTimestamp(text) {
  if (/^\d{10}$/.test(text)) return new Date(Number(text) * 1000);
  const match = text.match(
    /^(\d{4})-?(\d{2})-?(\d{2})[-T_ ]?(\d{2})[-:]?(\d{2})[-:]?(\d{2})Z?$/,
  );
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  const valid =
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day &&
    hour < 24 &&
    minute < 60 &&
    second < 60;
  return valid ? date : null;
}

export function parseBackupName(name, pattern) {
  const match = name.match(new RegExp(pattern));
  const timestamp = match?.groups?.ts ? parseTimestamp(match.groups.ts) : null;
  return timestamp ? { name, timestamp } : null;
}

/**
 * Neuestes passendes Objekt aus einer `rclone lsjson -R`-Liste. Es zählt der
 * Zeitstempel im Namen; die ModTime entscheidet nur bei Gleichstand.
 */
export function selectNewest(entries, pattern) {
  let best = null;
  let matches = 0;
  for (const entry of entries) {
    if (entry.IsDir) continue;
    const base = entry.Path.split("/").pop();
    const parsed = parseBackupName(base, pattern);
    if (!parsed) continue;
    matches += 1;
    const candidate = {
      path: entry.Path,
      size: entry.Size,
      timestamp: parsed.timestamp,
      modTime: entry.ModTime ? new Date(entry.ModTime) : null,
    };
    if (
      !best ||
      candidate.timestamp > best.timestamp ||
      (candidate.timestamp.getTime() === best.timestamp.getTime() &&
        candidate.modTime > best.modTime)
    ) {
      best = candidate;
    }
  }
  return best ? { ...best, matches } : null;
}

/* ------------------------------------------------------------------ */
/* pg_restore                                                          */
/* ------------------------------------------------------------------ */

/**
 * Fehler, die beim Restore in eine vorbereitete TimescaleDB erwartet sind.
 * Jeder Eintrag braucht eine Begründung; alles andere bricht den Test ab.
 */
const KNOWN_RESTORE_ERRORS = [
  {
    // Die Erweiterung wird vor dem Restore in der Version des Dumps angelegt.
    // Enthält der Dump ein CREATE EXTENSION ohne IF NOT EXISTS, schlägt genau
    // diese eine Anweisung fehl und es geht nichts verloren.
    category: "extension-existiert",
    test: (e) => /extension "timescaledb" already exists/.test(e.message),
  },
  {
    // Nur der Beschreibungstext der Erweiterung; keine Daten, kein Schema.
    category: "kommentar-erweiterung",
    test: (e) =>
      /must be owner of extension/.test(e.message) &&
      /^COMMENT ON EXTENSION timescaledb\b/.test(e.command),
  },
];

/** Feste Kategorien: der Meldungstext selbst kann Daten enthalten. */
const ERROR_CATEGORIES = [
  ["catalog version mismatch", "katalogversion"],
  ["duplicate key", "doppelter-schluessel"],
  ["violates .* constraint", "constraint-verletzt"],
  ['role ".*" does not exist', "rolle-fehlt"],
  ["already exists", "existiert-bereits"],
  ["does not exist", "fehlt"],
  ["permission denied|must be owner", "rechte"],
  ["invalid input|syntax error", "syntax"],
  ["could not read|unexpected end|end of file|corrupt", "dump-beschaedigt"],
  ["out of memory|No space left", "ressourcen"],
];

function categoryOf(message) {
  for (const [pattern, category] of ERROR_CATEGORIES) {
    if (new RegExp(pattern, "i").test(message)) return category;
  }
  return "sonstiges";
}

/** Nur die Schlüsselwörter der Anweisung, nie Namen oder Werte. */
function statementKind(command) {
  const words = [];
  for (const word of command.trim().split(/\s+/)) {
    if (!/^[A-Z_]+$/.test(word) || words.length === 3) break;
    words.push(word);
  }
  return words.join(" ") || "unbekannt";
}

export function classifyRestoreStderr(stderr) {
  const found = [];
  let current = null;
  for (const line of stderr.split("\n")) {
    const start = line.match(/^pg_restore: (?:\[[^\]]*\] )?error: (.*)$/);
    if (start) {
      current = { message: start[1], command: "" };
      found.push(current);
      continue;
    }
    if (!current) continue;
    const command = line.match(/^Command was: (.*)$/);
    if (command) current.command = command[1];
    else if (line.startsWith("pg_restore:")) current = null;
    else if (!current.command) current.message += ` ${line}`;
  }
  const ignored = [];
  const errors = [];
  for (const entry of found) {
    const known = KNOWN_RESTORE_ERRORS.find((k) => k.test(entry));
    if (known) ignored.push({ category: known.category });
    else {
      errors.push({
        category: categoryOf(entry.message),
        statement: entry.message.startsWith("COPY failed")
          ? "COPY"
          : statementKind(entry.command),
      });
    }
  }
  return { ignored, errors };
}

/** Zählt gleiche Fehler zusammen, für die Ausgabe. */
export function summariseErrors(errors) {
  const counts = new Map();
  for (const error of errors) {
    const key = `${error.category} (${error.statement})`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].map(([key, count]) => `${count}x ${key}`).join(", ");
}

/** `timescaledb_version` aus der COPY-Ausgabe der Metadaten-Tabelle. */
export function parseTimescaleVersion(copyOutput) {
  const match = copyOutput.match(/^timescaledb_version\t(\d+\.\d+\.\d+)\t/m);
  return match ? match[1] : null;
}

/* ------------------------------------------------------------------ */
/* Subnetze                                                            */
/* ------------------------------------------------------------------ */

export function parseCidr(text) {
  const match = String(text).match(
    /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/(\d{1,2}))?$/,
  );
  if (!match) return null;
  const octets = match.slice(1, 5).map(Number);
  const bits = match[5] === undefined ? 32 : Number(match[5]);
  if (octets.some((o) => o > 255) || bits > 32) return null;
  const size = 2 ** (32 - bits);
  const address = octets.reduce((sum, octet) => sum * 256 + octet, 0);
  const start = address - (address % size);
  return { start, end: start + size - 1, bits };
}

export function formatCidr(start, bits) {
  const octets = [24, 16, 8, 0].map((shift) => (start >>> shift) & 255);
  return `${octets.join(".")}/${bits}`;
}

export function overlaps(a, b) {
  return a.start <= b.end && b.start <= a.end;
}

/**
 * Die ersten `count` freien /24 aus `pool`. `used` sind Docker-Subnetze und
 * Host-Routen; die Standardroute und IPv6 werden übergangen.
 */
export function pickSubnets(pool, used, count) {
  const range = parseCidr(pool);
  if (!range || range.bits > 24) {
    throw new ConfigError(
      "Der Subnetz-Vorrat muss ein IPv4-Netz bis /24 sein.",
    );
  }
  const taken = used
    .map(parseCidr)
    .filter((entry) => entry !== null && entry.bits > 0);
  const picked = [];
  for (let start = range.start; start <= range.end; start += 256) {
    const candidate = { start, end: start + 255 };
    if (taken.some((entry) => overlaps(candidate, entry))) continue;
    picked.push(formatCidr(start, 24));
    if (picked.length === count) return picked;
  }
  throw new ConfigError(
    `Im Vorrat ${pool} sind keine ${count} freien /24 mehr.`,
  );
}

/* ------------------------------------------------------------------ */
/* Ausgabe                                                             */
/* ------------------------------------------------------------------ */

export function redact(text, values) {
  let result = String(text);
  for (const value of [...values].sort((a, b) => b.length - a.length)) {
    if (value && value.length >= 4) result = result.replaceAll(value, "***");
  }
  return result;
}

export function formatDuration(ms) {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  return `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

export function formatBytes(bytes) {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2)} GB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
  return `${Math.round(bytes / 1e3)} kB`;
}

/* ------------------------------------------------------------------ */
/* Argumente und Konfiguration                                         */
/* ------------------------------------------------------------------ */

const OPTIONS = {
  "s3-endpoint": "S3_ENDPOINT",
  "s3-region": "S3_REGION",
  "s3-bucket": "S3_BUCKET",
  "db-prefix": "DB_PREFIX",
  "db-pattern": "DB_PATTERN",
  "raw-prefix": "RAW_PREFIX",
  "raw-pattern": "RAW_PATTERN",
  ref: "GIT_REF",
  "timescale-version": "TIMESCALE_VERSION",
  "subnet-pool": "SUBNET_POOL",
  "min-free-gb": "MIN_FREE_GB",
};
const CLI_ONLY = [
  "config",
  "run-id",
  "secrets-from-fd",
  "rehearsal-s3-network",
];

export function parseArgs(argv) {
  const args = [...argv];
  if (args[0] === "--") args.shift();
  const command = args[0] && !args[0].startsWith("--") ? args.shift() : "run";
  if (!["run", "cleanup", "help"].includes(command)) {
    throw new ConfigError("Unbekanntes Kommando. Erlaubt: run, cleanup, help.");
  }
  const options = {};
  while (args.length > 0) {
    const arg = args.shift();
    if (arg === "--help") return { command: "help", options };
    const match = arg.match(/^--([a-z0-9-]+)(?:=(.*))?$/);
    const name = match?.[1];
    if (!name || !(name in OPTIONS || CLI_ONLY.includes(name))) {
      /* Den Wert nicht wiederholen: es könnte ein Schlüssel sein. */
      throw new ConfigError(
        `Unbekannte Option${name ? ` --${name}` : ""}. Siehe --help.`,
      );
    }
    const value = match[2] ?? args.shift();
    if (value === undefined)
      throw new ConfigError(`--${name} braucht einen Wert.`);
    options[name] = value;
  }
  return { command, options };
}

export function parseConfigFile(text) {
  const values = {};
  const allowed = new Set(Object.values(OPTIONS));
  for (const [index, raw] of text.split("\n").entries()) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(/^([A-Z0-9_]+)\s*=\s*(.*)$/);
    const key = match?.[1];
    if (!key || !allowed.has(key)) {
      throw new ConfigError(
        `Konfigurationsdatei, Zeile ${index + 1}: unbekannter Eintrag. ` +
          "Schlüssel und Passwörter gehören nicht in diese Datei.",
      );
    }
    values[key] = match[2].replace(/^(["'])(.*)\1$/, "$2");
  }
  return values;
}

/**
 * Prüft einen Git-Referenz- oder Branch-Namen auf sichere Zeichen und Regeln:
 * kein führendes `-` (Optionen), kein `..`, `//`, `/.`, abschließendes `/` oder
 * `.` und kein Segment auf `.lock`.
 */
export function isValidGitRef(ref) {
  if (typeof ref !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(ref)) {
    return false;
  }
  if (
    ref.includes("..") ||
    ref.includes("//") ||
    ref.includes("/.") ||
    ref.endsWith("/") ||
    ref.endsWith(".")
  ) {
    return false;
  }
  return !ref.split("/").some((segment) => segment.endsWith(".lock"));
}

/**
 * Extrahiert den Branch-Namen aus `origin/<branch>` und validiert ihn getrennt,
 * damit Werte wie `origin/--all` oder `origin/-f` nie als Git-Option landen.
 */
export function extractOriginBranch(ref) {
  if (typeof ref !== "string" || !ref.startsWith("origin/")) return null;
  const branch = ref.slice("origin/".length);
  return isValidGitRef(branch) ? branch : null;
}

/** Zusammengeführte Werte; Kommandozeile gewinnt vor der Datei. */
export function resolveConfig(options, fileValues) {
  const get = (option) => options[option] ?? fileValues[OPTIONS[option]];
  const config = {
    endpoint: get("s3-endpoint") ?? "",
    region: get("s3-region") || "us-east-1",
    bucket: get("s3-bucket") ?? "",
    dbPrefix: (get("db-prefix") ?? "").replace(/^\/+|\/+$/g, ""),
    dbPattern: get("db-pattern") || DEFAULT_DB_PATTERN,
    rawPrefix: (get("raw-prefix") ?? "").replace(/^\/+|\/+$/g, ""),
    rawPattern: get("raw-pattern") || DEFAULT_RAW_PATTERN,
    ref: get("ref") || "origin/main",
    timescaleVersion: get("timescale-version") || null,
    subnetPool: get("subnet-pool") || DEFAULT_SUBNET_POOL,
    minFreeGb: Number(get("min-free-gb") || DEFAULT_MIN_FREE_GB),
    rehearsalNetwork: options["rehearsal-s3-network"] ?? null,
  };
  const missing = [];
  if (!config.endpoint) missing.push("--s3-endpoint (S3_ENDPOINT)");
  if (!config.bucket) missing.push("--s3-bucket (S3_BUCKET)");
  if (missing.length > 0)
    throw new ConfigError(`Es fehlt: ${missing.join(", ")}`);
  const scheme = config.rehearsalNetwork ? /^https?:\/\// : /^https:\/\//;
  if (!scheme.test(config.endpoint) || /\/\/[^/]*@/.test(config.endpoint)) {
    throw new ConfigError(
      "--s3-endpoint muss mit https:// beginnen und darf keine Zugangsdaten enthalten.",
    );
  }
  if (!/^[a-z0-9][a-z0-9.-]*$/i.test(config.bucket)) {
    throw new ConfigError("--s3-bucket ist kein gültiger Bucket-Name.");
  }
  for (const pattern of [config.dbPattern, config.rawPattern]) {
    if (!pattern.includes("(?<ts>")) {
      throw new ConfigError(
        "Dateinamen-Muster brauchen die Gruppe (?<ts>...).",
      );
    }
    try {
      new RegExp(pattern);
    } catch {
      throw new ConfigError(
        "Ein Dateinamen-Muster ist kein gültiger Ausdruck.",
      );
    }
  }
  if (
    config.timescaleVersion &&
    !/^\d+\.\d+\.\d+$/.test(config.timescaleVersion)
  ) {
    throw new ConfigError(
      "--timescale-version erwartet eine Version wie 2.27.2.",
    );
  }
  if (
    !isValidGitRef(config.ref) ||
    (config.ref.startsWith("origin/") && !extractOriginBranch(config.ref))
  ) {
    throw new ConfigError("--ref ist kein gültiger Git-Stand.");
  }
  if (!(config.minFreeGb >= 0))
    throw new ConfigError("--min-free-gb ist ungültig.");
  return config;
}

/** Fehlermeldung oder null. Gibt den Wert nie wieder. */
export function validateSecrets({ gscKey, s3Key, s3Secret }) {
  if (!/^[0-9a-fA-F]{64}$/.test(gscKey)) {
    return "RESTORE_GSC_KEY muss aus 64 Hex-Zeichen bestehen.";
  }
  if (!/^\S+$/.test(s3Key))
    return "RESTORE_S3_KEY ist leer oder enthält Leerzeichen.";
  if (!/^\S+$/.test(s3Secret)) {
    return "RESTORE_S3_SECRET ist leer oder enthält Leerzeichen.";
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Prüfungen                                                           */
/* ------------------------------------------------------------------ */

/** Gleiches Format wie `encryptToken` in server/utils/google-oauth.ts. */
export function decryptValue(encrypted, keyHex) {
  const [ivHex, tagHex, ciphertext] = encrypted.split(":");
  if (!ivHex || !tagHex || !ciphertext) throw new Error("format");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    Buffer.from(keyHex, "hex"),
    Buffer.from(ivHex, "hex"),
  );
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  return decipher.update(ciphertext, "hex", "utf8") + decipher.final("utf8");
}

/**
 * Das Verzeichnis im entpackten Archiv, unter dem die Schlüssel liegen (das
 * Volume-Backup kann ein oder mehrere Verzeichnisse voranstellen). Gewählt
 * wird der Vorspann, der zu den meisten Schlüsseln passt.
 */
export function findRawRoot(files, keys) {
  const wanted = new Set(keys);
  const votes = new Map();
  for (const file of files) {
    const parts = file.split("/");
    for (let i = 0; i < parts.length; i += 1) {
      if (!wanted.has(parts.slice(i).join("/"))) continue;
      const root = parts.slice(0, i).join("/");
      votes.set(root, (votes.get(root) ?? 0) + 1);
    }
  }
  return [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
}
