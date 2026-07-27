#!/usr/bin/env node
// Dumps the database named by DATABASE_URL to backups/<db>-<timestamp>.dump.
//
// Exists because an agent-run script once deleted every project row from the
// development database and there was nothing to restore from: no WAL
// archiving, no dump, no volume snapshot. Run this before any session that
// lets automation near the database.
//
// Usage:
//   pnpm db:dump                 # dumps DATABASE_URL
//   pnpm db:dump --url <url>     # dumps an explicit database
//
// Restoring is NOT a plain pg_restore: this database uses TimescaleDB, whose
// hypertable chunks must not be reconstructed by triggers during the load.
// The supported sequence is:
//
//   psql "<url>" -c "SELECT timescaledb_pre_restore();"
//   pg_restore --clean --if-exists -d "<url>" backups/<file>.dump
//   psql "<url>" -c "SELECT timescaledb_post_restore();"
//
// Skipping the pre/post calls can leave hypertables with duplicated or
// missing chunk metadata, which looks like a successful restore until a
// query returns wrong rows.

import "dotenv/config";

import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

const args = process.argv.slice(2);
const urlFlag = args.indexOf("--url");
const url = urlFlag !== -1 ? args[urlFlag + 1] : process.env.DATABASE_URL;

if (!url) {
  console.error("No database url. Set DATABASE_URL or pass --url <url>.");
  process.exit(1);
}

let databaseName;
try {
  databaseName = new URL(url).pathname.replace(/^\/+|\/+$/g, "");
} catch {
  console.error("Could not parse the database url.");
  process.exit(1);
}
if (!databaseName) {
  console.error("The database url names no database.");
  process.exit(1);
}

const backupDir = resolve(process.cwd(), "backups");
mkdirSync(backupDir, { recursive: true });

// Colons are illegal in filenames on some platforms; keep the stamp sortable.
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const outFile = resolve(backupDir, `${databaseName}-${stamp}.dump`);

console.log(`Dumping ${databaseName} -> ${outFile}`);

// --format=custom so pg_restore can do selective, parallel restores.
const child = spawn(
  "pg_dump",
  ["--format=custom", "--no-owner", "--no-privileges", "--file", outFile, url],
  { stdio: ["ignore", "inherit", "inherit"] },
);

child.on("error", (error) => {
  if (error.code === "ENOENT") {
    console.error(
      "pg_dump not found. On macOS: brew install libpq && brew link --force libpq",
    );
  } else {
    console.error(error.message);
  }
  process.exit(1);
});

child.on("exit", (code) => {
  if (code === 0) {
    console.log(`Dump complete: ${outFile}`);
    console.log("\nRestore (TimescaleDB requires the pre/post calls):");
    console.log(`  psql "<url>" -c "SELECT timescaledb_pre_restore();"`);
    console.log(`  pg_restore --clean --if-exists -d "<url>" "${outFile}"`);
    console.log(`  psql "<url>" -c "SELECT timescaledb_post_restore();"`);
  }
  process.exit(code ?? 1);
});
