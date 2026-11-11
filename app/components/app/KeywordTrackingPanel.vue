<script setup lang="ts">
import type { KeywordRankingDetail } from "~~/shared/types/serp-rankings";
import {
  SERP_FETCH_FREQUENCIES,
  type SerpFetchFrequency,
} from "~~/shared/utils/serp-fetch-frequency";
import {
  BE_SURE_GAP_MS,
  BE_SURE_MAX_CHAIN_MS,
  SERP_MEASURE_MODES,
  type SerpMeasureMode,
} from "~~/shared/utils/serp-measure-mode";

const props = defineProps<{
  detail: KeywordRankingDetail;
  groups: { id: string; name: string }[];
  pages: { id: string; url: string }[];
}>();

const emit = defineEmits<{
  patch: [
    patch: {
      groupId?: string | null;
      targetPageId?: string | null;
      fetchFrequency?: SerpFetchFrequency;
      measureMode?: SerpMeasureMode;
      active?: boolean;
    },
  ];
}>();

// The DTO carries targetPageUrl, not targetPageId — map back through the
// options list, the same way the old in-cell select on the keywords page did.
const currentTargetPageId = computed(
  () => props.pages.find((p) => p.url === props.detail.targetPageUrl)?.id ?? "",
);

function onTargetPage(event: Event) {
  emit("patch", {
    targetPageId: (event.target as HTMLSelectElement).value || null,
  });
}

function onGroup(event: Event) {
  emit("patch", { groupId: (event.target as HTMLSelectElement).value || null });
}

function onFrequency(event: Event) {
  emit("patch", {
    fetchFrequency: (event.target as HTMLSelectElement)
      .value as SerpFetchFrequency,
  });
}

function onMeasureMode(event: Event) {
  emit("patch", {
    measureMode: (event.target as HTMLSelectElement).value as SerpMeasureMode,
  });
}

const measureModeHelpParams = {
  gapMinutes: BE_SURE_GAP_MS / 60_000,
  maxHours: BE_SURE_MAX_CHAIN_MS / 3_600_000,
};
</script>

<template>
  <div class="space-y-3">
    <h2 class="text-sm font-semibold">
      {{ $t("serp.detail.tracking.title") }}
    </h2>

    <div class="space-y-1">
      <label class="text-xs text-muted-foreground" for="tracking-target-page">
        {{ $t("serp.detail.tracking.targetPage") }}
      </label>
      <select
        id="tracking-target-page"
        class="h-8 w-full rounded-sm border border-border bg-secondary px-2 text-xs"
        :value="currentTargetPageId"
        @change="onTargetPage"
      >
        <option value="">
          {{ $t("serp.detail.tracking.targetPageNone") }}
        </option>
        <option v-for="p in pages" :key="p.id" :value="p.id">
          {{ p.url }}
        </option>
      </select>
    </div>

    <div class="space-y-1">
      <label class="text-xs text-muted-foreground" for="tracking-group">
        {{ $t("serp.detail.tracking.group") }}
      </label>
      <select
        id="tracking-group"
        class="h-8 w-full rounded-sm border border-border bg-secondary px-2 text-xs"
        :value="detail.groupId ?? ''"
        @change="onGroup"
      >
        <option
          value=""
          :disabled="detail.groupId !== null && !detail.groupIsManual"
        >
          {{ $t("serp.detail.tracking.groupNone") }}
        </option>
        <option v-for="g in groups" :key="g.id" :value="g.id">
          {{ g.name
          }}{{
            g.id === detail.groupId && !detail.groupIsManual
              ? ` (${$t("serp.keywordsPage.groupRuleMatched")})`
              : ""
          }}
        </option>
      </select>
    </div>

    <div class="space-y-1">
      <label class="text-xs text-muted-foreground" for="tracking-frequency">
        {{ $t("serp.detail.tracking.frequency") }}
      </label>
      <select
        id="tracking-frequency"
        class="h-8 w-full rounded-sm border border-border bg-secondary px-2 text-xs"
        :value="detail.fetchFrequency"
        @change="onFrequency"
      >
        <option
          v-for="tier in SERP_FETCH_FREQUENCIES"
          :key="tier"
          :value="tier"
        >
          {{ $t(`serp.keywordsPage.frequencyLabels.${tier}`) }}
        </option>
      </select>
    </div>

    <div class="space-y-1">
      <label class="text-xs text-muted-foreground" for="tracking-measure-mode">
        {{ $t("measureMode.label") }}
      </label>
      <select
        id="tracking-measure-mode"
        class="h-8 w-full rounded-sm border border-border bg-secondary px-2 text-xs"
        :value="detail.measureMode"
        @change="onMeasureMode"
      >
        <option v-for="mode in SERP_MEASURE_MODES" :key="mode" :value="mode">
          {{ $t(`measureMode.labels.${mode}`) }}
        </option>
      </select>
      <p class="text-xs text-muted-foreground">
        {{
          $t(`measureMode.help.${detail.measureMode}`, measureModeHelpParams)
        }}
      </p>
    </div>

    <dl class="space-y-1 border-t border-border pt-3 text-xs">
      <div class="flex justify-between">
        <dt class="text-muted-foreground">
          {{ $t("serp.detail.tracking.device") }}
        </dt>
        <dd>
          {{
            detail.device === "mobile"
              ? $t("serp.device.mobile")
              : $t("serp.device.desktop")
          }}
        </dd>
      </div>
      <div class="flex justify-between">
        <dt class="text-muted-foreground">
          {{ $t("serp.detail.tracking.location") }}
        </dt>
        <dd class="tabular-nums">
          {{ detail.locationCode }} · {{ detail.languageCode }}
        </dd>
      </div>
    </dl>

    <Button
      variant="outline"
      size="sm"
      class="w-full"
      @click="emit('patch', { active: !detail.active })"
    >
      {{
        detail.active
          ? $t("serp.detail.tracking.pause")
          : $t("serp.detail.tracking.reactivate")
      }}
    </Button>
  </div>
</template>
