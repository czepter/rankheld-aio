<script setup lang="ts">
import type { SerpFetchFrequency } from "~~/shared/utils/serp-fetch-frequency";

definePageMeta({
  layout: "admin",
  middleware: "admin",
  title: "admin.dataforseo.title",
  description: "admin.dataforseo.description",
});

type SpendSummary = {
  today: number;
  month: number;
  trend: { date: string; cost: number }[];
};

type KeywordRow = {
  id: number;
  keyword: string;
  locationCode: number;
  languageCode: string;
  device: string;
  fetchFrequency: SerpFetchFrequency;
  active: boolean;
  lastMeasuredAt: string | null;
  costRecent: number;
  trackedByCount: number;
  activeTrackedByCount: number;
};

type TrackedKeywordRow = {
  id: number;
  cuid: string;
  projectId: number;
  projectName: string;
  keyword: string;
  active: boolean;
};

type TaskRow = {
  id: number;
  createdAt: string | null;
  status: string;
  cost: number | null;
  resultCount: number | null;
  providerTaskId: string | null;
};

const { $toast } = useNuxtApp();
const { t } = useI18n();

const locationsSyncPending = ref(false);
async function syncLocationsAndLanguages() {
  locationsSyncPending.value = true;
  try {
    await $fetch("/api/admin/dataforseo/locations-sync", { method: "POST" });
    $toast.success("Locations/Languages-Sync gestartet");
  } catch {
    $toast.error("Sync konnte nicht gestartet werden");
  } finally {
    locationsSyncPending.value = false;
  }
}

const reconcilePending = ref(false);
async function reconcileNow() {
  reconcilePending.value = true;
  try {
    await $fetch("/api/admin/dataforseo/reconcile", { method: "POST" });
    $toast.success(t("admin.dataforseo.reconcileSuccess"));
  } catch {
    $toast.error(t("admin.dataforseo.reconcileFailed"));
  } finally {
    reconcilePending.value = false;
  }
}

const recoverTaskIdsInput = ref("");
const recoverPending = ref(false);
const recoverResults = ref<
  { taskId: string; ok: boolean; serpKeywordId?: number; error?: string }[]
>([]);

async function recoverTasks() {
  const taskIds = recoverTaskIdsInput.value
    .split(/[\n,]/)
    .map((id) => id.trim())
    .filter((id) => id.length > 0);
  if (taskIds.length === 0) {
    $toast.error(t("admin.dataforseo.recoverTasksEmpty"));
    return;
  }
  recoverPending.value = true;
  try {
    const response = await $fetch<{ results: typeof recoverResults.value }>(
      "/api/admin/dataforseo/recover-tasks",
      { method: "POST", body: { taskIds } },
    );
    recoverResults.value = response.results;
  } catch {
    $toast.error(t("admin.dataforseo.recoverTasksFailed"));
  } finally {
    recoverPending.value = false;
  }
}

/* The server render needs the session cookie, or these answer 401. */
const adminHeaders = import.meta.server
  ? useRequestHeaders(["cookie"])
  : undefined;

const { data: spend } = await useAsyncData("admin-dataforseo-spend", () =>
  $fetch<SpendSummary>("/api/admin/dataforseo/spend", {
    headers: adminHeaders,
  }),
);

const { data: keywordsData, refresh: refreshKeywords } = await useAsyncData(
  "admin-dataforseo-keywords",
  () =>
    $fetch<{ keywords: KeywordRow[] }>("/api/admin/dataforseo/keywords", {
      headers: adminHeaders,
    }),
);

