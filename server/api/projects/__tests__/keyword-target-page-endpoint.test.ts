import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as targetPageService from "#server/services/performance/target-pages";
import * as targetPageUtils from "#server/utils/project-keyword-target-pages";
import { UNASSIGNED_KEYWORD_NORMALIZED_QUERY } from "~~/shared/utils/project-unassigned-keyword";

const mocks = vi.hoisted(() => ({
  db: {
    select: vi.fn(),
    update: vi.fn(),
  },
  authGetSession: vi.fn(),
  getFilters: vi.fn(),
}));

const repoRoot = resolve(import.meta.dirname, "../../../..");

function readRepoFile(path: string) {
  return readFileSync(resolve(repoRoot, path), "utf8");
}

vi.mock("#server/db", () => ({
  db: mocks.db,
}));

vi.mock("#server/utils/auth", () => ({
  auth: {
    api: {
      getSession: mocks.authGetSession,
    },
  },
}));

vi.mock("#server/utils/project-performance-filters", async (importActual) => ({
  ...((await importActual()) as object),
  getProjectPerformanceRequestFilters: mocks.getFilters,
}));

type QueryBuilder = {
  from: ReturnType<typeof vi.fn>;
  where: ReturnType<typeof vi.fn>;
  limit: ReturnType<typeof vi.fn>;
  groupBy: ReturnType<typeof vi.fn>;
  then: Promise<unknown>["then"];
  catch: Promise<unknown>["catch"];
  finally: Promise<unknown>["finally"];
};

function queryBuilderFor(result: unknown): QueryBuilder {
  const promise = Promise.resolve(result);
  const builder = {
    from: vi.fn(() => builder),
    where: vi.fn(() => builder),
    limit: vi.fn(() => builder),
    groupBy: vi.fn(() => builder),
    then: promise.then.bind(promise),
    catch: promise.catch.bind(promise),
    finally: promise.finally.bind(promise),
  };

  return builder;
}

function setSelectResults(results: unknown[]) {
  mocks.db.select.mockImplementation(() => queryBuilderFor(results.shift()));
}

function setUpdateResult(result: unknown) {
  const returning = vi.fn(() => Promise.resolve(result));
  const builder = {
    set: vi.fn(() => builder),
    where: vi.fn(() => builder),
    returning,
  };
  mocks.db.update.mockReturnValue(builder);

  return builder;
}

function createHttpError(input: {
  data?: unknown;
  statusCode: number;
  statusMessage?: string;
}) {
  const error = new Error(input.statusMessage ?? String(input.statusCode));
  Object.assign(error, input);
  return error;
}

const keywordRow = {
  id: 10,
  cuid: "keyword_cuid",
  projectId: 1,
  query: "Search Term",
  normalizedQuery: "search term",
  firstSeenDate: "2026-01-01",
  lastSeenDate: "2026-01-31",
  targetPageId: null,
  targetPageUrl: null,
};

async function loadEndpointHandler() {
  vi.stubGlobal("defineEventHandler", (handler: unknown) => handler);
  vi.stubGlobal("createError", createHttpError);
  vi.stubGlobal(
    "getRouterParams",
    (event: { params: Record<string, string> }) => event.params,
  );
  vi.stubGlobal(
    "readValidatedBody",
    async (event: { body: unknown }, validate: (body: unknown) => unknown) =>
      validate(event.body),
  );

  const endpoint = await import("../[cuid]/queries/[query]/target-page.patch");
  return endpoint.default as (event: unknown) => Promise<unknown>;
}

async function loadDeleteEndpointHandler() {
  vi.stubGlobal("defineEventHandler", (handler: unknown) => handler);
  vi.stubGlobal("createError", createHttpError);
  vi.stubGlobal(
    "getRouterParams",
    (event: { params: Record<string, string> }) => event.params,
  );

  const endpoint = await import("../[cuid]/queries/[query]/target-page.delete");
  return endpoint.default as (event: unknown) => Promise<unknown>;
}

