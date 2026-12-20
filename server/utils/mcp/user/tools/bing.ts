import { z } from "zod";

import {
  getBingCrawl,
  getBingOverview,
  listBingCrawlIssues,
  listBingPages,
  listBingQueries,
} from "#server/services/bing/read";
import {
  previewBingSubmission,
  submitBingUrls,
} from "#server/services/bing/submit";
import { ServiceError } from "#server/services/errors";
import { bingSubmitRetryAfterSeconds } from "#server/utils/bing-rate-limit";
import type { UserToolDef } from "#server/utils/mcp/sdk/tool-wrapper";
import {
  normalizeProjectPerformanceRequestDateRange,
  type ProjectPerformanceRequestFilters,
} from "#server/utils/project-performance-filters";

import { userAuthFromCtx } from "../scope-guard";

const BING_MCP_MAX_URLS = 500;
const BING_MCP_MAX_LIST = 200;
const BING_MCP_MAX_ISSUES = 100;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");

/** Bing offers no country or brand split: the filters are fixed. */
const toFilters = (input: {
  start_date?: string;
  end_date?: string;
}): ProjectPerformanceRequestFilters => ({
  country: "all",
  compare: "previous",
  brand: "all",
  ...normalizeProjectPerformanceRequestDateRange({
    startDate: input.start_date,
    endDate: input.end_date,
  }),
});

const performanceInput = z.object({
  project_cuid: z.string().min(1),
  dimension: z.enum(["query", "page", "daily"]),
  start_date: isoDate.optional(),
  end_date: isoDate.optional(),
  limit: z.number().int().min(1).max(BING_MCP_MAX_LIST).optional(),
});

export const rankheldGetBingPerformanceDef: UserToolDef<
  z.infer<typeof performanceInput>
> = {
  name: "rankheld_get_bing_performance",
  description:
    'Bing Webmaster Tools search performance of a project. dimension "query" or "page" lists weekly rows (clicks, impressions, CTR, average position) summed over the whole Bing weeks inside the period; "daily" returns the overview with KPIs and the daily clicks and impressions series. Defaults to the last 28 days or so; start_date and end_date are YYYY-MM-DD. limit is at most 200. Bing positions are not comparable with Google positions. Answers {connected:false} when the project has no Bing site; a connection that needs reconnecting still returns stored data.',
  inputSchema: performanceInput,
  outputSchema: z.looseObject({}),
  destructive: false,
  annotations: { readOnlyHint: true },
  scope: "rankheld:project:read",
  access: { capability: "project.read", project: { param: "project_cuid" } },
  run: async ({ input, ctx }) => {
    const userId = userAuthFromCtx(ctx).userId;
    const filters = toFilters(input);
    if (input.dimension === "daily") {
      return getBingOverview(userId, input.project_cuid, filters);
    }
    const options = { limit: input.limit ?? 50, sort: "clicks" as const };
    return input.dimension === "query"
      ? listBingQueries(userId, input.project_cuid, filters, options)
      : listBingPages(userId, input.project_cuid, filters, options);
  },
};

const crawlInput = z.object({
  project_cuid: z.string().min(1),
  include_issues: z.boolean().optional(),
  limit: z.number().int().min(1).max(BING_MCP_MAX_ISSUES).optional(),
});

export const rankheldGetBingCrawlDef: UserToolDef<z.infer<typeof crawlInput>> =
  {
    name: "rankheld_get_bing_crawl",
    description:
      "Bing crawl and index state of a project: the latest crawl stats and their recent series, crawl issue counts per HTTP code with history, and the inbound link totals. Set include_issues to also get the newest crawl issue list (limit up to 100) with the issue flags decoded. Answers {connected:false} when the project has no Bing site.",
    inputSchema: crawlInput,
    outputSchema: z.looseObject({}),
    destructive: false,
    annotations: { readOnlyHint: true },
    scope: "rankheld:project:read",
    access: { capability: "project.read", project: { param: "project_cuid" } },
    run: async ({ input, ctx }) => {
      const userId = userAuthFromCtx(ctx).userId;
      const crawl = await getBingCrawl(
        userId,
        input.project_cuid,
        toFilters({}),
      );
      if (!input.include_issues || !crawl.connected) return crawl;
      const issues = await listBingCrawlIssues(userId, input.project_cuid, {
        limit: input.limit ?? BING_MCP_MAX_ISSUES,
      });
      return { ...crawl, issueList: issues.connected ? issues : null };
    },
  };

const submitInput = z.object({
  project_cuid: z.string().min(1),
  urls: z
    .array(z.string().trim().min(1).max(2048))
    .min(1)
    .max(BING_MCP_MAX_URLS),
  // `wrapTool` re-parses raw input through this schema before it looks for a
  // confirmToken; z.object strips unknown keys, so it must be declared.
  confirmToken: z.string().optional(),
});

type SubmitInput = z.infer<typeof submitInput>;

/** A refusal the agent can act on: not connected, reconnect, quota. */
function refusal(error: unknown) {
  if (error instanceof ServiceError && error.statusCode === 409) {
    return {
      status: "refused" as const,
      message: error.message,
      ...(error.data ?? {}),
    };
  }
  return null;
}

export const rankheldSubmitUrlsBingDef: UserToolDef<SubmitInput> = {
  name: "rankheld_submit_urls_bing",
  description:
    "Ask Bing to crawl and index URLs of a project through the Bing Webmaster URL submission (daily quota applies, up to 500 URLs per call). The project needs a connected Bing site with write permission. URLs of other hosts than the Bing site, invalid URLs and repeats are skipped and listed. The first call returns a preview with the accepted and skipped URLs and today's quota; confirm with the returned confirmToken. Different from IndexNow, which Rankheld sends separately.",
  inputSchema: submitInput,
  outputSchema: z.looseObject({}),
  destructive: true,
  annotations: {
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true,
  },
  scope: "rankheld:indexing:write",
  access: { capability: "project.write", project: { param: "project_cuid" } },
  dryRun: async ({ input, ctx }) => {
    try {
      return await previewBingSubmission(
        userAuthFromCtx(ctx).userId,
        input.project_cuid,
        { urls: input.urls },
      );
    } catch (error) {
      const refused = refusal(error);
      if (refused) return refused;
      throw error;
    }
  },
  run: async ({ input, ctx }) => {
    const userId = userAuthFromCtx(ctx).userId;
    const retryAfter = await bingSubmitRetryAfterSeconds(
      userId,
      input.project_cuid,
    );
    if (retryAfter !== null) {
      return {
        status: "rate_limited",
        message: "Too many submissions for this project, try again later",
        retryAfterSeconds: retryAfter,
      };
    }
    try {
      const result = await submitBingUrls(userId, input.project_cuid, {
        urls: input.urls,
        source: "mcp",
      });
      return { status: "submitted", ...result };
    } catch (error) {
      const refused = refusal(error);
      if (refused) return refused;
      throw error;
    }
  },
};
