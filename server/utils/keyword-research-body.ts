import { z } from "zod";

import { KEYWORD_RESEARCH_SOURCES } from "~~/shared/types/keyword-research";
import { maxCostUsdInput } from "~~/shared/utils/cost-estimate";

/**
 * The request body of keyword research. Shape only: the service owns the rules
 * (5 seeds, wildcards, 150 / 300 / 500 rows) so the web API and MCP answer the
 * same way.
 */
export const keywordResearchBodySchema = z
  .object({
    seeds: z.union([z.string().max(5000), z.array(z.string().max(5000)).max(50)]),
    locationCode: z.number().int().positive().max(2_147_483_647).optional(),
    languageCode: z.string().max(12).optional(),
    limit: z.number().int().optional(),
    source: z.enum(KEYWORD_RESEARCH_SOURCES).optional(),
    clickstream: z.boolean().optional(),
    groupVariants: z.boolean().optional(),
  })
  .strict();

export const keywordResearchRunBodySchema = keywordResearchBodySchema.extend({
  maxCostUsd: maxCostUsdInput,
});
