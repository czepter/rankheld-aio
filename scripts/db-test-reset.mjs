#!/usr/bin/env node
// Drops and recreates the integration-test database named by
// TEST_DATABASE_URL, then reapplies migrations.
//
// Needed because the shared Postgres instance has crashed under file-
// descriptor exhaustion, leaving the test database with orphaned relation
// files ("could not create file ...: File exists", SQLSTATE 58P02). The test
// database is disposable, so recreating it is the cheapest repair.
//
// Safety: refuses any database whose name does not end in _test, and refuses
// outright if the target matches DATABASE_URL. This script drops a database —
// those two checks are the only thing standing between a typo and real data.
//
// Usage: pnpm db:test:reset

import "dotenv/config";

import { spawnSync } from "node:child_process";
import postgres from "postgres";

const testUrl = process.env.TEST_DATABASE_URL?.trim();
const devUrl = process.env.DATABASE_URL?.trim();

if (!testUrl) {
  console.error("TEST_DATABASE_URL is required.");
  process.exit(1);
}
if (devUrl && testUrl === devUrl) {
  console.error("TEST_DATABASE_URL must not equal DATABASE_URL. Refusing.");
  process.exit(1);
}

const parsed = new URL(testUrl);
const databaseName = parsed.pathname.replace(/^\/+|\/+$/g, "");

if (!databaseName.endsWith("_test")) {
  console.error(
    `Refusing to drop "${databaseName}": only databases ending in _test may be reset.`,
  );
  process.exit(1);
}

// Connect to the maintenance database on the same server; you cannot drop a
// database you are connected to.
const maintenanceUrl = new URL(testUrl);
maintenanceUrl.pathname = "/postgres";

const sql = postgres(maintenanceUrl.toString(), { max: 1 });

// Fail closed. Every exit path below is explicit (process.exit at the end of
// main, or the catch), so reaching the end of the event loop without one means
// something died silently.
//
// This is not hypothetical: when the server crashed mid-reset on 2026-07-28
// (57P02, "another server process exited abnormally"), the in-flight query
// promise never settled — it neither resolved nor rejected — so main() never
// returned, the catch never ran, node drained an empty event loop and exited
// 0. The reset had dropped the test database and never recreated it, but
// reported success; the next test run then failed all 90 repository tests with
// "Failed query: select current_database()", which reads as a code defect
// rather than a missing database.
process.exitCode = 1;

async function main() {
  console.log(`Resetting ${databaseName}`);

  // Existing sessions block DROP DATABASE.
  await sql`select pg_terminate_backend(pid) from pg_stat_activity where datname = ${databaseName} and pid <> pg_backend_pid()`;

  await sql.unsafe(`DROP DATABASE IF EXISTS "${databaseName}"`);
  await sql.unsafe(`CREATE DATABASE "${databaseName}"`);
  console.log("recreated");

  await sql.end();

  const fresh = postgres(testUrl, { max: 1 });
  await fresh.unsafe("CREATE EXTENSION IF NOT EXISTS timescaledb");
  await fresh.end();
  console.log("timescaledb extension ready");

  const migrate = spawnSync("pnpm", ["db:test:migrate"], { stdio: "inherit" });
  process.exit(migrate.status ?? 1);
}

main().catch(async (error) => {
  console.error(String(error.message));
  await sql.end().catch(() => {});
  process.exit(1);
});
