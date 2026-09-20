<script setup lang="ts">
definePageMeta({
  layout: "admin",
  middleware: "admin",
  title: "admin.dashboard.title",
  description: "admin.dashboard.description",
});

type QueueSummary = {
  queueName: string;
  waiting: number;
  active: number;
  completed: number;
  failed: number;
  delayed: number;
  paused: number;
};

type ScheduleRow = {
  id: string;
  cronExpression: string;
  nextRunAt: string | null;
  taskName: string;
};

const localePath = useLocalePath();
const { t, te } = useI18n();

const { data: stats } = await useFetch("/api/admin/stats");
const { data: queueData } = await useFetch<{ queues: QueueSummary[] }>(
  "/api/admin/queues",
);
const { data: scheduleData } = await useFetch<{ schedules: ScheduleRow[] }>(
  "/api/admin/worker-task-schedules",
);

const queues = computed(() => queueData.value?.queues ?? []);

const failedTotal = computed(() =>
  queues.value.reduce((total, queue) => total + queue.failed, 0),
);

/** Soonest first; a schedule without a next run sorts to the end. */
const nextRuns = computed(() =>
  [...(scheduleData.value?.schedules ?? [])]
    .sort((a, b) => {
      if (!a.nextRunAt) return 1;
      if (!b.nextRunAt) return -1;
      return a.nextRunAt.localeCompare(b.nextRunAt);
    })
    .slice(0, 6),
);

const scheduleName = (schedule: ScheduleRow) => {
  const key = `admin.workers.schedules.names.${schedule.id}`;
  return te(key) ? t(key) : schedule.taskName;
};

const formatDateTime = (value: string | null) =>
  value
    ? new Date(value).toLocaleString(undefined, {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
    : t("admin.nextRuns.never");
</script>

<template>
  <div class="space-y-6">
    <header class="flex flex-col gap-1">
      <h1 class="text-3xl font-semibold">
        {{ $t("admin.dashboard.heading") }}
      </h1>
      <p class="mt-1 text-muted-foreground">
        {{ $t("admin.dashboard.subheading") }}
      </p>
    </header>

    <div class="grid grid-cols-1 gap-4 sm:grid-cols-3">
      <Card>
        <CardHeader
          class="flex flex-row items-center justify-between space-y-0 pb-2"
        >
          <CardDescription>{{ $t("admin.stats.totalUsers") }}</CardDescription>
          <Icon name="lucide:users" class="size-4 text-muted-foreground" />
        </CardHeader>
        <CardContent>
          <p class="text-3xl font-semibold tabular-nums">
            {{ stats?.totalUsers ?? "—" }}
          </p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader
          class="flex flex-row items-center justify-between space-y-0 pb-2"
        >
          <CardDescription>
            {{ $t("admin.stats.verifiedUsers") }}
          </CardDescription>
          <Icon
            name="lucide:badge-check"
            class="size-4 text-muted-foreground"
          />
        </CardHeader>
        <CardContent>
          <p class="text-3xl font-semibold tabular-nums">
            {{ stats?.verifiedUsers ?? "—" }}
          </p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader
          class="flex flex-row items-center justify-between space-y-0 pb-2"
        >
          <CardDescription>
            {{ $t("admin.stats.signupsToday") }}
          </CardDescription>
          <Icon name="lucide:user-plus" class="size-4 text-muted-foreground" />
        </CardHeader>
        <CardContent>
          <p class="text-3xl font-semibold tabular-nums">
            {{ stats?.signupsToday ?? "—" }}
          </p>
        </CardContent>
      </Card>
    </div>

    <div class="grid gap-4 lg:grid-cols-[1.1fr_1fr]">
      <Card>
        <CardHeader class="pb-2">
          <CardTitle>{{ $t("admin.queues.heading") }}</CardTitle>
          <CardDescription>
            {{ $t("admin.queues.description") }}
          </CardDescription>
        </CardHeader>
        <CardContent class="px-0 pb-0">
          <div
            class="grid grid-cols-[minmax(0,1fr)_5rem_5rem_5rem] gap-3 px-6 pb-2 text-xs text-muted-foreground"
          >
            <span>{{ $t("admin.queues.queue") }}</span>
            <span class="text-right">{{ $t("admin.queues.waiting") }}</span>
            <span class="text-right">{{ $t("admin.queues.active") }}</span>
            <span class="text-right">{{ $t("admin.queues.failed") }}</span>
          </div>
          <div
            v-for="queue in queues"
            :key="queue.queueName"
            class="grid grid-cols-[minmax(0,1fr)_5rem_5rem_5rem] items-center gap-3 border-t border-border-subtle px-6 py-2.5 text-[13px]"
          >
            <span class="truncate font-mono text-xs">
              {{ queue.queueName }}
            </span>
            <span class="text-right tabular-nums">{{ queue.waiting }}</span>
            <span class="text-right tabular-nums">{{ queue.active }}</span>
            <span
              class="text-right tabular-nums"
              :class="
                queue.failed
                  ? 'font-semibold text-destructive'
                  : 'text-muted-foreground'
              "
            >
              {{ queue.failed }}
            </span>
          </div>
          <p
            v-if="!queues.length"
            class="border-t border-border-subtle px-6 py-4 text-sm text-muted-foreground"
          >
            {{ $t("admin.queues.empty") }}
          </p>
          <div
            v-else
            class="flex items-center justify-between gap-3 border-t border-border bg-surface-2 px-6 py-3 text-[13px] text-muted-foreground"
          >
            <span>
              {{
                failedTotal
                  ? $t("admin.queues.failedNote", { count: failedTotal })
                  : $t("admin.queues.allClear")
              }}
            </span>
            <Button as-child variant="outline" size="sm">
              <NuxtLink :to="localePath('/admin/workers')">
                {{ $t("admin.queues.inspect") }}
              </NuxtLink>
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader class="pb-2">
          <CardTitle>{{ $t("admin.nextRuns.heading") }}</CardTitle>
          <CardDescription>
            {{
              $t("admin.nextRuns.description", {
                count: scheduleData?.schedules?.length ?? 0,
              })
            }}
          </CardDescription>
          <CardAction>
            <NuxtLink
              :to="localePath('/admin/workers')"
              class="text-[13px] font-medium text-muted-foreground hover:text-foreground"
            >
              {{ $t("admin.nextRuns.all") }}
            </NuxtLink>
          </CardAction>
        </CardHeader>
        <CardContent>
          <dl v-if="nextRuns.length" class="space-y-2.5">
            <div
              v-for="schedule in nextRuns"
              :key="schedule.id"
              class="flex items-baseline justify-between gap-3 text-[13px]"
            >
              <dt class="truncate text-muted-foreground">
                {{ scheduleName(schedule) }}
              </dt>
              <dd class="shrink-0 tabular-nums">
                {{ formatDateTime(schedule.nextRunAt) }}
              </dd>
            </div>
          </dl>
          <p v-else class="text-sm text-muted-foreground">
            {{ $t("admin.nextRuns.empty") }}
          </p>
        </CardContent>
      </Card>
    </div>
  </div>
</template>
