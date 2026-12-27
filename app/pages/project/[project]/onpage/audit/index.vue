<script setup lang="ts">
import {
  awaitsPlanning,
  DASH,
  performanceScore,
  RATING_TEXT,
} from "~/utils/audit-overview";
import type { MonitoringShare } from "~/utils/audit-overview";
import type { AuditLighthouseData } from "~/utils/audit-lighthouse";
import {
  isActiveRun,
  requestError,
  runChip,
  skipReasonKey,
  type AuditRequestError,
} from "~/utils/audit-model";
import { SEVERITIES, shortDay } from "~/utils/audit-results";
import {
  formatCount,
  formatDateTime,
  formatTimestampDay,
} from "~~/shared/utils/detail-format";
import type { OnpageTrendResponse } from "~/utils/onpage-section";
import { scoreRating } from "~~/shared/utils/lighthouse";
import { sectionState } from "~/utils/section-state";
import type {
  AuditCheckList,
  AuditRunDto,
  AuditRunList,
  AuditScheduleDto,
} from "~~/shared/types/audit";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "nav.onpage.audit",
});

const route = useRoute();
const router = useRouter();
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

/* Not awaited: one figure of the overview card, which can follow. */
const onpageTrend = useSectionResource<OnpageTrendResponse>(
  projectId,
  "onpage-trend",
);
const monitoring = computed<MonitoringShare | null>(() => {
  const answer = onpageTrend.data.value;
  const summary = answer?.summary;
  if (!summary || summary.cwvGoodPct === null || summary.cwvMeasured <= 0) {
    return null;
  }
  return {
    percent: summary.cwvGoodPct,
    pages: summary.cwvMeasured,
    asOf: answer.measuredOn,
  };
});
const onpagePath = localePath(`/project/${projectId}/onpage/pages?problem=cwv`);

/* What the overview card reads for the latest run once a tile asks for it. */
const measurements = ref<{
  run: string;
  data: AuditLighthouseData | null;
  status: "idle" | "loading" | "error" | "ready";
}>({ run: "", data: null, status: "idle" });
const checks = ref<{ run: string; data: AuditCheckList | null }>({
  run: "",
  data: null,
});
let measurementsAsked = 0;
let checksAsked = 0;

async function loadMeasurements() {
  const run = latest.value;
  if (!run) return;
  const mine = (measurementsAsked += 1);
  /* What is on screen stays while it is read again. */
  if (measurements.value.run !== run.cuid || !measurements.value.data) {
    measurements.value = { run: run.cuid, data: null, status: "loading" };
  }
  try {
    const data = await $fetch<AuditLighthouseData>(
      `${base}/runs/${encodeURIComponent(run.cuid)}/lighthouse`,
    );
    if (mine === measurementsAsked) {
      measurements.value = { run: run.cuid, data, status: "ready" };
    }
  } catch {
    if (mine === measurementsAsked && !measurements.value.data) {
      measurements.value = { ...measurements.value, status: "error" };
    }
  }
}

async function loadChecks() {
  const run = latest.value;
  if (!run) return;
  const mine = (checksAsked += 1);
  try {
    const data = await $fetch<AuditCheckList>(
      `${base}/runs/${encodeURIComponent(run.cuid)}/findings`,
      { query: { sort: "severity" } },
    );
    if (mine === checksAsked) checks.value = { run: run.cuid, data };
  } catch {
    // The bars stay grey; they do not depend on the severity.
  }
}

const onNeed = (kind: "lighthouse" | "checks") =>
  kind === "lighthouse" ? loadMeasurements() : loadChecks();

const cardMeasurements = computed(() =>
  measurements.value.run === latest.value?.cuid ? measurements.value : null,
);
const cardChecks = computed(() =>
  checks.value.run === latest.value?.cuid ? checks.value.data : null,
);

const starting = ref(false);
/* The same run again, this time with Lighthouse. */
async function startWithLighthouse() {
  const run = latest.value;
  if (!run || starting.value) return;
  starting.value = true;
  actionError.value = null;
  try {
    const next = await $fetch<AuditRunDto>(`${base}/runs`, {
      method: "POST",
      body: { ...run.options, lighthouse: "auto" },
    });
    await navigateTo(runPath(next.cuid));
  } catch (error) {
    actionError.value = requestError(error);
  } finally {
    starting.value = false;
  }
}

