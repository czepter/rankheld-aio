<script setup lang="ts">
import type {
  SerpFeatureFlag,
  TrackedKeywordDto,
} from "~~/shared/types/serp-rankings";
import type { SerpFetchFrequency } from "~~/shared/utils/serp-fetch-frequency";

definePageMeta({ middleware: "auth", layout: "app", title: "Keywords" });

type NullableNumber = number | null;

const route = useRoute();
const localePath = useLocalePath();
const { t } = useI18n();
const projectId = route.params.project as string;

const fetchOptions = import.meta.server
  ? { headers: useRequestHeaders(["cookie"]) }
  : undefined;

const { data, refresh } = await useAsyncData(
  `project-tracked-keywords:${projectId}`,
  () =>
    $fetch<{ keywords: TrackedKeywordDto[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/tracked-keywords`,
      fetchOptions,
    ),
  { default: () => ({ keywords: [] }) },
);

const { data: pageOptions } = await useAsyncData(
  `project-pages-options:${projectId}`,
  () =>
    $fetch<{ pages: { id: string; url: string }[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/pages/options`,
      fetchOptions,
    ),
  { default: () => ({ pages: [] }) },
);

const { data: groupsData } = await useAsyncData(
  `tracked-keyword-groups-options:${projectId}`,
  () =>
    $fetch<{ groups: { id: string; name: string }[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/tracked-keyword-groups`,
      fetchOptions,
    ),
  { default: () => ({ groups: [] }) },
);

const { events: projectEvents } = useProjectEvents(projectId);
let refreshTimer: ReturnType<typeof setTimeout> | null = null;

watch(
  () => projectEvents.value.at(-1)?.timestamp,
  (timestamp) => {
    if (!timestamp) return;
    const latest = projectEvents.value.at(-1);
    if (latest?.type !== "serp-measurement-complete") return;

    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refresh();
    }, 1000);
  },
);

onBeforeUnmount(() => {
  if (refreshTimer) clearTimeout(refreshTimer);
});

const search = ref("");

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: t("serp.keywordsPage.title") },
]);

const filtered = computed(() => {
  const term = search.value.trim().toLowerCase();
  const rows = data.value.keywords;
  return term
    ? rows.filter((k) => k.keyword.toLowerCase().includes(term))
    : rows;
});

// Keeps pending (not-yet-measured) keywords at the end regardless of the
// table's click-to-sort state, so the "position" column sort in
// AppPrototypeDataTable always operates on a stable pending-last order.
function sortedByPosition(rows: TrackedKeywordDto[]) {
  const withPosition = rows.filter((k) => typeof k.position === "number");
  const withoutPosition = rows.filter((k) => typeof k.position !== "number");
  withPosition.sort((a, b) => (a.position as number) - (b.position as number));
  return [...withPosition, ...withoutPosition];
}

type StatusFilter = "active" | "paused" | "all";

const statusFilter = ref<StatusFilter>("active");
const groupFilter = ref<string>("all");

const statusFilterOptions = computed(() => [
  {
    value: "active" as const,
    label: t("serp.keywordsPage.statusFilterActive"),
  },
  {
    value: "paused" as const,
    label: t("serp.keywordsPage.statusFilterPaused"),
  },
  { value: "all" as const, label: t("serp.keywordsPage.statusFilterAll") },
]);

const visibleKeywords = computed(() => {
  let rows = filtered.value;
  if (statusFilter.value === "active") rows = rows.filter((k) => k.active);
  if (statusFilter.value === "paused") rows = rows.filter((k) => !k.active);
  if (groupFilter.value === "ungrouped") {
    rows = rows.filter((k) => k.groupId === null);
  } else if (groupFilter.value !== "all") {
    rows = rows.filter((k) => k.groupId === groupFilter.value);
  }
  return sortedByPosition(rows);
});

// Hardcoded "de-DE" matches the rest of the codebase's Intl formatters
// (see app/utils/project-last-updated.ts, app/utils/prototype-format.ts) —
// not locale-aware yet, but consistent with existing convention rather than
// a one-off fix here.
const relativeTime = new Intl.RelativeTimeFormat("de-DE", { numeric: "auto" });

function formatLastMeasured(iso: string | null): string {
  if (!iso) return t("serp.keywordsPage.neverMeasured");
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return t("serp.keywordsPage.neverMeasured");
  const days = Math.round((then - Date.now()) / 86_400_000);
  return relativeTime.format(days, "day");
}

const keywordColumns = computed(() => [
  {
    key: "select",
    label: "",
    ariaLabel: t("serp.keywordsPage.columns.select"),
  },
  { key: "keyword", label: t("serp.keywordsPage.columns.keyword") },
  {
    key: "position",
    label: t("serp.keywordsPage.columns.position"),
    align: "right" as const,
  },
  {
    key: "change",
    label: t("serp.keywordsPage.columns.change"),
    align: "right" as const,
  },
  {
    key: "volume",
    label: t("serp.keywordsPage.columns.volume"),
    align: "right" as const,
  },
  { key: "rankingUrl", label: t("serp.keywordsPage.columns.rankingUrl") },
  { key: "features", label: t("serp.keywordsPage.columns.features") },
  { key: "device", label: t("serp.keywordsPage.columns.device") },
  { key: "frequency", label: t("serp.keywordsPage.columns.frequency") },
  { key: "status", label: t("serp.keywordsPage.columns.status") },
  { key: "lastMeasured", label: t("serp.keywordsPage.columns.lastMeasured") },
]);

function rowFor(k: TrackedKeywordDto) {
  return {
    id: k.id,
    select: "",
    keyword: k.keyword,
    position: k.pending ? "—" : (k.position ?? "—"),
    change: k.change,
    volume: k.searchVolume,
    rankingUrl: k.rankingUrl,
    cannibalizationUrls: k.cannibalizationUrls,
    features: k.features,
    device:
      k.device === "mobile"
        ? t("serp.device.mobile")
        : t("serp.device.desktop"),
    frequency: t(`serp.keywordsPage.frequencyLabels.${k.fetchFrequency}`),
    status: k.pending
      ? t("serp.rankings.pendingStatus")
      : k.active
        ? t("serp.rankings.activeStatus")
        : t("serp.keywordsPage.statusFilterPaused"),
    lastMeasured: formatLastMeasured(k.lastMeasuredAt),
  };
}

const keywordRows = computed(() => visibleKeywords.value.map(rowFor));

function rowTo(row: Record<string, unknown>) {
  return localePath(
    `/project/${projectId}/serp-tracking/rankings/${row.id as string}`,
  );
}

const selectedIds = ref<string[]>([]);

const allVisibleSelected = computed(
  () =>
    visibleKeywords.value.length > 0 &&
    selectedIds.value.length === visibleKeywords.value.length,
);

function toggleRow(id: string) {
  selectedIds.value = selectedIds.value.includes(id)
    ? selectedIds.value.filter((x) => x !== id)
    : [...selectedIds.value, id];
}

function toggleAllVisible() {
  selectedIds.value = allVisibleSelected.value
    ? []
    : visibleKeywords.value.map((k) => k.id);
}

// Rows can leave the visible set when a filter changes; a selection the user
// can no longer see must not silently receive a bulk write.
watch(visibleKeywords, (rows) => {
  const visible = new Set(rows.map((k) => k.id));
  selectedIds.value = selectedIds.value.filter((id) => visible.has(id));
});

type BulkStatus =
  | { kind: "error" }
  | { kind: "none-updated" }
  | { kind: "group-rule-matched"; count: number };

const bulkStatus = ref<BulkStatus | null>(null);

const bulkStatusMessage = computed(() => {
  const status = bulkStatus.value;
  if (!status) return null;
  if (status.kind === "error") return t("serp.keywordsPage.bulkBar.errorUpdate");
  if (status.kind === "none-updated") return t("serp.keywordsPage.bulkBar.noneUpdated");
  return t("serp.keywordsPage.bulkBar.groupStillAssigned", { count: status.count });
});

async function bulkPost(path: string, body: Record<string, unknown>) {
  const ids = selectedIds.value;
  bulkStatus.value = null;
  try {
    const result = await $fetch<{ ok: boolean; updated: number }>(
      `/api/projects/${encodeURIComponent(projectId)}/tracked-keywords/${path}`,
      {
        method: "POST",
        body: { ids, ...body },
      },
    );
    selectedIds.value = [];
    await refresh();

    if (result.updated === 0) {
      bulkStatus.value = { kind: "none-updated" };
      return;
    }

    // "Remove group" only clears a manual pin — a keyword whose group is
    // resolved by a matching rule (see resolveTrackedKeywordGroup) reverts to
    // that same group right after refresh(). Surface how many of the
    // targeted keywords that happened to, distinct from a plain success.
    if (path === "bulk-group" && body.groupId === null) {
      const stillGrouped = data.value.keywords.filter(
        (k) => ids.includes(k.id) && k.groupId !== null,
      ).length;
      if (stillGrouped > 0) {
        bulkStatus.value = { kind: "group-rule-matched", count: stillGrouped };
      }
    }
  } catch {
    bulkStatus.value = { kind: "error" };
  }
}

const onBulkGroup = (groupId: string | null) =>
  bulkPost("bulk-group", { groupId });
const onBulkTargetPage = (targetPageId: string | null) =>
  bulkPost("bulk-target-page", { targetPageId });
const onBulkFrequency = (fetchFrequency: SerpFetchFrequency) =>
  bulkPost("bulk-frequency", { fetchFrequency });
const onBulkActive = (active: boolean) => bulkPost("bulk-active", { active });
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader
      :title="$t('serp.keywordsPage.title')"
      :crumbs="crumbs"
    >
      <template #actions>
        <AppTrackKeywordDialog :project-id="projectId" @tracked="refresh" />
      </template>
    </AppPrototypePageHeader>
    <section class="prototype-content space-y-4">
      <AppPrototypeToolbar>
        <template #filters>
          <div class="relative">
            <label for="keywords-search" class="sr-only">{{
              $t("serp.keywordsPage.searchPlaceholder")
            }}</label>
            <Icon
              name="lucide:search"
              class="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              id="keywords-search"
              v-model="search"
              type="search"
              :placeholder="$t('serp.keywordsPage.searchPlaceholder')"
              class="h-8 w-64 rounded-sm border border-border bg-secondary py-1.5 pl-8 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
            />
          </div>

          <select
            v-model="statusFilter"
            :aria-label="$t('serp.keywordsPage.statusFilterLabel')"
            class="h-8 rounded-sm border border-border bg-secondary px-2 text-sm"
          >
            <option
              v-for="option in statusFilterOptions"
              :key="option.value"
              :value="option.value"
            >
              {{ option.label }}
            </option>
          </select>

          <select
            v-model="groupFilter"
            :aria-label="$t('serp.keywordsPage.groupFilterLabel')"
            class="h-8 rounded-sm border border-border bg-secondary px-2 text-sm"
          >
            <option value="all">
              {{ $t("serp.keywordsPage.groupFilterAll") }}
            </option>
            <option value="ungrouped">
              {{ $t("serp.keywordsPage.groupFilterUngrouped") }}
            </option>
            <option v-for="g in groupsData.groups" :key="g.id" :value="g.id">
              {{ g.name }}
            </option>
          </select>

          <label
            class="flex items-center gap-1.5 text-xs text-muted-foreground"
          >
            <input
              type="checkbox"
              :checked="allVisibleSelected"
              class="size-4 rounded border-border"
              @change="toggleAllVisible"
            />
            {{ $t("serp.keywordsPage.selectAllVisible") }}
          </label>
        </template>
      </AppPrototypeToolbar>

      <p
        v-if="bulkStatusMessage"
        :role="bulkStatus?.kind === 'error' ? 'alert' : 'status'"
        :class="bulkStatus?.kind === 'error' ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'"
      >
        {{ bulkStatusMessage }}
      </p>

      <AppKeywordBulkActionBar
        v-if="selectedIds.length > 0"
        :count="selectedIds.length"
        :groups="groupsData.groups"
        :pages="pageOptions.pages"
        @assign-group="onBulkGroup"
        @assign-target-page="onBulkTargetPage"
        @set-frequency="onBulkFrequency"
        @set-active="onBulkActive"
        @clear="selectedIds = []"
      />

      <div class="prototype-card overflow-hidden">
        <AppPrototypeDataTable
          :columns="keywordColumns"
          :rows="keywordRows"
          :row-to="rowTo"
          :empty-text="$t('serp.keywordsPage.empty')"
        >
          <template #cell-select="{ row }">
            <input
              type="checkbox"
              :checked="selectedIds.includes(row.id as string)"
              :aria-label="row.keyword as string"
              class="size-4 rounded border-border"
              @click.stop
              @change="toggleRow(row.id as string)"
            />
          </template>
          <template #cell-change="{ row }">
            <AppRankDeltaCell :change="row.change as NullableNumber" />
          </template>
          <template #cell-volume="{ row }">
            <AppSearchVolumeCell :volume="row.volume as NullableNumber" />
          </template>
          <template #cell-rankingUrl="{ row }">
            <div
              v-if="row.rankingUrl"
              class="flex items-center gap-1.5 truncate"
            >
              <span
                class="truncate text-xs text-muted-foreground"
                :title="row.rankingUrl as string"
              >
                {{ (row.rankingUrl as string).replace(/^https?:\/\//i, "") }}
              </span>
              <Icon
                v-if="(row.cannibalizationUrls as string[]).length > 0"
                name="lucide:triangle-alert"
                class="size-3 shrink-0 text-warning"
                :title="
                  $t('serp.rankings.cannibalizationTooltip', {
                    url: (row.cannibalizationUrls as string[])[0],
                  })
                "
              />
            </div>
            <span v-else class="text-xs text-muted-foreground">—</span>
          </template>
          <template #cell-features="{ row }">
            <div class="flex flex-wrap gap-1">
              <AppSerpFeatureBadge
                v-for="feature in row.features as SerpFeatureFlag[]"
                :key="feature"
                :feature="feature"
              />
              <span
                v-if="(row.features as SerpFeatureFlag[]).length === 0"
                class="text-xs text-muted-foreground"
                >—</span
              >
            </div>
          </template>
        </AppPrototypeDataTable>
      </div>
    </section>
  </div>
</template>
