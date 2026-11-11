import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { callEndpoint, installNitroGlobals } from "#server/test/endpoint";

installNitroGlobals();

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  requireOwnedProject: vi.fn(),
  bulkUpdate: vi.fn(),
}));

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: mocks.getSession } },
}));
vi.mock("#server/services/projects/ownership", () => ({
  requireOwnedProject: mocks.requireOwnedProject,
}));
vi.mock("#server/services/serp/writes", () => ({
  bulkUpdateTrackedKeywordMeasureMode: mocks.bulkUpdate,
}));

describe("POST /api/projects/:cuid/tracked-keywords/bulk-measure-mode", () => {
  let handler: typeof import("#server/api/projects/[cuid]/tracked-keywords/bulk-measure-mode.post").default;

  beforeAll(async () => {
    handler = (
      await import("#server/api/projects/[cuid]/tracked-keywords/bulk-measure-mode.post")
    ).default;
  });

  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getSession.mockResolvedValue({ user: { id: "user-1" } });
    mocks.requireOwnedProject.mockResolvedValue({ id: 7 });
    mocks.bulkUpdate.mockResolvedValue({ updated: 2 });
  });

  it("answers 401 without a session", async () => {
    mocks.getSession.mockResolvedValue(null);

    await expect(
      callEndpoint(handler, { params: { cuid: "p1" } }),
    ).rejects.toMatchObject({ statusCode: 401 });
    expect(mocks.bulkUpdate).not.toHaveBeenCalled();
  });

  it("writes the mode for the owned project", async () => {
    const result = await callEndpoint(handler, {
      method: "POST",
      params: { cuid: "p1" },
      body: { ids: ["a", "b", 3], measureMode: "be_sure" },
    });

    expect(mocks.requireOwnedProject).toHaveBeenCalledWith("user-1", "p1");
    expect(mocks.bulkUpdate).toHaveBeenCalledWith(7, ["a", "b"], "be_sure");
    expect(result).toEqual({ ok: true, updated: 2 });
  });

  it("rejects an unknown mode before writing", async () => {
    await expect(
      callEndpoint(handler, {
        method: "POST",
        params: { cuid: "p1" },
        body: { ids: ["a"], measureMode: "twice" },
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(mocks.bulkUpdate).not.toHaveBeenCalled();
  });

  it("rejects an empty selection", async () => {
    await expect(
      callEndpoint(handler, {
        method: "POST",
        params: { cuid: "p1" },
        body: { ids: [], measureMode: "once" },
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });
});
