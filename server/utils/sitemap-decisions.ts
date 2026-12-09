import { projectSitemapCuid } from "~~/shared/utils/project-sitemap-paths";

import type { SitemapRow } from "#server/services/sitemaps/report";

/** The part of a stored decision this needs; the repository owns the row. */
export type SitemapDecision = {
  url: string;
  origin: string;
  state: string;
  createdAt: Date;
};

export function urlPath(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

/**
 * What the user decided on top of what the crawler found: a sitemap added by
 * hand is listed even before it was read, an ignored one is marked, a removed
 * one is dropped.
 */
export function applyDecisions(
  read: SitemapRow[],
  decisions: SitemapDecision[],
  projectCuid: string,
): SitemapRow[] {
  const decisionByUrl = new Map(decisions.map((row) => [row.url, row]));
  const listed = new Set(read.map((row) => row.url));

  const rows = read.flatMap((row): SitemapRow[] => {
    const decision = decisionByUrl.get(row.url);
    if (!decision) return [row];
    if (decision.state === "removed") return [];
    return [
      {
        ...row,
        sources:
          decision.origin === "manual" ? [{ kind: "manual" }] : row.sources,
        state: decision.state === "ignored" ? "ignored" : "active",
      },
    ];
  });

  // A sitemap not in `read` has no recent read to show: one added by hand and
  // not read yet, or an ignored one whose last read is older than the window.
  const unread = decisions
    .filter(
      (decision) =>
        !listed.has(decision.url) &&
        (decision.origin === "manual"
          ? decision.state !== "removed"
          : decision.state === "ignored"),
    )
    .map((decision): SitemapRow => ({
      url: decision.url,
      cuid: projectSitemapCuid(projectCuid, decision.url),
      isIndex: false,
      submitted: decision.createdAt.toISOString().split("T")[0]!,
      discovered: 0,
      indexed: 0,
      status: "warn",
      sources:
        decision.origin === "manual"
          ? [{ kind: "manual" }]
          : [{ kind: "path", ref: urlPath(decision.url) }],
      state: decision.state === "ignored" ? "ignored" : "active",
    }))
    .sort((a, b) => a.url.localeCompare(b.url));

  return [...rows, ...unread];
}
