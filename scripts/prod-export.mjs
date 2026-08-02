#!/usr/bin/env node
// Exports current production state (Postgres/TimescaleDB, serp-raw files,
// container logs) into a single gzipped archive on this machine, for
// restoring into local dev with `pnpm prod:import`.
//
// Why this exists: dev has no realistic data and no seed script. Production
// runs on a Coolify host with Postgres unreachable on any port and pg_dump
// only available inside the timescaledb container, so this reaches prod over
// SSH + `docker exec`/`docker cp`/`docker logs` and streams everything
// straight to this machine. Nothing is written to disk on the prod host and
// nothing here can mutate prod — every remote command is read-only.
//
// Usage:
//   pnpm prod:export                # full export
//   pnpm prod:export --dry-run      # discover containers + print manifest, write nothing
//   pnpm prod:export --log-tail 5000
//   pnpm prod:export --log-tail all
//
// Requires PROD_SSH_HOST (ssh alias or user@host for the Coolify server) in
// the environment, and an SSH user with docker access on that host.
//
// Restoring is NOT a plain pg_restore — see scripts/prod-import.mjs and its
// header for the TimescaleDB fresh-database restore sequence.

import "dotenv/config";

import { spawn } from "node:child_process";
import {
  closeSync,
  createWriteStream,
  mkdirSync,
  openSync,
  readSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { createGzip } from "node:zlib";
import { pipeline } from "node:stream/promises";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const tailFlagIndex = args.indexOf("--log-tail");
const logTail = tailFlagIndex !== -1 ? args[tailFlagIndex + 1] : "200000";

const hostFlagIndex = args.indexOf("--host");
const sshHost =
  (hostFlagIndex !== -1 ? args[hostFlagIndex + 1] : undefined) ??
  process.env.PROD_SSH_HOST?.trim();

if (!sshHost) {
  console.error(
    "PROD_SSH_HOST is required (ssh alias or user@host for the Coolify " +
      "server). Set it in .env or pass --host <host>.",
  );
  process.exit(1);
}

const composeProject = process.env.PROD_COMPOSE_PROJECT?.trim();

process.exitCode = 1;

/** Runs a command over ssh, batch mode, no pty. Returns {stdout, code}. */
function ssh(remoteCommand, { input } = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(
      "ssh",
      [
        "-o",
        "BatchMode=yes",
        "-o",
        "ConnectTimeout=10",
        sshHost,
        remoteCommand,
      ],
      { stdio: ["pipe", "pipe", "inherit"] },
    );

    const chunks = [];
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      resolvePromise({ stdout: Buffer.concat(chunks), code: code ?? 1 });
    });

    if (input !== undefined) {
      child.stdin.end(input);
    } else {
      child.stdin.end();
    }
  });
}

/** Streams an ssh command's stdout through optional transforms to a file. */
async function sshStreamToFile(remoteCommand, outFile, { gzip = false } = {}) {
  const child = spawn(
    "ssh",
    ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", sshHost, remoteCommand],
    { stdio: ["ignore", "pipe", "inherit"] },
  );

  const dest = createWriteStream(outFile);
  const streams = gzip
    ? [child.stdout, createGzip(), dest]
    : [child.stdout, dest];

  const [exitResult] = await Promise.all([
    new Promise((resolvePromise, reject) => {
      child.on("error", reject);
      child.on("close", (code) => resolvePromise(code ?? 1));
    }),
    pipeline(...streams),
  ]);

  return exitResult;
}

