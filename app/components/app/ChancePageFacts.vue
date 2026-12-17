<script setup lang="ts">
/*
 * The page behind a panel of Striking Distance: what the last audit found,
 * how it measures in Lighthouse, what Google says about its index state and
 * which tracked keywords rank with it. Read on demand, per page.
 */
import { coverageKey } from "~/utils/google-index";
import { stampText } from "~/utils/gsc-period";
import { formatPosition } from "~/utils/prototype-format";
import { CHANGE_CLASS, serpPositionChange } from "~/utils/search-chances";
import { sectionState } from "~/utils/section-state";
import type { PageFacts } from "~~/shared/types/page-facts";

const props = defineProps<{
  projectId: string;
  /** `null`: the panel has no page to show. */
  url: string | null;
}>();

const { t, locale } = useI18n();
const localePath = useLocalePath();

const { data, status, refresh } = useSectionResource<PageFacts>(
  props.projectId,
  "page-facts",
  computed(() =>
    props.url ? new URLSearchParams({ url: props.url }).toString() : "",
  ),
);
const state = computed(() => sectionState(status.value, data.value));

const day = (iso: string) => stampText(iso, locale.value).split(",")[0];
const decimal = (value: number, digits: number) =>
  new Intl.NumberFormat(locale.value, {
    maximumFractionDigits: digits,
  }).format(value);

const RATING_CLASS = {
  good: "text-green",
  "needs-improvement": "text-amber",
  poor: "text-red",
} as const;

const OPEN_SHOWN = 4;
const openPoints = computed(() => data.value?.onpage?.open ?? []);

const index = computed(() => {
  const google = data.value?.googleIndex;
  if (!google) return null;
  const key = google.coverageState ? coverageKey(google.coverageState) : null;
  return {
    text: key
      ? t(`googleIndex.coverage.${key}`)
      : (google.coverageState ??
        t(
          google.indexed === null
            ? "googleIndex.status.unknown"
            : google.indexed
              ? "googleIndex.status.indexed"
              : "googleIndex.status.notIndexed",
        )),
    indexed: google.indexed,
    crawled: google.lastCrawlTime ? day(google.lastCrawlTime) : null,
  };
});

const keywordPath = (id: string) =>
  localePath(`/project/${props.projectId}/serp-tracking/rankings/${id}`);
</script>