const selectedUnitId = ref<number | null>(null);
const { data: trackedKeywords, refresh: refreshTracked } = await useAsyncData(
  "admin-dataforseo-tracked",
  async () => {
    if (!selectedUnitId.value)
      return { trackedKeywords: [] as TrackedKeywordRow[] };
    return $fetch<{ trackedKeywords: TrackedKeywordRow[] }>(
      "/api/admin/dataforseo/tracked-keywords",
      { query: { serpKeywordId: selectedUnitId.value }, headers: adminHeaders },
    );
  },
  { watch: [selectedUnitId] },
);
const { data: tasksData } = await useAsyncData(
  "admin-dataforseo-tasks",
  async () => {
    if (!selectedUnitId.value) return { rows: [] as TaskRow[] };
    return $fetch<{ rows: TaskRow[] }>(
      `/api/admin/dataforseo/keywords/${selectedUnitId.value}/tasks`,
      { headers: adminHeaders },
    );
  },
  { watch: [selectedUnitId] },
);

function selectUnit(id: number) {
  selectedUnitId.value = selectedUnitId.value === id ? null : id;
}

async function toggleKeyword(row: KeywordRow) {
  try {
    await $fetch(`/api/admin/dataforseo/keywords/${row.id}`, {
      method: "PATCH",
      body: { active: !row.active },
    });
    $toast.success(
      row.active
        ? t("admin.dataforseo.pauseSuccess")
        : t("admin.dataforseo.resumeSuccess"),
    );
    await refreshKeywords();
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    $toast.error(t("admin.dataforseo.toggleFailed"), { description: message });
  }
}

async function toggleTracked(row: TrackedKeywordRow) {
  try {
    await $fetch(`/api/admin/dataforseo/tracked-keywords/${row.id}`, {
      method: "PATCH",
      body: { active: !row.active },
    });
    await refreshTracked();
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    $toast.error(t("admin.dataforseo.toggleFailed"), { description: message });
  }
}
</script>

