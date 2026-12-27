#!/usr/bin/env node
// Wiederanlauf-Test (RANKH-114): holt das neueste Backup aus S3, startet die
// App abgeschottet mit der wiederhergestellten Datenbank, prüft sie und löscht
// alles wieder. Anleitung: docs/architecture/restore-runbook.md
//
// Die drei Geheimnisse bleiben im Speicher dieses Prozesses und gehen nur über
// stdin in die Container: nie in argv, process.env, `-e`, Dateien oder Logs.

import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, realpath, statfs, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import {
  abort,
  Aborted,
  aborted,
  cleanup,
  docker,
  DrillError,
  exec,
  must,
  start,
  startCleaning,
  stateDir,
  throwIfAborted,
} from "./docker.mjs";
import {
  classifyRestoreStderr,
  ConfigError,
  DEFAULT_TIMESCALE_VERSION,
  extractOriginBranch,
  formatBytes,
  formatDuration,
  LABEL_KEY,
  makeRunId,
  NAME_PREFIX,
  parseArgs,
  parseConfigFile,
  parseTimescaleVersion,
  pickSubnets,
  redact,
  resolveConfig,
  RUN_ID_PATTERN,
  selectNewest,
  summariseErrors,
  validateSecrets,
} from "./lib.mjs";
import { APP_PROBE, DB_PROBE } from "./probes.mjs";

const IMAGES = {
  db: "timescale/timescaledb:2.32.3-pg18",
  redis: "redis:7-alpine",
  rclone: "rclone/rclone:1.73.0",
  buildkit: "moby/buildkit:buildx-stable-1",
};

const HELP = `Wiederanlauf-Test aus dem S3-Backup.

  node scripts/restore-drill/restore-drill.mjs [run] --config <Datei>
  node scripts/restore-drill/restore-drill.mjs cleanup [--run-id <id>]

Optionen (Datei: KEY=WERT, außerhalb des Repositories):
  --config <Datei>
  --s3-endpoint <URL>        S3_ENDPOINT       (Pflicht)
  --s3-bucket <Name>         S3_BUCKET         (Pflicht)
  --s3-region <Region>       S3_REGION         (us-east-1)
  --db-prefix <Pfad>         DB_PREFIX
  --db-pattern <Regex>       DB_PATTERN        (Gruppe (?<ts>...))
  --raw-prefix <Pfad>        RAW_PREFIX
  --raw-pattern <Regex>      RAW_PATTERN       (Gruppe (?<ts>...))
  --ref <Git-Stand>          GIT_REF           (origin/main)
  --timescale-version <x>    TIMESCALE_VERSION (sonst aus dem Dump)
  --subnet-pool <CIDR>       SUBNET_POOL       (10.213.0.0/16)
  --min-free-gb <n>          MIN_FREE_GB       (15)

Die drei Schlüssel werden verdeckt am Terminal abgefragt.
cleanup ohne --run-id entfernt die Reste ALLER Läufe.`;

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "../..");
const redactions = [];
const say = (text = "") => console.log(redact(text, redactions));
const sleep = async (ms) => {
  await new Promise((done) => setTimeout(done, ms));
  throwIfAborted();
};

/* ------------------------------------------------------------------ */
/* Eingaben                                                            */
/* ------------------------------------------------------------------ */

async function git(args) {
  return exec("git", ["-C", repoRoot, ...args]);
}

/** Die Konfiguration darf in keinem Arbeitsbaum dieses Repositories liegen. */
async function loadConfigFile(path) {
  if (!path) return {};
  const real = await realpath(path).catch(() => {
    throw new DrillError("Konfigurationsdatei nicht gefunden.");
  });
  const commonDir = async (dir) => {
    const result = await exec("git", [
      "-C",
      dir,
      "rev-parse",
      "--path-format=absolute",
      "--git-common-dir",
    ]);
    return result.code === 0 ? result.stdout.trim() : null;
  };
  const root = await realpath(repoRoot);
  const own = await commonDir(root);
  if (real.startsWith(root + sep) || (await commonDir(dirname(real))) === own) {
    throw new DrillError(
      "Die Konfigurationsdatei muss außerhalb des Repositories liegen.",
    );
  }
  return parseConfigFile(await readFile(real, "utf8"));
}

