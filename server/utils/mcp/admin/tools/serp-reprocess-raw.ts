import { z } from "zod";
import { reprocessRawBatch } from "#server/services/serp/reprocess";
import type { ToolDef } from "#server/utils/mcp/sdk/tool-wrapper";

const reprocessInput = z.object({
  dryRun: z.boolean().default(true),
  since: z.iso.date().optional(),
  limit: z.number().int().min(1).max(1000).default(200),
  cursor: z
    .string()
    .regex(/^\d+:\d{4}-\d{2}-\d{2}$/)
    .optional(),
  confirmToken: z.string().optional(),
});

export const adminReprocessSerpRawDef: ToolDef<z.infer<typeof reprocessInput>> =
  {
    name: "admin_reprocess_serp_raw",
    description:
      "Backfill: re-parse stored raw DataForSEO payloads with the current parser and rewrite ONLY the derived columns of serp_rankings (items, features, featureItems incl. compare_sites, topDomain, ...). No provider calls, no cost; fetchedAt, measurements and the task log stay untouched. dryRun defaults to true and writes nothing. One call handles at most `limit` rows (default 200, max 1000) dated `since` or later, ordered by keyword and date; pass the returned nextCursor as `cursor` until it is null. Take a database backup before a real run. Destructive: requires a confirmToken (also for a dry run).",
    inputSchema: reprocessInput,
    outputSchema: z.object({
      dryRun: z.boolean(),
      processed: z.number(),
      updated: z.number(),
      withCompareSites: z.number(),
      rawMissing: z.number(),
      parseError: z.number(),
      noResults: z.number(),
      nextCursor: z.string().nullable(),
    }),
    destructive: true,
    annotations: { destructiveHint: true },
    async run({ input }) {
      const { dryRun, since, limit, cursor } = input;
      return reprocessRawBatch({ dryRun, since, limit, cursor });
    },
  };
