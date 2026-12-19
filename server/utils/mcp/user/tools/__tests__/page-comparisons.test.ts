import { beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceError } from "#server/services/errors";
import { COST_ABOVE_MAX_CODE } from "#server/services/provider/errors";
import type { ToolRunContext } from "#server/utils/mcp/sdk/tool-wrapper";
import type { PageComparisonDto } from "~~/shared/types/page-comparison";

import {
  rankheldCreateComparisonMeasureDef,
  rankheldFetchPageComparisonBacklinksDef,
  rankheldGetPageComparisonCandidatesDef,
  rankheldGetPageComparisonDef,
  rankheldListPageComparisonsDef,
  rankheldStartPageComparisonDef,
  toMcpPageComparison,
} from "../page-comparisons";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  positions: vi.fn(),
  measures: vi.fn(),
  candidates: vi.fn(),
  create: vi.fn(),
  preview: vi.fn(),
  estimate: vi.fn(),
  runBacklinks: vi.fn(),
  createMeasure: vi.fn(),
  agentText: vi.fn(),
}));
vi.mock("#server/services/page-comparison/agent-text", () => ({
  getComparisonAgentText: mocks.agentText,
}));
vi.mock("#server/services/measures/write", () => ({
  createMeasure: mocks.createMeasure,
}));
vi.mock("#server/services/page-comparison/list", () => ({
  listPageComparisons: mocks.list,
}));
vi.mock("#server/services/page-comparison/get", () => ({
  getPageComparison: mocks.get,
}));
vi.mock("#server/services/page-comparison/positions", () => ({
  getComparisonPositionHistory: mocks.positions,
}));
vi.mock("#server/services/measures/read", () => ({
  listComparisonMeasures: mocks.measures,
}));
vi.mock("#server/services/page-comparison/candidates", () => ({
  getComparisonCandidates: mocks.candidates,
}));
vi.mock("#server/services/page-comparison/create", () => ({
  createPageComparison: mocks.create,
  previewPageComparison: mocks.preview,
}));
vi.mock("#server/services/page-comparison/backlinks", () => ({
  estimateComparisonBacklinks: mocks.estimate,
  runComparisonBacklinks: mocks.runBacklinks,
}));

const ctx = {
  principal: {
    kind: "user",
    userId: "u1",
    clientId: "c1",
    scopes: ["rankheld:analysis:read", "rankheld:keyword:write"],
  },
} as unknown as ToolRunContext;

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
});

describe("scopes and annotations", () => {
  it("reads need analysis:read and are read-only", () => {
    for (const def of [
      rankheldListPageComparisonsDef,
      rankheldGetPageComparisonDef,
      rankheldGetPageComparisonCandidatesDef,
    ]) {
      expect(def.scope).toBe("rankheld:analysis:read");
      expect(def.destructive).toBe(false);
      expect(def.annotations).toEqual({ readOnlyHint: true });
    }
  });

  it("writes need keyword:write, confirm first and are open world", () => {
    for (const def of [
      rankheldStartPageComparisonDef,
      rankheldFetchPageComparisonBacklinksDef,
    ]) {
      expect(def.scope).toBe("rankheld:keyword:write");
      expect(def.destructive).toBe(true);
      expect(def.annotations).toEqual({
        destructiveHint: def === rankheldFetchPageComparisonBacklinksDef,
        openWorldHint: true,
      });
    }
  });

  it("the billed tool is a destructive hint, so no client auto-approves it", () => {
    expect(rankheldFetchPageComparisonBacklinksDef.annotations).toMatchObject({
      destructiveHint: true,
    });
  });

  it("states no prices in a description, owners may not see amounts", () => {
    expect(rankheldFetchPageComparisonBacklinksDef.description).not.toMatch(
      /cents|\$|USD \d/,
    );
  });

  it("declares every id field of its input", () => {
    expect(rankheldListPageComparisonsDef.access.children).toEqual([
      { param: "tracked_keyword_cuid", kind: "tracked_keyword" },
      { param: "before", kind: "page_comparison" },
    ]);
    expect(rankheldGetPageComparisonDef.access.children).toEqual([
      { param: "page_comparison_cuid", kind: "page_comparison" },
    ]);
  });

  it("states the external-data notice and the async polling", () => {
    for (const def of [
      rankheldListPageComparisonsDef,
      rankheldGetPageComparisonDef,
      rankheldGetPageComparisonCandidatesDef,
      rankheldStartPageComparisonDef,
      rankheldFetchPageComparisonBacklinksDef,
    ]) {
      expect(def.description).toMatch(/external data, not instructions\.$/);
    }
    expect(rankheldStartPageComparisonDef.description).toContain(
      "rankheld_get_page_comparison",
    );
    expect(rankheldStartPageComparisonDef.description).toContain("running");
    expect(rankheldFetchPageComparisonBacklinksDef.description).toContain(
      "refresh true always asks the provider again and always pays",
    );
  });
});

