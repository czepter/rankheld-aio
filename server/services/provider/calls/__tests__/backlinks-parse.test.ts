import { describe, expect, it } from "vitest";

import { parseBacklinkHistory, parseBacklinkSummary } from "../backlinks-parse";

const wrap = (result: unknown[] | null) => ({
  status_code: 20000,
  tasks: [{ status_code: 20000, result }],
});

describe("parseBacklinkSummary", () => {
  it("reads the figures, the target's spam score sits under info", () => {
    const answer = parseBacklinkSummary(
      wrap([
        {
          target: "example.com",
          rank: 41,
          backlinks: 1200,
          backlinks_spam_score: 12,
          broken_backlinks: 0,
          broken_pages: 3,
          referring_domains: 80,
          referring_pages: 400,
          info: { target_spam_score: 5 },
        },
      ]),
    );
    expect(answer.found).toBe(true);
    expect(answer.values).toEqual({
      backlinks: 1200,
      referringDomains: 80,
      referringPages: 400,
      brokenBacklinks: 0,
      brokenPages: 3,
      rank: 41,
      backlinksSpamScore: 12,
      targetSpamScore: 5,
    });
  });

  it("keeps a figure that is missing or not a number as null, a real 0 as 0", () => {
    const answer = parseBacklinkSummary(
      wrap([{ backlinks: 0, rank: "41", referring_domains: null }]),
    );
    expect(answer.values.backlinks).toBe(0);
    expect(answer.values.rank).toBeNull();
    expect(answer.values.referringDomains).toBeNull();
    expect(answer.values.brokenPages).toBeNull();
  });

  it("is not found without a result row", () => {
    expect(parseBacklinkSummary(wrap([])).found).toBe(false);
    expect(parseBacklinkSummary(wrap(null)).found).toBe(false);
    expect(parseBacklinkSummary(null).found).toBe(false);
    expect(
      Object.values(parseBacklinkSummary(wrap([])).values).every(
        (v) => v === null,
      ),
    ).toBe(true);
  });
});

describe("parseBacklinkHistory", () => {
  const item = (date: string, over: Record<string, unknown> = {}) => ({
    type: "backlinks_history",
    date,
    backlinks: 100,
    referring_domains: 10,
    new_backlinks: 5,
    lost_backlinks: 2,
    new_referring_domains: 1,
    lost_referring_domains: 0,
    ...over,
  });

  it("returns one point per month, oldest first, from the date's month", () => {
    const answer = parseBacklinkHistory(
      wrap([
        {
          items: [
            item("2026-11-30 00:00:00 +00:00"),
            item("2026-10-01 00:00:00 +00:00", { backlinks: 90 }),
          ],
        },
      ]),
    );
    expect(answer.points.map((p) => p.month)).toEqual(["2026-10", "2026-11"]);
    expect(answer.points[0]).toMatchObject({
      backlinks: 90,
      referringDomains: 10,
      newBacklinks: 5,
      lostReferringDomains: 0,
    });
  });

  it("takes the later date when two items share a month", () => {
    const answer = parseBacklinkHistory(
      wrap([
        {
          items: [
            item("2026-10-01 00:00:00 +00:00", { backlinks: 1 }),
            item("2026-10-31 00:00:00 +00:00", { backlinks: 2 }),
          ],
        },
      ]),
    );
    expect(answer.points).toHaveLength(1);
    expect(answer.points[0]!.backlinks).toBe(2);
  });

  it("reads new and lost before May 2021 as unknown: the provider reports 0 there", () => {
    const answer = parseBacklinkHistory(
      wrap([
        {
          items: [
            item("2021-04-30 00:00:00 +00:00", { new_backlinks: 0 }),
            item("2021-05-31 00:00:00 +00:00", { new_backlinks: 0 }),
          ],
        },
      ]),
    );
    expect(answer.points[0]).toMatchObject({
      month: "2021-04",
      newBacklinks: null,
      lostBacklinks: null,
      backlinks: 100,
    });
    expect(answer.points[1]).toMatchObject({
      month: "2021-05",
      newBacklinks: 0,
    });
  });

  it("skips items without a readable date and finds nothing in an empty answer", () => {
    expect(
      parseBacklinkHistory(
        wrap([{ items: [{ backlinks: 1 }, item("garbage")] }]),
      ).found,
    ).toBe(false);
    expect(parseBacklinkHistory(wrap([])).found).toBe(false);
  });
});
