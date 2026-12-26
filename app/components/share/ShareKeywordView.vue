<script setup lang="ts">
import {
  shareAddress,
  shareDay,
  shareLanguage,
  sharePath,
} from "~/utils/share-view";
import {
  unknownRankHint,
  unknownRankLabel,
  unknownRankText,
} from "~/utils/unknown-rank";
import {
  DELTA_TONE_CLASS,
  deltaTone,
  formatPointNumber,
} from "~~/shared/utils/rh-delta";

import type { SerpFeatureFlag } from "~~/shared/types/serp-rankings";
import type { ShareKeywordData } from "~~/shared/types/share";

const props = defineProps<{
  data: ShareKeywordData;
  from: string;
  to: string;
}>();

const { t, locale } = useI18n();

const FEATURES: Array<{ key: string; flags: SerpFeatureFlag[] }> = [
  { key: "aiOverview", flags: ["ai_overview"] },
  { key: "local", flags: ["local_pack", "map"] },
  { key: "images", flags: ["images"] },
  { key: "questions", flags: ["people_also_ask"] },
  { key: "ads", flags: ["paid"] },
];
/** Where the shared domain stands in one kind of block. */
function standing(flags: SerpFeatureFlag[]) {
  const found = props.data.features.filter((item) => flags.includes(item.flag));
  if (found.length === 0) return t("sharePage.noBlock");
  const own = found.filter((item) => item.owned);
  if (own.length > 0) {
    const ranks = own.flatMap((item) => item.rank ?? []);
    return ranks.length > 0
      ? t("sharePage.place", { rank: Math.min(...ranks) })
      : t("sharePage.inBlock");
  }
  /* A block without item data says nothing about who stands in it. */
  return found.every((item) => item.owned === null)
    ? "—"
    : t("sharePage.notInBlock");
}
const features = computed(() =>
  FEATURES.map(({ key, flags }) => ({
    key,
    label: t(`sharePage.feature.${key}`),
    value: standing(flags),
  })),
);

const measured = computed(
  () => props.data.lastMeasuredOn !== null || props.data.history.length > 0,
);
const ranked = computed(() =>
  props.data.history.some((point) => point.position !== null),
);
/* At the depth the list was checked to: one that ended at 30 says "not in the
   top 30" (RANKH-169). */
const notRankedTo = (checkedDepth: number | null | undefined) =>
  t("sharePage.notRanked", {
    depth: Math.min(
      props.data.measurementDepth,
      checkedDepth ?? props.data.measurementDepth,
    ),
  });
const notRanked = computed(() => notRankedTo(props.data.checkedDepth));
/* Why the chart is empty. A day whose list ended early is no proof that the
   page was not ranking. */
const unrankedText = computed(() => {
  if (props.data.history.length === 0) {
    return t("sharePage.noMeasurementInPeriod");
  }
  const open = props.data.history.findLast((point) => point.unknown);
  return open
    ? unknownRankText(t, open.checkedDepth)
    : notRankedTo(props.data.history.at(-1)?.checkedDepth);
});
const positionValue = computed(() => {
  if (props.data.position !== null) return String(props.data.position);
  return props.data.positionUnknown ? unknownRankLabel(t) : "—";
});
const positionNote = computed(() => {
  const { position, positionUnknown, checkedDepth, lastMeasuredOn } =
    props.data;
  if (position !== null || !lastMeasuredOn) return undefined;
  return positionUnknown ? unknownRankHint(t, checkedDepth) : notRanked.value;
});
/* A change against an unknown or missing current place is no "±0". */
const change = computed(() =>
  props.data.position === null ? null : props.data.change,
);
const bestOn = computed(() => {
  const best = props.data.bestPosition;
  /* Without one, `find` would name the first day without a position. */
  if (best === null) return undefined;
  return props.data.history.find((point) => point.position === best)?.date;
});
const series = computed(() => [
  {
    key: "position",
    name: t("sharePage.position"),
    color: "blue" as const,
    points: props.data.history.map((point) => ({
      date: point.date,
      value: point.position,
    })),
  },
]);
</script>

