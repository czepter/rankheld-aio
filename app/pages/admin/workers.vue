<script setup lang="ts">
definePageMeta({
  layout: "admin",
  middleware: "admin",
  title: "admin.workers.title",
  description: "admin.workers.description",
});

type WorkerTaskEventRow = {
  id: number;
  createdAt: string | null;
  source: string;
  eventType: string;
  taskName: string;
  queueName: string | null;
  jobId: string | null;
  cronExpression: string | null;
  triggeredBy: string | null;
  projectId: number | null;
  projectGscPropertyId: number | null;
  pageId: number | null;
  status: string;
  durationMs: number | null;
  attempts: number | null;
  summary: unknown;
  errorMessage: string | null;
};

type WorkerTaskScheduleRow = {
  id: string;
  label: string;
  taskName: string;
  cronExpression: string;
  nextRunAt: string | null;
  lastRun: {
    status: "success" | "partial" | "failure" | "running";
    startedAt: string;
    finishedAt: string | null;
    eventType: string;
    triggeredBy: string | null;
    durationMs: number | null;
    errorMessage: string | null;
    summary: {
      queued: number | null;
      skipped: number | null;
      succeeded: number;
      failed: number;
      running: number;
    };
  } | null;
};

const { $toast } = useNuxtApp();
const { t, te } = useI18n();
const page = ref(1);
const pageSize = 50;
const runningScheduleId = ref<string | null>(null);
const liveConnected = ref(false);
const liveError = ref<string | null>(null);
/**
 * "all" rather than "" for the three selects: reka-ui refuses a SelectItem
 * with an empty value, because "" is what clears a Select and shows its
 * placeholder. An empty-valued item therefore threw on render and took the
 * whole page down with a 500. `activeFilter` maps the sentinel back to "no
 * filter" when the query is built.
 */
const NO_FILTER = "all";

const filters = reactive({
  taskName: "",
  eventType: NO_FILTER,
  status: NO_FILTER,
  source: NO_FILTER,
});

const activeFilter = (value: string) =>
  value && value !== NO_FILTER ? value : "";

const query = computed(() => ({
  page: page.value,
  pageSize,
  ...(filters.taskName ? { taskName: filters.taskName } : {}),
  ...(activeFilter(filters.eventType) ? { eventType: filters.eventType } : {}),
  ...(activeFilter(filters.status) ? { status: filters.status } : {}),
  ...(activeFilter(filters.source) ? { source: filters.source } : {}),
}));

const { data, pending, refresh } = await useFetch<{
  rows: WorkerTaskEventRow[];
  page: number;
  pageSize: number;
}>("/api/admin/worker-task-events", {
  query,
  default: () => ({ rows: [], page: 1, pageSize }),
});
const {
  data: schedulesData,
  pending: schedulesPending,
  refresh: refreshSchedules,
} = await useFetch<{ schedules: WorkerTaskScheduleRow[] }>(
  "/api/admin/worker-task-schedules",
  {
    default: () => ({ schedules: [] }),
  },
);

const rows = computed(() => data.value.rows);
const schedules = computed(() => schedulesData.value.schedules);
const hasNextPage = computed(() => rows.value.length === pageSize);

function resetPage() {
  page.value = 1;
}

watch(filters, resetPage);

/** A schedule added without a name key showed the raw key on the page. */
function scheduleName(schedule: { id: string; taskName: string }) {
  const key = `admin.workers.schedules.names.${schedule.id}`;
  return te(key) ? t(key) : schedule.taskName;
}

function clearActivityFilters() {
  filters.taskName = "";
  filters.eventType = NO_FILTER;
  filters.status = NO_FILTER;
  filters.source = NO_FILTER;
  page.value = 1;
}

let eventSource: EventSource | null = null;

onMounted(() => {
  eventSource = new EventSource("/api/admin/worker-task-events/stream");

  eventSource.onopen = () => {
    liveConnected.value = true;
    liveError.value = null;
  };

  eventSource.onmessage = () => {
    page.value = 1;
    void refresh();
    void refreshSchedules();
  };

  eventSource.onerror = () => {
    liveConnected.value = false;
    liveError.value = t("admin.workers.live.disconnected");
  };
});

onUnmounted(() => {
  eventSource?.close();
  eventSource = null;
});

const formatDateTime = (value: string | null) => {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(date);
};

const formatSummary = (value: unknown) => {
  if (value === null || value === undefined) return "";
  return JSON.stringify(value, null, 2);
};

