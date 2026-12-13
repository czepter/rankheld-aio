// Local run of the own-position backfill (server/services/serp/own-positions.ts):
// compute, for every tracked domain, the own position of each stored SERP day
// that has none yet and store it in serp_own_positions.
//
// Usage:
//   pnpm serp:backfill-own-positions -- --dry-run
//   pnpm serp:backfill-own-positions -- --units=25
//   pnpm serp:backfill-own-positions -- --cursor=1200   (resume after unit 1200)
//
// It only INSERTs into serp_own_positions (idempotent, resumable); serp_rankings
// is never written. Operator flow (see AGENTS.md DB safety rules): `pnpm
// db:dump` first, `--dry-run` against dev, then the full run. Readers compute a
// day with no stored position from its items, so running it late or twice is
// safe.
//
// Needs a checkout: the production image ships no scripts/ or server sources.
// Production runs the same service through the admin MCP tool
// `admin_backfill_serp_own_positions`.

import "dotenv/config";

import { backfillOwnPositionsBatch } from "#server/services/serp/own-positions";

function parseArgs(argv: string[]) {
  const number = (name: string) => {
    const arg = argv.find((a) => a.startsWith(`--${name}=`));
    return arg ? Number(arg.slice(name.length + 3)) : undefined;
  };
  return {
    dryRun: argv.includes("--dry-run"),
    units: number("units") ?? 25,
    cursor: number("cursor"),
  };
}

async function main() {
  const { dryRun, units, cursor: start } = parseArgs(process.argv.slice(2));
  console.log(
    `serp-backfill-own-positions: ${dryRun ? "DRY RUN" : "LIVE"}, units per batch=${units}${
      start ? `, after unit ${start}` : ""
    }`,
  );

  let cursor = start;
  let totalUnits = 0;
  let totalPositions = 0;
  for (;;) {
    const batch = await backfillOwnPositionsBatch({ dryRun, units, cursor });
    totalUnits += batch.units;
    totalPositions += batch.positions;
    console.log(
      `  ...${totalUnits} units, ${totalPositions} positions${
        batch.nextCursor === null ? "" : ` (next cursor ${batch.nextCursor})`
      }`,
    );
    if (batch.nextCursor === null) break;
    cursor = batch.nextCursor;
  }

  console.log(
    `\nserp-backfill-own-positions summary${dryRun ? " (dry run)" : ""}`,
  );
  console.table({ units: totalUnits, positions: totalPositions });
}

main()
  .then(() => {
    // The shared #server/db postgres-js pool has no script-lifecycle close
    // hook — exit explicitly rather than let the open sockets hang the process.
    process.exit(0);
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
