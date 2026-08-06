import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { extractFnBody } from "#server/test/source-scope";

function read(rel: string) {
  return readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
}

// Sub-project 4 moved SERP/tracked-competitor queries out of these adapters
// and into server/services/serp/competitors.ts (business logic) and
// server/repositories/tracked-competitor.repo.ts (Drizzle/SQL). The adapters
// now only resolve ownership and delegate; assertions below are repointed at
// the file that now owns each guarantee, and every adapter gets a
// `not.toContain("#server/db")` so a raw-load regression still fails it.

describe("competitors endpoints", () => {
  it("GET / lists tracked competitors with derived metrics", () => {
    const src = read("../[cuid]/competitors/index.get.ts");
    expect(src).toContain("requireOwnedProject");
    expect(src).toContain("listCompetitorsWithSummary");
    expect(src).not.toContain("#server/db");

    // `summarizeCompetitor` (the derived-metrics computation) now lives in
    // the service that `listCompetitorsWithSummary` calls. Assert against
    // the function's own body, not just the file, so the check pins the
    // call site rather than the (separate) declaration below it.
    const serviceSrc = read("../../../services/serp/competitors.ts");
    const summaryFnBody = extractFnBody(
      serviceSrc,
      "export async function listCompetitorsWithSummary",
    );
    expect(summaryFnBody).toContain("summarizeCompetitor(");
  });

  it("GET / fetches SERP snapshot data once per request, not once per competitor", () => {
    const adapterSrc = read("../[cuid]/competitors/index.get.ts");
    expect(adapterSrc).not.toContain("#server/db");

    // The single-fetch-then-map structure now lives in
    // `listCompetitorsWithSummary` (server/services/serp/competitors.ts):
    // `latestSerpItemsByKeyword` must be called exactly once, outside the
    // per-competitor `rows.map`, so N tracked competitors don't trigger N
    // identical unbounded hypertable scans (formerly
    // server/utils/tracked-competitors.ts, now retired).
    const serviceSrc = read("../../../services/serp/competitors.ts");
    const summaryFnBody = extractFnBody(
      serviceSrc,
      "export async function listCompetitorsWithSummary",
    );

    // `latestSerpItemsByKeyword` must be called exactly once within this
    // function, outside the per-competitor `rows.map`, so N tracked
    // competitors don't trigger N identical unbounded hypertable scans. A
    // regression that moves the fetch inside the map (or calls it per-row)
    // would push this count above 1.
    const callCount = (summaryFnBody.match(/latestSerpItemsByKeyword\(/g) ?? [])
      .length;
    expect(callCount).toBe(1);

    const fetchIndex = summaryFnBody.indexOf("latestSerpItemsByKeyword(");
    const mapIndex = summaryFnBody.indexOf("rows.map(");
    expect(fetchIndex).toBeGreaterThan(-1);
    expect(mapIndex).toBeGreaterThan(-1);
    expect(fetchIndex).toBeLessThan(mapIndex);

    // Within that single fetch-then-map, resolveCompetitorRanking takes the
    // pre-built map, not the projectId, and is no longer awaited per-competitor.
    expect(summaryFnBody).toContain(
      "resolveCompetitorRanking(byKeyword, row.domain)",
    );
  });

  it("POST / normalizes and inserts a domain", () => {
    const src = read("../[cuid]/competitors/index.post.ts");
    expect(src).toContain("requireOwnedProject");
    expect(src).toContain("addCompetitor");
    expect(src).not.toContain("#server/db");

    // The insert now happens in the tracked-competitor repository.
    const repoSrc = read("../../../repositories/tracked-competitor.repo.ts");
    expect(repoSrc).toContain("insert(trackedCompetitors)");
  });

  it("DELETE /[id] removes a tracked competitor", () => {
    const src = read("../[cuid]/competitors/[id].delete.ts");
    expect(src).toContain("requireOwnedProject");
    expect(src).toContain("removeCompetitor");
    expect(src).not.toContain("#server/db");

    // The delete now happens in the tracked-competitor repository.
    const repoSrc = read("../../../repositories/tracked-competitor.repo.ts");
    expect(repoSrc).toContain("delete(trackedCompetitors)");
  });

  it("GET /suggestions returns ranked domain suggestions", () => {
    const src = read("../[cuid]/competitors/suggestions.get.ts");
    expect(src).toContain("suggestCompetitorDomains");
    expect(src).not.toContain("#server/db");
  });

  it("POST /suggestions/[domain]/decline persists a decline", () => {
    const src = read(
      "../[cuid]/competitors/suggestions/[domain]/decline.post.ts",
    );
    expect(src).toContain("declineCompetitorDomain");
    expect(src).not.toContain("#server/db");

    // The insert now happens in the tracked-competitor repository.
    const repoSrc = read("../../../repositories/tracked-competitor.repo.ts");
    expect(repoSrc).toContain("insert(trackedCompetitorDeclines)");
  });
});

// Test infrastructure for board.get.ts handler tests
const mocks = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  session: {} as any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  project: {} as any,
  buildCompetitorBoard: vi.fn(),
};

