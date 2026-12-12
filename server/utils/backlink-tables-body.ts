import { z } from "zod";

import {
  BACKLINK_EXPORT_TABLES,
  BACKLINK_FOLLOW_FILTERS,
  BACKLINK_LINK_MODES,
  BACKLINK_TABLE_ESTIMATE_KINDS,
} from "~~/shared/types/backlink-tables";
import { BACKLINK_TABLE_NAMES } from "~~/shared/utils/backlink-table-limits";
import { maxCostUsdInput } from "~~/shared/utils/cost-estimate";
import { RESEARCH_SCOPES } from "~~/shared/utils/research-target";

/**
 * Request bodies of the backlink table routes (RANKH-55). Shape only: the
 * service owns the rules (target, scope, sort keys, filter counts and lengths,
 * the offset limit) so the web API and MCP answer the same way and a foreign
 * project is a 404 before any rule is read.
 */

const bound = z.number().finite();
const range = z
  .object({ min: bound.optional(), max: bound.optional() })
  .strict();
// Longer than the service's limits on purpose: the service answers with its own code.
const terms = z.array(z.string().max(1000)).max(50);

export const backlinkLinkFiltersSchema = z
  .object({
    include: terms.optional(),
    exclude: terms.optional(),
    sourceDomainRank: range.optional(),
    linkAuthority: range.optional(),
    spamScore: range.optional(),
    follow: z.enum(BACKLINK_FOLLOW_FILTERS).optional(),
    hideLost: z.boolean().optional(),
    hideBroken: z.boolean().optional(),
  })
  .strict();

export const backlinkDomainFiltersSchema = z
  .object({
    include: terms.optional(),
    exclude: terms.optional(),
    rank: range.optional(),
    backlinks: range.optional(),
    spamScore: range.optional(),
  })
  .strict();

export const backlinkPageFiltersSchema = z
  .object({
    search: z.string().max(5000).optional(),
    backlinks: range.optional(),
    onlyBroken: z.boolean().optional(),
  })
  .strict();

const sort = z
  .object({ key: z.string().max(40), dir: z.enum(["asc", "desc"]) })
  .strict();

const tableFields = {
  // Longer than the parser's limit on purpose: it answers `too_long` itself.
  target: z.string().max(5000),
  scope: z.enum(RESEARCH_SCOPES).optional(),
  includeSpam: z.boolean().optional(),
  sort: sort.optional(),
  page: z.number().int().optional(),
  pageSize: z.number().int().optional(),
};

const linkFields = {
  mode: z.enum(BACKLINK_LINK_MODES).optional(),
  sourceDomain: z.string().max(1000).optional(),
  sourceRootDomain: z.string().max(1000).optional(),
};

export const backlinkLinksBodySchema = z
  .object({
    ...tableFields,
    ...linkFields,
    filters: backlinkLinkFiltersSchema.optional(),
    maxCostUsd: maxCostUsdInput,
  })
  .strict();

export const backlinkDomainsBodySchema = z
  .object({
    ...tableFields,
    filters: backlinkDomainFiltersSchema.optional(),
    maxCostUsd: maxCostUsdInput,
  })
  .strict();

export const backlinkPagesBodySchema = z
  .object({
    ...tableFields,
    filters: backlinkPageFiltersSchema.optional(),
    maxCostUsd: maxCostUsdInput,
  })
  .strict();

/** The view fields of every table, for the routes that serve any of them. */
const anyTableFields = {
  ...tableFields,
  ...linkFields,
  // The three filter sets share some names with different meaning (`include`, `spamScore`); the service checks the set of the table.
  filters: z.record(z.string(), z.unknown()).optional(),
};

export const backlinkTablesEstimateBodySchema = z
  .object({
    kind: z.enum(BACKLINK_TABLE_ESTIMATE_KINDS),
    ...anyTableFields,
    /** `load_all`: the table the run reads. */
    table: z.enum(BACKLINK_EXPORT_TABLES).optional(),
    /** `load_all`: the rows the user confirmed. */
    rows: z.number().int().optional(),
  })
  .strict();

export const backlinkTablesReopenBodySchema = z
  .object({
    table: z.enum(BACKLINK_TABLE_NAMES),
    ...anyTableFields,
  })
  .strict();

export const backlinkTablesExportBodySchema = z
  .object({
    table: z.enum(BACKLINK_EXPORT_TABLES),
    load: z.enum(["loaded", "all"]),
    ...anyTableFields,
    pages: z.array(z.number().int()).max(1000).optional(),
    rows: z.number().int().optional(),
    maxCostUsd: maxCostUsdInput,
    confirmed: z.boolean().optional(),
    format: z.enum(["csv", "tsv"]),
    locale: z.enum(["de", "en"]),
  })
  .strict();
