import { beforeEach, describe, expect, it, vi } from "vitest";

import * as targetPageService from "#server/services/performance/target-pages";

const mocks = vi.hoisted(() => ({
  authGetSession: vi.fn(),
  getFilters: vi.fn(),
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

function createHttpError(input: {
  data?: unknown;
  statusCode: number;
  statusMessage?: string;
}) {
  const error = new Error(input.statusMessage ?? String(input.statusCode));
  Object.assign(error, input);
  return error;
}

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