function askHidden(label) {
  const { stdin, stdout } = process;
  return new Promise((done, fail) => {
    let value = "";
    const finish = (error) => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write("\n");
      if (error) fail(error);
      else done(value.trim());
    };
    const onData = (chunk) => {
      /* Eingefügter Text kommt am Stück, mit Klammer-Sequenzen. */
      // eslint-disable-next-line no-control-regex
      for (const char of chunk.replace(/\x1b\[20[01]~/g, "")) {
        if (char === "\r" || char === "\n" || char === "\x04") return finish();
        if (char === "\x03") {
          abort("SIGINT");
          return finish(new Aborted("SIGINT"));
        }
        if (char === "\x7f" || char === "\b") value = value.slice(0, -1);
        else if (char >= " ") value += char;
      }
    };
    stdout.write(`${label} (Eingabe unsichtbar): `);
    stdin.setEncoding("utf8");
    stdin.setRawMode(true);
    stdin.on("data", onData);
    stdin.resume();
  });
}

async function readSecrets(fd) {
  let secrets;
  if (fd !== undefined) {
    const chunks = [];
    for await (const chunk of createReadStream(null, { fd: Number(fd) })) {
      chunks.push(chunk);
    }
    const [gscKey = "", s3Key = "", s3Secret = ""] = Buffer.concat(chunks)
      .toString("utf8")
      .split("\n");
    secrets = { gscKey, s3Key, s3Secret };
  } else {
    if (!process.stdin.isTTY) {
      throw new DrillError(
        "Die Schlüssel werden am Terminal abgefragt; stdin ist keines. Bitte selbst in einer Konsole starten.",
      );
    }
    secrets = {
      gscKey: await askHidden("RESTORE_GSC_KEY"),
      s3Key: await askHidden("RESTORE_S3_KEY"),
      s3Secret: await askHidden("RESTORE_S3_SECRET"),
    };
  }
  redactions.push(...Object.values(secrets));
  const problem = validateSecrets(secrets);
  if (problem) throw new DrillError(problem);
  return secrets;
}

/* ------------------------------------------------------------------ */
/* Vorprüfung                                                          */
/* ------------------------------------------------------------------ */

/** Wie in scripts/prod-import.mjs: nur ein lokaler Socket, kein Schalter. */
async function assertLocalDocker() {
  let endpoint = process.env.DOCKER_HOST;
  if (!endpoint) {
    const context = await must("docker context show", ["context", "show"]);
    endpoint = await must("docker context inspect", [
      "context",
      "inspect",
      context,
      "--format",
      "{{.Endpoints.docker.Host}}",
    ]);
  }
  if (!/^(unix|npipe):\/\//.test(endpoint)) {
    throw new DrillError(
      "Docker zeigt nicht auf einen lokalen Socket. Der Test läuft nur lokal.",
    );
  }
}

async function freeBytes(path) {
  for (let dir = path; ; dir = dirname(dir)) {
    try {
      const stats = await statfs(dir);
      return stats.bavail * stats.bsize;
    } catch (error) {
      if (dir === dirname(dir)) throw error;
    }
  }
}

async function usedSubnets() {
  const ids = (await must("docker network ls", ["network", "ls", "-q"]))
    .split("\n")
    .filter(Boolean);
  const inspected = await must("docker network inspect", [
    "network",
    "inspect",
    "--format",
    "{{range .IPAM.Config}}{{.Subnet}} {{end}}",
    ...ids,
  ]);
  const routes = await exec("ip", [
    "-j",
    "-4",
    "route",
    "show",
    "table",
    "all",
  ]);
  if (routes.code !== 0) {
    throw new DrillError("Host-Routen nicht lesbar (Kommando `ip` fehlt?).");
  }
  return [
    ...inspected.split(/\s+/),
    ...JSON.parse(routes.stdout).map((route) => route.dst),
  ].filter(Boolean);
}

async function preflight(config) {
  await assertLocalDocker();
  if ((await docker(["info", "--format", "{{.ID}}"])).code !== 0) {
    throw new DrillError("Docker ist nicht erreichbar.");
  }
  if ((await docker(["buildx", "version"])).code !== 0) {
    throw new DrillError("`docker buildx` fehlt.");
  }
  const dataRoot = await must("docker info", [
    "info",
    "--format",
    "{{.DockerRootDir}}",
  ]);
  const free = await freeBytes(dataRoot);
  if (free < config.minFreeGb * 1e9) {
    throw new DrillError(
      `Zu wenig Platz für Docker: ${formatBytes(free)} frei, nötig sind ${config.minFreeGb} GB.`,
    );
  }
  const subnets = pickSubnets(config.subnetPool, await usedSubnets(), 2);

  if (config.ref.startsWith("origin/")) {
    const branch = extractOriginBranch(config.ref);
    if (!branch) {
      throw new DrillError(`Ungültiger Branch-Name in ${config.ref}.`);
    }
    if (
      (await git(["fetch", "--quiet", "origin", "--", `refs/heads/${branch}`]))
        .code !== 0
    ) {
      throw new DrillError(`git fetch für ${config.ref} fehlgeschlagen.`);
    }
  }
  const commit = await git([
    "rev-parse",
    "--verify",
    "--quiet",
    `${config.ref}^{commit}`,
  ]);
  if (commit.code !== 0) {
    throw new DrillError(`Git-Stand ${config.ref} gibt es nicht.`);
  }
  return { dataRoot, free, subnets, commit: commit.stdout.trim() };
}

