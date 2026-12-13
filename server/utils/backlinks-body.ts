import { z } from "zod";

import { BACKLINK_ARCHIVE_INTERVALS } from "~~/shared/utils/backlink-archive";
import { maxCostUsdInput } from "~~/shared/utils/cost-estimate";
import { RESEARCH_SCOPES } from "~~/shared/utils/research-target";

/**
 * Request bodies of the backlink routes (RANKH-54). Shape only: the service
 * owns the rules (target, scope, switch) so the web API and MCP answer the
 * same way and a foreign project is a 404 before any rule is read.
 */

const targetFields = {
  // Longer than the parser's limit on purpose: it answers `too_long` itself.
  target: z.string().max(5000),
  scope: z.enum(RESEARCH_SCOPES).optional(),
};

export const backlinkSummaryBodySchema = z
  .object({
    ...targetFields,
    /** The spam switch on "all links" (`spam=all` in the page URL). */
    includeSpam: z.boolean().optional(),
    maxCostUsd: maxCostUsdInput,
  })
  .strict();

export const backlinkHistoryBodySchema = z
  .object({ ...targetFields, maxCostUsd: maxCostUsdInput })
  .strict();

export const backlinkReopenBodySchema = z
  .object({
    ...targetFields,
    includeSpam: z.boolean().optional(),
    /** Every stored month of the history, not only the last twelve. */
    fullHistory: z.boolean().optional(),
  })
  .strict();

export const backlinkEstimateBodySchema = z
  .object({
    kind: z.enum(["summary", "history", "archive"]),
    // Not needed for `archive`: it is always the project's own domain.
    target: z.string().max(5000).optional(),
    scope: z.enum(RESEARCH_SCOPES).optional(),
    includeSpam: z.boolean().optional(),
    interval: z.enum(BACKLINK_ARCHIVE_INTERVALS).optional(),
  })
  .strict();

export const backlinkArchiveBodySchema = z
  .object({
    interval: z.enum(BACKLINK_ARCHIVE_INTERVALS),
    maxCostUsd: maxCostUsdInput,
    confirmed: z.boolean().optional(),
  })
  .strict();
