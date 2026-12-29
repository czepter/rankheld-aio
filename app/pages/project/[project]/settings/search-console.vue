<script setup lang="ts">
import { useBingStatus } from "~/composables/useBingStatus";
import { localeTag } from "~~/shared/utils/locale-tag";
import { syncEventText } from "~/utils/project-syncs-state";

/* Google and Bing under one name. Each source has its card; the sync log
   below them is one list with the source on every row. */
definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "settingsNav.searchPerformance",
});

const { t, locale } = useI18n();
const route = useRoute();
const projectId = route.params.project as string;
const { events: projectEvents, error: eventsError } =
  useProjectEvents(projectId);

const {
  data,
  pending,
  refresh,
  error: overviewError,
} = await useProjectSyncOverview(projectId);
const {
  data: bing,
  error: bingError,
  refresh: refreshBing,
} = useBingStatus(projectId);

const bingProblem = computed(() =>
  typeof route.query.bing === "string" ? route.query.bing : null,
);

const logItems = ref<SyncLogEvent[]>([]);
const logNextCursor = ref<number | null>(null);
const logPending = ref(false);
let refreshTimer: ReturnType<typeof setTimeout> | null = null;

watch(
  data,
  (value) => {
    logItems.value = value.events.items;
    logNextCursor.value = value.events.nextCursor;
  },
  { immediate: true },
);

const refreshAll = async () => {
  await Promise.all([refresh(), refreshBing()]);
};

watch(
  () => projectEvents.value.at(-1)?.timestamp,
  (timestamp) => {
    if (!timestamp) return;
    // A crawl reports every second and changes nothing on this page.
    if (projectEvents.value.at(-1)?.type.startsWith("audit-")) return;
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      void refreshAll();
    }, 1000);
  },
);

onBeforeUnmount(() => {
  if (refreshTimer) clearTimeout(refreshTimer);
});

const overviewFailed = computed(() => Boolean(overviewError.value));

const SOURCE_CLASS = { google: "text-blue-ink", bing: "text-orange" } as const;
const sourceOf = (type: string) =>
  type.startsWith("bing-") ? "bing" : "google";

const logRows = computed(() =>
  logItems.value.map((event) => {
    const text = syncEventText(event, t, locale.value);
    const source = sourceOf(event.type);
    return {
      time: new Date(event.createdAt).toLocaleString(localeTag(locale.value)),
      source,
      sourceLabel: t(
        source === "bing" ? "bing.sync.sourceBing" : "bing.sync.sourceGoogle",
      ),
      title: text.title,
      detail: text.detail ?? "-",
    };
  }),
);
const sourceClassOf = (row: Record<string, unknown>) =>
  SOURCE_CLASS[row.source as keyof typeof SOURCE_CLASS];
const logEmptyText = computed(() => {
  if (pending.value) return t("searchConsole.sync.eventsLoading");
  return overviewFailed.value
    ? t("searchConsole.sync.eventsFailed")
    : t("searchConsole.sync.eventsEmpty");
});

const loadOlderEvents = async () => {
  if (!logNextCursor.value || logPending.value) return;
  logPending.value = true;

  try {
    const page = await $fetch<SyncOverview["events"]>(
      `/api/projects/${encodeURIComponent(projectId)}/syncs/events`,
      {
        query: {
          cursor: logNextCursor.value,
          limit: 50,
        },
      },
    );
    logItems.value = [...logItems.value, ...page.items];
    logNextCursor.value = page.nextCursor;
  } finally {
    logPending.value = false;
  }
};
</script>

<template>
  <div class="space-y-8" data-settings-search-console>
    <AppGoogleConnectionCard :project-id="projectId" />

    <hr class="border-line" />

    <BingConnectionCard
      :project-id="projectId"
      :status="bing"
      :pending="!bing && !bingError"
      :failed="Boolean(bingError) && !bing"
      :problem="bingProblem"
      @refresh="refreshAll"
    />

    <section>
      <h3 class="mb-2 text-[17px] font-medium text-fg">
        {{ $t("searchConsole.sync.history") }}
      </h3>
      <p v-if="eventsError" class="mb-2 text-sm text-destructive" role="alert">
        {{ eventsError }}
      </p>
      <div class="overflow-hidden rounded-xl bg-card shadow-card">
        <div class="overflow-x-auto">
          <AppPrototypeDataTable
            appearance="rh"
            :columns="[
              { key: 'time', label: $t('analyticsUi.events.time') },
              { key: 'sourceLabel', label: $t('bing.sync.source') },
              { key: 'title', label: $t('analyticsUi.events.event') },
              {
                key: 'detail',
                label: $t('analyticsUi.events.detail'),
                align: 'right',
              },
            ]"
            :rows="logRows"
            :sort-ascending-label="$t('list.sortAscending')"
            :sort-descending-label="$t('list.sortDescending')"
            :empty-text="logEmptyText"
          >
            <template #cell-sourceLabel="{ row }">
              <span :class="sourceClassOf(row)">{{ row.sourceLabel }}</span>
            </template>
          </AppPrototypeDataTable>
        </div>
        <div
          v-if="logNextCursor"
          class="flex justify-end border-t border-line-soft p-3"
        >
          <Button
            variant="outline"
            :loading="logPending"
            @click="loadOlderEvents"
          >
            {{ $t("analyticsUi.events.older") }}
          </Button>
        </div>
      </div>
    </section>
  </div>
</template>
