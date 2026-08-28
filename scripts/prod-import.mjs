#!/usr/bin/env node
// Restores a `pnpm prod:export` archive into the LOCAL dev docker-compose
// stack (docker-compose.yml). Never touches anything remote.
//
// TimescaleDB restore is NOT a plain pg_restore --clean. Restoring `--clean`
// into a populated database tries `DROP EXTENSION timescaledb` while
// hypertables still reference it, which fails. The supported sequence,
// against a FRESH database, is:
//
//   CREATE EXTENSION timescaledb VERSION '<the dump's version>';
//   SELECT timescaledb_pre_restore();
//   pg_restore --no-owner --no-privileges -d <db> dump.file   (no --clean)
//   SELECT timescaledb_post_restore();
//
// The dump's own CREATE EXTENSION statement will then fail with "extension
// timescaledb already exists" — that single error is expected and ignored;
// any other pg_restore error is fatal.
//
// Safety: refuses to run against anything but the LOCAL docker compose
// project (docker context guard), refuses if the target looks like prod,
// and requires typed confirmation of the target database name unless --yes
// is passed. This script drops and recreates a database — see AGENTS.md for
// why that bar exists.
//
// Usage:
//   pnpm prod:import backups/prod-export-<stamp>.tar.gz
//   pnpm prod:import backups/prod-export-<stamp>.tar.gz --yes
//   pnpm prod:import backups/prod-export-<stamp>.tar.gz --db app_import_test
//
// The target defaults to the docker-compose.yml `timescaledb` service and the
// database named in DATABASE_URL. If Postgres runs in some other local
// container (a shared dev stack, say), name it and its superuser explicitly —
// then docker-compose.yml is never consulted:
//
//   pnpm prod:import <archive> --container databases-postgres-1 --user adonisjs

import "dotenv/config";

import { spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline/promises";

const args = process.argv.slice(2);
const archivePathArg = args.find((a) => !a.startsWith("--"));
const autoYes = args.includes("--yes");
const dbFlagIndex = args.indexOf("--db");
const containerFlagIndex = args.indexOf("--container");
const containerOverride =
  containerFlagIndex !== -1 ? args[containerFlagIndex + 1] : undefined;
const userFlagIndex = args.indexOf("--user");
const pgUser = userFlagIndex !== -1 ? args[userFlagIndex + 1] : "app";

// The database dev actually talks to, so a bare `prod:import` restores into it
// rather than a hardcoded name that may not be what DATABASE_URL points at.
const envDbName = process.env.DATABASE_URL?.split("/").pop()?.split("?")[0];
const defaultDb = envDbName || "app";
const targetDb = dbFlagIndex !== -1 ? args[dbFlagIndex + 1] : defaultDb;
// serp-raw files belong to dev proper, not to a scratch --db import.
const isDefaultDb = targetDb === defaultDb;

process.exitCode = 1;

if (!archivePathArg) {
  console.error(
    "Usage: pnpm prod:import <archive.tar.gz> [--yes] [--db <name>] " +
      "[--container <name>] [--user <postgres-superuser>]",
  );
  process.exit(1);
}

const archivePath = resolve(process.cwd(), archivePathArg);
if (!existsSync(archivePath)) {
  console.error(`Archive not found: ${archivePath}`);
  process.exit(1);
}

/** Runs a local command, args array (no shell). Returns {stdout, stderr, code}. */
function run(command, cmdArgs, opts = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, cmdArgs, {
      stdio: ["ignore", "pipe", "pipe"],
      ...opts,
    });
    const stdout = [];
    const stderr = [];
    child.stdout?.on("data", (chunk) => stdout.push(chunk));
    child.stderr?.on("data", (chunk) => {
      stderr.push(chunk);
      process.stderr.write(chunk);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      resolvePromise({
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
        code: code ?? 1,
      });
    });
  });
}

function dockerExec(containerId, cmdParts, opts = {}) {
  return run("docker", [
    "exec",
    ...(opts.interactive ? ["-i"] : []),
    containerId,
    ...cmdParts,
  ]);
}

