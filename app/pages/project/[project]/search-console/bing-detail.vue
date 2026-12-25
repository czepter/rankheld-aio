<script setup lang="ts">
import type {
  BingPageDetailResponse,
  BingQueryDetailResponse,
} from "~~/shared/types/bing";
import { bingWeeksRange } from "~/utils/bing-section";
import { dayWithYear } from "~/utils/gsc-period";
import {
  formatOptionalPosition,
  formatInt,
  formatPct,
} from "~/utils/prototype-format";
import { sectionState } from "~/utils/section-state";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "nav.searchConsole.bing",
});

/* The weekly history of one query or one page as Bing reports it. */

const route = useRoute();
const { t, locale } = useI18n();
const localePath = useLocalePath();
const projectId = route.params.project as string;
const listLabels = useRhListLabels();

const { projects } = await useProjectData();
const project = computed(
  () => projects.value.find((item) => item.id === projectId) ?? null,
);
if (!project.value) {
  throw createError({
    statusCode: 404,
    message: t("overview.projectNotFound"),
  });
}

const one = (value: unknown) =>
  (Array.isArray(value) ? value[0] : value) as string | undefined;
const subject = computed(() => {
  const query = one(route.query.query) ?? "";
  const url = one(route.query.url) ?? "";
  return query
    ? { kind: "query" as const, value: query }
    : { kind: "page" as const, value: url };
});
if (!subject.value.value) {
  throw createError({ statusCode: 404, message: "Not found" });
}
useHead({
  title: () => `${subject.value.value} – ${project.value?.name ?? ""}`,
});

/* The period of the list the user came from travels along. */
const search = computed(() => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(route.query)) {
    if (key === "query" || key === "url" || key === "source") continue;
    if (typeof value === "string") params.set(key, value);
  }
  params.set(
    subject.value.kind === "query" ? "query" : "url",
    subject.value.value,
  );
  return params.toString();
});
const request = await useSectionResource<
  BingQueryDetailResponse | BingPageDetailResponse
>(projectId, `bing/${subject.value.kind}`, search);

const answer = computed(() =>
  request.data.value?.connected ? request.data.value : null,
);
const state = computed(() =>
  sectionState(request.status.value, request.data.value),
);
const weeksText = computed(() => {
  if (!answer.value) return undefined;
  const range = bingWeeksRange(answer.value.weeks, locale.value);
  return range ? t("searchPerformance.bingWeeks", range) : undefined;
});

const columns = computed(() => [
  { key: "week", label: t("bing.detail.week") },
  ...(["clicks", "impressions", "ctr", "position"] as const).map((name) => ({
    key: name,
    label: t(`bing.queries.short.${name}`),
    align: "right" as const,
  })),
  {
    key: "clickPosition",
    label: t("bing.queries.clickPosition"),
    align: "right" as const,
  },
]);
const rows = computed(() =>
  (answer.value?.series ?? []).map((point) => ({
    week: dayWithYear(point.date.slice(0, 10), locale.value),
    weekSort: point.date,
    clicks: formatInt(point.clicks, locale.value),
    clicksSort: point.clicks,
    impressions: formatInt(point.impressions, locale.value),
    impressionsSort: point.impressions,
    ctr: formatPct(point.ctr, locale.value),
    ctrSort: point.ctr,
    position: formatOptionalPosition(point.position, locale.value),
    positionSort: point.position,
    clickPosition: formatOptionalPosition(point.clickPosition, locale.value),
    clickPositionSort: point.clickPosition,
  })),
);
const sortValueFor = (row: Record<string, unknown>, columnKey: string) =>
  row[`${columnKey}Sort`] as number | string | null;
const backTo = computed(() => {
  const { query: _q, url: _u, ...rest } = route.query;
  const target = subject.value.kind === "query" ? "queries" : "pages";
  return {
    path: localePath(`/project/${projectId}/search-console/${target}`),
    query: rest,
  };
});
</script>

<template>
  <div class="px-4 pt-5 pb-14 md:px-[34px] md:pt-[30px]">
    <RhPageHeader :title="subject.value" :description="weeksText" />
    <NuxtLink :to="backTo" class="rh-link mt-3 inline-block text-[14.5px]">
      {{ $t("bing.detail.back") }}
    </NuxtLink>

    <BingConnectGate :project-id="projectId" class="mt-[30px]">
      <RhListTable
        :columns="columns"
        :rows="rows"
        :state="state"
        nulls-last
        :sort-value-for="sortValueFor"
        :initial-sort="{ columnKey: 'week', direction: 'desc' }"
        :empty-text="$t('bing.detail.empty')"
        :labels="listLabels"
        data-bing-detail
      />
    </BingConnectGate>
  </div>
</template>
