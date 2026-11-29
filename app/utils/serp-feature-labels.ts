import type { SerpFeatureFlag } from "~~/shared/types/serp-rankings";

// Shared by SerpFeatureBadge and KeywordSerpFeatureCell. Neither of those
// components routes these through i18n `t()` yet, so `images` stays
// hardcoded to the German "Bilder" label even in the English locale — a
// pre-existing bug, not something this shared map fixes.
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
