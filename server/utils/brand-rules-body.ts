import { z } from "zod";

import { MAX_BRAND_TERM_LENGTH } from "~~/shared/utils/brand-match";

/**
 * Body of the brand rule routes. The array bound here only stops abusive
 * payloads; the rule limit and the per-term checks live in the service, which
 * names the limit in its message.
 */
export const brandRulesBodySchema = z
  .object({
    rules: z
      .array(
        z
          .object({
            effect: z.enum(["brand", "not_brand"]),
            mode: z.enum(["contains", "exact", "starts_with"]),
            term: z.string().max(MAX_BRAND_TERM_LENGTH * 4),
          })
          .strict(),
      )
      .max(200),
  })
  .strict();
