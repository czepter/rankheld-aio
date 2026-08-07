<script setup lang="ts">
import { computed } from "vue";
import type { SerpFeatureFlag } from "~~/shared/types/serp-rankings";
import { SERP_FEATURE_LABELS } from "~/utils/serp-feature-labels";

const props = defineProps<{ features: SerpFeatureFlag[] }>();

const { t } = useI18n();

// Present on every keyword in practice, so it separates nothing. It stays on
// the DTO and on the detail page; it just earns no row space here.
const HIDDEN_FEATURES: SerpFeatureFlag[] = ["related_searches"];

const VISIBLE_LIMIT = 3;

const relevant = computed(() =>
  props.features.filter((feature) => !HIDDEN_FEATURES.includes(feature)),
);

const visible = computed(() => relevant.value.slice(0, VISIBLE_LIMIT));

const overflow = computed(() =>
  Math.max(0, relevant.value.length - VISIBLE_LIMIT),
);

const allTitle = computed(() =>
  t("serp.keywordsPage.serpFeatures.allTitle", {
    list: relevant.value
      .map((feature) => SERP_FEATURE_LABELS[feature])
      .join(", "),
  }),
);
</script>

<template>
  <div
    v-if="relevant.length > 0"
    class="flex flex-col gap-0.5 text-[11px] leading-tight text-muted-foreground"
    :title="allTitle"
  >
    <span v-for="feature in visible" :key="feature">{{
      SERP_FEATURE_LABELS[feature]
    }}</span>
    <span v-if="overflow > 0" class="text-muted-foreground/70">{{
      t("serp.keywordsPage.serpFeatures.more", { count: overflow })
    }}</span>
  </div>
  <span v-else class="text-[11px] text-muted-foreground/70">{{
    t("serp.keywordsPage.serpFeatures.none")
  }}</span>
</template>
