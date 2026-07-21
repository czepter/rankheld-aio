import { beforeEach, describe, expect, it, vi } from "vitest";

const requireAdminMock = vi.fn(async () => undefined);

const innerJoinMock = vi.fn();
const whereSelectMock = vi.fn();
const fromMock = vi.fn();
const selectMock = vi.fn();

const setMock = vi.fn();
const whereUpdateMock = vi.fn();
const returningMock = vi.fn();
const updateMock = vi.fn();
const recomputeSerpKeywordFrequencyMock = vi.fn(async () => undefined);

vi.mock("~~/server/utils/require-admin", () => ({
  requireAdmin: requireAdminMock,
}));

vi.mock("~~/server/utils/serp-keywords", () => ({
  recomputeSerpKeywordFrequency: recomputeSerpKeywordFrequencyMock,
}));

vi.mock("~~/server/db", () => ({
  db: {
    select: selectMock,
    update: updateMock,
  },
}));

vi.mock("~~/server/db/schema.postgres", () => ({
  projects: { id: "projects.id", rootUrl: "projects.rootUrl" },
  trackedKeywords: {
    id: "trackedKeywords.id",
    cuid: "trackedKeywords.cuid",
    projectId: "trackedKeywords.projectId",
    serpKeywordId: "trackedKeywords.serpKeywordId",
    keyword: "trackedKeywords.keyword",
    active: "trackedKeywords.active",
  },
}));

vi.mock("drizzle-orm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("drizzle-orm")>();
  return {
    ...actual,
    eq: vi.fn((column, value) => ({ eq: [column, value] })),
  };
});

describe("GET /api/admin/dataforseo/tracked-keywords", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("defineEventHandler", (handler: unknown) => handler);
    vi.stubGlobal(
      "createError",
      (options: unknown) => new Error(JSON.stringify(options)),
    );

    whereSelectMock.mockResolvedValue([
      {
        id: 5,
        cuid: "ck_5",
        projectId: 1,
        projectName: "example.com",
        keyword: "buy shoes",
        active: true,
      },
    ]);
    innerJoinMock.mockReturnValue({ where: whereSelectMock });
    fromMock.mockReturnValue({ innerJoin: innerJoinMock });
    selectMock.mockReturnValue({ from: fromMock });
  });

  it("requires admin, requires serpKeywordId, and returns joined rows", async () => {
    vi.stubGlobal("getQuery", () => ({ serpKeywordId: "42" }));

    const handler = (await import("../dataforseo/tracked-keywords.get"))
      .default;

    const result = await handler({
      headers: new Headers(),
      node: {
        req: { url: "/api/admin/dataforseo/tracked-keywords?serpKeywordId=42" },
      },
    } as never);

    expect(requireAdminMock).toHaveBeenCalledTimes(1);
    expect(fromMock).toHaveBeenCalledTimes(1);
    expect(innerJoinMock).toHaveBeenCalledTimes(1);
    expect(whereSelectMock).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      trackedKeywords: [
        {
          id: 5,
          cuid: "ck_5",
          projectId: 1,
          projectName: "example.com",
          keyword: "buy shoes",
          active: true,
        },
      ],
    });
  });

  it("throws a 400 error when serpKeywordId is missing", async () => {
    vi.stubGlobal("getQuery", () => ({}));

    const handler = (await import("../dataforseo/tracked-keywords.get"))
      .default;

    await expect(
      handler({
        headers: new Headers(),
        node: { req: { url: "/api/admin/dataforseo/tracked-keywords" } },
      } as never),
    ).rejects.toThrow();
  });

  it("throws a 400 error when serpKeywordId is not a finite number", async () => {
    vi.stubGlobal("getQuery", () => ({ serpKeywordId: "abc" }));

    const handler = (await import("../dataforseo/tracked-keywords.get"))
      .default;

    await expect(
      handler({
        headers: new Headers(),
        node: {
          req: {
            url: "/api/admin/dataforseo/tracked-keywords?serpKeywordId=abc",
          },
        },
      } as never),
    ).rejects.toThrow();
  });
});

describe("PATCH /api/admin/dataforseo/tracked-keywords/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("defineEventHandler", (handler: unknown) => handler);
    vi.stubGlobal(
      "createError",
      (options: unknown) => new Error(JSON.stringify(options)),
    );

    returningMock.mockResolvedValue([{ id: 5, serpKeywordId: 42 }]);
    whereUpdateMock.mockReturnValue({ returning: returningMock });
    setMock.mockReturnValue({ where: whereUpdateMock });
    updateMock.mockReturnValue({ set: setMock });
  });

  it("requires admin and toggles active", async () => {
    vi.stubGlobal("getRouterParam", () => "5");
    vi.stubGlobal("readBody", async () => ({ active: false }));

    const handler = (
      await import("../dataforseo/tracked-keywords/[id].patch")
    ).default;

    const result = await handler({
      headers: new Headers(),
      node: {
        req: { url: "/api/admin/dataforseo/tracked-keywords/5" },
      },
    } as never);

    expect(requireAdminMock).toHaveBeenCalledTimes(1);
    expect(setMock).toHaveBeenCalledWith({ active: false });
    expect(whereUpdateMock).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ ok: true });
  });

  it("recomputes the unit's resolved fetch frequency after toggling active", async () => {
    vi.stubGlobal("getRouterParam", () => "5");
    vi.stubGlobal("readBody", async () => ({ active: false }));

    const handler = (
      await import("../dataforseo/tracked-keywords/[id].patch")
    ).default;

    await handler({
      headers: new Headers(),
      node: {
        req: { url: "/api/admin/dataforseo/tracked-keywords/5" },
      },
    } as never);

    expect(recomputeSerpKeywordFrequencyMock).toHaveBeenCalledTimes(1);
    expect(recomputeSerpKeywordFrequencyMock).toHaveBeenCalledWith(42);
  });

  it("throws a 400 error when id is not a finite number", async () => {
    vi.stubGlobal("getRouterParam", () => "not-a-number");
    vi.stubGlobal("readBody", async () => ({ active: true }));

    const handler = (
      await import("../dataforseo/tracked-keywords/[id].patch")
    ).default;

    await expect(
      handler({
        headers: new Headers(),
        node: {
          req: {
            url: "/api/admin/dataforseo/tracked-keywords/not-a-number",
          },
        },
      } as never),
    ).rejects.toThrow();
  });

  it("throws a 400 error when active is not boolean", async () => {
    vi.stubGlobal("getRouterParam", () => "5");
    vi.stubGlobal("readBody", async () => ({ active: "yes" }));

    const handler = (
      await import("../dataforseo/tracked-keywords/[id].patch")
    ).default;

    await expect(
      handler({
        headers: new Headers(),
        node: {
          req: { url: "/api/admin/dataforseo/tracked-keywords/5" },
        },
      } as never),
    ).rejects.toThrow();
  });

  it("throws a 404 error when no row is updated", async () => {
    returningMock.mockResolvedValue([]);
    vi.stubGlobal("getRouterParam", () => "999");
    vi.stubGlobal("readBody", async () => ({ active: true }));

    const handler = (
      await import("../dataforseo/tracked-keywords/[id].patch")
    ).default;

    await expect(
      handler({
        headers: new Headers(),
        node: {
          req: { url: "/api/admin/dataforseo/tracked-keywords/999" },
        },
      } as never),
    ).rejects.toThrow();
  });
});
