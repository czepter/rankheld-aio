import { describe, expect, it } from "vitest";

import {
  EMPTY_LISTING_PATH,
  type GscSitemapEventRow,
} from "#server/repositories/gsc-sitemap-event.repo";

import type { SitemapRow } from "../report";
import { applySearchConsole } from "../search-console";

const row = (url: string, extra: Partial<SitemapRow> = {}): SitemapRow => ({
  url,
  cuid: `cuid-${url}`,
  isIndex: false,
  submitted: "2026-11-01",
  discovered: 10,
  indexed: 10,
  status: "ok",
  sources: [{ kind: "path", ref: "/sitemap.xml" }],
  state: "active",
  ...extra,
});

const listed = (
  path: string,
  extra: Partial<GscSitemapEventRow> = {},
): GscSitemapEventRow => ({
  projectId: 1,
  gscPropertyId: 1,
  path,
  capturedAt: new Date("2026-12-01T03:30:00Z"),
  lastSubmitted: new Date("2026-10-15T08:00:00Z"),
  lastDownloaded: new Date("2026-11-30T02:00:00Z"),
  isPending: false,
  isSitemapsIndex: false,
  errors: 0,
  warnings: 0,
  submittedUrls: 40,
  ...extra,
});

describe("applySearchConsole", () => {
  it("leaves the rows alone when Search Console has not listed anything", () => {
    const rows = [row("https://example.com/sitemap.xml")];
    expect(applySearchConsole(rows, [], "p")).toEqual(rows);
  });

  it("shows every sitemap as not listed when the newest run listed nothing", () => {
    const [only, ...rest] = applySearchConsole(
      [row("https://example.com/sitemap.xml")],
      [listed(EMPTY_LISTING_PATH)],
      "p",
    );
    expect(rest).toEqual([]);
    expect(only?.searchConsole).toMatchObject({
      listed: false,
      checkedAt: "2026-12-01T03:30:00.000Z",
    });
  });

  it("matches by URL, ignoring a trailing slash", () => {
    const [matched] = applySearchConsole(
      [row("https://example.com/sitemap.xml")],
      [listed("https://example.com/sitemap.xml/", { errors: 2, warnings: 1 })],
      "p",
    );
    expect(matched?.searchConsole).toEqual({
      listed: true,
      sentAt: "2026-10-15",
      lastRead: "2026-11-30",
      errors: 2,
      warnings: 1,
      checkedAt: "2026-12-01T03:30:00.000Z",
    });
  });

  it("marks a known sitemap that Google does not list as not sent", () => {
    const result = applySearchConsole(
      [row("https://example.com/other.xml")],
      [listed("https://example.com/sitemap.xml")],
      "p",
    );
    expect(result[0]?.searchConsole).toMatchObject({
      listed: false,
      errors: 0,
    });
  });

  it("adds a sitemap only Search Console knows, marked with its source", () => {
    const result = applySearchConsole(
      [row("https://example.com/known.xml")],
      [
        listed("https://example.com/known.xml"),
        listed("https://example.com/only-in-gsc.xml", {
          errors: 1,
          isSitemapsIndex: true,
        }),
      ],
      "project-cuid",
    );
    expect(result).toHaveLength(2);
    expect(result[1]).toMatchObject({
      url: "https://example.com/only-in-gsc.xml",
      sources: [{ kind: "search-console" }],
      status: "error",
      isIndex: true,
      discovered: 40,
      lastRead: "2026-11-30",
    });
  });
});
