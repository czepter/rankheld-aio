import { z } from "zod";

import { paidConsentFields } from "~~/shared/utils/cost-estimate";

/** The largest value of a Postgres integer: a location code above it is a 400, not a 500. */
const MAX_LOCATION_CODE = 2_147_483_647;

export const paaLookupFields = {
  keyword: z.string().trim().min(1).max(200),
  locationCode: z.number().int().positive().max(MAX_LOCATION_CODE).optional(),
  languageCode: z.string().max(12).optional(),
  device: z.enum(["desktop", "mobile"]).optional(),
  /** Questions opened: 0 to 4, what Google allows. */
  clickDepth: z.number().int().min(0).max(4),
};

export const paaLookupEstimateBodySchema = z.object(paaLookupFields).strict();

export const paaLookupBodySchema = z
  .object({ ...paaLookupFields, ...paidConsentFields })
  .strict();