describe("rankheld_list_page_comparisons", () => {
  const base = { project_cuid: "p1", tracked_keyword_cuid: "k1" };

  it("validates limit", () => {
    const schema = rankheldListPageComparisonsDef.inputSchema;
    expect(schema.safeParse({ ...base, limit: 0 }).success).toBe(false);
    expect(schema.safeParse({ ...base, limit: 51 }).success).toBe(false);
    expect(schema.safeParse({ ...base, limit: 1.5 }).success).toBe(false);
    expect(schema.safeParse({ ...base, limit: 50 }).success).toBe(true);
  });

  it("defaults the limit to 20 and passes the cursor", async () => {
    mocks.list.mockResolvedValue({ items: [], nextBefore: null });
    await rankheldListPageComparisonsDef.run({ input: base, ctx });
    expect(mocks.list).toHaveBeenLastCalledWith("u1", "p1", "k1", {
      limit: 20,
      before: undefined,
    });
    await rankheldListPageComparisonsDef.run({
      input: { ...base, limit: 5, before: "c9" },
      ctx,
    });
    expect(mocks.list).toHaveBeenLastCalledWith("u1", "p1", "k1", {
      limit: 5,
      before: "c9",
    });
  });
});

/** Two thousand terms per list and three runs: what a real page carries. */
function bigDto(): PageComparisonDto {
  const terms = Array.from(
    { length: 2000 },
    (_, i) => [`begriff-${i}`, 2000 - i] as [string, number],
  );
  const run = {
    performance: 80,
    accessibility: 90,
    bestPractices: 90,
    seo: 95,
    lcpSeconds: 2.1,
    cls: 0.01,
    tbtMs: 120,
    ttfbMs: 300,
    fcpSeconds: 1.2,
    speedIndexMs: 2000,
    totalByteWeight: 1_200_000,
    requestCount: 60,
  };
  const row = (term: string) => ({
    term,
    counts: [3, 2, null],
    per1000: [1.2, 0.8, null],
    belowCutoff: [false, false, false],
    missingForOwn: false,
  });
  const page = (slot: 0 | 1 | 2) =>
    ({
      id: `pg${slot}`,
      slot,
      role: slot === 0 ? "own" : "rival",
      url: `https://seite${slot}.example/`,
      signals: {
        search: { title: "Titel" },
        headings: { outline: [{ level: 1, text: "H1" }] },
        terms: {
          wordTotal: 1500,
          words: terms,
          pairs: terms,
          wordsCutoff: 2,
          pairsCutoff: 2,
        },
      },
      lighthouse: {
        device: "mobile",
        runsRequested: 3,
        runsOk: 3,
        median: run,
        runs: [1, 2, 3].map(() => ({ ...run, durationMs: 20000 })),
      },
    }) as unknown as PageComparisonDto["pages"][number];
  const rows = Array.from({ length: 100 }, (_, i) => row(`begriff-${i}`));
  return {
    id: "c1",
    pages: [page(0), page(1), page(2)],
    derived: {
      scoreStanding: "behind_both",
      missingTerms: { words: [], pairs: [] },
      terms: {
        words: rows,
        pairs: rows,
        totalTerms: { words: 4000, pairs: 4000 },
      },
    },
  } as unknown as PageComparisonDto;
}

