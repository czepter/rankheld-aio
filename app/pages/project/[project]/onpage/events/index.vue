<script setup lang="ts">
import type {
  OnpageEventCategory,
  OnpageEventsResponse,
  OnpageEventSeverity,
} from "~~/shared/types/onpage-events";
import { formatIsoDay } from "~~/shared/utils/detail-format";
import {
  berlinDay,
  categoryLabel,
  CATEGORY_ORDER,
  eventBars,
  eventKpis,
  eventsCsv,
  groupByDay,
  matchesFilters,
  severityCounts,
  type EventFilters,
} from "~/utils/onpage-events";
import { displayDomain } from "~/utils/prototype-format";
import { sectionState, stateText } from "~/utils/section-state";
import { exportFileName } from "~~/shared/utils/table-export";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "nav.onpage.events",
});

const PAGE_SIZE = 25;

const route = useRoute();
const localePath = useLocalePath();
const { t } = useI18n();
const projectId = route.params.project as string;

const { projects } = await useProjectData();
const domain = computed(() => {
  const project = projects.value.find((item) => item.id === projectId);
  return project ? displayDomain(project.domain) : "";
});

/* ── Data ──────────────────────────────────────────────────────────────── */

const days = ref("7");
const group = ref("all");

const query = computed(() => {
  const params = new URLSearchParams({ days: days.value });
  if (group.value !== "all") params.set("group", group.value);
  return params.toString();
});

const request = await useSectionResource<OnpageEventsResponse>(
  projectId,
  "onpage-events",
  query,
);
const state = computed(() =>
  sectionState(request.status.value, request.data.value),
);
const response = computed(() =>
  state.value === "ready" ? request.data.value : null,
);

const periodOptions = ["7", "30", "90"].map((value) => ({
  value,
  label: t("onpageEvents.period", { n: value }),
}));

const periodDays = computed(() => Number(days.value));

/* ── Filters ───────────────────────────────────────────────────────────── */

const severity = ref<EventFilters["severity"]>("all");
const category = ref<EventFilters["category"]>("all");
const text = ref("");

const filters = computed<EventFilters>(() => ({
  severity: severity.value,
  category: category.value,
  text: text.value,
}));

const events = computed(() => response.value?.events ?? []);
const filtered = computed(() =>
  events.value.filter((event) => matchesFilters(event, filters.value)),
);

const counts = computed(() => severityCounts(events.value, filters.value));
const segments = computed(() => [
  {
    value: "all",
    label: t("onpageEvents.all"),
    count: counts.value.all.toLocaleString("de-DE"),
  },
  {
    value: "err",
    label: t("onpageEvents.kpi.err"),
    count: counts.value.err.toLocaleString("de-DE"),
  },
  {
    value: "warn",
    label: t("onpageEvents.kpi.warn"),
    count: counts.value.warn.toLocaleString("de-DE"),
  },
  {
    value: "info",
    label: t("onpageEvents.kpi.info"),
    count: counts.value.info.toLocaleString("de-DE"),
  },
]);

const categoryOptions = computed(() => [
  { value: "all", label: t("onpageEvents.all") },
  ...CATEGORY_ORDER.map((value) => ({
    value,
    label: categoryLabel(value, t),
  })),
]);
const groupOptions = computed(() => [
  { value: "all", label: t("onpageEvents.all") },
  ...(response.value?.groups ?? []).map((item) => ({
    value: item.cuid,
    label: item.name,
  })),
]);

/* ── Rows ──────────────────────────────────────────────────────────────── */

const shown = ref(PAGE_SIZE);
watch([filters, query], () => {
  shown.value = PAGE_SIZE;
});

const now = new Date();
const visible = computed(() => filtered.value.slice(0, shown.value));
const dayGroups = computed(() => groupByDay(visible.value, now, t));
const kpis = computed(() =>
  response.value
    ? eventKpis(
        response.value.counts,
        response.value.previousCounts,
        periodDays.value,
        t,
        eventBars(
          response.value.events,
          {
            days: periodDays.value,
            now,
            truncated: response.value.truncated,
          },
          t,
        ),
      )
    : [],
);

/* ── Notes ─────────────────────────────────────────────────────────────── */

/* The timeline can only start where the data does. Said only when that is
   inside the period shown; before that the period itself is the start. */
const startNote = computed(() => {
  const earliest = response.value?.earliestDataDate;
  if (!earliest) return null;
  const periodStart = berlinDay(now.getTime() - periodDays.value * 86_400_000);
  return earliest > periodStart
    ? t("onpageEvents.startNote", { date: formatIsoDay(earliest) })
    : null;
});

/* ── Export ────────────────────────────────────────────────────────────── */

