<script setup lang="ts">
/* One tracked keyword on position 4 to 20: the calculation, both devices and its pages. */
import { stampText } from "~/utils/gsc-period";
import {
  displayProjectRelativeUrl,
  formatInt,
  formatPosition,
} from "~/utils/prototype-format";
import { serpKeywordParts } from "~/utils/search-chances";
import { sectionState } from "~/utils/section-state";
import type {
  SerpOpportunityDetail,
  SerpOpportunityRow,
} from "~~/shared/types/serp-opportunities";
import type { StrikingDistanceSerp } from "~~/shared/types/striking-distance";
import { projectPagePath } from "~/utils/project-page-paths";

const props = defineProps<{
  projectId: string;
  row: SerpOpportunityRow;
  domain: string;
}>();
const emit = defineEmits<{ tracked: [] }>();

const { t, locale } = useI18n();
const localePath = useLocalePath();
const chartPosition = (value: number) => formatPosition(value, locale.value);

const detailQuery = computed(() => {
  const params = new URLSearchParams({ keyword: props.row.keyword });
  params.set("location", String(props.row.locationCode));
  params.set("language", props.row.languageCode);
  return params.toString();
});

const { data, status, refresh } = useSectionResource<SerpOpportunityDetail>(
  props.projectId,
  "search-console/opportunities/serp-keyword",
  detailQuery,
);
const state = computed(() => sectionState(status.value, data.value));
const parts = computed(() => serpKeywordParts(t, props.row, locale.value));
const path = (url: string) => displayProjectRelativeUrl(url, props.domain);

const serp = computed<StrikingDistanceSerp>(() => ({
  desktop: props.row.desktop,
  mobile: props.row.mobile,
  searchVolume: props.row.searchVolume,
  rankingUrl: props.row.rankingUrl,
  fetchFrequency: props.row.fetchFrequency,
  lastMeasuredAt: props.row.lastMeasuredAt,
}));

const subtitle = computed(() => {
  const place = props.row.locationName?.split(",")[0];
  const frequency = t(
    `serp.keywordsPage.frequencyLabels.${props.row.fetchFrequency}`,
  ).toLocaleLowerCase(locale.value);
  const last = props.row.lastMeasuredAt
    ? t("chances.serp.schedule", {
        frequency,
        date: stampText(props.row.lastMeasuredAt, locale.value).split(",")[0],
      })
    : t("chances.serp.scheduleNew", { frequency });
  return [place, last].filter(Boolean).join(" · ");
});

const series = computed(() => {
  const positions = data.value?.serpPositions;
  return [
    ...(positions?.desktop
      ? [
          {
            key: "desktop",
            name: t("chances.serp.desktop"),
            color: "blue" as const,
            points: positions.desktop.map((day) => ({
              date: day.date,
              value: day.position,
            })),
          },
        ]
      : []),
    ...(positions?.mobile
      ? [
          {
            key: "mobile",
            name: t("chances.serp.mobile"),
            color: "orange" as const,
            points: positions.mobile.map((day) => ({
              date: day.date,
              value: day.position,
            })),
          },
        ]
      : []),
  ];
});
const hasPositions = computed(() =>
  series.value.some((line) =>
    line.points.some((point) => point.value !== null),
  ),
);

const keywordPath = computed(() => {
  const id =
    props.row.desktop?.trackedKeywordId ?? props.row.mobile?.trackedKeywordId;
  return id
    ? localePath(`/project/${props.projectId}/serp-tracking/rankings/${id}`)
    : null;
});
const pagePath = computed(() =>
  props.row.rankingPageId && props.row.rankingUrl
    ? localePath(
        projectPagePath(props.projectId, {
          id: props.row.rankingPageId,
          url: props.row.rankingUrl,
        }),
      )
    : null,
);

const noteOpen = ref(false);
useReturnFocus(noteOpen);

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
          {{ row.keyword }}
        </h2>
        <p
          v-if="row.rankingUrl"
          class="mt-1 font-mono text-[13px] break-all text-fg-2"
        >
          {{ path(row.rankingUrl) }}
        </p>
        <p class="mt-1.5 text-[13px] text-fg-3">{{ subtitle }}</p>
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

    <AppChanceSerpBlock
      class="mt-5"
      :project-id="projectId"
      :keyword="row.keyword"
      :serp="serp"
      @tracked="emit('tracked')"
    />

    <AppChanceParts
      class="mt-6"
      :parts="parts"
      :rank-heading="$t('chances.serp.rankAmong')"
    />

    <h3 class="mt-7 text-[13.5px] font-medium text-fg-2">
      {{ $t("chances.serp.positionPerDay") }}
    </h3>
    <p v-if="state === 'loading'" class="mt-3 text-sm text-fg-3">
      {{ $t("chances.loading") }}
    </p>
    <div v-else-if="state === 'failed'" class="mt-3 text-sm">
      <p class="text-fg-2">{{ $t("chances.failed") }}</p>
      <RhButton class="mt-2" variant="secondary" @click="refresh()">
        {{ $t("chances.reload") }}
      </RhButton>
    </div>
    <template v-else>
      <RhLineChart
        v-if="hasPositions && data!.window"
        class="mt-2"
        :start-date="data!.window.startDate"
        :end-date="data!.window.endDate"
        :series="series"
        inverted
        axis="position"
        :height="180"
        :format="chartPosition"
        :locale="locale"
        :summary="$t('chances.serp.chartSummary', { query: row.keyword })"
      />
      <p v-else class="mt-3 text-sm text-fg-3">{{ $t("chances.noData") }}</p>

      <h3 class="mt-6 text-[13.5px] font-medium text-fg-2">
        {{ $t("chances.serp.gsc") }}
      </h3>
      <div v-if="data!.gsc.pages.length" class="mt-3 overflow-x-auto">
        <table class="rh-table w-full border-collapse text-[13.5px]">
          <thead>
            <tr class="border-b border-line text-fg-2">
              <th class="pr-3 pb-2.5 text-left font-medium">
                {{ $t("chances.page") }}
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
              v-for="page in data!.gsc.pages"
              :key="page.url"
              class="border-b border-line-soft last:border-b-0"
            >
              <td class="py-2.5 pr-3 font-mono text-[13px] break-all">
                {{ path(page.url) }}
              </td>
              <td class="py-2.5 pr-3 text-right tabular-nums">
                {{ formatInt(page.impressions, locale) }}
              </td>
              <td class="py-2.5 pr-3 text-right tabular-nums">
                {{ formatInt(page.clicks, locale) }}
              </td>
              <td class="py-2.5 text-right tabular-nums">
                {{ formatPosition(page.position, locale) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else class="mt-3 text-sm text-fg-3">
        {{ $t("chances.serp.noImpressions") }}
      </p>
    </template>

    <div class="mt-5 flex flex-wrap items-center gap-2">
      <RhButton v-if="keywordPath" variant="secondary" :to="keywordPath">
        {{ $t("chances.serp.openKeyword") }}
      </RhButton>
      <RhButton variant="secondary" @click="noteOpen = true">
        {{ $t("chances.note") }}
      </RhButton>
      <RhButton v-if="pagePath" variant="secondary" :to="pagePath">
        {{ $t("chances.serp.openPage") }}
      </RhButton>
    </div>
    <AppNoteCreateDialog
      v-model:open="noteOpen"
      :project-id="projectId"
      :default-keywords="[row.keyword]"
    />
  </div>
</template>
