import { z } from "zod";

import { BING_LIST_MAX_LIMIT } from "#server/services/bing/read";

const httpUrl = z
  .string()
  .trim()
  .url()
  .max(2048)
  .refine((value) => /^https?:\/\//i.test(value), "http or https only");

const sortKeys = ["clicks", "impressions", "ctr", "position", "label"] as const;

/** Query parameters of the Bing list routes (queries and pages). */
export const bingListQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
  sort: z.enum(sortKeys).optional(),
  direction: z.enum(["asc", "desc"]).optional(),
  limit: z.coerce.number().int().min(1).max(BING_LIST_MAX_LIMIT).optional(),
  offset: z.coerce.number().int().min(0).max(100_000).optional(),
});

export const bingPagedQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(BING_LIST_MAX_LIMIT).optional(),
  offset: z.coerce.number().int().min(0).max(100_000).optional(),
});

export const bingCrawlIssuesQuerySchema = bingPagedQuerySchema.extend({
  flag: z.coerce
    .number()
    .int()
    .min(1)
    .max(2 ** 30)
    .optional(),
});

export const bingLinkCountsQuerySchema = bingPagedQuerySchema.extend({
  search: z.string().trim().max(200).optional(),
});

export const bingDetailQuerySchema = z.object({
  query: z.string().trim().min(1).max(500),
});

export const bingPageDetailQuerySchema = z.object({
  url: httpUrl,
});

export const bingUrlLinksQuerySchema = z.object({
  url: httpUrl,
  page: z.coerce.number().int().min(0).max(1000).optional(),
});

export const bingGroupsQuerySchema = z.object({
  kind: z.enum(["query", "page"]).default("query"),
  groupId: z.string().trim().min(1).max(100).optional(),
});
