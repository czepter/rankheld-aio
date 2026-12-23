import { z } from "zod";

import { GSC_BACKFILL_MAX_MONTHS } from "~~/shared/utils/gsc-backfill";

/**
 * Body contract for POST /api/projects/[cuid]/gsc-connect.
 *
 * Before this schema the endpoint blind-cast `readBody` and handed the result
 * straight to a database insert/update of `property_url`, `property_type` and
 * `backfill_months`. A missing `propertyUrl` reached Postgres as a NOT NULL
 * violation and surfaced as a 500; a wrong-typed `backfillMonths` was written
 * verbatim. Neither is a client error the caller could act on.
 *
 * The bounds are the ones the only caller already enforces in the UI
 * (app/components/app/GscPropertySelect{App,Onboarding}.vue: `min="1"`,
 * `max="16"`), so nothing that works today starts failing:
 *
 * - `propertyType` is not free text. It is produced server-side by
 *   `gscPropertyType` (server/utils/gsc-sync.ts), which returns exactly
 *   `"domain"` or `"url-prefix"`, and the client echoes back what
 *   GET /api/gsc/connections/[id]/sites gave it.
 * - `backfillMonths` may be left out and allows 0 deliberately. The service
 *   reads it as `input.backfillMonths || existing.backfillMonths || default`,
 *   so both are the client's way of saying "keep whatever the property already
 *   had" on a reconnect — a pinned behaviour (see the reconnect case in
 *   gsc-connect.post.characterization.itest.ts), not an oversight.
 */
export const gscConnectBodySchema = z
  .object({
    gscConnectionId: z.number().int().positive(),
    propertyUrl: z.string().trim().min(1).max(2048),
    propertyType: z.enum(["domain", "url-prefix"]),
    backfillMonths: z
      .number()
      .int()
      .min(0)
      .max(GSC_BACKFILL_MAX_MONTHS)
      .optional(),
    reconnect: z.boolean().optional(),
  })
  .strict();

export type GscConnectBody = z.infer<typeof gscConnectBodySchema>;
