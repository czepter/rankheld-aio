export type ProjectPagePathRow = {
  id: string;
  url: string;
};

/**
 * Ranking URLs come from the SERP measurement, project page URLs from the
 * crawl — the same page can differ by a trailing slash between the two. Strip
 * it (and surrounding whitespace) on both sides before joining them.
 */
export function normalizePageUrl(url: string) {
  return url.trim().replace(/\/+$/, "");
}

export function projectPagePath(projectId: string, page: ProjectPagePathRow) {
  if (!page.id) {
    throw new Error("Page CUID is required to build a project page path.");
  }

  return `/project/${projectId}/onpage/pages/${encodeURIComponent(page.id)}`;
}
