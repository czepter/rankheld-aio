#!/usr/bin/env node
// Weekly quality report of the SERP rank tracking (A1a). READ-ONLY.
//
// Usage:
//   node scripts/serp-quality-report.mjs [--from=YYYY-MM-DD] [--to=YYYY-MM-DD]
//        [--decision-from=2026-10-19] [--format=md|json]
//
// Safety, in depth:
//   1. Reads AGENT_DATABASE_URL only, no fallback. Without it the script stops
//      before any connection is attempted.
//   2. Checks current_user and write privileges before the first data query.
//   3. Runs everything in one read-only transaction.
//   4. Imports nothing from server/, so no application pool can open.
//   The test in server/services/serp/__tests__ keeps this file honest.
//
// The report goes to stdout; the script writes no files.

import { fileURLToPath } from "node:url";

import { config } from "dotenv";

import {
  DEFAULT_DECISION_FROM,
  isValidDate,
} from "./lib/serp-quality-metrics.mjs";
import { loadReportData } from "./lib/serp-quality-queries.mjs";
import { renderJson, renderMarkdown } from "./lib/serp-quality-render.mjs";

const USAGE =
  "Aufruf: node scripts/serp-quality-report.mjs [--from=YYYY-MM-DD] [--to=YYYY-MM-DD] [--decision-from=YYYY-MM-DD] [--format=md|json]";

export function parseArgs(argv) {
  const options = {
    from: null,
    to: null,
    decisionFrom: DEFAULT_DECISION_FROM,
    format: "md",
  };
  for (const arg of argv) {
    const match = /^--([a-z-]+)=(.*)$/.exec(arg);
    if (!match) throw new Error(`Unbekanntes Argument: ${arg}`);
    const [, key, value] = match;
    if (key === "from" || key === "to") {
      options[key] = value;
    } else if (key === "decision-from") {
      options.decisionFrom = value;
    } else if (key === "format") {
      options.format = value;
    } else {
      throw new Error(`Unbekanntes Argument: --${key}`);
    }
  }
  for (const [name, value] of [
    ["--from", options.from],
    ["--to", options.to],
    ["--decision-from", options.decisionFrom],
  ]) {
    if (value !== null && !isValidDate(value)) {
      throw new Error(
        `${name} erwartet ein Datum YYYY-MM-DD, bekam "${value}".`,
      );
    }
  }
  if (options.format !== "md" && options.format !== "json") {
    throw new Error('--format erwartet "md" oder "json".');
  }
  return options;
}

/**
 * The read-only url. The .env file is parsed into a private object, not into
 * process.env, so no other connection string is ever loaded into this process.
 */
export function readAgentUrl() {
  const fromFile = {};
  config({ processEnv: fromFile, quiet: true });
  return process.env.AGENT_DATABASE_URL ?? fromFile.AGENT_DATABASE_URL ?? null;
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`${error.message}\n${USAGE}`);
    process.exitCode = 2;
    return;
  }

  const url = readAgentUrl();
  if (!url) {
    console.error(
      "AGENT_DATABASE_URL fehlt. Das Skript liest nur über die schreibgeschützte Rolle rankheld_agent_ro (pnpm db:agent-role legt sie an). Es gibt keinen Ersatz.",
    );
    process.exitCode = 1;
    return;
  }

  // Imported only now, after the url is known to exist.
  const { default: postgres } = await import("postgres");
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    const report = await loadReportData(sql, options);
    process.stdout.write(
      `${options.format === "json" ? renderJson(report) : renderMarkdown(report)}\n`,
    );
  } catch (error) {
    console.error(String(error?.message ?? error));
    process.exitCode = 1;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
