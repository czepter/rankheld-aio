#!/usr/bin/env node
// Runs the integration project (server/**/*.itest.ts) in small batches,
// resetting the database between each, instead of one `vitest run --project
// integration` process over all files.
//
// Why this exists: running all ~80 itest files in a single Vitest process
// exhausts file descriptors on the shared dev Postgres partway through the
// run. Each itest file opens its own backend connection (see
// server/test/setup-integration.ts) and every test calls truncateAll()
// (server/test/harness.ts), which TRUNCATEs ~17 tables CASCADE — each
// TRUNCATE opens relation files for every table it touches. Postgres caps
// open files per backend at max_files_per_process (default 1000, unset on
// this shared instance, and not ours to change — the instance is shared with
// other projects). Enough concurrent/successive backends doing wide
// TRUNCATEs blow through that cap and the server starts refusing to open
// files at all: SQLSTATE 53000 (insufficient_resources), from relmapper.c's
// read_relmap_file. That surfaces as unrelated-looking failures — "Failed
// query: select current_database()", failed TRUNCATEs — and has crashed the
// shared server outright.
//
// Measured 2026-07-28, after fixing a separate per-file pool leak (each
// file's pool is now closed in setup-integration.ts's afterAll): batches of
// 8 files pass reliably; a batch of 16 crashed the server. All 80 files pass
// as 10 batches of 8 with a database reset between batches.
//
// Do NOT "simplify" this back into a single `vitest run --project
// integration` — that is the exact thing that runs out of file descriptors.
//
// Sharding: CI splits the files across parallel jobs, each with its own
// Postgres, so one shard is a smaller run of the same thing. Files go to
// shards round-robin over the sorted list (index % n === i - 1) rather than in
// contiguous slices, so a directory with many slow files is spread across the
// shards instead of landing on one. Each shard still batches by BATCH_SIZE
// with a reset between batches; sharding never merges batches.
//
// Usage:
//   pnpm test:integration:batched
//   node scripts/test-integration-batched.mjs --shard 2/4
//   INTEGRATION_SHARD=2/4 pnpm test:integration:batched
//   node scripts/test-integration-batched.mjs --shard 2/4 --list   (print files, run nothing)
//   INTEGRATION_BATCH_SIZE=4 pnpm test:integration:batched
//   node scripts/test-integration-batched.mjs --batch-size 4

import "dotenv/config";

