import { z } from "zod";

import { maxCostUsdInput } from "~~/shared/utils/cost-estimate";
import { RESEARCH_SCOPES } from "~~/shared/utils/research-target";

/**
 * Request bodies of domain research. Shape only: the service owns the rules
 * (target, page size, filter limit, sort keys) so the web API and MCP answer
 * the same way and a foreign project is a 404 before any rule is read.
 */

const bound = z.number().finite();
const range = z
  .object({ min: bound.optional(), max: bound.optional() })
  .strict();
const terms = z.array(z.string().max(200)).max(50);

export const domainKeywordFiltersSchema = z
  .object({
    include: terms.optional(),
    exclude: terms.optional(),
    traffic: range.optional(),
    volume: range.optional(),
    cpc: range.optional(),
    difficulty: range.optional(),
    rank: range.optional(),
  })
  .strict();

export const domainPageFiltersSchema = z
  .object({
    traffic: range.optional(),
    keywordCount: range.optional(),
  })
  .strict();

const targetFields = {
  // Longer than the parser's limit on purpose: it answers `too_long` itself.
  target: z.string().max(5000),
  scope: z.enum(RESEARCH_SCOPES).optional(),
  // As the keyword research body: the column is a 32-bit integer.
  locationCode: z.number().int().positive().max(2_147_483_647).optional(),
  languageCode: z.string().max(12).optional(),
};

const sort = z
  .object({ key: z.string().max(40), dir: z.enum(["asc", "desc"]) })
  .strict();

const tableFields = {
  sort: sort.optional(),
  search: z.string().max(1000).optional(),
  page: z.number().int().optional(),
  pageSize: z.number().int().optional(),
};

export const domainOverviewBodySchema = z
  .object({ ...targetFields, maxCostUsd: maxCostUsdInput })
  .strict();

export const domainKeywordsBodySchema = z
  .object({
    ...targetFields,
    ...tableFields,
    filters: domainKeywordFiltersSchema.optional(),
    maxCostUsd: maxCostUsdInput,
  })
  .strict();

export const domainPagesBodySchema = z
  .object({
    ...targetFields,
    ...tableFields,
    filters: domainPageFiltersSchema.optional(),
    maxCostUsd: maxCostUsdInput,
  })
  .strict();

export const domainEstimateBodySchema = z
  .object({
    kind: z.enum(["overview", "keywords", "pages"]),
    ...targetFields,
    ...tableFields,
    filters: domainKeywordFiltersSchema
      .merge(domainPageFiltersSchema)
      .optional(),
  })
  .strict();
