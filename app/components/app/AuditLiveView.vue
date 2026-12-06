<script setup lang="ts">
import { durationText } from "~/utils/audit-model";
import { formatCount } from "~/utils/detail-format";
import type { AuditPageList, AuditRunDto } from "~~/shared/types/audit";

/*
 * A queued or running audit. The run row is the record: an event of the
 * project stream, and a slow timer for whatever the stream misses, only say
 * when to read it again. Mounted only while the run is active, so a finished
 * run holds no stream.
 */
const props = defineProps<{ projectId: string; run: AuditRunDto }>();
const emit = defineEmits<{ refresh: [] }>();

const { t } = useI18n();

const LATEST = 25;
const pages = ref<AuditPageList["pages"]>([]);

async function loadPages() {
  try {
    const answer = await $fetch<AuditPageList>(
      `/api/projects/${encodeURIComponent(props.projectId)}/audit/runs/${encodeURIComponent(props.run.cuid)}/pages?order=desc&limit=${LATEST}`,
    );
    pages.value = answer.pages;
  } catch {
    // The next refresh tries again; the old rows stay.
  }
}

/* At most one read per second, however fast the events arrive. */
let pending: ReturnType<typeof setTimeout> | null = null;
const refresh = () => {
  pending ??= setTimeout(() => {
    pending = null;
    emit("refresh");
    loadPages();
  }, 1000);
};

const { events } = useProjectEvents(props.projectId);
watch(
  () => events.value.at(-1),
  (latest) => {
    if (
      (latest?.type === "audit-run-progress" ||
        latest?.type === "audit-run-finished") &&
      latest.metadata.run_cuid === props.run.cuid
    ) {
      refresh();
    }
  },
);

const now = ref<number | null>(null);
let clock: ReturnType<typeof setInterval> | null = null;
let fallback: ReturnType<typeof setInterval> | null = null;

onMounted(() => {
  loadPages();
  now.value = Date.now();
  clock = setInterval(() => {
    now.value = Date.now();
  }, 1000);
  fallback = setInterval(refresh, 8000);
});
onBeforeUnmount(() => {
  if (clock) clearInterval(clock);
  if (fallback) clearInterval(fallback);
  if (pending) clearTimeout(pending);
});

const elapsed = computed(() =>
  now.value === null || !props.run.startedAt
    ? null
    : durationText(t, now.value - new Date(props.run.startedAt).getTime()),
);
const share = computed(
  () => (props.run.pagesCrawled / props.run.options.maxPages) * 100,
);
const counters = computed(() => [
  { key: "queued", value: props.run.frontierRemaining },
  { key: "failed", value: props.run.pagesFailed },
  { key: "robots", value: props.run.urlsSkippedRobots },
  { key: "excluded", value: props.run.urlsSkippedExcluded },
]);
</script>

<template>
  <div class="space-y-[26px]">
    <RhCard v-if="run.status === 'queued'">
      <div class="flex flex-wrap items-center gap-2.5" role="status">
        <RhChip>{{ $t("audit.status.queued") }}</RhChip>
        <h2 class="text-[15px] font-medium text-fg">
          {{ $t("audit.live.queuedTitle") }}
        </h2>
      </div>
      <p class="mt-2 text-sm text-fg-2">{{ $t("audit.live.queuedText") }}</p>
    </RhCard>

    <template v-else>
      <RhCard>
        <div class="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
          <span class="font-serif text-[31px] text-fg tabular-nums">
            {{ formatCount(run.pagesCrawled) }}
          </span>
          <span class="text-sm text-fg-2">
            {{
              $t("audit.live.ofAtMost", {
                max: formatCount(run.options.maxPages),
              })
            }}
          </span>
          <span v-if="elapsed" class="ml-auto text-sm text-fg-3 tabular-nums">
            {{ $t("audit.live.since", { duration: elapsed }) }}
          </span>
        </div>
        <RhMeter class="mt-3.5 mb-2.5" :pct="share" />
        <p v-if="pages[0]" class="text-sm break-all text-fg-2">
          {{ $t("audit.live.latest") }}
          <span class="font-mono text-[13px]">{{ pages[0].url }}</span>
        </p>
        <dl class="mt-5 grid grid-cols-2 gap-4 md:grid-cols-4">
          <div v-for="counter in counters" :key="counter.key">
            <dt class="text-[13px] text-fg-2">
              {{ $t(`audit.counters.${counter.key}`) }}
            </dt>
            <dd class="text-[23px] text-fg tabular-nums">
              {{ formatCount(counter.value) }}
            </dd>
          </div>
        </dl>
      </RhCard>

      <!-- The problems are judged once the crawl has ended. -->
      <ul class="-mb-3 flex flex-wrap gap-5 border-b border-line text-sm">
        <li class="-mb-px border-b-2 border-fg px-1 py-2.5 text-fg">
          {{ $t("audit.run.tabs.pages") }}
          <span class="text-fg-3">{{ formatCount(run.pagesCrawled) }}</span>
        </li>
        <li class="px-1 py-2.5 text-fg-3">
          {{ $t("audit.run.tabs.issues") }}
          <span class="text-[12.5px]">{{ $t("audit.live.afterwards") }}</span>
        </li>
      </ul>

      <div class="overflow-hidden rounded-xl bg-card shadow-card">
        <AppAuditPageTable
          v-if="pages.length"
          :pages="pages"
          :start-url="run.startUrl"
        />
        <p
          class="border-t border-line px-3.5 py-2.5 text-[13px] text-fg-2"
          :class="pages.length ? '' : 'border-t-0'"
        >
          {{
            pages.length
              ? $t("audit.live.newestFirst", { count: pages.length })
              : $t("audit.live.noPagesYet")
          }}
        </p>
      </div>
    </template>
  </div>
</template>
