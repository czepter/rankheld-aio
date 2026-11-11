import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findByProjectAndCuid: vi.fn(),
  update: vi.fn(async () => undefined),
  updateMeasureMode: vi.fn(),
  recompute: vi.fn(async () => undefined),
}));

vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  findByProjectAndCuid: mocks.findByProjectAndCuid,
  update: mocks.update,
  updateMeasureModeByProjectAndCuids: mocks.updateMeasureMode,
}));
vi.mock("#server/repositories/keyword-target-page.repo", () => ({}));
vi.mock("#server/repositories/tracked-keyword-group.repo", () => ({}));
vi.mock("../keyword-units", () => ({
  recomputeSerpKeywordFrequency: mocks.recompute,
}));

describe("measure mode writes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findByProjectAndCuid.mockResolvedValue({ id: 3, serpKeywordId: 42 });
  });

  it("sets be_sure through the service without the UI", async () => {
    const { updateTrackedKeyword } = await import("../writes");

    await expect(
      updateTrackedKeyword(1, "kw", { measureMode: "be_sure" }),
    ).resolves.toEqual({ ok: true });
    expect(mocks.update).toHaveBeenCalledWith(3, { measureMode: "be_sure" });
  });

  it("leaves the unit's cadence alone", async () => {
    const { updateTrackedKeyword } = await import("../writes");

    await updateTrackedKeyword(1, "kw", { measureMode: "be_sure" });

    expect(mocks.recompute).not.toHaveBeenCalled();
  });

  it("rejects an unknown mode", async () => {
    const { updateTrackedKeyword } = await import("../writes");

    await expect(
      updateTrackedKeyword(1, "kw", { measureMode: "twice" }),
    ).resolves.toEqual({ ok: false, reason: "invalid_measure_mode" });
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("bulk update returns the number of changed rows", async () => {
    const { bulkUpdateTrackedKeywordMeasureMode } = await import("../writes");
    mocks.updateMeasureMode.mockResolvedValue([
      { serpKeywordId: 42 },
      { serpKeywordId: 43 },
    ]);

    await expect(
      bulkUpdateTrackedKeywordMeasureMode(1, ["a", "b"], "be_sure"),
    ).resolves.toEqual({ updated: 2 });
  });
});