const statusClass = (status: string) => {
  if (status === "success")
    return "border-success/40 bg-success/10 text-success";
  if (status === "partial")
    return "border-warning/40 bg-warning/10 text-warning";
  if (status === "failure")
    return "border-destructive/40 bg-destructive/10 text-destructive";
  if (status === "running")
    return "border-warning/40 bg-warning/10 text-warning";
  return "border-border bg-muted/40 text-muted-foreground";
};

const formatLastRunSummary = (
  lastRun: NonNullable<WorkerTaskScheduleRow["lastRun"]>,
) => {
  const parts = [];

  if (lastRun.summary.queued !== null) {
    parts.push(
      t("admin.workers.schedules.runSummary.queued", {
        count: lastRun.summary.queued,
      }),
    );
  }
  if (lastRun.summary.skipped !== null && lastRun.summary.skipped > 0) {
    parts.push(
      t("admin.workers.schedules.runSummary.skipped", {
        count: lastRun.summary.skipped,
      }),
    );
  }
  if (lastRun.summary.succeeded > 0) {
    parts.push(
      t("admin.workers.schedules.runSummary.succeeded", {
        count: lastRun.summary.succeeded,
      }),
    );
  }
  if (lastRun.summary.failed > 0) {
    parts.push(
      t("admin.workers.schedules.runSummary.failed", {
        count: lastRun.summary.failed,
      }),
    );
  }
  if (lastRun.summary.running > 0) {
    parts.push(
      t("admin.workers.schedules.runSummary.running", {
        count: lastRun.summary.running,
      }),
    );
  }

  return parts.join(" · ") || "—";
};

async function triggerSchedule(schedule: WorkerTaskScheduleRow) {
  runningScheduleId.value = schedule.id;
  clearActivityFilters();

  try {
    const result = await $fetch<{
      scheduleId: string;
      queued: number;
      skipped: number;
    }>(`/api/admin/worker-task-schedules/${schedule.id}`, {
      method: "POST",
    });

    $toast.success(t("admin.workers.schedules.started"), {
      description: t("admin.workers.schedules.startedDescription", {
        queued: result.queued,
        skipped: result.skipped,
      }),
    });
    await Promise.all([refresh(), refreshSchedules()]);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : t("auth.errors.generic");
    $toast.error(t("admin.workers.schedules.startFailed"), {
      description: message,
    });
  } finally {
    runningScheduleId.value = null;
  }
}
</script>

