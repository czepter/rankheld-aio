<script setup lang="ts">
import {
  SERP_FETCH_FREQUENCIES,
  type SerpFetchFrequency,
} from "~~/shared/utils/serp-fetch-frequency";
import {
  formatUsdEstimate,
  type ShownBulkCostEstimate,
} from "~~/shared/utils/serp-cost-estimate";
import { MAX_BULK_TRACKED_KEYWORD_IDS } from "~~/shared/utils/tracked-keyword-bulk";

const props = defineProps<{
  count: number;
  groups: { id: string; name: string }[];
  pages: { id: string; url: string }[];
  /** Maximum selectable ids allowed for bulk actions (defaults to 200). */
  maxCount?: number;
  /** Monthly cost effect of the selection; null while loading or unavailable. */
  estimate?: ShownBulkCostEstimate | null;
  /** True while a cost estimate request for the current selection is in flight. */
  estimatePending?: boolean;
  /** True when the last cost estimate request failed. */
  estimateFailed?: boolean;
}>();

const { t, locale } = useI18n();

const limit = computed(() => props.maxCount ?? MAX_BULK_TRACKED_KEYWORD_IDS);
const tooManySelected = computed(() => props.count > limit.value);
const estimateReady = computed(
  () =>
    !tooManySelected.value &&
    !props.estimatePending &&
    !props.estimateFailed &&
    props.estimate != null,
);
const showEstimateFailed = computed(
  () =>
    !tooManySelected.value &&
    Boolean(props.estimateFailed) &&
    !props.estimatePending,
);

function usd(value: number) {
  return formatUsdEstimate(value, locale.value);
}

// The frequency select fires on change, so the amount has to be in the option
// text: there is no later step at which to show it.
function frequencyOptionLabel(tier: SerpFetchFrequency) {
  const label = t(`serp.keywordsPage.frequencyLabels.${tier}`);
  if (!props.estimate?.byFrequency) return label;
  return t("costEstimate.frequencyOption", {
    label,
    amount: usd(props.estimate.byFrequency[tier].worstCaseUsd),
  });
}

const emit = defineEmits<{
  "assign-group": [groupId: string | null];
  "assign-target-page": [targetPageId: string | null];
  "set-frequency": [frequency: SerpFetchFrequency];
  "set-active": [active: boolean];
  clear: [];
}>();

const NONE = "__none__";
const groupOptions = computed(() => [
  { value: NONE, label: t("serp.keywordsPage.bulkBar.removeGroup") },
  ...props.groups.map((g) => ({ value: g.id, label: g.name })),
]);
const pageOptions = computed(() => [
  { value: NONE, label: t("serp.keywordsPage.bulkBar.removeTargetPage") },
  ...props.pages.map((p) => ({ value: p.id, label: p.url })),
]);
const frequencyOptions = computed(() =>
  SERP_FETCH_FREQUENCIES.map((tier) => ({
    value: tier,
    label: frequencyOptionLabel(tier),
  })),
);
</script>

<template>
  <div
    class="flex flex-wrap items-center gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-2"
    role="region"
    :aria-label="$t('serp.keywordsPage.bulkBar.selectedCount', { count })"
  >
    <span class="text-sm font-medium">
      {{ $t("serp.keywordsPage.bulkBar.selectedCount", { count }) }}
    </span>

    <AppActionSelect
      :label="$t('serp.keywordsPage.bulkBar.assignGroup')"
      :options="groupOptions"
      :disabled="tooManySelected"
      @pick="emit('assign-group', $event === NONE ? null : $event)"
    />
    <AppActionSelect
      class="max-w-64"
      :label="$t('serp.keywordsPage.bulkBar.assignTargetPage')"
      :options="pageOptions"
      :disabled="tooManySelected"
      @pick="emit('assign-target-page', $event === NONE ? null : $event)"
    />
    <AppActionSelect
      :label="$t('serp.keywordsPage.bulkBar.setFrequency')"
      :options="frequencyOptions"
      :disabled="!estimateReady"
      @pick="emit('set-frequency', $event as SerpFetchFrequency)"
    />

    <Button
      variant="outline"
      size="sm"
      :disabled="tooManySelected"
      @click="emit('set-active', false)"
    >
      {{ $t("serp.keywordsPage.bulkBar.pause") }}
    </Button>
    <Button
      variant="outline"
      size="sm"
      :disabled="!estimateReady"
      @click="emit('set-active', true)"
    >
      {{ $t("serp.keywordsPage.bulkBar.reactivate") }}
    </Button>

    <Button variant="ghost" size="sm" class="ml-auto" @click="emit('clear')">
      {{ $t("serp.keywordsPage.bulkBar.clear") }}
    </Button>

    <p
      v-if="tooManySelected"
      class="basis-full text-xs text-destructive"
      role="alert"
    >
      {{
        $t("serp.keywordsPage.bulkBar.tooManySelected", {
          max: limit,
          count,
        })
      }}
    </p>
    <p
      v-else-if="showEstimateFailed"
      class="basis-full text-xs text-destructive"
      role="alert"
    >
      {{ $t("serp.keywordsPage.bulkBar.estimateFailed") }}
    </p>
    <p
      v-else-if="estimate?.current && estimate.reactivate"
      class="basis-full text-xs text-muted-foreground"
      role="status"
    >
      {{
        $t("costEstimate.bulkCurrent", {
          amount: usd(estimate.current.worstCaseUsd),
        })
      }}
      <template v-if="estimate.reactivate.worstCaseUsd > 0">
        ·
        {{
          $t("costEstimate.bulkReactivate", {
            amount: usd(estimate.reactivate.worstCaseUsd),
          })
        }}
      </template>
      <template v-if="estimate.current.worstCaseUsd > 0">
        ·
        {{
          $t("costEstimate.bulkPause", {
            amount: usd(estimate.current.worstCaseUsd),
          })
        }}
      </template>
    </p>
  </div>
</template>