<template>
  <ShareHeading :title="data.keyword">
    <RhChip v-if="data.location">{{ data.location }}</RhChip>
    <RhChip>{{ shareLanguage(data.language, locale) }}</RhChip>
    <RhChip>{{ t(`sharePage.device.${data.device}`) }}</RhChip>
    <RhChip v-if="data.lastMeasuredOn">
      {{
        t("sharePage.measured", {
          date: shareDay(data.lastMeasuredOn, locale),
        })
      }}
    </RhChip>
  </ShareHeading>

  <RhCard v-if="!measured">
    <p class="text-sm text-fg-2">{{ t("sharePage.noMeasurement") }}</p>
  </RhCard>

  <template v-else>
    <RhDetailKpiStrip fit :cells="4">
      <template #cells>
        <RhKpi
          :label="t('sharePage.position')"
          :value="positionValue"
          :note="positionNote"
        />
        <RhKpi
          :label="t('sharePage.change')"
          :value="formatPointNumber(change, locale)"
          :value-class="DELTA_TONE_CLASS[deltaTone(change)]"
        />
        <RhKpi
          :label="t('sharePage.bestPosition')"
          :value="data.bestPosition === null ? '—' : String(data.bestPosition)"
          :note="bestOn ? shareDay(bestOn, locale) : undefined"
        />
        <RhKpi
          class="max-xl:col-span-full max-xl:!border-l-0 max-xl:!pl-0"
          :label="t('sharePage.rankingPage')"
          :value="data.rankingUrl ? sharePath(data.rankingUrl) : '—'"
          value-class="!text-[15px] font-mono wrap-anywhere text-fg"
        />
      </template>
    </RhDetailKpiStrip>

    <RhCard class="mt-5">
      <h2 class="mb-3 text-[17px] font-medium text-fg">
        {{ t("sharePage.position") }}
      </h2>
      <p v-if="!ranked" class="text-sm text-fg-2">
        {{ unrankedText }}
      </p>
      <template v-else>
        <RhLineChart
          :start-date="from"
          :end-date="to"
          :series="series"
          :locale="locale"
          :height="260"
          :summary="
            t('sharePage.positionSummary', {
              from: shareDay(from, locale),
              to: shareDay(to, locale),
            })
          "
          :end-label="false"
          inverted
        />
        <!-- The drawing's values for a screen reader. -->
        <table class="sr-only">
          <caption>
            {{
              t("sharePage.position")
            }}
          </caption>
          <thead>
            <tr>
              <th scope="col">{{ t("sharePage.date") }}</th>
              <th scope="col">{{ t("sharePage.position") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="point in data.history" :key="point.date">
              <th scope="row">{{ shareDay(point.date, locale) }}</th>
              <td>
                {{
                  point.position ??
                  (point.unknown
                    ? unknownRankText(t, point.checkedDepth)
                    : notRankedTo(point.checkedDepth))
                }}
              </td>
            </tr>
          </tbody>
        </table>
      </template>
    </RhCard>

    <template v-if="data.lastMeasuredOn">
      <h2 class="mt-8 mb-2.5 text-[17px] font-medium text-fg">
        {{ t("sharePage.features") }}
      </h2>
      <RhDetailKpiStrip fit :items="features" />

      <h2 class="mt-8 mb-2.5 text-[17px] font-medium text-fg">
        {{
          t("sharePage.resultsOn", {
            date: shareDay(data.lastMeasuredOn, locale),
          })
        }}
      </h2>
      <RhCard>
        <p v-if="data.results.length === 0" class="text-sm text-fg-2">
          {{ t("sharePage.noResults") }}
        </p>
        <ol v-else>
          <li
            v-for="(row, index) in data.results"
            :key="index"
            class="grid grid-cols-[26px_minmax(0,1fr)] gap-2.5 border-b border-line-soft py-3 last:border-b-0 sm:grid-cols-[40px_minmax(0,1fr)] sm:gap-3"
            :class="row.isOwn ? 'rounded-md bg-blue/10' : ''"
          >
            <span class="text-right text-[15px] text-fg-2">{{
              row.position
            }}</span>
            <span class="min-w-0">
              <span
                class="block text-[14.5px] wrap-anywhere text-fg"
                :class="row.isOwn ? 'font-semibold' : ''"
              >
                <span v-if="row.isOwn" class="sr-only"
                  >{{ t("sharePage.ownResult") }}:
                </span>
                {{ row.title }}
              </span>
              <span class="mt-0.5 block text-[13px] wrap-anywhere text-fg-2">{{
                shareAddress(row.url)
              }}</span>
            </span>
          </li>
        </ol>
      </RhCard>
    </template>
  </template>
</template>
