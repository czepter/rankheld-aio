/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const queueMocks = vi.hoisted(() => ({
  gscIncrementalAdd: vi.fn(async () => undefined),
}));

vi.mock("#server/workers/queues", () => ({
  queues: {
    gscIncremental: { add: queueMocks.gscIncrementalAdd },
  },
}));

import {
  enqueueGscIncremental,
  findMatchingGscSite,
  gscPropertyType,
} from "#server/utils/gsc-sync";

const verified = (siteUrl: string) => ({
  siteUrl,
  permissionLevel: "siteOwner",
});

describe("findMatchingGscSite", () => {
  it("matches an exact url-prefix property by hostname", () => {
    const sites = [
      verified("https://other.com/"),
      verified("https://example.com/"),
    ];
    expect(findMatchingGscSite(sites, "https://example.com")?.siteUrl).toBe(
      "https://example.com/",
    );
  });

  it("ignores a leading www. on both sides", () => {
    const sites = [verified("https://www.example.com/")];
    expect(findMatchingGscSite(sites, "https://example.com")?.siteUrl).toBe(
      "https://www.example.com/",
    );
  });

  it("matches a domain property (sc-domain:) by host", () => {
    const sites = [verified("sc-domain:example.com")];
    expect(findMatchingGscSite(sites, "https://www.example.com")?.siteUrl).toBe(
      "sc-domain:example.com",
    );
  });

  it("prefers a matching domain property over a matching url-prefix property", () => {
    const sites = [
      verified("https://example.com/"),
      verified("sc-domain:example.com"),
    ];

    expect(findMatchingGscSite(sites, "https://example.com")?.siteUrl).toBe(
      "sc-domain:example.com",
    );
  });

  it("falls back to a parent domain for a subdomain project", () => {
    const sites = [verified("sc-domain:example.com")];
    expect(
      findMatchingGscSite(sites, "https://blog.example.com")?.siteUrl,
    ).toBe("sc-domain:example.com");
  });

  it("prefers a parent domain property over a parent url-prefix property", () => {
    const sites = [
      verified("https://example.com/"),
      verified("sc-domain:example.com"),
    ];

    expect(
      findMatchingGscSite(sites, "https://blog.example.com")?.siteUrl,
    ).toBe("sc-domain:example.com");
  });

  it("skips unverified sites", () => {
    const sites = [
      {
        siteUrl: "https://example.com/",
        permissionLevel: "siteUnverifiedUser",
      },
    ];
    expect(findMatchingGscSite(sites, "https://example.com")).toBeNull();
  });

  it("returns null when no property matches", () => {
    const sites = [verified("https://other.com/")];
    expect(findMatchingGscSite(sites, "https://example.com")).toBeNull();
  });
});

describe("gscPropertyType", () => {
  it("classifies sc-domain: as domain", () => {
    expect(gscPropertyType("sc-domain:example.com")).toBe("domain");
  });

  it("classifies a URL as url-prefix", () => {
    expect(gscPropertyType("https://example.com/")).toBe("url-prefix");
  });
});

describe("enqueueGscIncremental", () => {
  beforeEach(() => {
    queueMocks.gscIncrementalAdd.mockClear();
  });

  it("preserves default job name and payload when no catch-up options are given", async () => {
    await enqueueGscIncremental({ projectGscPropertyId: 12, projectId: 3 });

    expect(queueMocks.gscIncrementalAdd).toHaveBeenCalledWith(
      "12-incremental",
      { projectGscPropertyId: 12, projectId: 3 },
      { priority: 5 },
    );
  });

  it("forwards explicit catch-up date range and uses a distinct job name", async () => {
    await enqueueGscIncremental({
      projectGscPropertyId: 12,
      projectId: 3,
      startDate: "2026-07-01",
      endDate: "2026-07-20",
      triggeredBy: "manual-catchup",
    });

    expect(queueMocks.gscIncrementalAdd).toHaveBeenCalledWith(
      "12-incremental-catchup-2026-07-01-2026-07-20",
      {
        projectGscPropertyId: 12,
        projectId: 3,
        startDate: "2026-07-01",
        endDate: "2026-07-20",
        triggeredBy: "manual-catchup",
      },
      { priority: 5 },
    );
  });
});
