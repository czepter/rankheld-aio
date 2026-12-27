import { beforeEach, describe, expect, it, vi } from "vitest";
import type { H3Event } from "h3";

const getQueryMock = vi.fn();
const getRouterParamsMock = vi.fn(() => ({ cuid: "proj-cuid" }));
const getSessionMock = vi.fn();
const requireProjectAccessMock = vi.fn();
const buildCompetitorBoardMock = vi.fn();
const getFiltersMock = vi.fn(() => ({
  country: "all",
  startDate: "2026-03-01",
  endDate: "2026-03-31",
  compare: "previous" as const,
  brand: "all" as const,
}));

vi.mock("h3", async (importOriginal) => {
  const actual = await importOriginal<typeof import("h3")>();
  return {
    ...actual,
    defineEventHandler: (fn: unknown) => fn,
    getQuery: getQueryMock,
    getRouterParams: getRouterParamsMock,
  };
});

vi.mock("#server/utils/auth", () => ({
  auth: {
    api: {
      getSession: getSessionMock,
    },
  },
}));

vi.mock("#server/services/projects/access", () => ({
  requireProjectAccess: requireProjectAccessMock,
}));

vi.mock("#server/utils/project-performance-filters", () => ({
  getProjectPerformanceRequestFilters: getFiltersMock,
}));

vi.mock("#server/services/serp/competitor-board", () => ({
  buildCompetitorBoard: buildCompetitorBoardMock,
}));

type RouteHandler = (event: H3Event) => Promise<unknown>;

const boardHandler = (await import("../board.get"))
  .default as unknown as RouteHandler;

const fakeEvent = { headers: new Headers() } as unknown as H3Event;

beforeEach(() => {
  vi.clearAllMocks();
  getSessionMock.mockResolvedValue({ user: { id: "user-1" } });
  requireProjectAccessMock.mockResolvedValue({
    id: 42,
    cuid: "proj-cuid",
    rootUrl: "https://own-site.de",
  });
  buildCompetitorBoardMock.mockResolvedValue({ ok: true });
});

describe("GET /api/projects/:cuid/competitors/board", () => {
  it("defaults includeMatrix to true when matrix query param is omitted", async () => {
    getQueryMock.mockReturnValue({});

    await boardHandler(fakeEvent);

    expect(buildCompetitorBoardMock).toHaveBeenCalledWith(
      42,
      "https://own-site.de",
      {
        startDate: "2026-03-01",
        endDate: "2026-03-31",
        compare: "previous",
      },
      { includeMatrix: true },
    );
  });

  it.each([
    ["0", false],
    ["false", false],
    ["1", true],
    ["true", true],
    [["0", "1"], false],
  ] as const)("maps ?matrix=%o to includeMatrix=%s", async (raw, expected) => {
    getQueryMock.mockReturnValue({ matrix: raw });

    await boardHandler(fakeEvent);

    expect(buildCompetitorBoardMock).toHaveBeenCalledWith(
      42,
      "https://own-site.de",
      {
        startDate: "2026-03-01",
        endDate: "2026-03-31",
        compare: "previous",
      },
      { includeMatrix: expected },
    );
  });
});