vi.mock("#server/utils/auth", () => ({
  auth: {
    api: {
      getSession: async () => mocks.session,
    },
  },
}));

vi.mock("#server/services/projects/ownership", () => ({
  requireOwnedProject: async () => mocks.project,
}));

vi.mock("#server/services/serp/competitor-board", () => ({
  buildCompetitorBoard: mocks.buildCompetitorBoard,
}));

function makeEvent(query: Record<string, string>) {
  return {
    headers: new Headers(),
    context: { params: { cuid: "project-cuid" } },
    node: { req: { url: `/?${new URLSearchParams(query).toString()}` } },
  } as unknown as Parameters<typeof handler>[0];
}

async function loadHandler(query: Record<string, string> = {}) {
  vi.stubGlobal("defineEventHandler", (handler: unknown) => handler);
  vi.stubGlobal("getRouterParams", () => ({ cuid: "project-cuid" }));
  vi.stubGlobal("createError", (input: unknown) => {
    const error = new Error("http error");
    Object.assign(error, input);
    return error;
  });
  vi.stubGlobal("getQuery", () => query);

  const endpoint =
    await import("../../../api/projects/[cuid]/competitors/board.get");
  return endpoint.default;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let handler: any;

describe("GET /api/projects/:cuid/competitors/board", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    handler = await loadHandler();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("rejects an unauthenticated request", async () => {
    mocks.session = null;

    await expect(handler(makeEvent({}))).rejects.toMatchObject({
      statusCode: 401,
    });
  });

  it("passes the normalised date range and compare mode to the service", async () => {
    mocks.session = { user: { id: "user-1" } };
    mocks.project = { id: 7, rootUrl: "https://meine-domain.de" };

    handler = await loadHandler({
      startDate: "2026-05-01",
      endDate: "2026-08-01",
      compare: "year",
    });

    await handler(
      makeEvent({
        startDate: "2026-05-01",
        endDate: "2026-08-01",
        compare: "year",
      }),
    );

    expect(mocks.buildCompetitorBoard).toHaveBeenCalledWith(
      7,
      "https://meine-domain.de",
      {
        startDate: "2026-05-01",
        endDate: "2026-08-01",
        compare: "year",
      },
    );
  });

  it("falls back to the default range when the query dates are unusable", async () => {
    mocks.session = { user: { id: "user-1" } };
    mocks.project = { id: 7, rootUrl: "https://meine-domain.de" };

    handler = await loadHandler({
      startDate: "nonsense",
      endDate: "2026-08-01",
    });

    await handler(makeEvent({ startDate: "nonsense", endDate: "2026-08-01" }));

    const call = mocks.buildCompetitorBoard.mock.calls.at(-1);
    expect(call?.[2].startDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(call?.[2].compare).toBe("previous");
  });
});