/* ------------------------------------------------------------------ */
/* Ablauf                                                              */
/* ------------------------------------------------------------------ */

function createRun(runId) {
  const name = (part) => `${NAME_PREFIX}${runId}-${part}`;
  const label = ["--label", `${LABEL_KEY}=${runId}`];
  return {
    runId,
    name,
    label,
    internal: name("internal"),
    egress: name("egress"),
    volumes: { backup: name("backup"), db: name("db-data"), raw: name("raw") },
    builder: `${NAME_PREFIX}${runId}`,
    image: `${NAME_PREFIX}${runId}:app`,
  };
}

/** Holt fehlende Images; vorher notiert, damit sie wieder verschwinden. */
async function pullImages(run) {
  const pulled = [];
  for (const image of Object.values(IMAGES)) {
    if ((await docker(["image", "inspect", image])).code !== 0) {
      pulled.push(image);
    }
  }
  await mkdir(stateDir(), { recursive: true });
  await writeFile(
    join(stateDir(), `${run.runId}.json`),
    JSON.stringify({ pulled }),
  );
  for (const image of pulled) {
    say(`  hole ${image}`);
    await must(`docker pull ${image}`, ["pull", "-q", image]);
  }
}

async function createNetworks(run, [internalSubnet, egressSubnet]) {
  const base = ["network", "create", ...run.label];
  const internal = [...base, "--internal", "--subnet", internalSubnet];
  /* Ohne Host-Adresse auf der Brücke ist auch der Host nicht erreichbar. */
  const isolated = await docker([
    ...internal,
    "-o",
    "com.docker.network.bridge.gateway_mode_ipv4=isolated",
    run.internal,
  ]);
  if (isolated.code !== 0) {
    await must("Internes Netz anlegen", [...internal, run.internal]);
    say("  Hinweis: Docker kennt gateway_mode=isolated nicht.");
  }
  await must("Netz mit Internet anlegen", [
    ...base,
    "--subnet",
    egressSubnet,
    run.egress,
  ]);
  for (const volume of Object.values(run.volumes)) {
    await must("Volume anlegen", ["volume", "create", ...run.label, volume]);
  }
}

const RCLONE_WRAPPER = `set -eu
IFS= read -r RCLONE_CONFIG_SRC_ACCESS_KEY_ID
IFS= read -r RCLONE_CONFIG_SRC_SECRET_ACCESS_KEY
export RCLONE_CONFIG_SRC_ACCESS_KEY_ID RCLONE_CONFIG_SRC_SECRET_ACCESS_KEY
exec rclone "$@"`;

/** Fester Text je Fehlerart; die Ausgabe von rclone wird nie durchgereicht. */
function s3Error(stderr, code) {
  if (
    /SignatureDoesNotMatch|InvalidAccessKeyId|AccessDenied|403|Forbidden/i.test(
      stderr,
    )
  ) {
    return "S3 lehnt die Zugangsdaten ab. RESTORE_S3_KEY und RESTORE_S3_SECRET prüfen.";
  }
  if (/NoSuchBucket/i.test(stderr)) return "Den S3-Bucket gibt es nicht.";
  if (
    /no such host|dial tcp|connection refused|timeout|certificate/i.test(stderr)
  ) {
    return "Der S3-Endpunkt ist nicht erreichbar (Adresse, Netz oder Zertifikat).";
  }
  return `S3-Zugriff fehlgeschlagen (rclone Exitcode ${code}).`;
}

