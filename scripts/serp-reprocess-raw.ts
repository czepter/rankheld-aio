// One-time backfill: re-parse every stored raw DataForSEO payload
// (server/infra/serp-raw-storage.ts) through the current parser and update
// each serp_rankings row's derived columns (server/services/serp/reprocess.ts).
// Not a queue job — this is a maintenance pass run by hand, not a live
// product flow.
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
// Run via `#server/*` aliases, resolved from this repo's tsconfig/.nuxt —
// same precedent as `pnpm db:test:migrate` (server/test/migrate-test.ts).
// Not meant to run from the built production image (no .nuxt there); this is
// a dev/ops tool invoked from a checkout.

import "dotenv/config";

import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import { reprocessStoredRawPayload } from "#server/services/serp/reprocess";
import { getSerpRawStorage } from "#server/infra/serp-raw-storage";
import { parseSerpPayload } from "#server/workers/lib/serp/dataforseo";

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

  let cursor: { serpKeywordId: number; date: string } | null = null;
  let updated = 0;
  let rawMissing = 0;
  let parseError = 0;
  let processed = 0;

  for (;;) {
    const remaining =
      limit === null ? PAGE_SIZE : Math.min(PAGE_SIZE, limit - processed);
    if (remaining <= 0) break;

    const page = await serpRankingRepo.listWithRawStorageKeyAfter(
      cursor,
      remaining,
      since,
    );
    if (page.length === 0) break;

    for (const row of page) {
      processed += 1;
      // Dry run still reads + parses so bad fixtures surface, it just skips
      // the write (dryRunOutcome mirrors reprocessStoredRawPayload minus the
      // updateRankingPayloadExtras call).
      const outcome = dryRun
        ? await dryRunOutcome(row)
        : await reprocessStoredRawPayload(row);

      if (outcome.ok) updated += 1;
      else if (outcome.reason === "raw-missing") rawMissing += 1;
      else parseError += 1;
    }

    const last = page[page.length - 1]!;
    cursor = { serpKeywordId: last.serpKeywordId, date: last.date };

    console.log(`  ...${processed} rows processed`);
  }

  console.log("\nserp-reprocess-raw summary");
  console.table({
    processed,
    updated: dryRun ? `${updated} (would update)` : updated,
    rawMissing,
    parseError,
  });
}

/** Dry-run variant: read + parse to surface bad fixtures, never write. */
async function dryRunOutcome(row: {
  serpKeywordId: number;
  date: string;
  rawStorageKey: string;
}) {
  const raw = await getSerpRawStorage().getItem(row.rawStorageKey);
  if (raw === null || raw === undefined || raw === "") {
    return { ok: false as const, reason: "raw-missing" as const };
  }
  try {
    const payload = typeof raw === "string" ? JSON.parse(raw) : raw;
    parseSerpPayload(payload);
    return { ok: true as const };
  } catch {
    return { ok: false as const, reason: "parse-error" as const };
  }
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