async function reload() {
  try {
    const answer = await $fetch<AuditRunList>(`${base}/runs`);
    list.data.value = answer;
    syncClock(answer);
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

/* While a run is going, or Lighthouse still measures its pages, its numbers
   here are read again. */
const canMeasure = computed(() => list.data.value?.renderAvailable ?? false);
/* The moment the states of the latest run are judged at, on the server's
   clock. The server renders it, the browser starts from that value, and it
   moves with each tick so a run that waited too long for Lighthouse stops
   waiting. */
const now = useState("audit-now", () => Date.now());
let clockOffset = 0;
function syncClock(answer: AuditRunList | null | undefined) {
  if (answer?.serverNow) clockOffset = answer.serverNow - Date.now();
}
const tick = () => {
  now.value = Date.now() + clockOffset;
};
const waitingForLighthouse = () => {
  if (runs.value.some((run) => (run.summary?.lighthouse?.pending ?? 0) > 0)) {
    return true;
  }
  const run = latest.value;
  return (
    !!run &&
    awaitsPlanning(run, { now: now.value, canMeasure: canMeasure.value })
  );
};
let timer: ReturnType<typeof setInterval> | null = null;
onMounted(() => {
  syncClock(list.data.value);
  tick();
  timer = setInterval(() => {
    tick();
    if (activeRun.value || waitingForLighthouse()) reload();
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

const scheduleSummary = computed(() => {
  const current = schedule.value;
  if (!current?.enabled) return t("audit.schedule.none");
  const summary = t("audit.schedule.summary", {
    date: formatTimestampDay(current.nextRunAt),
    count: formatCount(current.options.maxPages),
    url: current.options.startUrl,
  });
  return current.options.lighthouse === "auto" && canMeasure.value
    ? `${summary} · ${t("audit.schedule.withLighthouse")}`
    : summary;
});

const drawer = ref(false);
/* `?start=1` comes from a button elsewhere that starts an audit. Opened after
   mounting, so the server renders the page without it. */
onMounted(() => {
  if (route.query.start !== "1") return;
  drawer.value = true;
  /* Dropped from the address, so a reload does not open it again. */
  const { start: _, ...query } = route.query;
  router.replace({ query });
});
const started = (run: AuditRunDto) => navigateTo(runPath(run.cuid));
const scheduleSaved = (saved: AuditScheduleDto) => {
  scheduled.data.value = { schedule: saved };
};

showInTopbar(() => {
  const running = activeRun.value;
  if (running?.status === "running") {
    return {
      text: t(
        "audit.topbar.running",
        { count: formatCount(running.pagesCrawled) },
        running.pagesCrawled,
      ),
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
    key: "lhMobile",
    label: t("audit.history.performanceMobile"),
    align: "right" as const,
  },
  {
    key: "lhDesktop",
    label: t("audit.history.performanceDesktop"),
    align: "right" as const,
  },
  {
    key: "actions",
    label: "",
    ariaLabel: t("audit.history.actions"),
    align: "right" as const,
  },
]);

/* -1 is a run without a score, -2 one whose pages are still measured. */
const scoreOf = (run: AuditRunDto, device: "mobile" | "desktop") =>
  (run.summary?.lighthouse?.pending ?? 0) > 0
    ? -2
    : (performanceScore(run, device) ?? -1);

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
      lhMobile: scoreOf(run, "mobile"),
      lhDesktop: scoreOf(run, "desktop"),
      active: isActiveRun(run) ? 1 : 0,
      actions: "",
    };
  }),
);

const rowTo = (row: Record<string, unknown>) => runPath(String(row.cuid));
const findingText = (value: unknown) =>
  Number(value) < 0 ? DASH : formatCount(Number(value));
const scoreText = (value: unknown) =>
  Number(value) === -2
    ? t("audit.overview.ratings.pendingShort")
    : Number(value) < 0
      ? DASH
      : String(value);
const scoreClass = (value: unknown) =>
  Number(value) < 0 ? "text-fg-2" : RATING_TEXT[scoreRating(Number(value))];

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
        <AppCapabilityGate
          capability="project.write"
          :label="$t('audit.start')"
        >
          <RhButton :disabled="state !== 'ready'" @click="drawer = true">
            <Icon name="lucide:play" class="size-4" aria-hidden="true" />
            {{ $t("audit.start") }}
          </RhButton>
        </AppCapabilityGate>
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
        <AppCapabilityGate
          capability="project.write"
          :label="$t('audit.empty.action')"
          class="mt-4"
        >
          <RhButton class="mt-4" @click="drawer = true">
            <Icon name="lucide:play" class="size-4" aria-hidden="true" />
            {{ $t("audit.empty.action") }}
          </RhButton>
        </AppCapabilityGate>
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
            <AppAuditOverviewCard
              :runs="runs"
              :run="latest"
              :run-path="runPath(latest.cuid)"
              :onpage-path="onpagePath"
              :lighthouse="cardMeasurements?.data ?? null"
              :lighthouse-status="cardMeasurements?.status ?? 'idle'"
              :checks="cardChecks"
              :monitoring="monitoring"
              :can-measure="canMeasure"
              :now="now"
              :busy="starting"
              @need="onNeed"
              @start-lighthouse="startWithLighthouse"
            />
            <AppAuditRunNotice
              class="mt-3"
              :project-id="projectId"
              :run="latest"
            />
          </template>
        </section>

        <h2 class="mt-[30px] mb-2.5 text-[17px] font-medium text-fg">
          {{ $t("audit.history.title") }}
        </h2>
        <ul
          class="divide-y divide-line overflow-hidden rounded-xl bg-card shadow-card sm:hidden"
        >
          <li
            v-for="row in rows"
            :key="row.cuid"
            class="px-4 py-3.5 text-[14.5px]"
          >
            <div class="flex items-baseline gap-2">
              <NuxtLink :to="rowTo(row)" class="font-medium text-fg">
                {{ row.started }}
              </NuxtLink>
              <span class="min-w-0 flex-1 text-fg-2">{{ row.trigger }}</span>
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
            </div>
            <div class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
              <RhChip :tone="row.tone">{{ row.result }}</RhChip>
              <span>{{
                $t(
                  "audit.history.pagesCount",
                  { count: formatCount(Number(row.pages)) },
                  Number(row.pages),
                )
              }}</span>
              <span class="text-fg-2">{{ row.options }}</span>
            </div>
            <div class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-fg-2">
              <span v-for="severity in SEVERITIES" :key="severity">
                {{ $t(`audit.kpi.${severity}`) }}
                <b class="font-medium text-fg">{{
                  findingText(row[severity])
                }}</b>
              </span>
            </div>
            <div class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-fg-2">
              <span>
                {{ $t("audit.history.performanceMobile") }}
                <b class="font-medium" :class="scoreClass(row.lhMobile)">{{
                  scoreText(row.lhMobile)
                }}</b>
              </span>
              <span>
                {{ $t("audit.history.desktopShort") }}
                <b class="font-medium" :class="scoreClass(row.lhDesktop)">{{
                  scoreText(row.lhDesktop)
                }}</b>
              </span>
            </div>
          </li>
          <li
            class="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-[13px] text-fg-2"
          >
            <span>{{ $t("audit.history.kept") }}</span>
            <RhButton v-if="nextCursor" variant="secondary" @click="loadOlder">
              {{ $t("audit.history.more") }}
            </RhButton>
          </li>
        </ul>
        <div class="hidden sm:block">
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
            <template
              v-for="key in ['lhMobile', 'lhDesktop']"
              :key="key"
              #[`cell-${key}`]="{ row }"
            >
              <span :class="scoreClass(row[key])">{{
                scoreText(row[key])
              }}</span>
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
        </div>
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
              {{ scheduleSummary }}
            </p>
          </div>
          <AppCapabilityGate
            capability="project.write"
            :label="
              schedule?.enabled
                ? $t('audit.schedule.change')
                : $t('audit.schedule.setUp')
            "
          >
            <RhButton variant="secondary" @click="drawer = true">
              {{
                schedule?.enabled
                  ? $t("audit.schedule.change")
                  : $t("audit.schedule.setUp")
              }}
            </RhButton>
          </AppCapabilityGate>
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

    <AppCapabilityGate capability="project.write">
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
    </AppCapabilityGate>
  </div>
</template>