describe("setKeywordQueryTargetPageForUser", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("createError", createHttpError);
  });

  it("rejects synthetic unassigned keyword assignment with statusCode 400", async () => {
    setSelectResults([
      [{ id: 1 }],
      [
        {
          ...keywordRow,
          query: "Nicht zugeordnet",
          normalizedQuery: UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
        },
      ],
    ]);
    setUpdateResult([]);

    await expect(
      targetPageUtils.setKeywordQueryTargetPageForUser({
        userId: "user_1",
        projectCuid: "project_cuid",
        keywordQueryCuidOrText: "keyword_cuid",
        targetPageCuid: "page_cuid",
        filters: { startDate: "2026-01-01", endDate: "2026-01-31" },
      }),
    ).rejects.toMatchObject({
      statusCode: 400,
      statusMessage: "Synthetic unassigned keywords cannot have target pages",
    });
    expect(mocks.db.update).not.toHaveBeenCalled();
  });

  it("returns ok when the ranking row page id matches the selected target page despite a URL variant", async () => {
    setSelectResults([
      [{ id: 1 }],
      [keywordRow],
      [
        {
          id: 42,
          cuid: "page_cuid",
          url: "https://example.com/canonical/",
        },
      ],
      [{ id: 7 }],
      [
        {
          pageId: 42,
          pageUrl: "https://example.com/url-variant/",
          clicks: "3",
          impressions: "10",
          position: "2.5",
        },
      ],
    ]);
    setUpdateResult([{ ...keywordRow, targetPageId: 42, targetPageUrl: null }]);

    const result = await targetPageUtils.setKeywordQueryTargetPageForUser({
      userId: "user_1",
      projectCuid: "project_cuid",
      keywordQueryCuidOrText: "keyword_cuid",
      targetPageCuid: "page_cuid",
      filters: { startDate: "2026-01-01", endDate: "2026-01-31" },
    });

    expect(result.targetStatus).toBe("ok");
  });

  it("falls back to a normalized query lookup when the route value is not a keyword CUID", async () => {
    setSelectResults([
      [{ id: 1 }],
      [],
      [keywordRow],
      [
        {
          id: 42,
          cuid: "page_cuid",
          url: "https://example.com/canonical/",
        },
      ],
      [],
    ]);
    setUpdateResult([{ ...keywordRow, targetPageId: 42, targetPageUrl: null }]);

    const result = await targetPageUtils.setKeywordQueryTargetPageForUser({
      userId: "user_1",
      projectCuid: "project_cuid",
      keywordQueryCuidOrText: "Search%20Term",
      targetPageCuid: "page_cuid",
      filters: { startDate: "2026-01-01", endDate: "2026-01-31" },
    });

    expect(result.keywordQuery.id).toBe("keyword_cuid");
    expect(mocks.db.select).toHaveBeenCalledTimes(5);
  });

  it("clears an existing target page and returns unset status", async () => {
    setSelectResults([
      [{ id: 1 }],
      [{ ...keywordRow, targetPageId: 42, targetPageUrl: null }],
    ]);
    const updateBuilder = setUpdateResult([
      { ...keywordRow, targetPageId: null, targetPageUrl: null },
    ]);

    const result = await targetPageUtils.clearKeywordQueryTargetPageForUser({
      userId: "user_1",
      projectCuid: "project_cuid",
      keywordQueryCuidOrText: "keyword_cuid",
    });

    expect(updateBuilder.set).toHaveBeenCalledWith({
      targetPageId: null,
      targetPageUrl: null,
      updatedAt: expect.any(Date),
    });
    expect(result).toEqual({
      keywordQuery: {
        id: "keyword_cuid",
        firstSeenDate: "2026-01-01",
        lastSeenDate: "2026-01-31",
        targetPage: null,
      },
      targetPage: null,
      targetStatus: "unset",
    });
  });

  it("rejects synthetic unassigned keyword clearing with statusCode 400", async () => {
    setSelectResults([
      [{ id: 1 }],
      [
        {
          ...keywordRow,
          query: "Nicht zugeordnet",
          normalizedQuery: UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
        },
      ],
    ]);
    setUpdateResult([]);

    await expect(
      targetPageUtils.clearKeywordQueryTargetPageForUser({
        userId: "user_1",
        projectCuid: "project_cuid",
        keywordQueryCuidOrText: "keyword_cuid",
      }),
    ).rejects.toMatchObject({
      statusCode: 400,
      statusMessage: "Synthetic unassigned keywords cannot have target pages",
    });
    expect(mocks.db.update).not.toHaveBeenCalled();
  });

  it("uses targeted keyword-query lookups instead of loading every project query", () => {
    const source = readRepoFile("server/utils/project-keyword-target-pages.ts");

    expect(source).toContain("eq(keywordQueries.cuid, keywordQueryCuidOrText)");
    expect(source).toContain(
      "eq(keywordQueries.normalizedQuery, normalizedQuery)",
    );
    expect(source).toContain(".limit(1)");
    expect(source).not.toContain(
      ".where(eq(keywordQueries.projectId, project.id));",
    );
  });

  it("uses zero-impression-safe weighted position SQL for ranking rows", () => {
    const source = readRepoFile("server/utils/project-keyword-target-pages.ts");

    expect(source).toContain(
      "CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END",
    );
    expect(source).toContain("* 1.0 / NULLIF");
    expect(source).not.toContain(
      "NULLIF(SUM(${gscDailyQueryPage.impressions}), 0)",
    );
  });
});