<template>
  <div class="space-y-6">
    <div class="flex items-start justify-between gap-4">
      <div>
        <h1 class="text-lg font-semibold">
          {{ $t("admin.dataforseo.heading") }}
        </h1>
        <p class="text-sm text-muted-foreground">
          {{ $t("admin.dataforseo.subheading") }}
        </p>
      </div>
      <div class="flex items-center gap-2">
        <Button
          variant="outline"
          :disabled="locationsSyncPending"
          @click="syncLocationsAndLanguages"
        >
          {{
            locationsSyncPending ? "Sync läuft…" : "Locations/Languages sync"
          }}
        </Button>
        <Button :disabled="reconcilePending" @click="reconcileNow">
          {{ $t("admin.dataforseo.reconcileNow") }}
        </Button>
      </div>
    </div>

    <div class="prototype-card flex flex-col gap-2 p-4">
      <h3 class="text-sm font-medium">
        {{ $t("admin.dataforseo.recoverTasksTitle") }}
      </h3>
      <textarea
        v-model="recoverTaskIdsInput"
        rows="4"
        :placeholder="$t('admin.dataforseo.recoverTasksPlaceholder')"
        class="w-full rounded-sm border border-border bg-secondary px-3 py-2 text-sm"
      />
      <Button :disabled="recoverPending" @click="recoverTasks">
        {{ $t("admin.dataforseo.recoverTasksSubmit") }}
      </Button>
      <ul v-if="recoverResults.length > 0" class="mt-2 space-y-1 text-xs">
        <li v-for="r in recoverResults" :key="r.taskId">
          {{ r.taskId }} —
          <span v-if="r.ok">✅ serpKeywordId {{ r.serpKeywordId }}</span>
          <span v-else>❌ {{ r.error }}</span>
        </li>
      </ul>
    </div>

    <div
      class="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border md:grid-cols-4"
    >
      <AppMetricCard
        :label="$t('admin.dataforseo.spendToday')"
        :value="`$${(spend?.today ?? 0).toFixed(3)}`"
      />
      <AppMetricCard
        :label="$t('admin.dataforseo.spendMonth')"
        :value="`$${(spend?.month ?? 0).toFixed(2)}`"
      />
    </div>

    <div class="overflow-hidden rounded-md border border-border">
      <table class="w-full text-sm">
        <thead>
          <tr
            class="border-b border-border text-left text-xs text-muted-foreground"
          >
            <th class="px-3 py-2">{{ $t("admin.dataforseo.cols.keyword") }}</th>
            <th class="px-3 py-2">
              {{ $t("admin.dataforseo.cols.location") }}
            </th>
            <th class="px-3 py-2">{{ $t("admin.dataforseo.cols.device") }}</th>
            <th class="px-3 py-2">
              {{ $t("admin.dataforseo.cols.frequency") }}
            </th>
            <th class="px-3 py-2">
              {{ $t("admin.dataforseo.cols.costRecent") }}
            </th>
            <th class="px-3 py-2">
              {{ $t("admin.dataforseo.cols.lastMeasured") }}
            </th>
            <th class="px-3 py-2">
              {{ $t("admin.dataforseo.cols.trackedBy") }}
            </th>
            <th class="px-3 py-2">{{ $t("admin.dataforseo.cols.active") }}</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in keywordsData?.keywords ?? []"
            :key="row.id"
            class="cursor-pointer border-b border-border last:border-0 hover:bg-secondary"
            @click="selectUnit(row.id)"
          >
            <td class="px-3 py-2">{{ row.keyword }}</td>
            <td class="px-3 py-2">
              {{ row.locationCode }} · {{ row.languageCode }}
            </td>
            <td class="px-3 py-2">{{ row.device }}</td>
            <td class="px-3 py-2">
              {{
                $t(`serp.keywordsPage.frequencyLabels.${row.fetchFrequency}`)
              }}
            </td>
            <td class="tnum px-3 py-2">${{ row.costRecent.toFixed(3) }}</td>
            <td class="px-3 py-2">{{ row.lastMeasuredAt ?? "—" }}</td>
            <td class="tnum px-3 py-2">
              {{ row.trackedByCount }}
              <span
                v-if="row.active && row.activeTrackedByCount === 0"
                class="ml-1 rounded-full border border-border px-1.5 text-[10px] text-muted-foreground"
                :title="$t('serpPause.idleHint')"
                >{{ $t("serpPause.idle") }}</span
              >
            </td>
            <td class="px-3 py-2">
              <Button
                size="sm"
                variant="outline"
                @click.stop="toggleKeyword(row)"
              >
                {{
                  row.active
                    ? $t("admin.dataforseo.pause")
                    : $t("admin.dataforseo.resume")
                }}
              </Button>
            </td>
          </tr>
        </tbody>
      </table>
      <p
        v-if="(keywordsData?.keywords ?? []).length === 0"
        class="px-3 py-6 text-sm text-muted-foreground"
      >
        {{ $t("admin.dataforseo.empty") }}
      </p>
    </div>

    <div
      v-if="selectedUnitId"
      class="space-y-4 rounded-md border border-border p-4"
    >
      <div>
        <h2 class="text-sm font-semibold">
          {{ $t("admin.dataforseo.drilldown.heading") }}
        </h2>
        <ul class="mt-2 divide-y divide-border">
          <li
            v-for="row in trackedKeywords?.trackedKeywords ?? []"
            :key="row.id"
            class="flex items-center justify-between py-2 text-sm"
          >
            <span>{{ row.projectName }} — {{ row.keyword }}</span>
            <Button size="sm" variant="outline" @click="toggleTracked(row)">
              {{
                row.active
                  ? $t("admin.dataforseo.pause")
                  : $t("admin.dataforseo.resume")
              }}
            </Button>
          </li>
        </ul>
      </div>

      <div>
        <h2 class="text-sm font-semibold">
          {{ $t("admin.dataforseo.drilldown.tasksHeading") }}
        </h2>
        <ul class="mt-2 divide-y divide-border">
          <li
            v-for="row in tasksData?.rows ?? []"
            :key="row.id"
            class="py-2 text-sm"
          >
            {{ row.createdAt }} · {{ row.status }} · ${{
              (row.cost ?? 0).toFixed(3)
            }}
          </li>
        </ul>
        <p
          v-if="(tasksData?.rows ?? []).length === 0"
          class="text-sm text-muted-foreground"
        >
          {{ $t("admin.dataforseo.drilldown.noTasks") }}
        </p>
      </div>
    </div>
  </div>
</template>