function psql(containerId, db, sql) {
  return dockerExec(containerId, [
    "psql",
    "-v",
    "ON_ERROR_STOP=1",
    "-U",
    pgUser,
    "-d",
    db,
    "-c",
    sql,
  ]);
}

function psqlScalar(containerId, db, sql) {
  return dockerExec(containerId, [
    "psql",
    "-U",
    pgUser,
    "-d",
    db,
    "-tA",
    "-c",
    sql,
  ]);
}

async function main() {
  // --- Guard: archive contents -------------------------------------------
  const listing = await run("tar", ["-tzf", archivePath]);
  if (listing.code !== 0) {
    console.error("Could not list archive contents. Is this a valid .tar.gz?");
    process.exit(1);
  }
  const entries = listing.stdout.split("\n");
  if (
    !entries.some((e) => e.includes("manifest.json")) ||
    !entries.some((e) => e.includes("db/app.dump"))
  ) {
    console.error("Archive is missing manifest.json or db/app.dump. Refusing.");
    process.exit(1);
  }

  // --- Guard: docker context -----------------------------------------------
  // The only way `docker exec` in this script could reach a remote daemon
  // instead of the local dev stack. Context names vary by tooling (Docker
  // Desktop, Colima, OrbStack, Rancher Desktop all use different names), so
  // check what the current context actually resolves to instead of matching
  // a name allowlist: a local daemon's endpoint is always a unix/npipe
  // socket, never tcp:// or ssh://. No override flag on purpose.
  if (process.env.DOCKER_HOST) {
    if (!/^unix:\/\/|^npipe:\/\//.test(process.env.DOCKER_HOST)) {
      console.error(
        `DOCKER_HOST="${process.env.DOCKER_HOST}" does not look like a local socket. ` +
          "Refusing to run prod:import while docker commands could target a remote daemon.",
      );
      process.exit(1);
    }
  } else {
    const contextResult = spawnSync("docker", ["context", "show"], {
      encoding: "utf8",
    });
    const currentContext = contextResult.stdout?.trim();
    const inspectResult = spawnSync(
      "docker",
      [
        "context",
        "inspect",
        currentContext,
        "--format",
        "{{.Endpoints.docker.Host}}",
      ],
      { encoding: "utf8" },
    );
    const endpoint = inspectResult.stdout?.trim();
    if (!endpoint || !/^unix:\/\/|^npipe:\/\//.test(endpoint)) {
      console.error(
        `docker context "${currentContext}" resolves to "${endpoint}", not a local socket. ` +
          "Refusing to run prod:import while docker commands could target a remote daemon.",
      );
      process.exit(1);
    }
  }

  // --- Guard: resolve local timescaledb container --------------------------
  // With --container we ask the daemon directly: docker-compose.yml may not
  // even interpolate (it requires deploy-time secrets) when Postgres lives in
  // a container this project's compose file does not describe.
  let containerId;
  if (containerOverride) {
    const inspect = await run("docker", [
      "inspect",
      "-f",
      "{{.State.Running}}",
      containerOverride,
    ]);
    if (inspect.code !== 0 || inspect.stdout.trim() !== "true") {
      console.error(`Container "${containerOverride}" is not running.`);
      process.exit(1);
    }
    containerId = containerOverride;
  } else {
    const composeResult = await run("docker", [
      "compose",
      "ps",
      "-q",
      "timescaledb",
    ]);
    containerId = composeResult.stdout.trim().split("\n")[0];
    if (composeResult.code !== 0 || !containerId) {
      console.error(
        "Could not find a running local timescaledb container. Start the local " +
          "stack first: docker compose up -d timescaledb — or point at an " +
          "existing one with --container <name> --user <postgres-superuser>.",
      );
      process.exit(1);
    }
  }

  // --- Guard: refuse if target env looks like prod --------------------------
  const prodEnvPath = resolve(process.cwd(), ".env.prod-deployed");
  if (existsSync(prodEnvPath)) {
    const prodEnvText = readFileSync(prodEnvPath, "utf8");
    const prodDbUrlMatch = prodEnvText.match(/^DATABASE_URL=(.*)$/m);
    if (
      prodDbUrlMatch &&
      prodDbUrlMatch[1].trim() === process.env.DATABASE_URL?.trim()
    ) {
      console.error(
        "Current DATABASE_URL matches .env.prod-deployed's DATABASE_URL. Refusing.",
      );
      process.exit(1);
    }
  }

  // --- Manifest ------------------------------------------------------------
  const importStamp = new Date().toISOString().replace(/[:.]/g, "-");
  const extractDir = resolve(
    process.cwd(),
    "backups",
    `.import-${importStamp}`,
  );
  mkdirSync(extractDir, { recursive: true });

  const extractResult = await run("tar", [
    "-xzf",
    archivePath,
    "-C",
    extractDir,
  ]);
  if (extractResult.code !== 0) {
    console.error("Failed to extract archive.");
    rmSync(extractDir, { recursive: true, force: true });
    process.exit(1);
  }

  const manifest = JSON.parse(
    readFileSync(resolve(extractDir, "manifest.json"), "utf8"),
  );

  console.log("Archive manifest:");
  console.log(`  exported at:  ${manifest.exportedAt}`);
  console.log(`  from host:    ${manifest.host}`);
  console.log(`  postgres:     ${manifest.postgresVersion}`);
  console.log(`  timescaledb:  ${manifest.timescaledbExtVersion}`);
  console.log(`  db size:      ${manifest.dbSizeBytes} bytes`);
  console.log(
    `  serp-raw:     ${manifest.serpRawIncluded ? "included" : "not included"}`,
  );
  console.log();
  console.log("Import target:");
  console.log(`  local container: ${containerId}`);
  console.log(`  target database: ${targetDb}`);
  console.log(
    `  current DATABASE_URL: ${process.env.DATABASE_URL ?? "(unset)"}`,
  );
  console.log();

  // --- Guard: pg major version ----------------------------------------------
  const localVersion = await psqlScalar(
    containerId,
    "postgres",
    "show server_version;",
  );
  const localMajor = localVersion.stdout.trim().match(/^(\d+)/)?.[1];
  const manifestMajor = manifest.postgresVersion.match(/PostgreSQL (\d+)/)?.[1];
  if (!localMajor || !manifestMajor || localMajor !== manifestMajor) {
    console.error(
      `Postgres major version mismatch: local=${localMajor ?? "?"} manifest=${manifestMajor ?? "?"}. ` +
        "Pull a matching timescaledb image and retry.",
    );
    process.exit(1);
  }

  // --- Guard: TimescaleDB extension version --------------------------------
  // The dump carries the prod catalog of _timescaledb_catalog tables, which is
  // versioned: restoring it under a different extension version makes
  // timescaledb_post_restore() abort with "catalog version mismatch" and
  // leaves the database in restore mode. So the extension must be created at
  // the dump's exact version, not at whatever the image defaults to — a
  // timescaledb image ships every older version's SQL alongside the newest.
  const wantedExtVersion = manifest.timescaledbExtVersion;
  if (!/^[\d.]+$/.test(wantedExtVersion ?? "")) {
    console.error(
      `Manifest timescaledbExtVersion "${wantedExtVersion}" is not a version number. Refusing.`,
    );
    process.exit(1);
  }
  const extAvailable = await psqlScalar(
    containerId,
    "postgres",
    `select 1 from pg_available_extension_versions where name='timescaledb' and version='${wantedExtVersion}';`,
  );
  if (extAvailable.stdout.trim() !== "1") {
    console.error(
      `TimescaleDB ${wantedExtVersion} (the dump's version) is not installable in this container. ` +
        "docker pull a timescaledb image that ships it, then retry.",
    );
    process.exit(1);
  }

  // --- Confirmation ----------------------------------------------------------
  if (!autoYes) {
    const rl = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    const answer = await rl.question(
      `\nThis will DROP AND RECREATE database "${targetDb}" in the local stack. ` +
        `Type the database name to confirm: `,
    );
    rl.close();
    if (answer.trim() !== targetDb) {
      console.error("Confirmation did not match. Aborting, nothing changed.");
      rmSync(extractDir, { recursive: true, force: true });
      process.exit(1);
    }
  }

  try {
    // --- Drop + recreate target db -----------------------------------------
    console.log(
      `\nStopping other sessions on "${targetDb}" and recreating it...`,
    );
    await psql(
      containerId,
      "postgres",
      `select pg_terminate_backend(pid) from pg_stat_activity where datname='${targetDb}' and pid<>pg_backend_pid();`,
    );
    const dropResult = await psql(
      containerId,
      "postgres",
      `DROP DATABASE IF EXISTS "${targetDb}" WITH (FORCE);`,
    );
    if (dropResult.code !== 0)
      throw new Error(`DROP DATABASE failed for "${targetDb}"`);
    const createResult = await psql(
      containerId,
      "postgres",
      `CREATE DATABASE "${targetDb}";`,
    );
    if (createResult.code !== 0)
      throw new Error(`CREATE DATABASE failed for "${targetDb}"`);

    // --- Restore bracket ------------------------------------------------------
    console.log(`Creating timescaledb extension (${wantedExtVersion})...`);
    const extResult = await psql(
      containerId,
      targetDb,
      `CREATE EXTENSION IF NOT EXISTS timescaledb VERSION '${wantedExtVersion}';`,
    );
    if (extResult.code !== 0)
      throw new Error("CREATE EXTENSION timescaledb failed");

    console.log("Entering timescaledb restore mode...");
    const preResult = await psql(
      containerId,
      targetDb,
      "SELECT timescaledb_pre_restore();",
    );
    if (preResult.code !== 0)
      throw new Error("timescaledb_pre_restore() failed");

    let restoreFailed = false;
    try {
      console.log("Copying dump into container...");
      const dumpFile = resolve(extractDir, "db", "app.dump");
      const cpResult = await run("docker", [
        "cp",
        dumpFile,
        `${containerId}:/tmp/app.dump`,
      ]);
      if (cpResult.code !== 0)
        throw new Error("docker cp of dump into container failed");

      // Serial on purpose. `-j` gives each worker its own connection and
      // pg_dump records no dependency edges between data items, so the
      // _timescaledb_catalog tables load in arbitrary order and trip the
      // foreign keys CREATE EXTENSION just installed (dimension ->
      // hypertable, chunk_constraint -> chunk). TOC order is parents-first.
      console.log("Restoring (pg_restore)...");
      const restoreResult = await dockerExec(containerId, [
        "pg_restore",
        "--no-owner",
        "--no-privileges",
        "-U",
        pgUser,
        "-d",
        targetDb,
        "/tmp/app.dump",
      ]);

      if (restoreResult.code !== 0) {
        // A "extension timescaledb already exists" error is expected: the
        // dump's own CREATE EXTENSION statement collides with the one we ran
        // above (required to exist before pre_restore()). Any other error is
        // fatal.
        const errorLines = restoreResult.stderr
          .split("\n")
          .filter((line) => /error/i.test(line));
        const onlyKnownError = errorLines.every((line) =>
          /extension "timescaledb" already exists/i.test(line),
        );
        if (!onlyKnownError || errorLines.length === 0) {
          restoreFailed = true;
        } else {
          console.log(
            `  pg_restore reported ${errorLines.length} expected "extension already exists" error(s); continuing.`,
          );
        }
      }

      await dockerExec(containerId, ["rm", "-f", "/tmp/app.dump"]);
    } finally {
      // Must run even if pg_restore failed, or the database is left in
      // restore mode (missing triggers/constraints on hypertables).
      console.log("Leaving timescaledb restore mode...");
      const postResult = await psql(
        containerId,
        targetDb,
        "SELECT timescaledb_post_restore();",
      );
      if (postResult.code !== 0) {
        console.error(
          "timescaledb_post_restore() failed — database may be left in restore mode.",
        );
        restoreFailed = true;
      }
    }

    if (restoreFailed) {
      throw new Error(
        "pg_restore failed with unexpected errors. The database was recreated " +
          "but data may be incomplete. Re-run pnpm prod:import to retry from scratch.",
      );
    }

    await psql(containerId, targetDb, "ANALYZE;");

    // --- Verify ----------------------------------------------------------------
    const hypertableCount = await psqlScalar(
      containerId,
      targetDb,
      "select count(*) from timescaledb_information.hypertables;",
    );
    const migrationCount = await psqlScalar(
      containerId,
      targetDb,
      "select count(*) from drizzle.__drizzle_migrations;",
    );
    console.log(`\nRestore verification:`);
    console.log(`  hypertables: ${hypertableCount.stdout.trim()} (expect 19)`);
    console.log(
      `  drizzle migrations tracked: ${migrationCount.stdout.trim()} (pnpm db:migrate should now be a no-op)`,
    );

    // --- serp-raw (only for the default db) -------------------------------------
    const serpRawArchive = resolve(extractDir, "files", "serp-raw.tar.gz");
    if (isDefaultDb && existsSync(serpRawArchive)) {
      const localDataDir = resolve(process.cwd(), ".data");
      const localSerpRaw = resolve(localDataDir, "serp-raw");
      mkdirSync(localDataDir, { recursive: true });
      if (existsSync(localSerpRaw) && readdirSync(localSerpRaw).length > 0) {
        const movedTo = resolve(
          localDataDir,
          `serp-raw.pre-import-${importStamp}`,
        );
        renameSync(localSerpRaw, movedTo);
        console.log(`\nMoved existing ./.data/serp-raw to ${movedTo}`);
      }
      const tarResult = await run("tar", [
        "-xzf",
        serpRawArchive,
        "-C",
        localDataDir,
      ]);
      if (tarResult.code !== 0) {
        console.warn("Failed to extract serp-raw archive; skipping.");
      } else {
        console.log("Restored serp-raw files to ./.data/serp-raw");
      }
    } else if (!isDefaultDb) {
      console.log(
        "\nSkipping serp-raw restore (non-default --db, scratch import).",
      );
    } else {
      console.log("\nNo serp-raw files in this archive; skipping.");
    }

    // --- Logs (inspection only) --------------------------------------------------
    const logsDir = resolve(extractDir, "logs");
    if (existsSync(logsDir)) {
      const destLogsDir = resolve(
        process.cwd(),
        "backups",
        "logs",
        importStamp,
      );
      mkdirSync(destLogsDir, { recursive: true });
      for (const file of readdirSync(logsDir)) {
        copyFileSync(resolve(logsDir, file), resolve(destLogsDir, file));
      }
      console.log(
        `\nProd container logs copied to ${destLogsDir} (gzipped, for inspection).`,
      );
    }

    console.log("\n" + "=".repeat(72));
    console.log("Import complete. Before starting dev processes:");
    console.log(
      `  - Set GSC_TOKEN_ENC_KEY in .env to prod's value (this data was imported\n` +
        `    unscrubbed; without the matching key, encrypted GSC tokens are unusable).`,
    );
    console.log(
      "  - COST WARNING: this database now holds prod's tracked keywords and\n" +
        "    schedules. Starting `pnpm dev:worker` with real DATAFORSEO_* creds will\n" +
        "    post real (billed) SERP tasks, and with prod's GSC_TOKEN_ENC_KEY will make\n" +
        "    real GSC API calls against real accounts. Blank DATAFORSEO_* creds in dev\n" +
        "    .env, or review schedules, before starting the worker.",
    );
    console.log(
      "  - Redis/BullMQ state was intentionally not exported; queues start empty\n" +
        "    and the worker re-registers its schedulers on boot.",
    );
    console.log("  - Restart pnpm dev / pnpm dev:worker.");
    console.log("=".repeat(72));

    process.exitCode = 0;
  } catch (error) {
    console.error(`\n${String(error.message ?? error)}`);
    process.exitCode = 1;
  } finally {
    rmSync(extractDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(String(error.message ?? error));
  process.exit(1);
});