async function fetchBackups(run, config, secrets) {
  const fetcher = run.name("fetch");
  await must("Abhol-Container starten", [
    "run",
    "-d",
    "--name",
    fetcher,
    ...run.label,
    "--network",
    run.egress,
    "--tmpfs",
    "/data",
    "-v",
    `${run.volumes.backup}:/drill`,
    "-e",
    "RCLONE_CONFIG_SRC_TYPE=s3",
    "-e",
    "RCLONE_CONFIG_SRC_PROVIDER=Other",
    "-e",
    `RCLONE_CONFIG_SRC_ENDPOINT=${config.endpoint}`,
    "-e",
    `RCLONE_CONFIG_SRC_REGION=${config.region}`,
    "--entrypoint",
    "sleep",
    IMAGES.rclone,
    "86400",
  ]);
  if (config.rehearsalNetwork) {
    await must("Probe-S3 anbinden", [
      "network",
      "connect",
      config.rehearsalNetwork,
      fetcher,
    ]);
  }

  const rclone = (args) =>
    docker(
      [
        "exec",
        "-i",
        fetcher,
        "sh",
        "-c",
        RCLONE_WRAPPER,
        "sh",
        ...args,
        "--config=",
        "--s3-no-check-bucket",
        "--contimeout=15s",
        "--retries=1",
        "--low-level-retries=2",
      ],
      { input: `${secrets.s3Key}\n${secrets.s3Secret}\n` },
    );

  const pick = async (what, prefix, pattern) => {
    const listing = await rclone([
      "lsjson",
      "-R",
      "--files-only",
      `src:${config.bucket}${prefix ? `/${prefix}` : ""}`,
    ]);
    const empty =
      listing.code === 3 && /directory not found/.test(listing.stderr);
    if (listing.code !== 0 && !empty) {
      throw new DrillError(s3Error(listing.stderr, listing.code));
    }
    const newest = selectNewest(
      empty ? [] : JSON.parse(listing.stdout),
      pattern,
    );
    if (!newest) {
      throw new DrillError(
        `Kein ${what} gefunden. Erwartet wird ein Dateiname nach dem Muster ${pattern}`,
      );
    }
    say(
      `  ${what}: vom ${newest.timestamp.toISOString()}, ${formatBytes(newest.size)} ` +
        `(${newest.matches} passende Dateien)`,
    );
    if (
      newest.modTime &&
      Math.abs(newest.modTime - newest.timestamp) > 48 * 3600 * 1000
    ) {
      say(
        `  Achtung: Zeit im Namen und Änderungszeit (${newest.modTime.toISOString()}) weichen über 48 h ab.`,
      );
    }
    return { ...newest, prefix };
  };

  const dump = await pick(
    "Datenbank-Backup",
    config.dbPrefix,
    config.dbPattern,
  );
  const raw = await pick(
    "Rohdaten-Archiv",
    config.rawPrefix,
    config.rawPattern,
  );

  for (const [object, target] of [
    [dump, "/drill/db.dmp"],
    [raw, "/drill/raw.tar.gz"],
  ]) {
    const source = [config.bucket, object.prefix, object.path]
      .filter(Boolean)
      .join("/");
    const copy = await rclone(["copyto", `src:${source}`, target]);
    if (copy.code !== 0) throw new DrillError(s3Error(copy.stderr, copy.code));
  }

  const inFetcher = (script) => docker(["exec", fetcher, "sh", "-c", script]);
  const magic = await inFetcher("head -c 5 /drill/db.dmp");
  if (magic.stdout !== "PGDMP") {
    throw new DrillError(
      "Das Datenbank-Backup ist kein pg_dump im Custom-Format (Kennung fehlt).",
    );
  }
  if ((await inFetcher("tar -tzf /drill/raw.tar.gz >/dev/null")).code !== 0) {
    throw new DrillError("Das Rohdaten-Archiv ist kein lesbares tar.gz.");
  }
  await must("Abhol-Container entfernen", ["rm", "-f", "-v", fetcher]);
  return { dump, raw };
}

async function startDatabase(run, password) {
  const db = run.name("db");
  await must("Datenbank starten", [
    "run",
    "-d",
    "--name",
    db,
    ...run.label,
    "--network",
    run.internal,
    "--log-driver",
    "json-file",
    "--log-opt",
    "max-size=10m",
    "-v",
    `${run.volumes.db}:/var/lib/postgresql`,
    "-v",
    `${run.volumes.backup}:/drill:ro`,
    "-e",
    "POSTGRES_USER=app",
    "-e",
    "POSTGRES_DB=app",
    "-e",
    `POSTGRES_PASSWORD=${password}`,
    IMAGES.db,
  ]);
  /* Über TCP: der Initialisierungsserver hört nur auf dem Socket. */
  for (let i = 0; i < 120; i += 1) {
    const ready = await docker(["exec", db, "pg_isready", "-h", "127.0.0.1"]);
    if (ready.code === 0) return db;
    await sleep(1000);
  }
  throw new DrillError("Die Datenbank wurde nicht bereit.");
}

