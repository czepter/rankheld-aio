import { z } from "zod";

import { paidConsentFields } from "./cost-estimate";

function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

const urlField = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .refine(isHttpUrl, "Invalid URL");

export const createPageComparisonBodySchema = z
  .object({
    ownUrl: urlField,
    rivalUrls: z.array(urlField).min(1).max(2),
  })
  .strict();

export const pageComparisonListQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(50).default(20),
    before: z.string().min(1).max(40).optional(),
  })
  .strict();

export const pageComparisonGetQuerySchema = z
  .object({ terms: z.enum(["all"]).optional() })
  .strict();

export const pageComparisonBacklinksEstimateBodySchema = z
  .object({
    slots: z.array(z.number().int().min(0).max(2)).min(1).max(3).optional(),
    refresh: z.boolean().optional(),
  })
  .strict();

export const pageComparisonBacklinksBodySchema =
  pageComparisonBacklinksEstimateBodySchema
    .extend({ ...paidConsentFields })
    .strict();
