import { describe, expect, it } from "vitest";

import {
  crawlDay,
  googleState,
  isProblemPage,
  ownCheck,
  type PageListRow,
} from "./onpage-pages-list";

const page = (over: Partial<PageListRow> = {}): PageListRow => ({
  id: "p",
  url: "https://a.de/",
  title: null,
  statusCode: 200,
  metaRobots: null,
  robotsBlocked: false,
  lastStatusCheckAt: null,
  googleVerdict: null,
  googleInspectedAt: null,
  clicks: 0,
  ...over,
});

const checked = { googleInspectedAt: "2026-12-11T08:00:00.000Z" };

describe("OnPage page list rules", () => {
  it("keeps never checked apart from unreadable", () => {
    expect(googleState(page())).toBe("notChecked");
    expect(googleState(page(checked))).toBe("unknown");
    expect(googleState(page({ ...checked, googleVerdict: "PASS" }))).toBe(
      "indexed",
    );
  });

  it("calls a bad answer, noindex or no listing a problem", () => {
    expect(isProblemPage(page())).toBe(false);
    expect(isProblemPage(page({ statusCode: 404 }))).toBe(true);
    expect(ownCheck(page({ metaRobots: "noindex" }))).toBe("noindex");
    expect(isProblemPage(page({ metaRobots: "noindex" }))).toBe(true);
    expect(isProblemPage(page({ ...checked, googleVerdict: "NEUTRAL" }))).toBe(
      true,
    );
  });

  it("dates the crawl by its newest check", () => {
    expect(crawlDay([page()])).toBeNull();
    expect(
      crawlDay([
        page({ lastStatusCheckAt: "2026-12-01T10:00:00.000Z" }),
        page({ lastStatusCheckAt: "2026-12-11T10:00:00.000Z" }),
      ]),
    ).toBe("11. Dezember");
  });
});