<template>
  <section v-if="url" class="mt-7">
    <h3 class="text-[13.5px] font-medium text-fg-2">
      {{ $t("chances.facts.title") }}
    </h3>

    <p v-if="state === 'loading'" class="mt-3 text-sm text-fg-3">
      {{ $t("chances.loading") }}
    </p>
    <div v-else-if="state === 'failed' || !data" class="mt-3 text-sm">
      <p class="text-fg-2">{{ $t("chances.failed") }}</p>
      <RhButton class="mt-2" variant="secondary" @click="refresh()">
        {{ $t("chances.reload") }}
      </RhButton>
    </div>
    <dl
      v-else
      class="mt-3 grid grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)] gap-x-4 gap-y-3 text-[13.5px]"
    >
      <dt class="text-fg-3">{{ $t("chances.facts.onpage") }}</dt>
      <dd class="min-w-0 text-fg">
        <template v-if="data.onpage">
          <p class="flex items-center gap-2">
            <AppWebsiteCheckLight
              :state="
                openPoints.some((point) => point.state === 'red')
                  ? 'red'
                  : openPoints.length
                    ? 'yellow'
                    : 'green'
              "
              decorative
            />
            {{
              openPoints.length
                ? $t("chances.facts.openPoints", {
                    open: openPoints.length,
                    total: data.onpage.checked,
                  })
                : $t("chances.facts.noOpenPoints")
            }}
          </p>
          <ul v-if="openPoints.length" class="mt-1 space-y-0.5 text-fg-2">
            <li
              v-for="point in openPoints.slice(0, OPEN_SHOWN)"
              :key="point.checkId"
            >
              {{ $t(`audit.checks.${point.checkId}.title`) }}
            </li>
            <li v-if="openPoints.length > OPEN_SHOWN" class="text-fg-3">
              {{
                $t("chances.facts.morePoints", {
                  count: openPoints.length - OPEN_SHOWN,
                })
              }}
            </li>
          </ul>
          <p v-if="data.onpage.title" class="mt-1.5 break-words text-fg-2">
            <span class="text-fg-3">{{ $t("chances.facts.pageTitle") }}</span>
            {{ data.onpage.title }}
          </p>
          <p v-if="data.onpage.h1" class="mt-0.5 break-words text-fg-2">
            <span class="text-fg-3">H1</span> {{ data.onpage.h1 }}
          </p>
          <p v-if="!data.onpage.metaDescription" class="mt-0.5 text-fg-2">
            <span class="text-fg-3">{{ $t("chances.facts.meta") }}</span>
            {{ $t("chances.facts.missing") }}
          </p>
        </template>
        <span v-else class="text-fg-3">{{
          $t("chances.facts.notAudited")
        }}</span>
      </dd>

      <dt class="text-fg-3">Lighthouse</dt>
      <dd class="min-w-0 text-fg">
        <ul v-if="data.lighthouse.length" class="space-y-1">
          <li
            v-for="run in data.lighthouse"
            :key="run.device"
            class="tabular-nums"
          >
            <span class="text-fg-3">{{
              $t(`chances.facts.device.${run.device}`)
            }}</span>
            <span v-if="run.performance !== null" class="ml-2">{{
              $t("chances.facts.score", { score: Math.round(run.performance) })
            }}</span>
            <span v-if="run.lcp !== null" class="ml-3">
              LCP
              <span :class="run.lcpRating ? RATING_CLASS[run.lcpRating] : ''">{{
                $t("chances.facts.seconds", { value: decimal(run.lcp, 1) })
              }}</span>
            </span>
            <span v-if="run.cls !== null" class="ml-3">
              CLS
              <span :class="run.clsRating ? RATING_CLASS[run.clsRating] : ''">{{
                decimal(run.cls, 2)
              }}</span>
            </span>
            <span v-if="run.tbt !== null" class="ml-3">
              TBT {{ decimal(Math.round(run.tbt), 0) }} ms
            </span>
          </li>
        </ul>
        <span v-else class="text-fg-3">{{
          $t("chances.facts.notMeasured")
        }}</span>
      </dd>

      <dt class="text-fg-3">{{ $t("chances.facts.google") }}</dt>
      <dd class="min-w-0 text-fg">
        <template v-if="index">
          {{ index.text }}
          <span v-if="index.crawled" class="text-fg-3">
            {{ $t("chances.facts.crawled", { date: index.crawled }) }}
          </span>
        </template>
        <span v-else class="text-fg-3">{{
          $t("chances.facts.notChecked")
        }}</span>
      </dd>

      <template v-if="data.keywords.length">
        <dt class="text-fg-3">{{ $t("chances.facts.keywords") }}</dt>
        <dd class="min-w-0">
          <ul class="space-y-1">
            <li
              v-for="keyword in data.keywords"
              :key="keyword.id"
              class="flex items-baseline justify-between gap-3"
            >
              <NuxtLink
                class="rh-link min-w-0 break-words"
                :to="keywordPath(keyword.id)"
                >{{ keyword.keyword }}</NuxtLink
              >
              <span class="shrink-0 tabular-nums text-fg">
                {{
                  keyword.position === null
                    ? "–"
                    : formatPosition(keyword.position, locale)
                }}
                <span
                  v-if="serpPositionChange(keyword.change)"
                  class="ml-0.5 text-[12.5px]"
                  :class="
                    CHANGE_CLASS[serpPositionChange(keyword.change)!.tone]
                  "
                  >{{ serpPositionChange(keyword.change)!.text }}</span
                >
              </span>
            </li>
          </ul>
        </dd>
      </template>
    </dl>
  </section>
</template>
