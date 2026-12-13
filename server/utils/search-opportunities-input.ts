import { z } from "zod";

import {
  OPPORTUNITY_DEFAULT_LIMIT,
  OPPORTUNITY_MAX_LIMIT,
} from "~~/shared/utils/opportunity-score";

/**
 * Query string of GET /api/projects/[cuid]/search-console/page-opportunities.
 * `limit` above the maximum is rejected, not clamped: a client that asks for
 * 101 rows has a bug it should hear about.
 */
export const pageOpportunitiesQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(OPPORTUNITY_MAX_LIMIT)
    .default(OPPORTUNITY_DEFAULT_LIMIT),
  offset: z.coerce.number().int().min(0).default(0),
  /** `true` lists exactly the pages without an analytics match. */
  valueMissing: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
});