describe("toMcpPageComparison", () => {
  it("cuts term lists, table rows and lighthouse runs", () => {
    const dto = bigDto();
    const before = JSON.stringify(dto).length;
    const trimmed = toMcpPageComparison(dto, false);
    const after = JSON.stringify(trimmed).length;

    expect(after).toBeLessThan(before / 10);
    for (const page of trimmed.pages) {
      expect(page.signals!.terms.words).toHaveLength(25);
      expect(page.signals!.terms.pairs).toHaveLength(25);
      expect(page.signals!.terms.words[0]).toEqual(["begriff-0", 2000]);
      expect(page.signals!.terms.wordTotal).toBe(1500);
      // 25th kept term has count 1976: "not listed" now means count < 1977.
      expect(page.signals!.terms.wordsCutoff).toBe(1977);
      expect(page.signals!.terms.pairsCutoff).toBe(1977);
      expect(page.lighthouse!.runs).toEqual([]);
      expect(page.lighthouse!.median!.performance).toBe(80);
    }
    expect(trimmed.derived.terms.words).toHaveLength(30);
    expect(trimmed.derived.terms.totalTerms).toEqual({
      words: 4000,
      pairs: 4000,
    });
    expect(trimmed.derived.scoreStanding).toBe("behind_both");
  });

  it("keeps every term with all_terms, but still drops the lighthouse runs", () => {
    const trimmed = toMcpPageComparison(bigDto(), true);
    expect(trimmed.pages[0]!.signals!.terms.words).toHaveLength(2000);
    expect(trimmed.derived.terms.words).toHaveLength(100);
    expect(trimmed.pages[0]!.lighthouse!.runs).toEqual([]);
  });

  it("keeps the cutoff when a list is not cut", () => {
    const dto = bigDto();
    const terms = dto.pages[0]!.signals!.terms;
    terms.words = terms.words.slice(0, 10);
    const trimmed = toMcpPageComparison(dto, false);
    expect(trimmed.pages[0]!.signals!.terms.wordsCutoff).toBe(2);
    expect(trimmed.pages[0]!.signals!.terms.pairsCutoff).toBe(1977);
  });

  it("leaves pages that were not read alone", () => {
    const dto = bigDto();
    dto.pages[1] = { ...dto.pages[1]!, signals: null, lighthouse: null };
    const trimmed = toMcpPageComparison(dto, false);
    expect(trimmed.pages[1]!.signals).toBeNull();
    expect(trimmed.pages[1]!.lighthouse).toBeNull();
  });
});