async function restoreDatabase(db, config) {
  const psql = (database, sql) =>
    docker([
      "exec",
      db,
      "psql",
      "-X",
      "-v",
      "ON_ERROR_STOP=1",
      "-U",
      "app",
      "-d",
      database,
      "-tAc",
      sql,
    ]);
  const step = async (label, database, sql) => {
    const result = await psql(database, sql);
    if (result.code !== 0) throw new DrillError(`${label} fehlgeschlagen.`);
    return result.stdout.trim();
  };

  const toc = await docker(["exec", db, "pg_restore", "-l", "/drill/db.dmp"]);
  if (toc.code !== 0) {
    throw new DrillError(
      "Das Datenbank-Backup ist beschädigt (Inhaltsverzeichnis nicht lesbar).",
    );
  }
  const source = toc.stdout.match(/Dumped from database version: (\d+[.\d]*)/);
  const metadata = await docker([
    "exec",
    db,
    "pg_restore",
    "--data-only",
    "-n",
    "_timescaledb_catalog",
    "-t",
    "metadata",
    "-f",
    "-",
    "/drill/db.dmp",
  ]);
  const detected =
    metadata.code === 0 ? parseTimescaleVersion(metadata.stdout) : null;
  const version =
    config.timescaleVersion ?? detected ?? DEFAULT_TIMESCALE_VERSION;
  say(
    `  PostgreSQL ${source?.[1] ?? "?"}, TimescaleDB ${version} ` +
      (config.timescaleVersion
        ? "(vorgegeben)"
        : detected
          ? "(aus dem Dump gelesen)"
          : "(Vorgabe, im Dump nicht erkennbar)"),
  );
  const available = await step(
    "Versionsabfrage",
    "postgres",
    `select 1 from pg_available_extension_versions where name='timescaledb' and version='${version}'`,
  );
  if (available !== "1") {
    throw new DrillError(
      `TimescaleDB ${version} ist in ${IMAGES.db} nicht enthalten.`,
    );
  }

  /* template0: das Image legt die Erweiterung sonst in der neuesten Version an. */
  await step("Datenbank leeren", "postgres", "DROP DATABASE app WITH (FORCE)");
  await step(
    "Datenbank anlegen",
    "postgres",
    "CREATE DATABASE app TEMPLATE template0",
  );
  await step(
    "Erweiterung anlegen",
    "app",
    `CREATE EXTENSION timescaledb VERSION '${version}'`,
  );
  await step(
    "timescaledb_pre_restore",
    "app",
    "SELECT timescaledb_pre_restore()",
  );

  say("  pg_restore läuft");
  const restore = await docker([
    "exec",
    db,
    "pg_restore",
    "--no-owner",
    "--no-privileges",
    "-U",
    "app",
    "-d",
    "app",
    "/drill/db.dmp",
  ]);
  const { ignored, errors } = classifyRestoreStderr(restore.stderr);
  if (errors.some((error) => error.category === "dump-beschaedigt")) {
    throw new DrillError(
      "Das Datenbank-Backup ist beschädigt (pg_restore konnte es nicht zu Ende lesen).",
    );
  }
  if (errors.length > 0) {
    throw new DrillError(
      `pg_restore: ${errors.length} Fehler: ${summariseErrors(errors)}`,
    );
  }
  if (restore.code !== 0 && ignored.length === 0) {
    throw new DrillError(
      `pg_restore ist abgebrochen (Exitcode ${restore.code}). Das Backup ist vermutlich beschädigt.`,
    );
  }
  await step(
    "timescaledb_post_restore",
    "app",
    "SELECT timescaledb_post_restore()",
  );
  await step(
    "Erweiterung aktualisieren",
    "app",
    "ALTER EXTENSION timescaledb UPDATE",
  );
  const tables = await step(
    "Zählen",
    "app",
    "select count(*) from information_schema.tables where table_schema='public'",
  );
  if (tables === "0") {
    throw new DrillError("Nach dem Restore gibt es keine Tabellen.");
  }
  say(
    `  wiederhergestellt: ${tables} Tabellen, ${ignored.length} erwartete Meldungen übergangen`,
  );
}

async function buildImage(run, commit) {
  await must("Builder anlegen", [
    "buildx",
    "create",
    "--name",
    run.builder,
    "--driver",
    "docker-container",
    "--driver-opt",
    `image=${IMAGES.buildkit}`,
  ]);
  const archive = start(
    "git",
    ["-C", repoRoot, "archive", "--format=tar", commit],
    {
      keepStdin: true,
    },
  );
  archive.child.stdin.end();
  archive.child.stdout.removeAllListeners("data");
  const build = start(
    "docker",
    [
      "buildx",
      "build",
      "--builder",
      run.builder,
      "--load",
      "--provenance=false",
      "--progress=plain",
      "-t",
      run.image,
      ...run.label,
      "-",
    ],
    { pipeFrom: archive.child },
  );
  const [archived, built] = await Promise.all([archive.result, build.result]);
  throwIfAborted();
  if (archived.code !== 0 || built.code !== 0) {
    /* Der Build sieht nur Quelltext, keine Daten und keine Schlüssel. */
    say(built.stderr.split("\n").slice(-25).join("\n"));
    throw new DrillError("Das App-Image ließ sich nicht bauen.");
  }
}