function shellQuote(value) {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

async function main() {
  console.log(`Connecting to ${sshHost}`);

  // --- 1. Discover containers -------------------------------------------
  // Filter by image first: name prefixes like "app-" collide with any other
  // Coolify-managed app named "app" on a shared host. Image match is the
  // reliable signal; name prefix only disambiguates app vs worker within it.
  const psCommand = composeProject
    ? `docker ps --filter "label=com.docker.compose.project=${composeProject}" --format '{{.ID}}\t{{.Names}}\t{{.Image}}'`
    : `docker ps --format '{{.ID}}\t{{.Names}}\t{{.Image}}'`;

  const { stdout: psOut, code: psCode } = await ssh(psCommand);
  if (psCode !== 0) {
    console.error("Failed to list containers on the prod host.");
    process.exit(1);
  }

  const containers = psOut
    .toString("utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [id, name, image] = line.split("\t");
      return { id, name, image };
    });

  function findOne(predicate, label) {
    const matches = containers.filter(predicate);
    if (matches.length === 0) return null;
    if (matches.length > 1) {
      console.error(
        `Found ${matches.length} candidate containers for ${label}, expected exactly one:`,
      );
      for (const match of matches) {
        console.error(`  ${match.id}  ${match.name}  ${match.image}`);
      }
      console.error(
        "Set PROD_COMPOSE_PROJECT to disambiguate (matches the Coolify resource UUID label).",
      );
      process.exit(1);
    }
    return matches[0];
  }

  const dbContainer = findOne(
    (c) => c.image.includes("timescale/timescaledb"),
    "timescaledb",
  );
  const appContainer = findOne(
    (c) =>
      c.image.includes("ghcr.io/czepter/rankheld-aio") && /^app-/.test(c.name),
    "app",
  );
  const workerContainer = findOne(
    (c) =>
      c.image.includes("ghcr.io/czepter/rankheld-aio") &&
      /^worker-/.test(c.name),
    "worker",
  );

  if (!dbContainer || !appContainer) {
    console.error("Full container list:");
    for (const c of containers)
      console.error(`  ${c.id}  ${c.name}  ${c.image}`);
    console.error(
      "Could not find both timescaledb and app containers. Aborting.",
    );
    process.exit(1);
  }
  if (!workerContainer) {
    console.warn(
      "worker container not found; logs/worker.log.gz will be skipped.",
    );
  }

  console.log(`  timescaledb: ${dbContainer.name} (${dbContainer.id})`);
  console.log(`  app:         ${appContainer.name} (${appContainer.id})`);
  if (workerContainer) {
    console.log(
      `  worker:      ${workerContainer.name} (${workerContainer.id})`,
    );
  }

  // --- 2. Manifest (read-only queries) -----------------------------------
  const manifestQuery = [
    "select version();",
    "select coalesce((select extversion from pg_extension where extname='timescaledb'), 'none');",
    "select pg_database_size('app');",
  ].join("\n");

  const { stdout: queryOut, code: queryCode } = await ssh(
    `docker exec -i ${dbContainer.id} psql -U app -d app -tA -c ${shellQuote(manifestQuery.replace(/\n/g, " "))}`,
  );
  if (queryCode !== 0) {
    console.error("Failed to query prod database for manifest info.");
    process.exit(1);
  }
  const [pgVersion, tsExtVersion, dbSizeBytes] = queryOut
    .toString("utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  const manifest = {
    exportedAt: new Date().toISOString(),
    host: sshHost,
    containers: {
      timescaledb: {
        id: dbContainer.id,
        name: dbContainer.name,
        image: dbContainer.image,
      },
      app: {
        id: appContainer.id,
        name: appContainer.name,
        image: appContainer.image,
      },
      worker: workerContainer
        ? {
            id: workerContainer.id,
            name: workerContainer.name,
            image: workerContainer.image,
          }
        : null,
    },
    postgresVersion: pgVersion,
    timescaledbExtVersion: tsExtVersion,
    dbSizeBytes: Number(dbSizeBytes) || null,
    serpRawIncluded: false,
  };

  console.log(`  postgres: ${pgVersion}`);
  console.log(`  timescaledb extension: ${tsExtVersion}`);
  console.log(`  db size: ${dbSizeBytes} bytes`);

  if (dryRun) {
    console.log("\n--dry-run: manifest below, nothing written.\n");
    console.log(JSON.stringify(manifest, null, 2));
    process.exitCode = 0;
    return;
  }

  // --- Staging dirs --------------------------------------------------------
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupDir = resolve(process.cwd(), "backups");
  const stagingDir = resolve(backupDir, `.export-staging-${stamp}`);
  mkdirSync(resolve(stagingDir, "db"), { recursive: true });
  mkdirSync(resolve(stagingDir, "files"), { recursive: true });
  mkdirSync(resolve(stagingDir, "logs"), { recursive: true });

  let failed = false;
  try {
    // --- 3. DB dump --------------------------------------------------------
    console.log("Dumping database...");
    const dumpFile = resolve(stagingDir, "db", "app.dump");
    const dumpCode = await sshStreamToFile(
      `docker exec ${dbContainer.id} pg_dump --format=custom --no-owner --no-privileges -U app app`,
      dumpFile,
    );
    if (dumpCode !== 0) {
      console.error("pg_dump failed.");
      failed = true;
    } else {
      const magic = Buffer.alloc(5);
      const fd = openSync(dumpFile, "r");
      readSync(fd, magic, 0, 5, 0);
      closeSync(fd);
      const size = statSync(dumpFile).size;
      if (magic.toString("utf8", 0, 5) !== "PGDMP" || size < 1024) {
        console.error(
          `Dump file does not look like a pg_dump custom-format archive (magic=${magic.toString("utf8")}, size=${size}).`,
        );
        failed = true;
      } else {
        console.log(`  db/app.dump: ${size} bytes`);
      }
    }

    if (failed) throw new Error("db dump verification failed");

    // --- 4. serp-raw ---------------------------------------------------
    console.log("Copying serp-raw files...");
    const serpRawFile = resolve(stagingDir, "files", "serp-raw.tar.gz");
    const serpCode = await sshStreamToFile(
      `docker cp ${appContainer.id}:/app/.data/serp-raw - 2>/dev/null`,
      serpRawFile,
      { gzip: true },
    );
    if (serpCode !== 0) {
      console.warn(
        "  serp-raw directory not found or empty on prod. Skipping (if this " +
          "persists after a redeploy, check the serp_raw_data volume mount).",
      );
      rmSync(serpRawFile, { force: true });
      manifest.serpRawIncluded = false;
    } else {
      const gzipTest = spawn("gzip", ["-t", serpRawFile]);
      const gzipCode = await new Promise((res) => gzipTest.on("close", res));
      if (gzipCode !== 0) {
        console.warn("  serp-raw.tar.gz failed integrity check; discarding.");
        rmSync(serpRawFile, { force: true });
        manifest.serpRawIncluded = false;
      } else {
        console.log(
          `  files/serp-raw.tar.gz: ${statSync(serpRawFile).size} bytes`,
        );
        manifest.serpRawIncluded = true;
      }
    }

    // --- 5. Logs ------------------------------------------------------------
    console.log("Capturing container logs...");
    const logTailArg = logTail === "all" ? "" : `--tail ${logTail} `;
    const logTargets = [
      ["timescaledb", dbContainer],
      ["app", appContainer],
      ["worker", workerContainer],
    ];
    for (const [label, container] of logTargets) {
      if (!container) continue;
      const logFile = resolve(stagingDir, "logs", `${label}.log.gz`);
      const logCode = await sshStreamToFile(
        `docker logs ${logTailArg}--timestamps ${container.id} 2>&1`,
        logFile,
        { gzip: true },
      );
      if (logCode !== 0) {
        console.warn(`  logs/${label}.log.gz: docker logs failed, skipping.`);
        rmSync(logFile, { force: true });
        continue;
      }
      const gzipTest = spawn("gzip", ["-t", logFile]);
      const gzipCode = await new Promise((res) => gzipTest.on("close", res));
      if (gzipCode !== 0) {
        console.warn(
          `  logs/${label}.log.gz failed integrity check; discarding.`,
        );
        rmSync(logFile, { force: true });
        continue;
      }
      console.log(`  logs/${label}.log.gz: ${statSync(logFile).size} bytes`);
    }

    // --- Manifest + assemble ------------------------------------------------
    writeFileSync(
      resolve(stagingDir, "manifest.json"),
      JSON.stringify(manifest, null, 2),
    );

    const outFile = resolve(backupDir, `prod-export-${stamp}.tar.gz`);
    console.log("Assembling archive...");
    const tar = spawn("tar", ["-czf", outFile, "-C", stagingDir, "."]);
    const tarCode = await new Promise((res) => tar.on("close", res));
    if (tarCode !== 0) {
      console.error("tar failed to assemble the archive.");
      failed = true;
      throw new Error("tar failed");
    }

    console.log(`\nExport complete: ${outFile}`);
    console.log(`  size: ${statSync(outFile).size} bytes`);
    console.log(
      `\nNext step: pnpm prod:import ${outFile.replace(process.cwd() + "/", "")}`,
    );
    process.exitCode = 0;
  } catch (error) {
    console.error(String(error.message ?? error));
    process.exitCode = 1;
  } finally {
    rmSync(stagingDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(String(error.message ?? error));
  process.exit(1);
});
