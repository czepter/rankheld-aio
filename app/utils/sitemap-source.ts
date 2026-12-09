import type { SitemapSource } from "~~/shared/types/sitemap";

type Translate = (key: string, named?: Record<string, unknown>) => string;

/* Where a sitemap was found, as one sentence per place. */
export const sitemapSourceLabel = (
  t: Translate,
  source: SitemapSource,
): string =>
  t(
    `detail.sitemap.sources.${source.kind}`,
    "ref" in source ? { ref: source.ref } : undefined,
  );

export const sitemapSourcesLabel = (
  t: Translate,
  sources: SitemapSource[] | undefined,
): string =>
  sources?.length
    ? sources.map((source) => sitemapSourceLabel(t, source)).join(", ")
    : t("detail.sitemap.sources.unknown");