/** Nur Fehlerzahl und -klasse aus dem Log: die Zeilen können Daten tragen. */
async function appFailure(app) {
  const logs = await docker(["logs", app]);
  const text = logs.stdout + logs.stderr;
  let errors = 0;
  let last = "unbekannt";
  for (const line of text.split("\n")) {
    try {
      const entry = JSON.parse(line);
      if (entry.level >= 50 || entry.level === "error") {
        errors += 1;
        const type = String(entry.err?.code ?? entry.err?.type ?? "");
        if (/^[A-Za-z0-9_]{2,40}$/.test(type)) last = type;
      }
    } catch {
      /* keine JSON-Zeile */
    }
  }
  const phase = text.includes("postgres migrations applied")
    ? "beim Serverstart"
    : "bei den Migrationen";
  return `Die App ist ${phase} gescheitert (${errors} Fehlerzeilen, letzte Klasse: ${last}).`;
}

async function startApp(run, databaseUrl) {
  const redis = run.name("redis");
  await must("Redis starten", [
    "run",
    "-d",
    "--name",
    redis,
    ...run.label,
    "--network",
    run.internal,
    "--tmpfs",
    "/data",
    IMAGES.redis,
  ]);
  const app = run.name("app");
  const appUrl = `http://${app}:3000`;
  const secret = () => randomBytes(32).toString("base64");
  /*
   * Wegwerfwerte nur für diesen Lauf, daher unbedenklich in `docker inspect`.
   * Keine Zugänge für Mail, DataForSEO, Google, Bing; kein GSC_TOKEN_ENC_KEY.
   */
  const env = {
    DATABASE_URL: databaseUrl,
    REDIS_URL: `redis://${redis}:6379`,
    BETTER_AUTH_URL: appUrl,
    BETTER_AUTH_SECRET: secret(),
    APP_KEY: secret(),
    OAUTH_STATE_SECRET: secret(),
    OG_IMAGE_SECRET: secret(),
  };
  await must("App starten", [
    "run",
    "-d",
    "--name",
    app,
    ...run.label,
    "--network",
    run.internal,
    "--log-driver",
    "json-file",
    "--log-opt",
    "max-size=10m",
    ...Object.entries(env).flatMap(([key, value]) => ["-e", `${key}=${value}`]),
    run.image,
  ]);
  for (let i = 0; i < 150; i += 1) {
    const health = await docker([
      "exec",
      app,
      "node",
      "-e",
      "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))",
    ]);
    if (health.code === 0) return { app, appUrl };
    const state = await docker(["inspect", "-f", "{{.State.Running}}", app]);
    if (state.stdout.trim() !== "true") {
      throw new DrillError(await appFailure(app));
    }
    await sleep(2000);
  }
  throw new DrillError(`Die App wurde nicht gesund. ${await appFailure(app)}`);
}

async function egressCheck(label, args) {
  const result = await docker(args);
  const flags = result.stdout.trim().split(" ");
  const state = (flag) => (flag === "0" ? "gesperrt" : "OFFEN");
  const passed = result.code === 0 && flags.join("") === "000";
  return {
    label,
    passed,
    detail:
      result.code === 0 && flags.length === 3
        ? `DNS ${state(flags[0])}, Internet ${state(flags[1])}, Host ${state(flags[2])}`
        : "nicht prüfbar",
  };
}

/**
 * Ein eigener Lauscher auf der LAN-Adresse, damit die Sperr-Prüfung ein Ziel
 * hat, das wirklich antworten würde.
 */
async function openHostTarget() {
  const route = await exec("ip", ["-j", "-4", "route", "get", "1.1.1.1"]);
  const address =
    route.code === 0 ? JSON.parse(route.stdout)[0]?.prefsrc : undefined;
  if (!address) return { targets: [], close: () => {} };
  const server = createServer((socket) => socket.destroy());
  await new Promise((done, fail) => {
    server.once("error", fail);
    server.listen(0, address, done);
  });
  return {
    targets: [`${address}:${server.address().port}`],
    close: () => server.close(),
  };
}

async function runChecks(run, context) {
  const host = await openHostTarget();
  try {
    return await runChecksAgainst(run, context, host.targets);
  } finally {
    host.close();
  }
}

