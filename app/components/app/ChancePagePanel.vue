<script setup lang="ts">
/* One page of Striking Distance: the calculation and its top queries. */
import {
  displayProjectRelativeUrl,
  formatInt,
  formatPosition,
} from "~/utils/prototype-format";
import { pageParts } from "~/utils/search-chances";
import type { SearchOpportunityRow } from "~~/shared/types/search-opportunities";
import type { TrackedKeywordListResponse } from "~~/shared/types/serp-rankings";
import type { OpportunityValueBasis } from "~~/shared/utils/opportunity-score";
import { normalizeSerpKeyword } from "~~/shared/utils/serp-keyword-normalize";

const props = defineProps<{
  projectId: string;
  row: SearchOpportunityRow;
  basis: OpportunityValueBasis | null;
  domain: string;
}>();

const { t, locale } = useI18n();
const parts = computed(() =>
  pageParts(t, props.row, props.basis, locale.value),
);
const path = computed(() =>
  displayProjectRelativeUrl(props.row.pageUrl, props.domain),
);

/* Only what is not tracked yet is offered, matched like the SERP column. */
const { data: trackedList, refresh: refreshTracked } =
  useSectionResource<TrackedKeywordListResponse>(
    props.projectId,
    "tracked-keywords",
  );
const untracked = computed(() => {
  if (!trackedList.value) return [];
  const known = new Set(
    trackedList.value.keywords
      .filter((entry) => entry.active)
      .map((entry) => normalizeSerpKeyword(entry.keyword)),
  );
  return props.row.topQueries
    .map((entry) => entry.query)
    .filter((query) => !known.has(normalizeSerpKeyword(query)));
});
const price = useTrackEstimate(props.projectId, untracked);

const noteOpen = ref(false);
useReturnFocus(noteOpen);

/* Where the panel takes the list's place, the list moves the focus here. */
const heading = ref<HTMLElement | null>(null);
defineExpose({
  focusHeading: () => heading.value?.focus({ preventScroll: true }),
});
</script>

<template>
  <div class="rounded-xl bg-card px-[22px] py-5 shadow-card">
    <div class="flex items-start justify-between gap-4">
      <div class="min-w-0">
        <h2
          ref="heading"
          tabindex="-1"
          class="text-[19px] font-medium break-words text-fg focus-visible:outline-2 focus-visible:outline-ring"
        >
          {{ row.pageTitle || path }}
        </h2>
        <p class="mt-1 font-mono text-[13px] break-all text-fg-2">{{ path }}</p>
        <p class="mt-1.5 text-[13px] text-fg-3">
          {{
            $t(
              row.demand.candidateQueries === 1
                ? "chances.bandQueriesOne"
                : "chances.bandQueries",
              { count: formatInt(row.demand.candidateQueries, locale) },
            )
          }}
        </p>
      </div>
      <p class="shrink-0 whitespace-nowrap">
        <span
          class="text-[34px] leading-none font-medium text-fg tabular-nums"
          >{{ row.score }}</span
        >
        <span class="ml-1 text-[13px] text-fg-3">{{
          $t("chances.of100")
        }}</span>
      </p>
    </div>

    <AppChanceParts
      class="mt-6"
      :parts="parts"
      :rank-heading="$t('chances.rankAmongPages')"
    />

    <AppChancePageFacts :project-id="projectId" :url="row.pageUrl" />

    <h3 class="mt-6 text-[15px] font-medium text-fg md:sr-only">
      {{ $t("chances.topQueries") }}
    </h3>
    <div v-if="row.topQueries.length" class="mt-3 overflow-x-auto md:mt-6">
      <table class="rh-table w-full border-collapse text-[13.5px]">
        <thead>
          <tr class="border-b border-line text-fg-2">
            <th class="pr-3 pb-2.5 text-left font-medium">
              {{ $t("chances.query") }}
            </th>
            <th class="pr-3 pb-2.5 text-right font-medium">
              {{ $t("chances.impressions") }}
            </th>
            <th class="pr-3 pb-2.5 text-right font-medium">
              {{ $t("chances.clicks") }}
            </th>
            <th class="pb-2.5 text-right font-medium">
              {{ $t("chances.positionColumn") }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="query in row.topQueries"
            :key="query.query"
            class="border-b border-line-soft last:border-b-0"
          >
            <td class="py-2 pr-3 break-words">{{ query.query }}</td>
            <td class="py-2 pr-3 text-right tabular-nums">
              {{ formatInt(query.impressions, locale) }}
            </td>
            <td class="py-2 pr-3 text-right tabular-nums">
              {{ formatInt(query.clicks, locale) }}
            </td>
            <td class="py-2 text-right tabular-nums">
              {{ formatPosition(query.position, locale) }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="mt-5 flex flex-wrap items-center gap-2">
      <template v-if="untracked.length">
        <AppCapabilityGate
          capability="project.spend"
          :label="$t('chances.track')"
        >
          <AppTrackKeywordDialog
            :project-id="projectId"
            :initial-keywords="untracked"
            :trigger-label="$t('chances.track')"
            trigger-variant="secondary"
            @tracked="refreshTracked()"
          />
        </AppCapabilityGate>
        <span v-if="price.first.value" class="text-[12.5px] text-fg-2">{{
          price.first.value
        }}</span>
      </template>
      <AppCapabilityGate capability="project.write" :label="$t('chances.note')">
        <RhButton variant="secondary" @click="noteOpen = true">
          {{ $t("chances.note") }}
        </RhButton>
      </AppCapabilityGate>
    </div>
    <AppNoteCreateDialog
      v-model:open="noteOpen"
      :project-id="projectId"
      :default-pages="[row.pageUrl]"
    />
  </div>
</template>