import { spawnSync } from "node:child_process";
import { globSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const batchSizeFlagIndex = args.indexOf("--batch-size");
const batchSizeArg =
  batchSizeFlagIndex !== -1 ? args[batchSizeFlagIndex + 1] : undefined;

const BATCH_SIZE = Number.parseInt(
  batchSizeArg ?? process.env.INTEGRATION_BATCH_SIZE ?? "8",
  10,
);

if (!Number.isInteger(BATCH_SIZE) || BATCH_SIZE < 1) {
  console.error(
    `Invalid batch size "${batchSizeArg ?? process.env.INTEGRATION_BATCH_SIZE}". Must be a positive integer.`,
  );
  process.exit(1);
}

const shardFlagIndex = args.indexOf("--shard");
const shardArg =
  shardFlagIndex !== -1
    ? args[shardFlagIndex + 1]
    : process.env.INTEGRATION_SHARD;

let shardIndex = 1;
let shardCount = 1;
if (shardArg) {
  const match = /^(\d+)\/(\d+)$/.exec(shardArg);
  shardIndex = match ? Number.parseInt(match[1], 10) : Number.NaN;
  shardCount = match ? Number.parseInt(match[2], 10) : Number.NaN;
  if (!match || shardIndex < 1 || shardIndex > shardCount) {
    console.error(
      `Invalid shard "${shardArg}". Expected <i>/<n> with 1 <= i <= n, e.g. 2/4.`,
    );
    process.exit(1);
  }
}

// Sorted for deterministic ordering: reruns chunk the same way, so a failure
// reported for "chunk 4" means the same four files every time.
const allFiles = globSync("server/**/*.itest.ts").sort();

if (allFiles.length === 0) {
  console.error("No *.itest.ts files found under server/. Aborting.");
  process.exit(1);
}

const files = allFiles.filter((_, i) => i % shardCount === shardIndex - 1);

if (files.length === 0) {
  console.error(
    `Shard ${shardIndex}/${shardCount} has no files (only ${allFiles.length} in total). Aborting.`,
  );
  process.exit(1);
}

// Dry run: lets a check prove the shards partition the file list without a
// database.
if (args.includes("--list")) {
  console.log(files.join("\n"));
  process.exit(0);
}

if (shardCount > 1) {
  console.log(
    `Shard ${shardIndex}/${shardCount}: ${files.length} of ${allFiles.length} integration test files.`,
  );
}

const chunks = [];
for (let i = 0; i < files.length; i += BATCH_SIZE) {
  chunks.push(files.slice(i, i + BATCH_SIZE));
}

console.log(
  `Running ${files.length} integration test files as ${chunks.length} batches of up to ${BATCH_SIZE}.`,
);

const tmpDir = mkdtempSync(join(tmpdir(), "rankheld-itest-"));

const chunkOutcomes = [];
let totalTests = 0;
let totalFailed = 0;
const failingFiles = [];

function resetDatabase() {
  const result = spawnSync("node", ["scripts/db-test-reset.mjs"], {
    stdio: "inherit",
    env: process.env,
  });
  return result.status === 0;
}

// Vitest's JSON report nests failures two levels deep: testResults[] is one
// entry per FILE (each with its own `name` and `status`), and each file's
// assertionResults[] is one entry per test, carrying `failureMessages` — the
// error message and stack, but NOT the received/expected diff. For a snapshot
// mismatch that means the message is just "Snapshot ... mismatched", which is
// why the default reporter runs alongside this (see runChunk).
function printChunkFailures(report) {
  for (const file of report.testResults ?? []) {
    const failed = (file.assertionResults ?? []).filter(
      (a) => a.status === "failed",
    );

    // A file whose status isn't "passed" but which has no failed assertions
    // never ran its tests — a collection/import error. That case is exactly
    // why this script trusts `report.success`, so say so explicitly instead
    // of printing nothing for it.
    if (failed.length === 0) {
      if (file.status !== "passed") {
        console.error(
          `\n--- ${file.name}: status "${file.status}" with no failed assertions (suite did not run — likely a collection or import error) ---`,
        );
        if (file.message) console.error(file.message);
      }
      continue;
    }

    // One line per failure: the default reporter has already printed the
    // full diff and stack above, so this is a recap that survives scrolling,
    // not the primary record.
    for (const assertion of failed) {
      const reason = (assertion.failureMessages ?? [])
        .map((message) => String(message).split("\n")[0])
        .join(" | ");
      console.error(
        `FAILED: ${file.name}\n    ${assertion.fullName}\n    ${reason}`,
      );
    }
  }
}

function runChunk(chunk, index) {
  const outFile = join(tmpDir, `chunk-${index}.json`);
  const result = spawnSync(
    "npx",
    [
      "vitest",
      "run",
      "--project",
      "integration",
      ...chunk,
      // Both reporters, deliberately. The JSON report is what this script
      // judges the chunk by (see below), but it is written to a file and its
      // `failureMessages` carry only the error message and stack — for a
      // snapshot mismatch that is "Snapshot ... mismatched" with no diff,
      // which is the one thing you need. The default reporter prints the
      // received/expected diff to stdout, where CI keeps it.
      //
      // With more than one reporter, the file target must be named per
      // reporter (`--outputFile.json=`); a bare `--outputFile=` no longer
      // resolves and the JSON report is never written.
      "--reporter=default",
      "--reporter=json",
      `--outputFile.json=${outFile}`,
      // Suppresses console output from the code under test, not reporter
      // output — failure diffs still print. Without it the default reporter
      // re-emits each test's captured stdout, and these suites are extremely
      // chatty: Postgres sends a NOTICE per truncated FK identifier and a
      // WARNING per hypertable column on every truncate, so a batch printed
      // ~11k lines instead of ~280 and buried the diffs it was added for.
      "--silent",
    ],
    { stdio: "inherit", env: process.env },
  );

  // Judge the chunk by the JSON reporter's own `success` flag, never by the
  // process exit code or by eyeballing printed pass/fail counts. A suite
  // that fails to load (e.g. an import error) reports zero failed tests and
  // a zero-length testResults array — that looks like a pass by count alone,
  // even though nothing ran. Only the reporter's `success` field reliably
  // distinguishes "ran and passed" from "never ran."
  let report;
  try {
    report = JSON.parse(readFileSync(outFile, "utf8"));
  } catch (error) {
    console.error(
      `Chunk ${index}: could not read/parse JSON report at ${outFile}: ${String(error.message)}`,
    );
    return {
      success: false,
      numTotalTests: 0,
      numFailedTests: 0,
      failingFiles: chunk,
    };
  }

  const chunkFailingFiles = (report.testResults ?? [])
    .filter((r) => r.status !== "passed")
    .map((r) => r.name);

  // Print the failure detail the JSON reporter captured.
  //
  // `--reporter=json` REPLACES the default reporter, so nothing about an
  // individual failed assertion reaches stdout — every message goes to
  // outFile, which lives in a temp dir this script deletes on the way out.
  // A red CI run therefore reported which files failed and nothing about
  // why, which is useless for a failure that only reproduces in CI (all of
  // these files pass locally). Replay the messages here so the log is
  // self-sufficient.
  printChunkFailures(report);

  // A chunk that reports success but whose exit code was non-zero (or vice
  // versa) is a contradiction worth surfacing rather than silently trusting
  // one signal over the other.
  if ((result.status === 0) !== Boolean(report.success)) {
    console.warn(
      `Chunk ${index}: vitest exit code (${result.status}) disagrees with the JSON report's success flag (${report.success}). Trusting the JSON report.`,
    );
  }

  return {
    success: Boolean(report.success),
    numTotalTests: report.numTotalTests ?? 0,
    numFailedTests: report.numFailedTests ?? 0,
    failingFiles: report.success
      ? []
      : chunkFailingFiles.length > 0
        ? chunkFailingFiles
        : chunk,
  };
}

try {
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    console.log(
      `\n=== Batch ${i + 1}/${chunks.length} (${chunk.length} files) ===`,
    );

    console.log(`Resetting test database before batch ${i + 1}...`);
    const resetOk = resetDatabase();
    if (!resetOk) {
      // Do not run tests against a database left in an unknown state. Abort
      // the whole run rather than continuing to the next chunk — unlike a
      // chunk of failing tests, a failed reset means we cannot trust
      // anything that runs after it.
      console.error(
        `\nDatabase reset failed before batch ${i + 1}. Aborting — refusing to run tests against a database in an unknown state.`,
      );
      process.exit(1);
    }

    const outcome = runChunk(chunk, i);
    chunkOutcomes.push(outcome);
    totalTests += outcome.numTotalTests;
    totalFailed += outcome.numFailedTests;
    if (!outcome.success) {
      failingFiles.push(...outcome.failingFiles);
    }

    console.log(
      `Batch ${i + 1}/${chunks.length}: ${outcome.success ? "PASS" : "FAIL"} (${outcome.numTotalTests} tests, ${outcome.numFailedTests} failed)`,
    );
  }
} finally {
  rmSync(tmpDir, { recursive: true, force: true });
}

const failedChunkCount = chunkOutcomes.filter((c) => !c.success).length;

console.log("\n=== Integration test summary ===");
console.log(`Batches run: ${chunkOutcomes.length}/${chunks.length}`);
console.log(`Total tests: ${totalTests}`);
console.log(`Total failed: ${totalFailed}`);
if (failingFiles.length > 0) {
  console.log("Failing files:");
  for (const file of [...new Set(failingFiles)]) {
    console.log(`  - ${file}`);
  }
}

if (failedChunkCount > 0) {
  console.error(
    `\n${failedChunkCount} of ${chunkOutcomes.length} batches failed.`,
  );
  process.exit(1);
}

console.log("\nAll batches passed.");
process.exit(0);
