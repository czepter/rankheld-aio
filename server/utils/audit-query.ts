import { z } from "zod";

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
});
