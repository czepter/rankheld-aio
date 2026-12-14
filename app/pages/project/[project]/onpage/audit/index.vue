<script setup lang="ts">
import {
  isActiveRun,
  requestError,
  runChip,
  skipReasonKey,
  type AuditRequestError,
} from "~/utils/audit-model";
import {
  findingTrend,
  runKpis,
  withRunBars,
  SEVERITIES,
  SEVERITY_COLOR,
  shortDay,
} from "~/utils/audit-results";
import {
  formatCount,
  formatDateTime,
  formatTimestampDay,
} from "~/utils/detail-format";
import { sectionState } from "~/utils/section-state";
import type {
  AuditRunDto,
  AuditRunList,
  AuditScheduleDto,
} from "~~/shared/types/audit";

definePageMeta({ middleware: "auth", layout: "app", title: "Site-Audit" });

const route = useRoute();
const { t } = useI18n();
const localePath = useLocalePath();
const labels = useRhListLabels();
const projectId = route.params.project as string;

const base = `/api/projects/${encodeURIComponent(projectId)}/audit`;
const runPath = (cuid: string) =>
  localePath(`/project/${projectId}/onpage/audit/${cuid}`);

const [list, scheduled] = await Promise.all([
  useSectionResource<AuditRunList>(projectId, "audit/runs"),
  useSectionResource<{ schedule: AuditScheduleDto | null }>(
    projectId,
    "audit/schedule",
  ),
]);

/* Data once read stays on screen while it is read again. */
const state = computed(() =>
  list.data.value ? "ready" : sectionState(list.status.value, null),
);

/* Pages of older runs, loaded on request. */
const older = ref<AuditRunDto[]>([]);
const olderCursor = ref<string | null | undefined>(undefined);
const nextCursor = computed(() =>
  olderCursor.value === undefined
    ? (list.data.value?.nextCursor ?? null)
    : olderCursor.value,
);
const runs = computed(() => {
  const first = list.data.value?.runs ?? [];
  const seen = new Set(first.map((run) => run.cuid));
  return [...first, ...older.value.filter((run) => !seen.has(run.cuid))];
});
const latest = computed(() => runs.value[0] ?? null);
const activeRun = computed(() => runs.value.find(isActiveRun) ?? null);
const schedule = computed(() => scheduled.data.value?.schedule ?? null);

const actionError = ref<AuditRequestError | null>(null);

async function reload() {
  try {
    list.data.value = await $fetch<AuditRunList>(`${base}/runs`);
  } catch {
    // The old list stays; the next tick tries again.
  }
}

async function loadOlder() {
  if (!nextCursor.value) return;
  actionError.value = null;
  try {
    const answer = await $fetch<AuditRunList>(
      `${base}/runs?cursor=${encodeURIComponent(nextCursor.value)}`,
    );
    older.value = [...older.value, ...answer.runs];
    olderCursor.value = answer.nextCursor;
  } catch (error) {
    actionError.value = requestError(error);
  }
}

async function remove(cuid: string) {
  if (!confirm(t("audit.deleteConfirm"))) return;
  actionError.value = null;
  try {
    await $fetch(`${base}/runs/${encodeURIComponent(cuid)}`, {
      method: "DELETE",
    });
    older.value = older.value.filter((run) => run.cuid !== cuid);
    await reload();
  } catch (error) {
    actionError.value = requestError(error);
  }
}

/* While a run is going, its numbers here are read again. */
let timer: ReturnType<typeof setInterval> | null = null;
onMounted(() => {
  timer = setInterval(() => {
    if (activeRun.value) reload();
  }, 5000);
});
onBeforeUnmount(() => {
  if (timer) clearInterval(timer);
});

/* The tab lives in the URL, so a link says what it shows. */
const tab = computed<"lights" | "runs">(() =>
  route.query.tab === "runs" ? "runs" : "lights",
);
const tabQuery = (key: "lights" | "runs") =>
  key === "lights" ? {} : { tab: key };
const tabClass = (current: boolean) =>
  current ? "border-fg text-fg" : "border-transparent text-fg-2 hover:text-fg";

