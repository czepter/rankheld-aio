<script setup lang="ts">
import type { SerpFeatureFlag } from "~~/shared/types/serp-rankings";

const props = withDefaults(
  defineProps<{ feature: SerpFeatureFlag; present?: boolean }>(),
  { present: true },
);

const FEATURE_LABELS: Record<SerpFeatureFlag, string> = {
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
};

const label = computed(() => FEATURE_LABELS[props.feature]);
</script>

<template>
  <span
    class="inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium"
    :class="
      props.present
        ? 'border-primary/30 bg-primary/10 text-primary'
        : 'border-border text-muted-foreground line-through'
    "
  >{{ label }}</span>
</template>
