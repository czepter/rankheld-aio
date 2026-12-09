import { describe, expect, it } from "vitest";

import { applyDecisions } from "#server/utils/sitemap-decisions";
import { projectSitemapCuid } from "~~/shared/utils/project-sitemap-paths";

import type { SitemapRow } from "#server/services/sitemaps/report";
import type { ProjectSitemapRow } from "#server/repositories/project-sitemap.repo";

const A = "https://example.com/sitemap.xml";
const B = "https://example.com/sitemap_index.xml";
const C = "https://example.com/extra.xml";

const read = (url: string): SitemapRow => ({
  url,
  cuid: projectSitemapCuid("p", url),
  isIndex: false,
  submitted: "2026-12-01",
  lastRead: "2026-12-01",
  discovered: 5,
  indexed: 5,
  status: "ok",
  sources: [{ kind: "path", ref: new URL(url).pathname }],
  state: "active",
});

const decision = (
  url: string,
  origin: ProjectSitemapRow["origin"],
  state: ProjectSitemapRow["state"],
): ProjectSitemapRow => ({
  projectId: 1,
  url,
  origin,
  state,
  createdAt: new Date("2026-12-02T10:00:00Z"),
  updatedAt: new Date("2026-12-02T10:00:00Z"),
});

describe("applyDecisions", () => {
  it("leaves what the user did not touch as it was read", () => {
    expect(applyDecisions([read(A)], [], "p")).toEqual([read(A)]);
  });

  it("marks an ignored sitemap and keeps what was read from it", () => {
    const [row] = applyDecisions(
      [read(A)],
      [decision(A, "detected", "ignored")],
      "p",
    );
    expect(row).toMatchObject({ url: A, state: "ignored", discovered: 5 });
    expect(row!.sources).toEqual([{ kind: "path", ref: "/sitemap.xml" }]);
  });

  it("drops a removed sitemap", () => {
    expect(
      applyDecisions(
        [read(A), read(B)],
        [decision(B, "detected", "removed")],
        "p",
      ).map((row) => row.url),
    ).toEqual([A]);
  });

  it("names a hand-added sitemap as such, and lists it before it is read", () => {
    const rows = applyDecisions(
      [read(A)],
      [decision(A, "manual", "active"), decision(C, "manual", "active")],
      "p",
    );
    expect(rows.map((row) => [row.url, row.sources])).toEqual([
      [A, [{ kind: "manual" }]],
      [C, [{ kind: "manual" }]],
    ]);
    expect(rows[1]).toMatchObject({
      cuid: projectSitemapCuid("p", C),
      discovered: 0,
      submitted: "2026-12-02",
    });
    expect(rows[1]).not.toHaveProperty("lastRead");
  });

  it("does not bring back a removed hand-added sitemap", () => {
    expect(applyDecisions([], [decision(C, "manual", "removed")], "p")).toEqual(
      [],
    );
  });

  it("keeps an ignored sitemap whose last read has aged out of the window", () => {
    const [row] = applyDecisions([], [decision(A, "detected", "ignored")], "p");
    expect(row).toMatchObject({ url: A, state: "ignored" });
  });
});