const drawer = ref(false);
const started = (run: AuditRunDto) => navigateTo(runPath(run.cuid));
const scheduleSaved = (saved: AuditScheduleDto) => {
  scheduled.data.value = { schedule: saved };
};

const latestKpis = computed(() =>
  latest.value
    ? withRunBars(runKpis(t, latest.value, { withDate: true }), runs.value)
    : [],
);

const trend = computed(() => findingTrend(t, runs.value));
const series = [
  { key: "critical", color: "red" as const },
  { key: "warning", color: "orange" as const },
  { key: "info", color: "grey" as const },
];

showInTopbar(() => {
  const running = activeRun.value;
  if (running?.status === "running") {
    return {
      text: t("audit.topbar.running", {
        count: formatCount(running.pagesCrawled),
      }),
      tone: "amber",
    };
  }
  const done = runs.value.find((run) => run.status === "completed");
  if (!done) return null;
  return {
    text: t("audit.topbar.last", { date: shortDay(done.createdAt) }),
    tone: "green",
  };
});

const optionsText = (run: AuditRunDto) =>
  [
    t("audit.options.maxPages", {
      count: formatCount(run.options.maxPages),
    }),
    run.options.renderJavascript ? t("audit.options.render") : null,
    run.options.excludePaths.length
      ? t("audit.options.excluded", run.options.excludePaths.length)
      : null,
  ]
    .filter(Boolean)
    .join(" · ");

const columns = computed(() => [
  { key: "started", label: t("audit.history.started") },
  { key: "trigger", label: t("audit.history.trigger") },
  { key: "options", label: t("audit.history.options") },
  { key: "result", label: t("audit.history.result") },
  {
    key: "pages",
    label: t("audit.history.pages"),
    align: "right" as const,
  },
  ...SEVERITIES.map((severity) => ({
    key: severity,
    label: t(`audit.kpi.${severity}`),
    align: "right" as const,
  })),
  {
    key: "actions",
    label: "",
    ariaLabel: t("audit.history.actions"),
    align: "right" as const,
  },
]);

const rows = computed(() =>
  runs.value.map((run) => {
    const chip = runChip(run);
    return {
      cuid: run.cuid,
      createdAt: run.createdAt,
      started: formatDateTime(run.createdAt),
      trigger: t(`audit.trigger.${run.trigger}`),
      options: optionsText(run),
      result: t(chip.key),
      tone: chip.tone,
      pages: run.pagesCrawled,
      /* -1 sorts a run that was never judged below every count. */
      critical: run.summary?.findings?.bySeverity.critical ?? -1,
      warning: run.summary?.findings?.bySeverity.warning ?? -1,
      info: run.summary?.findings?.bySeverity.info ?? -1,
      active: isActiveRun(run) ? 1 : 0,
      actions: "",
    };
  }),
);

const rowTo = (row: Record<string, unknown>) => runPath(String(row.cuid));
const findingText = (value: unknown) =>
  Number(value) < 0 ? "—" : formatCount(Number(value));

async function rerun(cuid: string) {
  actionError.value = null;
  try {
    const next = await $fetch<AuditRunDto>(
      `${base}/runs/${encodeURIComponent(cuid)}/rerun`,
      { method: "POST" },
    );
    await navigateTo(runPath(next.cuid));
  } catch (error) {
    actionError.value = requestError(error);
  }
}

async function cancel(cuid: string) {
  actionError.value = null;
  try {
    await $fetch(`${base}/runs/${encodeURIComponent(cuid)}/cancel`, {
      method: "POST",
    });
    await reload();
  } catch (error) {
    actionError.value = requestError(error);
  }
}
/* The printed date would sort by day of month. */
const sortValueFor = (row: Record<string, unknown>, key: string) =>
  key === "started" ? String(row.createdAt) : undefined;
</script>

