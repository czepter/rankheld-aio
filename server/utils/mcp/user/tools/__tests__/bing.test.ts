import { beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceError } from "#server/services/errors";
import type { ToolRunContext } from "#server/utils/mcp/sdk/tool-wrapper";

import {
  rankheldGetBingCrawlDef,
  rankheldGetBingPerformanceDef,
  rankheldSubmitUrlsBingDef,
} from "../bing";

const mocks = vi.hoisted(() => ({
  retryAfter: vi.fn(),
  submit: vi.fn(),
  preview: vi.fn(),
  overview: vi.fn(),
  queries: vi.fn(),
  pages: vi.fn(),
  crawl: vi.fn(),
  issues: vi.fn(),
}));
vi.mock("#server/utils/bing-rate-limit", () => ({
  bingSubmitRetryAfterSeconds: mocks.retryAfter,
}));
vi.mock("#server/services/bing/submit", () => ({
  submitBingUrls: mocks.submit,
  previewBingSubmission: mocks.preview,
}));
vi.mock("#server/services/bing/read", () => ({
  getBingOverview: mocks.overview,
  listBingQueries: mocks.queries,
  listBingPages: mocks.pages,
  getBingCrawl: mocks.crawl,
  listBingCrawlIssues: mocks.issues,
}));

const ctx = {
  principal: {
    kind: "user",
    userId: "u1",
    clientId: "c1",
    scopes: ["rankheld:indexing:write", "rankheld:project:read"],
    projectCuids: ["p1"],
  },
} as unknown as ToolRunContext;

const submitInput = { project_cuid: "p1", urls: ["https://example.com/a"] };
const runSubmit = () =>
  rankheldSubmitUrlsBingDef.run({ input: submitInput, ctx } as never);

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
});

describe("rankheld_submit_urls_bing", () => {
  it("is destructive, open world and not idempotent", () => {
    expect(rankheldSubmitUrlsBingDef.destructive).toBe(true);
    expect(rankheldSubmitUrlsBingDef.annotations).toMatchObject({
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    });
  });

  it("caps a call at 500 URLs", () => {
    const urls = Array.from({ length: 501 }, (_, i) => `https://e.com/${i}`);
    expect(
      rankheldSubmitUrlsBingDef.inputSchema.safeParse({
        project_cuid: "p1",
        urls,
      }).success,
    ).toBe(false);
  });

  it("sends with source mcp after the rate limit check", async () => {
    mocks.retryAfter.mockResolvedValue(null);
    mocks.submit.mockResolvedValue({ sent: 1 });

    expect(await runSubmit()).toMatchObject({ status: "submitted", sent: 1 });
    expect(mocks.retryAfter).toHaveBeenCalledWith("u1", "p1");
    expect(mocks.submit).toHaveBeenCalledWith("u1", "p1", {
      urls: submitInput.urls,
      source: "mcp",
    });
  });

  it("answers rate_limited and sends nothing over the allowance", async () => {
    mocks.retryAfter.mockResolvedValue(120);

    expect(await runSubmit()).toMatchObject({
      status: "rate_limited",
      retryAfterSeconds: 120,
    });
    expect(mocks.submit).not.toHaveBeenCalled();
  });

  it("turns a 409 into a refusal with its data", async () => {
    mocks.retryAfter.mockResolvedValue(null);
    mocks.submit.mockRejectedValue(
      new ServiceError(409, "Quota too low", {
        code: "bing_quota_exceeded",
        remaining: 2,
      }),
    );

    expect(await runSubmit()).toMatchObject({
      status: "refused",
      message: "Quota too low",
      remaining: 2,
    });
  });

  it("raises other errors", async () => {
    mocks.retryAfter.mockResolvedValue(null);
    mocks.submit.mockRejectedValue(new ServiceError(404, "Project not found"));

    await expect(runSubmit()).rejects.toThrow("Project not found");
  });

  it("previews without sending, and a 409 preview is a refusal", async () => {
    mocks.preview.mockResolvedValueOnce({ accepted: ["x"] });
    expect(
      await rankheldSubmitUrlsBingDef.dryRun!({
        input: submitInput,
        ctx,
      } as never),
    ).toEqual({ accepted: ["x"] });

    mocks.preview.mockRejectedValueOnce(
      new ServiceError(409, "Not connected", { code: "bing_not_connected" }),
    );
    expect(
      await rankheldSubmitUrlsBingDef.dryRun!({
        input: submitInput,
        ctx,
      } as never),
    ).toMatchObject({ status: "refused", message: "Not connected" });
    expect(mocks.submit).not.toHaveBeenCalled();
  });
});

describe("rankheld_get_bing_performance", () => {
  it("is read only and routes each dimension to its read", async () => {
    expect(rankheldGetBingPerformanceDef.destructive).toBe(false);
    mocks.overview.mockResolvedValue({ connected: false });
    mocks.queries.mockResolvedValue({ connected: false });
    mocks.pages.mockResolvedValue({ connected: false });
    const run = (dimension: string) =>
      rankheldGetBingPerformanceDef.run({
        input: {
          project_cuid: "p1",
          dimension,
          start_date: "2026-01-01",
          end_date: "2026-01-31",
          limit: 20,
        },
        ctx,
      } as never);

    await run("daily");
    await run("query");
    await run("page");

    expect(mocks.overview).toHaveBeenCalledWith(
      "u1",
      "p1",
      expect.objectContaining({
        startDate: "2026-01-01",
        endDate: "2026-01-31",
        country: "all",
      }),
    );
    expect(mocks.queries).toHaveBeenCalledWith(
      "u1",
      "p1",
      expect.anything(),
      expect.objectContaining({ limit: 20 }),
    );
    expect(mocks.pages).toHaveBeenCalledTimes(1);
  });

  it("rejects a limit over 200", () => {
    expect(
      rankheldGetBingPerformanceDef.inputSchema.safeParse({
        project_cuid: "p1",
        dimension: "query",
        limit: 201,
      }).success,
    ).toBe(false);
  });
});

describe("rankheld_get_bing_crawl", () => {
  const run = (include_issues?: boolean) =>
    rankheldGetBingCrawlDef.run({
      input: { project_cuid: "p1", include_issues },
      ctx,
    } as never);

  it("returns the crawl without issues by default", async () => {
    mocks.crawl.mockResolvedValue({ connected: true });
    expect(await run()).toEqual({ connected: true });
    expect(mocks.issues).not.toHaveBeenCalled();
  });

  it("adds the issue list on request, at most 100", async () => {
    mocks.crawl.mockResolvedValue({ connected: true });
    mocks.issues.mockResolvedValue({ connected: true, issues: [] });
    expect(await run(true)).toMatchObject({
      connected: true,
      issueList: { issues: [] },
    });
    expect(mocks.issues).toHaveBeenCalledWith("u1", "p1", { limit: 100 });
  });

  it("skips the issue list without a Bing site", async () => {
    mocks.crawl.mockResolvedValue({ connected: false });
    expect(await run(true)).toEqual({ connected: false });
    expect(mocks.issues).not.toHaveBeenCalled();
  });
});