async function runChecksAgainst(
  run,
  { db, app, appUrl, databaseUrl, secrets, raw },
  hostTargets,
) {
  await must("Rohdaten entpacken", [
    "run",
    "--rm",
    "--name",
    run.name("unpack"),
    ...run.label,
    "--network",
    "none",
    "--tmpfs",
    "/data",
    "-v",
    `${run.volumes.backup}:/drill:ro`,
    "-v",
    `${run.volumes.raw}:/raw`,
    "--entrypoint",
    "tar",
    IMAGES.redis,
    "-xzf",
    "/drill/raw.tar.gz",
    "-C",
    "/raw",
  ]);
  const checker = await docker(
    [
      "run",
      "--rm",
      "-i",
      "--name",
      run.name("checks"),
      ...run.label,
      "--network",
      run.internal,
      "--user",
      "0",
      "-v",
      `${join(scriptDir, "checks.mjs")}:/app/drill/checks.mjs:ro`,
      "-v",
      `${join(scriptDir, "lib.mjs")}:/app/drill/lib.mjs:ro`,
      "-v",
      `${run.volumes.raw}:/drill/raw:ro`,
      "-e",
      `DATABASE_URL=${databaseUrl}`,
      "-e",
      `APP_URL=${appUrl}`,
      "-e",
      "RAW_DIR=/drill/raw",
      "-e",
      `ARCHIVE_TIME=${raw.timestamp.toISOString()}`,
      "-e",
      `PROBE_HOSTS=${hostTargets.join(",")}`,
      "--entrypoint",
      "node",
      run.image,
      "/app/drill/checks.mjs",
    ],
    { input: JSON.stringify({ gscKey: secrets.gscKey }) },
  );
  let results;
  try {
    results = JSON.parse(checker.stdout.trim().split("\n").pop()).results;
  } catch {
    throw new DrillError(
      `Die Prüfungen sind abgebrochen (Exitcode ${checker.code}).`,
    );
  }
  results.push(
    await egressCheck("Kein Zugang nach außen (App)", [
      "exec",
      app,
      "node",
      "-e",
      APP_PROBE,
      ...hostTargets,
    ]),
    await egressCheck("Kein Zugang nach außen (Datenbank)", [
      "exec",
      db,
      "sh",
      "-c",
      DB_PROBE,
      "sh",
      ...hostTargets,
    ]),
  );
  return results;
}

async function diskUsage(run) {
  const du = async (volume) => {
    const result = await docker([
      "run",
      "--rm",
      "--name",
      run.name("du"),
      ...run.label,
      "--network",
      "none",
      "--tmpfs",
      "/data",
      "-v",
      `${volume}:/v:ro`,
      "--entrypoint",
      "du",
      IMAGES.redis,
      "-sk",
      "/v",
    ]);
    return formatBytes(Number(result.stdout.split(/\s/)[0]) * 1024);
  };
  const size = async (image) =>
    (
      await docker(["image", "ls", "--format", "{{.Size}}", image])
    ).stdout.trim();
  const cache = await docker(["buildx", "du", "--builder", run.builder]);
  const images = [];
  for (const image of Object.values(IMAGES)) {
    images.push(`${image.split("/").pop()} ${await size(image)}`);
  }
  return [
    `Images: App ${await size(run.image)}; ${images.join(", ")}`,
    `Build-Cache: ${cache.stdout.match(/Total:\s+(\S+)/)?.[1] ?? "?"}`,
    `Datenbank: ${await du(run.volumes.db)}`,
    `Dateien: Download ${await du(run.volumes.backup)}, entpackt ${await du(run.volumes.raw)}`,
  ];
}

/* ------------------------------------------------------------------ */

/** Nur eigene Meldungen werden wörtlich ausgegeben; fremde können Daten tragen. */
function describeError(error) {
  return error instanceof DrillError || error instanceof ConfigError
    ? error.message
    : `Unerwarteter Fehler (${error.code ?? error.name}).`;
}

