import type { SerpFeatureFlag } from "~~/shared/types/serp-rankings";

/* The short names every SERP feature view shares. Most are the same in both
   languages; use `serpFeatureLabel` where a translator is at hand. */
export const SERP_FEATURE_LABELS: Record<SerpFeatureFlag, string> = {
  featured_snippet: "Snippet",
  people_also_ask: "PAA",
  local_pack: "Local",
  map: "Map",
  knowledge_graph: "Knowledge",
  images: "Bilder",
  video: "Video",
  shopping: "Shopping",
  top_stories: "News",
  related_searches: "Related",
  ai_overview: "AI",
  sitelinks: "Sitelinks",
  compare_sites: "Websites",
};

/** The label in the app's language. */
export const serpFeatureLabel = (
  t: (key: string) => string,
  feature: SerpFeatureFlag,
) =>
  feature === "images"
    ? t("detail.serpFeature.images")
    : SERP_FEATURE_LABELS[feature];