<template>
  <div class="space-y-6">
    <header
      class="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between"
    >
      <div>
        <h1 class="text-3xl font-semibold">
          {{ $t("admin.workers.heading") }}
        </h1>
        <p class="mt-1 text-muted-foreground">
          {{ $t("admin.workers.subheading") }}
        </p>
      </div>
      <div class="flex flex-col items-start gap-2 sm:flex-row sm:items-center">
        <div
          class="inline-flex w-fit items-center gap-2 rounded-md border px-3 py-1 text-xs"
          :class="
            liveConnected
              ? 'border-success/40 bg-success/10 text-success'
              : 'border-warning/40 bg-warning/10 text-warning'
          "
        >
          <span class="size-1.5 rounded-full bg-current" />
          {{
            liveConnected
              ? $t("admin.workers.live.connected")
              : liveError || $t("admin.workers.live.connecting")
          }}
        </div>
        <Button variant="outline" :loading="pending" @click="refresh()">
          <Icon name="lucide:refresh-cw" class="size-4" />
          {{ $t("admin.workers.refresh") }}
        </Button>
      </div>
    </header>

    <Card>
      <CardHeader>
        <CardTitle>{{ $t("admin.workers.schedules.heading") }}</CardTitle>
        <CardDescription>{{
          $t("admin.workers.schedules.description")
        }}</CardDescription>
      </CardHeader>
      <CardContent>
        <div class="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <div
            v-for="schedule in schedules"
            :key="schedule.id"
            class="rounded-md border bg-background p-4"
          >
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <h3 class="truncate text-sm font-semibold">
                  {{ scheduleName(schedule) }}
                </h3>
                <p class="mt-1 font-mono text-xs text-muted-foreground">
                  {{ schedule.cronExpression }}
                </p>
              </div>
              <Icon
                name="lucide:calendar-clock"
                class="size-4 text-muted-foreground"
              />
            </div>
            <dl class="mt-4 space-y-2 text-xs">
              <div class="flex justify-between gap-3">
                <dt class="text-muted-foreground">
                  {{ $t("admin.workers.schedules.nextRun") }}
                </dt>
                <dd class="text-right tabular-nums">
                  {{ formatDateTime(schedule.nextRunAt) }}
                </dd>
              </div>
              <div class="border-t pt-3">
                <div class="flex items-center justify-between gap-3">
                  <dt class="text-muted-foreground">
                    {{ $t("admin.workers.schedules.lastRun") }}
                  </dt>
                  <dd v-if="schedule.lastRun">
                    <span
                      :class="[
                        'inline-flex rounded-md border px-2 py-0.5 text-xs font-medium',
                        statusClass(schedule.lastRun.status),
                      ]"
                    >
                      {{
                        $t(
                          `admin.workers.schedules.lastRunStatuses.${schedule.lastRun.status}`,
                        )
                      }}
                    </span>
                  </dd>
                </div>
                <dd
                  v-if="schedule.lastRun"
                  class="mt-2 space-y-1 text-muted-foreground"
                >
                  <div class="tabular-nums text-foreground">
                    {{
                      formatDateTime(
                        schedule.lastRun.finishedAt ??
                          schedule.lastRun.startedAt,
                      )
                    }}
                  </div>
                  <div>
                    {{ formatLastRunSummary(schedule.lastRun) }}
                  </div>
                </dd>
                <dd v-else class="mt-2 text-muted-foreground">
                  {{ $t("admin.workers.schedules.noLastRun") }}
                </dd>
              </div>
              <div class="flex justify-between gap-3">
                <dt class="text-muted-foreground">
                  {{ $t("admin.workers.schedules.task") }}
                </dt>
                <dd class="max-w-[180px] truncate text-right font-mono">
                  {{ schedule.taskName }}
                </dd>
              </div>
            </dl>
            <Button
              class="mt-4 w-full"
              variant="outline"
              :loading="runningScheduleId === schedule.id"
              :disabled="schedulesPending || runningScheduleId !== null"
              @click="triggerSchedule(schedule)"
            >
              <Icon name="lucide:play" class="size-4" />
              {{ $t("admin.workers.schedules.runNow") }}
            </Button>
          </div>
          <div
            v-if="schedules.length === 0"
            class="rounded-md border bg-background p-4 text-sm text-muted-foreground"
          >
            {{
              schedulesPending
                ? $t("common.loading")
                : $t("admin.workers.schedules.empty")
            }}
          </div>
        </div>
      </CardContent>
    </Card>

    <Card>
      <CardHeader class="flex flex-row items-center justify-between gap-3">
        <CardTitle>{{ $t("admin.workers.filters.heading") }}</CardTitle>
        <Button variant="ghost" size="sm" @click="clearActivityFilters">
          <Icon name="lucide:x" class="size-4" />
          {{ $t("admin.workers.filters.clear") }}
        </Button>
      </CardHeader>
      <CardContent>
        <div class="grid gap-3 sm:grid-cols-4">
          <div class="space-y-1.5">
            <Label for="worker-task-filter">{{
              $t("admin.workers.filters.taskName")
            }}</Label>
            <Input
              id="worker-task-filter"
              v-model="filters.taskName"
              placeholder="page-status-check"
            />
          </div>
          <div class="space-y-1.5">
            <Label for="worker-event-filter">{{
              $t("admin.workers.filters.eventType")
            }}</Label>
            <Select v-model="filters.eventType">
              <SelectTrigger id="worker-event-filter" class="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="start">
                <SelectItem :value="NO_FILTER">{{
                  $t("admin.workers.filters.all")
                }}</SelectItem>
                <SelectItem value="scheduled">scheduled</SelectItem>
                <SelectItem value="queued">queued</SelectItem>
                <SelectItem value="started">started</SelectItem>
                <SelectItem value="completed">completed</SelectItem>
                <SelectItem value="failed">failed</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div class="space-y-1.5">
            <Label for="worker-status-filter">{{
              $t("admin.workers.filters.status")
            }}</Label>
            <Select v-model="filters.status">
              <SelectTrigger id="worker-status-filter" class="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="start">
                <SelectItem :value="NO_FILTER">{{
                  $t("admin.workers.filters.all")
                }}</SelectItem>
                <SelectItem value="pending">pending</SelectItem>
                <SelectItem value="running">running</SelectItem>
                <SelectItem value="success">success</SelectItem>
                <SelectItem value="failure">failure</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div class="space-y-1.5">
            <Label for="worker-source-filter">{{
              $t("admin.workers.filters.source")
            }}</Label>
            <Select v-model="filters.source">
              <SelectTrigger id="worker-source-filter" class="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="start">
                <SelectItem :value="NO_FILTER">{{
                  $t("admin.workers.filters.all")
                }}</SelectItem>
                <SelectItem value="cron">cron</SelectItem>
                <SelectItem value="queue">queue</SelectItem>
                <SelectItem value="admin">admin</SelectItem>
                <SelectItem value="api">api</SelectItem>
                <SelectItem value="worker">worker</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </CardContent>
    </Card>

    <Card>
      <CardHeader>
        <CardTitle>{{ $t("admin.workers.table.heading") }}</CardTitle>
        <CardDescription>{{
          $t("admin.workers.table.description")
        }}</CardDescription>
      </CardHeader>
      <CardContent class="overflow-x-auto">
        <table class="w-full min-w-[980px] text-sm">
          <thead>
            <tr
              class="border-b text-left text-xs uppercase text-muted-foreground"
            >
              <th class="py-2 pr-4 font-medium">
                {{ $t("admin.workers.cols.time") }}
              </th>
              <th class="py-2 pr-4 font-medium">
                {{ $t("admin.workers.cols.task") }}
              </th>
              <th class="py-2 pr-4 font-medium">
                {{ $t("admin.workers.cols.event") }}
              </th>
              <th class="py-2 pr-4 font-medium">
                {{ $t("admin.workers.cols.status") }}
              </th>
              <th class="py-2 pr-4 font-medium">
                {{ $t("admin.workers.cols.context") }}
              </th>
              <th class="py-2 pr-4 font-medium">
                {{ $t("admin.workers.cols.duration") }}
              </th>
              <th class="py-2 font-medium">
                {{ $t("admin.workers.cols.details") }}
              </th>
            </tr>
          </thead>
          <tbody class="divide-y">
            <tr v-for="row in rows" :key="row.id" class="align-top">
              <td class="py-3 pr-4 text-xs whitespace-nowrap tabular-nums">
                {{ formatDateTime(row.createdAt) }}
              </td>
              <td class="py-3 pr-4">
                <div class="font-medium">{{ row.taskName }}</div>
                <div class="text-xs text-muted-foreground">
                  {{ row.queueName ?? row.source }}
                </div>
              </td>
              <td class="py-3 pr-4 font-mono text-xs">{{ row.eventType }}</td>
              <td class="py-3 pr-4">
                <span
                  :class="[
                    'inline-flex rounded-md border px-2 py-0.5 text-xs font-medium',
                    statusClass(row.status),
                  ]"
                >
                  {{ row.status }}
                </span>
              </td>
              <td class="py-3 pr-4 text-xs text-muted-foreground">
                <div v-if="row.triggeredBy">trigger: {{ row.triggeredBy }}</div>
                <div v-if="row.projectId">project: {{ row.projectId }}</div>
                <div v-if="row.projectGscPropertyId">
                  property: {{ row.projectGscPropertyId }}
                </div>
                <div v-if="row.pageId">page: {{ row.pageId }}</div>
                <div v-if="row.cronExpression" class="font-mono">
                  {{ row.cronExpression }}
                </div>
                <div v-if="row.jobId" class="max-w-[220px] truncate font-mono">
                  {{ row.jobId }}
                </div>
              </td>
              <td class="py-3 pr-4 text-xs tabular-nums">
                {{ row.durationMs === null ? "—" : `${row.durationMs} ms` }}
              </td>
              <td class="py-3">
                <details
                  v-if="row.summary || row.errorMessage"
                  class="max-w-[360px]"
                >
                  <summary class="cursor-pointer text-xs text-primary">
                    {{ $t("admin.workers.table.showDetails") }}
                  </summary>
                  <p
                    v-if="row.errorMessage"
                    class="mt-2 whitespace-pre-wrap text-xs text-destructive"
                  >
                    {{ row.errorMessage }}
                  </p>
                  <pre
                    v-if="row.summary"
                    class="mt-2 max-h-48 overflow-auto rounded-md bg-muted p-3 text-xs"
                    >{{ formatSummary(row.summary) }}</pre>
                </details>
                <span v-else class="text-xs text-muted-foreground">—</span>
              </td>
            </tr>
            <tr v-if="rows.length === 0">
              <td colspan="7" class="py-8 text-center text-muted-foreground">
                {{ pending ? $t("common.loading") : $t("admin.workers.empty") }}
              </td>
            </tr>
          </tbody>
        </table>
      </CardContent>
      <CardFooter class="flex items-center justify-between">
        <Button
          variant="outline"
          :disabled="page <= 1 || pending"
          @click="page--"
        >
          <Icon name="lucide:chevron-left" class="size-4" />
          {{ $t("common.previous") }}
        </Button>
        <span class="text-sm text-muted-foreground">
          {{ $t("admin.workers.page", { page }) }}
        </span>
        <Button
          variant="outline"
          :disabled="!hasNextPage || pending"
          @click="page++"
        >
          {{ $t("common.next") }}
          <Icon name="lucide:chevron-right" class="size-4" />
        </Button>
      </CardFooter>
    </Card>
  </div>
</template>
