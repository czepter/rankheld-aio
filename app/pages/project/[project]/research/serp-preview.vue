<script setup lang="ts">
/*
 * One keyword's result page on its own page: the form, the result and the
 * latest previews, which open again at no cost.
 */
import { computed, ref, watch } from "vue";

import AppPaidActionConfirm from "~/components/app/PaidActionConfirm.vue";
import { useSerpPreviewRun } from "~/composables/useSerpPreviewRun";
import { formatShortStamp } from "~/utils/research-keywords";
import type {
  SerpPreviewDto,
  SerpPreviewListItemDto,
} from "~~/shared/types/serp-preview";
import type { SerpKeywordDevice } from "~~/shared/utils/serp-keyword-normalize";
import type { SerpPreviewDepth } from "~~/shared/utils/serp-preview";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "nav.research.serpPreview",
});

const route = useRoute();
const { t, locale } = useI18n();
const projectId = route.params.project as string;
const base = `/api/projects/${encodeURIComponent(projectId)}`;
const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;
const { market, place } = useMarketNames();

const { data: defaults } = await useAsyncData(
  `serp-defaults:${projectId}`,
  () =>
    $fetch<{
      defaultSerpLocationCode: number | null;
      defaultSerpLanguageCode: string | null;
    }>(`${base}/serp-defaults`, { headers }),
);
const {
  data: recent,
  status: recentStatus,
  refresh: reloadRecent,
} = await useAsyncData(
  `serp-previews:${projectId}`,
  () =>
    $fetch<SerpPreviewListItemDto[]>(`${base}/serp-previews`, {
      query: { limit: 20 },
      headers,
    }),
  { default: () => [] as SerpPreviewListItemDto[] },
);

const keyword = ref("");
const locationCode = ref<number | null>(
  defaults.value?.defaultSerpLocationCode ?? null,
);
const languageCode = ref<string | null>(
  defaults.value?.defaultSerpLanguageCode ?? null,
);
const device = ref<SerpKeywordDevice>("desktop");
const depth = ref<SerpPreviewDepth>(10);

const ready = computed(
  () =>
    keyword.value.trim() !== "" &&
    locationCode.value !== null &&
    languageCode.value !== null,
);

const {
  preview,
  loading,
  loadFailed,
  pollFailed,
  resumePolling,
  paid,
  start,
  renew,
  load,
} = useSerpPreviewRun(
  projectId,
  () => ({
    keyword: keyword.value.trim(),
    locationCode: locationCode.value!,
    languageCode: languageCode.value!,
    device: device.value,
    depth: depth.value,
  }),
  { onStarted: () => void reloadRecent() },
);

function submit() {
  if (ready.value) void start();
}

/* A finished or failed preview changes its line in the list. */
watch(
  () => preview.value?.state,
  (state, before) => {
    if (before === "pending" && state !== "pending") void reloadRecent();
  },
);

function fill(from: SerpPreviewDto | SerpPreviewListItemDto) {
  keyword.value = from.keyword;
  locationCode.value = from.market.locationCode;
  languageCode.value = from.market.languageCode;
  device.value = from.device;
  depth.value = from.depth;
}
function openRecent(entry: SerpPreviewListItemDto) {
  fill(entry);
  void load(entry.cuid);
}
/* "Neu abrufen" buys the preview on screen, whatever the form says by now. */
function renewShown() {
  if (!preview.value) return;
  fill(preview.value);
  void renew();
}

const devices = computed(() => [
  { value: "desktop", label: t("serp.device.desktop") },
  { value: "mobile", label: t("serp.device.mobile") },
]);
const depths = computed(() =>
  [10, 100].map((value) => ({
    value: String(value),
    label: t("research.serpPreview.top", { depth: value }),
  })),
);
const meta = (entry: SerpPreviewListItemDto) =>
  `${place(entry.market.locationCode)} · ${t(`serp.device.${entry.device}`)}`;
</script>

