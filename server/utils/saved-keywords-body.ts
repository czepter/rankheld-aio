import { z } from "zod";

import { domainKeywordsBodySchema } from "#server/utils/domain-research-body";
import { paidConsentFields } from "~~/shared/utils/cost-estimate";
import {
  MAX_ID,
  MAX_SAVED_KEYWORD_LENGTH,
  MAX_TAG_NAME_LENGTH,
  TAG_COLOR_COUNT,
} from "~~/shared/utils/saved-keywords";

/**
 * Request bodies of the saved keyword routes. Shape only: the services own
 * the rules (2,000 per request, limits, tag caps), so every adapter answers
 * the same way.
 */

/** A tag in a request: an existing id or a name. */
export const tagInputSchema = z.union([
  z.number().int().positive().max(MAX_ID),
  z.string().min(1).max(MAX_TAG_NAME_LENGTH * 2),
]);

const tagList = z.array(tagInputSchema).max(50);

const keywordText = z.string().min(1).max(MAX_SAVED_KEYWORD_LENGTH * 2);
const locationCode = z.number().int().positive().max(MAX_ID);
const languageCode = z.string().min(2).max(12);

const searchCuid = z.string().min(1).max(64);

const saveFrom = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("research"),
      searchCuid,
      seed: z.string().min(1).max(200),
    })
    .strict(),
  domainKeywordsBodySchema
    .omit({ maxCostUsd: true, confirmed: true, page: true })
    .extend({
      kind: z.literal("domain"),
      pages: z.array(z.number().int().positive()).min(1).max(250),
    })
    .strict(),
  z.object({ kind: z.literal("competitor"), searchCuid }).strict(),
]);

export const saveKeywordsBodySchema = z.union([
  z
    .object({
      from: saveFrom,
      keywords: z.array(keywordText).max(5000),
      tags: tagList.optional(),
    })
    .strict(),
  z
    .object({
      items: z
        .array(
          z
            .object({ keyword: keywordText, locationCode, languageCode })
            .strict(),
        )
        .max(5000),
      tags: tagList.optional(),
    })
    .strict(),
]);

const idList = z.array(z.number().int().positive().max(MAX_ID)).max(5000);

export const bulkTagsBodySchema = z
  .object({
    ids: idList,
    add: tagList.optional(),
    remove: tagList.optional(),
  })
  .strict();

export const bulkDeleteBodySchema = z.object({ ids: idList }).strict();

const importFields = {
  text: z.string().max(2 * 1024 * 1024),
  format: z.enum(["lines", "csv"]).optional(),
  locationCode: locationCode.optional(),
  languageCode: languageCode.optional(),
  tag: tagInputSchema.optional(),
};

export const importPreviewBodySchema = z.object(importFields).strict();

export const importBodySchema = z
  .object({
    ...importFields,
    fetchMetrics: z.boolean().optional(),
    ...paidConsentFields,
  })
  .strict();

export const exportBodySchema = z
  .object({
    format: z.enum(["csv", "tsv"]),
    locale: z.enum(["de", "en"]),
    /** The list's query string as an object, without pagination. */
    query: z.record(z.string(), z.unknown()).optional(),
    ids: idList.optional(),
  })
  .strict();

export const tagCreateBodySchema = z
  .object({
    name: z.string().min(1).max(MAX_TAG_NAME_LENGTH * 2),
    color: z.number().int().min(1).max(TAG_COLOR_COUNT).optional(),
  })
  .strict();

export const tagPatchBodySchema = z
  .object({
    name: z.string().min(1).max(MAX_TAG_NAME_LENGTH * 2).optional(),
    color: z.number().int().min(1).max(TAG_COLOR_COUNT).optional(),
  })
  .strict();

export const refreshBodySchema = z
  .object({
    target: z.enum(["saved", "tracked"]),
    scope: z.enum(["selection", "all"]),
    ids: idList.optional(),
  })
  .strict();

export const refreshRunBodySchema = refreshBodySchema.extend({
  ...paidConsentFields,
});
