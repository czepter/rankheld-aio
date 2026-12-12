import { createError } from "h3";
import { z } from "zod";

import {
  DISCOVERY_RESULT_TYPES,
  GAP_SORT_KEYS,
  GAP_VIEWS,
} from "~~/shared/types/competitor-research";
import { maxCostUsdInput } from "~~/shared/utils/cost-estimate";

/**
 * Request bodies of competitor discovery and the keyword gap (RANKH-53). Shape
 * only: the service owns the rules (counts, lengths, characters, markets) so
 * the web API and MCP answer the same way and a foreign project is a 404 before
 * any rule is read.
 */

/** The largest value of a Postgres integer: a location code above it is a 400, not a 500. */
const MAX_LOCATION_CODE = 2_147_483_647;

/**
 * An id in a path or a body (project, search). Letters, digits, `_` and `-`
 * only: a NUL byte or anything else is a 400 here instead of a database error.
 */
export const idSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/);

export function routeId(value: unknown): string {
  const parsed = idSchema.safeParse(value);
  if (!parsed.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid id" });
  }
  return parsed.data;
}

const market = {
  locationCode: z.number().int().positive().max(MAX_LOCATION_CODE).optional(),
  languageCode: z.string().max(12).optional(),
};

// Longer than the rules on purpose: the service answers `keyword_too_long` etc. itself.
const keywords = z.union([
  z.string().max(100_000),
  z.array(z.string().max(5000)).max(1000),
]);

export const discoveryFields = {
  keywords,
  ...market,
  resultTypes: z.array(z.enum(DISCOVERY_RESULT_TYPES)).max(8).optional(),
  excludeDomains: z.array(z.string().max(5000)).max(500).optional(),
  useBlocklist: z.boolean().optional(),
};

export const discoveryEstimateBodySchema = z.object(discoveryFields).strict();

export const discoveryBodySchema = z
  .object({ ...discoveryFields, maxCostUsd: maxCostUsdInput })
  .strict();

export const addCompetitorsBodySchema = z
  .object({ domains: z.array(z.string().max(5000)).min(1).max(1000) })
  .strict();

const bound = z.number().finite();
const range = z
  .object({ min: bound.optional(), max: bound.optional() })
  .strict();

export const gapViewSchema = z
  .object({
    tab: z.enum(GAP_VIEWS).optional(),
    sort: z.enum(GAP_SORT_KEYS).optional(),
    direction: z.enum(["asc", "desc"]).optional(),
    filter: z
      .object({
        q: z.string().max(1000).optional(),
        exclude: z.string().max(1000).optional(),
        volume: range.optional(),
        difficulty: range.optional(),
        ownRank: range.optional(),
        bestCompetitorRank: range.optional(),
        brandTerms: z.array(z.string().max(200)).max(100).optional(),
        hideUncertain: z.boolean().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export const gapFields = {
  competitors: z.array(z.string().max(5000)).max(50),
  ...market,
  rowsPerDomain: z.number().int().optional(),
};

export const gapEstimateBodySchema = z.object(gapFields).strict();

export const gapBodySchema = z
  .object({
    ...gapFields,
    view: gapViewSchema.optional(),
    maxCostUsd: maxCostUsdInput,
  })
  .strict();
