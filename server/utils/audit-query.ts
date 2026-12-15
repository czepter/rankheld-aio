import { z } from "zod";

import { DEEP_PAGE_DEPTH } from "#server/services/audit/checks/thresholds";

const flag = z
  .union([z.boolean(), z.enum(["true", "false"])])
  .transform((value) => value === true || value === "true");

/** The page filters, from a query string or a JSON body. */
export const auditPageQuerySchema = z.object({
  q: z.string().max(200).optional(),
  status: z.coerce.number().int().min(2).max(5).optional(),
  result: z
    .enum([
      "fetched",
      "redirected",
      "error_http",
      "error_network",
      "blocked",
      "rate_limited",
      "non_html",
    ])
    .optional(),
  missingAlt: flag.optional(),
  words: z.enum(["thin", "medium", "long"]).optional(),
  slow: flag.optional(),
  noindex: flag.optional(),
  missingTitle: flag.optional(),
  missingDescription: flag.optional(),
  orphan: flag.optional(),
  /** The deepest bucket stands for "that deep and deeper". */
  depth: z.coerce.number().int().min(0).max(DEEP_PAGE_DEPTH).optional(),
  notInSitemap: flag.optional(),
});
