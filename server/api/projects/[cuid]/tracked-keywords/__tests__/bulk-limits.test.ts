import { beforeEach, describe, expect, it, vi } from "vitest";
import type { H3Event } from "h3";
import { MAX_BULK_TRACKED_KEYWORD_IDS } from "~~/shared/utils/tracked-keyword-bulk";

const readBodyMock = vi.fn();
const getRouterParamsMock = vi.fn(() => ({ cuid: "proj-cuid" }));
const getSessionMock = vi.fn();
const requireProjectAccessMock = vi.fn();
const bulkUpdateTrackedKeywordsMock = vi.fn();
const bulkUpdateTrackedKeywordFetchFrequencyMock = vi.fn();

vi.mock("h3", async (importOriginal) => {
  const actual = await importOriginal<typeof import("h3")>();
  return {
    ...actual,
    defineEventHandler: (fn: unknown) => fn,
    getRouterParams: getRouterParamsMock,
    readBody: readBodyMock,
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

vi.mock("#server/services/spend/owner-amounts", () => ({
  hidingAmounts: <T>(_userId: string, fn: () => Promise<T>) => fn(),
}));

vi.mock("#server/services/serp/writes", () => ({
  MAX_BULK_TRACKED_KEYWORD_IDS,
  bulkUpdateTrackedKeywords: bulkUpdateTrackedKeywordsMock,
  bulkUpdateTrackedKeywordFetchFrequency:
    bulkUpdateTrackedKeywordFetchFrequencyMock,
}));

type RouteHandler = (
  event: H3Event,
) => Promise<{ ok: boolean; updated: number }>;

const bulkActiveHandler = (await import("../bulk-active.post"))
  .default as unknown as RouteHandler;
const bulkFrequencyHandler = (await import("../bulk-frequency.post"))
  .default as unknown as RouteHandler;
const bulkGroupHandler = (await import("../bulk-group.post"))
  .default as unknown as RouteHandler;
const bulkTargetPageHandler = (await import("../bulk-target-page.post"))
  .default as unknown as RouteHandler;

const fakeEvent = { headers: new Headers() } as unknown as H3Event;

function makeIds(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `kw-${i + 1}`);
}

const ROUTES = [
  {
    name: "POST /api/projects/:cuid/tracked-keywords/bulk-active",
    handler: bulkActiveHandler,
    extraBody: { active: true },
    mutationMock: bulkUpdateTrackedKeywordsMock,
    expectedArgs: (ids: string[]) => [42, ids, { active: true }],
  },
  {
    name: "POST /api/projects/:cuid/tracked-keywords/bulk-frequency",
    handler: bulkFrequencyHandler,
    extraBody: { fetchFrequency: "high" },
    mutationMock: bulkUpdateTrackedKeywordFetchFrequencyMock,
    expectedArgs: (ids: string[]) => [42, ids, "high"],
  },
  {
    name: "POST /api/projects/:cuid/tracked-keywords/bulk-group",
    handler: bulkGroupHandler,
    extraBody: { groupId: "grp-1" },
    mutationMock: bulkUpdateTrackedKeywordsMock,
    expectedArgs: (ids: string[]) => [42, ids, { groupId: "grp-1" }],
  },
  {
    name: "POST /api/projects/:cuid/tracked-keywords/bulk-target-page",
    handler: bulkTargetPageHandler,
    extraBody: { targetPageId: "page-1" },
    mutationMock: bulkUpdateTrackedKeywordsMock,
    expectedArgs: (ids: string[]) => [42, ids, { targetPageId: "page-1" }],
  },
] as const;

beforeEach(() => {
  vi.clearAllMocks();
  getSessionMock.mockResolvedValue({ user: { id: "user-1" } });
  requireProjectAccessMock.mockResolvedValue({ id: 42, cuid: "proj-cuid" });
  bulkUpdateTrackedKeywordsMock.mockImplementation(
    async (_projectId: number, ids: string[]) => ({ updated: ids.length }),
  );
  bulkUpdateTrackedKeywordFetchFrequencyMock.mockImplementation(
    async (_projectId: number, ids: string[]) => ({ updated: ids.length }),
  );
});

describe.each(ROUTES)("$name", ({ handler, extraBody, mutationMock, expectedArgs }) => {
  it(`accepts exactly ${MAX_BULK_TRACKED_KEYWORD_IDS} ids`, async () => {
    const ids = makeIds(MAX_BULK_TRACKED_KEYWORD_IDS);
    readBodyMock.mockResolvedValue({ ids, ...extraBody });

    const result = await handler(fakeEvent);

    expect(result).toEqual({ ok: true, updated: MAX_BULK_TRACKED_KEYWORD_IDS });
    expect(mutationMock).toHaveBeenCalledOnce();
    expect(mutationMock).toHaveBeenCalledWith(...expectedArgs(ids));
  });

  it(`rejects ${MAX_BULK_TRACKED_KEYWORD_IDS + 1} ids with 400 without mutating`, async () => {
    const ids = makeIds(MAX_BULK_TRACKED_KEYWORD_IDS + 1);
    readBodyMock.mockResolvedValue({ ids, ...extraBody });

    await expect(handler(fakeEvent)).rejects.toMatchObject({
      statusCode: 400,
    });
    expect(bulkUpdateTrackedKeywordsMock).not.toHaveBeenCalled();
    expect(bulkUpdateTrackedKeywordFetchFrequencyMock).not.toHaveBeenCalled();
  });
});