<template>
  <div class="flex flex-col gap-4 px-4 pt-[30px] pb-14 sm:px-[34px]">
    <RhPageHeader :title="t('research.serpPreview.title')" />

    <RhCard>
      <form class="flex flex-col gap-4" @submit.prevent="submit">
        <!-- A disabled default button keeps Enter from submitting. -->
        <AppCapabilityGate capability="project.spend">
          <template #locked><button type="submit" disabled hidden /></template>
        </AppCapabilityGate>
        <div class="grid gap-4 sm:grid-cols-[minmax(0,1fr)_300px]">
          <div class="min-w-0">
            <label
              for="preview-keyword"
              class="mb-1.5 block text-[13px] font-medium text-fg-2"
              >{{ $t("research.keywords.columns.keyword") }}</label
            >
            <input
              id="preview-keyword"
              :value="keyword"
              type="text"
              maxlength="200"
              class="h-9 w-full rounded-md border border-line bg-field px-3 text-sm text-fg focus-visible:outline-2 focus-visible:outline-ring/50"
              @input="keyword = ($event.target as HTMLInputElement).value"
            />
          </div>
          <div class="min-w-0">
            <p class="mb-1.5 text-[13px] font-medium text-fg-2">
              {{ $t("research.keywords.market") }}
            </p>
            <AppMarketSelect
              v-model:location-code="locationCode"
              v-model:language-code="languageCode"
              :label="$t('research.keywords.market')"
            />
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-3">
          <RhSegmented
            :model-value="device"
            :options="devices"
            :label="$t('research.keywords.track.device')"
            @update:model-value="
              (value: string) => (device = value as SerpKeywordDevice)
            "
          />
          <RhSegmented
            :model-value="String(depth)"
            :options="depths"
            :label="$t('research.serpPreview.depth')"
            @update:model-value="
              (value: string) => (depth = Number(value) as SerpPreviewDepth)
            "
          />
          <AppCapabilityGate
            capability="project.spend"
            :label="$t('research.serpPreview.load')"
            class="ml-auto"
            ><button
              type="submit"
              class="ml-auto inline-flex h-[34px] cursor-pointer items-center rounded-md bg-fg px-3.5 text-sm font-medium text-on-fg hover:bg-fg/90 disabled:cursor-default disabled:opacity-50"
              :disabled="!ready || !!paid.blocked"
              data-load
            >
              {{ $t("research.serpPreview.load") }}
            </button></AppCapabilityGate
          >
        </div>
      </form>
      <AppPaidActionConfirm
        :action="paid"
        class="mt-3"
        :title="
          depth === 100
            ? $t('research.serpPreview.loadTop100')
            : $t('research.serpPreview.load')
        "
        :subtitle="$t('research.serpPreview.duration', { depth })"
        :verb="$t('research.serpPreview.verb')"
        block-note
      />
    </RhCard>

    <div class="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div
        v-if="loading"
        class="h-64 animate-pulse rounded-xl bg-card shadow-card"
        role="status"
        :aria-label="$t('research.keywords.loading')"
      />
      <p
        v-else-if="loadFailed"
        class="rounded-xl bg-red-bg px-5 py-6 text-center text-fg"
        role="alert"
      >
        {{ $t("research.serpPreview.openFailed") }}
      </p>
      <RhCard v-else-if="preview" data-result>
        <div class="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0">
            <h2 class="text-[17px] font-medium break-words text-fg">
              {{ preview.keyword }}
            </h2>
            <p class="mt-0.5 text-sm text-fg-2">
              {{
                market(preview.market.locationCode, preview.market.languageCode)
              }}
            </p>
          </div>
          <AppSerpPreviewActions
            :project-id="projectId"
            :keyword="preview.keyword"
            :location-code="preview.market.locationCode"
            :language-code="preview.market.languageCode"
            :preview-cuid="preview.rows.length ? preview.cuid : null"
          />
        </div>
        <AppSerpPreviewResult
          :project-id="projectId"
          :preview="preview"
          :poll-failed="pollFailed"
          @poll="resumePolling"
          @refresh="renewShown"
        />
      </RhCard>
      <div v-else class="hidden lg:block" />

      <section class="min-w-0 px-1">
        <h2 class="pt-3 text-[15px] font-medium text-fg">
          {{ $t("research.serpPreview.recent") }}
        </h2>
        <p
          v-if="recentStatus === 'error'"
          class="mt-3 text-[13.5px] text-red"
          role="alert"
        >
          {{ $t("research.serpPreview.recentFailed") }}
          <button
            type="button"
            class="cursor-pointer text-blue-ink underline underline-offset-2"
            @click="reloadRecent()"
          >
            {{ $t("cost.confirm.retry") }}
          </button>
        </p>
        <p
          v-else-if="recent.length === 0"
          class="mt-3 text-[13.5px] text-fg-2"
          data-recent-empty
        >
          {{ $t("research.serpPreview.recentEmpty") }}
        </p>
        <ul v-else class="mt-2">
          <li
            v-for="entry in recent"
            :key="entry.cuid"
            class="border-b border-line-soft last:border-b-0"
          >
            <button
              type="button"
              class="flex w-full cursor-pointer items-center justify-between gap-3 rounded-md px-1 py-3 text-left hover:bg-raised"
              :aria-current="preview?.cuid === entry.cuid ? 'true' : undefined"
              data-recent
              @click="openRecent(entry)"
            >
              <span class="flex min-w-0 flex-col gap-0.5">
                <span class="text-sm break-words text-fg">{{
                  entry.keyword
                }}</span>
                <span class="text-[13px] text-fg-2">{{ meta(entry) }}</span>
                <span class="text-[13px] text-fg-2 tabular-nums">
                  {{ $t("research.serpPreview.top", { depth: entry.depth }) }} ·
                  {{ formatShortStamp(entry.createdAt, locale) }}
                </span>
              </span>
              <RhChip v-if="entry.state === 'failed'" tone="bad">{{
                $t("research.serpPreview.failedChip")
              }}</RhChip>
            </button>
          </li>
        </ul>
      </section>
    </div>
  </div>
</template>
