import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  earliestDateByPropertyId: vi.fn(),
  earliestCountryDateByPropertyId: vi.fn(),
  earliestPageDateByPropertyId: vi.fn(),
  linkPageIdBatch: vi.fn(async () => undefined),
  linkPageIdCountryBatch: vi.fn(async () => undefined),
  linkQueryPageIdBatch: vi.fn(async () => undefined),
}));

vi.mock("#server/repositories/gsc-daily-page.repo", () => ({
  earliestDateByPropertyId: mocks.earliestDateByPropertyId,
  earliestCountryDateByPropertyId: mocks.earliestCountryDateByPropertyId,
  linkPageIdBatch: mocks.linkPageIdBatch,
  linkPageIdCountryBatch: mocks.linkPageIdCountryBatch,
}));

vi.mock("#server/repositories/gsc-daily-query.repo", () => ({
  earliestPageDateByPropertyId: mocks.earliestPageDateByPropertyId,
  linkPageIdBatch: mocks.linkQueryPageIdBatch,
}));

vi.mock("#server/repositories/gsc-property.repo", () => ({}));
vi.mock("#server/repositories/page.repo", () => ({}));

const { linkDiscoveredPagesToGscRows } = await import("../discovery");

const URLS = new Map([["https://example.com/a", 1]]);
const TODAY = "2026-07-29";

function windowsPassedTo(mock: { mock: { calls: unknown[][] } }) {
  return mock.mock.calls.map(
    (call) => call[2] as { startDate: string; endDate: string },
  );
}

/**
 * The page-id backfill has no natural `date` predicate — it links "every row
 * that mentions this URL", which spans all of history — so it used to run
 * unbounded and open every hypertable chunk at once. Windowing fixes the peak
 * without changing what gets linked, and *that* is the part worth pinning:
 * a plain 90-day floor would have been the obvious change and would have been
 * wrong, because `upsertDailyPageRows` never sets `page_id`, so a GSC backfill
 * lands up to 16 months of rows with it null and this is the only code path
 * that ever fills them in.
 */
describe("linkDiscoveredPagesToGscRows — windowed backfill", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.earliestDateByPropertyId.mockResolvedValue(null);
    mocks.earliestCountryDateByPropertyId.mockResolvedValue(null);
    mocks.earliestPageDateByPropertyId.mockResolvedValue(null);
  });

  it("covers the property's entire history, not just the recent window", async () => {
    // 16 months back — the maximum a GSC backfill can fetch.
    mocks.earliestDateByPropertyId.mockResolvedValue("2025-03-01");

    await linkDiscoveredPagesToGscRows(7, URLS, TODAY);

    const windows = windowsPassedTo(mocks.linkPageIdBatch);
    expect(windows.length).toBeGreaterThan(1);
    // The oldest row in the table is reached...
    expect(windows[0]!.startDate).toBe("2025-03-01");
    // ...and so is today. A single 90-day bound would have started at
    // 2026-04-30 and silently abandoned thirteen months.
    expect(windows.at(-1)!.endDate).toBe(TODAY);
  });

  it("leaves no gap between windows — a skipped day is rows never linked", async () => {
    mocks.earliestDateByPropertyId.mockResolvedValue("2025-03-01");

    await linkDiscoveredPagesToGscRows(7, URLS, TODAY);

    const windows = windowsPassedTo(mocks.linkPageIdBatch);
    for (let i = 1; i < windows.length; i += 1) {
      const previousEnd = new Date(`${windows[i - 1]!.endDate}T00:00:00Z`);
      const currentStart = new Date(`${windows[i]!.startDate}T00:00:00Z`);
      expect(currentStart.getTime() - previousEnd.getTime()).toBe(86_400_000);
    }
  });

  it("bounds every statement — none is left open-ended", async () => {
    mocks.earliestDateByPropertyId.mockResolvedValue("2025-03-01");

    await linkDiscoveredPagesToGscRows(7, URLS, TODAY);

    // The whole point: no call may reach the repository without a window, or
    // that one statement Append-scans every chunk on its own.
    for (const call of mocks.linkPageIdBatch.mock.calls) {
      const window = call[2] as { startDate?: string; endDate?: string };
      expect(window?.startDate).toBeTruthy();
      expect(window?.endDate).toBeTruthy();
    }
  });

  it("gives each table its own lower bound", async () => {
    // The backfill levels that populate these three run independently, so
    // assuming a shared start date would skip history for whichever table
    // reaches further back.
    mocks.earliestDateByPropertyId.mockResolvedValue("2026-06-01");
    mocks.earliestPageDateByPropertyId.mockResolvedValue("2025-03-01");
    mocks.earliestCountryDateByPropertyId.mockResolvedValue("2026-07-01");

    await linkDiscoveredPagesToGscRows(7, URLS, TODAY);

    expect(windowsPassedTo(mocks.linkPageIdBatch)[0]!.startDate).toBe(
      "2026-06-01",
    );
    expect(windowsPassedTo(mocks.linkQueryPageIdBatch)[0]!.startDate).toBe(
      "2025-03-01",
    );
    expect(windowsPassedTo(mocks.linkPageIdCountryBatch)[0]!.startDate).toBe(
      "2026-07-01",
    );
  });

  it("does nothing for a table with no rows at all", async () => {
    mocks.earliestDateByPropertyId.mockResolvedValue(null);
    mocks.earliestPageDateByPropertyId.mockResolvedValue("2026-07-01");

    await linkDiscoveredPagesToGscRows(7, URLS, TODAY);

    expect(mocks.linkPageIdBatch).not.toHaveBeenCalled();
    expect(mocks.linkQueryPageIdBatch).toHaveBeenCalled();
  });

  it("issues no statements and no lookups when nothing was discovered", async () => {
    await linkDiscoveredPagesToGscRows(7, new Map(), TODAY);

    expect(mocks.earliestDateByPropertyId).not.toHaveBeenCalled();
    expect(mocks.linkPageIdBatch).not.toHaveBeenCalled();
  });
});
