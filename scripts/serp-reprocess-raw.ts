// Local run of the raw-payload backfill (server/services/serp/reprocess.ts):
// re-parse every stored raw DataForSEO payload and update each serp_rankings
// row's derived columns.
//
// Usage:
//   pnpm serp:reprocess-raw -- --dry-run
//   pnpm serp:reprocess-raw -- --limit=500
//   pnpm serp:reprocess-raw -- --since=2026-06-01
//
// Operator flow (see AGENTS.md DB safety rules): `pnpm db:dump` first, then
// `--dry-run` against dev, then a small `--limit` real run, then a full run.
// This script only ever UPDATEs existing rows by primary key — never DELETE/
// TRUNCATE — but the dump-first discipline still applies since it touches
// every row in the table.
//
// Needs a checkout: the production image ships no scripts/ or server sources.
// Production runs the same service through the admin MCP tool
// `admin_reprocess_serp_raw`.

import "dotenv/config";

import { reprocessRawBatch } from "#server/services/serp/reprocess";

const PAGE_SIZE = 200;

function parseArgs(argv: string[]) {
  const dryRun = argv.includes("--dry-run");
  const limitArg = argv.find((a) => a.startsWith("--limit="));
  const sinceArg = argv.find((a) => a.startsWith("--since="));
  return {
    dryRun,
    limit: limitArg ? Number(limitArg.slice("--limit=".length)) : null,
    since: sinceArg ? sinceArg.slice("--since=".length) : undefined,
  };
}

async function main() {
  const { dryRun, limit, since } = parseArgs(process.argv.slice(2));

  console.log(
    `serp-reprocess-raw: ${dryRun ? "DRY RUN" : "LIVE"}${
      limit ? `, limit=${limit}` : ""
    }${since ? `, since=${since}` : ""}`,
  );

  let cursor: string | undefined;
  const total = {
    processed: 0,
    updated: 0,
    withCompareSites: 0,
    rawMissing: 0,
    parseError: 0,
    noResults: 0,
  };

  for (;;) {
    const remaining =
      limit === null ? PAGE_SIZE : Math.min(PAGE_SIZE, limit - total.processed);
    if (remaining <= 0) break;

    const batch = await reprocessRawBatch({
      dryRun,
      limit: remaining,
      since,
      cursor,
    });
    for (const key of Object.keys(total) as (keyof typeof total)[]) {
      total[key] += batch[key];
    }
    console.log(`  ...${total.processed} rows processed`);

    if (batch.nextCursor === null) break;
    cursor = batch.nextCursor;
  }

  console.log(`\nserp-reprocess-raw summary${dryRun ? " (dry run)" : ""}`);
  console.table(total);
}

main()
  .then(() => {
    // The shared #server/db postgres-js pool has no script-lifecycle close
    // hook (server/db/index.ts only exports `db`, not the raw client) — exit
    // explicitly rather than let the pool's open sockets hang the process.
    process.exit(0);
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
