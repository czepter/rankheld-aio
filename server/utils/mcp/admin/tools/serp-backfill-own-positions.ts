import { z } from "zod";
import { backfillOwnPositionsBatch } from "#server/services/serp/own-positions";
import type { ToolDef } from "#server/utils/mcp/sdk/tool-wrapper";

const backfillInput = z.object({
  dryRun: z.boolean().default(true),
  units: z.number().int().min(1).max(200).default(25),
  cursor: z.number().int().min(0).optional(),
  confirmToken: z.string().optional(),
});

export const adminBackfillSerpOwnPositionsDef: ToolDef<
  z.infer<typeof backfillInput>
> = {
  name: "admin_backfill_serp_own_positions",
  description:
    "Backfill: compute the own position of every tracked domain for the stored SERP days that have none yet (table serp_own_positions) from serp_rankings.items. Only inserts rows; serp_rankings is not touched, no provider calls, no cost. Idempotent: a finished unit finds nothing left. dryRun defaults to true and only counts. One call handles the next `units` tracked units (default 25, max 200) after `cursor` (a unit id); pass the returned nextCursor as `cursor` until it is null. Readers compute a missing day from its items, so the order and timing of the run do not matter. Destructive: requires a confirmToken (also for a dry run).",
  inputSchema: backfillInput,
  outputSchema: z.object({
    dryRun: z.boolean(),
    units: z.number(),
    positions: z.number(),
    nextCursor: z.number().nullable(),
  }),
  destructive: true,
  annotations: { destructiveHint: true },
  async run({ input }) {
    const { dryRun, units, cursor } = input;
    return backfillOwnPositionsBatch({ dryRun, units, cursor });
  },
};
