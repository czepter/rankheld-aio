<script setup lang="ts">
import { unknownRankHint, unknownRankLabel } from "~/utils/unknown-rank";
import type {
  KeywordRankingDetail,
  SerpSnapshot,
  TrackedKeywordDto,
} from "~~/shared/types/serp-rankings";
import {
  useAddKeywordsPaid,
  type AddKeywordsBody,
} from "~/composables/useAddKeywordsPaid";
import { SYSTEM_TRACKING_DEFAULTS } from "~/utils/account-tracking";
import { relatedSearches } from "~/utils/serp-snapshot-insights";

/* Searches Google lists as related. A tracked one links to its keyword page
   with its position; the others can be tracked in place, with this keyword's
   place and language, after the price is confirmed. */
const props = defineProps<{
  projectId: string;
  snapshot: SerpSnapshot;
  detail: Pick<KeywordRankingDetail, "locationCode" | "languageCode">;
  tracked: readonly TrackedKeywordDto[];
  /** The keyword page of a tracked keyword. */
  pathFor: (id: string) => string;
}>();

const emit = defineEmits<{ (e: "tracked"): void }>();

const { t } = useI18n();

const rows = computed(() =>
  relatedSearches(props.snapshot, props.tracked, props.detail),
);

/* The search whose confirm step is open. */
const selected = ref<string | null>(null);
const { data: accountTracking } = useAccountTracking();

const add = useAddKeywordsPaid({
  projectId: props.projectId,
  input: (): AddKeywordsBody => ({
    keywords: selected.value ? [selected.value] : [],
    locationCode: props.detail.locationCode,
    languageCode: props.detail.languageCode,
  }),
  frequency: () =>
    accountTracking.value?.defaults.fetchFrequency ??
    SYSTEM_TRACKING_DEFAULTS.fetchFrequency,
  onDone: () => {
    selected.value = null;
    /* The list reloads; the row turns into the tracked state with it. */
    emit("tracked");
  },
});

const busy = computed(
  () => add.paid.phase === "estimating" || add.paid.phase === "running",
);

async function track(query: string) {
  if (busy.value) return;
  add.paid.cancel();
  selected.value = query;
  /* The action drops a price as soon as its input changes, hence the tick. */
  await nextTick();
  await add.paid.open();
}
</script>

<template>
  <RhRowList
    v-if="rows.length > 0"
    :title="t('serp.detail.relatedSearches.title')"
  >
    <dl class="mt-1 divide-y divide-line-soft">
      <div v-for="row in rows" :key="row.query" class="py-2.5 text-sm">
        <div class="flex items-baseline justify-between gap-4">
          <dt class="min-w-0 [overflow-wrap:anywhere]">
            <NuxtLink
              v-if="row.tracked"
              :to="pathFor(row.tracked.id)"
              class="text-blue-ink hover:underline"
              >{{ row.query }}</NuxtLink
            >
            <span v-else class="text-fg-2">{{ row.query }}</span>
          </dt>
          <dd class="shrink-0 text-right">
            <span
              v-if="
                row.tracked?.position === null && row.tracked.positionUnknown
              "
              class="text-fg-2"
              :title="unknownRankHint(t, row.tracked.checkedDepth)"
              >{{ unknownRankLabel(t) }}</span
            >
            <span v-else-if="row.tracked" class="text-fg">{{
              row.tracked.position === null
                ? t("serp.detail.relatedSearches.unranked")
                : t("detail.keyword.rail.shortPosition", {
                    position: row.tracked.position,
                  })
            }}</span>
            <AppCapabilityGate v-else capability="project.spend">
              <button
                type="button"
                class="cursor-pointer text-blue-ink hover:underline disabled:cursor-default disabled:text-fg-3 disabled:no-underline"
                :disabled="busy || !!add.paid.blocked"
                @click="track(row.query)"
              >
                {{
                  selected === row.query && add.paid.phase === "running"
                    ? t("serp.detail.relatedSearches.tracking")
                    : t("serp.detail.relatedSearches.track")
                }}
              </button>
            </AppCapabilityGate>
          </dd>
        </div>
        <AppAddKeywordsConfirm
          v-if="selected === row.query && !row.tracked"
          class="mt-2"
          :add="add"
        />
      </div>
    </dl>
    <!-- The buttons are disabled then, so the reason shows here. -->
    <AppAddKeywordsConfirm
      v-if="!selected && add.paid.blocked?.kind === 'accountMonth'"
      class="mt-2"
      :add="add"
      block-note
    />
  </RhRowList>
</template>