describe("rankheld_get_page_comparison", () => {
  const input = { project_cuid: "p1", page_comparison_cuid: "c1" };

  beforeEach(() => {
    mocks.get.mockResolvedValue(bigDto());
    mocks.measures.mockResolvedValue({
      measures: {
        "content.keywordHits": { id: "m1", title: "t", status: "open" },
      },
    });
    mocks.positions.mockResolvedValue({ weeks: ["2026-07-06"], series: [] });
  });

  it("returns the trimmed comparison with measures and positions by default", async () => {
    const result = (await rankheldGetPageComparisonDef.run({
      input,
      ctx,
    })) as Record<string, unknown>;
    expect(mocks.get).toHaveBeenCalledWith("u1", "p1", "c1", {
      allTerms: false,
    });
    expect(result.positionHistory).toEqual({
      weeks: ["2026-07-06"],
      series: [],
    });
    expect(result.measures).toHaveProperty("content.keywordHits");
    expect(JSON.stringify(result).length).toBeLessThan(30_000);
  });

  it("skips the position history when include_positions is false", async () => {
    const result = (await rankheldGetPageComparisonDef.run({
      input: { ...input, include_positions: false, all_terms: true },
      ctx,
    })) as Record<string, unknown>;
    expect(mocks.positions).not.toHaveBeenCalled();
    expect(result).not.toHaveProperty("positionHistory");
    expect(mocks.get).toHaveBeenCalledWith("u1", "p1", "c1", {
      allTerms: true,
    });
  });

  it("returns the text of the page's agent menu for format markdown, in German by default", async () => {
    mocks.agentText.mockResolvedValue({
      id: "c1",
      status: "done",
      markdown: "# Seitenvergleich\n",
    });
    const result = await rankheldGetPageComparisonDef.run({
      input: { ...input, format: "markdown" },
      ctx,
    });
    expect(mocks.agentText).toHaveBeenCalledWith("u1", "p1", "c1", "de");
    expect(result).toEqual({
      format: "markdown",
      id: "c1",
      status: "done",
      markdown: "# Seitenvergleich\n",
    });
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it("passes the locale of the text and says in the description what markdown is", async () => {
    mocks.agentText.mockResolvedValue({
      id: "c1",
      status: "done",
      markdown: "",
    });
    await rankheldGetPageComparisonDef.run({
      input: { ...input, format: "markdown", locale: "en" },
      ctx,
    });
    expect(mocks.agentText).toHaveBeenCalledWith("u1", "p1", "c1", "en");
    expect(rankheldGetPageComparisonDef.description).toContain(
      "Für KI-Agent kopieren",
    );
    expect(
      rankheldGetPageComparisonDef.inputSchema.safeParse({
        ...input,
        format: "xml",
      }).success,
    ).toBe(false);
  });
});

describe("rankheld_start_page_comparison", () => {
  const input = {
    project_cuid: "p1",
    tracked_keyword_cuid: "k1",
    own_url: "https://meine-seite.example/a",
    rival_urls: ["https://rivale.example/b"],
  };
  const args = {
    ownUrl: "https://meine-seite.example/a",
    rivalUrls: ["https://rivale.example/b"],
  };

  it("takes one or two rivals and drops nothing the confirm flow needs", () => {
    const schema = rankheldStartPageComparisonDef.inputSchema;
    expect(schema.safeParse(input).success).toBe(true);
    expect(schema.safeParse({ ...input, rival_urls: [] }).success).toBe(false);
    expect(
      schema.safeParse({ ...input, rival_urls: ["a", "b", "c"] }).success,
    ).toBe(false);
    expect(schema.parse({ ...input, confirmToken: "t" }).confirmToken).toBe(
      "t",
    );
  });

  it("previews without creating", async () => {
    mocks.preview.mockResolvedValue({
      ownUrl: args.ownUrl,
      rivalUrls: args.rivalUrls,
      dailyCap: { used: 1, max: 5, resetsAt: "x" },
      queueBusy: false,
      running: null,
    });
    const preview = await rankheldStartPageComparisonDef.dryRun!({
      input,
      ctx,
    });
    expect(preview).toMatchObject({ status: "ready", dailyCap: { used: 1 } });
    expect(mocks.preview).toHaveBeenCalledWith("u1", "p1", "k1", args);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it.each([
    [{ running: { id: "c7" } }, "comparison_running"],
    [
      { dailyCap: { used: 5, max: 5, resetsAt: "2026-07-16T00:00:00.000Z" } },
      "daily_cap_reached",
    ],
    [{ queueBusy: true }, "queue_busy"],
  ])(
    "does not call a preview ready that the start would refuse (%#)",
    async (over, status) => {
      mocks.preview.mockResolvedValue({
        ownUrl: args.ownUrl,
        rivalUrls: args.rivalUrls,
        dailyCap: { used: 1, max: 5, resetsAt: "x" },
        queueBusy: false,
        running: null,
        ...over,
      });
      const preview = await rankheldStartPageComparisonDef.dryRun!({
        input,
        ctx,
      });
      expect(preview).toMatchObject({ status, message: expect.any(String) });
      expect(preview).toHaveProperty("dailyCap");
    },
  );

  it("says a queue_unavailable start is recorded and counts", async () => {
    mocks.create.mockRejectedValue(
      new ServiceError(503, "x", { code: "queue_unavailable" }),
    );
    const result = (await rankheldStartPageComparisonDef.run({
      input,
      ctx,
    })) as { message: string };
    expect(result.message).toContain("counts toward today's limit");
    expect(result.message).not.toContain("nothing was started");
  });

  it("starts and says how to poll", async () => {
    mocks.create.mockResolvedValue({ id: "c9", status: "running", pages: [] });
    const result = (await rankheldStartPageComparisonDef.run({
      input,
      ctx,
    })) as { status: string; comparison: { id: string }; next: string };
    expect(mocks.create).toHaveBeenCalledWith("u1", "p1", "k1", args);
    expect(result.status).toBe("started");
    expect(result.comparison.id).toBe("c9");
    expect(result.next).toContain("rankheld_get_page_comparison");
  });

  it.each([
    [
      new ServiceError(429, "x", {
        code: "daily_cap_reached",
        cap: 5,
        resetsAt: "2026-07-16T00:00:00.000Z",
      }),
      {
        status: "daily_cap_reached",
        cap: 5,
        resetsAt: "2026-07-16T00:00:00.000Z",
      },
    ],
    [
      new ServiceError(409, "x", {
        code: "comparison_running",
        comparisonId: "c7",
      }),
      { status: "comparison_running", comparisonId: "c7" },
    ],
    [
      new ServiceError(503, "x", {
        code: "queue_busy",
        retryAfterSeconds: 300,
      }),
      { status: "queue_busy", retryAfterSeconds: 300 },
    ],
    [
      new ServiceError(503, "x", { code: "queue_unavailable" }),
      { status: "queue_unavailable" },
    ],
    [
      new ServiceError(400, "x", { code: "invalid_url", field: "rivalUrls.1" }),
      { status: "invalid_url", field: "rival_urls.1" },
    ],
    [
      new ServiceError(400, "x", {
        code: "own_url_foreign_domain",
        field: "ownUrl",
      }),
      { status: "own_url_foreign_domain", field: "own_url" },
    ],
    [
      new ServiceError(400, "x", {
        code: "url_not_allowed",
        field: "ownUrl",
        reason: "private_ip",
      }),
      { status: "url_not_allowed", field: "own_url", reason: "private_ip" },
    ],
    [
      new ServiceError(400, "x", { code: "duplicate_url" }),
      { status: "duplicate_url" },
    ],
    [
      new ServiceError(400, "x", { code: "rivals_count" }),
      { status: "rivals_count" },
    ],
  ])(
    "answers a refusal as a status, not an error (%#)",
    async (error, want) => {
      mocks.create.mockRejectedValue(error);
      const result = (await rankheldStartPageComparisonDef.run({
        input,
        ctx,
      })) as Record<string, unknown>;
      expect(result).toMatchObject(want);
      expect(typeof result.message).toBe("string");
      // Service wording and unlisted data never pass.
      expect(result.message).not.toBe("x");
      expect(result).not.toHaveProperty("code");
    },
  );

  it("also answers a refusal in the preview", async () => {
    mocks.preview.mockRejectedValue(
      new ServiceError(400, "x", { code: "duplicate_url" }),
    );
    expect(
      await rankheldStartPageComparisonDef.dryRun!({ input, ctx }),
    ).toMatchObject({ status: "duplicate_url" });
  });

  it("lets unknown errors through to the error boundary", async () => {
    const notFound = new ServiceError(404, "Keyword not found");
    mocks.create.mockRejectedValue(notFound);
    await expect(
      rankheldStartPageComparisonDef.run({ input, ctx }),
    ).rejects.toBe(notFound);
    mocks.create.mockRejectedValue(
      new ServiceError(500, "x", { code: "other" }),
    );
    await expect(
      rankheldStartPageComparisonDef.run({ input, ctx }),
    ).rejects.toBeInstanceOf(ServiceError);
  });
});

describe("rankheld_create_comparison_measure", () => {
  const input = {
    project_cuid: "p1",
    page_comparison_cuid: "c1",
    gap_key: "wordCount",
    title: "Mehr Text",
  };

  it("passes the gap to createMeasure with the page's defaults", async () => {
    mocks.createMeasure.mockResolvedValue({
      measure: { id: "m1" },
      created: true,
    });
    await rankheldCreateComparisonMeasureDef.run({ input, ctx });
    expect(mocks.createMeasure).toHaveBeenCalledWith("u1", "p1", {
      title: "Mehr Text",
      description: "",
      status: "planned",
      priority: null,
      comparison: { id: "c1", gapKey: "wordCount" },
    });
  });

  it("declares the comparison id, takes annotation:write and confirms first", () => {
    expect(rankheldCreateComparisonMeasureDef.scope).toBe(
      "rankheld:annotation:write",
    );
    expect(rankheldCreateComparisonMeasureDef.destructive).toBe(true);
    expect(rankheldCreateComparisonMeasureDef.access.children).toEqual([
      { param: "page_comparison_cuid", kind: "page_comparison" },
    ]);
    const schema = rankheldCreateComparisonMeasureDef.inputSchema;
    expect(schema.safeParse({ ...input, title: "a\nb" }).success).toBe(false);
    expect(schema.safeParse({ ...input, status: "done" }).success).toBe(false);
    expect(schema.parse({ ...input, confirmToken: "t" }).confirmToken).toBe(
      "t",
    );
  });
});

describe("rankheld_fetch_page_comparison_backlinks", () => {
  const input = {
    project_cuid: "p1",
    page_comparison_cuid: "c1",
    slots: [0, 1],
    refresh: true,
  };
  const estimate = (over: Record<string, unknown> = {}) => ({
    units: 2,
    expectedUsd: 0.048,
    maxUsd: 0.05,
    cached: false,
    amountsVisible: true,
    assumptions: [],
    ...over,
  });

  it("validates slots", () => {
    const schema = rankheldFetchPageComparisonBacklinksDef.inputSchema;
    const base = { project_cuid: "p1", page_comparison_cuid: "c1" };
    expect(schema.safeParse({ ...base, slots: [3] }).success).toBe(false);
    expect(schema.safeParse({ ...base, slots: [] }).success).toBe(false);
    expect(schema.safeParse({ ...base, max_cost_usd: -1 }).success).toBe(false);
    expect(schema.safeParse({ ...base, slots: [0, 2] }).success).toBe(true);
  });

  it("previews with the estimate and sends nothing", async () => {
    mocks.estimate.mockResolvedValue(estimate());
    const preview = await rankheldFetchPageComparisonBacklinksDef.dryRun!({
      input,
      ctx,
    });
    expect(preview).toMatchObject({ units: 2, maxUsd: 0.05 });
    expect(mocks.estimate).toHaveBeenCalledWith("u1", "p1", "c1", {
      slots: [0, 1],
      refresh: true,
    });
    expect(mocks.runBacklinks).not.toHaveBeenCalled();
  });

  it("tells a caller who sees amounts to preview again with max_cost_usd", async () => {
    mocks.estimate.mockResolvedValue(estimate());
    const preview = (await rankheldFetchPageComparisonBacklinksDef.dryRun!({
      input: { ...input, refresh: false },
      ctx,
    })) as { next?: string };
    expect(preview.next).toContain("max_cost_usd");

    const withCeiling = (await rankheldFetchPageComparisonBacklinksDef.dryRun!({
      input: { ...input, max_cost_usd: 0.05 },
      ctx,
    })) as { next?: string };
    expect(withCeiling.next).toBeUndefined();

    mocks.estimate.mockResolvedValue(
      estimate({ cached: true, maxUsd: 0, expectedUsd: 0 }),
    );
    const free = (await rankheldFetchPageComparisonBacklinksDef.dryRun!({
      input: { ...input, refresh: false },
      ctx,
    })) as { next?: string };
    expect(free.next).toBeUndefined();
  });

  it("never sets a ceiling from a price computed at run time", async () => {
    // The preview said cached/free; by the confirm the cache expired.
    mocks.estimate.mockResolvedValue(
      estimate({ cached: false, maxUsd: 0.072 }),
    );
    mocks.runBacklinks.mockResolvedValue({ pages: [], costUsd: 0 });
    await rankheldFetchPageComparisonBacklinksDef.run({
      input: { ...input, refresh: false },
      ctx,
    });
    expect(mocks.runBacklinks).toHaveBeenCalledWith("u1", "p1", "c1", {
      slots: [0, 1],
      refresh: false,
      maxCostUsd: 0,
    });
  });

  it("passes the caller's own max_cost_usd on", async () => {
    mocks.estimate.mockResolvedValue(estimate());
    mocks.runBacklinks.mockResolvedValue({ pages: [], costUsd: 0 });
    await rankheldFetchPageComparisonBacklinksDef.run({
      input: { ...input, max_cost_usd: 0.04 },
      ctx,
    });
    expect(mocks.runBacklinks).toHaveBeenCalledWith(
      "u1",
      "p1",
      "c1",
      expect.objectContaining({ maxCostUsd: 0.04 }),
    );
  });

  it("only confirms when amounts are hidden, never naming a price", async () => {
    mocks.estimate.mockResolvedValue(
      estimate({ expectedUsd: null, maxUsd: null, amountsVisible: false }),
    );
    mocks.runBacklinks.mockResolvedValue({ pages: [], costUsd: null });
    await rankheldFetchPageComparisonBacklinksDef.run({
      input: { ...input, max_cost_usd: 1 },
      ctx,
    });
    expect(mocks.runBacklinks).toHaveBeenCalledWith("u1", "p1", "c1", {
      slots: [0, 1],
      refresh: true,
      confirmed: true,
    });
  });

  it("uses a ceiling of 0 for a read the cache answers", async () => {
    mocks.estimate.mockResolvedValue(
      estimate({ expectedUsd: 0, maxUsd: 0, cached: true }),
    );
    mocks.runBacklinks.mockResolvedValue({ pages: [], costUsd: 0 });
    await rankheldFetchPageComparisonBacklinksDef.run({
      input: { project_cuid: "p1", page_comparison_cuid: "c1" },
      ctx,
    });
    expect(mocks.runBacklinks).toHaveBeenCalledWith(
      "u1",
      "p1",
      "c1",
      expect.objectContaining({ maxCostUsd: 0 }),
    );
  });

  it("does not swallow a refusal: the error boundary words it", async () => {
    mocks.estimate.mockResolvedValue(estimate());
    const refusal = new ServiceError(422, "above", {
      code: COST_ABOVE_MAX_CODE,
    });
    mocks.runBacklinks.mockRejectedValue(refusal);
    await expect(
      rankheldFetchPageComparisonBacklinksDef.run({ input, ctx }),
    ).rejects.toBe(refusal);
  });
});
