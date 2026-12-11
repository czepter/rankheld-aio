#!/usr/bin/env node
// Capacity of the Lighthouse measurements. READ-ONLY.
//
// Usage:
//   node scripts/cwv-capacity.mjs [--days=30] [--concurrent=1]
//
// Reports, from the runs of the last N days: runs per day, the mean and p95
// duration of a successful run (run_duration_ms, mobile and desktop apart),
// the failure share, and what the browser slots can carry per day:
//   capacity = concurrent x 86,400 s / mean duration (s).
//
// Safety, as in serp-quality-report.mjs:
//   1. Reads AGENT_DATABASE_URL only, no fallback. Without it the script stops
//      before any connection is attempted.
//   2. Checks current_user and write privileges before the first data query.
//   3. Runs one read-only transaction of SELECTs.
//   4. Imports nothing from server/, so no application pool can open.
//
// Rows written before run_duration_ms existed carry no duration and are left
// out of the duration figures. The report goes to stdout; no file is written.

import { fileURLToPath } from "node:url";

import { config } from "dotenv";

import {
  EXPECTED_ROLE,
  WRITE_PRIVILEGES,
  evaluateRoleCheck,
} from "./lib/serp-quality-metrics.mjs";

const USAGE =
  "Aufruf: node scripts/cwv-capacity.mjs [--days=30] [--concurrent=1]";

/** The worker's browser slot (`browserSlot = pLimit(1)` in browserless.ts). */
export const BROWSER_SLOTS = 1;

export function parseArgs(argv) {
  const options = { days: 30, concurrent: BROWSER_SLOTS };
  for (const arg of argv) {
    const match = /^--(days|concurrent)=(\d+)$/.exec(arg);
    if (!match || Number(match[2]) < 1) {
      throw new Error(`Unbekanntes Argument: ${arg}`);
    }
    options[match[1]] = Number(match[2]);
  }
  return options;
}

/** The read-only url, read without loading .env into process.env. */
export function readAgentUrl() {
  const fromFile = {};
  config({ processEnv: fromFile, quiet: true });
  return process.env.AGENT_DATABASE_URL ?? fromFile.AGENT_DATABASE_URL ?? null;
}

/** Runs per day the slots carry; null when there is no duration to go by. */
export function capacityPerDay(meanMs, concurrent) {
  if (!meanMs || meanMs <= 0) return null;
  return Math.floor((concurrent * 86_400) / (meanMs / 1000));
}

const round = (value) => (value === null ? null : Math.round(Number(value)));

/** The role must be rankheld_agent_ro and hold no write privilege on what is read. */
export async function checkReadOnlyRole(tx) {
  const [row] = await tx`
    select
      current_user::text as role,
      bool_or(has_table_privilege(current_user, t, ${WRITE_PRIVILEGES})) as can_write
    from unnest(array['cwv_runs', 'pages']) as t
  `;
  const verdict = evaluateRoleCheck({
    role: row?.role,
    canWrite: row?.can_write,
  });
  if (!verdict.ok) {
    throw new Error(
      `Abbruch vor der ersten Datenabfrage: ${verdict.reason} ` +
        `AGENT_DATABASE_URL muss auf ${EXPECTED_ROLE} zeigen (pnpm db:agent-role).`,
    );
  }
}

async function load(sql, { days, concurrent }) {
  return sql.begin("read only", async (tx) => {
    await checkReadOnlyRole(tx);
    const perDevice = await tx`
      select
        device,
        count(*)::int as runs,
        count(*) filter (where error_message is not null)::int as failed,
        avg(run_duration_ms) filter (where error_message is null) as mean_ms,
        percentile_cont(0.95) within group (order by run_duration_ms)
          filter (where error_message is null) as p95_ms,
        count(run_duration_ms) filter (where error_message is null)::int as timed
      from cwv_runs
      where captured_at >= now() - make_interval(days => ${days})
      group by device
      order by device`;
    const overall = await tx`
      select
        count(*)::int as runs,
        avg(run_duration_ms) as mean_ms
      from cwv_runs
      where captured_at >= now() - make_interval(days => ${days})`;
    const busiestDay = await tx`
      select date_trunc('day', captured_at) as day, count(*)::int as runs
      from cwv_runs
      where captured_at >= now() - make_interval(days => ${days})
      group by 1
      order by runs desc
      limit 1`;
    const pages = await tx`
      select count(*)::int as pages from pages`;

    const runs = overall[0]?.runs ?? 0;
    const meanMs =
      overall[0]?.mean_ms === null ? null : Number(overall[0]?.mean_ms);
    return {
      days,
      concurrent,
      runs,
      runsPerDay: Math.round((runs / days) * 10) / 10,
      busiestDay: busiestDay[0]
        ? {
            day: busiestDay[0].day.toISOString().slice(0, 10),
            runs: busiestDay[0].runs,
          }
        : null,
      pages: pages[0]?.pages ?? 0,
      meanMs: round(meanMs),
      capacityPerDay: capacityPerDay(meanMs, concurrent),
      perDevice: perDevice.map((row) => ({
        device: row.device,
        runs: row.runs,
        failed: row.failed,
        meanMs: round(row.mean_ms),
        p95Ms: round(row.p95_ms),
        timed: row.timed,
      })),
    };
  });
}

export function render(report) {
  const lines = [
    `# Lighthouse-Kapazität, letzte ${report.days} Tage`,
    "",
    `- Messungen: ${report.runs} (${report.runsPerDay} pro Tag)`,
    report.busiestDay
      ? `- Spitzentag: ${report.busiestDay.day} mit ${report.busiestDay.runs} Messungen`
      : "- Spitzentag: keine Messungen",
    `- Seiten insgesamt: ${report.pages}`,
    `- Mittlere Dauer: ${report.meanMs === null ? "keine Messung mit Dauer" : `${report.meanMs} ms`}`,
    `- Kapazität bei ${report.concurrent} gleichzeitigen Browsern: ${
      report.capacityPerDay === null
        ? "nicht berechenbar"
        : `${report.capacityPerDay} Messungen pro Tag`
    }`,
    "",
    "| Gerät | Messungen | Fehlgeschlagen | Mittel (ms) | p95 (ms) | mit Dauer |",
    "| --- | ---: | ---: | ---: | ---: | ---: |",
    ...report.perDevice.map(
      (row) =>
        `| ${row.device} | ${row.runs} | ${row.failed} | ${row.meanMs ?? "-"} | ${row.p95Ms ?? "-"} | ${row.timed} |`,
    ),
  ];
  return lines.join("\n");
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
    process.stdout.write(`${render(await load(sql, options))}\n`);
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
