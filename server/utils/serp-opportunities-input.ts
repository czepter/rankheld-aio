import { z } from "zod";

import {
  SERP_KEYWORD_LIMIT,
  SERP_KEYWORD_SORTS,
} from "~~/shared/utils/serp-keyword-score";

/**
 * Order, filters and page of the SERP-Keywords list. A wrong value is
 * rejected, not clamped.
 */
export const serpOpportunitiesListingSchema = z.object({
  sort: z.enum(SERP_KEYWORD_SORTS).default(SERP_KEYWORD_SORTS[0]),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(SERP_KEYWORD_LIMIT)
    .default(SERP_KEYWORD_LIMIT),
  offset: z.coerce.number().int().min(0).default(0),
  device: z.enum(["desktop", "mobile"]).optional(),
  location: z.coerce.number().int().min(1).optional(),
  group: z.string().min(1).max(64).optional(),
});

/**
 * The keyword of a panel read. User text, matched after normalising; only a
 * NUL byte is turned away, Postgres refuses it. A market is both or none.
 */
export const serpOpportunityDetailSchema = z
  .object({
    keyword: z
      .string()
      .min(1)
      .max(3000)
      .refine((value) => !value.includes("\u0000")),
    location: z.coerce.number().int().min(1).optional(),
    language: z.string().min(2).max(16).optional(),
  })
  .refine(
    (value) =>
      (value.location === undefined) === (value.language === undefined),
  );