<template>
  <div class="px-4 pt-[30px] pb-14 sm:px-[34px]">
    <RhPageHeader :title="$t('nav.onpage.audit')">
      <template #actions>
        <RhButton :disabled="state !== 'ready'" @click="drawer = true">
          <Icon name="lucide:play" class="size-4" aria-hidden="true" />
          {{ $t("audit.start") }}
        </RhButton>
      </template>
    </RhPageHeader>

    <nav
      class="mt-5 flex gap-5 border-b border-line text-sm"
      :aria-label="$t('audit.tabs.label')"
    >
      <NuxtLink
        v-for="key in ['lights', 'runs'] as const"
        :key="key"
        :to="{ query: tabQuery(key) }"
        class="-mb-px border-b-2 px-1 py-2.5"
        :class="tabClass(tab === key)"
        :aria-current="tab === key ? 'page' : undefined"
      >
        {{ $t(`audit.tabs.${key}`) }}
      </NuxtLink>
    </nav>

    <AppAuditLights
      v-if="tab === 'lights'"
      :project-id="projectId"
      :runs="runs"
      :runs-state="state"
      :schedule="schedule"
      :base-url="list.data.value?.defaultStartUrl ?? ''"
      :start-disabled="state !== 'ready'"
      @start="drawer = true"
      @retry="list.refresh()"
    />
    <AppDetailState
      v-else-if="state === 'loading'"
      class="mt-[26px]"
      kind="loading"
    />
    <AppDetailState
      v-else-if="state === 'failed'"
      class="mt-[26px]"
      kind="error"
      :message="$t('audit.loadError')"
      @retry="list.refresh()"
    />

    <template v-else>
      <AppAuditRequestError
        v-if="actionError"
        class="mt-5"
        :project-id="projectId"
        :error="actionError"
        :active-run-id="activeRun?.cuid"
      />

      <RhCard v-if="!latest" class="mt-[26px]">
        <h2 class="text-[15px] font-medium text-fg">
          {{ $t("audit.empty.title") }}
        </h2>
        <p class="mt-2 max-w-[640px] text-sm text-fg-2">
          {{ $t("audit.empty.text") }}
        </p>
        <RhButton class="mt-4" @click="drawer = true">
          <Icon name="lucide:play" class="size-4" aria-hidden="true" />
          {{ $t("audit.empty.action") }}
        </RhButton>
      </RhCard>

      <template v-else>
        <section class="mt-[26px]">
          <div class="mb-2.5 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <h2 class="text-[17px] font-medium text-fg">
              {{
                isActiveRun(latest)
                  ? $t("audit.latest.running")
                  : $t("audit.latest.title")
              }}
            </h2>
            <span class="min-w-0 flex-1 text-[14.5px] text-fg-2">
              {{ formatDateTime(latest.createdAt) }} ·
              {{ $t(`audit.trigger.${latest.trigger}`) }} ·
              {{ $t(runChip(latest).key) }}
            </span>
            <NuxtLink :to="runPath(latest.cuid)" class="rh-link text-[14.5px]">
              {{ $t("audit.latest.open") }}
            </NuxtLink>
          </div>

          <RhCard v-if="isActiveRun(latest)">
            <p class="text-sm text-fg">
              {{
                $t("audit.latest.progress", {
                  crawled: formatCount(latest.pagesCrawled),
                  max: formatCount(latest.options.maxPages),
                })
              }}
            </p>
            <RhMeter
              class="mt-3"
              :pct="(latest.pagesCrawled / latest.options.maxPages) * 100"
            />
          </RhCard>
          <template v-else>
            <RhKpiStrip :kpis="latestKpis" />
            <AppAuditRunNotice
              class="mt-3"
              :project-id="projectId"
              :run="latest"
            />
          </template>
        </section>

        <RhCard v-if="trend.length" class="mt-[26px]">
          <h2 class="text-[17px] font-medium text-fg">
            {{ $t("audit.trend.title") }}
          </h2>
          <p class="mt-0.5 text-[13.5px] text-fg-2">
            {{ $t("audit.trend.subtitle") }}
          </p>
          <ul class="mt-3 mb-2 flex flex-wrap gap-4 text-[13px] text-fg-2">
            <li
              v-for="severity in SEVERITIES"
              :key="severity"
              class="flex items-center gap-1.5"
            >
              <span
                class="size-2.5 rounded-[3px]"
                :style="{ background: SEVERITY_COLOR[severity] }"
                aria-hidden="true"
              />
              {{ $t(`audit.kpi.${severity}`) }}
            </li>
          </ul>
          <RhStackedBarChart
            :categories="trend"
            :series="series"
            :summary="$t('audit.trend.title')"
            :height="200"
          />
        </RhCard>

        <h2 class="mt-[30px] mb-2.5 text-[17px] font-medium text-fg">
          {{ $t("audit.history.title") }}
        </h2>
        <RhListTable
          :columns="columns"
          :rows="rows"
          state="ready"
          :page-size="0"
          :labels="labels"
          :empty-text="$t('audit.empty.title')"
          :row-to="rowTo"
          :sort-value-for="sortValueFor"
        >
          <template #cell-result="{ row }">
            <RhChip :tone="row.tone">{{ row.result }}</RhChip>
          </template>
          <template #cell-pages="{ row }">
            {{ formatCount(Number(row.pages)) }}
          </template>
          <template
            v-for="severity in SEVERITIES"
            :key="severity"
            #[`cell-${severity}`]="{ row }"
          >
            {{ findingText(row[severity]) }}
          </template>
          <template #cell-actions="{ row }">
            <AppAuditRunMenu
              :label="$t('audit.menu.runLabel', { date: row.started })"
              openable
              rerunnable
              :active="row.active === 1"
              @open="navigateTo(rowTo(row))"
              @rerun="rerun(String(row.cuid))"
              @cancel="cancel(String(row.cuid))"
              @remove="remove(String(row.cuid))"
            />
          </template>
          <template #note>
            <div
              class="flex flex-wrap items-center justify-between gap-3 border-t border-line px-3.5 py-2.5 text-[13px] text-fg-2"
            >
              <span>{{ $t("audit.history.kept") }}</span>
              <RhButton
                v-if="nextCursor"
                variant="secondary"
                @click="loadOlder"
              >
                {{ $t("audit.history.more") }}
              </RhButton>
            </div>
          </template>
        </RhListTable>
      </template>

      <h2 class="mt-[30px] mb-2.5 text-[17px] font-medium text-fg">
        {{ $t("audit.schedule.title") }}
      </h2>
      <AppDetailState
        v-if="scheduled.status.value === 'error'"
        kind="error"
        :message="$t('audit.schedule.loadError')"
        @retry="scheduled.refresh()"
      />
      <RhCard v-else>
        <div class="flex flex-wrap items-center gap-4">
          <div class="min-w-0 flex-1">
            <h3 class="text-[15px] font-medium text-fg">
              {{
                $t(
                  `audit.schedule.${schedule?.enabled ? schedule.frequency : "off"}`,
                )
              }}
            </h3>
            <p class="mt-1 text-sm break-words text-fg-2">
              {{
                schedule?.enabled
                  ? $t("audit.schedule.summary", {
                      date: formatTimestampDay(schedule.nextRunAt),
                      count: formatCount(schedule.options.maxPages),
                      url: schedule.options.startUrl,
                    })
                  : $t("audit.schedule.none")
              }}
            </p>
          </div>
          <RhButton variant="secondary" @click="drawer = true">
            {{
              schedule?.enabled
                ? $t("audit.schedule.change")
                : $t("audit.schedule.setUp")
            }}
          </RhButton>
        </div>
        <p
          v-if="
            schedule?.enabled &&
            schedule.lastSkipReason &&
            schedule.lastSkippedAt
          "
          class="mt-3 border-t border-line pt-3 text-sm text-amber"
        >
          {{
            $t("audit.schedule.skippedOn", {
              date: formatTimestampDay(schedule.lastSkippedAt),
            })
          }}
          {{ $t(skipReasonKey(schedule.lastSkipReason)) }}
        </p>
      </RhCard>
    </template>

    <AppAuditStartDrawer
      v-model:open="drawer"
      :project-id="projectId"
      :render-available="list.data.value?.renderAvailable ?? false"
      :default-start-url="list.data.value?.defaultStartUrl ?? ''"
      :schedule="schedule"
      :last-options="latest?.options ?? null"
      :active-run-id="activeRun?.cuid ?? null"
      @started="started"
      @schedule-saved="scheduleSaved"
    />
  </div>
</template>