async function runDrill(options) {
  const started = Date.now();
  const config = resolveConfig(options, await loadConfigFile(options.config));
  redactions.push(config.endpoint, config.endpoint.replace(/^https?:\/\//, ""));

  say("Vorprüfung");
  const host = await preflight(config);
  say(`  Git-Stand ${config.ref} = ${host.commit.slice(0, 10)}`);
  say(`  Platz frei: ${formatBytes(host.free)}`);
  say(`  Subnetze: ${host.subnets.join(" (intern), ")} (Abholen)`);
  const secrets = await readSecrets(options["secrets-from-fd"]);

  const run = createRun(makeRunId(new Date(), randomBytes(2).toString("hex")));
  say(`\nLauf ${run.runId}`);

  const phases = [];
  let results = null;
  let failure = null;
  let usage = [];
  let minFree = host.free;
  const sampler = setInterval(async () => {
    minFree = Math.min(minFree, await freeBytes(host.dataRoot));
  }, 2000);
  const phase = async (title, work) => {
    throwIfAborted();
    say(`\n${title}`);
    const begin = Date.now();
    try {
      return await work();
    } finally {
      phases.push([title, Date.now() - begin]);
    }
  };

  try {
    await phase("Vorbereiten", async () => {
      await pullImages(run);
      await createNetworks(run, host.subnets);
    });
    const backups = await phase("Backup holen", () =>
      fetchBackups(run, config, secrets),
    );
    const password = randomBytes(24).toString("hex");
    const db = await phase("Datenbank wiederherstellen", async () => {
      const name = await startDatabase(run, password);
      await restoreDatabase(name, config);
      return name;
    });
    await phase("App bauen", () => buildImage(run, host.commit));
    const databaseUrl = `postgres://app:${password}@${db}:5432/app`;
    const { app, appUrl } = await phase("App starten", () =>
      startApp(run, databaseUrl),
    );
    say("  gesund; kein Worker gestartet");
    results = await phase("Prüfen", () =>
      runChecks(run, {
        db,
        app,
        appUrl,
        databaseUrl,
        secrets,
        raw: backups.raw,
      }),
    );
    usage = await diskUsage(run);
    minFree = Math.min(minFree, await freeBytes(host.dataRoot));
  } catch (error) {
    failure = error;
  } finally {
    clearInterval(sampler);
  }

  startCleaning();
  say("\nAufräumen");
  const begin = Date.now();
  const left = await cleanup(run.runId);
  phases.push(["Aufräumen", Date.now() - begin]);
  say(
    left.length === 0
      ? "  nichts übrig"
      : `  ÜBRIG GEBLIEBEN:\n  ${left.join("\n  ")}\n  Bitte erneut: cleanup --run-id ${run.runId}`,
  );

  say("\nErgebnis");
  for (const result of results ?? []) {
    say(
      `  ${result.passed ? "bestanden      " : "NICHT bestanden"}  ${result.label}: ${result.detail}`,
    );
  }
  if (failure instanceof Aborted || aborted()) {
    say(`  abgebrochen (${aborted()})`);
  } else if (failure) {
    say(`  NICHT bestanden  ${describeError(failure)}`);
  }
  say("\nDauer");
  for (const [title, ms] of phases) say(`  ${title}: ${formatDuration(ms)}`);
  say(`  gesamt: ${formatDuration(Date.now() - started)}`);
  say("\nPlatz");
  for (const line of usage) say(`  ${line}`);
  say(
    `  höchste Belegung während des Laufs: ${formatBytes(host.free - minFree)}; ` +
      `jetzt frei: ${formatBytes(await freeBytes(host.dataRoot))}`,
  );

  const passed =
    !failure &&
    !aborted() &&
    left.length === 0 &&
    results?.every((result) => result.passed);
  say(`\nWiederanlauf-Test ${passed ? "BESTANDEN" : "NICHT BESTANDEN"}`);
  if (aborted()) return aborted() === "SIGINT" ? 130 : 143;
  return passed ? 0 : 1;
}

async function main() {
  const { command, options } = parseArgs(process.argv.slice(2));
  if (command === "help") {
    say(HELP);
    return 0;
  }
  if (command === "cleanup") {
    const runId = options["run-id"];
    if (runId && !RUN_ID_PATTERN.test(runId)) {
      throw new DrillError("--run-id hat die Form rd-<Zeitstempel>-<4 Hex>.");
    }
    await assertLocalDocker();
    const left = await cleanup(runId);
    say(
      left.length === 0
        ? "nichts übrig"
        : `übrig geblieben:\n${left.join("\n")}`,
    );
    return left.length === 0 ? 0 : 1;
  }
  return runDrill(options);
}

/* Ein geschlossenes Terminal darf das Aufräumen nicht beenden. */
process.stdout.on("error", () => {});
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => {
    if (aborted()) {
      say("Aufräumen läuft, bitte warten.");
      return;
    }
    say(`\n${signal}: Abbruch, es wird aufgeräumt.`);
    abort(signal);
  });
}

try {
  process.exitCode = await main();
} catch (error) {
  if (error instanceof Aborted) {
    say("Abgebrochen.");
    process.exitCode = 130;
  } else {
    say(`Abbruch: ${describeError(error)}`);
    process.exitCode = 1;
  }
}
