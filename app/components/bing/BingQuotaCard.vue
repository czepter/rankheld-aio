<script setup lang="ts">
import {
  bingQuotaView,
  type BingQuotaAnswer,
  type BingQuotaView,
} from "~/utils/bing-section";
import type { SectionState } from "~/utils/section-state";

/*
 * What may still be submitted today: the number left, the daily limit when
 * Bing gave one, and a bar of what is used. The answer comes from Bing, so the
 * card says when it is not there and shows a dash instead of a guess.
 */
const props = defineProps<{
  quota: BingQuotaAnswer | null;
  state: SectionState;
}>();

const { locale } = useI18n();
const view = computed<BingQuotaView>(() =>
  bingQuotaView(props.quota, locale.value),
);
/* The bar fills with what is left, as in the settings tile. */
const leftPct = computed(() =>
  view.value.used === null ? 0 : (1 - view.value.used) * 100,
);
</script>

<template>
  <RhCard data-bing-quota :data-section-state="state">
    <h2 class="text-[15px] font-medium text-fg">
      {{ $t("bing.submit.quota") }}
    </h2>
    <p v-if="state === 'loading'" class="mt-3 text-sm text-fg-2">
      {{ $t("bing.loading") }}
    </p>
    <p
      v-else-if="state === 'failed'"
      class="mt-3 text-sm text-destructive"
      role="alert"
    >
      {{ $t("bing.submit.errors.quotaUnavailable") }}
    </p>
    <div v-else class="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
      <p class="text-[26px] leading-none font-medium text-fg tabular-nums">
        {{ view.remaining }}
        <small v-if="view.limit" class="text-[15px] font-normal text-fg-2">{{
          $t("bing.submit.quotaOf", { limit: view.limit.count })
        }}</small>
      </p>
      <div
        v-if="view.used !== null"
        class="w-full max-w-[260px] min-w-[120px] flex-1"
      >
        <RhMeter :pct="leftPct" />
      </div>
      <p
        v-if="quota && !view.canSubmit"
        class="w-full text-sm text-amber"
        role="status"
      >
        {{ $t("bing.submit.errors.noWrite") }}
      </p>
    </div>
  </RhCard>
</template>
