import { describe, expect, expectTypeOf, it } from "vitest";

import type { ProjectPageRow } from "#server/utils/project-pages";
import type {
  BingOverviewData,
  BingPageRow,
  BingQueryRow,
  BingTrendPoint,
} from "~~/shared/types/bing";

/**
 * The Google read responses are built inside their services and typed loosely
 * there, so the fields the combined views read are restated here from
 * `server/services/performance/{overview,queries-list}.ts`. Each Bing type
 * must stay assignable to them; a rename on either side fails this file.
 * Where Bing is wider on purpose (a missing position is `null`, never 0) the
 * Google side says so below.
 */
type GscTrendPoint = { date: string; clicks: number; impressions: number };

type GscOverviewFields = {
  projectCuid: string;
  startDate: string;
  endDate: string;
  compare: "previous" | "year";
  totalClicks: number;
  totalImpressions: number;
  avgCtr: number;
  clicksDeltaPercent: number | null;
  impressionsDeltaPercent: number | null;
  ctrDeltaPoints: number | null;
  positionDelta: number | null;
  trend: GscTrendPoint[];
};

type GscQueryRowFields = {
  id: string;
  query: string;
  firstSeenDate: string | null;
  lastSeenDate: string | null;
  isNew?: boolean;
  clicks: number;
  impressions: number;
  /** Percent, two decimals. */
  ctr: number;
  position: number | null;
  change: number | null;
};

type GscPageRowFields = Pick<
  ProjectPageRow,
  "id" | "url" | "title" | "clicks" | "impressions" | "ctr" | "position"
> & { change: number | null; isNew?: boolean };

describe("Bing responses against the Google shapes", () => {
  it("keeps the overview fields assignable", () => {
    expectTypeOf<BingOverviewData>().toExtend<GscOverviewFields>();
    expectTypeOf<BingTrendPoint>().toExtend<GscTrendPoint>();
  });

  it("keeps the query row fields assignable", () => {
    expectTypeOf<BingQueryRow>().toExtend<GscQueryRowFields>();
  });

  it("keeps the page row fields assignable", () => {
    expectTypeOf<BingPageRow>().toExtend<GscPageRowFields>();
  });

  it("adds Bing's own fields next to the shared ones", () => {
    const row: BingQueryRow = {
      id: "wasser",
      query: "wasser",
      clicks: 1,
      impressions: 10,
      ctr: 10,
      position: 3.2,
      clickPosition: 2.1,
      change: 0.4,
      firstSeenDate: "2026-09-05",
      lastSeenDate: "2026-12-05",
      isNew: false,
    };
    expect(Object.keys(row)).toEqual(
      expect.arrayContaining(["position", "clickPosition", "change"]),
    );
  });
});
