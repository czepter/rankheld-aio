<script setup lang="ts">
import type { SerpFeatureFlag } from "~~/shared/types/serp-rankings";

const props = withDefaults(
  defineProps<{
    feature: SerpFeatureFlag;
    present?: boolean;
    /** When set, overrides `present` styling with a 3-state ownership badge. */
    ownership?: "owned" | "present" | "absent";
  }>(),
  { present: true, ownership: undefined },
);

const state = computed<"owned" | "present" | "absent">(() => {
  if (props.ownership) return props.ownership;
  return props.present ? "present" : "absent";
});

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
    class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium"
    :class="{
      'border-primary bg-primary text-primary-foreground': state === 'owned',
      'border-primary/30 bg-primary/10 text-primary': state === 'present',
      'border-border text-muted-foreground line-through': state === 'absent',
    }"
  ><Icon v-if="state === 'owned'" name="lucide:check" class="size-3" aria-hidden="true" />{{ label }}</span>
</template>
