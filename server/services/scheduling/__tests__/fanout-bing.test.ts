import { beforeEach, describe, expect, it, vi } from "vitest";

const listAllWithConnection = vi.hoisted(() => vi.fn());
vi.mock("#server/repositories/bing-site.repo", () => ({
  listAllWithConnection,
}));
vi.mock("#server/repositories/analytics-source.repo", () => ({}));
vi.mock("#server/repositories/gsc-property.repo", () => ({}));
vi.mock("#server/repositories/project.repo", () => ({}));

const { listBingSitesForSync } = await import("../fanout");

describe("listBingSitesForSync", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns the sites with a usable connection and counts the others", async () => {
    listAllWithConnection.mockResolvedValue([
      { site: { id: 1 }, connection: { reauthRequiredAt: null } },
      { site: { id: 2 }, connection: { reauthRequiredAt: new Date() } },
      { site: { id: 3 }, connection: null },
      { site: { id: 4 }, connection: { reauthRequiredAt: null } },
    ]);

    const { sites, skipped } = await listBingSitesForSync();

    expect(sites.map((site) => site.id)).toEqual([1, 4]);
    expect(skipped).toBe(2);
  });

  it("answers an empty fan-out when no site is connected", async () => {
    listAllWithConnection.mockResolvedValue([]);
    expect(await listBingSitesForSync()).toEqual({ sites: [], skipped: 0 });
  });
});
