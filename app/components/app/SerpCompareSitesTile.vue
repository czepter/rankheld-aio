<script setup lang="ts">
import { compareSitesTile } from "~/utils/serp-compare-sites";
import type { KeywordRankingDetail } from "~~/shared/types/serp-rankings";

const props = defineProps<{
  summary: KeywordRankingDetail["compareSites"];
}>();

const { t } = useI18n();

const tile = computed(() => compareSitesTile(props.summary));
</script>

<template>
  <div class="prototype-card min-w-0 space-y-2 p-4">
    <h2 class="text-sm font-semibold">
      {{ t("serp.features.compareSites") }}
    </h2>
    <p v-if="tile.period" class="text-sm tabular-nums text-foreground">
      {{ t(tile.period.key, tile.period.params) }}
    </p>
    <p v-if="tile.placement" class="text-xs tabular-nums text-foreground">
      {{ t(tile.placement.key, tile.placement.params) }}
    </p>
    <a
      v-if="tile.link"
      :href="tile.link.href"
      target="_blank"
      rel="noopener noreferrer"
      class="block min-w-0 break-all text-xs text-foreground underline underline-offset-2"
      >{{ tile.link.label }}</a
    >
    <p class="text-xs text-muted-foreground">
      {{ t("serp.compareSites.explainer") }}
    </p>
  </div>
</template>