describe("keyword target page PATCH endpoint", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("requires an authenticated user", async () => {
    mocks.authGetSession.mockResolvedValue(null);
    const helper = vi.spyOn(
      targetPageService,
      "setKeywordQueryTargetPageForUser",
    );
    const handler = await loadEndpointHandler();

    await expect(
      handler({
        headers: new Headers(),
        params: { cuid: "project_cuid", query: "keyword_cuid" },
        body: { targetPageCuid: "page_cuid" },
      }),
    ).rejects.toMatchObject({ statusCode: 401 });
    expect(helper).not.toHaveBeenCalled();
  });

  it("calls the service with route params, body target page, and filters", async () => {
    mocks.authGetSession.mockResolvedValue({ user: { id: "user_1" } });
    mocks.getFilters.mockReturnValue({
      startDate: "2026-01-01",
      endDate: "2026-01-31",
      country: "deu",
      compare: "previous",
    });
    const helperResult = {
      keywordQuery: {
        id: "keyword_cuid",
        firstSeenDate: "2026-01-01",
        lastSeenDate: "2026-01-31",
        targetPage: {
          id: "page_cuid",
          url: "https://example.com/page/",
        },
      },
      targetPage: {
        id: "page_cuid",
        url: "https://example.com/page/",
      },
      targetStatus: "ok" as const,
    };
    const helper = vi
      .spyOn(targetPageService, "setKeywordQueryTargetPageForUser")
      .mockResolvedValue(helperResult);
    const handler = await loadEndpointHandler();

    const response = await handler({
      headers: new Headers(),
      params: { cuid: "project_cuid", query: "keyword_cuid" },
      body: { targetPageCuid: "page_cuid" },
    });

    expect(helper).toHaveBeenCalledWith(
      "user_1",
      "project_cuid",
      "keyword_cuid",
      "page_cuid",
      {
        filters: {
          startDate: "2026-01-01",
          endDate: "2026-01-31",
          country: "deu",
          compare: "previous",
        },
      },
    );
    expect(response).toEqual({
      ...helperResult,
      filters: {
        startDate: "2026-01-01",
        endDate: "2026-01-31",
        country: "deu",
      },
    });
  });
});

describe("keyword target page DELETE endpoint", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("requires an authenticated user", async () => {
    mocks.authGetSession.mockResolvedValue(null);
    const helper = vi.spyOn(
      targetPageService,
      "clearKeywordQueryTargetPageForUser",
    );
    const handler = await loadDeleteEndpointHandler();

    await expect(
      handler({
        headers: new Headers(),
        params: { cuid: "project_cuid", query: "keyword_cuid" },
      }),
    ).rejects.toMatchObject({ statusCode: 401 });
    expect(helper).not.toHaveBeenCalled();
  });

  it("calls the clear service with route params", async () => {
    mocks.authGetSession.mockResolvedValue({ user: { id: "user_1" } });
    const helperResult = {
      keywordQuery: {
        id: "keyword_cuid",
        firstSeenDate: "2026-01-01",
        lastSeenDate: "2026-01-31",
        targetPage: null,
      },
      targetPage: null,
      targetStatus: "unset" as const,
    };
    const helper = vi
      .spyOn(targetPageService, "clearKeywordQueryTargetPageForUser")
      .mockResolvedValue(helperResult);
    const handler = await loadDeleteEndpointHandler();

    const response = await handler({
      headers: new Headers(),
      params: { cuid: "project_cuid", query: "keyword_cuid" },
    });

    expect(helper).toHaveBeenCalledWith(
      "user_1",
      "project_cuid",
      "keyword_cuid",
    );
    expect(response).toEqual(helperResult);
  });
});