function exportCsv() {
  const file = new Blob([eventsCsv(filtered.value, domain.value, t)], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = exportFileName(
    domain.value,
    t("onpageEvents.exportName"),
    berlinDay(now),
    null,
    "csv",
  );
  link.click();
  URL.revokeObjectURL(url);
}

const severityFromSegment = (value: string) => {
  severity.value = value as OnpageEventSeverity | "all";
};
const categoryFromSelect = (value: string) => {
  category.value = value as OnpageEventCategory | "all";
};
</script>

<template>
  <div class="px-[34px] pt-[30px] pb-14">
    <nav
      :aria-label="t('common.breadcrumb')"
      class="mb-3 flex items-center gap-1.5 text-[13.5px] text-fg-2"
    >
      <NuxtLink
        :to="localePath(`/project/${projectId}/onpage`)"
        class="rh-link"
      >
        {{ t("nav.groups.onpage") }}
      </NuxtLink>
      <Icon name="lucide:chevron-right" class="size-3" aria-hidden="true" />
      <span aria-current="page">{{ t("nav.onpage.events") }}</span>
    </nav>

    <RhPageHeader :title="t('nav.onpage.events')">
      <template #actions>
        <AppPrototypeSelectFilter
          v-model="days"
          :label="t('onpageOverview.period')"
          :options="periodOptions"
        />
        <RhButton
          variant="secondary"
          :disabled="state !== 'ready' || filtered.length === 0"
          @click="exportCsv"
        >
          <Icon name="lucide:download" class="size-4" aria-hidden="true" />
          {{ t("onpageEvents.export") }}
        </RhButton>
      </template>
    </RhPageHeader>

    <RhKpiStrip
      v-if="state === 'ready'"
      class="mt-[30px]"
      :kpis="kpis"
      :columns="4"
    />
    <RhCard v-else class="mt-[30px]" :data-section-state="state">
      <p class="text-sm text-fg-2">{{ stateText(state, t) }}</p>
    </RhCard>

    <RhFilterBar class="mt-7">
      <RhSegmented
        :model-value="severity"
        :label="t('onpageEvents.severityFilter')"
        :options="segments"
        @update:model-value="severityFromSegment"
      />
      <AppPrototypeSelectFilter
        :model-value="category"
        :label="t('onpageEvents.categoryFilter')"
        :options="categoryOptions"
        @update:model-value="categoryFromSelect"
      />
      <AppPrototypeSelectFilter
        v-model="group"
        :label="t('onpageEvents.group')"
        :options="groupOptions"
      />
      <template #actions>
        <RhSearchField v-model="text" :label="t('onpageEvents.search')" />
      </template>
    </RhFilterBar>

    <p v-if="state !== 'ready'" class="py-10 text-sm text-fg-2">
      {{ stateText(state, t) }}
    </p>
    <p
      v-else-if="response && response.counts.total === 0"
      class="py-10 text-[15px] text-fg-2"
    >
      {{ t("onpageEvents.empty", { n: periodDays }) }}
    </p>
    <p v-else-if="filtered.length === 0" class="py-10 text-[15px] text-fg-2">
      {{ t("onpageEvents.noMatch") }}
    </p>
    <template v-else>
      <section v-for="(day, index) in dayGroups" :key="day.day">
        <h2
          class="flex justify-between px-1 pt-[26px] pb-1.5 text-[13px] font-normal text-fg-2 first:pt-2"
        >
          <span>{{ day.heading }}</span>
          <span v-if="index === 0">{{ t("onpageEvents.checkTime") }}</span>
        </h2>
        <ul>
          <AppOnpageEventRow
            v-for="event in day.events"
            :key="event.id"
            :event="event"
            :project-id="projectId"
            :domain="domain"
          />
        </ul>
      </section>

      <div
        class="flex items-center justify-between px-1 pt-[18px] text-[13.5px] text-fg-2"
      >
        <p aria-live="polite">
          {{
            t("onpageEvents.shown", {
              shown: visible.length.toLocaleString("de-DE"),
              total: filtered.length.toLocaleString("de-DE"),
            })
          }}
        </p>
        <RhButton
          v-if="visible.length < filtered.length"
          variant="secondary"
          @click="shown += PAGE_SIZE"
        >
          {{ t("onpageEvents.more") }}
        </RhButton>
      </div>
    </template>

    <div
      v-if="state === 'ready'"
      class="mt-7 flex items-start gap-2.5 rounded-lg bg-card px-4 py-3.5 text-[13.5px] text-fg-2"
    >
      <Icon
        name="lucide:info"
        class="mt-0.5 size-4 shrink-0 text-fg-3"
        aria-hidden="true"
      />
      <p>
        <template v-if="startNote">{{ startNote }} </template
        >{{ t("onpageEvents.footnote") }}
        <template v-if="response?.truncated">
          {{ t("onpageEvents.truncated") }}
        </template>
      </p>
    </div>
  </div>
</template>
