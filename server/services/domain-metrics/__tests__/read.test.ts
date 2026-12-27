import { beforeEach, describe, expect, it, vi } from "vitest";

import { RunBudget } from "#server/services/backlinks/run-budget";
import { asSystem } from "#server/services/context";
import type { BacklinkLinkRow } from "~~/shared/types/backlink-tables";

import { domainAlerts } from "../alerts";
import { readDomain, type DomainReadArgs } from "../read";

const mocks = vi.hoisted(() => ({
  fetchDomainRankOverview: vi.fn(),
  fetchBacklinkSummary: vi.fn(),
  fetchBacklinkLinks: vi.fn(),
}));

vi.mock("#server/services/backlinks/gate", () => ({
  billedUsdOf: () => 0,
}));

vi.mock("#server/services/provider/calls/domain-research", () => ({
  fetchDomainRankOverview: mocks.fetchDomainRankOverview,
}));

vi.mock("#server/services/provider/calls/backlinks", () => ({
  fetchBacklinkSummary: mocks.fetchBacklinkSummary,
}));

vi.mock("#server/services/provider/calls/backlink-tables", () => ({
  fetchBacklinkLinks: mocks.fetchBacklinkLinks,
}));

const BASE_ARGS: DomainReadArgs = {
  actor: asSystem("domain-watch"),
  projectCuid: "proj-1",
  host: "example.de",
  market: { locationCode: 2276, languageCode: "de" },
  features: { labs: "domain_watch", links: "domain_watch" },
  withBacklinks: true,
  withLinks: true,
};

function emptySummaryValues() {
  return {
    backlinks: null,
    referringDomains: null,
    referringPages: null,
    brokenBacklinks: null,
    brokenPages: null,
    rank: null,
    backlinksSpamScore: null,
    targetSpamScore: null,
  };
}

function linkRow(overrides: Partial<BacklinkLinkRow> = {}): BacklinkLinkRow {
  return {
    sourceUrl: "https://authority.de/article",
    sourceUrlCut: false,
    sourceTitle: "Article",
    sourceDomain: "authority.de",
    sourceDomainKey: "authority.de",
    targetUrl: "https://example.de/",
    targetUrlCut: false,
    anchor: "Example",
    nofollow: false,
    rel: [],
    isNew: false,
    isLost: true,
    isBroken: false,
    linksCount: 1,
    domainLinks: 1,
    linkAuthority: 50,
    sourceDomainRank: 65,
    spamScore: 5,
    linkRank: 40,
    firstSeen: null,
    lastSeen: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.fetchDomainRankOverview.mockResolvedValue({
    costUsd: 0.012,
    data: { estimatedTraffic: 0, organicKeywords: 0 },
  });
});

describe("readDomain", () => {
  it("skips lost and spam link calls when summary reports found: false and returns empty arrays", async () => {
    mocks.fetchBacklinkSummary.mockResolvedValue({
      costUsd: 0.024,
      data: { found: false, values: emptySummaryValues() },
    });

    const budget = new RunBudget(undefined);
    const reading = await readDomain(BASE_ARGS, budget);

    expect(mocks.fetchDomainRankOverview).toHaveBeenCalledTimes(1);
    expect(mocks.fetchBacklinkSummary).toHaveBeenCalledTimes(1);
    expect(mocks.fetchBacklinkLinks).not.toHaveBeenCalled();
    // $0.012 (overview) + $0.024 (summary) = $0.036, saving $0.048 vs $0.084
    expect(budget.total).toBeCloseTo(0.036, 6);
    expect(reading).toEqual({
      estimatedTraffic: 0,
      organicKeywords: 0,
      rank: null,
      referringDomains: null,
      backlinks: null,
      spamScore: null,
      lostLinks: [],
      spamLinks: [],
    });

    // Behaves identically to empty 40102 rows in domainAlerts (no spurious alerts).
    expect(
      domainAlerts(reading, {
        estimatedTraffic: 0,
        rank: null,
        lostLinks: [],
        spamLinks: [],
      }),
    ).toEqual([]);
  });

  it("still fetches lost and spam links when summary reports found: true with backlinks === 0", async () => {
    mocks.fetchBacklinkSummary.mockResolvedValue({
      costUsd: 0.024036,
      data: {
        found: true,
        values: {
          ...emptySummaryValues(),
          backlinks: 0,
          referringDomains: 0,
          rank: 0,
          backlinksSpamScore: 0,
        },
      },
    });
    const lost = linkRow();
    mocks.fetchBacklinkLinks
      .mockResolvedValueOnce({
        costUsd: 0.024036,
        data: { found: true, rows: [lost], total: 1, nextToken: null },
      })
      .mockResolvedValueOnce({
        costUsd: 0.024,
        data: { found: true, rows: [], total: 0, nextToken: null },
      });

    const budget = new RunBudget(undefined);
    const reading = await readDomain(BASE_ARGS, budget);

    expect(mocks.fetchBacklinkLinks).toHaveBeenCalledTimes(2);
    expect(mocks.fetchBacklinkLinks).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ feature: "domain_watch" }),
      expect.objectContaining({ change: "lost", includeSpam: false }),
      expect.any(Object),
    );
    expect(mocks.fetchBacklinkLinks).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ feature: "domain_watch" }),
      expect.objectContaining({ change: "new", includeSpam: true }),
      expect.any(Object),
    );
    expect(reading.backlinks).toBe(0);
    expect(reading.lostLinks).toEqual([
      {
        sourceUrl: lost.sourceUrl,
        targetUrl: lost.targetUrl,
        sourceRank: lost.sourceDomainRank,
        spamScore: lost.spamScore,
      },
    ]);
    expect(reading.spamLinks).toEqual([]);

    // 100%-link-loss alert is preserved.
    const alerts = domainAlerts(reading, {
      estimatedTraffic: 0,
      rank: 20,
      lostLinks: [],
      spamLinks: [],
    });
    expect(alerts).toContainEqual({
      kind: "links_lost",
      links: reading.lostLinks,
    });
  });

  it("returns null link lists when withLinks is false", async () => {
    mocks.fetchBacklinkSummary.mockResolvedValue({
      costUsd: 0.024,
      data: { found: false, values: emptySummaryValues() },
    });

    const reading = await readDomain(
      { ...BASE_ARGS, withLinks: false },
      new RunBudget(undefined),
    );

    expect(mocks.fetchBacklinkLinks).not.toHaveBeenCalled();
    expect(reading.lostLinks).toBeNull();
    expect(reading.spamLinks).toBeNull();
  });

  it("skips all backlink calls when withBacklinks is false", async () => {
    const reading = await readDomain(
      { ...BASE_ARGS, withBacklinks: false },
      new RunBudget(undefined),
    );

    expect(mocks.fetchBacklinkSummary).not.toHaveBeenCalled();
    expect(mocks.fetchBacklinkLinks).not.toHaveBeenCalled();
    expect(reading.lostLinks).toBeNull();
    expect(reading.spamLinks).toBeNull();
  });
});
